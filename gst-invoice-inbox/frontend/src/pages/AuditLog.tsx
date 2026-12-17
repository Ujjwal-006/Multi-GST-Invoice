import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Calendar, Search } from "lucide-react";
import { AuditLogEntry, User, fetchAuditLogs } from "../api";
import { ErrorState } from "../components/ui";

interface AuditLogProps {
  clientId: number | null;
  staffUsers?: User[];
  selectedStaffId?: number | null;
}

function formatDateBucket(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown Date";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

const ACTION_FILTERS = ["", "UPLOAD", "VALIDATE", "FIELD_EDIT", "STATUS_CHANGE", "EXPORT"];

export function AuditLog({ clientId, staffUsers = [], selectedStaffId }: AuditLogProps) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [actionFilter, setActionFilter] = useState<string>("");
  const [userFilter, setUserFilter] = useState<string>(
    selectedStaffId ? String(selectedStaffId) : ""
  );
  const [invoiceSearch, setInvoiceSearch] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedStaffId !== undefined && selectedStaffId !== null) {
      setUserFilter(String(selectedStaffId));
    }
  }, [selectedStaffId]);

  useEffect(() => {
    if (clientId === null) return;
    let active = true;
    fetchAuditLogs(clientId, {
      userId: userFilter ? Number(userFilter) : undefined,
      action: actionFilter || undefined,
      invoiceNumber: invoiceSearch.trim() || undefined,
    })
      .then((res) => {
        if (active) {
          setLogs(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load audit logs.");
      });
    return () => {
      active = false;
    };
  }, [clientId, actionFilter, userFilter, invoiceSearch]);

  const userOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const staff of staffUsers) {
      map.set(staff.id, `${staff.full_name} (${staff.role})`);
    }
    for (const row of logs) {
      if (row.user_id !== null && !map.has(row.user_id)) {
        map.set(row.user_id, row.user_full_name || row.user_email || `User #${row.user_id}`);
      }
    }
    return Array.from(map.entries());
  }, [logs, staffUsers]);

  const groups = useMemo(() => {
    const map = new Map<string, AuditLogEntry[]>();
    for (const entry of logs) {
      const label = formatDateBucket(entry.created_at);
      const list = map.get(label) ?? [];
      list.push(entry);
      map.set(label, list);
    }
    return Array.from(map.entries());
  }, [logs]);

  return (
    <div className="space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold tracking-tight text-[#14131A]">
            Client Audit Trail
          </h2>
          <p className="text-xs text-[#6C6C82]">
            Immutable record of every upload, field-level edit diff, approval/rejection, and export.
          </p>
        </div>
        <span className="rounded-full border border-[#EAEAF4] bg-[#F7F7FC] px-3 py-1 text-xs font-semibold text-[#6C6C82]">
          Showing <strong className="font-mono-num text-[#14131A]">{logs.length}</strong> entry(s)
        </span>
      </div>

      {/* Sticky Filter Toolbar */}
      <div className="sticky top-[70px] z-20 flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-[#EAEAF4] bg-white/95 p-4 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-1.5">
          {ACTION_FILTERS.map((act) => (
            <button
              key={act || "ALL"}
              type="button"
              onClick={() => setActionFilter(act)}
              className={`rounded-full border px-3 py-1 text-[11px] font-bold transition cursor-pointer ${
                actionFilter === act
                  ? "border-[#14131A] bg-[#14131A] text-white"
                  : "border-[#EAEAF4] bg-[#F7F7FC] text-[#6C6C82] hover:text-[#14131A]"
              }`}
            >
              {act || "ALL"}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by staff member"
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="rounded-full border border-[#EAEAF4] bg-[#F7F7FC] px-3 py-1.5 text-xs font-semibold text-[#14131A] focus:border-[#5F66F2] focus:outline-none cursor-pointer"
          >
            <option value="">All Staff</option>
            {userOptions.map(([uid, label]) => (
              <option key={uid} value={uid}>
                {label}
              </option>
            ))}
          </select>

          <div className="relative w-52">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6C6C82]" />
            <input
              type="text"
              value={invoiceSearch}
              onChange={(e) => setInvoiceSearch(e.target.value)}
              placeholder="Filter invoice #..."
              className="w-full rounded-full border border-[#EAEAF4] bg-[#F7F7FC] py-1.5 pr-3 pl-9 text-xs text-[#14131A] focus:border-[#5F66F2] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {error && <ErrorState message={error} />}

      {/* Sticky Date-Grouped Feed */}
      <div className="space-y-6">
        {groups.length === 0 ? (
          <div className="rounded-[24px] border border-[#EAEAF4] bg-white p-10 text-center text-xs text-[#6C6C82]">
            No immutable audit log entries match these filters.
          </div>
        ) : (
          groups.map(([dateLabel, items]) => (
            <div key={dateLabel} className="space-y-2.5">
              <div className="sticky top-[148px] z-10 inline-flex items-center gap-2 rounded-full border border-[#EAEAF4] bg-[#ECECF3] px-3.5 py-1 text-[11px] font-bold text-[#14131A]">
                <Calendar className="h-3 w-3" />
                <span>{dateLabel}</span>
              </div>

              <div className="divide-y divide-[#EAEAF4] rounded-[24px] border border-[#EAEAF4] bg-white">
                {items.map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-col justify-between gap-3 p-4 transition-colors hover:bg-[#F7F7FC] sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num rounded-full bg-[#DCE0FF]/45 px-2.5 py-0.5 text-[10px] font-bold text-[#272B7A]">
                          {log.action}
                        </span>
                        <span className="font-mono-num text-xs font-bold text-[#14131A]">
                          {log.invoice_number || (log.invoice_id ? `#${log.invoice_id}` : "—")}
                        </span>
                        <span className="text-[11px] text-[#6C6C82]">
                          by {log.user_full_name || log.user_email || "System / Watcher"}
                        </span>
                      </div>

                      <div className="font-mono-num flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="text-[#6C6C82]">{log.field_name || "event"}:</span>
                        {log.old_value !== null && (
                          <>
                            <span className="rounded bg-[#FEE2E2] px-2 py-0.5 text-[#C93737] line-through">
                              {log.old_value}
                            </span>
                            <ArrowRight className="h-3 w-3 text-[#6C6C82]" />
                          </>
                        )}
                        <span className="rounded bg-[#E8F8F0] px-2 py-0.5 font-semibold text-[#1D9A5A]">
                          {log.new_value ?? "—"}
                        </span>
                      </div>
                    </div>

                    <span className="font-mono-num shrink-0 text-[10px] text-[#6C6C82]">
                      {new Date(log.created_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
