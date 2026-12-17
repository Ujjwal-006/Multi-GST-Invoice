from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Body, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.auth import require_roles
from app.config import Settings, get_settings
from app.database import get_db
from app.models import AuditLog, Client, FinancialYear, Invoice, LineItem, User
from app.schemas import (
    ApproveRequest,
    AuditLogEntryOut,
    BulkApproveOut,
    BulkApproveRequest,
    InvoiceDetailOut,
    InvoicePatchRequest,
    InvoiceSummaryOut,
    RejectRequest,
    ReviewQueueItemOut,
)
from app.services.pipeline import (
    enqueue_invoice_file,
    normalize_invoice_number,
    process_invoice_job,
    revalidate_invoice,
    validate_upload_bytes,
)

MAX_FILE_BYTES = 15 * 1024 * 1024  # 15 MB per file
MAX_BATCH_BYTES = 100 * 1024 * 1024  # 100 MB per bulk request

router = APIRouter(prefix="/api/clients/{client_id}/invoices", tags=["invoices"])
review_router = APIRouter(prefix="/api/clients/{client_id}", tags=["review-queue"])

EDITABLE_HEADER_FIELDS = (
    "supplier_name",
    "supplier_gstin",
    "buyer_gstin",
    "invoice_number",
    "invoice_date",
    "place_of_supply_code",
    "reverse_charge",
    "taxable_total",
    "cgst_total",
    "sgst_total",
    "igst_total",
    "cess_total",
    "round_off",
    "grand_total",
)


def _get_client_invoice(db: Session, client_id: int, invoice_id: int) -> Invoice:
    stmt = (
        select(Invoice)
        .options(
            joinedload(Invoice.document),
            selectinload(Invoice.line_items),
            selectinload(Invoice.validation_results),
        )
        .where(Invoice.id == invoice_id, Invoice.client_id == client_id)
    )
    invoice = db.scalar(stmt)
    if not invoice:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found for this client.")
    return invoice


@router.post("/upload", response_model=list[InvoiceSummaryOut], status_code=status.HTTP_202_ACCEPTED)
async def upload_invoice_files(
    client_id: int,
    background_tasks: BackgroundTasks,
    fy_id: int = Form(...),
    files: list[UploadFile] | None = File(default=None),
    file: UploadFile | None = File(default=None),
    current_user: User = Depends(require_roles("admin", "reviewer", "uploader")),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> list[Invoice]:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")

    fy = db.scalar(
        select(FinancialYear).where(FinancialYear.id == fy_id, FinancialYear.client_id == client_id)
    )
    if not fy:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Financial year not found for this client.",
        )

    uploads: list[UploadFile] = [*(files or []), *([file] if file is not None else [])]
    if not uploads:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No files provided.")

    # Validate size limits and magic bytes across the whole batch before persisting any file
    prepared: list[tuple[str, Optional[str], bytes]] = []
    total_bytes = 0
    for upload in uploads:
        fname = Path(upload.filename or "invoice.pdf").name
        content = await upload.read()
        if len(content) > MAX_FILE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"File '{fname}' exceeds the 15 MB per-file limit.",
            )
        total_bytes += len(content)
        if total_bytes > MAX_BATCH_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Bulk upload exceeds the 100 MB request limit.",
            )
        try:
            validate_upload_bytes(fname, content)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        prepared.append((fname, upload.content_type, content))

    queued_invoices: list[Invoice] = []
    for fname, ctype, content in prepared:
        inv = enqueue_invoice_file(
            db=db,
            settings=settings,
            client=client,
            fy=fy,
            filename=fname,
            content_type=ctype,
            content=content,
            source="upload",
            uploaded_by=current_user.id,
        )
        queued_invoices.append(inv)
        background_tasks.add_task(process_invoice_job, inv.id)

    return queued_invoices


@router.get("", response_model=list[InvoiceSummaryOut])
def list_invoices(
    client_id: int,
    fy_id: int | None = Query(default=None),
    invoice_status: str | None = Query(default=None, alias="status"),
    _user: User = Depends(require_roles("admin", "reviewer", "uploader")),
    db: Session = Depends(get_db),
) -> list[Invoice]:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")

    stmt = select(Invoice).where(Invoice.client_id == client_id)
    if fy_id is not None:
        stmt = stmt.where(Invoice.fy_id == fy_id)
    if invoice_status is not None:
        stmt = stmt.where(Invoice.status == invoice_status)
    stmt = stmt.order_by(Invoice.created_at.desc(), Invoice.id.desc())
    return list(db.scalars(stmt).all())


@review_router.get("/review-queue", response_model=list[ReviewQueueItemOut])
def get_review_queue(
    client_id: int,
    fy_id: int | None = Query(default=None),
    _user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> list[ReviewQueueItemOut]:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")

    stmt = (
        select(Invoice)
        .options(joinedload(Invoice.document), selectinload(Invoice.validation_results))
        .where(
            Invoice.client_id == client_id,
            Invoice.status.in_(("NEEDS_REVIEW", "READY_TO_APPROVE")),
        )
    )
    if fy_id is not None:
        stmt = stmt.where(Invoice.fy_id == fy_id)

    invoices = list(db.scalars(stmt).all())
    items: list[ReviewQueueItemOut] = []
    for inv in invoices:
        err_count = sum(1 for v in inv.validation_results if v.severity == "ERROR")
        warn_count = sum(1 for v in inv.validation_results if v.severity == "WARNING")
        items.append(
            ReviewQueueItemOut(
                id=inv.id,
                client_id=inv.client_id,
                fy_id=inv.fy_id,
                status=inv.status,
                supplier_name=inv.supplier_name,
                supplier_gstin=inv.supplier_gstin,
                invoice_number=inv.invoice_number,
                invoice_date=inv.invoice_date,
                grand_total=inv.grand_total,
                original_filename=inv.document.original_filename,
                extraction_method=inv.document.extraction_method,
                ocr_confidence=inv.document.ocr_confidence,
                error_count=err_count,
                warning_count=warn_count,
                created_at=inv.created_at,
            )
        )

    items.sort(
        key=lambda x: (
            0 if x.status == "NEEDS_REVIEW" else 1,
            -x.error_count,
            x.created_at,
            x.id,
        )
    )
    return items


@review_router.get("/audit-logs", response_model=list[AuditLogEntryOut])
def list_client_audit_logs(
    client_id: int,
    user_id: Optional[int] = Query(default=None),
    action: Optional[str] = Query(default=None),
    invoice_number: Optional[str] = Query(default=None),
    _user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> list[AuditLogEntryOut]:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")

    stmt = (
        select(AuditLog, Invoice.invoice_number, User.email, User.full_name)
        .outerjoin(Invoice, AuditLog.invoice_id == Invoice.id)
        .outerjoin(User, AuditLog.user_id == User.id)
        .where(AuditLog.client_id == client_id)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(200)
    )
    if user_id is not None:
        stmt = stmt.where(AuditLog.user_id == user_id)
    if action:
        stmt = stmt.where(AuditLog.action == action.strip())
    if invoice_number:
        stmt = stmt.where(Invoice.invoice_number.ilike(f"%{invoice_number.strip()}%"))

    return [
        AuditLogEntryOut(
            id=log.id,
            client_id=log.client_id,
            invoice_id=log.invoice_id,
            invoice_number=inv_no,
            user_id=log.user_id,
            user_email=email,
            user_full_name=full_name,
            action=log.action,
            field_name=log.field_name,
            old_value=log.old_value,
            new_value=log.new_value,
            created_at=log.created_at,
        )
        for log, inv_no, email, full_name in db.execute(stmt).all()
    ]


@router.get("/{invoice_id}", response_model=InvoiceDetailOut)
def get_invoice(
    client_id: int,
    invoice_id: int,
    _user: User = Depends(require_roles("admin", "reviewer", "uploader")),
    db: Session = Depends(get_db),
) -> Invoice:
    return _get_client_invoice(db, client_id, invoice_id)


@router.get("/{invoice_id}/file")
def stream_invoice_file(
    client_id: int,
    invoice_id: int,
    _user: User = Depends(require_roles("admin", "reviewer", "uploader")),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    invoice = _get_client_invoice(db, client_id, invoice_id)
    client_storage_root = (settings.resolved_storage_dir / str(client_id)).resolve()
    file_path = Path(invoice.document.storage_path).resolve()

    try:
        file_path.relative_to(client_storage_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid storage path.") from exc

    if not file_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Source document file missing.")

    return FileResponse(
        path=str(file_path),
        media_type=invoice.document.mime_type or "application/octet-stream",
        headers={"Content-Disposition": f'inline; filename="{invoice.document.original_filename}"'},
    )


@router.patch("/{invoice_id}", response_model=InvoiceDetailOut)
def patch_invoice(
    client_id: int,
    invoice_id: int,
    payload: InvoicePatchRequest,
    current_user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> Invoice:
    invoice = _get_client_invoice(db, client_id, invoice_id)
    client = db.get(Client, client_id)
    fy = db.get(FinancialYear, invoice.fy_id)
    if not client or not fy:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client or FY not found.")

    update_data = payload.model_dump(exclude_unset=True)
    for field in EDITABLE_HEADER_FIELDS:
        if field not in update_data:
            continue
        old_val = getattr(invoice, field)
        new_val = update_data[field]
        if old_val != new_val:
            setattr(invoice, field, new_val)
            db.add(
                AuditLog(
                    client_id=client_id,
                    invoice_id=invoice.id,
                    user_id=current_user.id,
                    action="FIELD_EDIT",
                    field_name=field,
                    old_value=None if old_val is None else str(old_val),
                    new_value=None if new_val is None else str(new_val),
                )
            )

    invoice.normalized_invoice_no = normalize_invoice_number(invoice.invoice_number)

    if payload.line_items is not None:
        old_count = len(invoice.line_items)
        new_count = len(payload.line_items)
        invoice.line_items.clear()
        db.flush()
        for idx, item in enumerate(payload.line_items, start=1):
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
        db.add(
            AuditLog(
                client_id=client_id,
                invoice_id=invoice.id,
                user_id=current_user.id,
                action="FIELD_EDIT",
                field_name="line_items",
                old_value=f"{old_count} items",
                new_value=f"{new_count} items",
            )
        )

    db.flush()
    revalidate_invoice(db, invoice, client, fy, include_later_duplicates=True)
    db.commit()
    return _get_client_invoice(db, client_id, invoice_id)


@router.post("/{invoice_id}/approve", response_model=InvoiceDetailOut)
def approve_invoice(
    client_id: int,
    invoice_id: int,
    payload: ApproveRequest = Body(default_factory=ApproveRequest),
    current_user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> Invoice:
    invoice = _get_client_invoice(db, client_id, invoice_id)
    errors = [v for v in invoice.validation_results if v.severity == "ERROR"]
    if errors:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "message": "Cannot approve invoice while ERROR-level validation issues remain.",
                "errors": [
                    {"rule_code": e.rule_code, "field_name": e.field_name, "message": e.message}
                    for e in errors
                ],
            },
        )

    warnings = [v for v in invoice.validation_results if v.severity == "WARNING"]
    if warnings and not payload.confirm_warnings:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invoice has warnings. Pass confirm_warnings=true to approve.",
        )

    prev_status = invoice.status
    invoice.status = "APPROVED"
    invoice.approved_by = current_user.id
    invoice.approved_at = datetime.now(timezone.utc)
    db.add(
        AuditLog(
            client_id=client_id,
            invoice_id=invoice.id,
            user_id=current_user.id,
            action="STATUS_CHANGE",
            field_name="status",
            old_value=prev_status,
            new_value="APPROVED",
        )
    )
    db.commit()
    return _get_client_invoice(db, client_id, invoice_id)


@router.post("/{invoice_id}/reject", response_model=InvoiceDetailOut)
def reject_invoice(
    client_id: int,
    invoice_id: int,
    payload: RejectRequest = Body(default_factory=RejectRequest),
    current_user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> Invoice:
    invoice = _get_client_invoice(db, client_id, invoice_id)
    prev_status = invoice.status
    invoice.status = "REJECTED"
    new_val = f"REJECTED ({payload.reason})" if payload.reason else "REJECTED"
    db.add(
        AuditLog(
            client_id=client_id,
            invoice_id=invoice.id,
            user_id=current_user.id,
            action="STATUS_CHANGE",
            field_name="status",
            old_value=prev_status,
            new_value=new_val,
        )
    )
    db.commit()
    return _get_client_invoice(db, client_id, invoice_id)


@router.post("/bulk-approve", response_model=BulkApproveOut)
def bulk_approve_invoices(
    client_id: int,
    payload: BulkApproveRequest,
    current_user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> BulkApproveOut:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")

    if not payload.invoice_ids:
        return BulkApproveOut(approved_ids=[], skipped=[])

    stmt = (
        select(Invoice)
        .options(selectinload(Invoice.validation_results))
        .where(Invoice.client_id == client_id, Invoice.id.in_(payload.invoice_ids))
    )
    invoices = {inv.id: inv for inv in db.scalars(stmt).all()}

    approved_ids: list[int] = []
    skipped: list[dict[str, object]] = []
    now = datetime.now(timezone.utc)

    for inv_id in payload.invoice_ids:
        inv = invoices.get(inv_id)
        if inv is None:
            skipped.append({"id": inv_id, "reason": "Not found for client"})
            continue
        errors = [v for v in inv.validation_results if v.severity == "ERROR"]
        if errors:
            skipped.append({"id": inv_id, "reason": f"{len(errors)} unresolved error(s)"})
            continue
        if inv.status != "READY_TO_APPROVE":
            skipped.append({"id": inv_id, "reason": f"Status is {inv.status} (must be READY_TO_APPROVE)"})
            continue

        prev = inv.status
        inv.status = "APPROVED"
        inv.approved_by = current_user.id
        inv.approved_at = now
        db.add(
            AuditLog(
                client_id=client_id,
                invoice_id=inv.id,
                user_id=current_user.id,
                action="STATUS_CHANGE",
                field_name="status",
                old_value=prev,
                new_value="APPROVED",
            )
        )
        approved_ids.append(inv.id)

    db.commit()
    return BulkApproveOut(approved_ids=approved_ids, skipped=skipped)
