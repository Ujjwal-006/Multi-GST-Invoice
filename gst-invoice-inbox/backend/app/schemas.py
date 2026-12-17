from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _to_decimal(v: object, scale: str = "0.01") -> Decimal:
    if v is None or v == "":
        return Decimal("0").quantize(Decimal(scale))
    return Decimal(str(v)).quantize(Decimal(scale))


class ExtractedLineItem(BaseModel):
    line_no: int = Field(..., ge=1)
    description: str
    hsn_sac: Optional[str] = None
    quantity: Decimal = Decimal("1.0000")
    rate: Decimal = Decimal("0.00")
    taxable_value: Decimal = Decimal("0.00")
    gst_rate: Decimal = Decimal("0.00")
    cgst_amount: Decimal = Decimal("0.00")
    sgst_amount: Decimal = Decimal("0.00")
    igst_amount: Decimal = Decimal("0.00")
    line_total: Decimal = Decimal("0.00")

    @field_validator("quantity", mode="before")
    @classmethod
    def _parse_qty(cls, v: object) -> Decimal:
        return _to_decimal(v, "0.0001")

    @field_validator(
        "rate",
        "taxable_value",
        "gst_rate",
        "cgst_amount",
        "sgst_amount",
        "igst_amount",
        "line_total",
        mode="before",
    )
    @classmethod
    def _parse_money(cls, v: object) -> Decimal:
        return _to_decimal(v, "0.01")


class ExtractedInvoice(BaseModel):
    supplier_name: Optional[str] = None
    supplier_gstin: Optional[str] = None
    buyer_gstin: Optional[str] = None
    invoice_number: Optional[str] = None
    invoice_date: Optional[date] = None
    place_of_supply_code: Optional[str] = None
    reverse_charge: bool = False
    taxable_total: Decimal = Decimal("0.00")
    cgst_total: Decimal = Decimal("0.00")
    sgst_total: Decimal = Decimal("0.00")
    igst_total: Decimal = Decimal("0.00")
    cess_total: Decimal = Decimal("0.00")
    round_off: Decimal = Decimal("0.00")
    grand_total: Decimal = Decimal("0.00")
    line_items: list[ExtractedLineItem] = Field(default_factory=list)

    @field_validator(
        "taxable_total",
        "cgst_total",
        "sgst_total",
        "igst_total",
        "cess_total",
        "round_off",
        "grand_total",
        mode="before",
    )
    @classmethod
    def _parse_money(cls, v: object) -> Decimal:
        return _to_decimal(v, "0.01")

    @field_validator("place_of_supply_code", mode="before")
    @classmethod
    def _normalize_pos(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip()
        if not s:
            return None
        digits = "".join(ch for ch in s if ch.isdigit())
        return digits[:2].zfill(2) if digits else s[:2]


class FinancialYearCreate(BaseModel):
    label: str = Field(..., min_length=4, max_length=16)
    start_date: date
    end_date: date


class FinancialYearOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    client_id: int
    label: str
    start_date: date
    end_date: date


class ClientCreate(BaseModel):
    code: str = Field(..., min_length=2, max_length=64)
    legal_name: str = Field(..., min_length=2, max_length=255)
    gstin: str = Field(..., min_length=15, max_length=15)
    state_code: str = Field(..., min_length=2, max_length=2)
    tally_company_name: str = Field(..., min_length=2, max_length=255)
    default_purchase_ledger: str = "Purchase Accounts"
    default_cgst_ledger: str = "Input CGST"
    default_sgst_ledger: str = "Input SGST"
    default_igst_ledger: str = "Input IGST"
    default_roundoff_ledger: str = "Round Off"


class ClientOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    legal_name: str
    gstin: str
    state_code: str
    tally_company_name: str
    default_purchase_ledger: str
    default_cgst_ledger: str
    default_sgst_ledger: str
    default_igst_ledger: str
    default_roundoff_ledger: str
    created_at: datetime
    financial_years: list[FinancialYearOut] = Field(default_factory=list)


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    original_filename: str
    mime_type: str
    size_bytes: int
    sha256: str
    source: str
    extraction_method: str
    ocr_confidence: Optional[Decimal] = None
    raw_text: Optional[str] = None
    created_at: datetime


class LineItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    line_no: int
    description: str
    hsn_sac: Optional[str]
    quantity: Decimal
    rate: Decimal
    taxable_value: Decimal
    gst_rate: Decimal
    cgst_amount: Decimal
    sgst_amount: Decimal
    igst_amount: Decimal
    line_total: Decimal


class ValidationResultOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    rule_code: str
    severity: str
    field_name: Optional[str]
    message: str
    is_resolved: bool
    created_at: datetime


class InvoiceSummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    client_id: int
    fy_id: int
    status: str
    supplier_name: Optional[str]
    supplier_gstin: Optional[str]
    invoice_number: Optional[str]
    invoice_date: Optional[date]
    grand_total: Decimal
    error_message: Optional[str] = None
    created_at: datetime


class InvoiceDetailOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    document_id: int
    client_id: int
    fy_id: int
    status: str
    supplier_name: Optional[str]
    supplier_gstin: Optional[str]
    buyer_gstin: Optional[str]
    invoice_number: Optional[str]
    normalized_invoice_no: Optional[str]
    invoice_date: Optional[date]
    place_of_supply_code: Optional[str]
    reverse_charge: bool
    taxable_total: Decimal
    cgst_total: Decimal
    sgst_total: Decimal
    igst_total: Decimal
    cess_total: Decimal
    round_off: Decimal
    grand_total: Decimal
    error_message: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    document: DocumentOut
    line_items: list[LineItemOut] = Field(default_factory=list)
    validation_results: list[ValidationResultOut] = Field(default_factory=list)


class LineItemPatch(BaseModel):
    line_no: int = Field(..., ge=1)
    description: str = Field(..., min_length=1, max_length=512)
    hsn_sac: Optional[str] = None
    quantity: Decimal = Decimal("1.0000")
    rate: Decimal = Decimal("0.00")
    taxable_value: Decimal = Decimal("0.00")
    gst_rate: Decimal = Decimal("0.00")
    cgst_amount: Decimal = Decimal("0.00")
    sgst_amount: Decimal = Decimal("0.00")
    igst_amount: Decimal = Decimal("0.00")
    line_total: Decimal = Decimal("0.00")

    @field_validator("quantity", mode="before")
    @classmethod
    def _parse_qty(cls, v: object) -> Decimal:
        return _to_decimal(v, "0.0001")

    @field_validator(
        "rate",
        "taxable_value",
        "gst_rate",
        "cgst_amount",
        "sgst_amount",
        "igst_amount",
        "line_total",
        mode="before",
    )
    @classmethod
    def _parse_money(cls, v: object) -> Decimal:
        return _to_decimal(v, "0.01")


class InvoicePatchRequest(BaseModel):
    supplier_name: Optional[str] = None
    supplier_gstin: Optional[str] = None
    buyer_gstin: Optional[str] = None
    invoice_number: Optional[str] = None
    invoice_date: Optional[date] = None
    place_of_supply_code: Optional[str] = None
    reverse_charge: Optional[bool] = None
    taxable_total: Optional[Decimal] = None
    cgst_total: Optional[Decimal] = None
    sgst_total: Optional[Decimal] = None
    igst_total: Optional[Decimal] = None
    cess_total: Optional[Decimal] = None
    round_off: Optional[Decimal] = None
    grand_total: Optional[Decimal] = None
    line_items: Optional[list[LineItemPatch]] = None

    @field_validator(
        "taxable_total",
        "cgst_total",
        "sgst_total",
        "igst_total",
        "cess_total",
        "round_off",
        "grand_total",
        mode="before",
    )
    @classmethod
    def _parse_optional_money(cls, v: object) -> Optional[Decimal]:
        if v is None:
            return None
        return _to_decimal(v, "0.01")

    @field_validator("supplier_gstin", "buyer_gstin", mode="before")
    @classmethod
    def _clean_gstin(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip().replace(" ", "").replace("-", "").upper()
        return s or None

    @field_validator("place_of_supply_code", mode="before")
    @classmethod
    def _clean_pos(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        s = str(v).strip()
        return s[:2].zfill(2) if s else None


class ApproveRequest(BaseModel):
    confirm_warnings: bool = True


class RejectRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)


class BulkApproveRequest(BaseModel):
    invoice_ids: list[int] = Field(default_factory=list)


class BulkApproveOut(BaseModel):
    approved_ids: list[int]
    skipped: list[dict[str, object]]


class ReviewQueueItemOut(BaseModel):
    id: int
    client_id: int
    fy_id: int
    status: str
    supplier_name: Optional[str]
    supplier_gstin: Optional[str]
    invoice_number: Optional[str]
    invoice_date: Optional[date]
    grand_total: Decimal
    original_filename: str
    extraction_method: str
    ocr_confidence: Optional[Decimal] = None
    error_count: int
    warning_count: int
    created_at: datetime


class DashboardStatusCounts(BaseModel):
    QUEUED: int = 0
    EXTRACTING: int = 0
    NEEDS_REVIEW: int = 0
    READY_TO_APPROVE: int = 0
    APPROVED: int = 0
    REJECTED: int = 0
    FAILED: int = 0
    total: int = 0


class DashboardFinancialBlock(BaseModel):
    taxable_total: Decimal = Decimal("0.00")
    cgst_total: Decimal = Decimal("0.00")
    sgst_total: Decimal = Decimal("0.00")
    igst_total: Decimal = Decimal("0.00")
    grand_total: Decimal = Decimal("0.00")


class DashboardFinancialTotals(BaseModel):
    approved: DashboardFinancialBlock
    pending: DashboardFinancialBlock


class TopValidationErrorOut(BaseModel):
    rule_code: str
    severity: str
    count: int


class RecentActivityOut(BaseModel):
    id: int
    client_id: int
    invoice_id: Optional[int]
    invoice_number: Optional[str]
    action: str
    field_name: Optional[str]
    old_value: Optional[str]
    new_value: Optional[str]
    created_at: datetime


class DashboardSummaryOut(BaseModel):
    status_counts: DashboardStatusCounts
    financial_totals: DashboardFinancialTotals
    top_validation_errors: list[TopValidationErrorOut]
    recent_activity: list[RecentActivityOut]


class ExportPreviewOut(BaseModel):
    approved_count: int
    taxable_total: Decimal
    cgst_total: Decimal
    sgst_total: Decimal
    igst_total: Decimal
    cess_total: Decimal
    grand_total: Decimal
    invoices: list[InvoiceSummaryOut]


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=1, max_length=255)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    full_name: str
    role: str
    is_active: bool
    created_at: datetime


class UserCreate(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    full_name: str = Field(..., min_length=2, max_length=255)
    password: str = Field(..., min_length=6, max_length=255)
    role: str = Field(..., pattern="^(admin|reviewer|uploader)$")


class UserUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=255)
    role: Optional[str] = Field(default=None, pattern="^(admin|reviewer|uploader)$")
    is_active: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=6, max_length=255)


class AuditLogEntryOut(BaseModel):
    id: int
    client_id: int
    invoice_id: Optional[int]
    invoice_number: Optional[str]
    user_id: Optional[int]
    user_email: Optional[str]
    user_full_name: Optional[str]
    action: str
    field_name: Optional[str]
    old_value: Optional[str]
    new_value: Optional[str]
    created_at: datetime
