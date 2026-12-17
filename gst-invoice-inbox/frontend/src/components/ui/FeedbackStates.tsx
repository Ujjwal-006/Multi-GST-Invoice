import type { ReactNode } from "react";
import { AlertCircle, Inbox, Loader2 } from "lucide-react";

export function EmptyState({
  title,
  description,
  icon,
  action,
  className = "",
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#D8D8E6] bg-[#F7F7FB] px-6 py-10 text-center ${className}`}
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#14131A] shadow-2xs">
        {icon ?? <Inbox className="h-5 w-5 text-[#7C7C8A]" />}
      </div>
      <p className="text-sm font-semibold text-[#14131A]">{title}</p>
      {description && <p className="mt-1 max-w-sm text-xs text-[#7C7C8A]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingState({ message = "Loading..." }: { message?: string }) {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center rounded-2xl border border-[#EBEBF2] bg-white p-8 text-center obisoft-card-shadow">
      <Loader2 className="h-6 w-6 animate-spin text-[#14131A]" aria-hidden="true" />
      <p className="mt-3 text-xs font-medium text-[#7C7C8A]">{message}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DF5353]/30 bg-[#FDECEC] px-4 py-3 text-xs text-[#9E2626]"
    >
      <div className="flex items-center gap-2.5">
        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-[#9E2626] hover:bg-white/80"
        >
          Retry
        </button>
      )}
    </div>
  );
}
