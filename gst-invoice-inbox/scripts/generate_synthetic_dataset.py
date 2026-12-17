"""
Deterministic 150-invoice synthetic Indian GST dataset generator.

Generates:
- synthetic_dataset/pdfs/    (65 clean + 30 planted-error digital PDFs)
- synthetic_dataset/scans/   (35 clean + 20 planted-error degraded scans)
- synthetic_dataset/ground_truth.json (150 records)
"""

from __future__ import annotations

import copy
import json
import random
import re
import shutil
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO
from pathlib import Path

import cv2
import pymupdf
import numpy as np
from PIL import Image
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

SEED = 42
GSTIN_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GSTIN_REGEX = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
DISCONTINUED_STATES = {"25", "28"}

ROOT_DIR = Path(__file__).resolve().parents[1]
DATASET_DIR = ROOT_DIR / "synthetic_dataset"
PDFS_DIR = DATASET_DIR / "pdfs"
SCANS_DIR = DATASET_DIR / "scans"

TWO_DP = Decimal("0.01")
FOUR_DP = Decimal("0.0001")


def d2(val: Decimal | int | str) -> Decimal:
    d = val if isinstance(val, Decimal) else Decimal(str(val))
    return d.quantize(TWO_DP, rounding=ROUND_HALF_UP)


def d4(val: Decimal | int | str) -> Decimal:
    d = val if isinstance(val, Decimal) else Decimal(str(val))
    return d.quantize(FOUR_DP, rounding=ROUND_HALF_UP)


def compute_gstin_checksum(gstin_prefix_14: str) -> str:
    """Official Indian GSTIN base-36 mod-36 check digit algorithm."""
    if len(gstin_prefix_14) != 14:
        raise ValueError(f"Expected 14 chars, got {len(gstin_prefix_14)}")
    total = 0
    for idx, ch in enumerate(gstin_prefix_14.upper()):
        cp = GSTIN_ALPHABET.index(ch)
        factor = 1 if idx % 2 == 0 else 2
        product = cp * factor
        total += (product // 36) + (product % 36)
    check_cp = (36 - (total % 36)) % 36
    return GSTIN_ALPHABET[check_cp]


def make_valid_gstin(state_code: str, pan: str, entity_code: str = "1") -> str:
    prefix = f"{state_code}{pan.upper()}{entity_code.upper()}Z"
    return prefix + compute_gstin_checksum(prefix)


def validate_gstin_checksum(gstin: str) -> bool:
    if not GSTIN_REGEX.match(gstin):
        return False
    return gstin[-1] == compute_gstin_checksum(gstin[:14])


def corrupt_gstin_checksum(gstin: str) -> str:
    last = gstin[-1]
    alt = GSTIN_ALPHABET[(GSTIN_ALPHABET.index(last) + 7) % 36]
    return gstin[:-1] + alt


@dataclass(frozen=True)
class ClientProfile:
    code: str
    legal_name: str
    gstin: str
    state_code: str
    address: str


CLIENTS = {
    "sharma-traders": ClientProfile(
        code="sharma-traders",
        legal_name="Sharma Traders Pvt Ltd",
        gstin="27AABCS1429B1ZU",
        state_code="27",
        address="Plot 42, MIDC Industrial Area, Andheri East, Mumbai, Maharashtra - 400093",
    ),
    "patel-hardware": ClientProfile(
        code="patel-hardware",
        legal_name="Patel Hardware & Electricals",
        gstin="24AABCP4821K1ZI",
        state_code="24",
        address="Shop 18, GIDC Estate, Naroda, Ahmedabad, Gujarat - 382330",
    ),
}

SUPPLIERS = [
    ("Apex Industrial Supplies LLP", "27", "AABCA4123D", "Mumbai, Maharashtra"),
    ("Narmada Steel & Alloys Pvt Ltd", "24", "AAACN7731M", "Surat, Gujarat"),
    ("Kaveri Precision Components", "29", "AAACK5519R", "Bengaluru, Karnataka"),
    ("Vindhya Packaging Solutions", "27", "AABCV9082L", "Pune, Maharashtra"),
    ("Deccan Office Automation", "36", "AAACD6124H", "Hyderabad, Telangana"),
    ("Saurashtra Polymers & Pipes", "24", "AAACS3390F", "Rajkot, Gujarat"),
    ("Indus Cloud & IT Services Pvt Ltd", "07", "AAACI8841P", "New Delhi, Delhi"),
    ("Konkan Logistics & Warehousing", "27", "AAACK2198Q", "Thane, Maharashtra"),
    ("Sabarmati Electricals Co.", "24", "AABCS6402N", "Vadodara, Gujarat"),
    ("Coromandel Fasteners Ltd", "33", "AAACC1945E", "Chennai, Tamil Nadu"),
]

CATALOG_ITEMS = [
    ("MS Hex Bolts M12x50 (Box of 100)", "7318", Decimal("5"), Decimal("420.00")),
    ("HDPE Industrial Pipe 50mm (per mtr)", "3917", Decimal("18"), Decimal("185.50")),
    ("Corrugated 5-Ply Shipping Cartons", "4819", Decimal("12"), Decimal("64.25")),
    ("Copper Armoured Cable 4-Core 16sqmm", "8544", Decimal("18"), Decimal("540.00")),
    ("LED Highbay Fixture 150W IP65", "9405", Decimal("18"), Decimal("2450.00")),
    ("Annual Cloud ERP & GST Filing SaaS", "9983", Decimal("18"), Decimal("14999.00")),
    ("Industrial Hydraulic Lubricant 20L", "2710", Decimal("18"), Decimal("3820.00")),
    ("Air Conditioner Split Inverter 1.5T", "8415", Decimal("28"), Decimal("31500.00")),
    ("A4 Copier Paper 75GSM (Ream)", "4802", Decimal("12"), Decimal("265.00")),
    ("Printed Thermal Barcode Labels (Roll)", "4821", Decimal("12"), Decimal("310.00")),
    ("Stainless Steel Ball Valve 2-inch", "8481", Decimal("18"), Decimal("1280.00")),
    ("Kraft Packaging Tape 48mm (Pack of 6)", "3919", Decimal("18"), Decimal("215.00")),
    ("Portland Cement OPC 53 Grade (50kg)", "2523", Decimal("28"), Decimal("395.00")),
    ("Cotton Industrial Hand Gloves (Pair)", "6116", Decimal("5"), Decimal("48.00")),
]

LAYOUTS = ("tally_bordered", "modern_saas", "compact_wholesale")


def build_clean_invoice(rng: random.Random, idx: int, layout: str) -> dict:
    client_code = "sharma-traders" if idx % 2 == 0 else "patel-hardware"
    client = CLIENTS[client_code]

    # Pick supplier: ~55% intra-state, ~45% inter-state
    same_state_suppliers = [s for s in SUPPLIERS if s[1] == client.state_code]
    diff_state_suppliers = [s for s in SUPPLIERS if s[1] != client.state_code]
    if rng.random() < 0.55 and same_state_suppliers:
        sup_name, sup_state, sup_pan, sup_city = rng.choice(same_state_suppliers)
    else:
        sup_name, sup_state, sup_pan, sup_city = rng.choice(diff_state_suppliers)

    supplier_gstin = make_valid_gstin(sup_state, sup_pan, "1")
    is_intra = sup_state == client.state_code

    inv_date = date(2025, 4, 1) + timedelta(days=rng.randint(0, 355))
    inv_no = f"INV/25-26/{100 + idx:03d}"

    num_lines = rng.randint(2, 4)
    chosen_catalog = rng.sample(CATALOG_ITEMS, num_lines)

    line_items = []
    taxable_sum = Decimal("0.00")
    cgst_sum = Decimal("0.00")
    sgst_sum = Decimal("0.00")
    igst_sum = Decimal("0.00")

    for line_no, (desc, hsn, gst_rate, base_rate) in enumerate(chosen_catalog, start=1):
        qty = Decimal(str(rng.choice([1, 2, 3, 5, 8, 10, 12, 15, 20]))).quantize(FOUR_DP)
        jitter = Decimal(str(rng.randint(-5, 10)))
        rate = d2(max(Decimal("25.00"), base_rate + jitter))
        taxable = d2(qty * rate)

        if is_intra:
            half_rate = gst_rate / Decimal("2")
            cgst = d2(taxable * half_rate / Decimal("100"))
            sgst = d2(taxable * half_rate / Decimal("100"))
            igst = Decimal("0.00")
        else:
            cgst = Decimal("0.00")
            sgst = Decimal("0.00")
            igst = d2(taxable * gst_rate / Decimal("100"))

        line_total = d2(taxable + cgst + sgst + igst)
        taxable_sum = d2(taxable_sum + taxable)
        cgst_sum = d2(cgst_sum + cgst)
        sgst_sum = d2(sgst_sum + sgst)
        igst_sum = d2(igst_sum + igst)

        line_items.append(
            {
                "line_no": line_no,
                "description": desc,
                "hsn_sac": hsn,
                "quantity": str(qty),
                "rate": str(rate),
                "taxable_value": str(taxable),
                "gst_rate": str(d2(gst_rate)),
                "cgst_amount": str(cgst),
                "sgst_amount": str(sgst),
                "igst_amount": str(igst),
                "line_total": str(line_total),
            }
        )

    raw_total = d2(taxable_sum + cgst_sum + sgst_sum + igst_sum)
    rounded_target = raw_total.quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    diff = d2(rounded_target - raw_total)
    round_off = diff if abs(diff) <= Decimal("0.40") else Decimal("0.00")
    grand_total = d2(raw_total + round_off)

    return {
        "layout": layout,
        "client_code": client_code,
        "fy_label": "2025-26",
        "supplier_name": sup_name,
        "supplier_city": sup_city,
        "supplier_gstin": supplier_gstin,
        "buyer_name": client.legal_name,
        "buyer_address": client.address,
        "buyer_gstin": client.gstin,
        "invoice_number": inv_no,
        "invoice_date": inv_date.isoformat(),
        "place_of_supply_code": client.state_code,
        "reverse_charge": False,
        "taxable_total": str(taxable_sum),
        "cgst_total": str(cgst_sum),
        "sgst_total": str(sgst_sum),
        "igst_total": str(igst_sum),
        "cess_total": "0.00",
        "round_off": str(round_off),
        "grand_total": str(grand_total),
        "line_items": line_items,
    }


def render_invoice_pdf_bytes(inv: dict) -> bytes:
    """Render an invoice dict into PDF bytes using one of 3 distinct layouts."""
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    width, height = A4
    layout = inv["layout"]

    margin = 14 * mm
    y = height - 16 * mm

    if layout == "modern_saas":
        c.setFillColor(colors.HexColor("#1e293b"))
        c.rect(0, height - 30 * mm, width, 30 * mm, fill=1, stroke=0)
        c.setFillColor(colors.white)
        c.setFont("Helvetica-Bold", 16)
        c.drawString(margin, height - 14 * mm, inv["supplier_name"])
        c.setFont("Helvetica", 9)
        c.drawString(margin, height - 20 * mm, f"GSTIN: {inv['supplier_gstin']}  |  {inv['supplier_city']}")
        c.setFont("Helvetica-Bold", 13)
        c.drawRightString(width - margin, height - 15 * mm, "TAX INVOICE")
        c.setFillColor(colors.black)
        y = height - 38 * mm
    elif layout == "tally_bordered":
        c.setLineWidth(1.0)
        c.rect(margin, 16 * mm, width - 2 * margin, height - 32 * mm)
        c.setFont("Helvetica-Bold", 14)
        c.drawCentredString(width / 2, y - 4 * mm, "TAX INVOICE")
        y -= 10 * mm
        c.line(margin, y, width - margin, y)
        y -= 6 * mm
        c.setFont("Helvetica-Bold", 11)
        c.drawString(margin + 3 * mm, y, inv["supplier_name"])
        c.setFont("Helvetica", 9)
        c.drawString(margin + 3 * mm, y - 4.5 * mm, f"Supplier GSTIN: {inv['supplier_gstin']}")
        c.drawString(margin + 3 * mm, y - 9 * mm, f"Location: {inv['supplier_city']}")
        y -= 14 * mm
    else:  # compact_wholesale
        c.setFont("Helvetica-Bold", 12)
        c.drawString(margin, y, inv["supplier_name"])
        c.setFont("Helvetica", 8.5)
        c.drawRightString(width - margin, y, "GST TAX INVOICE (ORIGINAL FOR RECIPIENT)")
        y -= 4.5 * mm
        c.drawString(margin, y, f"GSTIN: {inv['supplier_gstin']} | {inv['supplier_city']}")
        y -= 3 * mm
        c.setLineWidth(0.7)
        c.line(margin, y, width - margin, y)
        y -= 6 * mm

    # Buyer & Invoice Metadata block
    pad = 3 * mm if layout == "tally_bordered" else 0
    c.setFont("Helvetica-Bold", 9)
    c.drawString(margin + pad, y, "Billed To (Buyer):")
    c.drawString(width / 2 + 6 * mm, y, "Invoice Details:")
    y -= 4.5 * mm

    c.setFont("Helvetica", 8.5)
    c.drawString(margin + pad, y, inv["buyer_name"])
    c.drawString(width / 2 + 6 * mm, y, f"Invoice No: {inv['invoice_number']}")
    y -= 4.2 * mm

    c.drawString(margin + pad, y, f"Buyer GSTIN: {inv['buyer_gstin']}")
    inv_date_display = inv["invoice_date"] if inv["invoice_date"] else ""
    c.drawString(width / 2 + 6 * mm, y, f"Invoice Date: {inv_date_display}")
    y -= 4.2 * mm

    c.drawString(margin + pad, y, inv["buyer_address"][:58])
    c.drawString(width / 2 + 6 * mm, y, f"Place of Supply: {inv['place_of_supply_code']}")
    y -= 4.2 * mm
    rcm_str = "Yes" if inv["reverse_charge"] else "No"
    c.drawString(width / 2 + 6 * mm, y, f"Reverse Charge (RCM): {rcm_str}")
    y -= 7 * mm

    # Line items table
    col_x = [
        margin + 2 * mm,
        margin + 10 * mm,
        margin + 72 * mm,
        margin + 88 * mm,
        margin + 101 * mm,
        margin + 117 * mm,
        margin + 135 * mm,
        margin + 147 * mm,
        margin + 160 * mm,
        width - margin - 2 * mm,
    ]
    headers = ["#", "Description", "HSN", "Qty", "Rate", "Taxable", "GST%", "CGST", "SGST/IGST", "Total"]

    if layout == "modern_saas":
        c.setFillColor(colors.HexColor("#f1f5f9"))
        c.rect(margin, y - 4 * mm, width - 2 * margin, 7 * mm, fill=1, stroke=0)
        c.setFillColor(colors.black)
    else:
        c.setLineWidth(0.6)
        c.line(margin, y + 3 * mm, width - margin, y + 3 * mm)
        c.line(margin, y - 4 * mm, width - margin, y - 4 * mm)

    c.setFont("Helvetica-Bold", 7.8)
    c.drawString(col_x[0], y - 1.5 * mm, headers[0])
    c.drawString(col_x[1], y - 1.5 * mm, headers[1])
    c.drawString(col_x[2], y - 1.5 * mm, headers[2])
    c.drawRightString(col_x[4] - 2 * mm, y - 1.5 * mm, headers[3])
    c.drawRightString(col_x[5] - 2 * mm, y - 1.5 * mm, headers[4])
    c.drawRightString(col_x[6] - 2 * mm, y - 1.5 * mm, headers[5])
    c.drawRightString(col_x[7] - 1 * mm, y - 1.5 * mm, headers[6])
    c.drawRightString(col_x[8] - 1 * mm, y - 1.5 * mm, headers[7])
    c.drawRightString(col_x[9] - 16 * mm, y - 1.5 * mm, headers[8])
    c.drawRightString(col_x[9], y - 1.5 * mm, headers[9])
    y -= 8.5 * mm

    c.setFont("Helvetica", 7.8)
    for item in inv["line_items"]:
        qty_disp = str(Decimal(item["quantity"]).normalize())
        igst_dec = Decimal(item["igst_amount"])
        sgst_or_igst = f"IGST {item['igst_amount']}" if igst_dec > 0 else item["sgst_amount"]

        c.drawString(col_x[0], y, str(item["line_no"]))
        c.drawString(col_x[1], y, item["description"][:34])
        c.drawString(col_x[2], y, item["hsn_sac"] or "")
        c.drawRightString(col_x[4] - 2 * mm, y, qty_disp)
        c.drawRightString(col_x[5] - 2 * mm, y, item["rate"])
        c.drawRightString(col_x[6] - 2 * mm, y, item["taxable_value"])
        c.drawRightString(col_x[7] - 1 * mm, y, item["gst_rate"])
        c.drawRightString(col_x[8] - 1 * mm, y, item["cgst_amount"])
        c.drawRightString(col_x[9] - 16 * mm, y, sgst_or_igst)
        c.drawRightString(col_x[9], y, item["line_total"])
        y -= 5.8 * mm

        if layout == "tally_bordered":
            c.setStrokeColor(colors.HexColor("#cbd5e1"))
            c.line(margin, y + 3.5 * mm, width - margin, y + 3.5 * mm)
            c.setStrokeColor(colors.black)

    y -= 4 * mm
    c.setLineWidth(0.7)
    c.line(margin, y + 2 * mm, width - margin, y + 2 * mm)
    y -= 5 * mm

    # Summary block
    summary_rows = [
        ("Taxable Value Total:", inv["taxable_total"]),
        ("CGST Total:", inv["cgst_total"]),
        ("SGST Total:", inv["sgst_total"]),
        ("IGST Total:", inv["igst_total"]),
        ("Cess Total:", inv["cess_total"]),
        ("Round Off:", inv["round_off"]),
    ]
    c.setFont("Helvetica", 9)
    for label, val in summary_rows:
        c.drawString(width - 82 * mm, y, label)
        c.drawRightString(width - margin - 2 * mm, y, f"INR {val}")
        y -= 5 * mm

    c.setFont("Helvetica-Bold", 10.5)
    c.drawString(width - 82 * mm, y - 1 * mm, "Grand Total:")
    c.drawRightString(width - margin - 2 * mm, y - 1 * mm, f"INR {inv['grand_total']}")

    c.setFont("Helvetica-Oblique", 8)
    c.drawString(margin + pad, 22 * mm, "This is a computer-generated synthetic GST tax invoice for testing.")

    c.showPage()
    c.save()
    return buf.getvalue()


def degrade_pdf_to_scan(
    pdf_bytes: bytes,
    out_path: Path,
    rng: random.Random,
    low_contrast: bool = False,
) -> None:
    """Rasterize PDF bytes via PyMuPDF and apply phone-photo / scanner degradations via OpenCV + Pillow."""
    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
        pix = doc[0].get_pixmap(dpi=165)

    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
    if pix.n == 4:
        img = cv2.cvtColor(img, cv2.COLOR_RGBA2BGR)
    else:
        img = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)

    h, w = img.shape[:2]

    # 1. Subtle perspective tilt
    dx = int(w * rng.uniform(0.01, 0.025))
    dy = int(h * rng.uniform(0.01, 0.02))
    src_pts = np.float32([[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]])
    dst_pts = np.float32(
        [
            [rng.randint(0, dx), rng.randint(0, dy)],
            [w - 1 - rng.randint(0, dx), rng.randint(0, dy)],
            [rng.randint(0, dx), h - 1 - rng.randint(0, dy)],
            [w - 1 - rng.randint(0, dx), h - 1 - rng.randint(0, dy)],
        ]
    )
    persp_m = cv2.getPerspectiveTransform(src_pts, dst_pts)
    img = cv2.warpPerspective(img, persp_m, (w, h), borderValue=(238, 236, 232))

    # 2. Rotation between -4 and +4 degrees
    angle = rng.uniform(-4.0, 4.0)
    rot_m = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
    img = cv2.warpAffine(img, rot_m, (w, h), borderValue=(235, 233, 229))

    # 3. Uneven lighting gradient
    x_grad = np.linspace(rng.uniform(0.84, 0.94), rng.uniform(1.02, 1.08), w, dtype=np.float32)
    y_grad = np.linspace(rng.uniform(0.88, 0.96), rng.uniform(0.98, 1.06), h, dtype=np.float32)
    grad = np.outer(y_grad, x_grad)[..., None]
    img = np.clip(img.astype(np.float32) * grad, 0, 255).astype(np.uint8)

    # 4. Blur + optional heavy low-contrast washout
    if low_contrast:
        img = cv2.convertScaleAbs(img, alpha=0.45, beta=115)
        img = cv2.GaussianBlur(img, (5, 5), sigmaX=1.4)
        noise = np.random.default_rng(rng.randint(1, 99999)).normal(0, 10, img.shape)
        img = np.clip(img.astype(np.float32) + noise, 0, 255).astype(np.uint8)
        quality = rng.randint(45, 58)
    else:
        img = cv2.GaussianBlur(img, (3, 3), sigmaX=0.65)
        quality = rng.randint(65, 80)

    rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    pil_img = Image.fromarray(rgb)
    pil_img.save(out_path, format="JPEG", quality=quality)


def to_ground_truth_record(inv: dict, rel_filename: str, file_type: str, planted_errors: list[str]) -> dict:
    return {
        "filename": rel_filename,
        "file_type": file_type,
        "layout": inv["layout"],
        "client_code": inv["client_code"],
        "fy_label": inv["fy_label"],
        "planted_errors": planted_errors,
        "supplier_name": inv["supplier_name"],
        "supplier_gstin": inv["supplier_gstin"],
        "buyer_gstin": inv["buyer_gstin"],
        "invoice_number": inv["invoice_number"],
        "invoice_date": inv["invoice_date"],
        "place_of_supply_code": inv["place_of_supply_code"],
        "reverse_charge": inv["reverse_charge"],
        "taxable_total": inv["taxable_total"],
        "cgst_total": inv["cgst_total"],
        "sgst_total": inv["sgst_total"],
        "igst_total": inv["igst_total"],
        "cess_total": inv["cess_total"],
        "round_off": inv["round_off"],
        "grand_total": inv["grand_total"],
        "line_items": inv["line_items"],
    }


def _recompute_totals_from_lines(inv: dict) -> None:
    taxable = sum((Decimal(x["taxable_value"]) for x in inv["line_items"]), Decimal("0.00"))
    cgst = sum((Decimal(x["cgst_amount"]) for x in inv["line_items"]), Decimal("0.00"))
    sgst = sum((Decimal(x["sgst_amount"]) for x in inv["line_items"]), Decimal("0.00"))
    igst = sum((Decimal(x["igst_amount"]) for x in inv["line_items"]), Decimal("0.00"))
    inv["taxable_total"] = str(d2(taxable))
    inv["cgst_total"] = str(d2(cgst))
    inv["sgst_total"] = str(d2(sgst))
    inv["igst_total"] = str(d2(igst))
    inv["round_off"] = "0.00"
    inv["grand_total"] = str(d2(taxable + cgst + sgst + igst))


def _clean_dir(directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for item in directory.iterdir():
        if item.is_file() or item.is_symlink():
            item.unlink()


def generate_dataset() -> list[dict]:
    rng = random.Random(SEED)

    DATASET_DIR.mkdir(parents=True, exist_ok=True)
    _clean_dir(PDFS_DIR)
    _clean_dir(SCANS_DIR)

    records: list[dict] = []
    clean_pdfs_data: list[tuple[dict, Path]] = []
    clean_scans_data: list[tuple[dict, Path]] = []

    # 1. 65 Clean Digital PDFs
    for i in range(1, 66):
        layout = LAYOUTS[(i - 1) % len(LAYOUTS)]
        inv = build_clean_invoice(rng, i, layout)
        pdf_bytes = render_invoice_pdf_bytes(inv)
        rel = f"pdfs/clean_{i:03d}.pdf"
        out_path = DATASET_DIR / rel
        out_path.write_bytes(pdf_bytes)
        clean_pdfs_data.append((inv, out_path))
        records.append(to_ground_truth_record(inv, rel, "pdf", []))

    # 2. 35 Clean Scanned/Photographed Images
    for i in range(1, 36):
        layout = LAYOUTS[(i - 1) % len(LAYOUTS)]
        inv = build_clean_invoice(rng, 65 + i, layout)
        pdf_bytes = render_invoice_pdf_bytes(inv)
        rel = f"scans/clean_scan_{i:03d}.jpg"
        out_path = DATASET_DIR / rel
        degrade_pdf_to_scan(pdf_bytes, out_path, rng, low_contrast=False)
        clean_scans_data.append((inv, out_path))
        records.append(to_ground_truth_record(inv, rel, "scan", []))

    # 3. 50 Planted-Error Invoices (strictly 30 PDFs + 20 scans)
    # Exact category counts:
    #   8 bad GSTINs (5 pdf, 3 scan): 4 checksum, 2 format, 2 discontinued state (25/28)
    #   6 wrong-client buyer GSTIN (4 pdf, 2 scan)
    #   8 tax split / POS errors (5 pdf, 3 scan)
    #  10 arithmetic & rounding errors (7 pdf, 3 scan)
    #   6 FY / date errors (4 pdf, 2 scan)
    #   8 duplicates (5 pdf, 3 scan): 4 exact file copies (2 pdf, 2 scan), 4 reformatted inv_no (3 pdf, 1 scan)
    #   4 degraded/low-contrast scans (0 pdf, 4 scan)
    error_specs: list[tuple[str, str]] = [
        # Bad GSTINs (8)
        ("GSTIN_CHECKSUM", "pdf"),
        ("GSTIN_CHECKSUM", "pdf"),
        ("GSTIN_CHECKSUM", "pdf"),
        ("GSTIN_CHECKSUM", "scan"),
        ("GSTIN_FORMAT", "pdf"),
        ("GSTIN_FORMAT", "scan"),
        ("GSTIN_DISCONTINUED_STATE", "pdf"),
        ("GSTIN_DISCONTINUED_STATE", "scan"),
        # Wrong-client buyer GSTIN (6)
        ("WRONG_CLIENT_BUYER_GSTIN", "pdf"),
        ("WRONG_CLIENT_BUYER_GSTIN", "pdf"),
        ("WRONG_CLIENT_BUYER_GSTIN", "pdf"),
        ("WRONG_CLIENT_BUYER_GSTIN", "pdf"),
        ("WRONG_CLIENT_BUYER_GSTIN", "scan"),
        ("WRONG_CLIENT_BUYER_GSTIN", "scan"),
        # Tax split / POS errors (8)
        ("TAX_SPLIT_INTRA_IGST", "pdf"),
        ("TAX_SPLIT_INTRA_IGST", "scan"),
        ("TAX_SPLIT_INTER_CGST_SGST", "pdf"),
        ("TAX_SPLIT_INTER_CGST_SGST", "scan"),
        ("TAX_SPLIT_UNEQUAL_CGST_SGST", "pdf"),
        ("TAX_SPLIT_UNEQUAL_CGST_SGST", "pdf"),
        ("POS_MISMATCH", "pdf"),
        ("POS_MISMATCH", "scan"),
        # Arithmetic & rounding errors (10)
        ("LINE_QTY_RATE_MISMATCH", "pdf"),
        ("LINE_QTY_RATE_MISMATCH", "scan"),
        ("LINE_GST_MATH_MISMATCH", "pdf"),
        ("LINE_GST_MATH_MISMATCH", "pdf"),
        ("HEADER_LINE_TAXABLE_MISMATCH", "pdf"),
        ("HEADER_LINE_TAXABLE_MISMATCH", "scan"),
        ("GRAND_TOTAL_MISMATCH", "pdf"),
        ("GRAND_TOTAL_MISMATCH", "pdf"),
        ("EXCESSIVE_ROUND_OFF", "pdf"),
        ("EXCESSIVE_ROUND_OFF", "scan"),
        # FY / date errors (6)
        ("DATE_OUTSIDE_FY", "pdf"),
        ("DATE_OUTSIDE_FY", "pdf"),
        ("DATE_OUTSIDE_FY", "pdf"),
        ("DATE_OUTSIDE_FY", "scan"),
        ("MISSING_INVOICE_DATE", "pdf"),
        ("MISSING_INVOICE_DATE", "scan"),
        # Duplicates (8)
        ("DUPLICATE_EXACT", "pdf"),
        ("DUPLICATE_EXACT", "pdf"),
        ("DUPLICATE_EXACT", "scan"),
        ("DUPLICATE_EXACT", "scan"),
        ("DUPLICATE_REFORMATTED_NO", "pdf"),
        ("DUPLICATE_REFORMATTED_NO", "pdf"),
        ("DUPLICATE_REFORMATTED_NO", "pdf"),
        ("DUPLICATE_REFORMATTED_NO", "scan"),
        # Degraded low-contrast scans (4)
        ("LOW_CONTRAST_SCAN", "scan"),
        ("LOW_CONTRAST_SCAN", "scan"),
        ("LOW_CONTRAST_SCAN", "scan"),
        ("LOW_CONTRAST_SCAN", "scan"),
    ]

    pdf_err_idx = 0
    scan_err_idx = 0
    dup_exact_pdf_i = 0
    dup_exact_scan_i = 0
    dup_reformat_i = 0
    discontinued_i = 0

    for seq, (err_code, ftype) in enumerate(error_specs, start=1):
        layout = LAYOUTS[(seq - 1) % len(LAYOUTS)]
        inv = build_clean_invoice(rng, 100 + seq, layout)
        low_contrast = False

        if err_code == "GSTIN_CHECKSUM":
            inv["supplier_gstin"] = corrupt_gstin_checksum(inv["supplier_gstin"])
        elif err_code == "GSTIN_FORMAT":
            inv["supplier_gstin"] = "27AAB1429B1Z" if seq % 2 == 0 else "2712345678901ZU"
        elif err_code == "GSTIN_DISCONTINUED_STATE":
            disc_state = "25" if discontinued_i % 2 == 0 else "28"
            discontinued_i += 1
            inv["supplier_gstin"] = make_valid_gstin(disc_state, "AABCD5123K", "1")
        elif err_code == "WRONG_CLIENT_BUYER_GSTIN":
            # Place Patel Hardware's GSTIN inside Sharma Traders' batch
            inv["client_code"] = "sharma-traders"
            inv["buyer_name"] = CLIENTS["sharma-traders"].legal_name
            inv["buyer_gstin"] = CLIENTS["patel-hardware"].gstin
            inv["place_of_supply_code"] = CLIENTS["sharma-traders"].state_code
        elif err_code == "TAX_SPLIT_INTRA_IGST":
            client = CLIENTS[inv["client_code"]]
            sup = next(s for s in SUPPLIERS if s[1] == client.state_code)
            inv["supplier_name"] = sup[0]
            inv["supplier_city"] = sup[3]
            inv["supplier_gstin"] = make_valid_gstin(sup[1], sup[2], "1")
            for item in inv["line_items"]:
                tax_amt = Decimal(item["cgst_amount"]) + Decimal(item["sgst_amount"]) + Decimal(item["igst_amount"])
                item["cgst_amount"] = "0.00"
                item["sgst_amount"] = "0.00"
                item["igst_amount"] = str(d2(tax_amt))
                item["line_total"] = str(d2(Decimal(item["taxable_value"]) + tax_amt))
            _recompute_totals_from_lines(inv)
        elif err_code == "TAX_SPLIT_INTER_CGST_SGST":
            client = CLIENTS[inv["client_code"]]
            sup = next(s for s in SUPPLIERS if s[1] != client.state_code)
            inv["supplier_name"] = sup[0]
            inv["supplier_city"] = sup[3]
            inv["supplier_gstin"] = make_valid_gstin(sup[1], sup[2], "1")
            for item in inv["line_items"]:
                tax_amt = Decimal(item["cgst_amount"]) + Decimal(item["sgst_amount"]) + Decimal(item["igst_amount"])
                half = d2(tax_amt / Decimal("2"))
                item["cgst_amount"] = str(half)
                item["sgst_amount"] = str(d2(tax_amt - half))
                item["igst_amount"] = "0.00"
                item["line_total"] = str(d2(Decimal(item["taxable_value"]) + tax_amt))
            _recompute_totals_from_lines(inv)
        elif err_code == "TAX_SPLIT_UNEQUAL_CGST_SGST":
            client = CLIENTS[inv["client_code"]]
            sup = next(s for s in SUPPLIERS if s[1] == client.state_code)
            inv["supplier_name"] = sup[0]
            inv["supplier_city"] = sup[3]
            inv["supplier_gstin"] = make_valid_gstin(sup[1], sup[2], "1")
            for item in inv["line_items"]:
                tax_amt = d2(Decimal(item["taxable_value"]) * Decimal(item["gst_rate"]) / Decimal("100"))
                half = d2(tax_amt / Decimal("2"))
                item["cgst_amount"] = str(d2(half + Decimal("15.00")))
                item["sgst_amount"] = str(d2(max(Decimal("0.00"), half - Decimal("15.00"))))
                item["igst_amount"] = "0.00"
                item["line_total"] = str(
                    d2(Decimal(item["taxable_value"]) + Decimal(item["cgst_amount"]) + Decimal(item["sgst_amount"]))
                )
            _recompute_totals_from_lines(inv)
        elif err_code == "POS_MISMATCH":
            inv["place_of_supply_code"] = "29" if inv["client_code"] != "karnataka" else "07"
        elif err_code == "LINE_QTY_RATE_MISMATCH":
            first = inv["line_items"][0]
            first["taxable_value"] = str(d2(Decimal(first["taxable_value"]) + Decimal("150.00")))
            first["line_total"] = str(
                d2(
                    Decimal(first["taxable_value"])
                    + Decimal(first["cgst_amount"])
                    + Decimal(first["sgst_amount"])
                    + Decimal(first["igst_amount"])
                )
            )
            _recompute_totals_from_lines(inv)
        elif err_code == "LINE_GST_MATH_MISMATCH":
            first = inv["line_items"][0]
            if Decimal(first["igst_amount"]) > 0:
                first["igst_amount"] = str(d2(Decimal(first["igst_amount"]) + Decimal("45.00")))
            else:
                first["cgst_amount"] = str(d2(Decimal(first["cgst_amount"]) + Decimal("22.50")))
                first["sgst_amount"] = str(d2(Decimal(first["sgst_amount"]) + Decimal("22.50")))
            first["line_total"] = str(
                d2(
                    Decimal(first["taxable_value"])
                    + Decimal(first["cgst_amount"])
                    + Decimal(first["sgst_amount"])
                    + Decimal(first["igst_amount"])
                )
            )
            _recompute_totals_from_lines(inv)
        elif err_code == "HEADER_LINE_TAXABLE_MISMATCH":
            inv["taxable_total"] = str(d2(Decimal(inv["taxable_total"]) + Decimal("200.00")))
            inv["grand_total"] = str(d2(Decimal(inv["grand_total"]) + Decimal("200.00")))
        elif err_code == "GRAND_TOTAL_MISMATCH":
            inv["grand_total"] = str(d2(Decimal(inv["grand_total"]) + Decimal("35.00")))
        elif err_code == "EXCESSIVE_ROUND_OFF":
            inv["round_off"] = "2.40"
            inv["grand_total"] = str(
                d2(
                    Decimal(inv["taxable_total"])
                    + Decimal(inv["cgst_total"])
                    + Decimal(inv["sgst_total"])
                    + Decimal(inv["igst_total"])
                    + Decimal("2.40")
                )
            )
        elif err_code == "DATE_OUTSIDE_FY":
            inv["invoice_date"] = "2024-03-28"
        elif err_code == "MISSING_INVOICE_DATE":
            inv["invoice_date"] = None
        elif err_code == "DUPLICATE_EXACT":
            if ftype == "pdf":
                src_inv, src_path = clean_pdfs_data[dup_exact_pdf_i]
                dup_exact_pdf_i += 1
                inv = copy.deepcopy(src_inv)
                pdf_err_idx += 1
                rel = f"pdfs/error_{pdf_err_idx:03d}_dup_exact.pdf"
                shutil.copyfile(src_path, DATASET_DIR / rel)
                records.append(to_ground_truth_record(inv, rel, "pdf", [err_code]))
                continue
            else:
                src_inv, src_path = clean_scans_data[dup_exact_scan_i]
                dup_exact_scan_i += 1
                inv = copy.deepcopy(src_inv)
                scan_err_idx += 1
                rel = f"scans/error_scan_{scan_err_idx:03d}_dup_exact.jpg"
                shutil.copyfile(src_path, DATASET_DIR / rel)
                records.append(to_ground_truth_record(inv, rel, "scan", [err_code]))
                continue
        elif err_code == "DUPLICATE_REFORMATTED_NO":
            src_inv, _ = clean_pdfs_data[10 + dup_reformat_i]
            dup_reformat_i += 1
            inv = copy.deepcopy(src_inv)
            inv["invoice_number"] = inv["invoice_number"].replace("/", "-")
        elif err_code == "LOW_CONTRAST_SCAN":
            low_contrast = True

        pdf_bytes = render_invoice_pdf_bytes(inv)
        if ftype == "pdf":
            pdf_err_idx += 1
            rel = f"pdfs/error_{pdf_err_idx:03d}_{err_code.lower()}.pdf"
            (DATASET_DIR / rel).write_bytes(pdf_bytes)
        else:
            scan_err_idx += 1
            rel = f"scans/error_scan_{scan_err_idx:03d}_{err_code.lower()}.jpg"
            degrade_pdf_to_scan(pdf_bytes, DATASET_DIR / rel, rng, low_contrast=low_contrast)

        records.append(to_ground_truth_record(inv, rel, ftype, [err_code]))

    gt_path = DATASET_DIR / "ground_truth.json"
    gt_path.write_text(json.dumps(records, indent=2), encoding="utf-8")
    return records


def main() -> None:
    records = generate_dataset()
    clean_pdfs = sum(1 for r in records if r["file_type"] == "pdf" and not r["planted_errors"])
    clean_scans = sum(1 for r in records if r["file_type"] == "scan" and not r["planted_errors"])
    err_pdfs = sum(1 for r in records if r["file_type"] == "pdf" and r["planted_errors"])
    err_scans = sum(1 for r in records if r["file_type"] == "scan" and r["planted_errors"])

    print(
        f"Generated {len(records)} records: "
        f"{clean_pdfs} clean PDFs, {clean_scans} clean scans, "
        f"{err_pdfs} error PDFs, {err_scans} error scans."
    )


if __name__ == "__main__":
    main()
