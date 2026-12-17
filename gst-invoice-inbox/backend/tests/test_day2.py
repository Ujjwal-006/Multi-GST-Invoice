import json
import shutil
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings
from app.database import Base, create_db_engine
from app.main import create_app, seed_initial_data
from app.models import Client, FinancialYear, Invoice
from app.schemas import ExtractedInvoice, ExtractedLineItem
from app.services.extractor import ExtractionResult, preprocess_image_for_ocr
from app.services.llm_structurer import extract_invoice_with_llm, sanitize_extracted_payload
from app.services.validator import (
    InvoiceValidationInput,
    LineItemInput,
    compute_gstin_checksum,
    validate_invoice_rules,
)
from app.services.watcher import ingest_watched_file

DATASET_DIR = REPO_ROOT / "synthetic_dataset"


def _make_gstin(state: str, pan: str = "AABCA4123D") -> str:
    prefix = f"{state}{pan}1Z"
    return prefix + compute_gstin_checksum(prefix)


def _clean_val_input(**overrides) -> InvoiceValidationInput:
    base = dict(
        supplier_gstin=_make_gstin("27"),
        buyer_gstin=_make_gstin("27", "AABCS1429B"),
        invoice_number="INV/25-26/001",
        invoice_date=date(2025, 8, 10),
        place_of_supply_code="27",
        taxable_total=Decimal("1000.00"),
        cgst_total=Decimal("90.00"),
        sgst_total=Decimal("90.00"),
        igst_total=Decimal("0.00"),
        cess_total=Decimal("0.00"),
        round_off=Decimal("0.00"),
        grand_total=Decimal("1180.00"),
        line_items=[
            LineItemInput(
                line_no=1,
                description="Industrial Item",
                quantity=Decimal("2.0000"),
                rate=Decimal("500.00"),
                taxable_value=Decimal("1000.00"),
                gst_rate=Decimal("18.00"),
                cgst_amount=Decimal("90.00"),
                sgst_amount=Decimal("90.00"),
                igst_amount=Decimal("0.00"),
            )
        ],
        client_gstin=_make_gstin("27", "AABCS1429B"),
        client_state_code="27",
        fy_label="2025-26",
        fy_start_date=date(2025, 4, 1),
        fy_end_date=date(2026, 3, 31),
        extraction_method="pdf_text",
        ocr_confidence=Decimal("1.0000"),
    )
    base.update(overrides)
    return InvoiceValidationInput(**base)


def test_validator_rules_unit() -> None:
    assert validate_invoice_rules(_clean_val_input()) == []

    # Discontinued state 25 & 28
    codes_25 = {i.rule_code for i in validate_invoice_rules(_clean_val_input(supplier_gstin=_make_gstin("25")))}
    assert "GSTIN_DISCONTINUED_STATE" in codes_25

    # Bad checksum
    valid_sup = _make_gstin("27")
    bad_sup = valid_sup[:-1] + ("A" if valid_sup[-1] != "A" else "B")
    codes_chk = {i.rule_code for i in validate_invoice_rules(_clean_val_input(supplier_gstin=bad_sup))}
    assert "GSTIN_CHECKSUM" in codes_chk

    # Buyer mismatch
    codes_buyer = {
        i.rule_code for i in validate_invoice_rules(_clean_val_input(buyer_gstin=_make_gstin("24", "AABCP4821K")))
    }
    assert "BUYER_GSTIN_MISMATCH" in codes_buyer

    # Date outside FY & missing
    assert "FY_OUT_OF_RANGE" in {
        i.rule_code for i in validate_invoice_rules(_clean_val_input(invoice_date=date(2024, 3, 28)))
    }
    assert "INV_DATE_MISSING" in {
        i.rule_code for i in validate_invoice_rules(_clean_val_input(invoice_date=None))
    }

    # Intra-state with IGST & unequal CGST/SGST
    codes_intra = {
        i.rule_code
        for i in validate_invoice_rules(
            _clean_val_input(
                cgst_total=Decimal("0.00"),
                sgst_total=Decimal("0.00"),
                igst_total=Decimal("180.00"),
            )
        )
    }
    assert "INTRA_STATE_IGST" in codes_intra

    codes_unequal = {
        i.rule_code
        for i in validate_invoice_rules(
            _clean_val_input(cgst_total=Decimal("95.00"), sgst_total=Decimal("85.00"))
        )
    }
    assert "CGST_SGST_UNEQUAL" in codes_unequal

    # Inter-state with CGST+SGST & missing IGST
    inter_sup = _make_gstin("24")
    codes_inter = {
        i.rule_code
        for i in validate_invoice_rules(_clean_val_input(supplier_gstin=inter_sup))
    }
    assert "INTER_STATE_CGST_SGST" in codes_inter
    assert "INTER_STATE_MISSING_IGST" in codes_inter

    # POS differs from client state
    codes_pos = {
        i.rule_code for i in validate_invoice_rules(_clean_val_input(place_of_supply_code="29"))
    }
    assert "POS_VS_CLIENT_STATE" in codes_pos

    # Grand total mismatch & excessive round-off & implicit round-off
    assert "GRAND_TOTAL_MISMATCH" in {
        i.rule_code for i in validate_invoice_rules(_clean_val_input(grand_total=Decimal("1205.00")))
    }
    assert "IMPLICIT_ROUND_OFF" in {
        i.rule_code for i in validate_invoice_rules(_clean_val_input(grand_total=Decimal("1180.40")))
    }
    assert "EXCESSIVE_ROUND_OFF" in {
        i.rule_code
        for i in validate_invoice_rules(
            _clean_val_input(round_off=Decimal("2.40"), grand_total=Decimal("1182.40"))
        )
    }

    # Low OCR confidence
    assert "LOW_OCR_CONFIDENCE" in {
        i.rule_code
        for i in validate_invoice_rules(
            _clean_val_input(extraction_method="ocr_tesseract", ocr_confidence=Decimal("0.6500"))
        )
    }


def test_sanitizer_and_llm_retry(monkeypatch) -> None:
    raw = {
        "supplier_name": "Test Co",
        "supplier_gstin": " 27aabca-4123d1z5 ",
        "buyer_gstin": "27aabcs1429b1zu",
        "invoice_number": " INV/25/009 ",
        "invoice_date": "15/08/2025",
        "place_of_supply_code": "27",
        "reverse_charge": False,
        "taxable_total": "₹ 1,000.00",
        "cgst_total": "Rs. 90.00",
        "sgst_total": "INR 90.00",
        "igst_total": "0",
        "cess_total": None,
        "round_off": "(0.20)",
        "grand_total": "₹1,179.80",
        "line_items": [
            {
                "line_no": 1,
                "description": "Bolts",
                "hsn_sac": "7318",
                "quantity": "2",
                "rate": "500.00",
                "taxable_value": "₹ 1,000.00",
                "gst_rate": "18",
                "cgst_amount": "90.00",
                "sgst_amount": "90.00",
                "igst_amount": "0.00",
                "line_total": "1,180.00",
            }
        ],
    }
    sanitized = sanitize_extracted_payload(raw)
    assert sanitized["supplier_gstin"] == "27AABCA4123D1Z5"
    assert sanitized["buyer_gstin"] == "27AABCS1429B1ZU"
    assert sanitized["invoice_date"] == "2025-08-15"
    assert sanitized["taxable_total"] == "1000.00"
    assert sanitized["round_off"] == "-0.20"

    calls = {"n": 0}

    def fake_invoke(_prompt, _settings):
        calls["n"] += 1
        if calls["n"] == 1:
            return "{not valid json"
        return json.dumps(raw)

    import app.services.llm_structurer as llm_mod

    monkeypatch.setattr(llm_mod, "_invoke_provider", fake_invoke)
    validated, _ = extract_invoice_with_llm("dummy text", Settings())
    assert calls["n"] == 2
    assert validated.grand_total == Decimal("1179.80")


def test_opencv_preprocessing_on_synthetic_scan() -> None:
    scan_path = DATASET_DIR / "scans" / "clean_scan_001.jpg"
    img = cv2.imread(str(scan_path))
    assert img is not None
    processed = preprocess_image_for_ocr(img)
    assert processed.ndim == 2
    assert processed.shape[1] >= 1600
    assert processed.shape[0] > processed.shape[1]  # portrait orientation preserved (no 90° flip)


def _gt_to_extracted(rec: dict) -> ExtractedInvoice:
    return ExtractedInvoice(
        supplier_name=rec["supplier_name"],
        supplier_gstin=rec["supplier_gstin"],
        buyer_gstin=rec["buyer_gstin"],
        invoice_number=rec["invoice_number"],
        invoice_date=rec["invoice_date"],
        place_of_supply_code=rec["place_of_supply_code"],
        reverse_charge=rec["reverse_charge"],
        taxable_total=rec["taxable_total"],
        cgst_total=rec["cgst_total"],
        sgst_total=rec["sgst_total"],
        igst_total=rec["igst_total"],
        cess_total=rec["cess_total"],
        round_off=rec["round_off"],
        grand_total=rec["grand_total"],
        line_items=[ExtractedLineItem(**item) for item in rec["line_items"]],
    )


def test_15_file_mixed_batch_and_watched_folder(tmp_path: Path, monkeypatch) -> None:
    gt_records = json.loads((DATASET_DIR / "ground_truth.json").read_text(encoding="utf-8"))
    by_filename = {r["filename"]: r for r in gt_records}

    # Pick 15 mixed files from synthetic_dataset/ targeting sharma-traders:
    # 3 clean PDFs (including pdfs/clean_002.pdf and pdfs/clean_012.pdf which are duplicated below),
    # 3 clean scans, 1 bad checksum, 1 wrong-client buyer GSTIN, 1 intra-state IGST,
    # 1 arithmetic error, 1 out-of-FY date, 1 low-OCR scan, 1 discontinued state,
    # 1 exact duplicate PDF, 1 reformatted duplicate PDF.
    sharma_clean_pdfs = [
        r for r in gt_records if r["file_type"] == "pdf" and not r["planted_errors"] and r["client_code"] == "sharma-traders"
    ]
    sharma_clean_scans = [
        r for r in gt_records if r["file_type"] == "scan" and not r["planted_errors"] and r["client_code"] == "sharma-traders"
    ]

    def pick_error(code: str, ftype: str | None = None) -> dict:
        for r in gt_records:
            if code in r["planted_errors"] and (ftype is None or r["file_type"] == ftype):
                return r
        raise AssertionError(f"Missing {code} in ground_truth.json")

    # Find exact dup PDF and ensure its clean source PDF is included first
    dup_exact_rec = pick_error("DUPLICATE_EXACT", "pdf")
    clean_for_dup_exact = next(
        r for r in gt_records if not r["planted_errors"] and r["file_type"] == "pdf" and r["invoice_number"] == dup_exact_rec["invoice_number"]
    )
    dup_reformat_rec = pick_error("DUPLICATE_REFORMATTED_NO", "pdf")
    clean_for_dup_reformat = next(
        r
        for r in gt_records
        if not r["planted_errors"]
        and r["file_type"] == "pdf"
        and r["supplier_gstin"] == dup_reformat_rec["supplier_gstin"]
        and r["invoice_number"].replace("/", "-") == dup_reformat_rec["invoice_number"]
    )
    third_clean_pdf = next(
        r for r in sharma_clean_pdfs if r["filename"] not in {clean_for_dup_exact["filename"], clean_for_dup_reformat["filename"]}
    )

    batch_specs: list[tuple[dict, str]] = [
        (clean_for_dup_exact, "READY_TO_APPROVE"),
        (clean_for_dup_reformat, "READY_TO_APPROVE"),
        (third_clean_pdf, "READY_TO_APPROVE"),
        (sharma_clean_scans[0], "READY_TO_APPROVE"),
        (sharma_clean_scans[1], "READY_TO_APPROVE"),
        (sharma_clean_scans[2], "READY_TO_APPROVE"),
        (pick_error("GSTIN_CHECKSUM"), "GSTIN_CHECKSUM"),
        (pick_error("WRONG_CLIENT_BUYER_GSTIN"), "BUYER_GSTIN_MISMATCH"),
        (pick_error("TAX_SPLIT_INTRA_IGST"), "INTRA_STATE_IGST"),
        (pick_error("GRAND_TOTAL_MISMATCH"), "GRAND_TOTAL_MISMATCH"),
        (pick_error("DATE_OUTSIDE_FY"), "FY_OUT_OF_RANGE"),
        (pick_error("LOW_CONTRAST_SCAN", "scan"), "LOW_OCR_CONFIDENCE"),
        (pick_error("GSTIN_DISCONTINUED_STATE"), "GSTIN_DISCONTINUED_STATE"),
        (dup_exact_rec, "DUPLICATE_FILE_HASH"),
        (dup_reformat_rec, "DUPLICATE_INVOICE"),
    ]
    assert len(batch_specs) == 15

    # Note: clean_for_dup_exact / clean_for_dup_reformat may belong to patel-hardware if index was odd;
    # determine which client each clean dup pair uses and upload to that client, or adjust buyer_gstin if needed.
    # Let's upload each file to its own client_code (and wrong-client error to sharma-traders),
    # or map expected client_code cleanly!
    db_path = tmp_path / "day2.db"
    storage_dir = tmp_path / "storage"
    watch_dir = tmp_path / "inbox_watch"
    test_engine = create_db_engine(f"sqlite:///{db_path.as_posix()}")
    TestSession = sessionmaker(bind=test_engine, autoflush=False, autocommit=False, expire_on_commit=False)

    Base.metadata.create_all(bind=test_engine)
    with TestSession() as db:
        seed_initial_data(db)

    test_settings = Settings(
        DATABASE_URL=f"sqlite:///{db_path.as_posix()}",
        STORAGE_DIR=str(storage_dir),
        INBOX_WATCH_DIR=str(watch_dir),
        JWT_SECRET="test-secret-key-for-pytest-only-32chars",
        SEED_SAMPLE_DATA=False,
        LLM_PROVIDER="gemini",
        GEMINI_API_KEY="test-key",
    )

    import app.config as cfg_mod
    import app.database as db_mod
    import app.main as main_mod
    import app.services.pipeline as pipeline_mod

    monkeypatch.setattr(main_mod, "engine", test_engine)
    monkeypatch.setattr(main_mod, "SessionLocal", TestSession)
    monkeypatch.setattr(db_mod, "engine", test_engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestSession)
    monkeypatch.setattr(pipeline_mod, "SessionLocal", TestSession)
    monkeypatch.setattr(cfg_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(pipeline_mod, "get_settings", lambda: test_settings)

    # Route extractor using marker tag in raw_text mapped to ground_truth record
    def fake_extract_doc(file_path: Path, _settings: Settings) -> ExtractionResult:
        # Match by sha256 against dataset files to identify exact record deterministically
        import hashlib

        h = hashlib.sha256(file_path.read_bytes()).hexdigest()
        matched = None
        for rec in gt_records:
            if hashlib.sha256((DATASET_DIR / rec["filename"]).read_bytes()).hexdigest() == h:
                matched = rec
                break
        assert matched is not None
        is_scan = matched["file_type"] == "scan"
        is_low_ocr = "LOW_CONTRAST_SCAN" in matched["planted_errors"]
        conf = Decimal("0.6200") if is_low_ocr else (Decimal("0.9100") if is_scan else Decimal("1.0000"))
        method = "ocr_tesseract" if is_scan else "pdf_text"
        return ExtractionResult(
            raw_text=f"SYNTH_REC::{matched['filename']}",
            extraction_method=method,
            ocr_confidence=conf,
        )

    def fake_llm(raw_text: str, _settings: Settings) -> tuple[ExtractedInvoice, str]:
        assert raw_text.startswith("SYNTH_REC::")
        fname = raw_text.split("::", 1)[1]
        rec = by_filename[fname]
        ext = _gt_to_extracted(rec)
        return ext, ext.model_dump_json()

    monkeypatch.setattr(pipeline_mod, "extract_document_text", fake_extract_doc)
    monkeypatch.setattr(pipeline_mod, "extract_invoice_with_llm", fake_llm)

    def override_get_db():
        with TestSession() as s:
            yield s

    app = create_app()
    app.dependency_overrides[db_mod.get_db] = override_get_db
    app.dependency_overrides[cfg_mod.get_settings] = lambda: test_settings

    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"email": "admin@cafirm.local", "password": "Admin@123"}).status_code == 200
        clients = client.get("/api/clients").json()
        by_code = {c["code"]: c for c in clients}

        # Verify single multi-file batch upload endpoint accepts multiple files at once
        sharma = by_code["sharma-traders"]
        sharma_fy = sharma["financial_years"][0]["id"]
        multi_paths = [
            DATASET_DIR / sharma_clean_pdfs[4]["filename"],
            DATASET_DIR / sharma_clean_scans[3]["filename"],
        ]
        with multi_paths[0].open("rb") as f0, multi_paths[1].open("rb") as f1:
            multi_res = client.post(
                f"/api/clients/{sharma['id']}/invoices/upload",
                data={"fy_id": str(sharma_fy)},
                files=[
                    ("files", (multi_paths[0].name, f0, "application/pdf")),
                    ("files", (multi_paths[1].name, f1, "image/jpeg")),
                ],
            )
        assert multi_res.status_code == 202
        assert len(multi_res.json()) == 2
        for queued_item in multi_res.json():
            d = client.get(f"/api/clients/{sharma['id']}/invoices/{queued_item['id']}").json()
            assert d["status"] == "READY_TO_APPROVE"

        # 15 mixed files covering every Day 2 verification category
        for rec, expected_rule in batch_specs:
            target_client = by_code[rec["client_code"]]
            fy_id = target_client["financial_years"][0]["id"]
            fpath = DATASET_DIR / rec["filename"]
            with fpath.open("rb") as fh:
                res = client.post(
                    f"/api/clients/{target_client['id']}/invoices/upload",
                    data={"fy_id": str(fy_id)},
                    files={"files": (fpath.name, fh, "application/octet-stream")},
                )
            assert res.status_code == 202
            inv_id = res.json()[0]["id"]
            detail = client.get(f"/api/clients/{target_client['id']}/invoices/{inv_id}").json()

            if expected_rule == "READY_TO_APPROVE":
                assert detail["status"] == "READY_TO_APPROVE", f"{rec['filename']}: {detail['validation_results']}"
                assert detail["validation_results"] == []
            else:
                assert detail["status"] == "NEEDS_REVIEW", f"{rec['filename']}: {detail['status']}"
                rule_codes = {v["rule_code"] for v in detail["validation_results"]}
                assert expected_rule in rule_codes, f"{rec['filename']} got {rule_codes}, expected {expected_rule}"

    # Watched folder ingestion test (Checklist #4)
    watched_target_dir = watch_dir / "sharma-traders" / "2025-26"
    watched_target_dir.mkdir(parents=True, exist_ok=True)
    watched_file = watched_target_dir / "drop_clean_watch.pdf"
    shutil.copyfile(DATASET_DIR / sharma_clean_pdfs[3]["filename"], watched_file)

    ingested_id = ingest_watched_file(watched_file, settings=test_settings, session_factory=TestSession)
    assert ingested_id is not None
    assert not watched_file.exists()
    assert (watched_target_dir / "_processed" / "drop_clean_watch.pdf").is_file()

    with TestSession() as db:
        inv = db.get(Invoice, ingested_id)
        assert inv is not None
        assert inv.status == "READY_TO_APPROVE"
        assert inv.document.source == "watched_folder"
