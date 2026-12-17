import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Info, X, XCircle } from "lucide-react";

export type ToastTone = "success" | "warning" | "error" | "info";

export interface ToastItem {
  id: string;
  title: string;
  msg: string;
  tone: ToastTone;
  duration: number;
  remaining: number;
  timeLabel: string;
  unread: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

export interface NotifyOptions {
  title?: string;
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastContextValue {
  toasts: ToastItem[];
  notifHistory: ToastItem[];
  unreadCount: number;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  notify: (msg: string, tone?: ToastTone, options?: NotifyOptions) => void;
  dismissToast: (id: string) => void;
  clearAllToasts: () => void;
  markAllNotifsRead: () => void;
  removeNotifHistory: (id: string) => void;
  clearNotifHistory: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function getToastToneMeta(tone: ToastTone) {
  switch (tone) {
    case "error":
      return { icon: XCircle, iconBox: "bg-[#FEE2E2] text-[#C93737]", bar: "#C93737" };
    case "warning":
      return { icon: AlertTriangle, iconBox: "bg-[#FEF3C7] text-[#B45309]", bar: "#B45309" };
    case "info":
      return { icon: Info, iconBox: "bg-[#DCE0FF]/55 text-[#272B7A]", bar: "#5F66F2" };
    default:
      return { icon: CheckCircle2, iconBox: "bg-[#E8F8F0] text-[#169C57]", bar: "#169C57" };
  }
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [notifHistory, setNotifHistory] = useState<ToastItem[]>([]);
  const [paused, setPaused] = useState(false);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearAllToasts = useCallback(() => {
    setToasts([]);
  }, []);

  const markAllNotifsRead = useCallback(() => {
    setNotifHistory((prev) => prev.map((n) => ({ ...n, unread: false })));
  }, []);

  const removeNotifHistory = useCallback((id: string) => {
    setNotifHistory((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearNotifHistory = useCallback(() => {
    setNotifHistory([]);
  }, []);

  const notify = useCallback(
    (msg: string, tone: ToastTone = "success", options: NotifyOptions = {}) => {
      const id = `t-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const duration = options.duration ?? 4600;
      const defaultTitle =
        tone === "error"
          ? "Validation Error"
          : tone === "warning"
            ? "Heads Up"
            : tone === "info"
              ? "Workspace Notice"
              : "Action Completed";

      const entry: ToastItem = {
        id,
        title: options.title || defaultTitle,
        msg,
        tone,
        duration,
        remaining: duration,
        timeLabel: "Just now",
        unread: true,
        actionLabel: options.actionLabel,
        onAction: options.onAction,
      };
      setToasts((prev) => [entry, ...prev].slice(0, 6));
      setNotifHistory((prev) => [entry, ...prev].slice(0, 10));
    },
    []
  );

  useEffect(() => {
    if (toasts.length === 0 || paused) return undefined;
    const timer = window.setInterval(() => {
      setToasts((prev) =>
        prev.map((t) => ({ ...t, remaining: t.remaining - 100 })).filter((t) => t.remaining > 0)
      );
    }, 100);
    return () => window.clearInterval(timer);
  }, [toasts.length, paused]);

  const unreadCount = notifHistory.filter((n) => n.unread).length;

  return (
    <ToastContext.Provider
      value={{
        toasts,
        notifHistory,
        unreadCount,
        paused,
        setPaused,
        notify,
        dismissToast,
        clearAllToasts,
        markAllNotifsRead,
        removeNotifHistory,
        clearNotifHistory,
      }}
    >
      {children}
    </ToastContext.Provider>
  );
}

export function useToastStack() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToastStack must be used inside <ToastProvider>.");
  }
  return ctx;
}

export function ToastStackViewport() {
  const { toasts, paused, setPaused, dismissToast, clearAllToasts } = useToastStack();
  const [expanded, setExpanded] = useState(false);

  if (toasts.length === 0) return null;

  const isOpen = expanded || paused;
  const visible = toasts.slice(0, 4);
  const stackHeight = isOpen
    ? visible.length * 90 + 36
    : 82 + Math.min(2, visible.length - 1) * 12;

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-[9000] w-[340px] max-w-[calc(100vw-2rem)]"
      onMouseEnter={() => {
        setExpanded(true);
        setPaused(true);
      }}
      onMouseLeave={() => {
        setExpanded(false);
        setPaused(false);
      }}
    >
      <div
        className="ease-fintech pointer-events-auto relative transition-[height] duration-300"
        style={{ height: `${stackHeight}px` }}
      >
        {toasts.length > 1 && isOpen && (
          <div className="absolute top-0 right-0 z-30 flex items-center gap-2">
            <span className="text-[10px] font-bold text-[#6C6C82]">
              {toasts.length} notifications
            </span>
            <button
              type="button"
              onClick={clearAllToasts}
              className="rounded-full border border-[#EAEAF4] bg-white px-2.5 py-1 text-[10px] font-bold text-[#14131A] shadow-sm hover:border-[#5F66F2] cursor-pointer"
            >
              Clear all
            </button>
          </div>
        )}

        {visible.map((t, idx) => {
          const meta = getToastToneMeta(t.tone);
          const Icon = meta.icon;
          const pct = Math.max(0, Math.min(100, (t.remaining / t.duration) * 100));
          const offsetFromBottom = isOpen ? idx * 88 : Math.min(idx, 2) * 11;
          const scale = isOpen ? 1 : Math.max(0.9, 1 - idx * 0.045);
          const opacity = isOpen ? 1 : idx === 0 ? 1 : idx === 1 ? 0.9 : 0.72;

          return (
            <div
              key={t.id}
              style={{
                transform: `translate3d(0, ${-offsetFromBottom}px, 0) scale(${scale})`,
                opacity,
                zIndex: 20 - idx,
                transformOrigin: "bottom center",
              }}
              onClick={() => {
                if (!expanded && visible.length > 1) setExpanded(true);
              }}
              className="toast-stack-card toast-stack-enter absolute right-0 bottom-0 left-0 cursor-pointer overflow-hidden rounded-2xl border border-[#EAEAF4] bg-white p-3.5"
            >
              <div className="flex items-start gap-2.5">
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${meta.iconBox}`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-extrabold text-[#14131A]">
                      {t.title}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        dismissToast(t.id);
                      }}
                      className="rounded-full p-0.5 text-[#6C6C82] hover:bg-[#F7F7FC] hover:text-[#14131A] cursor-pointer"
                      aria-label="Dismiss notification"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-[#6C6C82]">{t.msg}</p>
                  {t.actionLabel && t.onAction && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        t.onAction?.();
                        dismissToast(t.id);
                      }}
                      className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#DCE0FF]/55 px-2.5 py-1 text-[10px] font-extrabold text-[#272B7A] hover:opacity-85 cursor-pointer"
                    >
                      <span>{t.actionLabel}</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="absolute right-0 bottom-0 left-0 h-[2.5px] bg-[#EAEAF4]">
                <div
                  className="h-full transition-[width] duration-100"
                  style={{ width: `${pct}%`, backgroundColor: meta.bar }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
