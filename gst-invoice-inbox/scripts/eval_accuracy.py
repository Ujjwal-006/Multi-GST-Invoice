"""
Standalone extraction & validation accuracy evaluation harness for the 150-invoice synthetic dataset.

Usage:
    python scripts/eval_accuracy.py --limit 10
    python scripts/eval_accuracy.py --resume
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
sys.path.insert(0, str(BACKEND_DIR))

from app.config import get_settings
from app.services.extractor import ExtractionError, extract_document_text
from app.services.llm_structurer import extract_invoice_with_llm
from app.services.pipeline import normalize_invoice_number
from app.services.validator import InvoiceValidationInput, LineItemInput, validate_invoice_rules

EXACT_FIELDS = (
    "supplier_gstin",
    "buyer_gstin",
    "invoice_number",
    "invoice_date",
    "place_of_supply_code",
)
NUMERIC_FIELDS = (
    "taxable_total",
    "cgst_total",
    "sgst_total",
    "igst_total",
    "round_off",
    "grand_total",
)

CLIENTS_META = {
    "sharma-traders": ("27AABCS1429B1ZU", "27"),
    "patel-hardware": ("24AABCP4821K1ZI", "24"),
}


def _norm_str(val: object) -> str:
    if val is None:
        return ""
    return " ".join(str(val).strip().upper().split())


def _num_match(pred: object, truth: object) -> bool:
    try:
        p = Decimal(str(pred if pred is not None else "0"))
        t = Decimal(str(truth if truth is not None else "0"))
        return abs(p - t) <= Decimal("0.05")
    except Exception:
        return False


def _map_gt_to_expected_rules(planted: list[str]) -> set[str]:
    mapping = {
        "GSTIN_CHECKSUM": "GSTIN_CHECKSUM",
        "GSTIN_FORMAT": "SUPPLIER_GSTIN_FORMAT",
        "GSTIN_DISCONTINUED_STATE": "GSTIN_DISCONTINUED_STATE",
        "WRONG_CLIENT_BUYER_GSTIN": "BUYER_GSTIN_MISMATCH",
        "TAX_SPLIT_INTRA_IGST": "INTRA_STATE_IGST",
        "TAX_SPLIT_INTER_CGST_SGST": "INTER_STATE_CGST_SGST",
        "TAX_SPLIT_UNEQUAL_CGST_SGST": "CGST_SGST_UNEQUAL",
        "POS_MISMATCH": "POS_VS_CLIENT_STATE",
        "LINE_QTY_RATE_MISMATCH": "LINE_QTY_RATE_MISMATCH",
        "LINE_GST_MATH_MISMATCH": "LINE_GST_RATE_MISMATCH",
        "HEADER_LINE_TAXABLE_MISMATCH": "LINE_TAXABLE_MISMATCH",
        "GRAND_TOTAL_MISMATCH": "GRAND_TOTAL_MISMATCH",
        "EXCESSIVE_ROUND_OFF": "EXCESSIVE_ROUND_OFF",
        "DATE_OUTSIDE_FY": "FY_OUT_OF_RANGE",
        "MISSING_INVOICE_DATE": "INV_DATE_MISSING",
        "DUPLICATE_EXACT": "DUPLICATE_FILE_HASH",
        "DUPLICATE_REFORMATTED_NO": "DUPLICATE_INVOICE",
        "LOW_CONTRAST_SCAN": "LOW_OCR_CONFIDENCE",
    }
    return {mapping[p] for p in planted if p in mapping}


def run_evaluation(limit: int | None, resume: bool, cache_path: Path, out_md: Path, out_json: Path) -> int:
    settings = get_settings()
    dataset_dir = REPO_ROOT / "synthetic_dataset"
    gt_path = dataset_dir / "ground_truth.json"
    if not gt_path.is_file():
        print(f"Missing {gt_path}. Run scripts/generate_synthetic_dataset.py first.", file=sys.stderr)
        return 1

    records: list[dict] = json.loads(gt_path.read_text(encoding="utf-8"))
    if limit is not None:
        records = records[:limit]

    cache: dict[str, dict] = {}
    if resume and cache_path.is_file():
        cache = json.loads(cache_path.read_text(encoding="utf-8"))

    seen_hashes: dict[str, set[str]] = defaultdict(set)
    seen_inv_keys: dict[str, set[tuple[str, str]]] = defaultdict(set)

    results: list[dict] = []
    for rec in records:
        fname = rec["filename"]
        fpath = dataset_dir / fname
        fhash = hashlib.sha256(fpath.read_bytes()).hexdigest()

        if fname in cache:
            entry = cache[fname]
        else:
            entry = {
                "filename": fname,
                "file_type": rec["file_type"],
                "planted_errors": rec["planted_errors"],
                "extraction_error": None,
                "extraction_method": None,
                "ocr_confidence": None,
                "predicted": None,
            }
            try:
                ext = extract_document_text(fpath, settings)
                entry["extraction_method"] = ext.extraction_method
                entry["ocr_confidence"] = str(ext.ocr_confidence)
                parsed, _ = extract_invoice_with_llm(ext.raw_text, settings)
                entry["predicted"] = json.loads(parsed.model_dump_json())
            except Exception as exc:
                entry["extraction_error"] = str(exc)

            cache[fname] = entry
            cache_path.parent.mkdir(parents=True, exist_ok=True)
            cache_path.write_text(json.dumps(cache, indent=2), encoding="utf-8")

        # Run deterministic GST validation on predicted payload (if extracted)
        pred = entry.get("predicted")
        fired_rules: set[str] = set()
        if pred is not None:
            client_gstin, client_state = CLIENTS_META[rec["client_code"]]
            inv_date = date.fromisoformat(pred["invoice_date"]) if pred.get("invoice_date") else None
            val_in = InvoiceValidationInput(
                supplier_gstin=pred.get("supplier_gstin"),
                buyer_gstin=pred.get("buyer_gstin"),
                invoice_number=pred.get("invoice_number"),
                invoice_date=inv_date,
                place_of_supply_code=pred.get("place_of_supply_code"),
                taxable_total=Decimal(pred["taxable_total"]),
                cgst_total=Decimal(pred["cgst_total"]),
                sgst_total=Decimal(pred["sgst_total"]),
                igst_total=Decimal(pred["igst_total"]),
                cess_total=Decimal(pred["cess_total"]),
                round_off=Decimal(pred["round_off"]),
                grand_total=Decimal(pred["grand_total"]),
                line_items=[
                    LineItemInput(
                        line_no=li["line_no"],
                        description=li["description"],
                        quantity=Decimal(li["quantity"]),
                        rate=Decimal(li["rate"]),
                        taxable_value=Decimal(li["taxable_value"]),
                        gst_rate=Decimal(li["gst_rate"]),
                        cgst_amount=Decimal(li["cgst_amount"]),
                        sgst_amount=Decimal(li["sgst_amount"]),
                        igst_amount=Decimal(li["igst_amount"]),
                    )
                    for li in pred.get("line_items", [])
                ],
                client_gstin=client_gstin,
                client_state_code=client_state,
                fy_label="2025-26",
                fy_start_date=date(2025, 4, 1),
                fy_end_date=date(2026, 3, 31),
                extraction_method=entry["extraction_method"] or "pdf_text",
                ocr_confidence=Decimal(entry["ocr_confidence"] or "1.0000"),
            )
            fired_rules = {i.rule_code for i in validate_invoice_rules(val_in)}

            if fhash in seen_hashes[rec["client_code"]]:
                fired_rules.add("DUPLICATE_FILE_HASH")
            seen_hashes[rec["client_code"]].add(fhash)

            norm_no = normalize_invoice_number(pred.get("invoice_number"))
            if pred.get("supplier_gstin") and norm_no:
                inv_key = (pred["supplier_gstin"], norm_no)
                if inv_key in seen_inv_keys[rec["client_code"]]:
                    fired_rules.add("DUPLICATE_INVOICE")
                seen_inv_keys[rec["client_code"]].add(inv_key)

        entry_eval = dict(entry)
        entry_eval["fired_rules"] = sorted(fired_rules)
        entry_eval["expected_rules"] = sorted(_map_gt_to_expected_rules(rec["planted_errors"]))
        results.append(entry_eval)

    # Compute field-level accuracy
    all_fields = list(EXACT_FIELDS) + list(NUMERIC_FIELDS)
    stats = {
        group: {f: [0, 0] for f in all_fields} for group in ("overall", "pdf", "scan")
    }
    failures: list[dict] = []

    for rec, ev in zip(records, results):
        pred = ev.get("predicted")
        ftype = rec["file_type"]
        if pred is None:
            for f in all_fields:
                stats["overall"][f][1] += 1
                stats[ftype][f][1] += 1
            failures.append({"filename": rec["filename"], "error": ev["extraction_error"], "failed_fields": all_fields})
            continue

        row_failed: list[str] = []
        for f in EXACT_FIELDS:
            ok = _norm_str(pred.get(f)) == _norm_str(rec.get(f))
            stats["overall"][f][1] += 1
            stats[ftype][f][1] += 1
            if ok:
                stats["overall"][f][0] += 1
                stats[ftype][f][0] += 1
            else:
                row_failed.append(f)

        for f in NUMERIC_FIELDS:
            ok = _num_match(pred.get(f), rec.get(f))
            stats["overall"][f][1] += 1
            stats[ftype][f][1] += 1
            if ok:
                stats["overall"][f][0] += 1
                stats[ftype][f][0] += 1
            else:
                row_failed.append(f)

        if row_failed:
            failures.append({"filename": rec["filename"], "file_type": ftype, "failed_fields": row_failed})

    # Validation rule precision & recall on planted errors
    tp = fp = fn = tn = 0
    for ev in results:
        if ev.get("predicted") is None:
            continue
        expected = set(ev["expected_rules"])
        fired = set(ev["fired_rules"])
        if expected:
            if expected.issubset(fired) or (expected & fired):
                tp += 1
            else:
                fn += 1
        else:
            if fired:
                fp += 1
            else:
                tn += 1

    precision = (tp / (tp + fp) * 100.0) if (tp + fp) else 0.0
    recall = (tp / (tp + fn) * 100.0) if (tp + fn) else 0.0
    fpr = (fp / (fp + tn) * 100.0) if (fp + tn) else 0.0

    def pct(hit: int, tot: int) -> str:
        return f"{(hit / tot * 100.0):.1f}% ({hit}/{tot})" if tot else "N/A"

    extracted_ok = sum(1 for r in results if r.get("predicted") is not None)
    lines = [
        "# Baseline Extraction & Validation Accuracy Report",
        "",
        f"- **Evaluated at:** {datetime.now().isoformat(timespec='seconds')}",
        f"- **LLM Provider:** `{settings.LLM_PROVIDER}`",
        f"- **Records Evaluated:** {len(results)} (`{extracted_ok}` extracted, `{len(results) - extracted_ok}` failed)",
        "",
        "## Field-Level Extraction Accuracy",
        "",
        "| Field | Overall | Digital PDFs | Photographed Scans |",
        "|---|---|---|---|",
    ]
    for f in all_fields:
        lines.append(
            f"| `{f}` | {pct(*stats['overall'][f])} | {pct(*stats['pdf'][f])} | {pct(*stats['scan'][f])} |"
        )

    lines.extend(
        [
            "",
            "## Validation Rule Detection (Extracted Records)",
            "",
            f"- **True Positives (Planted errors caught):** {tp}",
            f"- **False Negatives (Planted errors missed):** {fn}",
            f"- **False Positives (Clean invoices flagged):** {fp}",
            f"- **Precision:** {precision:.1f}%",
            f"- **Recall:** {recall:.1f}%",
            f"- **False-Positive Rate on Clean Invoices:** {fpr:.1f}%",
            "",
        ]
    )

    out_md.parent.mkdir(parents=True, exist_ok=True)
    out_md.write_text("\n".join(lines), encoding="utf-8")
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(
        json.dumps({"failures": failures[:50], "results": results}, indent=2), encoding="utf-8"
    )
    print(f"Wrote {out_md} and {out_json} ({extracted_ok}/{len(results)} extracted).")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate GST Invoice Inbox accuracy against ground_truth.json")
    parser.add_argument("--limit", type=int, default=None, help="Evaluate only first N records")
    parser.add_argument("--resume", action="store_true", help="Reuse cached extraction results")
    parser.add_argument(
        "--cache",
        type=Path,
        default=REPO_ROOT / "synthetic_dataset" / "eval_cache.json",
        help="Path to extraction cache JSON",
    )
    parser.add_argument(
        "--output-md",
        type=Path,
        default=REPO_ROOT / "docs" / "ACCURACY_REPORT_BASELINE.md",
    )
    parser.add_argument(
        "--output-json",
        type=Path,
        default=REPO_ROOT / "docs" / "accuracy_failures_baseline.json",
    )
    args = parser.parse_args()
    raise SystemExit(run_evaluation(args.limit, args.resume, args.cache, args.output_md, args.output_json))


if __name__ == "__main__":
    main()
