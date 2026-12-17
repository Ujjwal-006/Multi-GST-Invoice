import { useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, FileText } from "lucide-react";
import { InvoiceDetail as InvoiceDetailType, formatInr } from "../api";
import { Card, DataTable, EmptyState, StatusBadge, statusBadgeClass } from "./ui";

export { statusBadgeClass };

interface InvoiceDetailProps {
  invoice: InvoiceDetailType | null;
  onJumpToReview?: (invoiceId: number) => void;
}

function formatConfidence(val: string | null): string {
  if (val === null) return "—";
  const pct = Number(val) * 100;
  if (Number.isNaN(pct)) return val;
  return `${pct.toFixed(1)}%`;
}

export function InvoiceDetail({ invoice, onJumpToReview }: InvoiceDetailProps) {
  const [showRawText, setShowRawText] = useState(false);

  if (!invoice) {
    return (
      <EmptyState
        title="No invoice selected"
        description="Upload PDFs or scans, or pick a recent invoice from the left panel."
        icon={<FileText className="h-5 w-5 text-[#7C7C8A]" />}
        className="min-h-80"
      />
    );
  }

  const headerFields: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: "Supplier Name", value: invoice.supplier_name || "—" },
    { label: "Supplier GSTIN", value: invoice.supplier_gstin || "—", mono: true },
    { label: "Buyer GSTIN", value: invoice.buyer_gstin || "—", mono: true },
    { label: "Invoice No", value: invoice.invoice_number || "—", mono: true },
    { label: "Invoice Date", value: invoice.invoice_date || "—" },
    { label: "Place of Supply (POS)", value: invoice.place_of_supply_code || "—", mono: true },
    { label: "Reverse Charge (RCM)", value: invoice.reverse_charge ? "Yes" : "No" },
    {
      label: "Extraction / OCR Conf.",
      value: `${invoice.document.extraction_method} (${formatConfidence(invoice.document.ocr_confidence)})`,
      mono: true,
    },
  ];

  const moneyCards: Array<{ label: string; value: string; highlight?: boolean }> = [
    { label: "Taxable Value", value: formatInr(invoice.taxable_total) },
    { label: "CGST", value: formatInr(invoice.cgst_total) },
    { label: "SGST", value: formatInr(invoice.sgst_total) },
    { label: "IGST", value: formatInr(invoice.igst_total) },
    { label: "Round Off", value: formatInr(invoice.round_off) },
    { label: "Grand Total", value: formatInr(invoice.grand_total), highlight: true },
  ];

  return (
    <div className="space-y-5">
      {/* Contained Sticky Anchor Bar for Long Line Items & OCR Text */}
      <div className="sticky top-[73px] z-20 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#EBEBF2] bg-white/95 px-5 py-3 backdrop-blur-md obisoft-card-shadow">
        <div className="min-w-0">
          <div className="truncate text-sm font-bold text-[#14131A]">
            {invoice.supplier_name || invoice.document.original_filename}
          </div>
          <div className="font-mono text-[11px] text-[#7C7C8A]">
            {invoice.invoice_number || `Invoice #${invoice.id}`} ·{" "}
            {invoice.supplier_gstin || "No Supplier GSTIN"}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={invoice.status} />
          <div className="rounded-xl bg-[#14131A] px-3 py-1.5 font-mono text-xs font-bold text-[#B5EAC9] tabular-nums">
            ₹{formatInr(invoice.grand_total)}
          </div>
        </div>
      </div>

      {/* Header Metadata Card */}
      <Card tone="white" className="p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-[#EBEBF2] pb-3.5">
          <div>
            <h2 className="text-base font-bold text-[#14131A]">
              {invoice.supplier_name || invoice.document.original_filename}
            </h2>
            <p className="mt-0.5 text-xs text-[#7C7C8A]">
              File: <span className="font-mono text-[#14131A]">{invoice.document.original_filename}</span> ·
              Source <span className="font-mono">{invoice.document.source}</span> · SHA-256{" "}
              <span className="font-mono">{invoice.document.sha256.slice(0, 12)}…</span>
            </p>
          </div>
          <StatusBadge status={invoice.status} />
        </div>

        {invoice.status === "FAILED" && invoice.error_message && (
          <div className="mb-4 rounded-xl border border-[#DF5353]/30 bg-[#FDECEC] px-3.5 py-2.5 text-xs text-[#9E2626]">
            <strong className="font-bold">Processing Failed:</strong> {invoice.error_message}
          </div>
        )}

        <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {headerFields.map((field) => (
            <div key={field.label}>
              <dt className="text-[11px] font-medium text-[#7C7C8A]">{field.label}</dt>
              <dd
                className={`mt-0.5 text-sm text-[#14131A] ${
                  field.mono ? "font-mono tracking-tight" : "font-semibold"
                }`}
              >
                {field.value}
              </dd>
            </div>
          ))}
        </dl>

        {/* Totals Strip */}
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[#EBEBF2] pt-4 sm:grid-cols-3 lg:grid-cols-6">
          {moneyCards.map((card) => (
            <div
              key={card.label}
              className={`rounded-xl px-3 py-2.5 ${
                card.highlight
                  ? "keep-card-bottom bg-[#14131A] text-white"
                  : "border border-[#EBEBF2] bg-[#F7F7FB] text-[#14131A]"
              }`}
            >
              <div
                className={`text-[11px] font-medium ${
                  card.highlight ? "text-[#9A9AA8]" : "text-[#7C7C8A]"
                }`}
              >
                {card.label}
              </div>
              <div
                className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                  card.highlight ? "text-[#B5EAC9]" : "text-[#14131A]"
                }`}
              >
                ₹{card.value}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Validation Issues Panel */}
      <Card tone="white" className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#14131A]">
            GST Validation Checks ({invoice.validation_results.length})
          </h3>
        </div>
        {invoice.status === "QUEUED" || invoice.status === "EXTRACTING" ? (
          <p className="text-xs text-[#7C7C8A]">Extraction and validation in progress...</p>
        ) : invoice.validation_results.length === 0 && invoice.status === "READY_TO_APPROVE" ? (
          <div className="rounded-xl border border-[#B5EAC9] bg-[#B5EAC9]/30 px-3.5 py-2.5 text-xs font-semibold text-[#145834]">
            All deterministic GST checks passed (0 issues). Ready to approve.
          </div>
        ) : invoice.validation_results.length === 0 ? (
          <p className="text-xs text-[#7C7C8A]">No validation issues recorded.</p>
        ) : (
          <ul className="space-y-2">
            {invoice.validation_results.map((issue) => {
              const isErr = issue.severity === "ERROR";
              return (
                <li
                  key={issue.id}
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    isErr
                      ? "border-[#DF5353]/30 bg-[#FDECEC] text-[#8F1E1E]"
                      : "border-[#E8AD45]/40 bg-[#FEF6E6] text-[#825506]"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        isErr ? "bg-[#DF5353]/20 text-[#8F1E1E]" : "bg-[#E8AD45]/25 text-[#825506]"
                      }`}
                    >
                      {issue.severity}
                    </span>
                    <span className="font-mono font-bold">{issue.rule_code}</span>
                    {issue.field_name && (
                      <span className="font-mono text-[11px] opacity-75">({issue.field_name})</span>
                    )}
                  </div>
                  <p className="mt-1 leading-relaxed">{issue.message}</p>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Line Items Table */}
      <DataTable
        title={`Line Items (${invoice.line_items.length})`}
        headers={[
          { label: "#" },
          { label: "Description" },
          { label: "HSN" },
          { label: "Qty", align: "right" },
          { label: "Rate", align: "right" },
          { label: "Taxable", align: "right" },
          { label: "GST %", align: "right" },
          { label: "CGST", align: "right" },
          { label: "SGST", align: "right" },
          { label: "IGST", align: "right" },
          { label: "Total", align: "right" },
        ]}
      >
        {invoice.line_items.length === 0 ? (
          <tr>
            <td colSpan={11} className="px-4 py-6 text-center text-[#7C7C8A]">
              No line items extracted.
            </td>
          </tr>
        ) : (
          invoice.line_items.map((item) => (
            <tr key={item.id} className="transition-colors hover:bg-[#F7F7FB]">
              <td className="px-3 py-2.5 font-mono text-[#7C7C8A]">{item.line_no}</td>
              <td className="max-w-xs px-3 py-2.5 font-semibold text-[#14131A]">
                {item.description}
              </td>
              <td className="px-3 py-2.5 font-mono text-[#7C7C8A]">{item.hsn_sac || "—"}</td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                {Number(item.quantity).toString()}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                {formatInr(item.rate)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                {formatInr(item.taxable_value)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums">{item.gst_rate}%</td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                {formatInr(item.cgst_amount)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                {formatInr(item.sgst_amount)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                {formatInr(item.igst_amount)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono font-bold text-[#14131A] tabular-nums">
                {formatInr(item.line_total)}
              </td>
            </tr>
          ))
        )}
      </DataTable>

      {/* Collapsible Raw PDF / OCR Text + Optional Review Jump (Reviewer/Admin only) */}
      <Card tone="white" className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
          <button
            type="button"
            onClick={() => setShowRawText((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#5F66F2] hover:underline cursor-pointer"
          >
            <span>
              {showRawText
                ? `Hide Raw OCR Text (${invoice.document.extraction_method})`
                : `Inspect Raw OCR Text (${invoice.document.extraction_method})`}
            </span>
            {showRawText ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {onJumpToReview && (
            <button
              type="button"
              onClick={() => onJumpToReview(invoice.id)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#14131A] px-4 py-2 text-xs font-bold text-white transition hover:opacity-90 cursor-pointer"
            >
              <span>Open in Review Queue</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {showRawText && (
          <pre className="dark-scroll keep-code max-h-80 overflow-auto border-t border-[#EAEAF4] bg-[#14131A] p-4 font-mono-num text-[11px] leading-relaxed text-[#B9F3C9]">
            {invoice.document.raw_text || "(empty)"}
          </pre>
        )}
      </Card>
    </div>
  );
}
