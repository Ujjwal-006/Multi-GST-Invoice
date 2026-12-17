import sys
from datetime import date
from decimal import Decimal
from pathlib import Path

from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings
from app.database import Base, create_db_engine
from app.main import seed_initial_data
from app.models import Client, Document, FinancialYear, Invoice
from app.services.pipeline import _find_duplicate_issues, normalize_invoice_number
from app.services.validator import (
    InvoiceValidationInput,
    LineItemInput,
    compute_gstin_checksum,
    validate_invoice_rules,
)


def _gstin(state: str, pan: str = "AABCA4123D") -> str:
    prefix = f"{state}{pan}1Z"
    return prefix + compute_gstin_checksum(prefix)


def _base_input(**overrides) -> InvoiceValidationInput:
    buyer = _gstin("27", "AABCS1429B")
    base = dict(
        supplier_gstin=_gstin("27"),
        buyer_gstin=buyer,
        invoice_number="INV/25/042",
        invoice_date=date(2025, 7, 10),
        place_of_supply_code="27",
        taxable_total=Decimal("1000.00"),
        cgst_total=Decimal("90.00"),
        sgst_total=Decimal("90.00"),
        igst_total=Decimal("0.00"),
        cess_total=Decimal("0.00"),
        round_off=Decimal("0.00"),
        grand_total=Decimal("1180.00"),
        line_items=[
            LineItemInput(
                line_no=1,
                description="Industrial Valve",
                quantity=Decimal("2.0000"),
                rate=Decimal("500.00"),
                taxable_value=Decimal("1000.00"),
                gst_rate=Decimal("18.00"),
                cgst_amount=Decimal("90.00"),
                sgst_amount=Decimal("90.00"),
                igst_amount=Decimal("0.00"),
            )
        ],
        client_gstin=buyer,
        client_state_code="27",
        fy_label="2025-26",
        fy_start_date=date(2025, 4, 1),
        fy_end_date=date(2026, 3, 31),
        extraction_method="pdf_text",
        ocr_confidence=Decimal("1.0000"),
    )
    base.update(overrides)
    return InvoiceValidationInput(**base)


def test_gstin_checksum_remainder_zero_and_discontinued_states() -> None:
    # Construct a GSTIN whose mod-36 remainder is 0 (check digit == '0')
    rem0_gstin = next(
        f"27AABCA41{d1}{d2}D1Z0"
        for d1 in "0123456789"
        for d2 in "0123456789"
        if compute_gstin_checksum(f"27AABCA41{d1}{d2}D1Z") == "0"
    )
    assert rem0_gstin.endswith("0")
    assert validate_invoice_rules(_base_input(supplier_gstin=rem0_gstin)) == []

    # Invalid format & invalid checksum
    fmt_codes = {i.rule_code for i in validate_invoice_rules(_base_input(supplier_gstin="27BAD"))}
    assert "SUPPLIER_GSTIN_FORMAT" in fmt_codes

    bad_chk = rem0_gstin[:-1] + "X"
    chk_codes = {i.rule_code for i in validate_invoice_rules(_base_input(supplier_gstin=bad_chk))}
    assert "GSTIN_CHECKSUM" in chk_codes

    # Discontinued state codes 25 and 28
    for disc in ("25", "28"):
        codes = {i.rule_code for i in validate_invoice_rules(_base_input(supplier_gstin=_gstin(disc)))}
        assert "GSTIN_DISCONTINUED_STATE" in codes


def test_tax_splits_pos_line_reconciliation_and_rounding() -> None:
    # Buyer mismatch
    assert "BUYER_GSTIN_MISMATCH" in {
        i.rule_code for i in validate_invoice_rules(_base_input(buyer_gstin=_gstin("24", "AABCP4821K")))
    }

    # Intra-state IGST forbidden & unequal CGST/SGST
    assert "INTRA_STATE_IGST" in {
        i.rule_code
        for i in validate_invoice_rules(
            _base_input(cgst_total=Decimal("0.00"), sgst_total=Decimal("0.00"), igst_total=Decimal("180.00"))
        )
    }
    assert "CGST_SGST_UNEQUAL" in {
        i.rule_code
        for i in validate_invoice_rules(_base_input(cgst_total=Decimal("91.00"), sgst_total=Decimal("89.00")))
    }

    # Inter-state requires IGST & forbids CGST/SGST
    inter_sup = _gstin("24")
    inter_codes = {i.rule_code for i in validate_invoice_rules(_base_input(supplier_gstin=inter_sup))}
    assert {"INTER_STATE_CGST_SGST", "INTER_STATE_MISSING_IGST"}.issubset(inter_codes)

    # POS != client state warning
    assert "POS_VS_CLIENT_STATE" in {
        i.rule_code for i in validate_invoice_rules(_base_input(place_of_supply_code="29"))
    }

    # Line qty*rate warning, GST rate error, and line-to-header mismatch
    bad_line = LineItemInput(
        line_no=1,
        description="Valve",
        quantity=Decimal("3.0000"),  # 3 * 500 = 1500 != 1000
        rate=Decimal("500.00"),
        taxable_value=Decimal("1000.00"),
        gst_rate=Decimal("18.00"),
        cgst_amount=Decimal("20.00"),  # sum=40 != 180
        sgst_amount=Decimal("20.00"),
        igst_amount=Decimal("0.00"),
    )
    line_codes = {i.rule_code for i in validate_invoice_rules(_base_input(line_items=[bad_line]))}
    assert {"LINE_QTY_RATE_MISMATCH", "LINE_GST_RATE_MISMATCH", "LINE_TAX_MISMATCH"}.issubset(line_codes)

    assert "LINE_TAXABLE_MISMATCH" in {
        i.rule_code for i in validate_invoice_rules(_base_input(taxable_total=Decimal("1200.00")))
    }

    # Rounding & FY & OCR confidence
    assert "IMPLICIT_ROUND_OFF" in {
        i.rule_code for i in validate_invoice_rules(_base_input(grand_total=Decimal("1180.45")))
    }
    assert "EXCESSIVE_ROUND_OFF" in {
        i.rule_code
        for i in validate_invoice_rules(_base_input(round_off=Decimal("1.50"), grand_total=Decimal("1181.50")))
    }
    assert "GRAND_TOTAL_MISMATCH" in {
        i.rule_code for i in validate_invoice_rules(_base_input(grand_total=Decimal("1250.00")))
    }
    assert "FY_OUT_OF_RANGE" in {
        i.rule_code for i in validate_invoice_rules(_base_input(invoice_date=date(2024, 3, 28)))
    }
    assert {"INV_NO_MISSING", "INV_DATE_MISSING"}.issubset(
        {i.rule_code for i in validate_invoice_rules(_base_input(invoice_number="", invoice_date=None))}
    )
    assert "LOW_OCR_CONFIDENCE" in {
        i.rule_code
        for i in validate_invoice_rules(
            _base_input(extraction_method="ocr_tesseract", ocr_confidence=Decimal("0.7100"))
        )
    }


def test_duplicate_detection_is_client_isolated(tmp_path: Path) -> None:
    db_path = tmp_path / "dup.db"
    engine = create_db_engine(f"sqlite:///{db_path.as_posix()}")
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    Base.metadata.create_all(bind=engine)

    with Session() as db:
        seed_initial_data(db)
        sharma = db.query(Client).filter(Client.code == "sharma-traders").one()
        patel = db.query(Client).filter(Client.code == "patel-hardware").one()
        fy_sharma = db.query(FinancialYear).filter(FinancialYear.client_id == sharma.id).one()
        fy_patel = db.query(FinancialYear).filter(FinancialYear.client_id == patel.id).one()

        sup_gstin = _gstin("27")
        doc_a1 = Document(
            client_id=sharma.id,
            fy_id=fy_sharma.id,
            storage_path="/tmp/a1.pdf",
            original_filename="a1.pdf",
            mime_type="application/pdf",
            size_bytes=100,
            sha256="abc123" * 10 + "abcd",
            source="upload",
            extraction_method="pdf_text",
        )
        db.add(doc_a1)
        db.flush()
        inv_a1 = Invoice(
            document_id=doc_a1.id,
            client_id=sharma.id,
            fy_id=fy_sharma.id,
            status="READY_TO_APPROVE",
            supplier_gstin=sup_gstin,
            invoice_number="INV/25/042",
            normalized_invoice_no=normalize_invoice_number("INV/25/042"),
        )
        db.add(inv_a1)
        db.flush()

        # Client B (Patel) with SAME sha256 and SAME supplier_gstin + reformatted invoice_no must NOT trigger duplicate
        doc_b1 = Document(
            client_id=patel.id,
            fy_id=fy_patel.id,
            storage_path="/tmp/b1.pdf",
            original_filename="b1.pdf",
            mime_type="application/pdf",
            size_bytes=100,
            sha256=doc_a1.sha256,
            source="upload",
            extraction_method="pdf_text",
        )
        db.add(doc_b1)
        db.flush()
        inv_b1 = Invoice(
            document_id=doc_b1.id,
            client_id=patel.id,
            fy_id=fy_patel.id,
            status="NEEDS_REVIEW",
            supplier_gstin=sup_gstin,
            invoice_number="INV-25-042",
            normalized_invoice_no=normalize_invoice_number("INV-25-042"),
        )
        db.add(inv_b1)
        db.flush()
        assert _find_duplicate_issues(db, inv_b1, doc_b1, include_later_invoices=True) == []

        # Client A (Sharma) with reformatted invoice number MUST trigger DUPLICATE_INVOICE
        doc_a2 = Document(
            client_id=sharma.id,
            fy_id=fy_sharma.id,
            storage_path="/tmp/a2.pdf",
            original_filename="a2.pdf",
            mime_type="application/pdf",
            size_bytes=100,
            sha256="def456" * 10 + "defg",
            source="upload",
            extraction_method="pdf_text",
        )
        db.add(doc_a2)
        db.flush()
        inv_a2 = Invoice(
            document_id=doc_a2.id,
            client_id=sharma.id,
            fy_id=fy_sharma.id,
            status="NEEDS_REVIEW",
            supplier_gstin=sup_gstin,
            invoice_number="INV-25-042",
            normalized_invoice_no=normalize_invoice_number("INV-25-042"),
        )
        db.add(inv_a2)
        db.flush()
        dup_codes = {i.rule_code for i in _find_duplicate_issues(db, inv_a2, doc_a2)}
        assert "DUPLICATE_INVOICE" in dup_codes
