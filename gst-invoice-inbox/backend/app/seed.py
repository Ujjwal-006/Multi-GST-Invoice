from __future__ import annotations

import hashlib
import json
import mimetypes
from datetime import date
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import hash_password
from app.config import PROJECT_ROOT, Settings
from app.models import AuditLog, Client, Document, FinancialYear, Invoice, LineItem, User
from app.services.pipeline import normalize_invoice_number, revalidate_invoice
from app.services.validator import compute_gstin_checksum


def _valid_gstin(state: str, pan: str, entity: str = "1") -> str:
    prefix = f"{state}{pan}{entity}Z"
    return prefix + compute_gstin_checksum(prefix)


def seed_users(db: Session) -> dict[str, User]:
    """Idempotently seed admin, reviewer, and uploader staff accounts."""
    specs = [
        ("admin@cafirm.local", "Firm Admin", "Admin@123", "admin"),
        ("reviewer@cafirm.local", "Senior Reviewer", "Reviewer@123", "reviewer"),
        ("uploader@cafirm.local", "Junior Uploader", "Uploader@123", "uploader"),
    ]
    users_by_email: dict[str, User] = {}
    for email, full_name, pwd, role in specs:
        existing = db.scalar(select(User).where(User.email == email))
        if existing is None:
            existing = User(
                email=email,
                full_name=full_name,
                password_hash=hash_password(pwd),
                role=role,
                is_active=True,
            )
            db.add(existing)
            db.flush()
        users_by_email[email] = existing
    db.commit()
    return users_by_email


def seed_clients_and_fys(db: Session, include_rao: bool = True) -> dict[str, tuple[Client, FinancialYear]]:
    """Idempotently seed sample CA clients and FY 2025-26."""
    specs = [
        ("sharma-traders", "Sharma Traders Pvt Ltd", "27AABCS1429B1ZU", "27", "Sharma Traders Pvt Ltd (FY 25-26)"),
        ("patel-hardware", "Patel Hardware & Electricals", "24AABCP4821K1ZI", "24", "Patel Hardware & Electricals"),
    ]
    if include_rao:
        specs.append(
            ("rao-electronics", "Rao Electronics LLP", _valid_gstin("29", "AABCR6104E"), "29", "Rao Electronics LLP")
        )

    out: dict[str, tuple[Client, FinancialYear]] = {}
    for code, legal_name, gstin, state_code, tally_name in specs:
        client = db.scalar(select(Client).where(Client.code == code))
        if client is None:
            client = Client(
                code=code,
                legal_name=legal_name,
                gstin=gstin,
                state_code=state_code,
                tally_company_name=tally_name,
            )
            db.add(client)
            db.flush()

        fy = db.scalar(
            select(FinancialYear).where(
                FinancialYear.client_id == client.id, FinancialYear.label == "2025-26"
            )
        )
        if fy is None:
            fy = FinancialYear(
                client_id=client.id,
                label="2025-26",
                start_date=date(2025, 4, 1),
                end_date=date(2026, 3, 31),
            )
            db.add(fy)
            db.flush()
        out[code] = (client, fy)

    db.commit()
    return out


def _select_15_sample_records(records: list[dict]) -> list[dict]:
    chosen: list[dict] = []
    seen_files: set[str] = set()

    def add_rec(rec: dict | None) -> None:
        if rec and rec["filename"] not in seen_files:
            chosen.append(rec)
            seen_files.add(rec["filename"])

    # Clean PDFs & scans across clients (4 PDFs + 3 scans)
    for code in ("sharma-traders", "patel-hardware"):
        for r in records:
            if not r["planted_errors"] and r["file_type"] == "pdf" and r["client_code"] == code:
                add_rec(r)
                if sum(1 for c in chosen if not c["planted_errors"] and c["file_type"] == "pdf") >= 4:
                    break

    for r in records:
        if not r["planted_errors"] and r["file_type"] == "scan":
            add_rec(r)
            if sum(1 for c in chosen if not c["planted_errors"] and c["file_type"] == "scan") >= 3:
                break

    # Planted errors (8 diverse cases including exact + reformatted dup)
    dup_exact = next((r for r in records if "DUPLICATE_EXACT" in r["planted_errors"] and r["file_type"] == "pdf"), None)
    if dup_exact:
        src = next(
            (r for r in records if not r["planted_errors"] and r["file_type"] == "pdf" and r["invoice_number"] == dup_exact["invoice_number"]),
            None,
        )
        add_rec(src)
        add_rec(dup_exact)

    dup_reformat = next((r for r in records if "DUPLICATE_REFORMATTED_NO" in r["planted_errors"] and r["file_type"] == "pdf"), None)
    if dup_reformat:
        src = next(
            (
                r
                for r in records
                if not r["planted_errors"]
                and r["file_type"] == "pdf"
                and r["supplier_gstin"] == dup_reformat["supplier_gstin"]
                and r["invoice_number"].replace("/", "-") == dup_reformat["invoice_number"]
            ),
            None,
        )
        add_rec(src)
        add_rec(dup_reformat)

    for err_code in (
        "GSTIN_CHECKSUM",
        "WRONG_CLIENT_BUYER_GSTIN",
        "TAX_SPLIT_INTRA_IGST",
        "GRAND_TOTAL_MISMATCH",
        "DATE_OUTSIDE_FY",
        "LOW_CONTRAST_SCAN",
    ):
        add_rec(next((r for r in records if err_code in r["planted_errors"]), None))

    # Top up to 15 from remaining clean records if needed
    for r in records:
        if len(chosen) >= 15:
            break
        add_rec(r)

    return chosen[:15]


def seed_sample_invoices(
    db: Session,
    settings: Settings,
    clients_map: dict[str, tuple[Client, FinancialYear]],
    admin_user: User,
) -> int:
    """Populate 15 sample invoices from synthetic_dataset/ if the invoices table is empty."""
    if db.scalar(select(Invoice.id).limit(1)) is not None:
        return 0

    dataset_dir = PROJECT_ROOT / "synthetic_dataset"
    gt_path = dataset_dir / "ground_truth.json"
    if not gt_path.is_file():
        return 0

    records: list[dict] = json.loads(gt_path.read_text(encoding="utf-8"))
    sample_records = _select_15_sample_records(records)

    inserted = 0
    for idx, rec in enumerate(sample_records):
        src_path = dataset_dir / rec["filename"]
        if not src_path.is_file():
            continue

        # Assign 2 clean PDFs to rao-electronics so all 3 seeded clients have visible invoices
        target_code = rec["client_code"]
        buyer_gstin = rec["buyer_gstin"]
        pos_code = rec["place_of_supply_code"]
        if idx == 1 and not rec["planted_errors"] and "rao-electronics" in clients_map:
            target_code = "rao-electronics"
            rao_client, _ = clients_map["rao-electronics"]
            buyer_gstin = rao_client.gstin
            pos_code = rao_client.state_code

        if target_code not in clients_map:
            continue
        client, fy = clients_map[target_code]

        raw_bytes = src_path.read_bytes()
        sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
        ext = src_path.suffix.lower()
        dest_dir = settings.resolved_storage_dir / str(client.id) / str(fy.id)
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest_path = dest_dir / f"{sha256_hex}{ext}"
        dest_path.write_bytes(raw_bytes)

        is_scan = rec["file_type"] == "scan"
        is_low_ocr = "LOW_CONTRAST_SCAN" in rec.get("planted_errors", [])
        ocr_conf = Decimal("0.6400") if is_low_ocr else (Decimal("0.9100") if is_scan else Decimal("1.0000"))

        doc = Document(
            client_id=client.id,
            fy_id=fy.id,
            storage_path=str(dest_path),
            original_filename=src_path.name,
            mime_type=mimetypes.guess_type(src_path.name)[0] or "application/octet-stream",
            size_bytes=len(raw_bytes),
            sha256=sha256_hex,
            source="upload",
            extraction_method="ocr_tesseract" if is_scan else "pdf_text",
            ocr_confidence=ocr_conf,
            raw_text=f"Seeded sample invoice from {rec['filename']}",
            uploaded_by=admin_user.id,
        )
        db.add(doc)
        db.flush()

        inv_date = date.fromisoformat(rec["invoice_date"]) if rec.get("invoice_date") else None
        inv = Invoice(
            document_id=doc.id,
            client_id=client.id,
            fy_id=fy.id,
            status="QUEUED",
            supplier_name=rec.get("supplier_name"),
            supplier_gstin=rec.get("supplier_gstin"),
            buyer_gstin=buyer_gstin,
            invoice_number=rec.get("invoice_number"),
            normalized_invoice_no=normalize_invoice_number(rec.get("invoice_number")),
            invoice_date=inv_date,
            place_of_supply_code=pos_code,
            reverse_charge=bool(rec.get("reverse_charge", False)),
            taxable_total=Decimal(rec["taxable_total"]),
            cgst_total=Decimal(rec["cgst_total"]),
            sgst_total=Decimal(rec["sgst_total"]),
            igst_total=Decimal(rec["igst_total"]),
            cess_total=Decimal(rec["cess_total"]),
            round_off=Decimal(rec["round_off"]),
            grand_total=Decimal(rec["grand_total"]),
            raw_llm_json=json.dumps(rec),
        )
        db.add(inv)
        db.flush()

        for li in rec.get("line_items", []):
            inv.line_items.append(
                LineItem(
                    line_no=li["line_no"],
                    description=li["description"],
                    hsn_sac=li.get("hsn_sac"),
                    quantity=Decimal(li["quantity"]),
                    rate=Decimal(li["rate"]),
                    taxable_value=Decimal(li["taxable_value"]),
                    gst_rate=Decimal(li["gst_rate"]),
                    cgst_amount=Decimal(li["cgst_amount"]),
                    sgst_amount=Decimal(li["sgst_amount"]),
                    igst_amount=Decimal(li["igst_amount"]),
                    line_total=Decimal(li["line_total"]),
                )
            )
        db.flush()

        revalidate_invoice(db, inv, client, fy, include_later_duplicates=False)
        db.add(
            AuditLog(
                client_id=client.id,
                invoice_id=inv.id,
                user_id=admin_user.id,
                action="UPLOAD",
                field_name="document_id",
                old_value=None,
                new_value=str(doc.id),
            )
        )
        db.commit()
        inserted += 1

    return inserted


def run_startup_seed(db: Session, settings: Settings) -> None:
    if not settings.SEED_SAMPLE_DATA:
        return
    users = seed_users(db)
    clients_map = seed_clients_and_fys(db, include_rao=True)
    seed_sample_invoices(db, settings, clients_map, users["admin@cafirm.local"])
