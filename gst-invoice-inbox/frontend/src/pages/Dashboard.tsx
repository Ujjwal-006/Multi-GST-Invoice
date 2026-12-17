import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Clock,
  FileText,
  History,
  Loader2,
  XCircle,
} from "lucide-react";
import {
  Client,
  DashboardSummary,
  FinancialYear,
  InvoiceSummary,
  User,
  fetchDashboardSummary,
  fetchInvoices,
  formatInr,
} from "../api";
import {
  AvatarFanOut,
  ErrorState,
  LoadingState,
  type FanOutAvatarItem,
} from "../components/ui";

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

interface DashboardProps {
  client?: Client | null;
  fy?: FinancialYear | null;
  clientId: number | null;
  fyId: number | null;
  clients?: Client[];
  onSelectClient?: (clientId: number) => void;
  userRole?: User["role"];
  onNavigateStatus: (status: string) => void;
}

const AVATAR_TONES = ["#B8F2C2", "#C6CBF9", "#FEF3C7", "#D6E4FF", "#FDE4EC"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function initialsFromLabel(text: string): string {
  const parts = text.trim().split(/\s+/);
  if (parts.length === 0) return "C";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatInrCompact(val: string | number): string {
  const n = Number(val) || 0;
  if (n >= 100000) return `₹${(n / 100000).toFixed(2)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(1)}K`;
  return `₹${n.toFixed(0)}`;
}

function formatDateBucket(iso: string): "Today" | "Yesterday" | string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Earlier";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function Dashboard({
  client,
  fy,
  clientId,
  fyId,
  clients = [],
  onSelectClient,
  userRole = "uploader",
  onNavigateStatus,
}: DashboardProps) {
  const [scope, setScope] = useState<"client" | "all">("client");
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [invoices, setInvoices] = useState<InvoiceSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [hoverSeg, setHoverSeg] = useState<"done" | "prog" | "left" | null>(null);
  const [activeMonth, setActiveMonth] = useState<string>("");
  const [activityFilter, setActivityFilter] = useState<"All" | "Today" | "Yesterday">("All");

  useEffect(() => {
    let active = true;
    const targetClient = scope === "client" ? clientId : null;
    const targetFy = scope === "client" ? fyId : null;

    fetchDashboardSummary(targetClient, targetFy)
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load dashboard.");
      });

    if (scope === "client" && clientId !== null) {
      fetchInvoices(clientId, fyId ?? undefined)
        .then((list) => {
          if (active) setInvoices(list);
        })
        .catch(() => {
          if (active) setInvoices([]);
        });
    } else if (scope === "all" && clients.length > 0) {
      Promise.all(clients.map((c) => fetchInvoices(c.id).catch(() => [] as InvoiceSummary[])))
        .then((groups) => {
          if (active) setInvoices(groups.flat());
        })
        .catch(() => {
          if (active) setInvoices([]);
        });
    } else {
      setInvoices([]);
    }

    return () => {
      active = false;
    };
  }, [clientId, fyId, scope, clients]);

  const monthlyData = useMemo(() => {
    const bucket = new Map<string, { sortKey: number; month: string; billed: number; approved: number }>();
    for (const inv of invoices) {
      const rawDate = inv.invoice_date || inv.created_at;
      const d = new Date(rawDate);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const label = MONTH_NAMES[d.getMonth()] || key;
      const entry = bucket.get(key) ?? {
        sortKey: d.getFullYear() * 100 + d.getMonth(),
        month: label,
        billed: 0,
        approved: 0,
      };
      const val = Number(inv.grand_total) || 0;
      entry.billed += val;
      if (inv.status === "APPROVED") {
        entry.approved += val;
      }
      bucket.set(key, entry);
    }

    const sorted = Array.from(bucket.values())
      .sort((a, b) => a.sortKey - b.sortKey)
      .slice(-5);

    if (sorted.length > 0) return sorted;

    return ["Aug", "Sep", "Oct", "Nov", "Dec"].map((m, idx) => ({
      sortKey: idx,
      month: m,
      billed: 0,
      approved: 0,
    }));
  }, [invoices]);

  useEffect(() => {
    if (monthlyData.length > 0 && !monthlyData.some((m) => m.month === activeMonth)) {
      const nonZero = [...monthlyData].reverse().find((m) => m.billed > 0);
      setActiveMonth(nonZero?.month ?? monthlyData[monthlyData.length - 1].month);
    }
  }, [monthlyData, activeMonth]);

  if (error) {
    return (
      <div className="p-6">
        <ErrorState message={error} />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="p-6">
        <LoadingState message="Loading dashboard metrics..." />
      </div>
    );
  }

  const sc = data.status_counts;
  const approvedTaxCredit =
    (Number(data.financial_totals.approved.cgst_total) || 0) +
    (Number(data.financial_totals.approved.sgst_total) || 0) +
    (Number(data.financial_totals.approved.igst_total) || 0);

  const totalNonZero = Math.max(1, sc.total);
  const donePct = sc.total > 0 ? Math.round((sc.APPROVED / totalNonZero) * 100) : 0;
  const inProgressCount = sc.READY_TO_APPROVE + sc.NEEDS_REVIEW;
  const progPct = sc.total > 0 ? Math.round((inProgressCount / totalNonZero) * 100) : 0;
  const leftPct = Math.max(0, 100 - donePct - progPct);

  const radius = 46;
  const circ = 2 * Math.PI * radius;
  const doneLen = (donePct / 100) * circ;
  const progLen = (progPct / 100) * circ;
  const leftLen = (leftPct / 100) * circ;

  const maxMonthlyVal = Math.max(1, ...monthlyData.flatMap((d) => [d.billed, d.approved]));
  const maxErrCount = Math.max(1, ...data.top_validation_errors.map((e) => e.count));

  const filteredActivity = data.recent_activity.filter((act) => {
    if (activityFilter === "All") return true;
    return formatDateBucket(act.created_at) === activityFilter;
  });

  const displayShortName =
    scope === "all"
      ? "All Firm"
      : client?.legal_name.split(" ").slice(0, 2).join(" ") || "Client";

  const clientStateLabel = client
    ? `${client.state_code} — ${GST_STATES[client.state_code] || "India"}`
    : "—";

  return (
    <div className="grid items-start xl:grid-cols-12">
      {/* MIDDLE STICKY COLUMN — STACKED TWO-TONE CLIENT CARD & SWITCHERS */}
      <div className="space-y-5 border-b border-[#EAEAF4] bg-[#F7F7FC] p-5 sm:p-6 xl:sticky xl:top-[66px] xl:col-span-4 xl:border-r xl:border-b-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-extrabold tracking-tight text-[#14131A]">
            My GST Clients
          </h2>
          <div className="inline-flex rounded-full border border-[#EAEAF4] bg-white p-0.5 text-[10px] font-bold">
            <button
              type="button"
              onClick={() => setScope("client")}
              className={`rounded-full px-2.5 py-1 transition cursor-pointer ${
                scope === "client" ? "bg-[#14131A] text-white" : "text-[#6C6C82] hover:text-[#14131A]"
              }`}
            >
              Client
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`rounded-full px-2.5 py-1 transition cursor-pointer ${
                scope === "all" ? "bg-[#14131A] text-white" : "text-[#6C6C82] hover:text-[#14131A]"
              }`}
            >
              All Firm
            </button>
          </div>
        </div>

        {/* Double-Lip Two-Tone Stacked Client GST Card */}
        <div className="relative select-none">
          <div className="mx-3 h-3 rounded-t-[18px] bg-[#E4E7FF] opacity-80" />
          <div className="mx-1.5 -mt-1.5 h-3 rounded-t-[18px] bg-[#DCE0FF]" />
          <div className="-mt-1.5 overflow-hidden rounded-[22px] border border-[#EAEAF4]/60 shadow-[0_18px_38px_-14px_rgba(20,19,26,0.28)]">
            <div className="card-periwinkle-grid flex items-start justify-between p-5">
              <div className="flex items-center gap-2.5">
                <div className="keep-dark-text flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/90 text-xs font-extrabold text-[#14131A]">
                  {scope === "all"
                    ? "AF"
                    : initialsFromLabel(client?.legal_name || "GST")}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-extrabold leading-none tracking-tight">
                    {displayShortName}
                  </div>
                  <div className="mt-1 text-[10px] font-semibold opacity-75">
                    {scope === "all"
                      ? `${clients.length} Clients • All FYs`
                      : `State ${client?.state_code || "—"} • ${fy?.label || "Current FY"}`}
                  </div>
                </div>
              </div>
              <div className="flex h-5 w-7 shrink-0 items-center justify-center rounded-md border border-current/30 opacity-80">
                <div className="h-3 w-4 rounded-[2px] border border-current/50" />
              </div>
            </div>

            <div className="keep-card-bottom rounded-b-[22px] bg-[#14131A] p-4 text-white">
              <div className="text-[10px] font-medium uppercase tracking-wider text-white/50">
                {scope === "all" ? "Firm Scope" : "Registered GSTIN"}
              </div>
              <div className="font-mono-num mt-0.5 text-[13px] font-semibold tracking-wider text-white">
                {scope === "all" ? "FIRM-WIDE AGGREGATION" : client?.gstin || "—"}
              </div>
              <div className="mt-4 flex items-end justify-between border-t border-white/10 pt-3">
                <div>
                  <div className="text-[10px] text-white/50">Verified ITC</div>
                  <div className="font-mono-num text-sm font-bold text-[#B8F2C2]">
                    {formatInrCompact(approvedTaxCredit)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-medium text-white/60">
                    {sc.total} bills
                  </span>
                  <div className="flex -space-x-2">
                    <span className="h-5 w-5 rounded-full border border-white/15 bg-white/25" />
                    <span className="h-5 w-5 rounded-full border border-white/15 bg-[#C6CBF9]/70" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Client Taxable Register Balance Card */}
        <div className="space-y-3 rounded-[22px] border border-[#EAEAF4] bg-white p-4">
          <div className="text-[11px] font-semibold text-[#6C6C82]">
            {scope === "all" ? "Firm-Wide Taxable Register" : "Client Taxable Register"}
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="font-mono-num text-xl font-extrabold text-[#14131A]">
              ₹{formatInr(data.financial_totals.approved.taxable_total)}
            </div>
            <span className="rounded-full bg-[#E8F8F0] px-2 py-0.5 text-[11px] font-bold text-[#1D9A5A]">
              {donePct}% Done
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-[#EAEAF4] pt-2.5 text-xs">
            <div>
              <div className="text-[10px] text-[#6C6C82]">State Code</div>
              <div className="truncate font-bold text-[#14131A]">
                {scope === "all" ? "All States" : clientStateLabel}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6C6C82]">Role Scope</div>
              <div className="font-bold uppercase text-[#14131A]">{userRole}</div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 border-t border-[#EAEAF4] pt-2.5 text-[11px]">
            <div>
              <div className="text-[10px] text-[#6C6C82]">CGST</div>
              <div className="font-mono-num font-bold text-[#14131A]">
                {formatInrCompact(data.financial_totals.approved.cgst_total)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6C6C82]">SGST</div>
              <div className="font-mono-num font-bold text-[#14131A]">
                {formatInrCompact(data.financial_totals.approved.sgst_total)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6C6C82]">IGST</div>
              <div className="font-mono-num font-bold text-[#14131A]">
                {formatInrCompact(data.financial_totals.approved.igst_total)}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-[#F7F7FC] px-3 py-2 text-[11px]">
            <span className="font-medium text-[#6C6C82]">Pending Review Value</span>
            <span className="font-mono-num font-bold text-[#B45309]">
              ₹{formatInr(data.financial_totals.pending.grand_total)}
            </span>
          </div>
        </div>

        {/* Quick Client Switch (Avatar Fan-Out) */}
        {clients.length > 0 && onSelectClient && (
          <div className="space-y-3 rounded-[22px] border border-[#EAEAF4] bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-[#14131A]">Quick Client Switch</span>
              <span className="text-[10px] font-semibold text-[#6C6C82]">
                {clients.length} client{clients.length > 1 ? "s" : ""}
              </span>
            </div>
            <AvatarFanOut
              items={clients.map<FanOutAvatarItem>((c, idx) => ({
                id: String(c.id),
                initials: initialsFromLabel(c.legal_name),
                label: c.legal_name,
                shortLabel: c.legal_name.split(" ")[0],
                sublabel: `State (${c.state_code}) · ${c.gstin}`,
                color: AVATAR_TONES[idx % AVATAR_TONES.length],
              }))}
              activeId={String(clientId ?? clients[0].id)}
              onSelect={(id) => {
                setScope("client");
                onSelectClient(Number(id));
              }}
              size={40}
              hintText="Hover to fan out clients"
            />
          </div>
        )}
      </div>

      {/* RIGHT MAIN ANALYTICS COLUMN */}
      <div className="space-y-5 p-5 sm:p-6 xl:col-span-8">
        <div className="grid gap-5 lg:grid-cols-12">
          {/* 2x2 Bento KPI Cards + Compact Status Pills */}
          <div className="space-y-3 lg:col-span-7">
            <div className="grid grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => onNavigateStatus("")}
                className="group rounded-[22px] border border-[#EAEAF4] bg-[#DCE0FF]/45 p-4 text-left transition-all hover:border-[#5F66F2] sm:p-5 cursor-pointer"
              >
                <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl border border-[#EAEAF4] bg-white transition-transform group-hover:scale-105">
                  <FileText className="h-4 w-4 text-[#14131A]" />
                </div>
                <div className="text-[11px] font-semibold text-[#6C6C82]">Total Bills</div>
                <div className="font-mono-num mt-0.5 text-xl font-extrabold text-[#14131A] sm:text-2xl">
                  {sc.total}
                </div>
                <div className="mt-1 text-[10px] font-semibold text-[#6C6C82]">
                  {formatInrCompact(data.financial_totals.approved.grand_total)} approved
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigateStatus("APPROVED")}
                className="group rounded-[22px] border border-[#EAEAF4] bg-[#F7F7FC] p-4 text-left transition-all hover:border-[#5F66F2] sm:p-5 cursor-pointer"
              >
                <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl border border-[#EAEAF4] bg-white transition-transform group-hover:scale-105">
                  <CheckCircle2 className="h-4 w-4 text-[#14131A]" />
                </div>
                <div className="text-[11px] font-semibold text-[#6C6C82]">Approved ITC</div>
                <div className="font-mono-num mt-0.5 text-xl font-extrabold text-[#14131A] sm:text-2xl">
                  {formatInrCompact(approvedTaxCredit)}
                </div>
                <div className="mt-1 text-[10px] font-semibold text-[#6C6C82]">
                  {sc.APPROVED} approved bills
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigateStatus("NEEDS_REVIEW")}
                className="group rounded-[22px] border border-[#EAEAF4] bg-[#FEE2E2]/80 p-4 text-left transition-all hover:border-[#5F66F2] sm:p-5 cursor-pointer"
              >
                <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl border border-[#EAEAF4] bg-white transition-transform group-hover:scale-105">
                  <AlertCircle className="h-4 w-4 text-[#14131A]" />
                </div>
                <div className="text-[11px] font-semibold text-[#6C6C82]">Needs Review</div>
                <div className="font-mono-num mt-0.5 text-xl font-extrabold text-[#14131A] sm:text-2xl">
                  {sc.NEEDS_REVIEW}
                </div>
                <div className="mt-1 text-[10px] font-semibold text-[#6C6C82]">
                  {userRole === "uploader" ? "Inspect flags in Inbox" : "Click to resolve issues"}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigateStatus("READY_TO_APPROVE")}
                className="group rounded-[22px] border border-[#EAEAF4] bg-[#F7F7FC] p-4 text-left transition-all hover:border-[#5F66F2] sm:p-5 cursor-pointer"
              >
                <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl border border-[#EAEAF4] bg-white transition-transform group-hover:scale-105">
                  <CheckSquare className="h-4 w-4 text-[#14131A]" />
                </div>
                <div className="text-[11px] font-semibold text-[#6C6C82]">Ready Queue</div>
                <div className="font-mono-num mt-0.5 text-xl font-extrabold text-[#14131A] sm:text-2xl">
                  {sc.READY_TO_APPROVE}
                </div>
                <div className="mt-1 text-[10px] font-semibold text-[#6C6C82]">
                  {userRole === "uploader" ? "Filtered in Inbox" : "Jump to Review Queue"}
                </div>
              </button>
            </div>

            {/* Secondary Clickable Queue / Failed / Rejected Status Strip */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { key: "QUEUED", label: "Queued", count: sc.QUEUED, Icon: Clock },
                { key: "EXTRACTING", label: "Extracting", count: sc.EXTRACTING, Icon: Loader2 },
                { key: "FAILED", label: "Failed", count: sc.FAILED, Icon: XCircle },
                { key: "REJECTED", label: "Rejected", count: sc.REJECTED, Icon: AlertTriangle },
              ].map(({ key, label, count, Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onNavigateStatus(key)}
                  className="flex items-center justify-between rounded-xl border border-[#EAEAF4] bg-white px-3 py-2 text-[11px] font-bold text-[#6C6C82] transition hover:border-[#5F66F2] hover:text-[#14131A] cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </span>
                  <span className="font-mono-num text-[#14131A]">{count}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Workflow Status Donut Card */}
          <div className="flex flex-col justify-between rounded-[24px] border border-[#EAEAF4] bg-[#F7F7FC] p-5 lg:col-span-5">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-sm font-extrabold text-[#14131A]">Workflow Status</span>
              <span className="text-[10px] font-bold uppercase text-[#6C6C82]">
                {scope === "all" ? "All FYs" : fy?.label || "FY"}
              </span>
            </div>

            <div className="relative flex flex-col items-center">
              <svg viewBox="0 0 160 156" className="w-full max-w-[180px]">
                <circle
                  cx={80}
                  cy={78}
                  r={radius}
                  fill="none"
                  stroke="var(--chart-grid)"
                  strokeWidth="16"
                />
                {sc.total > 0 && (
                  <>
                    <circle
                      cx={80}
                      cy={78}
                      r={radius}
                      fill="none"
                      stroke="var(--chart-done)"
                      strokeWidth={hoverSeg === "done" ? 20 : 16}
                      strokeDasharray={`${doneLen} ${circ}`}
                      strokeDashoffset={0}
                      transform="rotate(-90 80 78)"
                      className="cursor-pointer transition-all duration-300"
                      onMouseEnter={() => setHoverSeg("done")}
                      onMouseLeave={() => setHoverSeg(null)}
                    />
                    <circle
                      cx={80}
                      cy={78}
                      r={radius}
                      fill="none"
                      stroke="var(--chart-mid)"
                      strokeWidth={hoverSeg === "prog" ? 20 : 16}
                      strokeDasharray={`${progLen} ${circ}`}
                      strokeDashoffset={-doneLen}
                      transform="rotate(-90 80 78)"
                      className="cursor-pointer transition-all duration-300"
                      onMouseEnter={() => setHoverSeg("prog")}
                      onMouseLeave={() => setHoverSeg(null)}
                    />
                    <circle
                      cx={80}
                      cy={78}
                      r={radius}
                      fill="none"
                      stroke="var(--chart-dark)"
                      strokeWidth={hoverSeg === "left" ? 20 : 16}
                      strokeDasharray={`${leftLen} ${circ}`}
                      strokeDashoffset={-(doneLen + progLen)}
                      transform="rotate(-90 80 78)"
                      className="cursor-pointer transition-all duration-300"
                      onMouseEnter={() => setHoverSeg("left")}
                      onMouseLeave={() => setHoverSeg(null)}
                    />
                  </>
                )}
                <text
                  x="80"
                  y="74"
                  textAnchor="middle"
                  fill="var(--text-secondary)"
                  className="text-[9px] font-semibold"
                >
                  {hoverSeg === "done"
                    ? "Approved"
                    : hoverSeg === "prog"
                      ? "In Review"
                      : hoverSeg === "left"
                        ? "Other"
                        : "Approved"}
                </text>
                <text
                  x="80"
                  y="90"
                  textAnchor="middle"
                  fill="var(--text-primary)"
                  className="font-mono-num text-[15px] font-extrabold"
                >
                  {hoverSeg === "done"
                    ? `${donePct}%`
                    : hoverSeg === "prog"
                      ? `${progPct}%`
                      : hoverSeg === "left"
                        ? `${leftPct}%`
                        : `${donePct}%`}
                </text>
              </svg>
            </div>

            <div className="flex items-center justify-center gap-4 pt-1 text-[10px] font-semibold text-[#6C6C82]">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#A9F0B7]" />
                Approved ({donePct}%)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#C6CBF9]" />
                In Review ({progPct}%)
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: "var(--chart-dark)" }}
                />
                Queue/Fail ({leftPct}%)
              </span>
            </div>
          </div>
        </div>

        {/* Monthly Register & Approved Volume Chart */}
        <div className="space-y-2 rounded-[24px] border border-[#EAEAF4] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#14131A]">
                Monthly Invoice Volume & Approved Register
              </h3>
              <p className="text-[11px] text-[#6C6C82]">
                Click any month column to inspect billed vs approved GST invoice totals.
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-semibold text-[#6C6C82]">
              <span className="flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-xs"
                  style={{ backgroundColor: "var(--chart-dark)" }}
                />
                Total Billed
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#A9F0B7]" />
                Approved Total
              </span>
            </div>
          </div>

          <div className="w-full">
            <div className="relative flex h-[180px] items-end justify-between gap-3 px-2 pt-6">
              {monthlyData.map((m) => {
                const isActive = m.month === activeMonth;
                const hBilled = Math.max(8, Math.round((m.billed / maxMonthlyVal) * 124));
                const hApproved = Math.max(6, Math.round((m.approved / maxMonthlyVal) * 124));
                return (
                  <button
                    key={m.month}
                    type="button"
                    onClick={() => setActiveMonth(m.month)}
                    className="group flex flex-1 cursor-pointer flex-col items-center gap-2 focus:outline-none"
                  >
                    <div className="flex h-[142px] w-full items-end justify-center gap-1.5">
                      <div className="flex flex-col items-center gap-1">
                        {isActive && (
                          <span className="font-mono-num rounded-md bg-[#DCE0FF] px-1.5 py-0.5 text-[9px] font-bold text-[#272B7A]">
                            {formatInrCompact(m.billed)}
                          </span>
                        )}
                        <div
                          style={{
                            height: `${hBilled}px`,
                            backgroundColor: isActive ? "var(--chart-mid)" : "var(--chart-dark)",
                          }}
                          className="w-4 rounded-t-[8px] transition-all duration-300 group-hover:opacity-85 sm:w-6"
                        />
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        {isActive && (
                          <span className="font-mono-num rounded-md bg-[#E8F8F0] px-1.5 py-0.5 text-[9px] font-bold text-[#1D9A5A]">
                            {formatInrCompact(m.approved)}
                          </span>
                        )}
                        <div
                          style={{
                            height: `${hApproved}px`,
                            backgroundColor: isActive ? "var(--chart-done)" : "var(--chart-light)",
                          }}
                          className="w-4 rounded-t-[8px] transition-all duration-300 group-hover:opacity-85 sm:w-6"
                        />
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold ${
                        isActive ? "text-[#14131A]" : "text-[#6C6C82]"
                      }`}
                    >
                      {m.month}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Split: Top Unresolved Validation Issues + Recent Practice Activity */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Validation Errors Card */}
          <div className="space-y-3 rounded-[22px] border border-[#EAEAF4] bg-white p-5 lg:col-span-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#14131A]">Validation Issues</h3>
              <span className="text-[11px] font-medium text-[#6C6C82]">
                {data.top_validation_errors.length} rule(s)
              </span>
            </div>
            {data.top_validation_errors.length === 0 ? (
              <div className="rounded-xl bg-[#F7F7FC] py-8 text-center text-xs text-[#6C6C82]">
                No unresolved GST validation errors.
              </div>
            ) : (
              <ul className="space-y-3">
                {data.top_validation_errors.map((err) => {
                  const widthPct = Math.max(8, Math.round((err.count / maxErrCount) * 100));
                  const isErr = err.severity === "ERROR";
                  return (
                    <li key={`${err.rule_code}-${err.severity}`} className="text-xs">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono-num truncate font-semibold text-[#14131A]">
                          {err.rule_code}
                        </span>
                        <span
                          className={`font-mono-num rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            isErr ? "bg-[#FEE2E2] text-[#C93737]" : "bg-[#FEF3C7] text-[#B45309]"
                          }`}
                        >
                          {err.count}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#EAEAF4]">
                        <div
                          className={`h-full rounded-full ${
                            isErr ? "bg-[#DC4C4C]" : "bg-[#E8AD45]"
                          }`}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Recent Practice Activity */}
          <div className="space-y-3 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[#14131A]">Recent Practice Activity</h3>
              <div className="inline-flex rounded-full border border-[#EAEAF4] bg-[#F7F7FC] p-0.5 text-[10px] font-bold">
                {(["All", "Today", "Yesterday"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setActivityFilter(t)}
                    className={`rounded-full px-3 py-1 transition cursor-pointer ${
                      activityFilter === t
                        ? "bg-white text-[#14131A] shadow-2xs"
                        : "text-[#6C6C82] hover:text-[#14131A]"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-[#EAEAF4] rounded-[22px] border border-[#EAEAF4] bg-white">
              {filteredActivity.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#6C6C82]">
                  No activity matching this timeframe.
                </div>
              ) : (
                filteredActivity.slice(0, 6).map((act) => (
                  <div
                    key={act.id}
                    className="flex items-center justify-between gap-4 p-4 transition-colors hover:bg-[#F7F7FC]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#EAEAF4] bg-[#F7F7FC]">
                        <History className="h-4 w-4 text-[#5F66F2]" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-[#14131A]">
                          {act.action} •{" "}
                          <span className="font-mono-num">
                            {act.invoice_number || (act.invoice_id ? `#${act.invoice_id}` : "—")}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-[#6C6C82]">
                          {act.field_name || "record"}:{" "}
                          {act.old_value ? `${act.old_value} → ` : ""}
                          {act.new_value || "—"}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 text-[10px] font-semibold text-[#6C6C82]">
                      {formatDateBucket(act.created_at)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Needs Review Attention Banner */}
        {sc.NEEDS_REVIEW > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-[#DC4C4C]/30 bg-[#FEE2E2]/80 p-4">
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 shrink-0 text-[#C93737]" />
              <div>
                <div className="text-xs font-extrabold text-[#C93737]">
                  {sc.NEEDS_REVIEW} invoice(s) flagged by deterministic GST checks
                </div>
                <div className="text-[11px] text-[#6C6C82]">
                  {userRole === "uploader"
                    ? "Inspect raw OCR text and validation flags inside Inbox & Upload."
                    : "Open directly inside the Triple-Sticky Review Studio to resolve."}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateStatus("NEEDS_REVIEW")}
              className="rounded-full bg-[#14131A] px-4 py-2 text-xs font-bold text-white hover:opacity-90 cursor-pointer"
            >
              Inspect First Issue
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
