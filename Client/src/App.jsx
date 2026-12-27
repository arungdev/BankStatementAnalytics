import { browserStorage } from './utils/browserStorage.js';
import usePagePreference from './hooks/usePagePreference';
import { oneOf } from './utils/viewPreferences';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useState, useSyncExternalStore, lazy, Suspense } from "react";
import api from "./api/client";
import { useAccount } from "./context/useAccount";
import { Modal, RequestError, useAsyncResource, useAuth } from "@common/client";
import { usePrivacy } from "./context/usePrivacy";
import { FiHelpCircle, FiMessageSquare, FiSearch } from "react-icons/fi";
import { canEditWorkspace } from "./utils/workspacePermissions";
const AssistantDrawer = lazy(() => import("./components/AssistantDrawer"));
import NoticeHost from "./components/NoticeHost";
import { PageSkeleton } from "./components/LoadingState";
import CreateAccount from "./components/CreateAccount";
const OnboardingGuide = lazy(() => import("./components/OnboardingGuide"));
const SearchModal = lazy(() => import("./components/SearchModal"));
const Settings = lazy(() => import("./pages/Settings"));
import Sidebar from "./components/Sidebar";
import PageHeader from "./components/PageHeader";
import AccountFilter from "./components/AccountFilter";
import NotificationBell from "./components/NotificationBell";
import PrivacyToggle from "./components/PrivacyToggle";
import Login from "./pages/Login";
import useAuthenticationOptions from './hooks/useAuthenticationOptions';
import useDeploymentFeature from './hooks/useDeploymentFeature';
import AuthenticationOptionsProvider from './context/AuthenticationOptionsProvider';
import Setup from "./pages/Setup";
import InsightsFilters from "./components/filters/InsightsFilters";
import ReportsFilters from "./components/filters/ReportsFilters";
import TrendsFilters from "./components/filters/TrendsFilters";
import TransactionsFilters from "./components/filters/TransactionsFilters";

const Overview = lazy(() => import("./pages/Overview"));
const Transactions = lazy(() => import("./pages/Transactions"));
const Merchants = lazy(() => import("./pages/Merchants"));
const Trends = lazy(() => import("./pages/Trends"));
const Insights = lazy(() => import("./pages/Insights"));
const Bills = lazy(() => import("./pages/Bills"));
const Transfers = lazy(() => import("./pages/Transfers"));
const Splits = lazy(() => import("./pages/Splits"));
const Budgets = lazy(() => import("./pages/Budgets"));
const Goals = lazy(() => import("./pages/Goals"));
const Investments = lazy(() => import("./pages/Investments"));
const Reports = lazy(() => import("./pages/Reports"));
import useBillReminders, { useImportFailureNotifications } from "./hooks/useBillReminders";
import usePersistedRange from "./hooks/usePersistedRange";
import { DEFAULT as ALL_TIME_RANGE } from "./utils/dateRangePreferences";
import { dashboardPages } from './utils/dashboardPages';
const AccountBalances = lazy(() => import('./pages/AccountBalances'));
const GPayActivityDashboard = lazy(() => import('./pages/GPayActivityDashboard'));

export default function App() {
  return (
    <BrowserRouter>
      <AuthenticationOptionsProvider><AuthGate /></AuthenticationOptionsProvider>
      <NoticeHost />
    </BrowserRouter>
  );
}

function AuthGate() {
  const { loading, isAuthenticated, needsSetup } = useAuth();
  const authenticationOptions = useAuthenticationOptions();
  const location = useLocation();
  const setupRequired = needsSetup && !authenticationOptions.googleOnly;

  // Same markup/classes as the pre-mount splash in index.html (styled there),
  // so the hand-off from static HTML to React is seamless.
  if (loading || authenticationOptions.loading) {
    return (
      <div className="boot-splash">
        <img src="/icon-192.png" alt="Bank Analytics" className="boot-logo" />
        <div className="boot-spinner" />
      </div>
    );
  }

  if (authenticationOptions.unavailable) return <div className="boot-splash"><div role="alert">Unable to load sign-in options. Please reload this page.</div><button type="button" className="btn" onClick={authenticationOptions.retry}>Retry</button></div>;
  return (
    <Routes>
      <Route
        path="/setup"
        element={authenticationOptions.googleOnly ? <Navigate to="/login" replace /> : (setupRequired ? <Setup options={authenticationOptions} /> : (isAuthenticated ? <Navigate to="/" replace /> : <Setup options={authenticationOptions} />))}
      />
      <Route
        path="/login"
        element={setupRequired ? <Navigate to="/setup" replace /> : (isAuthenticated && !new URLSearchParams(location.search).has('googleError') ? <Navigate to="/" replace /> : <Login options={authenticationOptions} />)}
      />
      <Route element={setupRequired ? <Navigate to="/setup" replace /> : (isAuthenticated ? <Layout /> : <Navigate to="/login" replace />)}>
        <Route path="/" element={<Overview />} />
        <Route path="/trends" element={<Trends />} />
        <Route path="/transactions" element={<Transactions />} />
        <Route path="/merchants" element={<Merchants />} />
        <Route path="/transfers" element={<Transfers />} />
        <Route path="/splits" element={<Splits />} />
        <Route path="/group-expenses" element={<Splits key="group-expenses" dashboardOnly />} />
        <Route path="/account-balances" element={<AccountBalances />} />
        <Route path="/gpay-activity" element={<GPayActivityDashboard />} />
        <Route path="/upload" element={<Navigate to="/settings?tab=accounts" replace />} />
        <Route path="/insights" element={<Insights />} />
        <Route path="/bills" element={<Bills />} />
        <Route path="/budgets" element={<Budgets />} />
        <Route path="/goals" element={<Goals />} />
        <Route path="/investments" element={<Investments />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

const PAGE_META = {
  ...Object.fromEntries(dashboardPages.map(({ path, label, subtitle }) => [path, { title: label, subtitle }])),
  '/': { title: 'Overview', subtitle: 'Your account at a glance' },
  '/trends': { title: 'Trends', subtitle: 'Income vs. spends over time' },
  '/transactions': { title: 'Transactions' },
  '/merchants': { title: 'Merchants', subtitle: 'Who you transact with, and how they’re categorized' },
  '/transfers': { title: 'Transfers', subtitle: 'Money moved between your own accounts' },
  '/splits': { title: 'Bill Splits & Groups', subtitle: 'GPay splits and group repayments' },
  '/group-expenses': { title: 'Groups', subtitle: 'Shared spending and repayment balances' },
  '/insights': { title: 'Spending Insights', subtitle: 'Where your money goes' },
  '/bills': { title: 'Bills & Reminders', subtitle: 'Upcoming recurring bills' },
  '/budgets': { title: 'Budgets', subtitle: 'Monthly limits by category' },
  '/goals': { title: 'Savings Goals', subtitle: 'Track progress toward financial targets' },
  '/investments': { title: 'Investments', subtitle: 'Recurring & fixed deposits' },
  '/reports': { title: 'Reports', subtitle: 'Monthly & yearly summary' },
  '/settings': { title: 'Settings', subtitle: 'Accounts, categories, and preferences' },
};

const dashboardPaths = new Set(['/', '/trends', '/insights', '/reports', '/group-expenses', ...dashboardPages.map(page => page.path)]);

function subscribeToViewport(listener) {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

function getViewportWidth() {
  return window.innerWidth;
}

function Layout() {
  const softwareUpdatesEnabled = useDeploymentFeature("softwareUpdates");
  const location = useLocation();
  const navigate = useNavigate();
  const { selectedAccountId, setSelectedAccountId, setAvailableAccounts } = useAccount();
  // Consuming the privacy flag here re-renders Layout (and, via the fresh
  // outlet context object, every page that reads useOutletContext) on toggle.
  // Pages that read no outlet context (Bills/Budgets/Investments/Merchants)
  // don't re-render from this alone — React Router bails out on the cached
  // outlet element — so those pages call usePrivacy() themselves.
  const { maskAmounts, setMaskAmounts } = usePrivacy();
  const { username, role } = useAuth();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantSelection, setAssistantSelection] = useState(null);
  const viewportWidth = useSyncExternalStore(subscribeToViewport, getViewportWidth, () => 0);
  const [preferredAssistantWidth, setPreferredAssistantWidth] = useState(null);
  const docked = viewportWidth >= 1200;
  const maxAssistantWidth = docked ? Math.min(760, Math.floor(viewportWidth * 0.5)) : Math.max(320, viewportWidth - 50);
  const defaultAssistantWidth = docked ? (viewportWidth < 1500 ? 400 : 480) : 540;
  const assistantWidth = Math.max(320, Math.min(preferredAssistantWidth ?? defaultAssistantWidth, maxAssistantWidth));
  const dockWidth = docked ? assistantWidth : 0;
  const showAssistant = assistantOpen && canEditWorkspace(role);
  const registerAssistantSelection = useCallback((selection) => {
    setAssistantSelection(selection);
    return () => setAssistantSelection(current => current === selection ? null : current);
  }, []);
  const selectionMatchesPage = assistantSelection && (assistantSelection.kind === 'merchant'
    ? location.pathname === '/merchants' : location.pathname === '/transactions');
  const assistantRequest = showAssistant ? (selectionMatchesPage ? assistantSelection : {}) : null;

  // ── First-login onboarding guide ──────────────────────────────────────
  // Auto-opens once per user (flag kept in localStorage, keyed by username);
  // the header ? button reopens it anytime.
  const guideSeenKey = username ? `guideSeen:${username}` : null;
  const [guideOpen, setGuideOpen] = useState(() => !!guideSeenKey && !browserStorage.getItem(guideSeenKey));
  const [previousGuideKey, setPreviousGuideKey] = useState(guideSeenKey);
  if (previousGuideKey !== guideSeenKey) {
    setPreviousGuideKey(guideSeenKey);
    setGuideOpen(!!guideSeenKey && !browserStorage.getItem(guideSeenKey));
  }
  const closeGuide = () => {
    setGuideOpen(false);
    if (guideSeenKey) browserStorage.setItem(guideSeenKey, "1");
  };

  // Fire desktop reminders for bills due soon and for failed auto-imports
  // (opt-in; see Settings → Reminders).
  useBillReminders();
  useImportFailureNotifications(useDeploymentFeature("importHistory"));

  const loadAccounts = useCallback(signal => api.get('/statements/accounts', { signal }).then(res => res.data || []), []);
  const { data: accounts, updateData: setAccounts, error: accountsError, loading: accountsLoading, retry: fetchAccounts } = useAsyncResource(loadAccounts, []);
  useEffect(() => { setAvailableAccounts(accounts); }, [accounts, setAvailableAccounts]);
  const [showCreate, setShowCreate] = useState(false);
  // Settings is a routed page (/settings) rather than a modal.
  const goSettings = () => navigate('/settings');
  // Width occupied by the docked Reminders drawer (0 when closed) so the
  // page content shifts beside it, like the per-page RHS detail drawers.
  const [remindersDock, setRemindersDock] = useState(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [previousPath, setPreviousPath] = useState(location.pathname);
  if (previousPath !== location.pathname) { setPreviousPath(location.pathname); setMobileNavOpen(false); }

  // ── Insights filter state (lifted so header row & page share it) ──────
  // Insights now uses the globally selected account (same as Trends), so it
  // only lifts its own date range and group-by here.
  const [insightRange, setInsightRange] = usePersistedRange('insightRange');
  const [insightGroupBy, setInsightGroupBy] = usePagePreference('insights', 'groupBy', 'byCategory', { legacyKey: 'insightGroupBy', validate: oneOf('byCategory', 'byMerchant', 'byTag', 'byForex') });

  // ── Trends filter state (lifted so header row & page share it) ────────
  const [trendsPeriod, setTrendsPeriod] = usePagePreference('trends', 'period', 'week', { legacyKey: 'trendsPeriod', validate: oneOf('day', 'week', 'month', 'billing_month') });
  const [trendsRange, setTrendsRange] = usePersistedRange('trendsRange');

  // ── Transactions filter state (lifted so header row & page share it) ──
  const [savedTransactionsRange, setSavedTransactionsRange] = usePersistedRange('transactionsRange');
  const [editedReminderRangeKey, setEditedReminderRangeKey] = useState(null);
  const showReminderRange = location.pathname === '/transactions' && location.state?.fromAnomaly
    && editedReminderRangeKey !== location.key;
  const transactionsRange = showReminderRange ? ALL_TIME_RANGE : savedTransactionsRange;
  const setTransactionsRange = (range) => {
    if (showReminderRange) setEditedReminderRangeKey(location.key);
    setSavedTransactionsRange(range);
  };

  const [reportType, setReportType] = usePagePreference('reports', 'type', 'month', { legacyKey: 'reportType', validate: oneOf('month', 'year', 'annual') });
  const [reportPeriod, setReportPeriod] = usePagePreference('reports', `period-${reportType}`, '', { legacyKey: 'reportPeriod' });
  const [pageHeader, setPageHeader] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);

  // Global Ctrl+K / Cmd+K listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const meta = pageHeader && pageHeader.path === location.pathname
    ? pageHeader : PAGE_META[location.pathname] ?? { title: '' };
  const isInsights = location.pathname === '/insights';
  const isTrends = location.pathname === '/trends';
  const isTransactions = location.pathname === '/transactions';
  const isReports = location.pathname === '/reports';

  // Opens the Create Account modal directly, skipping the Settings detour.
  const goAddAccount = () => setShowCreate(true);

  // The account selector is app-level, not per-page: it lives in the header's
  // title row (beside the privacy/notification controls) so it stays in one
  // place on every route instead of being repeated in each page's filter row.
  // Pages that can't aggregate (Transactions, Upload) narrow "All accounts"
  // down to a single account themselves.
  const accountSelector = (
    <AccountFilter
      accounts={accounts}
      value={selectedAccountId}
      onChange={setSelectedAccountId}
      onAdd={goAddAccount}
      align="right"
    />
  );

  // Row 2 now carries only the genuinely page-scoped filters; pages with none
  // (Overview, Merchants, Investments, …) leave it undefined so it isn't drawn.
  const filters = isInsights
    ? <InsightsFilters
          account={accounts.find(a => a.id === selectedAccountId)}
      range={insightRange}
      setRange={setInsightRange}
      groupBy={insightGroupBy}
      setGroupBy={setInsightGroupBy}
    />
    : isTrends
      ? <TrendsFilters
          account={accounts.find(a => a.id === selectedAccountId)}
        period={trendsPeriod}
        setPeriod={setTrendsPeriod}
        dateRange={trendsRange}
        setDateRange={setTrendsRange}
        isCreditCard={accounts.find(a => a.id === selectedAccountId)?.bankName === 'HDFCCreditCard'}
      />
      : isTransactions
        ? <TransactionsFilters
          account={accounts.find(a => a.id === selectedAccountId)}
          dateRange={transactionsRange}
          setDateRange={setTransactionsRange}
        />
        : isReports
          ? <ReportsFilters
            reportType={reportType}
            setReportType={setReportType}
            reportPeriod={reportPeriod}
            setReportPeriod={setReportPeriod}
          />
          : undefined;

  return (
    <div className="app app-fade">
      <Sidebar
        softwareUpdatesEnabled={softwareUpdatesEnabled}
        mobileOpen={mobileNavOpen}
        onMobileClose={() => setMobileNavOpen(false)}
      />

      <main className="main" style={{ '--assistant-dock-width': showAssistant ? dockWidth + 'px' : '0px' }}>
        <PageHeader
          title={meta.title}
          subtitle={meta.subtitle}
          accountSelector={['/group-expenses', '/gpay-activity'].includes(location.pathname) ? undefined : accountSelector}
          filters={pageHeader?.path === location.pathname ? pageHeader.filters : filters}
          onMenuToggle={() => setMobileNavOpen(v => !v)}
          actions={<>
            {canEditWorkspace(role) && (
              <button type="button" className="btn icon" onClick={() => setAssistantOpen(open => !open)}
                aria-expanded={showAssistant} aria-label={showAssistant ? "Close AI assistant" : "Open AI assistant"} title="AI assistant">
                <FiMessageSquare size={16} /><span className="hidden-mobile">Ask AI</span>
              </button>
            )}
            <button
              onClick={() => setSearchOpen(true)}
              className="btn icon search-trigger-btn"
              title="Global Smart Search (Ctrl+K)"
              aria-label="Search"
            >
              <FiSearch size={15} />
              <span className="hidden-mobile">Search</span>
              <kbd className="hidden-mobile" style={{ fontSize: '10px', background: 'var(--surface-2)', padding: '1px 5px', borderRadius: '4px', border: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>Ctrl K</kbd>
            </button>
            <button
              onClick={() => setGuideOpen(true)}
              className="btn icon hidden-mobile"
              style={{ borderRadius: '10px', width: '36px', padding: 0, color: 'var(--text-muted)', flexShrink: 0 }}
              title="How to use this app"
              aria-label="Open the getting-started guide"
            >
              <FiHelpCircle size={17} />
            </button>
            <PrivacyToggle masked={maskAmounts} onToggle={() => setMaskAmounts(m => !m)} />
            <NotificationBell onDockChange={setRemindersDock} accounts={accounts} />
          </>}
          onSettings={location.pathname === '/settings' ? undefined : goSettings}
        />
        {canEditWorkspace(role) && (
          <Suspense fallback={null}>
            <AssistantDrawer key={username} request={assistantRequest} onClose={() => setAssistantOpen(false)} dockWidth={dockWidth}
              width={viewportWidth < 480 ? 540 : assistantWidth}
              onWidthChange={viewportWidth >= 480 ? width => setPreferredAssistantWidth(Math.min(width, maxAssistantWidth)) : undefined}
              page={meta.title || 'Workspace'} path={location.pathname}
              account={accounts.find(account => account.id === selectedAccountId && typeof account.id === 'number')}
              masked={maskAmounts} />
          </Suspense>
        )}

        <Suspense fallback={null}>
        {searchOpen && <SearchModal
          isOpen={searchOpen}
          onClose={() => setSearchOpen(false)}
        />}

        {guideOpen && <OnboardingGuide
          open={guideOpen}
          onClose={closeGuide}
          hasAccounts={accounts.some(a => typeof a.id === 'number')}
          onAddAccount={() => setShowCreate(true)}
        />}
        </Suspense>

        <Modal
          open={showCreate}
          onClose={() => setShowCreate(false)}
          title="Add Account"
          subtitle="Link a bank account to start importing statements."
          width={560}
          zIndex="var(--z-modal-top)"
        >
          <CreateAccount
            onClose={() => {
              setShowCreate(false);
            }}
            onCreate={(data) => {
              const temp = {
                id: `temp-${Date.now()}`,
                accountHolderName: data.AccountHolderName,
                accountNumber: data.AccountNumber,
                maskedAccountNumber: '****' + (data.AccountNumber?.slice(-4) || ''),
                bankName: data.BankName,
              };
              setAccounts(prev => [temp, ...prev]);
              return api.post('/accounts', {
                AccountHolderName: data.AccountHolderName,
                AccountNumber: data.AccountNumber,
                BankName: data.BankName,
              }).then(res => {
                setAccounts(prev => prev.map(a => a.id === temp.id ? res.data : a));
                fetchAccounts();
              }).catch(err => {
                setAccounts(prev => prev.filter(a => a.id !== temp.id));
                throw err;
              });
            }}
          />
        </Modal>

        <section
          key={location.pathname}
          className={`content route-fade${dashboardPaths.has(location.pathname) ? ' dashboard-workspace' : ''}`}
          style={{
            marginRight: showAssistant && dockWidth ? dockWidth : ((typeof window !== 'undefined' && window.innerWidth > 1024) ? remindersDock : 0),
            transition: "margin-right 0.2s ease"
          }}
        >
          <RequestError error={accountsError} onRetry={fetchAccounts} />
          {accountsLoading && accounts.length === 0 ? <PageSkeleton variant="dashboard" label="Loading accounts…" /> :
          accountsError && accounts.length === 0 ? null :
          <Suspense fallback={<PageSkeleton variant="dashboard" label="Loading page…" />}><Outlet context={{
            accounts,
            setAccounts,
            openAddAccount: () => setShowCreate(true),
            onAccountCreated: fetchAccounts,
            openSettings: goSettings,
            registerAssistantSelection,
            insightRange,
            insightGroupBy,
            trendsPeriod,
            trendsRange,
            transactionsRange,
            reportType,
            reportPeriod,
            setPageHeader,
          }} /></Suspense>}
        </section>
      </main>
    </div>
  );
}
