from __future__ import annotations

import calendar
import csv
import io
import uuid
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Optional

from openpyxl import Workbook
from openpyxl.styles import Font
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models import Client, Invoice


class UnbalancedVoucherError(ValueError):
    """Raised if an approved invoice fails exact Decimal zero-sum balancing."""


def _parse_month_bounds(month: Optional[str]) -> tuple[date, date] | None:
    if not month:
        return None
    parts = month.strip().split("-")
    if len(parts) != 2:
        raise ValueError("month must be formatted as YYYY-MM.")
    year, mon = int(parts[0]), int(parts[1])
    if not (1 <= mon <= 12):
        raise ValueError("month must be between 01 and 12.")
    last_day = calendar.monthrange(year, mon)[1]
    return date(year, mon, 1), date(year, mon, last_day)


def fetch_approved_invoices(
    db: Session,
    client_id: int,
    fy_id: Optional[int] = None,
    month: Optional[str] = None,
) -> list[Invoice]:
    """Strictly fetch APPROVED invoices scoped to client_id (and optional fy_id / YYYY-MM month)."""
    stmt = (
        select(Invoice)
        .options(joinedload(Invoice.document), selectinload(Invoice.line_items))
        .where(Invoice.client_id == client_id, Invoice.status == "APPROVED")
    )
    if fy_id is not None:
        stmt = stmt.where(Invoice.fy_id == fy_id)

    bounds = _parse_month_bounds(month)
    if bounds is not None:
        start_dt, end_dt = bounds
        stmt = stmt.where(Invoice.invoice_date >= start_dt, Invoice.invoice_date <= end_dt)

    stmt = stmt.order_by(Invoice.supplier_gstin.asc(), Invoice.invoice_date.asc(), Invoice.id.asc())
    return list(db.scalars(stmt).all())


def generate_ledger_csv(invoices: list[Invoice]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Invoice Date",
            "Invoice Number",
            "Supplier Name",
            "Supplier GSTIN",
            "Buyer GSTIN",
            "Place of Supply",
            "Reverse Charge",
            "Taxable Value",
            "CGST",
            "SGST",
            "IGST",
            "Cess",
            "Round Off",
            "Grand Total",
            "Approved At",
        ]
    )
    for inv in invoices:
        writer.writerow(
            [
                inv.invoice_date.isoformat() if inv.invoice_date else "",
                inv.invoice_number or "",
                inv.supplier_name or "",
                inv.supplier_gstin or "",
                inv.buyer_gstin or "",
                inv.place_of_supply_code or "",
                "Yes" if inv.reverse_charge else "No",
                f"{inv.taxable_total:.2f}",
                f"{inv.cgst_total:.2f}",
                f"{inv.sgst_total:.2f}",
                f"{inv.igst_total:.2f}",
                f"{inv.cess_total:.2f}",
                f"{inv.round_off:.2f}",
                f"{inv.grand_total:.2f}",
                inv.approved_at.isoformat() if inv.approved_at else "",
            ]
        )
    return buf.getvalue().encode("utf-8-sig")


def _add_ledger_entry(
    voucher_el: ET.Element,
    ledger_name: str,
    is_deemed_positive: str,
    amount: Decimal,
    is_party_ledger: str = "No",
) -> None:
    entry = ET.SubElement(voucher_el, "ALLLEDGERENTRIES.LIST")
    ET.SubElement(entry, "LEDGERNAME").text = ledger_name
    ET.SubElement(entry, "ISDEEMEDPOSITIVE").text = is_deemed_positive
    ET.SubElement(entry, "ISPARTYLEDGER").text = is_party_ledger
    ET.SubElement(entry, "AMOUNT").text = f"{amount:.2f}"


def generate_tally_purchase_xml(client: Client, invoices: list[Invoice]) -> str:
    envelope = ET.Element("ENVELOPE")
    header = ET.SubElement(envelope, "HEADER")
    ET.SubElement(header, "TALLYREQUEST").text = "Import Data"
    body = ET.SubElement(envelope, "BODY")
    import_data = ET.SubElement(body, "IMPORTDATA")
    req_desc = ET.SubElement(import_data, "REQUESTDESC")
    ET.SubElement(req_desc, "REPORTNAME").text = "Vouchers"
    static_vars = ET.SubElement(req_desc, "STATICVARIABLES")
    if client.tally_company_name:
        ET.SubElement(static_vars, "SVCURRENTCOMPANY").text = client.tally_company_name

    req_data = ET.SubElement(import_data, "REQUESTDATA")

    for inv in invoices:
        computed_sum = (
            inv.taxable_total
            + inv.cgst_total
            + inv.sgst_total
            + inv.igst_total
            + inv.cess_total
            + inv.round_off
        )
        if computed_sum != inv.grand_total:
            raise UnbalancedVoucherError(
                f"Invoice #{inv.id} ({inv.invoice_number}) is unbalanced: "
                f"taxable+taxes+round_off={computed_sum:.2f} != grand_total={inv.grand_total:.2f}."
            )

        tally_msg = ET.SubElement(req_data, "TALLYMESSAGE", {"xmlns:UDF": "TallyUDF"})
        voucher = ET.SubElement(
            tally_msg,
            "VOUCHER",
            {
                "VCHTYPE": "Purchase",
                "ACTION": "Create",
                "OBJVIEW": "Accounting Voucher View",
            },
        )
        date_str = inv.invoice_date.strftime("%Y%m%d") if inv.invoice_date else ""
        guid_seed = f"{client.gstin}|{inv.supplier_gstin or ''}|{inv.normalized_invoice_no or inv.id}"
        guid = str(uuid.uuid5(uuid.NAMESPACE_URL, guid_seed))
        party_name = inv.supplier_name or inv.supplier_gstin or f"Supplier-{inv.id}"

        ET.SubElement(voucher, "DATE").text = date_str
        ET.SubElement(voucher, "REFERENCEDATE").text = date_str
        ET.SubElement(voucher, "GUID").text = guid
        ET.SubElement(voucher, "VOUCHERTYPENAME").text = "Purchase"
        ET.SubElement(voucher, "VOUCHERNUMBER").text = inv.invoice_number or str(inv.id)
        ET.SubElement(voucher, "REFERENCE").text = inv.invoice_number or str(inv.id)
        ET.SubElement(voucher, "PARTYLEDGERNAME").text = party_name
        if inv.supplier_gstin:
            ET.SubElement(voucher, "PARTYGSTIN").text = inv.supplier_gstin
        ET.SubElement(voucher, "NARRATION").text = (
            f"Purchase from {party_name} | Inv {inv.invoice_number or inv.id}"
        )

        # Party Ledger (Credit = positive AMOUNT, ISDEEMEDPOSITIVE=No)
        _add_ledger_entry(voucher, party_name, "No", inv.grand_total, is_party_ledger="Yes")

        # Purchase & Tax Ledgers (Debit = negative AMOUNT, ISDEEMEDPOSITIVE=Yes)
        if inv.taxable_total != Decimal("0.00"):
            _add_ledger_entry(voucher, client.default_purchase_ledger, "Yes", -inv.taxable_total)
        if inv.cgst_total > Decimal("0.00"):
            _add_ledger_entry(voucher, client.default_cgst_ledger, "Yes", -inv.cgst_total)
        if inv.sgst_total > Decimal("0.00"):
            _add_ledger_entry(voucher, client.default_sgst_ledger, "Yes", -inv.sgst_total)
        if inv.igst_total > Decimal("0.00"):
            _add_ledger_entry(voucher, client.default_igst_ledger, "Yes", -inv.igst_total)
        if inv.cess_total > Decimal("0.00"):
            _add_ledger_entry(voucher, "Input Cess", "Yes", -inv.cess_total)

        if inv.round_off > Decimal("0.00"):
            _add_ledger_entry(voucher, client.default_roundoff_ledger, "Yes", -inv.round_off)
        elif inv.round_off < Decimal("0.00"):
            _add_ledger_entry(voucher, client.default_roundoff_ledger, "No", abs(inv.round_off))

        # Final hard zero-sum assertion across emitted XML amounts
        emitted_sum = sum(
            (Decimal(el.text or "0.00") for el in voucher.findall(".//ALLLEDGERENTRIES.LIST/AMOUNT")),
            Decimal("0.00"),
        )
        if emitted_sum != Decimal("0.00"):
            raise UnbalancedVoucherError(
                f"Voucher for Invoice #{inv.id} failed zero-sum XML check (sum={emitted_sum:.2f})."
            )

    return ET.tostring(envelope, encoding="unicode", xml_declaration=True)


def generate_tally_masters_xml(client: Client, invoices: list[Invoice]) -> str:
    envelope = ET.Element("ENVELOPE")
    header = ET.SubElement(envelope, "HEADER")
    ET.SubElement(header, "TALLYREQUEST").text = "Import Data"
    body = ET.SubElement(envelope, "BODY")
    import_data = ET.SubElement(body, "IMPORTDATA")
    req_desc = ET.SubElement(import_data, "REQUESTDESC")
    ET.SubElement(req_desc, "REPORTNAME").text = "All Masters"
    static_vars = ET.SubElement(req_desc, "STATICVARIABLES")
    if client.tally_company_name:
        ET.SubElement(static_vars, "SVCURRENTCOMPANY").text = client.tally_company_name

    req_data = ET.SubElement(import_data, "REQUESTDATA")

    seen: set[tuple[str, str]] = set()
    for inv in invoices:
        name = (inv.supplier_name or inv.supplier_gstin or f"Supplier-{inv.id}").strip()
        gstin = (inv.supplier_gstin or "").strip()
        key = (name, gstin)
        if key in seen:
            continue
        seen.add(key)

        tally_msg = ET.SubElement(req_data, "TALLYMESSAGE", {"xmlns:UDF": "TallyUDF"})
        ledger = ET.SubElement(tally_msg, "LEDGER", {"NAME": name, "ACTION": "Create"})
        ET.SubElement(ledger, "NAME").text = name
        ET.SubElement(ledger, "PARENT").text = "Sundry Creditors"
        if gstin:
            ET.SubElement(ledger, "PARTYGSTIN").text = gstin
            ET.SubElement(ledger, "GSTREGISTRATIONTYPE").text = "Regular"
        else:
            ET.SubElement(ledger, "GSTREGISTRATIONTYPE").text = "Unregistered"

    return ET.tostring(envelope, encoding="unicode", xml_declaration=True)


def generate_monthly_register_xlsx(
    client: Client,
    fy_label: str,
    month: Optional[str],
    invoices: list[Invoice],
) -> bytes:
    wb = Workbook()
    bold = Font(bold=True)
    money_fmt = "#,##0.00"

    # Sheet 1: Summary
    ws_sum = wb.active
    ws_sum.title = "Summary"
    period_label = month or f"FY {fy_label} (All Months)"

    total_taxable = sum((i.taxable_total for i in invoices), Decimal("0.00"))
    total_cgst = sum((i.cgst_total for i in invoices), Decimal("0.00"))
    total_sgst = sum((i.sgst_total for i in invoices), Decimal("0.00"))
    total_igst = sum((i.igst_total for i in invoices), Decimal("0.00"))
    total_cess = sum((i.cess_total for i in invoices), Decimal("0.00"))
    total_grand = sum((i.grand_total for i in invoices), Decimal("0.00"))
    rcm_taxable = sum((i.taxable_total for i in invoices if i.reverse_charge), Decimal("0.00"))
    rcm_tax = sum(
        (i.cgst_total + i.sgst_total + i.igst_total for i in invoices if i.reverse_charge),
        Decimal("0.00"),
    )

    summary_rows = [
        ("Client Legal Name", client.legal_name),
        ("Client GSTIN", client.gstin),
        ("Period", period_label),
        ("Approved Invoices", len(invoices)),
        ("Total Taxable Value", total_taxable),
        ("Total Input CGST", total_cgst),
        ("Total Input SGST", total_sgst),
        ("Total Input IGST", total_igst),
        ("Total Input Cess", total_cess),
        ("Total Grand Value", total_grand),
        ("RCM Taxable Value", rcm_taxable),
        ("RCM Tax Total", rcm_tax),
    ]
    for r_idx, (label, val) in enumerate(summary_rows, start=1):
        ws_sum.cell(r_idx, 1, label).font = bold
        c = ws_sum.cell(r_idx, 2, val)
        if isinstance(val, Decimal):
            c.number_format = money_fmt

    # GST Slab Breakdown
    slab_start = len(summary_rows) + 2
    ws_sum.cell(slab_start, 1, "GST Slab Breakdown").font = bold
    headers_slab = ["GST Rate %", "Taxable Value", "CGST", "SGST", "IGST", "Total Tax"]
    for col_idx, h in enumerate(headers_slab, start=1):
        ws_sum.cell(slab_start + 1, col_idx, h).font = bold

    slabs: dict[Decimal, list[Decimal]] = {
        Decimal("0.00"): [Decimal("0.00")] * 4,
        Decimal("5.00"): [Decimal("0.00")] * 4,
        Decimal("12.00"): [Decimal("0.00")] * 4,
        Decimal("18.00"): [Decimal("0.00")] * 4,
        Decimal("28.00"): [Decimal("0.00")] * 4,
    }
    for inv in invoices:
        for li in inv.line_items:
            bucket = slabs.setdefault(li.gst_rate, [Decimal("0.00")] * 4)
            bucket[0] += li.taxable_value
            bucket[1] += li.cgst_amount
            bucket[2] += li.sgst_amount
            bucket[3] += li.igst_amount

    row_cursor = slab_start + 2
    for rate_key in sorted(slabs.keys()):
        tx, cg, sg, ig = slabs[rate_key]
        ws_sum.cell(row_cursor, 1, f"{rate_key:.0f}%")
        for col_idx, amt in enumerate((tx, cg, sg, ig, cg + sg + ig), start=2):
            c = ws_sum.cell(row_cursor, col_idx, amt)
            c.number_format = money_fmt
        row_cursor += 1

    # Sheet 2: Purchase Register
    ws_reg = wb.create_sheet("Purchase Register")
    reg_headers = [
        "Supplier GSTIN",
        "Supplier Name",
        "Invoice Date",
        "Invoice Number",
        "Place of Supply",
        "Reverse Charge",
        "Taxable Value",
        "CGST",
        "SGST",
        "IGST",
        "Cess",
        "Round Off",
        "Grand Total",
    ]
    for col_idx, h in enumerate(reg_headers, start=1):
        ws_reg.cell(1, col_idx, h).font = bold

    for row_idx, inv in enumerate(invoices, start=2):
        vals = [
            inv.supplier_gstin or "",
            inv.supplier_name or "",
            inv.invoice_date.isoformat() if inv.invoice_date else "",
            inv.invoice_number or "",
            inv.place_of_supply_code or "",
            "Yes" if inv.reverse_charge else "No",
            inv.taxable_total,
            inv.cgst_total,
            inv.sgst_total,
            inv.igst_total,
            inv.cess_total,
            inv.round_off,
            inv.grand_total,
        ]
        for col_idx, v in enumerate(vals, start=1):
            c = ws_reg.cell(row_idx, col_idx, v)
            if isinstance(v, Decimal):
                c.number_format = money_fmt

    tot_row = len(invoices) + 2
    ws_reg.cell(tot_row, 1, "TOTAL").font = bold
    reg_totals = [
        (7, total_taxable),
        (8, total_cgst),
        (9, total_sgst),
        (10, total_igst),
        (11, total_cess),
        (12, sum((i.round_off for i in invoices), Decimal("0.00"))),
        (13, total_grand),
    ]
    for col_idx, amt in reg_totals:
        c = ws_reg.cell(tot_row, col_idx, amt)
        c.font = bold
        c.number_format = money_fmt

    # Sheet 3: HSN Summary
    ws_hsn = wb.create_sheet("HSN Summary")
    hsn_headers = ["HSN/SAC", "GST Rate %", "Total Quantity", "Taxable Value", "CGST", "SGST", "IGST"]
    for col_idx, h in enumerate(hsn_headers, start=1):
        ws_hsn.cell(1, col_idx, h).font = bold

    hsn_agg: dict[tuple[str, Decimal], list[Decimal]] = defaultdict(
        lambda: [Decimal("0.0000"), Decimal("0.00"), Decimal("0.00"), Decimal("0.00"), Decimal("0.00")]
    )
    for inv in invoices:
        for li in inv.line_items:
            key = (li.hsn_sac or "UNSPECIFIED", li.gst_rate)
            agg = hsn_agg[key]
            agg[0] += li.quantity
            agg[1] += li.taxable_value
            agg[2] += li.cgst_amount
            agg[3] += li.sgst_amount
            agg[4] += li.igst_amount

    for row_idx, ((hsn_code, gst_rate), agg) in enumerate(sorted(hsn_agg.items()), start=2):
        ws_hsn.cell(row_idx, 1, hsn_code)
        ws_hsn.cell(row_idx, 2, gst_rate).number_format = money_fmt
        ws_hsn.cell(row_idx, 3, agg[0]).number_format = "#,##0.0000"
        for col_idx, amt in enumerate(agg[1:], start=4):
            c = ws_hsn.cell(row_idx, col_idx, amt)
            c.number_format = money_fmt

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
