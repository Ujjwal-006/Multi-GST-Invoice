import sys
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
DATASET_DIR = REPO_ROOT / "synthetic_dataset"
sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings
from app.database import Base, create_db_engine
from app.main import create_app
from app.models import AuditLog, Client, FinancialYear
from app.schemas import ExtractedInvoice, ExtractedLineItem
from app.seed import run_startup_seed
from app.services.validator import compute_gstin_checksum


def _setup_app(tmp_path: Path, monkeypatch, seed_sample: bool = False):
    db_path = tmp_path / "sec.db"
    storage_dir = tmp_path / "storage"
    watch_dir = tmp_path / "inbox_watch"
    test_engine = create_db_engine(f"sqlite:///{db_path.as_posix()}")
    TestSession = sessionmaker(bind=test_engine, autoflush=False, autocommit=False, expire_on_commit=False)

    Base.metadata.create_all(bind=test_engine)

    test_settings = Settings(
        DATABASE_URL=f"sqlite:///{db_path.as_posix()}",
        STORAGE_DIR=str(storage_dir),
        INBOX_WATCH_DIR=str(watch_dir),
        JWT_SECRET="test-secret-key-for-pytest-only-32chars",
        SEED_SAMPLE_DATA=seed_sample,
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

    with TestSession() as db:
        from app.seed import seed_clients_and_fys, seed_users

        seed_users(db)
        seed_clients_and_fys(db, include_rao=True)
        if seed_sample:
            run_startup_seed(db, test_settings)

    def override_get_db():
        with TestSession() as s:
            yield s

    app = create_app()
    app.dependency_overrides[db_mod.get_db] = override_get_db
    app.dependency_overrides[cfg_mod.get_settings] = lambda: test_settings
    return app, TestSession, pipeline_mod


def test_auth_rbac_upload_hardening_isolation_and_audit(tmp_path: Path, monkeypatch) -> None:
    app, TestSession, pipeline_mod = _setup_app(tmp_path, monkeypatch, seed_sample=False)

    sup_prefix = "27AABCA4123D1Z"
    sup_gstin = sup_prefix + compute_gstin_checksum(sup_prefix)

    with TestSession() as db:
        sharma = db.query(Client).filter(Client.code == "sharma-traders").one()
        patel = db.query(Client).filter(Client.code == "patel-hardware").one()
        fy_sharma = db.query(FinancialYear).filter(FinancialYear.client_id == sharma.id).one()

    clean_ext = ExtractedInvoice(
        supplier_name="Security Test Vendor",
        supplier_gstin=sup_gstin,
        buyer_gstin=sharma.gstin,
        invoice_number="INV/25/777",
        invoice_date="2025-07-01",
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
                description="Widget",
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
    monkeypatch.setattr(pipeline_mod, "extract_invoice_with_llm", lambda _t, _s: (clean_ext, clean_ext.model_dump_json()))

    sample_pdf = DATASET_DIR / "pdfs" / "clean_002.pdf"

    with TestClient(app) as client:
        # Unauthenticated blocked (401)
        assert client.get("/api/clients").status_code == 401
        assert client.get("/api/auth/me").status_code == 401

        # Wrong password rejected (401)
        bad_login = client.post("/api/auth/login", json={"email": "admin@cafirm.local", "password": "wrong"})
        assert bad_login.status_code == 401

        # Uploader login -> HttpOnly cookie set
        up_login = client.post("/api/auth/login", json={"email": "uploader@cafirm.local", "password": "Uploader@123"})
        assert up_login.status_code == 200
        assert "HttpOnly" in up_login.headers.get("set-cookie", "")
        uploader_id = up_login.json()["id"]

        # Uploader rejects spoofed .txt renamed to .pdf (400)
        spoof_res = client.post(
            f"/api/clients/{sharma.id}/invoices/upload",
            data={"fy_id": str(fy_sharma.id)},
            files=[("files", ("fake.pdf", b"not a pdf at all", "application/pdf"))],
        )
        assert spoof_res.status_code == 400

        # Uploader rejects > 15 MB file (413)
        oversized_pdf = b"%PDF-1.4\n" + (b"0" * (15 * 1024 * 1024 + 64))
        big_res = client.post(
            f"/api/clients/{sharma.id}/invoices/upload",
            data={"fy_id": str(fy_sharma.id)},
            files=[("files", ("huge.pdf", oversized_pdf, "application/pdf"))],
        )
        assert big_res.status_code == 413

        # Uploader CAN upload valid PDF
        with sample_pdf.open("rb") as fh:
            ok_up = client.post(
                f"/api/clients/{sharma.id}/invoices/upload",
                data={"fy_id": str(fy_sharma.id)},
                files=[("files", ("clean_002.pdf", fh, "application/pdf"))],
            )
        assert ok_up.status_code == 202
        inv_id = ok_up.json()[0]["id"]

        # Uploader BLOCKED (403) from editing, approving, rejecting, exporting, audit-logs, users, clients
        assert client.patch(f"/api/clients/{sharma.id}/invoices/{inv_id}", json={"supplier_name": "X"}).status_code == 403
        assert client.post(f"/api/clients/{sharma.id}/invoices/{inv_id}/approve").status_code == 403
        assert client.post(f"/api/clients/{sharma.id}/invoices/{inv_id}/reject").status_code == 403
        assert client.get(f"/api/clients/{sharma.id}/exports/csv").status_code == 403
        assert client.get(f"/api/clients/{sharma.id}/audit-logs").status_code == 403
        assert client.get("/api/users").status_code == 403
        assert client.post("/api/clients", json={
            "code": "x", "legal_name": "X", "gstin": sharma.gstin, "state_code": "27", "tally_company_name": "X"
        }).status_code == 403

        # Logout clears session
        assert client.post("/api/auth/logout").status_code == 200
        assert client.get("/api/auth/me").status_code == 401

        # Reviewer login
        rev_login = client.post("/api/auth/login", json={"email": "reviewer@cafirm.local", "password": "Reviewer@123"})
        assert rev_login.status_code == 200
        reviewer_id = rev_login.json()["id"]

        # Cross-client isolation: Patel URL cannot view, edit, stream, or export Sharma's invoice
        assert client.get(f"/api/clients/{patel.id}/invoices/{inv_id}").status_code == 404
        assert client.get(f"/api/clients/{patel.id}/invoices/{inv_id}/file").status_code == 404
        assert client.patch(f"/api/clients/{patel.id}/invoices/{inv_id}", json={"supplier_name": "Hack"}).status_code == 404

        # Reviewer edits supplier_name -> writes FIELD_EDIT with reviewer_id
        patch_res = client.patch(
            f"/api/clients/{sharma.id}/invoices/{inv_id}",
            json={"supplier_name": "Security Test Vendor Updated"},
        )
        assert patch_res.status_code == 200
        assert client.post(f"/api/clients/{sharma.id}/invoices/{inv_id}/approve").status_code == 200

        # Audit Log API returns user attribution and exact diff
        logs = client.get(f"/api/clients/{sharma.id}/audit-logs?action=FIELD_EDIT").json()
        assert len(logs) == 1
        assert logs[0]["user_id"] == reviewer_id
        assert logs[0]["old_value"] == "Security Test Vendor"
        assert logs[0]["new_value"] == "Security Test Vendor Updated"

    with TestSession() as db:
        upload_log = db.query(AuditLog).filter(AuditLog.action == "UPLOAD", AuditLog.invoice_id == inv_id).one()
        assert upload_log.user_id == uploader_id


def test_idempotent_seeder_15_invoices_and_3_clients(tmp_path: Path, monkeypatch) -> None:
    app, TestSession, _ = _setup_app(tmp_path, monkeypatch, seed_sample=True)
    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"email": "admin@cafirm.local", "password": "Admin@123"}).status_code == 200
        clients = client.get("/api/clients").json()
        assert len(clients) == 3
        dash = client.get("/api/dashboard/summary").json()
        assert dash["status_counts"]["total"] == 15
        assert dash["status_counts"]["NEEDS_REVIEW"] >= 1
        assert dash["status_counts"]["READY_TO_APPROVE"] >= 1

    # Calling seed again must not duplicate rows
    with TestSession() as db:
        from app.config import get_settings

        run_startup_seed(db, get_settings())
        assert db.query(Client).count() == 3
