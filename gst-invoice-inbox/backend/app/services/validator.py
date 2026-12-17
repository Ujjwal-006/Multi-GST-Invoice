from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Iterable, Optional

GSTIN_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GSTIN_REGEX = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")

ACTIVE_STATE_CODES = {f"{i:02d}" for i in range(1, 25)} | {"26", "27"} | {f"{i:02d}" for i in range(29, 39)} | {"97", "99"}
DISCONTINUED_STATE_CODES = {
    "25": "Daman & Diu (merged into state code 26)",
    "28": "undivided Andhra Pradesh (replaced by 36 Telangana / 37 Andhra Pradesh)",
}


@dataclass(frozen=True)
class ValidationIssue:
    rule_code: str
    severity: str  # "ERROR" | "WARNING"
    field_name: Optional[str]
    message: str


@dataclass(frozen=True)
class LineItemInput:
    line_no: int
    description: str
    quantity: Optional[Decimal]
    rate: Optional[Decimal]
    taxable_value: Decimal
    gst_rate: Decimal
    cgst_amount: Decimal
    sgst_amount: Decimal
    igst_amount: Decimal


@dataclass(frozen=True)
class InvoiceValidationInput:
    supplier_gstin: Optional[str]
    buyer_gstin: Optional[str]
    invoice_number: Optional[str]
    invoice_date: Optional[date]
    place_of_supply_code: Optional[str]
    taxable_total: Decimal
    cgst_total: Decimal
    sgst_total: Decimal
    igst_total: Decimal
    cess_total: Decimal
    round_off: Decimal
    grand_total: Decimal
    line_items: Iterable[LineItemInput]
    client_gstin: str
    client_state_code: str
    fy_label: str
    fy_start_date: date
    fy_end_date: date
    extraction_method: str
    ocr_confidence: Optional[Decimal]
    raw_date_invalid: bool = False


def compute_gstin_checksum(gstin_prefix_14: str) -> str:
    """Official GSTN base-36 Luhn-mod-36 checksum on characters 1-14."""
    total = 0
    for idx, ch in enumerate(gstin_prefix_14.upper()):
        cp = GSTIN_ALPHABET.index(ch)
        factor = 1 if idx % 2 == 0 else 2
        product = cp * factor
        total += (product // 36) + (product % 36)
    check_cp = (36 - (total % 36)) % 36
    return GSTIN_ALPHABET[check_cp]


def _validate_gstin(gstin: Optional[str], field_name: str, label: str, required: bool) -> list[ValidationIssue]:
    issues: list[ValidationIssue] = []
    if not gstin:
        if required:
            issues.append(
                ValidationIssue(
                    rule_code=f"{field_name.upper()}_MISSING",
                    severity="ERROR",
                    field_name=field_name,
                    message=f"{label} is missing; cannot verify supplier registration or tax jurisdiction.",
                )
            )
        return issues

    state_prefix = gstin[:2]
    if state_prefix in DISCONTINUED_STATE_CODES:
        issues.append(
            ValidationIssue(
                rule_code="GSTIN_DISCONTINUED_STATE",
                severity="ERROR",
                field_name=field_name,
                message=(
                    f"{label} '{gstin}' uses discontinued state code '{state_prefix}' "
                    f"({DISCONTINUED_STATE_CODES[state_prefix]}). Verify the printed GSTIN."
                ),
            )
        )
    elif state_prefix.isdigit() and state_prefix not in ACTIVE_STATE_CODES:
        issues.append(
            ValidationIssue(
                rule_code="GSTIN_INVALID_STATE",
                severity="ERROR",
                field_name=field_name,
                message=f"{label} '{gstin}' has invalid GST state code '{state_prefix}'.",
            )
        )

    if not GSTIN_REGEX.match(gstin):
        issues.append(
            ValidationIssue(
                rule_code=f"{field_name.upper()}_FORMAT",
                severity="ERROR",
                field_name=field_name,
                message=(
                    f"{label} '{gstin}' fails 15-character GSTIN format "
                    "(expected 2-digit state + 10-char PAN + entity + Z + check digit)."
                ),
            )
        )
        return issues

    expected_check = compute_gstin_checksum(gstin[:14])
    actual_check = gstin[-1]
    if actual_check != expected_check:
        issues.append(
            ValidationIssue(
                rule_code="GSTIN_CHECKSUM",
                severity="ERROR",
                field_name=field_name,
                message=(
                    f"{label} '{gstin}' failed base-36 checksum: expected check character "
                    f"'{expected_check}' but found '{actual_check}'. Check for OCR lookalikes (0/O, 1/I, 5/S, 8/B)."
                ),
            )
        )
    return issues


def validate_invoice_rules(data: InvoiceValidationInput) -> list[ValidationIssue]:
    """Run all deterministic Day 2 GST validation rules on an invoice."""
    issues: list[ValidationIssue] = []
    line_items = list(data.line_items)

    # 1. GSTIN format, state code, and base-36 checksum
    issues.extend(_validate_gstin(data.supplier_gstin, "supplier_gstin", "Supplier GSTIN", required=True))
    issues.extend(_validate_gstin(data.buyer_gstin, "buyer_gstin", "Buyer GSTIN", required=False))

    # 2. Buyer GSTIN vs workspace client
    if data.buyer_gstin and data.buyer_gstin != data.client_gstin:
        issues.append(
            ValidationIssue(
                rule_code="BUYER_GSTIN_MISMATCH",
                severity="ERROR",
                field_name="buyer_gstin",
                message=(
                    f"Buyer GSTIN '{data.buyer_gstin}' does not match active client GSTIN "
                    f"'{data.client_gstin}'. Invoice may have been uploaded to the wrong client inbox."
                ),
            )
        )

    # 3. Invoice number & Financial Year boundary
    if not data.invoice_number or not data.invoice_number.strip():
        issues.append(
            ValidationIssue(
                rule_code="INV_NO_MISSING",
                severity="ERROR",
                field_name="invoice_number",
                message="Invoice number is missing or unreadable; check the source document.",
            )
        )

    if data.invoice_date is None:
        if data.raw_date_invalid:
            issues.append(
                ValidationIssue(
                    rule_code="INV_DATE_INVALID",
                    severity="ERROR",
                    field_name="invoice_date",
                    message="Invoice date could not be parsed into a valid calendar date; verify DD/MM/YYYY format.",
                )
            )
        else:
            issues.append(
                ValidationIssue(
                    rule_code="INV_DATE_MISSING",
                    severity="ERROR",
                    field_name="invoice_date",
                    message="Invoice date is missing or unreadable; required for FY and GSTR-2B period check.",
                )
            )
    elif not (data.fy_start_date <= data.invoice_date <= data.fy_end_date):
        issues.append(
            ValidationIssue(
                rule_code="FY_OUT_OF_RANGE",
                severity="ERROR",
                field_name="invoice_date",
                message=(
                    f"Invoice date {data.invoice_date.isoformat()} falls outside FY {data.fy_label} "
                    f"({data.fy_start_date.isoformat()} to {data.fy_end_date.isoformat()})."
                ),
            )
        )

    # 4. State code vs Place of Supply & CGST+SGST vs IGST logic
    if data.place_of_supply_code:
        if data.place_of_supply_code not in ACTIVE_STATE_CODES:
            issues.append(
                ValidationIssue(
                    rule_code="POS_INVALID",
                    severity="ERROR",
                    field_name="place_of_supply_code",
                    message=f"Place of Supply code '{data.place_of_supply_code}' is not an active GST state code.",
                )
            )
        elif data.place_of_supply_code != data.client_state_code:
            issues.append(
                ValidationIssue(
                    rule_code="POS_VS_CLIENT_STATE",
                    severity="WARNING",
                    field_name="place_of_supply_code",
                    message=(
                        f"Place of Supply '{data.place_of_supply_code}' differs from client state "
                        f"'{data.client_state_code}'. Review ITC eligibility under IGST Place of Supply rules."
                    ),
                )
            )

    supplier_state = (
        data.supplier_gstin[:2]
        if data.supplier_gstin and len(data.supplier_gstin) >= 2 and data.supplier_gstin[:2].isdigit()
        else None
    )
    effective_pos = data.place_of_supply_code or data.client_state_code
    if supplier_state and effective_pos:
        if supplier_state == effective_pos:
            if data.igst_total > Decimal("0.00"):
                issues.append(
                    ValidationIssue(
                        rule_code="INTRA_STATE_IGST",
                        severity="ERROR",
                        field_name="igst_total",
                        message=(
                            f"Intra-state supply (supplier state '{supplier_state}' == POS '{effective_pos}') "
                            f"cannot charge IGST (found ₹{data.igst_total:.2f}); expected CGST + SGST."
                        ),
                    )
                )
            if abs(data.cgst_total - data.sgst_total) > Decimal("0.05"):
                issues.append(
                    ValidationIssue(
                        rule_code="CGST_SGST_UNEQUAL",
                        severity="ERROR",
                        field_name="cgst_total",
                        message=(
                            f"CGST (₹{data.cgst_total:.2f}) and SGST (₹{data.sgst_total:.2f}) must be equal "
                            f"for intra-state supplies (difference ₹{abs(data.cgst_total - data.sgst_total):.2f})."
                        ),
                    )
                )
        else:
            if data.cgst_total > Decimal("0.00") or data.sgst_total > Decimal("0.00"):
                issues.append(
                    ValidationIssue(
                        rule_code="INTER_STATE_CGST_SGST",
                        severity="ERROR",
                        field_name="cgst_total",
                        message=(
                            f"Inter-state supply (supplier state '{supplier_state}' != POS '{effective_pos}') "
                            f"charged CGST ₹{data.cgst_total:.2f} / SGST ₹{data.sgst_total:.2f}; expected IGST."
                        ),
                    )
                )
            if (
                data.taxable_total > Decimal("0.00")
                and any(li.gst_rate > Decimal("0.00") for li in line_items)
                and data.igst_total == Decimal("0.00")
            ):
                issues.append(
                    ValidationIssue(
                        rule_code="INTER_STATE_MISSING_IGST",
                        severity="ERROR",
                        field_name="igst_total",
                        message=(
                            f"Inter-state taxable supply (₹{data.taxable_total:.2f}) with positive GST rates "
                            "has IGST ₹0.00."
                        ),
                    )
                )

    # 5. Line totals & header reconciliation
    if line_items:
        line_taxable_sum = sum((li.taxable_value for li in line_items), Decimal("0.00"))
        if abs(line_taxable_sum - data.taxable_total) > Decimal("0.05"):
            issues.append(
                ValidationIssue(
                    rule_code="LINE_TAXABLE_MISMATCH",
                    severity="ERROR",
                    field_name="taxable_total",
                    message=(
                        f"Sum of line taxable values (₹{line_taxable_sum:.2f}) differs from header "
                        f"taxable total (₹{data.taxable_total:.2f}) by ₹{abs(line_taxable_sum - data.taxable_total):.2f}."
                    ),
                )
            )

        line_tax_sum = sum(
            (li.cgst_amount + li.sgst_amount + li.igst_amount for li in line_items), Decimal("0.00")
        )
        header_tax_sum = data.cgst_total + data.sgst_total + data.igst_total
        if abs(line_tax_sum - header_tax_sum) > Decimal("0.10"):
            issues.append(
                ValidationIssue(
                    rule_code="LINE_TAX_MISMATCH",
                    severity="ERROR",
                    field_name="cgst_total",
                    message=(
                        f"Sum of line GST (₹{line_tax_sum:.2f}) differs from header GST "
                        f"(₹{header_tax_sum:.2f}) by ₹{abs(line_tax_sum - header_tax_sum):.2f}."
                    ),
                )
            )

        for li in line_items:
            if li.quantity is not None and li.rate is not None and (li.quantity > 0 or li.rate > 0):
                expected_taxable = li.quantity * li.rate
                if abs(expected_taxable - li.taxable_value) > Decimal("0.10"):
                    issues.append(
                        ValidationIssue(
                            rule_code="LINE_QTY_RATE_MISMATCH",
                            severity="WARNING",
                            field_name=f"line_items[{li.line_no}].taxable_value",
                            message=(
                                f"Line {li.line_no} ({li.description[:40]}): qty ({li.quantity}) × rate "
                                f"(₹{li.rate:.2f}) = ₹{expected_taxable:.2f}, but taxable value is "
                                f"₹{li.taxable_value:.2f} (check for trade discount or OCR error)."
                            ),
                        )
                    )

            expected_line_gst = (li.taxable_value * li.gst_rate) / Decimal("100")
            actual_line_gst = li.cgst_amount + li.sgst_amount + li.igst_amount
            if abs(expected_line_gst - actual_line_gst) > Decimal("0.50"):
                issues.append(
                    ValidationIssue(
                        rule_code="LINE_GST_RATE_MISMATCH",
                        severity="ERROR",
                        field_name=f"line_items[{li.line_no}].gst_rate",
                        message=(
                            f"Line {li.line_no}: {li.gst_rate:.2f}% on ₹{li.taxable_value:.2f} expects "
                            f"₹{expected_line_gst:.2f} GST, but found ₹{actual_line_gst:.2f}."
                        ),
                    )
                )

    # 6. Grand total & rounding logic
    expected_subtotal = (
        data.taxable_total + data.cgst_total + data.sgst_total + data.igst_total + data.cess_total
    )
    diff = data.grand_total - (expected_subtotal + data.round_off)
    if abs(diff) > Decimal("0.05"):
        implicit_diff = data.grand_total - expected_subtotal
        if data.round_off == Decimal("0.00") and abs(implicit_diff) <= Decimal("1.00"):
            issues.append(
                ValidationIssue(
                    rule_code="IMPLICIT_ROUND_OFF",
                    severity="WARNING",
                    field_name="round_off",
                    message=(
                        f"Grand total ₹{data.grand_total:.2f} implies an unrecorded round-off of "
                        f"₹{implicit_diff:+.2f} over subtotal ₹{expected_subtotal:.2f}."
                    ),
                )
            )
        else:
            issues.append(
                ValidationIssue(
                    rule_code="GRAND_TOTAL_MISMATCH",
                    severity="ERROR",
                    field_name="grand_total",
                    message=(
                        f"Grand total ₹{data.grand_total:.2f} does not reconcile with taxable + taxes + "
                        f"round-off (₹{expected_subtotal + data.round_off:.2f}); difference is ₹{diff:+.2f}."
                    ),
                )
            )

    if abs(data.round_off) > Decimal("1.00"):
        issues.append(
            ValidationIssue(
                rule_code="EXCESSIVE_ROUND_OFF",
                severity="WARNING",
                field_name="round_off",
                message=f"Round-off ₹{data.round_off:+.2f} exceeds ±₹1.00 normal GST rounding tolerance.",
            )
        )

    # 7. OCR confidence guardrail
    if (
        data.extraction_method == "ocr_tesseract"
        and data.ocr_confidence is not None
        and data.ocr_confidence < Decimal("0.78")
    ):
        pct = (data.ocr_confidence * Decimal("100")).quantize(Decimal("0.1"))
        issues.append(
            ValidationIssue(
                rule_code="LOW_OCR_CONFIDENCE",
                severity="WARNING",
                field_name="ocr_confidence",
                message=(
                    f"Low OCR confidence ({pct}% < 78.0%). Manually verify GSTINs, invoice number, "
                    "and decimal amounts against the scan."
                ),
            )
        )

    return issues
