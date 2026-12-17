import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckSquare,
  Download,
  Home,
  History,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { Client, User } from "../api";
import {
  AvatarFanOut,
  BrandLogo,
  ThemeWipeButton,
  getToastToneMeta,
  useToastStack,
  type FanOutAvatarItem,
  type ThemeMode,
} from "./ui";

export type TabKey = "dashboard" | "inbox" | "review" | "exports" | "audit";

export interface NavTabItem {
  key: TabKey;
  label: string;
}

interface AppShellProps {
  user: User;
  activeTab: TabKey;
  visibleTabs: NavTabItem[];
  needsReviewCount: number;
  clients: Client[];
  selectedClientId: number | null;
  selectedFyId: number | null;
  staffUsers?: User[];
  selectedStaffId?: number | null;
  onSelectStaff?: (staffId: number) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  theme: ThemeMode;
  onToggleTheme: (event: MouseEvent<HTMLButtonElement>) => void;
  onSelectTab: (tab: TabKey) => void;
  onNavigateStatus?: (status: string) => void;
  onViewLanding?: () => void;
  onClientChange: (clientId: number) => void;
  onFyChange: (fyId: number) => void;
  onLogout: () => void;
  children: ReactNode;
}

const TAB_ICONS: Record<TabKey, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  inbox: Inbox,
  review: CheckSquare,
  exports: Download,
  audit: History,
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getRoleSubtitle(role: string, tabCount: number): string {
  if (role === "admin") return `Admin • ${tabCount} Tabs`;
  if (role === "reviewer") return `Reviewer • ${tabCount} Tabs`;
  return `Uploader • ${tabCount} Tabs`;
}

const STAFF_COLORS = ["#C6CBF9", "#B8F2C2", "#FEF3C7", "#D6E4FF", "#FDE4EC"];

export function AppShell({
  user,
  activeTab,
  visibleTabs,
  needsReviewCount,
  clients,
  selectedClientId,
  selectedFyId,
  staffUsers = [],
  selectedStaffId,
  onSelectStaff,
  searchQuery,
  onSearchChange,
  theme,
  onToggleTheme,
  onSelectTab,
  onNavigateStatus,
  onViewLanding,
  onClientChange,
  onFyChange,
  onLogout,
  children,
}: AppShellProps) {
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [wsScrollPct, setWsScrollPct] = useState(0);
  const [showNotif, setShowNotif] = useState(false);
  const [notifExpanded, setNotifExpanded] = useState(false);
  const [showInfoPop, setShowInfoPop] = useState(false);
  const {
    notifHistory,
    unreadCount,
    notify,
    markAllNotifsRead,
    removeNotifHistory,
    clearNotifHistory,
  } = useToastStack();

  const handleTestStack = () => {
    notify("OCR & PDF text parsed cleanly.", "success", { title: "Extraction Complete" });
    window.setTimeout(() => {
      notify("Check Place of Supply state code before approval.", "warning", {
        title: "Place of Supply Check",
      });
    }, 220);
    window.setTimeout(() => {
      notify(
        needsReviewCount > 0
          ? `${needsReviewCount} bill(s) flagged for GST review.`
          : "Sample validation alert pushed to notification stack.",
        needsReviewCount > 0 ? "error" : "info",
        {
          title: "GST Validation Alert",
          actionLabel: needsReviewCount > 0 ? "Inspect Issue" : undefined,
          onAction:
            needsReviewCount > 0
              ? () => {
                  setShowNotif(false);
                  if (onNavigateStatus) {
                    onNavigateStatus("NEEDS_REVIEW");
                  } else {
                    onSelectTab(user.role === "uploader" ? "inbox" : "review");
                  }
                }
              : undefined,
        }
      );
    }, 450);
  };

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        setWsScrollPct(Math.min(100, Math.max(0, (window.scrollY / max) * 100)));
        ticking = false;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, [activeTab]);

  const activeClient = clients.find((c) => c.id === selectedClientId) ?? null;
  const activeTabLabel = visibleTabs.find((t) => t.key === activeTab)?.label ?? "Dashboard";

  const staffAvatarItems: FanOutAvatarItem[] = staffUsers.map((staff, idx) => ({
    id: String(staff.id),
    initials: getInitials(staff.full_name),
    label: staff.full_name,
    shortLabel: staff.full_name.split(" ")[0],
    sublabel: `${staff.role.toUpperCase()} • ${staff.role === "uploader" ? "2 tabs" : "5 tabs"}`,
    color: STAFF_COLORS[idx % STAFF_COLORS.length],
  }));

  const sidebarBody = (
    <div className="keep-obsidian flex h-full flex-col justify-between bg-[#14131A] p-5 text-white">
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => onViewLanding?.()}
            className="text-left focus:outline-none cursor-pointer"
          >
            <BrandLogo variant="dark" showSubtitle pillBadge />
          </button>
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-lg p-1 text-[#9A9AA8] hover:bg-white/10 hover:text-white lg:hidden cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Staff Profile & Role Card (Shown for Admin & Uploader; omitted for Reviewer) */}
        {user.role !== "reviewer" && (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 space-y-3">
            <div className="flex items-center gap-3">
              <div className="keep-dark-text flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#C6CBF9] text-xs font-extrabold text-[#14131A]">
                {getInitials(user.full_name)}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-white">{user.full_name}</div>
                <div className="truncate text-[11px] font-medium text-white/60">
                  {getRoleSubtitle(user.role, visibleTabs.length)}
                </div>
              </div>
            </div>

            {user.role === "admin" && staffAvatarItems.length > 0 && onSelectStaff && (
              <div className="pt-0.5">
                <AvatarFanOut
                  items={staffAvatarItems}
                  activeId={String(selectedStaffId ?? user.id)}
                  onSelect={(id) => {
                    onSelectStaff(Number(id));
                    setMobileDrawerOpen(false);
                  }}
                  size={36}
                  darkSurface
                  compact
                  hintText="Staff"
                />
              </div>
            )}
          </div>
        )}

        {/* Exact Role-Based Navigation Tabs (Full-Pill Active State) */}
        <nav className="space-y-1.5" aria-label="Workspace Navigation">
          {visibleTabs.map(({ key, label }) => {
            const Icon = TAB_ICONS[key];
            const isActive = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  onSelectTab(key);
                  setMobileDrawerOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2.5 rounded-full px-4 py-2.5 text-left text-xs font-bold transition-all cursor-pointer ${
                  isActive
                    ? "bg-white py-3 text-[#14131A] shadow-xs"
                    : "text-white/65 hover:bg-white/6 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                {key === "review" && needsReviewCount > 0 && (
                  <span
                    className={`flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 font-mono-num text-[10px] font-bold ${
                      isActive
                        ? "bg-[#FEE2E2] text-[#C93737]"
                        : "bg-[#DC4C4C] text-white"
                    }`}
                  >
                    {needsReviewCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Footer Actions: Landing Overview + Log Out */}
      <div className="space-y-1.5 border-t border-white/10 pt-4">
        {onViewLanding && (
          <button
            type="button"
            onClick={() => {
              setMobileDrawerOpen(false);
              onViewLanding();
            }}
            className="flex w-full items-center gap-3 rounded-full px-4 py-2 text-xs font-semibold text-white/65 transition hover:bg-white/6 hover:text-white cursor-pointer"
          >
            <Home className="h-4 w-4" aria-hidden="true" />
            <span>Landing Overview</span>
          </button>
        )}
        <button
          type="button"
          onClick={onLogout}
          className="flex w-full items-center gap-3 rounded-full px-4 py-2 text-xs font-semibold text-white/65 transition hover:bg-white/6 hover:text-white cursor-pointer"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>Log Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen w-full bg-white">
      <div className="flex min-h-screen w-full overflow-x-clip bg-white">
        {/* Desktop Floating Rounded Obsidian Sidebar */}
        <aside className="hidden w-[264px] shrink-0 p-3 lg:block">
          <div className="sticky top-3 h-[calc(100vh-1.5rem)] overflow-y-auto rounded-[28px]">
            {sidebarBody}
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileDrawerOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-[#14131A]/60 backdrop-blur-[2px]"
              onClick={() => setMobileDrawerOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-10 w-68 max-w-[82vw]">{sidebarBody}</aside>
          </div>
        )}

        {/* Right Full-Screen Workspace Area */}
        <div className="flex min-w-0 flex-1 flex-col bg-white">
          <header className="sticky top-0 z-30 border-b border-[#EAEAF4] bg-white/95 backdrop-blur-xl">
            <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(true)}
                  aria-label="Open navigation menu"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#EAEAF4] bg-[#F7F7FC] text-[#14131A] lg:hidden cursor-pointer"
                >
                  <Menu className="h-4 w-4" />
                </button>
                <h1 className="truncate text-lg font-extrabold tracking-tight text-[#14131A] sm:text-xl">
                  {activeTabLabel}
                </h1>

                <select
                  aria-label="Select Client"
                  value={selectedClientId ?? ""}
                  onChange={(e) => onClientChange(Number(e.target.value))}
                  className="hidden max-w-44 truncate rounded-full border border-[#EAEAF4] bg-[#F7F7FC] px-3.5 py-1.5 text-xs font-bold text-[#14131A] focus:border-[#5F66F2] focus:outline-none sm:block cursor-pointer"
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.legal_name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Select Financial Year"
                  value={selectedFyId ?? ""}
                  onChange={(e) => onFyChange(Number(e.target.value))}
                  className="hidden rounded-full border border-[#EAEAF4] bg-[#F7F7FC] px-3.5 py-1.5 text-xs font-bold text-[#14131A] focus:border-[#5F66F2] focus:outline-none md:block cursor-pointer"
                >
                  {(activeClient?.financial_years ?? []).map((fy) => (
                    <option key={fy.id} value={fy.id}>
                      {fy.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative flex items-center gap-2">
                <div className="relative hidden w-48 lg:block xl:w-56">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6C6C82]" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => {
                      onSearchChange(e.target.value);
                      if (e.target.value.trim() && activeTab !== "inbox") {
                        onSelectTab("inbox");
                      }
                    }}
                    placeholder="Search GSTIN / Inv..."
                    className="w-full rounded-full border border-[#EAEAF4] bg-[#F7F7FC] py-1.5 pr-3 pl-8 text-xs text-[#14131A] focus:border-[#5F66F2] focus:bg-white focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const next = !showNotif;
                    setShowNotif(next);
                    setShowInfoPop(false);
                    if (next) markAllNotifsRead();
                  }}
                  aria-label="Notifications"
                  className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#EAEAF4] bg-[#F7F7FC] text-[#14131A] hover:border-[#5F66F2] cursor-pointer"
                >
                  <Bell className="h-4 w-4" />
                  {(needsReviewCount > 0 || unreadCount > 0) && (
                    <span className="font-mono-num absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#DC4C4C] px-1 text-[9px] font-bold text-white">
                      {needsReviewCount + unreadCount > 9 ? "9+" : needsReviewCount + unreadCount}
                    </span>
                  )}
                </button>

                <ThemeWipeButton theme={theme} onToggle={onToggleTheme} />

                <button
                  type="button"
                  onClick={() => {
                    setShowInfoPop((p) => !p);
                    setShowNotif(false);
                  }}
                  aria-label="Workspace Role & Access Info"
                  title="Workspace Role & Access Info"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#14131A] text-white hover:opacity-90 cursor-pointer"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </button>

                {showNotif && (
                  <div
                    className="absolute top-12 right-0 z-40 w-[340px] max-w-[calc(100vw-2rem)] space-y-3 rounded-[24px] border border-[#EAEAF4] bg-white p-4 shadow-2xl"
                    onMouseEnter={() => setNotifExpanded(true)}
                    onMouseLeave={() => setNotifExpanded(false)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold text-[#14131A]">Notifications</span>
                        <span className="font-mono-num rounded-full bg-[#DCE0FF]/45 px-2 py-0.5 text-[10px] font-bold text-[#272B7A]">
                          {notifHistory.length}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleTestStack}
                          className="inline-flex items-center gap-1 rounded-full bg-[#DCE0FF]/45 px-2.5 py-1 text-[10px] font-bold text-[#272B7A] hover:opacity-85 cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>Test Stack</span>
                        </button>
                        {notifHistory.length > 0 && (
                          <button
                            type="button"
                            onClick={clearNotifHistory}
                            className="rounded-full bg-[#F7F7FC] px-2 py-1 text-[10px] font-bold text-[#6C6C82] hover:text-[#C93737] cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    {needsReviewCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowNotif(false);
                          if (onNavigateStatus) {
                            onNavigateStatus("NEEDS_REVIEW");
                          } else {
                            onSelectTab(user.role === "uploader" ? "inbox" : "review");
                          }
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-2xl bg-[#FEE2E2] p-3 text-left text-xs font-semibold text-[#C93737] cursor-pointer"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                          <span className="truncate">
                            {needsReviewCount} bill(s) flagged for{" "}
                            {activeClient?.legal_name.split(" ")[0] || "client"}
                          </span>
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                      </button>
                    )}

                    {notifHistory.length === 0 ? (
                      <div className="py-5 text-center text-xs text-[#6C6C82]">
                        No notifications in stack. Click <strong>Test Stack</strong> to preview.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between px-0.5 text-[10px] font-semibold text-[#6C6C82]">
                          <span>
                            {notifExpanded ? "Expanded stack" : "Hover or tap to fan out"}
                          </span>
                          {notifHistory.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setNotifExpanded((v) => !v)}
                              className="font-bold text-[#5F66F2] cursor-pointer"
                            >
                              {notifExpanded
                                ? "Collapse"
                                : `Fan out (${notifHistory.length})`}
                            </button>
                          )}
                        </div>
                        <div
                          className="ease-fintech relative transition-[height] duration-300"
                          style={{
                            height: notifExpanded
                              ? `${Math.min(notifHistory.length, 4) * 76}px`
                              : `${72 + Math.min(2, notifHistory.length - 1) * 12}px`,
                          }}
                        >
                          {notifHistory.slice(0, 4).map((item, idx) => {
                            const meta = getToastToneMeta(item.tone);
                            const Icon = meta.icon;
                            const ty = notifExpanded ? idx * 74 : Math.min(idx, 2) * 11;
                            const sc = notifExpanded ? 1 : Math.max(0.88, 1 - idx * 0.045);
                            const op = notifExpanded
                              ? 1
                              : idx === 0
                                ? 1
                                : idx === 1
                                  ? 0.88
                                  : idx === 2
                                    ? 0.68
                                    : 0;

                            return (
                              <div
                                key={item.id}
                                style={{
                                  transform: `translate3d(0, ${ty}px, 0) scale(${sc})`,
                                  opacity: op,
                                  zIndex: 20 - idx,
                                  transformOrigin: "top center",
                                  pointerEvents: op === 0 ? "none" : "auto",
                                }}
                                onClick={() => {
                                  if (!notifExpanded && notifHistory.length > 1) {
                                    setNotifExpanded(true);
                                  }
                                }}
                                className="toast-stack-card absolute top-0 right-0 left-0 flex cursor-pointer items-start gap-2.5 rounded-2xl border border-[#EAEAF4] bg-white p-3"
                              >
                                <div
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${meta.iconBox}`}
                                >
                                  <Icon className="h-3.5 w-3.5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate text-[11px] font-bold text-[#14131A]">
                                      {item.title}
                                    </span>
                                    <span className="shrink-0 text-[9px] text-[#6C6C82]">
                                      {item.timeLabel}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-[#6C6C82]">
                                    {item.msg}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeNotifHistory(item.id);
                                  }}
                                  className="shrink-0 rounded-full p-0.5 text-[#6C6C82] hover:bg-[#F7F7FC] hover:text-[#14131A] cursor-pointer"
                                  aria-label="Remove notification"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {showInfoPop && (
                  <div className="absolute top-12 right-0 z-40 w-72 space-y-3 rounded-2xl border border-[#EAEAF4] bg-white p-4 shadow-xl">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#6C6C82]">
                        Authenticated Session
                      </span>
                      <span className="rounded-full bg-[#E8F8F0] px-2 py-0.5 text-[10px] font-bold uppercase text-[#1D9A5A]">
                        {user.role}
                      </span>
                    </div>
                    <div>
                      <div className="text-xs font-extrabold text-[#14131A]">{user.full_name}</div>
                      <div className="text-[11px] text-[#6C6C82]">{user.email}</div>
                      <div className="mt-1 text-[11px] font-medium text-[#6C6C82]">
                        Permissions: {getRoleSubtitle(user.role, visibleTabs.length)}
                      </div>
                    </div>

                    {user.role === "admin" && staffAvatarItems.length > 0 && onSelectStaff && (
                      <div className="border-t border-[#EAEAF4] pt-2.5 space-y-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-[#6C6C82]">
                          Admin & Staff Audit Quick-Jump
                        </div>
                        <AvatarFanOut
                          items={staffAvatarItems}
                          activeId={String(selectedStaffId ?? user.id)}
                          onSelect={(id) => {
                            setShowInfoPop(false);
                            onSelectStaff(Number(id));
                          }}
                          size={36}
                          alwaysOpen
                          compact
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Live Workspace Scroll Progress Hairline */}
            <div className="h-[2px] w-full bg-[#EAEAF4]">
              <div
                className="h-full bg-[#5F66F2] transition-[width] duration-150"
                style={{ width: `${wsScrollPct}%` }}
              />
            </div>
          </header>

          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    </div>
  );
}
