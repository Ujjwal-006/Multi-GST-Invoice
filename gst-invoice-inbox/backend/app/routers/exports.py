from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.auth import require_roles
from app.database import get_db
from app.models import AuditLog, Client, FinancialYear, User
from app.schemas import ExportPreviewOut, InvoiceSummaryOut
from app.services.exports import (
    UnbalancedVoucherError,
    fetch_approved_invoices,
    generate_ledger_csv,
    generate_monthly_register_xlsx,
    generate_tally_masters_xml,
    generate_tally_purchase_xml,
)

router = APIRouter(prefix="/api/clients/{client_id}/exports", tags=["exports"])


def _get_client_or_404(db: Session, client_id: int) -> Client:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")
    return client


def _log_export(
    db: Session, client_id: int, user_id: int, export_kind: str, count: int, month: Optional[str]
) -> None:
    db.add(
        AuditLog(
            client_id=client_id,
            invoice_id=None,
            user_id=user_id,
            action="EXPORT",
            field_name=export_kind,
            old_value=None,
            new_value=f"count={count};month={month or 'all'}",
        )
    )
    db.commit()


@router.get("/preview", response_model=ExportPreviewOut)
def preview_export(
    client_id: int,
    fy_id: Optional[int] = Query(default=None),
    month: Optional[str] = Query(default=None),
    _user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> ExportPreviewOut:
    _get_client_or_404(db, client_id)
    try:
        invoices = fetch_approved_invoices(db, client_id, fy_id=fy_id, month=month)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc

    return ExportPreviewOut(
        approved_count=len(invoices),
        taxable_total=sum((i.taxable_total for i in invoices), Decimal("0.00")),
        cgst_total=sum((i.cgst_total for i in invoices), Decimal("0.00")),
        sgst_total=sum((i.sgst_total for i in invoices), Decimal("0.00")),
        igst_total=sum((i.igst_total for i in invoices), Decimal("0.00")),
        cess_total=sum((i.cess_total for i in invoices), Decimal("0.00")),
        grand_total=sum((i.grand_total for i in invoices), Decimal("0.00")),
        invoices=[InvoiceSummaryOut.model_validate(i) for i in invoices],
    )


@router.get("/csv")
def export_ledger_csv(
    client_id: int,
    fy_id: Optional[int] = Query(default=None),
    month: Optional[str] = Query(default=None),
    current_user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> Response:
    client = _get_client_or_404(db, client_id)
    try:
        invoices = fetch_approved_invoices(db, client_id, fy_id=fy_id, month=month)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc

    content = generate_ledger_csv(invoices)
    _log_export(db, client_id, current_user.id, "ledger_csv", len(invoices), month)
    fname = f"{client.code}_approved_ledger_{month or 'all'}.csv"
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/tally-xml")
def export_tally_xml(
    client_id: int,
    fy_id: Optional[int] = Query(default=None),
    month: Optional[str] = Query(default=None),
    current_user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> Response:
    client = _get_client_or_404(db, client_id)
    try:
        invoices = fetch_approved_invoices(db, client_id, fy_id=fy_id, month=month)
        xml_str = generate_tally_purchase_xml(client, invoices)
    except UnbalancedVoucherError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc

    _log_export(db, client_id, current_user.id, "tally_xml", len(invoices), month)
    fname = f"{client.code}_tally_purchase_{month or 'all'}.xml"
    return Response(
        content=xml_str.encode("utf-8"),
        media_type="application/xml; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/tally-masters-xml")
def export_tally_masters_xml(
    client_id: int,
    fy_id: Optional[int] = Query(default=None),
    month: Optional[str] = Query(default=None),
    current_user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> Response:
    client = _get_client_or_404(db, client_id)
    try:
        invoices = fetch_approved_invoices(db, client_id, fy_id=fy_id, month=month)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc

    xml_str = generate_tally_masters_xml(client, invoices)
    _log_export(db, client_id, current_user.id, "tally_masters_xml", len(invoices), month)
    fname = f"{client.code}_tally_masters_{month or 'all'}.xml"
    return Response(
        content=xml_str.encode("utf-8"),
        media_type="application/xml; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/monthly-register")
def export_monthly_register(
    client_id: int,
    fy_id: Optional[int] = Query(default=None),
    month: Optional[str] = Query(default=None),
    format: str = Query(default="xlsx", pattern="^(xlsx|csv)$"),
    current_user: User = Depends(require_roles("admin", "reviewer")),
    db: Session = Depends(get_db),
) -> Response:
    client = _get_client_or_404(db, client_id)
    fy_label = "all"
    if fy_id is not None:
        fy = db.get(FinancialYear, fy_id)
        if fy and fy.client_id == client_id:
            fy_label = fy.label

    try:
        invoices = fetch_approved_invoices(db, client_id, fy_id=fy_id, month=month)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc

    if format == "csv":
        content = generate_ledger_csv(invoices)
        _log_export(db, client_id, current_user.id, "monthly_register_csv", len(invoices), month)
        fname = f"{client.code}_purchase_register_{month or fy_label}.csv"
        return Response(
            content=content,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )

    xlsx_bytes = generate_monthly_register_xlsx(client, fy_label, month, invoices)
    _log_export(db, client_id, current_user.id, "monthly_register_xlsx", len(invoices), month)
    fname = f"{client.code}_purchase_register_{month or fy_label}.xlsx"
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )
