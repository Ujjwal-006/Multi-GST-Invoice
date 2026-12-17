from collections import Counter
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import require_roles
from app.database import get_db
from app.models import AuditLog, Invoice, User
from app.schemas import (
    DashboardFinancialBlock,
    DashboardFinancialTotals,
    DashboardStatusCounts,
    DashboardSummaryOut,
    RecentActivityOut,
    TopValidationErrorOut,
)

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("/summary", response_model=DashboardSummaryOut)
def get_dashboard_summary(
    client_id: Optional[int] = Query(default=None),
    fy_id: Optional[int] = Query(default=None),
    _user: User = Depends(require_roles("admin", "reviewer", "uploader")),
    db: Session = Depends(get_db),
) -> DashboardSummaryOut:
    stmt = select(Invoice).options(selectinload(Invoice.validation_results))
    if client_id is not None:
        stmt = stmt.where(Invoice.client_id == client_id)
    if fy_id is not None:
        stmt = stmt.where(Invoice.fy_id == fy_id)

    invoices = list(db.scalars(stmt).all())

    counts = {
        "QUEUED": 0,
        "EXTRACTING": 0,
        "NEEDS_REVIEW": 0,
        "READY_TO_APPROVE": 0,
        "APPROVED": 0,
        "REJECTED": 0,
        "FAILED": 0,
    }
    approved_totals = {
        "taxable_total": Decimal("0.00"),
        "cgst_total": Decimal("0.00"),
        "sgst_total": Decimal("0.00"),
        "igst_total": Decimal("0.00"),
        "grand_total": Decimal("0.00"),
    }
    pending_totals = {
        "taxable_total": Decimal("0.00"),
        "cgst_total": Decimal("0.00"),
        "sgst_total": Decimal("0.00"),
        "igst_total": Decimal("0.00"),
        "grand_total": Decimal("0.00"),
    }

    rule_counter: Counter[tuple[str, str]] = Counter()

    for inv in invoices:
        if inv.status in counts:
            counts[inv.status] += 1

        if inv.status == "APPROVED":
            for key in approved_totals:
                approved_totals[key] += getattr(inv, key)
        elif inv.status in ("NEEDS_REVIEW", "READY_TO_APPROVE"):
            for key in pending_totals:
                pending_totals[key] += getattr(inv, key)
            for vr in inv.validation_results:
                if not vr.is_resolved:
                    rule_counter[(vr.rule_code, vr.severity)] += 1

    top_errors = [
        TopValidationErrorOut(rule_code=code, severity=sev, count=cnt)
        for (code, sev), cnt in rule_counter.most_common(8)
    ]

    log_stmt = (
        select(AuditLog, Invoice.invoice_number)
        .outerjoin(Invoice, AuditLog.invoice_id == Invoice.id)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(15)
    )
    if client_id is not None:
        log_stmt = log_stmt.where(AuditLog.client_id == client_id)

    recent_activity = [
        RecentActivityOut(
            id=log.id,
            client_id=log.client_id,
            invoice_id=log.invoice_id,
            invoice_number=inv_no,
            action=log.action,
            field_name=log.field_name,
            old_value=log.old_value,
            new_value=log.new_value,
            created_at=log.created_at,
        )
        for log, inv_no in db.execute(log_stmt).all()
    ]

    return DashboardSummaryOut(
        status_counts=DashboardStatusCounts(**counts, total=len(invoices)),
        financial_totals=DashboardFinancialTotals(
            approved=DashboardFinancialBlock(**approved_totals),
            pending=DashboardFinancialBlock(**pending_totals),
        ),
        top_validation_errors=top_errors,
        recent_activity=recent_activity,
    )
