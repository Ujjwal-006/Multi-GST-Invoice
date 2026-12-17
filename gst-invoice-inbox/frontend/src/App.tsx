import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { RefreshCw } from "lucide-react";
import {
  Client,
  InvoiceDetail as InvoiceDetailType,
  InvoiceSummary,
  User,
  fetchClients,
  fetchDashboardSummary,
  fetchInvoiceDetail,
  fetchInvoices,
  fetchMe,
  fetchUsers,
  logout,
} from "./api";
import { AppShell, NavTabItem, TabKey } from "./components/AppShell";
import { InvoiceDetail } from "./components/InvoiceDetail";
import { UploadForm } from "./components/UploadForm";
import {
  Button,
  ErrorState,
  LoadingState,
  StatusBadge,
  ThemeWipeOverlay,
  ToastProvider,
  ToastStackViewport,
  useThemeWipe,
  useToastStack,
} from "./components/ui";
import { AuditLog } from "./pages/AuditLog";
import { Dashboard } from "./pages/Dashboard";
import { Exports } from "./pages/Exports";
import { Landing } from "./pages/Landing";
import { Login } from "./pages/Login";
import { ReviewQueue } from "./pages/ReviewQueue";

type UnauthView = "landing" | "login";

const TAB_PATH: Record<TabKey, string> = {
  dashboard: "/app/dashboard",
  inbox: "/app/inbox",
  review: "/app/review",
  exports: "/app/exports",
  audit: "/app/audit",
};

function parseRoutePath(pathname: string): {
  mode: "landing" | "login" | "app";
  tab: TabKey;
} {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/login") return { mode: "login", tab: "dashboard" };
  if (clean === "/app" || clean === "/app/dashboard") {
    return { mode: "app", tab: "dashboard" };
  }
  if (clean === "/app/inbox") return { mode: "app", tab: "inbox" };
  if (clean === "/app/review") return { mode: "app", tab: "review" };
  if (clean === "/app/exports") return { mode: "app", tab: "exports" };
  if (clean === "/app/audit") return { mode: "app", tab: "audit" };
  return { mode: "landing", tab: "dashboard" };
}

function pushPath(path: string, replace = false) {
  if (window.location.pathname === path) return;
  if (replace) {
    window.history.replaceState(null, "", path);
  } else {
    window.history.pushState(null, "", path);
  }
}

function AppWorkspace() {
  const { theme, toggleTheme, wipeOverlay } = useThemeWipe();
  const { notify } = useToastStack();
  const initialRoute = useMemo(() => parseRoutePath(window.location.pathname), []);
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [staffUsers, setStaffUsers] = useState<User[]>([]);
  const [selectedStaffId, setSelectedStaffId] = useState<number | null>(null);
  const [previewLanding, setPreviewLanding] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [recentlyApprovedIds, setRecentlyApprovedIds] = useState<number[]>([]);
  const [unauthView, setUnauthView] = useState<UnauthView>(
    initialRoute.mode === "login" || initialRoute.mode === "app" ? "login" : "landing"
  );

  const [tab, setTab] = useState<TabKey>(initialRoute.tab);
  const [clients, setClients] = useState<Client[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [selectedFyId, setSelectedFyId] = useState<number | null>(null);
  const [needsReviewCount, setNeedsReviewCount] = useState<number>(0);

  const [inboxStatusFilter, setInboxStatusFilter] = useState<string>("");
  const [reviewPreferredStatus, setReviewPreferredStatus] = useState<string | null>(null);
  const [recentInvoices, setRecentInvoices] = useState<InvoiceSummary[]>([]);
  const [activeInvoice, setActiveInvoice] = useState<InvoiceDetailType | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [loadingInvoice, setLoadingInvoice] = useState(false);

  const canReviewOrExport = user?.role === "admin" || user?.role === "reviewer";

  useEffect(() => {
    fetchMe()
      .then((u) => {
        setUser(u);
        const parsed = parseRoutePath(window.location.pathname);
        if (parsed.mode !== "app") {
          setTab("dashboard");
          pushPath(TAB_PATH.dashboard, true);
        }
      })
      .catch(() => {
        setUser(null);
        const parsed = parseRoutePath(window.location.pathname);
        if (parsed.mode === "app") {
          setUnauthView("login");
          pushPath("/login", true);
        }
      })
      .finally(() => setAuthChecked(true));
  }, []);

  // Enforce RBAC on direct URL navigation & browser Back/Forward
  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseRoutePath(window.location.pathname);
      if (!user) {
        if (parsed.mode === "app") {
          setUnauthView("login");
          pushPath("/login", true);
        } else {
          setUnauthView(parsed.mode === "login" ? "login" : "landing");
        }
        return;
      }

      if (parsed.mode !== "app") {
        setTab("dashboard");
        pushPath(TAB_PATH.dashboard, true);
        return;
      }

      const restricted =
        parsed.tab === "review" || parsed.tab === "exports" || parsed.tab === "audit";
      if (restricted && !canReviewOrExport) {
        setTab("dashboard");
        pushPath(TAB_PATH.dashboard, true);
      } else {
        setTab(parsed.tab);
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [user, canReviewOrExport]);

  // Guard restricted tabs whenever user role changes
  useEffect(() => {
    if (!user) return;
    if (
      !canReviewOrExport &&
      (tab === "review" || tab === "exports" || tab === "audit")
    ) {
      setTab("dashboard");
      pushPath(TAB_PATH.dashboard, true);
    }
  }, [user, canReviewOrExport, tab]);

  useEffect(() => {
    if (!user) return;
    fetchClients()
      .then((list) => {
        setClients(list);
        if (list.length > 0) {
          setSelectedClientId(list[0].id);
          setSelectedFyId(list[0].financial_years[0]?.id ?? null);
        }
        setBootError(null);
      })
      .catch((err) => {
        setBootError(err instanceof Error ? err.message : "Failed to load clients.");
      });
  }, [user]);

  useEffect(() => {
    if (!user || user.role !== "admin") {
      setStaffUsers([]);
      setSelectedStaffId(null);
      return;
    }
    setSelectedStaffId(user.id);
    fetchUsers()
      .then((list) => setStaffUsers(list))
      .catch(() => setStaffUsers([]));
  }, [user]);

  const activeClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) ?? null,
    [clients, selectedClientId]
  );

  const activeFy = useMemo(
    () => activeClient?.financial_years.find((fy) => fy.id === selectedFyId) ?? null,
    [activeClient, selectedFyId]
  );

  const refreshBadge = useCallback(async () => {
    if (!user || selectedClientId === null) return;
    try {
      const summary = await fetchDashboardSummary(selectedClientId, selectedFyId);
      setNeedsReviewCount(summary.status_counts.NEEDS_REVIEW);
    } catch {
      // Ignore badge refresh errors
    }
  }, [user, selectedClientId, selectedFyId]);

  const loadRecent = useCallback(
    async (
      clientId: number,
      fyId: number | null,
      preserveActiveId?: number,
      statusFilter?: string
    ) => {
      try {
        const list = await fetchInvoices(clientId, fyId ?? undefined, statusFilter || undefined);
        setRecentInvoices(list);
        const targetId = preserveActiveId ?? list[0]?.id;
        if (targetId !== undefined) {
          const detail = await fetchInvoiceDetail(clientId, targetId);
          setActiveInvoice(detail);
        } else {
          setActiveInvoice(null);
        }
      } catch (err) {
        setBootError(err instanceof Error ? err.message : "Failed to load invoices.");
      } finally {
        setLoadingInvoice(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!user || selectedClientId === null) return;
    refreshBadge();
    if (tab === "inbox") {
      setLoadingInvoice(true);
      loadRecent(selectedClientId, selectedFyId, undefined, inboxStatusFilter);
    }
  }, [user, selectedClientId, selectedFyId, tab, inboxStatusFilter, loadRecent, refreshBadge]);

  // Preserve exact 2-second polling when QUEUED or EXTRACTING invoices are present
  useEffect(() => {
    if (!user || selectedClientId === null || tab !== "inbox") return;
    const hasPending = recentInvoices.some(
      (inv) => inv.status === "QUEUED" || inv.status === "EXTRACTING"
    );
    if (!hasPending) return;

    const timer = window.setTimeout(() => {
      loadRecent(selectedClientId, selectedFyId, activeInvoice?.id, inboxStatusFilter);
      refreshBadge();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [
    user,
    recentInvoices,
    selectedClientId,
    selectedFyId,
    activeInvoice?.id,
    inboxStatusFilter,
    tab,
    loadRecent,
    refreshBadge,
  ]);

  const navigateTab = (nextTab: TabKey) => {
    if (!canReviewOrExport && (nextTab === "review" || nextTab === "exports" || nextTab === "audit")) {
      return;
    }
    if (nextTab !== "review") setReviewPreferredStatus(null);
    setTab(nextTab);
    pushPath(TAB_PATH[nextTab]);
  };

  const handleLogout = async () => {
    await logout().catch(() => undefined);
    setUser(null);
    setStaffUsers([]);
    setSelectedStaffId(null);
    setPreviewLanding(false);
    setSearchQuery("");
    setClients([]);
    setActiveInvoice(null);
    setTab("dashboard");
    setUnauthView("login");
    pushPath("/login");
  };

  const handleToggleThemeWithToast = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const nextTheme = theme === "dark" ? "light" : "dark";
      toggleTheme(event);
      if (nextTheme === "dark") {
        window.setTimeout(() => {
          notify("Night mode active — ink bleed reveal", "info", {
            title: "Night Mode On",
            duration: 3200,
          });
        }, 620);
      } else {
        notify("Light mode restored", "info", { title: "Light Mode On", duration: 2600 });
      }
    },
    [theme, toggleTheme, notify]
  );

  const openLoginScreen = () => {
    setUnauthView("login");
    pushPath("/login");
  };

  const openLandingScreen = () => {
    setUnauthView("landing");
    pushPath("/");
  };

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#E8E8F0] p-4">
        <div className="w-full max-w-sm">
          <LoadingState message="Checking workspace session..." />
        </div>
      </div>
    );
  }

  if (!user) {
    if (unauthView === "login") {
      return (
        <>
          <ThemeWipeOverlay wipe={wipeOverlay} />
          <Login
            theme={theme}
            onToggleTheme={handleToggleThemeWithToast}
            onLoggedIn={(u) => {
              setUser(u);
              setTab("dashboard");
              pushPath(TAB_PATH.dashboard);
            }}
            onBackToHome={openLandingScreen}
          />
        </>
      );
    }
    return (
      <>
        <ThemeWipeOverlay wipe={wipeOverlay} />
        <Landing
          theme={theme}
          onToggleTheme={handleToggleThemeWithToast}
          onOpenLogin={openLoginScreen}
          onOpenWorkspace={openLoginScreen}
        />
      </>
    );
  }

  const handleClientChange = (newClientId: number) => {
    setSelectedClientId(newClientId);
    const nextClient = clients.find((c) => c.id === newClientId);
    setSelectedFyId(nextClient?.financial_years[0]?.id ?? null);
    setActiveInvoice(null);
  };

  const handleSelectInvoice = async (invoiceId: number) => {
    if (selectedClientId === null) return;
    setLoadingInvoice(true);
    try {
      const detail = await fetchInvoiceDetail(selectedClientId, invoiceId);
      setActiveInvoice(detail);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : "Failed to load invoice.");
    } finally {
      setLoadingInvoice(false);
    }
  };

  const handleUploaded = async (queued: InvoiceSummary[]) => {
    if (selectedClientId !== null) {
      setInboxStatusFilter("");
      notify(
        `Queued ${queued.length} invoice${queued.length > 1 ? "s" : ""} for OCR extraction.`,
        "info",
        { title: "Upload Queued" }
      );
      await loadRecent(selectedClientId, selectedFyId, queued[0]?.id);
      await refreshBadge();
    }
  };

  const handleNavigateStatus = (status: string) => {
    if (canReviewOrExport && (status === "NEEDS_REVIEW" || status === "READY_TO_APPROVE")) {
      setReviewPreferredStatus(status);
      setTab("review");
      pushPath(TAB_PATH.review);
    } else {
      setInboxStatusFilter(status);
      setTab("inbox");
      pushPath(TAB_PATH.inbox);
    }
  };

  const handleSelectStaff = (staffId: number) => {
    setSelectedStaffId(staffId);
    if (canReviewOrExport) {
      setTab("audit");
      pushPath(TAB_PATH.audit);
    }
  };

  if (previewLanding) {
    return (
      <>
        <ThemeWipeOverlay wipe={wipeOverlay} />
        <Landing
          theme={theme}
          onToggleTheme={handleToggleThemeWithToast}
          onOpenLogin={() => setPreviewLanding(false)}
          onOpenWorkspace={() => setPreviewLanding(false)}
        />
      </>
    );
  }

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredInboxInvoices = normalizedSearch
    ? recentInvoices.filter((inv) =>
        `${inv.invoice_number || ""} ${inv.supplier_name || ""} ${inv.supplier_gstin || ""}`
          .toLowerCase()
          .includes(normalizedSearch)
      )
    : recentInvoices;

  const inboxFilterPills: Array<{ key: string; label: string }> = [
    { key: "", label: "All Statuses" },
    { key: "NEEDS_REVIEW", label: "Needs Review" },
    { key: "READY_TO_APPROVE", label: "Ready" },
    { key: "APPROVED", label: "Approved" },
    { key: "QUEUED", label: "Queued" },
    { key: "EXTRACTING", label: "Extracting" },
    { key: "REJECTED", label: "Rejected" },
    { key: "FAILED", label: "Failed" },
  ];

  const visibleTabs: NavTabItem[] = [
    { key: "dashboard", label: "Dashboard" },
    { key: "inbox", label: "Inbox & Upload" },
    ...(canReviewOrExport
      ? [
          { key: "review" as const, label: "Review Queue" },
          { key: "exports" as const, label: "Exports" },
          { key: "audit" as const, label: "Audit Log" },
        ]
      : []),
  ];

  return (
    <>
      <ThemeWipeOverlay wipe={wipeOverlay} />
      <AppShell
        user={user}
        activeTab={tab}
        visibleTabs={visibleTabs}
        needsReviewCount={needsReviewCount}
        clients={clients}
        selectedClientId={selectedClientId}
        selectedFyId={selectedFyId}
        staffUsers={staffUsers}
        selectedStaffId={selectedStaffId}
        onSelectStaff={handleSelectStaff}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        theme={theme}
        onToggleTheme={handleToggleThemeWithToast}
        onSelectTab={navigateTab}
        onNavigateStatus={handleNavigateStatus}
        onViewLanding={() => setPreviewLanding(true)}
        onClientChange={handleClientChange}
        onFyChange={(fyId) => setSelectedFyId(fyId)}
        onLogout={handleLogout}
      >
        {bootError && (
          <div className="p-5 pb-0 sm:p-6 sm:pb-0">
            <ErrorState message={bootError} />
          </div>
        )}

        {tab === "dashboard" && (
          <Dashboard
            client={activeClient}
            fy={activeFy}
            clientId={selectedClientId}
            fyId={selectedFyId}
            clients={clients}
            onSelectClient={handleClientChange}
            userRole={user.role}
            onNavigateStatus={handleNavigateStatus}
          />
        )}

        {tab === "inbox" && (
          <div className="space-y-6 p-5 sm:p-6">
            <UploadForm
              clientId={selectedClientId}
              fyId={selectedFyId}
              clientLabel={activeClient?.legal_name}
              fyLabel={activeFy?.label}
              onUploaded={handleUploaded}
            />

            {/* Status Filter Pills + Refresh */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {inboxFilterPills.map((pill) => {
                  const active = inboxStatusFilter === pill.key;
                  return (
                    <button
                      key={pill.key || "ALL"}
                      type="button"
                      onClick={() => setInboxStatusFilter(pill.key)}
                      className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                        active
                          ? "border-[#14131A] bg-[#14131A] text-white"
                          : "border-[#EAEAF4] bg-white text-[#6C6C82] hover:text-[#14131A]"
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <span className="font-mono-num text-xs font-semibold text-[#6C6C82]">
                  {filteredInboxInvoices.length} invoice(s)
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  className="rounded-full"
                  onClick={() =>
                    selectedClientId !== null &&
                    loadRecent(selectedClientId, selectedFyId, activeInvoice?.id, inboxStatusFilter)
                  }
                  title="Refresh invoice list"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Refresh</span>
                </Button>
              </div>
            </div>

            {/* Table + Sticky Invoice Detail Split */}
            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
              <div className="overflow-x-auto rounded-[24px] border border-[#EAEAF4] bg-white xl:col-span-7">
                <table className="min-w-[540px] w-full border-collapse text-left">
                  <thead className="sticky top-0 border-b border-[#EAEAF4] bg-[#F7F7FC] text-[10px] font-bold uppercase tracking-wider text-[#6C6C82]">
                    <tr>
                      <th className="px-4 py-3">Invoice / Supplier</th>
                      <th className="px-3 py-3">Date</th>
                      <th className="px-3 py-3 text-right">Grand Total</th>
                      <th className="px-4 py-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAEAF4] text-xs">
                    {filteredInboxInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-10 text-center text-[#6C6C82]">
                          No uploaded bills match this status or search filter.
                        </td>
                      </tr>
                    ) : (
                      filteredInboxInvoices.map((inv) => {
                        const selected = activeInvoice?.id === inv.id;
                        return (
                          <tr
                            key={inv.id}
                            onClick={() => handleSelectInvoice(inv.id)}
                            className={`cursor-pointer transition-colors ${
                              selected ? "bg-[#DCE0FF]/35" : "hover:bg-[#F7F7FC]"
                            }`}
                          >
                            <td className="px-4 py-3.5">
                              <div className="font-bold text-[#14131A]">
                                {inv.supplier_name || `Invoice #${inv.id}`}
                              </div>
                              <div className="font-mono-num mt-0.5 text-[11px] text-[#6C6C82]">
                                {inv.invoice_number || "Pending #"} •{" "}
                                {inv.supplier_gstin || "GSTIN pending"}
                              </div>
                            </td>
                            <td className="font-mono-num whitespace-nowrap px-3 py-3.5 text-[#6C6C82]">
                              {inv.invoice_date || "—"}
                            </td>
                            <td className="font-mono-num whitespace-nowrap px-3 py-3.5 text-right font-bold text-[#14131A]">
                              ₹{inv.grand_total}
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <StatusBadge status={inv.status} showDot={false} />
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="xl:sticky xl:top-[76px] xl:col-span-5">
                {loadingInvoice ? (
                  <LoadingState message="Loading invoice details..." />
                ) : (
                  <InvoiceDetail
                    invoice={activeInvoice}
                    onJumpToReview={
                      canReviewOrExport
                        ? () => {
                            setReviewPreferredStatus(activeInvoice?.status ?? null);
                            navigateTab("review");
                          }
                        : undefined
                    }
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "review" && canReviewOrExport && (
          <ReviewQueue
            clientId={selectedClientId}
            fyId={selectedFyId}
            clients={clients}
            onClientChange={handleClientChange}
            preferredStatus={reviewPreferredStatus}
            onQueueCountChange={refreshBadge}
            onApprovedIds={(ids) =>
              setRecentlyApprovedIds((prev) => [
                ...ids,
                ...prev.filter((id) => !ids.includes(id)),
              ])
            }
          />
        )}

        {tab === "exports" && canReviewOrExport && (
          <Exports
            clientId={selectedClientId}
            client={activeClient}
            clientName={activeClient?.legal_name}
            fy={activeFy}
            recentlyApprovedIds={recentlyApprovedIds}
            onDismissNewBadges={() => setRecentlyApprovedIds([])}
          />
        )}

        {tab === "audit" && canReviewOrExport && (
          <AuditLog
            clientId={selectedClientId}
            staffUsers={staffUsers}
            selectedStaffId={selectedStaffId}
          />
        )}
      </AppShell>
    </>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppWorkspace />
      <ToastStackViewport />
    </ToastProvider>
  );
}
