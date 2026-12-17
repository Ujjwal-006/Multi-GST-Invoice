import json
import sys
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import text

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
SCRIPTS_DIR = REPO_ROOT / "scripts"
sys.path.insert(0, str(BACKEND_DIR))
sys.path.insert(0, str(SCRIPTS_DIR))

from app.config import Settings
from app.database import Base, create_db_engine
from app.main import create_app, seed_initial_data
from app.models import AuditLog, Client, Document, Invoice, LineItem
from app.schemas import ExtractedInvoice, ExtractedLineItem
from app.services.extractor import extract_document_text
from app.services.validator import compute_gstin_checksum
from generate_synthetic_dataset import validate_gstin_checksum


def test_synthetic_dataset_distribution_and_checksums() -> None:
    dataset_dir = REPO_ROOT / "synthetic_dataset"
    gt_path = dataset_dir / "ground_truth.json"
    assert gt_path.exists(), "Run scripts/generate_synthetic_dataset.py first"

    records = json.loads(gt_path.read_text(encoding="utf-8"))
    assert len(records) == 150

    clean_pdfs = [r for r in records if r["file_type"] == "pdf" and not r["planted_errors"]]
    clean_scans = [r for r in records if r["file_type"] == "scan" and not r["planted_errors"]]
    err_pdfs = [r for r in records if r["file_type"] == "pdf" and r["planted_errors"]]
    err_scans = [r for r in records if r["file_type"] == "scan" and r["planted_errors"]]

    assert len(clean_pdfs) == 65
    assert len(clean_scans) == 35
    assert len(err_pdfs) == 30
    assert len(err_scans) == 20

    for rec in records:
        assert (dataset_dir / rec["filename"]).is_file(), f"Missing file: {rec['filename']}"

    for rec in clean_pdfs + clean_scans:
        assert validate_gstin_checksum(rec["supplier_gstin"]), rec["supplier_gstin"]
        assert validate_gstin_checksum(rec["buyer_gstin"]), rec["buyer_gstin"]

    checksum_err = [r for r in records if "GSTIN_CHECKSUM" in r["planted_errors"]]
    assert len(checksum_err) == 4
    for rec in checksum_err:
        assert not validate_gstin_checksum(rec["supplier_gstin"])


def test_backend_wal_seed_and_upload_persistence(tmp_path: Path, monkeypatch) -> None:
    db_path = tmp_path / "test_inbox.db"
    storage_dir = tmp_path / "storage"
    watch_dir = tmp_path / "inbox_watch"
    test_engine = create_db_engine(f"sqlite:///{db_path.as_posix()}")

    from sqlalchemy.orm import sessionmaker

    TestSession = sessionmaker(bind=test_engine, autoflush=False, autocommit=False, expire_on_commit=False)

    Base.metadata.create_all(bind=test_engine)
    with TestSession() as db:
        seed_initial_data(db)
        journal_mode = db.execute(text("PRAGMA journal_mode;")).scalar_one()
        fk_on = db.execute(text("PRAGMA foreign_keys;")).scalar_one()
        assert str(journal_mode).lower() == "wal"
        assert fk_on == 1

        clients = db.query(Client).order_by(Client.id.asc()).all()
        assert len(clients) == 2
        assert clients[0].code == "sharma-traders"
        assert compute_gstin_checksum(clients[0].gstin[:14]) == clients[0].gstin[-1]
        assert clients[1].code == "patel-hardware"
        assert compute_gstin_checksum(clients[1].gstin[:14]) == clients[1].gstin[-1]

    import app.config as cfg_mod
    import app.database as db_mod
    import app.main as main_mod
    import app.services.pipeline as pipeline_mod

    test_settings = Settings(
        DATABASE_URL=f"sqlite:///{db_path.as_posix()}",
        STORAGE_DIR=str(storage_dir),
        INBOX_WATCH_DIR=str(watch_dir),
        JWT_SECRET="test-secret-key-for-pytest-only-32chars",
        SEED_SAMPLE_DATA=False,
        LLM_PROVIDER="gemini",
        GEMINI_API_KEY="",
    )

    def override_get_db():
        with TestSession() as s:
            yield s

    monkeypatch.setattr(main_mod, "engine", test_engine)
    monkeypatch.setattr(main_mod, "SessionLocal", TestSession)
    monkeypatch.setattr(db_mod, "engine", test_engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestSession)
    monkeypatch.setattr(pipeline_mod, "SessionLocal", TestSession)
    monkeypatch.setattr(cfg_mod, "get_settings", lambda: test_settings)
    monkeypatch.setattr(pipeline_mod, "get_settings", lambda: test_settings)

    app = create_app()
    app.dependency_overrides[db_mod.get_db] = override_get_db
    app.dependency_overrides[cfg_mod.get_settings] = lambda: test_settings

    sample_pdf = REPO_ROOT / "synthetic_dataset" / "pdfs" / "clean_002.pdf"
    assert sample_pdf.exists()
    ext_res = extract_document_text(sample_pdf, test_settings)
    assert ext_res.extraction_method == "pdf_text"
    assert "TAX INVOICE" in ext_res.raw_text

    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"email": "admin@cafirm.local", "password": "Admin@123"}).status_code == 200
        res_clients = client.get("/api/clients")
        assert res_clients.status_code == 200
        clients_json = res_clients.json()
        sharma = next(c for c in clients_json if c["code"] == "sharma-traders")
        patel = next(c for c in clients_json if c["code"] == "patel-hardware")
        fy_id = sharma["financial_years"][0]["id"]

        # 1) Unconfigured LLM key -> background task marks FAILED with GEMINI_API_KEY guidance
        with sample_pdf.open("rb") as f:
            res_queued = client.post(
                f"/api/clients/{sharma['id']}/invoices/upload",
                data={"fy_id": str(fy_id)},
                files={"files": ("clean_002.pdf", f, "application/pdf")},
            )
        assert res_queued.status_code == 202
        failed_id = res_queued.json()[0]["id"]
        detail_failed = client.get(f"/api/clients/{sharma['id']}/invoices/{failed_id}").json()
        assert detail_failed["status"] == "FAILED"
        assert "GEMINI_API_KEY" in detail_failed["error_message"]

        # 2) Successful upload with strict ExtractedInvoice Decimal output -> READY_TO_APPROVE
        fake_extracted = ExtractedInvoice(
            supplier_name="Apex Industrial Supplies LLP",
            supplier_gstin="27AABCA4123D1Z1",
            buyer_gstin=sharma["gstin"],
            invoice_number="INV/25-26/102",
            invoice_date="2025-07-15",
            place_of_supply_code="27",
            reverse_charge=False,
            taxable_total=Decimal("1000.00"),
            cgst_total=Decimal("90.00"),
            sgst_total=Decimal("90.00"),
            igst_total=Decimal("0.00"),
            cess_total=Decimal("0.00"),
            round_off=Decimal("0.00"),
            grand_total=Decimal("1180.00"),
            line_items=[
                ExtractedLineItem(
                    line_no=1,
                    description="MS Hex Bolts M12x50",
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
        )
        # Ensure supplier GSTIN has valid checksum
        sup_prefix = "27AABCA4123D1Z"
        fake_extracted.supplier_gstin = sup_prefix + compute_gstin_checksum(sup_prefix)

        monkeypatch.setattr(
            pipeline_mod,
            "extract_invoice_with_llm",
            lambda _text, _settings: (fake_extracted, fake_extracted.model_dump_json()),
        )

        with sample_pdf.open("rb") as f:
            res_ok = client.post(
                f"/api/clients/{sharma['id']}/invoices/upload",
                data={"fy_id": str(fy_id)},
                files={"files": ("clean_002.pdf", f, "application/pdf")},
            )
        assert res_ok.status_code == 202
        ok_id = res_ok.json()[0]["id"]
        inv_json = client.get(f"/api/clients/{sharma['id']}/invoices/{ok_id}").json()
        assert inv_json["status"] == "READY_TO_APPROVE"
        assert inv_json["grand_total"] == "1180.00"
        assert len(inv_json["line_items"]) == 1

        # Tenant isolation check: Patel cannot fetch Sharma's invoice
        res_iso = client.get(f"/api/clients/{patel['id']}/invoices/{ok_id}")
        assert res_iso.status_code == 404

    with TestSession() as db:
        assert db.query(Document).count() == 2
        assert db.query(Invoice).count() == 2
        assert db.query(LineItem).count() == 1
        assert db.query(AuditLog).filter(AuditLog.action == "UPLOAD").count() == 2
        inv_row = db.get(Invoice, ok_id)
        assert isinstance(inv_row.grand_total, Decimal)
        assert inv_row.grand_total == Decimal("1180.00")
