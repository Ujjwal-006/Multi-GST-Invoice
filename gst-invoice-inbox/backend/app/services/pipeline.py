from __future__ import annotations

import hashlib
import mimetypes
import re
from pathlib import Path
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.config import Settings, get_settings
from app.database import SessionLocal
from app.models import (
    AuditLog,
    Client,
    Document,
    FinancialYear,
    Invoice,
    LineItem,
    ValidationResult,
)
from app.services.extractor import ALLOWED_EXTENSIONS, extract_document_text
from app.services.llm_structurer import extract_invoice_with_llm
from app.services.validator import (
    InvoiceValidationInput,
    LineItemInput,
    ValidationIssue,
    validate_invoice_rules,
)


def normalize_invoice_number(invoice_no: Optional[str]) -> Optional[str]:
    if not invoice_no:
        return None
    cleaned = re.sub(r"[^A-Z0-9]", "", invoice_no.upper())
    return cleaned or None


def validate_upload_bytes(filename: str, content: bytes) -> str:
    """Validate extension and file magic bytes; returns normalized lowercase suffix."""
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(
            f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}."
        )
    if not content:
        raise ValueError("Uploaded file is empty.")

    if ext == ".pdf" and not content.startswith(b"%PDF-"):
        raise ValueError(f"File '{filename}' does not have a valid PDF header.")
    if ext in {".jpg", ".jpeg"} and not content.startswith(b"\xff\xd8\xff"):
        raise ValueError(f"File '{filename}' does not have a valid JPEG header.")
    if ext == ".png" and not content.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError(f"File '{filename}' does not have a valid PNG header.")
    if ext in {".tiff", ".tif"} and not content.startswith((b"II*\x00", b"MM\x00*")):
        raise ValueError(f"File '{filename}' does not have a valid TIFF header.")
    return ext


def _safe_storage_path(settings: Settings, client_id: int, fy_id: int, sha256_hex: str, ext: str) -> Path:
    target_dir = settings.resolved_storage_dir / str(client_id) / str(fy_id)
    target_dir.mkdir(parents=True, exist_ok=True)
    return target_dir / f"{sha256_hex}{ext}"


def enqueue_invoice_file(
    db: Session,
    settings: Settings,
    client: Client,
    fy: FinancialYear,
    filename: str,
    content_type: Optional[str],
    content: bytes,
    source: str = "upload",
    uploaded_by: Optional[int] = None,
) -> Invoice:
    """Store uploaded bytes safely and create QUEUED Document + Invoice + AuditLog rows."""
    safe_name = Path(filename or "invoice.pdf").name
    ext = validate_upload_bytes(safe_name, content)
    sha256_hex = hashlib.sha256(content).hexdigest()
    storage_path = _safe_storage_path(settings, client.id, fy.id, sha256_hex, ext)
    storage_path.write_bytes(content)

    guessed_mime = content_type or mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
    initial_method = "pdf_text" if ext == ".pdf" else "ocr_tesseract"

    document = Document(
        client_id=client.id,
        fy_id=fy.id,
        storage_path=str(storage_path),
        original_filename=safe_name,
        mime_type=guessed_mime,
        size_bytes=len(content),
        sha256=sha256_hex,
        source=source,
        extraction_method=initial_method,
        uploaded_by=uploaded_by,
    )
    db.add(document)
    db.flush()

    invoice = Invoice(
        document_id=document.id,
        client_id=client.id,
        fy_id=fy.id,
        status="QUEUED",
    )
    db.add(invoice)
    db.flush()

    db.add(
        AuditLog(
            client_id=client.id,
            invoice_id=invoice.id,
            user_id=uploaded_by,
            action="UPLOAD",
            field_name="document_id",
            old_value=None,
            new_value=str(document.id),
        )
    )
    db.commit()
    db.refresh(invoice)
    return invoice


def _find_duplicate_issues(
    db: Session,
    invoice: Invoice,
    document: Document,
    include_later_invoices: bool = False,
) -> list[ValidationIssue]:
    issues: list[ValidationIssue] = []
    id_filter = Invoice.id != invoice.id if include_later_invoices else Invoice.id < invoice.id

    # Layer 1: Exact file sha256 duplicate within same (client_id, fy_id)
    dup_hash_inv = db.scalar(
        select(Invoice)
        .join(Document, Invoice.document_id == Document.id)
        .options(joinedload(Invoice.document))
        .where(
            Invoice.client_id == invoice.client_id,
            Invoice.fy_id == invoice.fy_id,
            id_filter,
            Invoice.status.notin_(("REJECTED", "FAILED")),
            Document.sha256 == document.sha256,
        )
        .order_by(Invoice.id.asc())
        .limit(1)
    )
    if dup_hash_inv is not None:
        issues.append(
            ValidationIssue(
                rule_code="DUPLICATE_FILE_HASH",
                severity="ERROR",
                field_name="sha256",
                message=(
                    f"Exact file duplicate (SHA-256 {document.sha256[:12]}…) already ingested as "
                    f"Invoice #{dup_hash_inv.id} ({dup_hash_inv.document.original_filename})."
                ),
            )
        )

    # Layer 2: Logical duplicate (supplier_gstin + normalized_invoice_no) within (client_id, fy_id)
    if invoice.supplier_gstin and invoice.normalized_invoice_no:
        dup_logical_inv = db.scalar(
            select(Invoice)
            .options(joinedload(Invoice.document))
            .where(
                Invoice.client_id == invoice.client_id,
                Invoice.fy_id == invoice.fy_id,
                id_filter,
                Invoice.status.notin_(("REJECTED", "FAILED")),
                Invoice.supplier_gstin == invoice.supplier_gstin,
                Invoice.normalized_invoice_no == invoice.normalized_invoice_no,
            )
            .order_by(Invoice.id.asc())
            .limit(1)
        )
        if dup_logical_inv is not None and (dup_hash_inv is None or dup_logical_inv.id != dup_hash_inv.id):
            issues.append(
                ValidationIssue(
                    rule_code="DUPLICATE_INVOICE",
                    severity="ERROR",
                    field_name="invoice_number",
                    message=(
                        f"Logical duplicate of Invoice #{dup_logical_inv.id} "
                        f"({dup_logical_inv.document.original_filename}): same supplier GSTIN "
                        f"'{invoice.supplier_gstin}' and normalized invoice number "
                        f"'{invoice.normalized_invoice_no}' (printed '{dup_logical_inv.invoice_number}' vs '{invoice.invoice_number}')."
                    ),
                )
            )

    return issues


def revalidate_invoice(
    db: Session,
    invoice: Invoice,
    client: Client,
    fy: FinancialYear,
    include_later_duplicates: bool = False,
) -> list[ValidationResult]:
    """Run deterministic GST validation + duplicate checks, replace validation_results, and route status."""
    doc = invoice.document
    validation_input = InvoiceValidationInput(
        supplier_gstin=invoice.supplier_gstin,
        buyer_gstin=invoice.buyer_gstin,
        invoice_number=invoice.invoice_number,
        invoice_date=invoice.invoice_date,
        place_of_supply_code=invoice.place_of_supply_code,
        taxable_total=invoice.taxable_total,
        cgst_total=invoice.cgst_total,
        sgst_total=invoice.sgst_total,
        igst_total=invoice.igst_total,
        cess_total=invoice.cess_total,
        round_off=invoice.round_off,
        grand_total=invoice.grand_total,
        line_items=[
            LineItemInput(
                line_no=li.line_no,
                description=li.description,
                quantity=li.quantity,
                rate=li.rate,
                taxable_value=li.taxable_value,
                gst_rate=li.gst_rate,
                cgst_amount=li.cgst_amount,
                sgst_amount=li.sgst_amount,
                igst_amount=li.igst_amount,
            )
            for li in invoice.line_items
        ],
        client_gstin=client.gstin,
        client_state_code=client.state_code,
        fy_label=fy.label,
        fy_start_date=fy.start_date,
        fy_end_date=fy.end_date,
        extraction_method=doc.extraction_method,
        ocr_confidence=doc.ocr_confidence,
    )
    issues = validate_invoice_rules(validation_input)
    issues.extend(_find_duplicate_issues(db, invoice, doc, include_later_invoices=include_later_duplicates))

    invoice.validation_results.clear()
    db.flush()
    created: list[ValidationResult] = []
    for issue in issues:
        vr = ValidationResult(
            invoice_id=invoice.id,
            rule_code=issue.rule_code,
            severity=issue.severity,
            field_name=issue.field_name,
            message=issue.message,
            is_resolved=False,
        )
        invoice.validation_results.append(vr)
        created.append(vr)

    invoice.status = "READY_TO_APPROVE" if not issues else "NEEDS_REVIEW"
    invoice.error_message = None
    return created


def process_invoice_job(
    invoice_id: int,
    settings: Optional[Settings] = None,
    session_factory=None,
) -> None:
    """Run text/OCR extraction, strict LLM structuring, GST validation, and duplicate checks."""
    cfg = settings or get_settings()
    sf = session_factory or SessionLocal
    with sf() as db:
        invoice = db.scalar(
            select(Invoice)
            .options(joinedload(Invoice.document), joinedload(Invoice.line_items))
            .where(Invoice.id == invoice_id)
        )
        if invoice is None:
            return

        client = db.get(Client, invoice.client_id)
        fy = db.get(FinancialYear, invoice.fy_id)
        if client is None or fy is None:
            invoice.status = "FAILED"
            invoice.error_message = "Missing client or financial year record."
            db.commit()
            return

        invoice.status = "EXTRACTING"
        invoice.error_message = None
        db.commit()

        try:
            doc = invoice.document
            ext_res = extract_document_text(Path(doc.storage_path), cfg)
            doc.raw_text = ext_res.raw_text
            doc.extraction_method = ext_res.extraction_method
            doc.ocr_confidence = ext_res.ocr_confidence

            extracted, raw_llm_json = extract_invoice_with_llm(ext_res.raw_text, cfg)

            invoice.supplier_name = extracted.supplier_name
            invoice.supplier_gstin = extracted.supplier_gstin
            invoice.buyer_gstin = extracted.buyer_gstin
            invoice.invoice_number = extracted.invoice_number
            invoice.normalized_invoice_no = normalize_invoice_number(extracted.invoice_number)
            invoice.invoice_date = extracted.invoice_date
            invoice.place_of_supply_code = extracted.place_of_supply_code
            invoice.reverse_charge = extracted.reverse_charge
            invoice.taxable_total = extracted.taxable_total
            invoice.cgst_total = extracted.cgst_total
            invoice.sgst_total = extracted.sgst_total
            invoice.igst_total = extracted.igst_total
            invoice.cess_total = extracted.cess_total
            invoice.round_off = extracted.round_off
            invoice.grand_total = extracted.grand_total
            invoice.raw_llm_json = raw_llm_json

            invoice.line_items.clear()
            db.flush()

            for idx, item in enumerate(extracted.line_items, start=1):
                invoice.line_items.append(
                    LineItem(
                        line_no=item.line_no or idx,
                        description=item.description,
                        hsn_sac=item.hsn_sac,
                        quantity=item.quantity,
                        rate=item.rate,
                        taxable_value=item.taxable_value,
                        gst_rate=item.gst_rate,
                        cgst_amount=item.cgst_amount,
                        sgst_amount=item.sgst_amount,
                        igst_amount=item.igst_amount,
                        line_total=item.line_total,
                    )
                )
            db.flush()
            revalidate_invoice(db, invoice, client, fy, include_later_duplicates=False)

            db.add(
                AuditLog(
                    client_id=client.id,
                    invoice_id=invoice.id,
                    action="VALIDATE",
                    field_name="status",
                    old_value="EXTRACTING",
                    new_value=invoice.status,
                )
            )
            db.commit()
        except Exception as exc:
            db.rollback()
            failed_inv = db.get(Invoice, invoice_id)
            if failed_inv is not None:
                failed_inv.status = "FAILED"
                failed_inv.error_message = str(exc)
                db.add(
                    AuditLog(
                        client_id=failed_inv.client_id,
                        invoice_id=failed_inv.id,
                        action="PROCESS_FAILED",
                        field_name="status",
                        old_value="EXTRACTING",
                        new_value=str(exc)[:500],
                    )
                )
                db.commit()
