import { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Sparkles,
  X,
} from "lucide-react";
import {
  Client,
  ExportPreview,
  FinancialYear,
  InvoiceDetail,
  exportDownloadUrl,
  fetchExportPreview,
  fetchInvoiceDetail,
  formatInr,
  invoiceFileUrl,
} from "../api";
import { ErrorState, useToastStack } from "../components/ui";

interface ExportsProps {
  clientId: number | null;
  client?: Client | null;
  clientName?: string;
  fy: FinancialYear | null;
  recentlyApprovedIds?: number[];
  onDismissNewBadges?: () => void;
}

const GST_STATES: Record<string, string> = {
  "01": "Jammu & Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman & Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
};

function buildFyMonths(fy: FinancialYear | null): string[] {
  if (!fy) return [];
  const startYear = Number(fy.start_date.slice(0, 4));
  if (Number.isNaN(startYear)) return [];
  const months: string[] = [];
  for (let m = 4; m <= 12; m += 1) {
    months.push(`${startYear}-${String(m).padStart(2, "0")}`);
  }
  for (let m = 1; m <= 3; m += 1) {
    months.push(`${startYear + 1}-${String(m).padStart(2, "0")}`);
  }
  return months;
}

function formatInrCompact(val: string | number): string {
  const n = Number(val) || 0;
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)}Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(2)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(1)}K`;
  return `₹${n.toFixed(0)}`;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function escapeXml(val: string | null | undefined): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildSingleInvoiceCsv(detail: InvoiceDetail, buyerName?: string): string {
  const rows: string[] = [];
  rows.push(
    [
      "Date",
      "InvoiceNo",
      "Supplier",
      "SupplierGSTIN",
      "BuyerName",
      "BuyerGSTIN",
      "POS",
      "Taxable",
      "CGST",
      "SGST",
      "IGST",
      "Cess",
      "GrandTotal",
    ].join(",")
  );
  rows.push(
    [
      detail.invoice_date || "",
      detail.invoice_number || `#${detail.id}`,
      detail.supplier_name || "",
      detail.supplier_gstin || "",
      buyerName || "",
      detail.buyer_gstin || "",
      detail.place_of_supply_code || "",
      detail.taxable_total,
      detail.cgst_total,
      detail.sgst_total,
      detail.igst_total,
      detail.cess_total,
      detail.grand_total,
    ]
      .map(escapeCsvCell)
      .join(",")
  );
  if (detail.line_items.length > 0) {
    rows.push("");
    rows.push("Line#,Description,HSN_SAC,Qty,Rate,Taxable,GST%,CGST,SGST,IGST,LineTotal");
    for (const li of detail.line_items) {
      rows.push(
        [
          li.line_no,
          li.description,
          li.hsn_sac || "",
          li.quantity,
          li.rate,
          li.taxable_value,
          li.gst_rate,
          li.cgst_amount,
          li.sgst_amount,
          li.igst_amount,
          li.line_total,
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
  }
  return rows.join("\n");
}

function buildSingleInvoiceTallyXml(detail: InvoiceDetail, clientName?: string): string {
  const dateCompact = (detail.invoice_date || "").replace(/-/g, "");
  const posCode = detail.place_of_supply_code || "";
  const posName = GST_STATES[posCode] || posCode;
  return `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Purchase Vouchers</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(clientName || "")}</SVCURRENTCOMPANY></STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Purchase" ACTION="Create">
            <DATE>${escapeXml(dateCompact)}</DATE>
            <REFERENCE>${escapeXml(detail.invoice_number || `#${detail.id}`)}</REFERENCE>
            <PARTYLEDGERNAME>${escapeXml(detail.supplier_name)}</PARTYLEDGERNAME>
            <PARTYGSTIN>${escapeXml(detail.supplier_gstin)}</PARTYGSTIN>
            <PLACEOFSUPPLY>${escapeXml(posName)}</PLACEOFSUPPLY>
            <TAXABLE>${escapeXml(detail.taxable_total)}</TAXABLE>
            <CGST>${escapeXml(detail.cgst_total)}</CGST>
            <SGST>${escapeXml(detail.sgst_total)}</SGST>
            <IGST>${escapeXml(detail.igst_total)}</IGST>
            <TOTAL>${escapeXml(detail.grand_total)}</TOTAL>
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

export function Exports({
  clientId,
  client,
  clientName,
  fy,
  recentlyApprovedIds = [],
  onDismissNewBadges,
}: ExportsProps) {
  const [month, setMonth] = useState<string>("");
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [detailsMap, setDetailsMap] = useState<Record<number, InvoiceDetail>>({});
  const [error, setError] = useState<string | null>(null);

  const [previewType, setPreviewType] = useState<
    "tally-xml" | "tally-masters-xml" | "csv" | "monthly-register" | null
  >(null);
  const [previewDoc, setPreviewDoc] = useState<{
    title: string;
    fileName: string;
    content: string;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);
  const [registerPreviewMode, setRegisterPreviewMode] = useState<"table" | "csv">("table");
  const [copied, setCopied] = useState(false);

  const [modalInvoiceId, setModalInvoiceId] = useState<number | null>(null);
  const [modalLoading, setModalLoading] = useState(false);
  const previewPanelRef = useRef<HTMLDivElement | null>(null);
  const { notify } = useToastStack();

  const fyMonths = useMemo(() => buildFyMonths(fy), [fy]);

  useEffect(() => {
    if (clientId === null) return;
    let active = true;
    fetchExportPreview(clientId, fy?.id ?? null, month || undefined)
      .then(async (res) => {
        if (!active) return;
        setPreview(res);
        setError(null);

        if (res.invoices.length > 0) {
          const pairs = await Promise.all(
            res.invoices.map(async (inv) => {
              try {
                const detail = await fetchInvoiceDetail(clientId, inv.id);
                return [inv.id, detail] as const;
              } catch {
                return null;
              }
            })
          );
          if (!active) return;
          const nextMap: Record<number, InvoiceDetail> = {};
          for (const pair of pairs) {
            if (pair) nextMap[pair[0]] = pair[1];
          }
          setDetailsMap(nextMap);
        } else {
          setDetailsMap({});
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load export preview.");
      });
    return () => {
      active = false;
    };
  }, [clientId, fy?.id, month]);

  const approvedInvoices = useMemo(() => {
    const list = preview?.invoices ?? [];
    return [...list].sort((a, b) => {
      const aNew = recentlyApprovedIds.indexOf(a.id);
      const bNew = recentlyApprovedIds.indexOf(b.id);
      if (aNew !== -1 && bNew !== -1) return aNew - bNew;
      if (aNew !== -1) return -1;
      if (bNew !== -1) return 1;
      return String(b.invoice_date || "").localeCompare(String(a.invoice_date || ""));
    });
  }, [preview, recentlyApprovedIds]);

  const newApprovedCount = approvedInvoices.filter((i) =>
    recentlyApprovedIds.includes(i.id)
  ).length;
  const disabled = clientId === null || !preview || preview.approved_count === 0;

  const cgstSgstSum = preview
    ? (Number(preview.cgst_total) || 0) + (Number(preview.sgst_total) || 0)
    : 0;

  const handleOpenBatchPreview = async (
    kind: "tally-xml" | "tally-masters-xml" | "csv" | "monthly-register",
    title: string,
    fileName: string,
    format?: "csv"
  ) => {
    if (clientId === null || disabled) return;
    if (previewType === kind) {
      setPreviewType(null);
      setPreviewDoc(null);
      return;
    }

    setPreviewType(kind);
    if (kind === "monthly-register") setRegisterPreviewMode("table");
    setPreviewLoading(kind);
    try {
      const url = exportDownloadUrl(clientId, kind, fy?.id, month || undefined, format);
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const content = await res.text();
      setPreviewDoc({ title, fileName, content });
      window.setTimeout(() => {
        previewPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview load failed.");
    } finally {
      setPreviewLoading(null);
    }
  };

  const handleOpenInvoicePreview = async (invoiceId: number) => {
    if (clientId === null) return;
    setModalInvoiceId(invoiceId);
    if (detailsMap[invoiceId]) return;
    setModalLoading(true);
    try {
      const detail = await fetchInvoiceDetail(clientId, invoiceId);
      setDetailsMap((prev) => ({ ...prev, [invoiceId]: detail }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoice preview.");
    } finally {
      setModalLoading(false);
    }
  };

  const handleSingleInvoiceDownload = async (invoiceId: number, kind: "xml" | "csv") => {
    if (clientId === null) return;
    try {
      const detail = detailsMap[invoiceId] ?? (await fetchInvoiceDetail(clientId, invoiceId));
      setDetailsMap((prev) => ({ ...prev, [invoiceId]: detail }));

      const content =
        kind === "csv"
          ? buildSingleInvoiceCsv(detail, client?.legal_name ?? clientName)
          : buildSingleInvoiceTallyXml(detail, client?.tally_company_name ?? clientName);
      const mime = kind === "csv" ? "text/csv;charset=utf-8" : "application/xml;charset=utf-8";
      const slug = (detail.invoice_number || `invoice_${detail.id}`)
        .replace(/[^a-zA-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      const fileName = `${client?.code || "client"}_${slug || detail.id}.${kind}`;

      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`${fileName} downloaded.`, "success", { title: "Export Ready" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to export invoice.";
      setError(msg);
      notify(msg, "error", { title: "Export Failed" });
    }
  };

  const modalDetail = modalInvoiceId !== null ? detailsMap[modalInvoiceId] ?? null : null;
  const modalSummary =
    modalInvoiceId !== null
      ? approvedInvoices.find((i) => i.id === modalInvoiceId) ?? null
      : null;

  const formatCards =
    clientId !== null
      ? [
          {
            id: "tally-xml" as const,
            icon: FileText,
            title: "TallyPrime Purchase XML",
            desc: "Voucher import XML with party, GSTIN, POS & tax heads.",
            href: exportDownloadUrl(clientId, "tally-xml", fy?.id, month || undefined),
            previewName: `Tally_Purchase_${fy?.label || "FY"}.xml`,
          },
          {
            id: "tally-masters-xml" as const,
            icon: Building2,
            title: "Tally Masters XML",
            desc: "Unique Sundry Creditor ledgers ready for TallyPrime.",
            href: exportDownloadUrl(clientId, "tally-masters-xml", fy?.id, month || undefined),
            previewName: `Tally_Masters_${fy?.label || "FY"}.xml`,
          },
          {
            id: "csv" as const,
            icon: FileSpreadsheet,
            title: "Ledger-Wise CSV",
            desc: "Flat tabular register for reconciliation & spreadsheets.",
            href: exportDownloadUrl(clientId, "csv", fy?.id, month || undefined),
            previewName: `Ledger_${fy?.label || "FY"}.csv`,
          },
          {
            id: "monthly-register" as const,
            icon: Download,
            title: "Purchase Register (.xlsx / .csv)",
            desc: "Monthly register including HSN/SAC & total ITC summary.",
            href: exportDownloadUrl(
              clientId,
              "monthly-register",
              fy?.id,
              month || undefined,
              "xlsx"
            ),
            csvHref: exportDownloadUrl(
              clientId,
              "monthly-register",
              fy?.id,
              month || undefined,
              "csv"
            ),
            previewName: `Purchase_Register_${month || fy?.label || "FY"}.csv`,
            previewFormat: "csv" as const,
            dualExport: true,
          },
        ]
      : [];

  return (
    <div className="space-y-6 p-5 sm:p-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <h2 className="text-xl font-extrabold tracking-tight text-[#14131A] sm:text-2xl">
            Accounting Exports{clientName ? ` • ${clientName.split(" ")[0]}` : ""}
          </h2>
          <p className="text-xs text-[#6C6C82] sm:text-sm">
            Strictly includes <strong className="text-[#14131A]">APPROVED</strong> invoices for the
            selected client &amp; FY.
          </p>
        </div>

        <select
          aria-label="Filter export month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="self-start rounded-full border border-[#EAEAF4] bg-white px-4 py-2.5 text-xs font-bold text-[#14131A] shadow-sm focus:border-[#5F66F2] focus:outline-none sm:self-auto cursor-pointer"
        >
          <option value="">All Months ({fy?.label ?? "FY"})</option>
          {fyMonths.map((m) => (
            <option key={m} value={m}>
              {m} ({fy?.label ?? "FY"})
            </option>
          ))}
        </select>
      </div>

      {error && <ErrorState message={error} />}

      {/* 4 Summary KPI Cards */}
      {preview && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-2 rounded-[24px] border border-[#169C57]/15 bg-[#E8F8F0] p-5">
            <div className="text-xs font-bold text-[#169C57]">Approved Bills</div>
            <div className="font-mono-num text-3xl font-extrabold text-[#14131A]">
              {preview.approved_count}
            </div>
          </div>
          <div className="space-y-2 rounded-[24px] border border-[#EAEAF4] bg-white p-5">
            <div className="text-xs font-bold text-[#6C6C82]">Taxable Sum</div>
            <div className="font-mono-num text-3xl font-extrabold text-[#14131A]">
              {formatInrCompact(preview.taxable_total)}
            </div>
          </div>
          <div className="space-y-2 rounded-[24px] border border-[#EAEAF4] bg-white p-5">
            <div className="text-xs font-bold text-[#6C6C82]">CGST + SGST</div>
            <div className="font-mono-num text-3xl font-extrabold text-[#14131A]">
              {formatInrCompact(cgstSgstSum)}
            </div>
          </div>
          <div className="keep-card-bottom space-y-2 rounded-[24px] border border-white/10 bg-[#14131A] p-5 text-white">
            <div className="text-xs font-bold text-white/65">
              Grand Total (IGST: {formatInrCompact(preview.igst_total)})
            </div>
            <div className="font-mono-num text-3xl font-extrabold text-[#A8F0BE]">
              {formatInrCompact(preview.grand_total)}
            </div>
          </div>
        </div>
      )}

      {/* 4 Batch Export Format Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {formatCards.map((card) => {
          const Icon = card.icon;
          const isActive = previewType === card.id;
          const isLoading = previewLoading === card.id;
          return (
            <div
              key={card.id}
              className={`flex flex-col justify-between gap-5 rounded-[24px] border bg-white p-5 transition-colors ${
                isActive ? "border-[#5F66F2] bento-shadow" : "border-[#EAEAF4]"
              }`}
            >
              <div className="space-y-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#DCE0FF]/55 text-[#272B7A]">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-sm font-extrabold leading-snug text-[#14131A]">
                    {card.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-[#6C6C82]">{card.desc}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={disabled || isLoading}
                  onClick={() =>
                    void handleOpenBatchPreview(
                      card.id,
                      card.title,
                      card.previewName,
                      card.previewFormat
                    )
                  }
                  className={`inline-flex min-w-[92px] flex-1 items-center justify-center gap-1.5 rounded-full border px-3 py-2.5 text-xs font-bold transition-colors disabled:pointer-events-none disabled:opacity-45 cursor-pointer ${
                    isActive
                      ? "border-[#5F66F2] bg-[#DCE0FF]/55 text-[#272B7A]"
                      : "border-[#EAEAF4] bg-[#F7F7FC] text-[#14131A] hover:border-[#5F66F2]"
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{isLoading ? "..." : "Preview"}</span>
                </button>

                {card.dualExport ? (
                  <>
                    <a
                      href={card.href}
                      onClick={() =>
                        notify(`${card.title} (.xlsx) download started.`, "success", {
                          title: "Export Started",
                        })
                      }
                      className={`inline-flex min-w-[78px] flex-1 items-center justify-center gap-1.5 rounded-full py-2.5 px-3 text-xs font-bold transition ${
                        disabled
                          ? "pointer-events-none bg-[#EBEBF2] text-[#7C7C8A]"
                          : "bg-[#14131A] text-white hover:opacity-90"
                      }`}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>XLSX</span>
                    </a>
                    <a
                      href={card.csvHref}
                      onClick={() =>
                        notify("Purchase Register (.csv) download started.", "success", {
                          title: "Export Started",
                        })
                      }
                      className={`rounded-full border border-[#EAEAF4] px-3.5 py-2.5 text-xs font-bold transition ${
                        disabled
                          ? "pointer-events-none bg-[#EBEBF2] text-[#7C7C8A]"
                          : "bg-white text-[#14131A] hover:border-[#5F66F2]"
                      }`}
                    >
                      CSV
                    </a>
                  </>
                ) : (
                  <a
                    href={card.href}
                    onClick={() =>
                      notify(`${card.title} download started.`, "success", {
                        title: "Export Started",
                      })
                    }
                    className={`inline-flex min-w-[92px] flex-1 items-center justify-center gap-1.5 rounded-full py-2.5 px-3 text-xs font-bold transition ${
                      disabled
                        ? "pointer-events-none bg-[#EBEBF2] text-[#7C7C8A]"
                        : "bg-[#14131A] text-white hover:opacity-90"
                    }`}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export</span>
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Expandable Live Format Preview Panel */}
      {previewType && previewDoc && (
        <div
          ref={previewPanelRef}
          className="export-card-new overflow-hidden rounded-[24px] border border-[#5F66F2]/50 bg-white bento-shadow"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAEAF4] bg-[#F7F7FC] p-4 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="font-mono-num rounded-full bg-[#DCE0FF]/55 px-2.5 py-1 text-[10px] font-extrabold text-[#272B7A]">
                PREVIEW
              </span>
              <span className="truncate text-xs font-extrabold text-[#14131A] sm:text-sm">
                {previewDoc.title}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {previewType === "monthly-register" && (
                <div className="inline-flex rounded-full border border-[#EAEAF4] bg-white p-0.5 text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setRegisterPreviewMode("table")}
                    className={`rounded-full px-2.5 py-1 cursor-pointer ${
                      registerPreviewMode === "table"
                        ? "bg-[#14131A] text-white"
                        : "text-[#6C6C82]"
                    }`}
                  >
                    Table
                  </button>
                  <button
                    type="button"
                    onClick={() => setRegisterPreviewMode("csv")}
                    className={`rounded-full px-2.5 py-1 cursor-pointer ${
                      registerPreviewMode === "csv" ? "bg-[#14131A] text-white" : "text-[#6C6C82]"
                    }`}
                  >
                    Raw CSV
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(previewDoc.content).catch(() => {});
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1800);
                }}
                className="inline-flex items-center gap-1 rounded-full border border-[#EAEAF4] bg-white px-3 py-1.5 text-[11px] font-bold text-[#14131A] hover:border-[#5F66F2] cursor-pointer"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-[#169C57]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copied ? "Copied" : "Copy"}</span>
              </button>

              {clientId !== null && (
                <a
                  href={exportDownloadUrl(
                    clientId,
                    previewType,
                    fy?.id,
                    month || undefined,
                    previewType === "monthly-register" ? "xlsx" : undefined
                  )}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#14131A] px-3.5 py-1.5 text-[11px] font-bold text-white hover:opacity-90"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => {
                  setPreviewType(null);
                  setPreviewDoc(null);
                }}
                aria-label="Close preview"
                className="rounded-full p-1.5 text-[#6C6C82] hover:bg-white hover:text-[#14131A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {previewType === "monthly-register" && registerPreviewMode === "table" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F7F7FC] text-[#6C6C82]">
                  <tr>
                    <th className="p-3 text-left text-[10px] font-bold uppercase tracking-wider">
                      Invoice #
                    </th>
                    <th className="p-3 text-left text-[10px] font-bold uppercase tracking-wider">
                      Supplier
                    </th>
                    <th className="p-3 text-left text-[10px] font-bold uppercase tracking-wider">
                      HSN / SAC
                    </th>
                    <th className="p-3 text-right text-[10px] font-bold uppercase tracking-wider">
                      Taxable
                    </th>
                    <th className="p-3 text-right text-[10px] font-bold uppercase tracking-wider">
                      Total ITC
                    </th>
                    <th className="p-3 text-right text-[10px] font-bold uppercase tracking-wider">
                      Grand Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {approvedInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-[#6C6C82]">
                        No approved invoices in this filter.
                      </td>
                    </tr>
                  ) : (
                    approvedInvoices.map((inv) => {
                      const d = detailsMap[inv.id];
                      const hsns =
                        d?.line_items
                          .map((l) => l.hsn_sac)
                          .filter(Boolean)
                          .join(", ") || "—";
                      const itc = d
                        ? (Number(d.cgst_total) || 0) +
                          (Number(d.sgst_total) || 0) +
                          (Number(d.igst_total) || 0) +
                          (Number(d.cess_total) || 0)
                        : null;
                      return (
                        <tr key={inv.id} className="border-t border-[#EAEAF4]">
                          <td className="font-mono-num p-3 font-bold text-[#14131A]">
                            {inv.invoice_number || `#${inv.id}`}
                          </td>
                          <td className="p-3 font-semibold text-[#14131A]">
                            {inv.supplier_name || "—"}
                          </td>
                          <td className="font-mono-num p-3 text-[#6C6C82]">{hsns}</td>
                          <td className="font-mono-num p-3 text-right">
                            {d ? `₹${formatInr(d.taxable_total)}` : "—"}
                          </td>
                          <td className="font-mono-num p-3 text-right font-bold text-[#169C57]">
                            {itc !== null ? `₹${formatInr(itc)}` : "—"}
                          </td>
                          <td className="font-mono-num p-3 text-right font-extrabold text-[#14131A]">
                            ₹{formatInr(inv.grand_total)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <pre className="dark-scroll keep-code max-h-[300px] overflow-auto bg-[#0D0D14] p-5 font-mono-num text-[11px] leading-relaxed text-[#DCE0FF]">
              {previewDoc.content}
            </pre>
          )}
        </div>
      )}

      {/* 3-Column Approved Tax Invoice Cards Grid */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-extrabold text-[#14131A]">
              Approved Tax Invoice Cards ({approvedInvoices.length})
            </h3>
            {newApprovedCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F8F0] px-2.5 py-0.5 text-[10px] font-extrabold text-[#169C57]">
                <Sparkles className="h-3 w-3" />
                <span>{newApprovedCount} newly added</span>
              </span>
            )}
          </div>
          {newApprovedCount > 0 && onDismissNewBadges && (
            <button
              type="button"
              onClick={onDismissNewBadges}
              className="text-[11px] font-bold text-[#6C6C82] hover:text-[#14131A] cursor-pointer"
            >
              Clear new badges
            </button>
          )}
        </div>

        {approvedInvoices.length === 0 ? (
          <div className="space-y-1.5 rounded-[24px] border border-dashed border-[#EAEAF4] bg-white p-8 text-center">
            <FileCheck2 className="mx-auto h-7 w-7 text-[#6C6C82] opacity-55" />
            <div className="text-xs font-extrabold text-[#14131A]">
              No approved tax invoice cards yet
            </div>
            <p className="text-[11px] text-[#6C6C82]">
              Approve an invoice in the Review Queue to add a new tax invoice card here
              automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {approvedInvoices.map((inv) => {
              const isNew = recentlyApprovedIds.includes(inv.id);
              const detail = detailsMap[inv.id];
              const totalGst = detail
                ? (Number(detail.cgst_total) || 0) +
                  (Number(detail.sgst_total) || 0) +
                  (Number(detail.igst_total) || 0) +
                  (Number(detail.cess_total) || 0)
                : null;
              return (
                <div
                  key={inv.id}
                  className={`flex flex-col justify-between gap-4 rounded-[24px] border bg-white p-5 transition-all ${
                    isNew
                      ? "export-card-new border-[#169C57] bento-shadow"
                      : "border-[#EAEAF4] hover:border-[#5F66F2]"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono-num truncate text-xs font-extrabold text-[#14131A]">
                          {inv.invoice_number || `#${inv.id}`}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[#6C6C82]">
                          {inv.supplier_name || "Supplier"}
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#E8F8F0] px-2.5 py-1 text-[10px] font-extrabold text-[#169C57]">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>{isNew ? "New • Approved" : "Approved"}</span>
                      </span>
                    </div>

                    <div className="space-y-1.5 rounded-2xl border border-[#EAEAF4] bg-[#F7F7FC] p-3 text-[11px]">
                      <div className="flex justify-between gap-2">
                        <span className="text-[#6C6C82]">Date</span>
                        <span className="font-mono-num font-semibold text-[#14131A]">
                          {inv.invoice_date || "—"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#6C6C82]">GSTIN</span>
                        <span className="font-mono-num truncate text-[#6C6C82]">
                          {inv.supplier_gstin || "—"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#6C6C82]">Taxable / GST</span>
                        <span className="font-mono-num font-semibold text-[#14131A]">
                          {detail ? `₹${formatInr(detail.taxable_total)}` : "—"} /{" "}
                          <span className="text-[#169C57]">
                            {totalGst !== null ? `₹${formatInr(totalGst)}` : "—"}
                          </span>
                        </span>
                      </div>
                      <div className="flex justify-between gap-2 border-t border-[#EAEAF4] pt-1">
                        <span className="font-bold text-[#14131A]">Grand Total</span>
                        <span className="font-mono-num font-extrabold text-[#14131A]">
                          ₹{formatInr(inv.grand_total)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpenInvoicePreview(inv.id)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-[#EAEAF4] bg-[#F7F7FC] px-3 py-2 text-xs font-bold text-[#14131A] hover:border-[#5F66F2] cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSingleInvoiceDownload(inv.id, "xml")}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#14131A] px-3 py-2 text-xs font-bold text-white hover:opacity-90 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Export</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Approved Invoices Included in Export Table */}
      <div className="overflow-hidden rounded-[24px] border border-[#EAEAF4] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAF4] px-5 py-4">
          <h3 className="text-sm font-extrabold text-[#14131A]">
            Approved Invoices Included in Export ({approvedInvoices.length})
          </h3>
          {clientId !== null && approvedInvoices.length > 0 && (
            <a
              href={exportDownloadUrl(clientId, "tally-xml", fy?.id, month || undefined)}
              onClick={() =>
                notify("TallyPrime Purchase XML export started.", "success", {
                  title: "Export All XML",
                })
              }
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#5F66F2] hover:underline"
            >
              <Download className="h-3 w-3" />
              <span>Export All XML</span>
            </a>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F7F7FC] text-[#6C6C82]">
              <tr>
                <th className="px-5 py-3 text-left text-[10px] font-bold uppercase tracking-wider">
                  Date
                </th>
                <th className="px-5 py-3 text-left text-[10px] font-bold uppercase tracking-wider">
                  Invoice #
                </th>
                <th className="px-5 py-3 text-left text-[10px] font-bold uppercase tracking-wider">
                  Supplier
                </th>
                <th className="px-5 py-3 text-left text-[10px] font-bold uppercase tracking-wider">
                  Supplier GSTIN
                </th>
                <th className="px-5 py-3 text-right text-[10px] font-bold uppercase tracking-wider">
                  Grand Total
                </th>
                <th className="px-5 py-3 text-right text-[10px] font-bold uppercase tracking-wider">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {approvedInvoices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-[#6C6C82]">
                    No approved invoices for this client, FY, and month filter.
                  </td>
                </tr>
              ) : (
                approvedInvoices.map((inv) => {
                  const isNew = recentlyApprovedIds.includes(inv.id);
                  return (
                    <tr
                      key={inv.id}
                      className="border-t border-[#EAEAF4] transition-colors hover:bg-[#F7F7FC]"
                    >
                      <td className="font-mono-num whitespace-nowrap px-5 py-3.5 text-[#6C6C82]">
                        {inv.invoice_date || "—"}
                      </td>
                      <td className="font-mono-num whitespace-nowrap px-5 py-3.5 font-extrabold text-[#14131A]">
                        <span className="inline-flex items-center gap-2">
                          {inv.invoice_number || `#${inv.id}`}
                          {isNew && (
                            <span className="rounded-full bg-[#E8F8F0] px-1.5 py-0.5 text-[9px] font-bold text-[#169C57]">
                              NEW
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 font-semibold text-[#14131A]">
                        {inv.supplier_name || "—"}
                      </td>
                      <td className="font-mono-num whitespace-nowrap px-5 py-3.5 text-[#6C6C82]">
                        {inv.supplier_gstin || "—"}
                      </td>
                      <td className="font-mono-num whitespace-nowrap px-5 py-3.5 text-right font-extrabold text-[#14131A]">
                        ₹{formatInr(inv.grand_total)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleOpenInvoicePreview(inv.id)}
                            className="inline-flex items-center gap-1 rounded-full border border-[#EAEAF4] bg-[#F7F7FC] px-2.5 py-1 text-[10px] font-bold text-[#14131A] hover:border-[#5F66F2] cursor-pointer"
                          >
                            <Eye className="h-3 w-3" />
                            <span>Preview</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSingleInvoiceDownload(inv.id, "xml")}
                            className="inline-flex items-center gap-1 rounded-full bg-[#14131A] px-2.5 py-1 text-[10px] font-bold text-white hover:opacity-90 cursor-pointer"
                          >
                            <Download className="h-3 w-3" />
                            <span>Export</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Individual Approved Tax Invoice Paper Preview Modal */}
      {modalInvoiceId !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={() => setModalInvoiceId(null)}
        >
          <div
            className="export-card-new w-full max-w-xl overflow-hidden rounded-[28px] border border-[#EAEAF4] bg-[#F7F7FC] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#EAEAF4] px-5 py-4">
              <div className="min-w-0">
                <div className="truncate text-xs font-extrabold text-[#14131A]">
                  Approved Tax Invoice Preview —{" "}
                  {modalDetail?.invoice_number ||
                    modalSummary?.invoice_number ||
                    `#${modalInvoiceId}`}
                </div>
                <div className="text-[10px] text-[#6C6C82]">
                  {modalDetail?.document.original_filename || "Verified GST purchase record"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalInvoiceId(null)}
                aria-label="Close invoice preview"
                className="rounded-full p-1.5 text-[#6C6C82] hover:bg-white hover:text-[#14131A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[70vh] overflow-y-auto p-5">
              {modalLoading || !modalDetail ? (
                <div className="py-10 text-center text-xs text-[#6C6C82]">
                  Loading tax invoice breakdown...
                </div>
              ) : (
                <div className="paper-sheet space-y-4 rounded-2xl border border-[#EAEAF4] bg-white p-5 text-xs shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                    <div>
                      <div className="paper-accent text-[10px] font-extrabold uppercase tracking-wider">
                        Tax Invoice • Approved for Export
                      </div>
                      <h4 className="mt-0.5 text-base font-extrabold">
                        {modalDetail.supplier_name || "Supplier"}
                      </h4>
                      <div className="font-mono-num paper-muted mt-0.5 text-[11px]">
                        GSTIN: {modalDetail.supplier_gstin || "—"}
                      </div>
                    </div>
                    <div className="font-mono-num text-right">
                      <div className="font-extrabold">
                        {modalDetail.invoice_number || `#${modalDetail.id}`}
                      </div>
                      <div className="paper-muted text-[11px]">
                        {modalDetail.invoice_date || "—"}
                      </div>
                      <div className="paper-muted mt-0.5 text-[10px]">
                        POS: {modalDetail.place_of_supply_code || "—"}{" "}
                        {modalDetail.place_of_supply_code
                          ? `(${
                              GST_STATES[modalDetail.place_of_supply_code] ||
                              modalDetail.place_of_supply_code
                            })`
                          : ""}
                      </div>
                    </div>
                  </div>

                  <div className="paper-bg-tint flex flex-wrap justify-between gap-2 rounded-xl p-3 text-[11px]">
                    <div>
                      <span className="paper-muted font-bold">Buyer: </span>
                      <strong>{client?.legal_name || clientName || "Selected Client"}</strong>
                    </div>
                    <div className="font-mono-num">
                      <span className="paper-muted font-bold">GSTIN: </span>
                      {modalDetail.buyer_gstin || client?.gstin || "—"}
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-[11px]">
                      <thead className="paper-bg-tint">
                        <tr>
                          <th className="p-2.5 text-left font-bold">Item</th>
                          <th className="p-2.5 text-left font-bold">HSN/SAC</th>
                          <th className="p-2.5 text-right font-bold">Qty</th>
                          <th className="p-2.5 text-right font-bold">Taxable (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {modalDetail.line_items.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="paper-muted p-4 text-center">
                              No line items extracted.
                            </td>
                          </tr>
                        ) : (
                          modalDetail.line_items.map((ln) => (
                            <tr key={ln.id} className="border-t border-slate-200">
                              <td className="p-2.5">{ln.description}</td>
                              <td className="font-mono-num p-2.5">{ln.hsn_sac || "—"}</td>
                              <td className="font-mono-num p-2.5 text-right">
                                {Number(ln.quantity).toString()}
                              </td>
                              <td className="font-mono-num p-2.5 text-right font-bold">
                                {formatInr(ln.taxable_value)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="font-mono-num ml-auto max-w-xs space-y-1 pt-1 text-[11px]">
                    <div className="flex justify-between">
                      <span className="paper-muted">Taxable Value</span>
                      <span>₹{formatInr(modalDetail.taxable_total)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="paper-muted">CGST / SGST</span>
                      <span>
                        ₹{formatInr(modalDetail.cgst_total)} / ₹
                        {formatInr(modalDetail.sgst_total)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="paper-muted">IGST</span>
                      <span>₹{formatInr(modalDetail.igst_total)}</span>
                    </div>
                    <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-extrabold">
                      <span>Grand Total</span>
                      <span>₹{formatInr(modalDetail.grand_total)}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EAEAF4] px-5 py-4">
              {clientId !== null && (
                <a
                  href={invoiceFileUrl(clientId, modalInvoiceId)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAF4] bg-white px-3.5 py-2 text-xs font-bold text-[#6C6C82] hover:border-[#5F66F2] hover:text-[#14131A]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Source File</span>
                </a>
              )}
              <div className="flex flex-wrap items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => void handleSingleInvoiceDownload(modalInvoiceId, "csv")}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAF4] bg-white px-4 py-2 text-xs font-bold text-[#14131A] hover:border-[#5F66F2] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSingleInvoiceDownload(modalInvoiceId, "xml")}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#14131A] px-4 py-2 text-xs font-bold text-white hover:opacity-90 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export Tally XML</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
