import csv
import io
import sys
import xml.etree.ElementTree as ET
from datetime import date
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
DATASET_DIR = REPO_ROOT / "synthetic_dataset"
sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings
from app.database import Base, create_db_engine
from app.main import create_app, seed_initial_data
from app.models import AuditLog, Client, FinancialYear, Invoice
from app.schemas import ExtractedInvoice, ExtractedLineItem
from app.services.validator import compute_gstin_checksum


def _valid_gstin(state: str, pan: str = "AABCS1429B") -> str:
    prefix = f"{state}{pan}1Z"
    return prefix + compute_gstin_checksum(prefix)


def _setup_test_app(tmp_path: Path, monkeypatch):
    db_path = tmp_path / "day3.db"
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

    def override_get_db():
        with TestSession() as s:
            yield s

    app = create_app()
    app.dependency_overrides[db_mod.get_db] = override_get_db
    app.dependency_overrides[cfg_mod.get_settings] = lambda: test_settings
    return app, TestSession, pipeline_mod


def test_review_queue_edit_approve_reject_exports_and_dashboard(tmp_path: Path, monkeypatch) -> None:
    app, TestSession, pipeline_mod = _setup_test_app(tmp_path, monkeypatch)

    valid_sup_27 = _valid_gstin("27", "AABCA4123D")
    bad_checksum_sup = valid_sup_27[:-1] + ("A" if valid_sup_27[-1] != "A" else "B")

    with TestSession() as db:
        sharma = db.query(Client).filter(Client.code == "sharma-traders").one()
        patel = db.query(Client).filter(Client.code == "patel-hardware").one()
        sharma_fy = db.query(FinancialYear).filter(FinancialYear.client_id == sharma.id).one()

    # Queue 3 invoices:
    # 1) Clean bill from "M/s Shah & Sons" (tests '&' XML escaping + READY_TO_APPROVE)
    # 2) Planted-error bill (bad GSTIN checksum + intra-state IGST + implicit round-off -> NEEDS_REVIEW)
    # 3) Clean bill for bulk-approve check
    extracted_queue: list[ExtractedInvoice] = [
        ExtractedInvoice(
            supplier_name="M/s Shah & Sons",
            supplier_gstin=valid_sup_27,
            buyer_gstin=sharma.gstin,
            invoice_number="INV/25-26/001",
            invoice_date="2025-05-12",
            place_of_supply_code="27",
            reverse_charge=False,
            taxable_total=Decimal("1000.00"),
            cgst_total=Decimal("90.00"),
            sgst_total=Decimal("90.00"),
            igst_total=Decimal("0.00"),
            cess_total=Decimal("0.00"),
            round_off=Decimal("0.20"),
            grand_total=Decimal("1180.20"),
            line_items=[
                ExtractedLineItem(
                    line_no=1,
                    description="Steel Fasteners",
                    hsn_sac="7318",
                    quantity=Decimal("2.0000"),
                    rate=Decimal("500.00"),
                    taxable_value=Decimal("1000.00"),
                    gst_rate=Decimal("18.00"),
                    cgst_amount=Decimal("90.00"),
                    sgst_amount=Decimal("90.00"),
                    igst_amount=Decimal("0.00"),
                    line_total=Decimal("1180.00"),
                )
            ],
        ),
        ExtractedInvoice(
            supplier_name="Broken Vendor Co",
            supplier_gstin=bad_checksum_sup,
            buyer_gstin=sharma.gstin,
            invoice_number="INV/25-26/002",
            invoice_date="2025-05-14",
            place_of_supply_code="27",
            reverse_charge=False,
            taxable_total=Decimal("1000.00"),
            cgst_total=Decimal("0.00"),
            sgst_total=Decimal("0.00"),
            igst_total=Decimal("180.00"),  # Wrong: intra-state IGST
            cess_total=Decimal("0.00"),
            round_off=Decimal("0.00"),
            grand_total=Decimal("1180.30"),  # Implicit round-off warning
            line_items=[
                ExtractedLineItem(
                    line_no=1,
                    description="Copper Wire",
                    hsn_sac="8544",
                    quantity=Decimal("1.0000"),
                    rate=Decimal("1000.00"),
                    taxable_value=Decimal("1000.00"),
                    gst_rate=Decimal("18.00"),
                    cgst_amount=Decimal("0.00"),
                    sgst_amount=Decimal("0.00"),
                    igst_amount=Decimal("180.00"),
                    line_total=Decimal("1180.00"),
                )
            ],
        ),
        ExtractedInvoice(
            supplier_name="Clean Bulk Supplier",
            supplier_gstin=_valid_gstin("27", "AABCV9082L"),
            buyer_gstin=sharma.gstin,
            invoice_number="INV/25-26/003",
            invoice_date="2025-05-15",
            place_of_supply_code="27",
            reverse_charge=False,
            taxable_total=Decimal("500.00"),
            cgst_total=Decimal("45.00"),
            sgst_total=Decimal("45.00"),
            igst_total=Decimal("0.00"),
            cess_total=Decimal("0.00"),
            round_off=Decimal("0.00"),
            grand_total=Decimal("590.00"),
            line_items=[
                ExtractedLineItem(
                    line_no=1,
                    description="Packaging Cartons",
                    hsn_sac="4819",
                    quantity=Decimal("10.0000"),
                    rate=Decimal("50.00"),
                    taxable_value=Decimal("500.00"),
                    gst_rate=Decimal("18.00"),
                    cgst_amount=Decimal("45.00"),
                    sgst_amount=Decimal("45.00"),
                    igst_amount=Decimal("0.00"),
                    line_total=Decimal("590.00"),
                )
            ],
        ),
    ]

    idx_counter = {"i": 0}

    def fake_llm(_text, _settings):
        ext = extracted_queue[idx_counter["i"]]
        idx_counter["i"] += 1
        return ext, ext.model_dump_json()

    monkeypatch.setattr(pipeline_mod, "extract_invoice_with_llm", fake_llm)

    pdf1 = DATASET_DIR / "pdfs" / "clean_002.pdf"
    pdf2 = DATASET_DIR / "pdfs" / "clean_004.pdf"
    pdf3 = DATASET_DIR / "pdfs" / "clean_006.pdf"

    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"email": "admin@cafirm.local", "password": "Admin@123"}).status_code == 200
        with pdf1.open("rb") as f1, pdf2.open("rb") as f2, pdf3.open("rb") as f3:
            up_res = client.post(
                f"/api/clients/{sharma.id}/invoices/upload",
                data={"fy_id": str(sharma_fy.id)},
                files=[
                    ("files", ("inv1.pdf", f1, "application/pdf")),
                    ("files", ("inv2.pdf", f2, "application/pdf")),
                    ("files", ("inv3.pdf", f3, "application/pdf")),
                ],
            )
        assert up_res.status_code == 202
        inv1_id, inv2_id, inv3_id = [r["id"] for r in up_res.json()]

        # 1. File streaming + strict client isolation
        file_ok = client.get(f"/api/clients/{sharma.id}/invoices/{inv1_id}/file")
        assert file_ok.status_code == 200
        assert file_ok.content.startswith(b"%PDF-")
        file_iso = client.get(f"/api/clients/{patel.id}/invoices/{inv1_id}/file")
        assert file_iso.status_code == 404

        # 2. Review queue ordering: NEEDS_REVIEW (#2) must appear BEFORE READY_TO_APPROVE (#1, #3)
        q_res = client.get(f"/api/clients/{sharma.id}/review-queue?fy_id={sharma_fy.id}")
        assert q_res.status_code == 200
        queue = q_res.json()
        assert [q["id"] for q in queue] == [inv2_id, inv1_id, inv3_id]
        assert queue[0]["status"] == "NEEDS_REVIEW"
        assert queue[0]["error_count"] >= 2

        # 3. Approve blocked while ERRORs exist
        block_res = client.post(f"/api/clients/{sharma.id}/invoices/{inv2_id}/approve")
        assert block_res.status_code == 422

        # 4. Bulk approve ignores NEEDS_REVIEW (#2) and approves READY_TO_APPROVE (#3), leaving #1 unapproved for moment
        bulk_res = client.post(
            f"/api/clients/{sharma.id}/invoices/bulk-approve",
            json={"invoice_ids": [inv2_id, inv3_id]},
        )
        assert bulk_res.status_code == 200
        assert bulk_res.json()["approved_ids"] == [inv3_id]
        assert bulk_res.json()["skipped"][0]["id"] == inv2_id

        # 5. Export BEFORE #1 and #2 are approved -> ONLY #3 appears!
        pre_export = client.get(f"/api/clients/{sharma.id}/exports/preview?fy_id={sharma_fy.id}").json()
        assert pre_export["approved_count"] == 1
        assert [i["id"] for i in pre_export["invoices"]] == [inv3_id]

        # 6. PATCH #2 to fix supplier_gstin, CGST/SGST tax split, and round_off -> clears errors & writes FIELD_EDIT diffs
        patch_res = client.patch(
            f"/api/clients/{sharma.id}/invoices/{inv2_id}",
            json={
                "supplier_gstin": valid_sup_27,
                "cgst_total": "90.00",
                "sgst_total": "90.00",
                "igst_total": "0.00",
                "round_off": "0.30",
                "grand_total": "1180.30",
                "line_items": [
                    {
                        "line_no": 1,
                        "description": "Copper Wire",
                        "hsn_sac": "8544",
                        "quantity": "1.0000",
                        "rate": "1000.00",
                        "taxable_value": "1000.00",
                        "gst_rate": "18.00",
                        "cgst_amount": "90.00",
                        "sgst_amount": "90.00",
                        "igst_amount": "0.00",
                        "line_total": "1180.00",
                    }
                ],
            },
        )
        assert patch_res.status_code == 200
        patched = patch_res.json()
        assert patched["status"] == "READY_TO_APPROVE"
        assert patched["validation_results"] == []

        # Approve #1 (M/s Shah & Sons) and #2
        assert client.post(f"/api/clients/{sharma.id}/invoices/{inv1_id}/approve").status_code == 200
        assert client.post(f"/api/clients/{sharma.id}/invoices/{inv2_id}/approve").status_code == 200

        # 7. Dashboard summary verification
        dash = client.get(f"/api/dashboard/summary?client_id={sharma.id}&fy_id={sharma_fy.id}").json()
        assert dash["status_counts"]["APPROVED"] == 3
        assert dash["status_counts"]["NEEDS_REVIEW"] == 0
        assert dash["financial_totals"]["approved"]["grand_total"] == "2950.50"

        # 8. Export CSV (UTF-8 BOM + 15 columns + 3 rows)
        csv_res = client.get(f"/api/clients/{sharma.id}/exports/csv?fy_id={sharma_fy.id}&month=2025-05")
        assert csv_res.status_code == 200
        assert csv_res.content.startswith(b"\xef\xbb\xbf")
        rows = list(csv.reader(io.StringIO(csv_res.content.decode("utf-8-sig"))))
        assert len(rows) == 4  # header + 3 approved invoices
        assert len(rows[0]) == 15

        # 9. Export Tally Purchase XML (parses cleanly, escapes '&', zero-sum <AMOUNT> per voucher)
        xml_res = client.get(f"/api/clients/{sharma.id}/exports/tally-xml?fy_id={sharma_fy.id}&month=2025-05")
        assert xml_res.status_code == 200
        root = ET.fromstring(xml_res.text)
        assert root.findtext(".//SVCURRENTCOMPANY") == sharma.tally_company_name
        vouchers = root.findall(".//VOUCHER")
        assert len(vouchers) == 3
        guids = [v.findtext("GUID") for v in vouchers]
        assert len(set(guids)) == 3
        assert any(v.findtext("PARTYLEDGERNAME") == "M/s Shah & Sons" for v in vouchers)
        for v in vouchers:
            amounts = [Decimal(a.text) for a in v.findall(".//ALLLEDGERENTRIES.LIST/AMOUNT")]
            assert sum(amounts, Decimal("0.00")) == Decimal("0.00")

        # 10. Export Tally Masters XML
        masters_res = client.get(f"/api/clients/{sharma.id}/exports/tally-masters-xml?fy_id={sharma_fy.id}")
        assert masters_res.status_code == 200
        m_root = ET.fromstring(masters_res.text)
        ledgers = m_root.findall(".//LEDGER")
        assert len(ledgers) >= 2
        assert all(l.findtext("PARENT") == "Sundry Creditors" for l in ledgers)

        # 11. Export Monthly Purchase Register .xlsx (3 sheets)
        xlsx_res = client.get(
            f"/api/clients/{sharma.id}/exports/monthly-register?fy_id={sharma_fy.id}&month=2025-05&format=xlsx"
        )
        assert xlsx_res.status_code == 200
        wb = load_workbook(io.BytesIO(xlsx_res.content))
        assert wb.sheetnames == ["Summary", "Purchase Register", "HSN Summary"]
        assert wb["Summary"].cell(4, 2).value == 3
        assert wb["Purchase Register"].max_row == 5  # header + 3 bills + TOTAL row

    # Verify audit_logs recorded FIELD_EDIT, STATUS_CHANGE, and EXPORT
    with TestSession() as db:
        actions = {row.action for row in db.query(AuditLog).all()}
        assert {"UPLOAD", "VALIDATE", "FIELD_EDIT", "STATUS_CHANGE", "EXPORT"}.issubset(actions)
        sup_diff = (
            db.query(AuditLog)
            .filter(AuditLog.invoice_id == inv2_id, AuditLog.action == "FIELD_EDIT", AuditLog.field_name == "supplier_gstin")
            .one()
        )
        assert sup_diff.old_value == bad_checksum_sup
        assert sup_diff.new_value == valid_sup_27


def test_reject_frees_duplicate_and_unbalanced_tally_blocked(tmp_path: Path, monkeypatch) -> None:
    app, TestSession, pipeline_mod = _setup_test_app(tmp_path, monkeypatch)
    valid_sup_27 = _valid_gstin("27", "AABCA4123D")

    with TestSession() as db:
        sharma = db.query(Client).filter(Client.code == "sharma-traders").one()
        sharma_fy = db.query(FinancialYear).filter(FinancialYear.client_id == sharma.id).one()

    dup_ext = ExtractedInvoice(
        supplier_name="Dup Vendor",
        supplier_gstin=valid_sup_27,
        buyer_gstin=sharma.gstin,
        invoice_number="INV/25-26/999",
        invoice_date="2025-06-10",
        place_of_supply_code="27",
        reverse_charge=False,
        taxable_total=Decimal("100.00"),
        cgst_total=Decimal("9.00"),
        sgst_total=Decimal("9.00"),
        igst_total=Decimal("0.00"),
        cess_total=Decimal("0.00"),
        round_off=Decimal("0.00"),
        grand_total=Decimal("118.00"),
        line_items=[
            ExtractedLineItem(
                line_no=1,
                description="Item A",
                hsn_sac="7318",
                quantity=Decimal("1.0000"),
                rate=Decimal("100.00"),
                taxable_value=Decimal("100.00"),
                gst_rate=Decimal("18.00"),
                cgst_amount=Decimal("9.00"),
                sgst_amount=Decimal("9.00"),
                igst_amount=Decimal("0.00"),
                line_total=Decimal("118.00"),
            )
        ],
    )
    monkeypatch.setattr(pipeline_mod, "extract_invoice_with_llm", lambda _t, _s: (dup_ext, dup_ext.model_dump_json()))

    pdf1 = DATASET_DIR / "pdfs" / "clean_002.pdf"
    pdf2 = DATASET_DIR / "pdfs" / "clean_004.pdf"

    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"email": "admin@cafirm.local", "password": "Admin@123"}).status_code == 200
        with pdf1.open("rb") as f1, pdf2.open("rb") as f2:
            r = client.post(
                f"/api/clients/{sharma.id}/invoices/upload",
                data={"fy_id": str(sharma_fy.id)},
                files=[("files", ("a.pdf", f1, "application/pdf")), ("files", ("b.pdf", f2, "application/pdf"))],
            )
        id1, id2 = [x["id"] for x in r.json()]

        # id2 is flagged as DUPLICATE_INVOICE
        d2_before = client.get(f"/api/clients/{sharma.id}/invoices/{id2}").json()
        assert "DUPLICATE_INVOICE" in {v["rule_code"] for v in d2_before["validation_results"]}

        # Reject id1 -> re-validating id2 clears DUPLICATE_INVOICE!
        assert client.post(f"/api/clients/{sharma.id}/invoices/{id1}/reject", json={"reason": "Wrong scan"}).status_code == 200
        d2_after = client.patch(
            f"/api/clients/{sharma.id}/invoices/{id2}",
            json={"invoice_number": "INV/25-26/999"},
        ).json()
        assert d2_after["status"] == "READY_TO_APPROVE"
        assert d2_after["validation_results"] == []

        # Approve id2 and verify monthly-register CSV fallback
        assert client.post(f"/api/clients/{sharma.id}/invoices/{id2}/approve").status_code == 200
        reg_csv = client.get(
            f"/api/clients/{sharma.id}/exports/monthly-register?fy_id={sharma_fy.id}&format=csv"
        )
        assert reg_csv.status_code == 200
        assert reg_csv.content.startswith(b"\xef\xbb\xbf")

        # Tamper grand_total directly in DB to verify Tally XML refuses unbalanced voucher
        with TestSession() as db:
            inv_row = db.get(Invoice, id2)
            inv_row.grand_total = Decimal("999.00")
            db.commit()

        unbal = client.get(f"/api/clients/{sharma.id}/exports/tally-xml?fy_id={sharma_fy.id}")
        assert unbal.status_code == 422
        assert "unbalanced" in unbal.json()["detail"].lower()
