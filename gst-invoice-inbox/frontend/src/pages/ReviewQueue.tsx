import { useCallback, useEffect, useState } from "react";
import { CheckCheck, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import {
  Client,
  InvoiceDetail,
  ReviewQueueItem,
  bulkApproveInvoices,
  fetchInvoiceDetail,
  fetchReviewQueue,
  formatInr,
  invoiceFileUrl,
} from "../api";
import { DocumentViewer } from "../components/DocumentViewer";
import { ReviewForm } from "../components/ReviewForm";
import {
  AvatarFanOut,
  Button,
  EmptyState,
  ErrorState,
  useToastStack,
  type FanOutAvatarItem,
} from "../components/ui";

interface ReviewQueueProps {
  clientId: number | null;
  fyId: number | null;
  clients?: Client[];
  onClientChange?: (clientId: number) => void;
  preferredStatus?: string | null;
  onQueueCountChange: () => void;
  onApprovedIds?: (ids: number[]) => void;
}

const CLIENT_TONES = ["#E3E5FC", "#B5EAC9", "#FEE7C2", "#D6E4FF", "#FDE4EC"];

function clientInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0) return "C";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function ReviewQueue({
  clientId,
  fyId,
  clients = [],
  onClientChange,
  preferredStatus,
  onQueueCountChange,
  onApprovedIds,
}: ReviewQueueProps) {
  const [queue, setQueue] = useState<ReviewQueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeInvoice, setActiveInvoice] = useState<InvoiceDetail | null>(null);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { notify } = useToastStack();

  const loadQueue = useCallback(
    async (preferNextAfterId?: number) => {
      if (clientId === null) return;
      try {
        const items = await fetchReviewQueue(clientId, fyId ?? undefined);
        setQueue(items);

        let nextId: number | null = null;
        if (preferNextAfterId !== undefined) {
          const remaining = items.filter((i) => i.id !== preferNextAfterId);
          nextId = remaining[0]?.id ?? null;
        } else if (preferredStatus) {
          nextId = items.find((i) => i.status === preferredStatus)?.id ?? items[0]?.id ?? null;
        } else {
          nextId = items[0]?.id ?? null;
        }

        setSelectedId(nextId);
        if (nextId !== null) {
          const detail = await fetchInvoiceDetail(clientId, nextId);
          setActiveInvoice(detail);
        } else {
          setActiveInvoice(null);
        }
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load review queue.");
      }
    },
    [clientId, fyId, preferredStatus]
  );

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleSelect = async (invoiceId: number) => {
    if (clientId === null) return;
    setSelectedId(invoiceId);
    try {
      const detail = await fetchInvoiceDetail(clientId, invoiceId);
      setActiveInvoice(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch invoice.");
    }
  };

  const readyIds = queue
    .filter((i) => i.status === "READY_TO_APPROVE" && i.error_count === 0)
    .map((i) => i.id);

  const handleBulkApprove = async () => {
    if (clientId === null || readyIds.length === 0) return;
    setBulkBusy(true);
    try {
      const result = await bulkApproveInvoices(clientId, readyIds);
      if (result.approved_ids.length > 0) {
        onApprovedIds?.(result.approved_ids);
      }
      notify(
        `Bulk-approved ${result.approved_ids.length} invoice(s) — new cards added in Exports.`,
        "success",
        { title: "Bulk Approval Done" }
      );
      await loadQueue();
      onQueueCountChange();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bulk approve failed.";
      setError(msg);
      notify(msg, "error", { title: "Bulk Approve Failed" });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleUpdated = async (updated: InvoiceDetail) => {
    setActiveInvoice(updated);
    if (clientId !== null) {
      const items = await fetchReviewQueue(clientId, fyId ?? undefined);
      setQueue(items);
      onQueueCountChange();
    }
  };

  const handleApprovedOrRejected = async (approvedId?: number) => {
    if (approvedId !== undefined) {
      onApprovedIds?.([approvedId]);
    }
    const doneId = activeInvoice?.id;
    await loadQueue(doneId);
    onQueueCountChange();
  };

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setRailCollapsed((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAF4] bg-white px-3.5 py-1.5 text-xs font-bold text-[#14131A] hover:bg-[#F7F7FC] cursor-pointer"
          >
            {railCollapsed ? (
              <>
                <PanelLeftOpen className="h-3.5 w-3.5" />
                <span>Show Queue ({queue.length})</span>
              </>
            ) : (
              <>
                <PanelLeftClose className="h-3.5 w-3.5" />
                <span>Collapse Queue ({queue.length})</span>
              </>
            )}
          </button>
          <span className="hidden text-xs text-[#6C6C82] sm:inline">
            Shortcuts:{" "}
            <kbd className="font-mono-num rounded border border-[#EAEAF4] bg-[#F7F7FC] px-1.5 py-0.5 text-[10px]">
              Ctrl+S
            </kbd>{" "}
            Save •{" "}
            <kbd className="font-mono-num rounded border border-[#EAEAF4] bg-[#F7F7FC] px-1.5 py-0.5 text-[10px]">
              Ctrl+Enter
            </kbd>{" "}
            Approve &amp; Next
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {clients.length > 0 && onClientChange && (
            <div className="rounded-2xl border border-[#EAEAF4] bg-white px-3 py-1.5">
              <AvatarFanOut
                items={clients.map<FanOutAvatarItem>((c, idx) => ({
                  id: String(c.id),
                  initials: clientInitials(c.legal_name),
                  label: c.legal_name,
                  shortLabel: c.legal_name.split(" ")[0],
                  sublabel: c.gstin,
                  color: CLIENT_TONES[idx % CLIENT_TONES.length],
                }))}
                activeId={String(clientId ?? clients[0].id)}
                onSelect={(id) => onClientChange(Number(id))}
                size={34}
                compact
                hintText="Fan out · switch client queue"
              />
            </div>
          )}

          <Button
            variant="mint"
            size="sm"
            className="rounded-full"
            disabled={readyIds.length === 0 || bulkBusy}
            onClick={handleBulkApprove}
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span>{bulkBusy ? "Approving..." : `Bulk Approve Ready (${readyIds.length})`}</span>
          </Button>
        </div>
      </div>

      {error && <ErrorState message={error} />}

      {queue.length === 0 ? (
        <EmptyState
          title="Review queue is empty"
          description="All invoices for this client & FY are either approved, rejected, or still processing."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {!railCollapsed && (
            <aside className="overflow-hidden rounded-[24px] border border-[#EAEAF4] bg-[#F7F7FC] lg:col-span-3 lg:sticky lg:top-[76px] lg:self-start">
              <div className="flex items-center justify-between border-b border-[#EAEAF4] bg-white px-4 py-3 text-xs font-extrabold text-[#14131A]">
                <span>Queue</span>
                <span className="font-mono-num rounded-full bg-[#DCE0FF]/45 px-2 py-0.5 text-[10px] font-bold text-[#272B7A]">
                  {queue.length}
                </span>
              </div>
              <ul className="max-h-[700px] divide-y divide-[#EAEAF4] overflow-y-auto p-2 space-y-1.5">
                {queue.map((item) => {
                  const active = selectedId === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleSelect(item.id)}
                        className={`w-full rounded-2xl border px-3 py-2.5 text-left transition cursor-pointer ${
                          active
                            ? "border-[#5F66F2] bg-[#DCE0FF]/40"
                            : "border-transparent bg-white hover:border-[#EAEAF4]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-xs font-bold text-[#14131A]">
                            {item.supplier_name || item.original_filename}
                          </span>
                          <span className="font-mono-num shrink-0 text-[11px] font-bold text-[#14131A]">
                            ₹{formatInr(item.grand_total)}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px]">
                          <span className="font-mono-num truncate text-[#6C6C82]">
                            {item.invoice_number || `#${item.id}`}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {item.error_count > 0 && (
                              <span className="font-mono-num rounded bg-[#FEE2E2] px-1.5 py-0.5 text-[9px] font-bold text-[#C93737]">
                                {item.error_count}E
                              </span>
                            )}
                            {item.warning_count > 0 && (
                              <span className="font-mono-num rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[9px] font-bold text-[#B45309]">
                                {item.warning_count}W
                              </span>
                            )}
                            {item.error_count === 0 && item.warning_count === 0 && (
                              <span className="rounded bg-[#E8F8F0] px-1.5 py-0.5 text-[9px] font-bold text-[#1D9A5A]">
                                OK
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>
          )}

          {activeInvoice && clientId !== null && (
            <div
              className={`grid grid-cols-1 gap-4 xl:grid-cols-12 ${
                railCollapsed ? "lg:col-span-12" : "lg:col-span-9"
              }`}
            >
              <div className="xl:col-span-5 xl:sticky xl:top-[76px] xl:self-start">
                <DocumentViewer
                  fileUrl={invoiceFileUrl(clientId, activeInvoice.id)}
                  filename={activeInvoice.document.original_filename}
                  mimeType={activeInvoice.document.mime_type}
                />
              </div>
              <div className="xl:col-span-7">
                <ReviewForm
                  invoice={activeInvoice}
                  onUpdated={handleUpdated}
                  onApprovedOrRejected={handleApprovedOrRejected}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
