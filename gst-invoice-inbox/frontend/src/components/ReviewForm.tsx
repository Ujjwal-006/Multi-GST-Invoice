import { useCallback, useEffect, useRef, useState } from "react";
import { Calculator, Check, Plus, Save, Trash2, X } from "lucide-react";
import {
  InvoiceDetail,
  InvoicePatchPayload,
  LineItemPatch,
  approveInvoice,
  patchInvoice,
  rejectInvoice,
} from "../api";
import { Button, Card, ConfirmDialog, StatusBadge, useToastStack } from "./ui";

interface ReviewFormProps {
  invoice: InvoiceDetail;
  onUpdated: (updated: InvoiceDetail) => void;
  onApprovedOrRejected: (approvedId?: number) => void;
}

function toPaise(val: string): number {
  const cleaned = val.trim().replace(/,/g, "");
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isNaN(num) ? 0 : Math.round(num * 100);
}

function fromPaise(paise: number): string {
  return (paise / 100).toFixed(2);
}

function buildInitialForm(inv: InvoiceDetail): InvoicePatchPayload {
  return {
    supplier_name: inv.supplier_name ?? "",
    supplier_gstin: inv.supplier_gstin ?? "",
    buyer_gstin: inv.buyer_gstin ?? "",
    invoice_number: inv.invoice_number ?? "",
    invoice_date: inv.invoice_date ?? "",
    place_of_supply_code: inv.place_of_supply_code ?? "",
    reverse_charge: inv.reverse_charge,
    taxable_total: inv.taxable_total,
    cgst_total: inv.cgst_total,
    sgst_total: inv.sgst_total,
    igst_total: inv.igst_total,
    cess_total: inv.cess_total,
    round_off: inv.round_off,
    grand_total: inv.grand_total,
    line_items: inv.line_items.map((li) => ({
      line_no: li.line_no,
      description: li.description,
      hsn_sac: li.hsn_sac ?? "",
      quantity: li.quantity,
      rate: li.rate,
      taxable_value: li.taxable_value,
      gst_rate: li.gst_rate,
      cgst_amount: li.cgst_amount,
      sgst_amount: li.sgst_amount,
      igst_amount: li.igst_amount,
      line_total: li.line_total,
    })),
  };
}

export function ReviewForm({ invoice, onUpdated, onApprovedOrRejected }: ReviewFormProps) {
  const [form, setForm] = useState<InvoicePatchPayload>(() => buildInitialForm(invoice));
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [highlightedField, setHighlightedField] = useState<string | null>(null);
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const fieldRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const { notify } = useToastStack();

  useEffect(() => {
    setForm(buildInitialForm(invoice));
    setBannerError(null);
    setHighlightedField(null);
    setConfirmApproveOpen(false);
    setRejectModalOpen(false);
  }, [invoice]);

  const errors = invoice.validation_results.filter((v) => v.severity === "ERROR");
  const warnings = invoice.validation_results.filter((v) => v.severity === "WARNING");

  const focusField = (fieldName: string | null) => {
    if (!fieldName) return;
    const direct = fieldRefs.current[fieldName];
    let target = direct;
    if (!target && fieldName.startsWith("line_items[")) {
      const m = fieldName.match(/line_items\[(\d+)\]/);
      if (m) {
        target = fieldRefs.current[`line_${m[1]}_taxable_value`] ?? null;
      }
    }
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.focus();
      target.select();
      setHighlightedField(fieldName);
      window.setTimeout(() => setHighlightedField(null), 1600);
    }
  };

  const handleSave = useCallback(async () => {
    if (saving || acting) return;
    setSaving(true);
    setBannerError(null);
    try {
      const payload: InvoicePatchPayload = {
        ...form,
        supplier_name: form.supplier_name?.trim() || null,
        supplier_gstin: form.supplier_gstin?.trim() || null,
        buyer_gstin: form.buyer_gstin?.trim() || null,
        invoice_number: form.invoice_number?.trim() || null,
        invoice_date: form.invoice_date?.trim() || null,
        place_of_supply_code: form.place_of_supply_code?.trim() || null,
        line_items: form.line_items.map((li, idx) => ({
          ...li,
          line_no: idx + 1,
          hsn_sac: li.hsn_sac?.trim() || null,
        })),
      };
      const updated = await patchInvoice(invoice.client_id, invoice.id, payload);
      onUpdated(updated);
      const errCount = updated.validation_results.filter((v) => v.severity === "ERROR").length;
      notify(
        errCount > 0
          ? `${errCount} GST error(s) remain on ${updated.invoice_number || `#${updated.id}`}.`
          : `${updated.invoice_number || `#${updated.id}`} passed all GST rules!`,
        errCount > 0 ? "warning" : "success",
        { title: "Saved & Re-Validated" }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save invoice.";
      setBannerError(msg);
      notify(msg, "error", { title: "Save Failed" });
    } finally {
      setSaving(false);
    }
  }, [form, invoice.client_id, invoice.id, onUpdated, saving, acting, notify]);

  const executeApprove = useCallback(async () => {
    setActing(true);
    setBannerError(null);
    try {
      await approveInvoice(invoice.client_id, invoice.id, true);
      notify(
        `${invoice.invoice_number || `#${invoice.id}`} approved — new card added in Exports.`,
        "success",
        { title: "Invoice Approved" }
      );
      onApprovedOrRejected(invoice.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Approve failed.";
      setBannerError(msg);
      notify(msg, "error", { title: "Approval Blocked" });
    } finally {
      setActing(false);
    }
  }, [invoice.client_id, invoice.id, invoice.invoice_number, onApprovedOrRejected, notify]);

  const handleApproveClick = useCallback(() => {
    if (errors.length > 0 || saving || acting) return;
    if (warnings.length > 0) {
      setConfirmApproveOpen(true);
      return;
    }
    void executeApprove();
  }, [errors.length, warnings.length, saving, acting, executeApprove]);

  const executeReject = async (reason?: string) => {
    setRejectModalOpen(false);
    setActing(true);
    setBannerError(null);
    try {
      await rejectInvoice(invoice.client_id, invoice.id, reason?.trim() || undefined);
      notify(`${invoice.invoice_number || `#${invoice.id}`} marked as Rejected.`, "warning", {
        title: "Invoice Rejected",
      });
      onApprovedOrRejected();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Reject failed.";
      setBannerError(msg);
      notify(msg, "error", { title: "Reject Failed" });
    } finally {
      setActing(false);
    }
  };

  // Preserve Ctrl+S and Ctrl+Enter while guarding against open dialogs / busy states
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmApproveOpen || rejectModalOpen) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        if (errors.length === 0) handleApproveClick();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, handleApproveClick, errors.length, confirmApproveOpen, rejectModalOpen]);

  const handleAutoSum = () => {
    let tx = 0;
    let cg = 0;
    let sg = 0;
    let ig = 0;
    for (const li of form.line_items) {
      tx += toPaise(li.taxable_value);
      cg += toPaise(li.cgst_amount);
      sg += toPaise(li.sgst_amount);
      ig += toPaise(li.igst_amount);
    }
    const cess = toPaise(form.cess_total);
    const ro = toPaise(form.round_off);
    const grand = tx + cg + sg + ig + cess + ro;
    setForm((prev) => ({
      ...prev,
      taxable_total: fromPaise(tx),
      cgst_total: fromPaise(cg),
      sgst_total: fromPaise(sg),
      igst_total: fromPaise(ig),
      grand_total: fromPaise(grand),
    }));
  };

  const updateLine = (idx: number, key: keyof LineItemPatch, value: string) => {
    setForm((prev) => {
      const next = [...prev.line_items];
      next[idx] = { ...next[idx], [key]: value };
      return { ...prev, line_items: next };
    });
  };

  const addLine = () => {
    setForm((prev) => ({
      ...prev,
      line_items: [
        ...prev.line_items,
        {
          line_no: prev.line_items.length + 1,
          description: "New Item",
          hsn_sac: "",
          quantity: "1.0000",
          rate: "0.00",
          taxable_value: "0.00",
          gst_rate: "18.00",
          cgst_amount: "0.00",
          sgst_amount: "0.00",
          igst_amount: "0.00",
          line_total: "0.00",
        },
      ],
    }));
  };

  const removeLine = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      line_items: prev.line_items.filter((_, i) => i !== idx),
    }));
  };

  const inputClass = (fieldKey: string) =>
    `mt-1 w-full rounded-xl border px-2.5 py-1.5 text-xs text-[#14131A] transition focus:border-[#5F66F2] focus:bg-white focus:outline-none ${
      highlightedField === fieldKey
        ? "field-error-pulse border-[#DC4C4C] bg-[#FEE2E2]"
        : "border-[#DFDFEC] bg-[#F7F7FC]"
    }`;

  return (
    <div className="space-y-4">
      {/* Contained Sticky Header + Action Bar */}
      <Card
        tone="white"
        className="sticky top-[70px] z-20 flex flex-wrap items-center justify-between gap-2.5 bg-white/95 px-4 py-3 backdrop-blur-md"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-xs font-bold text-[#7C7C8A]">#{invoice.id}</span>
          <StatusBadge status={invoice.status} />
          <span className="max-w-44 truncate text-xs text-[#7C7C8A]">
            {invoice.document.original_filename}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={saving || acting}
            onClick={handleSave}
            title="Shortcut: Ctrl+S"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Saving..." : "Save & Re-Validate"}</span>
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={acting || saving}
            onClick={() => setRejectModalOpen(true)}
          >
            <X className="h-3.5 w-3.5" />
            <span>Reject</span>
          </Button>
          <Button
            variant="mint"
            size="sm"
            disabled={errors.length > 0 || acting || saving}
            onClick={handleApproveClick}
            title={
              errors.length > 0
                ? `Resolve ${errors.length} ERROR(s) before approving`
                : "Shortcut: Ctrl+Enter"
            }
          >
            <Check className="h-3.5 w-3.5" />
            <span>{acting ? "Approving..." : "Approve & Next"}</span>
          </Button>
        </div>
      </Card>

      {bannerError && (
        <div
          role="alert"
          className="rounded-xl border border-[#DF5353]/30 bg-[#FDECEC] px-3.5 py-2.5 text-xs font-medium text-[#9E2626]"
        >
          {bannerError}
        </div>
      )}

      {/* Clickable Validation Findings Banner */}
      <Card tone="white" className="p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#7C7C8A]">
            Validation Findings ({invoice.validation_results.length})
          </h3>
          {errors.length === 0 && warnings.length === 0 && (
            <span className="rounded-full bg-[#B5EAC9]/65 px-2.5 py-0.5 text-[11px] font-bold text-[#145834]">
              All checks passed — ready to approve
            </span>
          )}
        </div>
        {invoice.validation_results.length > 0 && (
          <ul className="space-y-1.5">
            {invoice.validation_results.map((issue) => {
              const isErr = issue.severity === "ERROR";
              return (
                <li key={issue.id}>
                  <button
                    type="button"
                    onClick={() => focusField(issue.field_name)}
                    className={`w-full rounded-xl border px-3 py-2 text-left text-xs transition cursor-pointer ${
                      isErr
                        ? "border-[#DF5353]/30 bg-[#FDECEC] text-[#8F1E1E] hover:bg-[#FADADA]"
                        : "border-[#E8AD45]/40 bg-[#FEF6E6] text-[#825506] hover:bg-[#FDECC8]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isErr
                            ? "bg-[#DF5353]/20 text-[#8F1E1E]"
                            : "bg-[#E8AD45]/25 text-[#825506]"
                        }`}
                      >
                        {issue.severity}
                      </span>
                      <span className="font-mono font-bold">{issue.rule_code}</span>
                      {issue.field_name && (
                        <span className="font-mono text-[11px] opacity-75">
                          → {issue.field_name}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 leading-snug">{issue.message}</p>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Editable Header Fields */}
      <Card tone="white" className="p-4">
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block text-[11px] font-semibold text-[#7C7C8A]">
            Supplier Name
            <input
              ref={(el) => {
                fieldRefs.current["supplier_name"] = el;
              }}
              value={form.supplier_name ?? ""}
              onChange={(e) => setForm({ ...form, supplier_name: e.target.value })}
              className={inputClass("supplier_name")}
            />
          </label>
          <label className="block text-[11px] font-semibold text-[#7C7C8A]">
            Supplier GSTIN
            <input
              ref={(el) => {
                fieldRefs.current["supplier_gstin"] = el;
              }}
              value={form.supplier_gstin ?? ""}
              onChange={(e) => setForm({ ...form, supplier_gstin: e.target.value.toUpperCase() })}
              className={`${inputClass("supplier_gstin")} font-mono`}
            />
          </label>
          <label className="block text-[11px] font-semibold text-[#7C7C8A]">
            Buyer GSTIN
            <input
              ref={(el) => {
                fieldRefs.current["buyer_gstin"] = el;
              }}
              value={form.buyer_gstin ?? ""}
              onChange={(e) => setForm({ ...form, buyer_gstin: e.target.value.toUpperCase() })}
              className={`${inputClass("buyer_gstin")} font-mono`}
            />
          </label>
          <label className="block text-[11px] font-semibold text-[#7C7C8A]">
            Invoice Number
            <input
              ref={(el) => {
                fieldRefs.current["invoice_number"] = el;
              }}
              value={form.invoice_number ?? ""}
              onChange={(e) => setForm({ ...form, invoice_number: e.target.value })}
              className={`${inputClass("invoice_number")} font-mono`}
            />
          </label>
          <label className="block text-[11px] font-semibold text-[#7C7C8A]">
            Invoice Date (YYYY-MM-DD)
            <input
              ref={(el) => {
                fieldRefs.current["invoice_date"] = el;
              }}
              type="date"
              value={form.invoice_date ?? ""}
              onChange={(e) => setForm({ ...form, invoice_date: e.target.value })}
              className={inputClass("invoice_date")}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[11px] font-semibold text-[#7C7C8A]">
              POS Code
              <input
                ref={(el) => {
                  fieldRefs.current["place_of_supply_code"] = el;
                }}
                value={form.place_of_supply_code ?? ""}
                onChange={(e) => setForm({ ...form, place_of_supply_code: e.target.value })}
                className={`${inputClass("place_of_supply_code")} font-mono`}
              />
            </label>
            <label className="flex items-end gap-2 pb-2 text-xs font-semibold text-[#14131A]">
              <input
                type="checkbox"
                checked={form.reverse_charge}
                onChange={(e) => setForm({ ...form, reverse_charge: e.target.checked })}
                className="h-4 w-4 rounded border-[#EBEBF2] accent-[#14131A]"
              />
              RCM
            </label>
          </div>
        </div>

        {/* Money Totals */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-[#EBEBF2] pt-3.5 sm:grid-cols-4 lg:grid-cols-7">
          {(
            [
              ["taxable_total", "Taxable"],
              ["cgst_total", "CGST"],
              ["sgst_total", "SGST"],
              ["igst_total", "IGST"],
              ["cess_total", "Cess"],
              ["round_off", "Round Off"],
              ["grand_total", "Grand Total"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="block text-[11px] font-semibold text-[#7C7C8A]">
              {label}
              <input
                ref={(el) => {
                  fieldRefs.current[key] = el;
                }}
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                className={`${inputClass(key)} text-right font-mono font-semibold tabular-nums`}
              />
            </label>
          ))}
        </div>
      </Card>

      {/* Editable Line Items Grid */}
      <Card tone="white" className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EBEBF2] bg-[#F7F7FB] px-4 py-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#14131A]">
            Line Items ({form.line_items.length})
          </h3>
          <div className="flex items-center gap-2">
            <Button variant="lavender" size="sm" onClick={handleAutoSum}>
              <Calculator className="h-3.5 w-3.5" />
              <span>Auto-Sum Lines → Header</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={addLine}>
              <Plus className="h-3.5 w-3.5" />
              <span>Row</span>
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#EBEBF2] text-xs">
            <thead className="bg-[#F7F7FB] text-left font-semibold text-[#7C7C8A]">
              <tr>
                <th className="px-2 py-2.5">Description</th>
                <th className="px-2 py-2.5">HSN</th>
                <th className="px-2 py-2.5 text-right">Qty</th>
                <th className="px-2 py-2.5 text-right">Rate</th>
                <th className="px-2 py-2.5 text-right">Taxable</th>
                <th className="px-2 py-2.5 text-right">GST%</th>
                <th className="px-2 py-2.5 text-right">CGST</th>
                <th className="px-2 py-2.5 text-right">SGST</th>
                <th className="px-2 py-2.5 text-right">IGST</th>
                <th className="px-2 py-2.5 text-right">Total</th>
                <th className="px-2 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EBEBF2]/80">
              {form.line_items.map((li, idx) => (
                <tr key={idx}>
                  <td className="px-1.5 py-1.5">
                    <input
                      value={li.description}
                      onChange={(e) => updateLine(idx, "description", e.target.value)}
                      className="w-40 rounded-lg border border-[#EBEBF2] bg-[#F7F7FB] px-2 py-1 text-xs text-[#14131A] focus:border-[#14131A] focus:bg-white focus:outline-none"
                    />
                  </td>
                  <td className="px-1.5 py-1.5">
                    <input
                      value={li.hsn_sac ?? ""}
                      onChange={(e) => updateLine(idx, "hsn_sac", e.target.value)}
                      className="w-16 rounded-lg border border-[#EBEBF2] bg-[#F7F7FB] px-1.5 py-1 font-mono text-xs text-[#14131A] focus:border-[#14131A] focus:bg-white focus:outline-none"
                    />
                  </td>
                  {(
                    [
                      ["quantity", "w-16"],
                      ["rate", "w-20"],
                      ["taxable_value", "w-20"],
                      ["gst_rate", "w-14"],
                      ["cgst_amount", "w-18"],
                      ["sgst_amount", "w-18"],
                      ["igst_amount", "w-18"],
                      ["line_total", "w-20"],
                    ] as const
                  ).map(([field, widthCls]) => (
                    <td key={field} className="px-1 py-1.5">
                      <input
                        ref={(el) => {
                          fieldRefs.current[`line_${idx + 1}_${field}`] = el;
                        }}
                        value={li[field]}
                        onChange={(e) => updateLine(idx, field, e.target.value)}
                        className={`${widthCls} rounded-lg border border-[#EBEBF2] bg-[#F7F7FB] px-1.5 py-1 text-right font-mono text-xs text-[#14131A] tabular-nums focus:border-[#14131A] focus:bg-white focus:outline-none`}
                      />
                    </td>
                  ))}
                  <td className="px-1.5 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => removeLine(idx)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#DF5353] hover:bg-[#FDECEC] cursor-pointer"
                      title="Delete line"
                      aria-label={`Delete line ${idx + 1}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <ConfirmDialog
        open={confirmApproveOpen}
        title="Approve with Warnings?"
        description={`This invoice has ${warnings.length} warning(s) and 0 blocking errors. Approve anyway?`}
        confirmLabel="Approve Anyway"
        tone="mint"
        onConfirm={() => {
          setConfirmApproveOpen(false);
          void executeApprove();
        }}
        onCancel={() => setConfirmApproveOpen(false)}
      />

      <ConfirmDialog
        open={rejectModalOpen}
        title="Reject Invoice"
        description="Rejecting moves this invoice out of the active review queue and logs the action in the audit trail."
        confirmLabel="Reject Invoice"
        tone="danger"
        inputLabel="Optional rejection reason"
        inputPlaceholder="e.g., duplicate bill or invalid vendor invoice"
        onConfirm={(val) => void executeReject(val)}
        onCancel={() => setRejectModalOpen(false)}
      />
    </div>
  );
}
