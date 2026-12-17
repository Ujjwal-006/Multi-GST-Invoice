import csv
import io
import sys
import xml.etree.ElementTree as ET
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path

import pytest
from openpyxl import load_workbook
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, create_db_engine
from app.main import seed_initial_data
from app.models import Client, Document, FinancialYear, Invoice, LineItem
from app.services.exports import (
    UnbalancedVoucherError,
    fetch_approved_invoices,
    generate_ledger_csv,
    generate_monthly_register_xlsx,
    generate_tally_purchase_xml,
)


def _seed_sample_bills(db):
    sharma = db.query(Client).filter(Client.code == "sharma-traders").one()
    fy = db.query(FinancialYear).filter(FinancialYear.client_id == sharma.id).one()

    def make_inv(idx: int, status: str, name: str, inv_no: str, round_off: Decimal, grand: Decimal):
        doc = Document(
            client_id=sharma.id,
            fy_id=fy.id,
            storage_path=f"/tmp/f{idx}.pdf",
            original_filename=f"f{idx}.pdf",
            mime_type="application/pdf",
            size_bytes=500,
            sha256=f"{idx:064d}",
            source="upload",
            extraction_method="pdf_text",
        )
        db.add(doc)
        db.flush()
        inv = Invoice(
            document_id=doc.id,
            client_id=sharma.id,
            fy_id=fy.id,
            status=status,
            supplier_name=name,
            supplier_gstin="27AABCA4123D1Z1",
            buyer_gstin=sharma.gstin,
            invoice_number=inv_no,
            normalized_invoice_no=inv_no.replace("/", ""),
            invoice_date=date(2025, 6, 10 + idx),
            place_of_supply_code="27",
            taxable_total=Decimal("1000.00"),
            cgst_total=Decimal("90.00"),
            sgst_total=Decimal("90.00"),
            igst_total=Decimal("0.00"),
            cess_total=Decimal("0.00"),
            round_off=round_off,
            grand_total=grand,
            approved_at=datetime.now(timezone.utc) if status == "APPROVED" else None,
        )
        inv.line_items.append(
            LineItem(
                line_no=1,
                description="Item",
                hsn_sac="7318",
                quantity=Decimal("2.0000"),
                rate=Decimal("500.00"),
                taxable_value=Decimal("1000.00"),
                gst_rate=Decimal("18.00"),
                cgst_amount=Decimal("90.00"),
                sgst_amount=Decimal("90.00"),
                igst_amount=Decimal("0.00"),
                line_total=Decimal("1180.00"),
            )
        )
        db.add(inv)
        db.flush()
        return inv

    # Approved with positive round-off & special XML chars in name
    make_inv(1, "APPROVED", "M/s Shah & Sons <Mumbai> 'HQ'", "INV/25/001", Decimal("0.25"), Decimal("1180.25"))
    # Approved with negative round-off
    make_inv(2, "APPROVED", "Patel Metals Pvt Ltd", "INV/25/002", Decimal("-0.30"), Decimal("1179.70"))
    # Unapproved statuses must NEVER appear in any export
    make_inv(3, "READY_TO_APPROVE", "Ready Only", "INV/25/003", Decimal("0.00"), Decimal("1180.00"))
    make_inv(4, "NEEDS_REVIEW", "Needs Review", "INV/25/004", Decimal("0.00"), Decimal("1180.00"))
    make_inv(5, "REJECTED", "Rejected", "INV/25/005", Decimal("0.00"), Decimal("1180.00"))
    db.commit()
    return sharma, fy


def test_tally_xml_escaping_guid_stability_zero_sum_and_approved_only(tmp_path: Path) -> None:
    engine = create_db_engine(f"sqlite:///{(tmp_path / 'xml.db').as_posix()}")
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    Base.metadata.create_all(bind=engine)

    with Session() as db:
        seed_initial_data(db)
        sharma, fy = _seed_sample_bills(db)
        approved = fetch_approved_invoices(db, sharma.id, fy_id=fy.id)
        assert len(approved) == 2

        xml1 = generate_tally_purchase_xml(sharma, approved)
        xml2 = generate_tally_purchase_xml(sharma, approved)
        root1 = ET.fromstring(xml1)
        root2 = ET.fromstring(xml2)

        vouchers1 = root1.findall(".//VOUCHER")
        vouchers2 = root2.findall(".//VOUCHER")
        assert len(vouchers1) == 2

        # Deterministic GUID stability across repeated exports + YYYYMMDD dates
        assert [v.findtext("GUID") for v in vouchers1] == [v.findtext("GUID") for v in vouchers2]
        assert vouchers1[0].findtext("DATE") == "20250611"
        assert vouchers1[0].findtext("PARTYLEDGERNAME") == "M/s Shah & Sons <Mumbai> 'HQ'"

        # Zero-sum debit/credit check on both positive and negative round-off vouchers
        for v in vouchers1:
            amounts = [Decimal(el.text) for el in v.findall(".//ALLLEDGERENTRIES.LIST/AMOUNT")]
            assert sum(amounts, Decimal("0.00")) == Decimal("0.00")

        # CSV and XLSX exclude unapproved bills
        csv_bytes = generate_ledger_csv(approved)
        csv_rows = list(csv.reader(io.StringIO(csv_bytes.decode("utf-8-sig"))))
        assert len(csv_rows) == 3  # header + 2 approved

        xlsx_bytes = generate_monthly_register_xlsx(sharma, fy.label, "2025-06", approved)
        wb = load_workbook(io.BytesIO(xlsx_bytes))
        assert wb["Summary"].cell(4, 2).value == 2

        # Unbalanced invoice must be rejected
        approved[0].grand_total = Decimal("9999.00")
        with pytest.raises(UnbalancedVoucherError):
            generate_tally_purchase_xml(sharma, approved)
