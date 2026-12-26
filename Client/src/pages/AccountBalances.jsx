import { useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import {
  FiAlertCircle,
  FiArrowRight,
  FiBriefcase,
  FiChevronRight,
  FiClock,
  FiCreditCard,
  FiGrid,
  FiList,
  FiPlus,
  FiSettings,
  FiShield,
  FiTrendingDown,
  FiTrendingUp,
} from 'react-icons/fi';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAccount } from '../context/useAccount';
import { usePrivacy } from '../context/usePrivacy';
import { ALL_ACCOUNTS } from '../components/AccountFilter';
import { DashboardSection } from '../components/DashboardSection';
import {
  currencyFormatter as moneyCompact,
  currencyFormatterFull as money,
  maskName,
} from '../utils/format';
import { dayLabel } from '../utils/dashboardDates';
import { isCreditCard } from '../utils/cardBilling';
import './AccountBalances.css';

const ASSET_PALETTE = ['#10b981', '#0d9488', '#3b82f6', '#4f46e5', '#06b6d4'];
const DEBT_PALETTE = ['#ef4444', '#f97316', '#ec4899'];

const bankDisplayName = (account) =>
  isCreditCard(account) ? 'HDFC' : (account.bankName || 'Account');

const last4 = (account) => {
  const raw = account.maskedAccountNumber || account.accountNumber || '';
  const digits = raw.replace(/[^0-9]/g, '');
  return digits ? digits.slice(-4) : raw.slice(-4) || '••••';
};

const accountLabel = (account) => `${bankDisplayName(account)} ${last4(account)}`;

const bankMonogram = (account) => {
  const name = bankDisplayName(account);
  if (isCreditCard(account)) return 'CC';
  const clean = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return clean.slice(0, 4) || 'BK';
};

const avatarTone = (account) => {
  if (isCreditCard(account)) return 'card';
  const key = String(account.bankName || '').toLowerCase();
  if (key.includes('hdfc')) return 'hdfc';
  if (key.includes('iob')) return 'iob';
  if (key.includes('sbi')) return 'sbi';
  return 'default';
};

const daysSince = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  return Math.max(0, Math.round((midnight(now) - midnight(d)) / 86400000));
};

const relativeAge = (days) => {
  if (days == null) return null;
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  return `${months}mo ago`;
};

const freshnessState = (days) => {
  if (days == null) return null;
  if (days <= 30) return { label: 'Recent', cls: 'bal-freshness--fresh' };
  if (days <= 60) return { label: 'Aging', cls: 'bal-freshness--aging' };
  return { label: 'Stale', cls: 'bal-freshness--stale' };
};

const compactInrAxis = (value) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(1)}Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(0)}k`;
  return `${sign}₹${abs}`;
};

const fmtPct = (ratio) => `${(Math.max(0, ratio) * 100).toFixed(ratio > 0 && ratio < 0.01 ? 1 : 1)}%`;

function BalanceTooltip({ active, payload, maskAmounts }) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  return (
    <div className="bal-tooltip">
      <div className="bal-tooltip-title">{item.name}</div>
      <div className="bal-tooltip-row">
        <span>{item.isCard ? 'Outstanding' : 'Balance'}</span>
        <strong>{maskAmounts ? '₹••••' : money.format(item.rawBalance)}</strong>
      </div>
      <div className="bal-tooltip-row">
        <span>Share of {item.isCard ? 'card debt' : 'bank balances'}</span>
        <strong>{item.shareLabel}</strong>
      </div>
    </div>
  );
}

export default function AccountBalances() {
  const { accounts = [], openAddAccount } = useOutletContext();
  const { selectedAccountId } = useAccount();
  const { maskAmounts } = usePrivacy();
  const navigate = useNavigate();

  const [typeFilter, setTypeFilter] = useState('all'); // all | bank | card
  const [sortBy, setSortBy] = useState('balance-desc');
  const [viewMode, setViewMode] = useState('table'); // table | cards

  const scoped = useMemo(
    () => accounts.filter((a) => selectedAccountId === ALL_ACCOUNTS || a.id === selectedAccountId),
    [accounts, selectedAccountId],
  );

  const banks = useMemo(() => scoped.filter((a) => !isCreditCard(a)), [scoped]);
  const cards = useMemo(() => scoped.filter((a) => isCreditCard(a)), [scoped]);
  const known = useMemo(() => scoped.filter((a) => a.balance != null), [scoped]);
  const knownBanks = useMemo(() => banks.filter((a) => a.balance != null), [banks]);
  const knownCards = useMemo(() => cards.filter((a) => a.balance != null), [cards]);

  const sumBalances = (rows) => rows.reduce((total, a) => total + (Number(a.balance) || 0), 0);
  const bankTotal = useMemo(() => sumBalances(banks), [banks]);
  const cardTotal = useMemo(() => sumBalances(cards), [cards]);
  const netBalance = bankTotal - cardTotal;
  const grossVolume = Math.max(0, bankTotal) + Math.max(0, cardTotal);

  const liquidRatio = grossVolume > 0 ? Math.max(0, bankTotal) / grossVolume : 1;
  const debtToCash = bankTotal > 0 ? Math.max(0, cardTotal) / bankTotal : null;

  // Deduplicate shared credit limits so cards sharing a limit don't double-count.
  const totalCreditLimit = useMemo(() => {
    const seenRootIds = new Set();
    let total = 0;
    for (const card of cards) {
      const rootId = card.sharedLimitAccountId ?? card.id;
      if (seenRootIds.has(rootId)) continue;
      const rootCard = card.sharedLimitAccountId
        ? accounts.find((a) => a.id === card.sharedLimitAccountId) ?? card
        : card;
      const limit = Number(rootCard?.creditLimit);
      if (limit > 0) {
        total += limit;
        seenRootIds.add(rootId);
      }
    }
    return total > 0 ? total : null;
  }, [cards, accounts]);

  const cardUtilization = totalCreditLimit ? Math.max(0, cardTotal) / totalCreditLimit : null;

  const topBank = useMemo(() => {
    if (!knownBanks.length) return null;
    return [...knownBanks].sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0))[0];
  }, [knownBanks]);

  const latestAccount = useMemo(() => {
    const withDate = scoped.filter((a) => a.lastTransaction?.date);
    if (!withDate.length) return null;
    return [...withDate].sort(
      (a, b) => new Date(b.lastTransaction.date) - new Date(a.lastTransaction.date),
    )[0];
  }, [scoped]);

  const staleCount = useMemo(
    () => scoped.filter((a) => {
      const age = daysSince(a.lastTransaction?.date);
      return age != null && age > 30;
    }).length,
    [scoped],
  );

  // Composition chart data (bars show share % when privacy masking is enabled).
  const chartData = useMemo(() => {
    let bankIdx = 0;
    let cardIdx = 0;
    const positiveBankSum = knownBanks.reduce((t, a) => t + Math.max(0, Number(a.balance) || 0), 0);
    const positiveCardSum = knownCards.reduce((t, a) => t + Math.max(0, Number(a.balance) || 0), 0);

    return known
      .map((a) => {
        const card = isCreditCard(a);
        const bal = Number(a.balance) || 0;
        const absBal = Math.abs(bal);
        const groupSum = card ? positiveCardSum : positiveBankSum;
        const share = groupSum > 0 ? Math.max(0, bal) / groupSum : 0;
        const totalShare = grossVolume > 0 ? absBal / grossVolume : 0;
        const color = card
          ? DEBT_PALETTE[cardIdx++ % DEBT_PALETTE.length]
          : ASSET_PALETTE[bankIdx++ % ASSET_PALETTE.length];
        return {
          id: a.id,
          name: accountLabel(a),
          isCard: card,
          rawBalance: bal,
          plotValue: maskAmounts ? Number((totalShare * 100).toFixed(1)) : absBal,
          share,
          totalShare,
          shareLabel: fmtPct(share),
          color,
        };
      })
      .sort((a, b) => b.plotValue - a.plotValue);
  }, [known, knownBanks, knownCards, grossVolume, maskAmounts]);

  const visibleAccounts = useMemo(() => {
    const filtered = scoped.filter((a) => {
      if (typeFilter === 'bank') return !isCreditCard(a);
      if (typeFilter === 'card') return isCreditCard(a);
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === 'balance-desc') return (b.balance ?? -Infinity) - (a.balance ?? -Infinity);
      if (sortBy === 'balance-asc') return (a.balance ?? Infinity) - (b.balance ?? Infinity);
      if (sortBy === 'recent') {
        const da = a.lastTransaction?.date ? new Date(a.lastTransaction.date).getTime() : 0;
        const db = b.lastTransaction?.date ? new Date(b.lastTransaction.date).getTime() : 0;
        return db - da;
      }
      return accountLabel(a).localeCompare(accountLabel(b));
    });
  }, [scoped, typeFilter, sortBy]);

  const visibleNet = useMemo(() => {
    const hasKnown = visibleAccounts.some((a) => a.balance != null);
    if (!hasKnown) return null;
    if (typeFilter === 'bank') return sumBalances(visibleAccounts);
    if (typeFilter === 'card') return sumBalances(visibleAccounts);
    return sumBalances(visibleAccounts.filter((a) => !isCreditCard(a)))
      - sumBalances(visibleAccounts.filter((a) => isCreditCard(a)));
  }, [visibleAccounts, typeFilter]);

  const getShareMeta = (account) => {
    const card = isCreditCard(account);
    const bal = account.balance == null ? null : Number(account.balance);
    if (bal == null) return { label: 'No balance', pct: 0, tone: 'indigo', valueText: '—' };

    if (card) {
      const limitOwner = account.sharedLimitAccountId
        ? accounts.find((a) => a.id === account.sharedLimitAccountId) ?? account
        : account;
      const limit = Number(limitOwner?.creditLimit);
      if (limit > 0) {
        const ratio = Math.max(0, bal) / limit;
        return {
          label: 'Limit used',
          pct: Math.min(100, ratio * 100),
          tone: ratio >= 0.7 ? 'debt' : ratio >= 0.3 ? 'warn' : 'asset',
          valueText: fmtPct(ratio),
        };
      }
      const share = cardTotal > 0 ? Math.max(0, bal) / cardTotal : 0;
      return {
        label: 'Card debt share',
        pct: Math.min(100, share * 100),
        tone: 'debt',
        valueText: fmtPct(share),
      };
    }

    const share = bankTotal > 0 ? Math.max(0, bal) / bankTotal : 0;
    return {
      label: 'Bank balance share',
      pct: Math.min(100, share * 100),
      tone: 'asset',
      valueText: fmtPct(share),
    };
  };

  const chartHeight = Math.max(180, chartData.length * 42 + 24);
  const netPositive = netBalance >= 0;

  return (
    <DashboardSection
      title="Balances"
      description="Balances from the latest imported statements for your selected accounts."
      showHeading={false}
    >
      <div className="bal-page">
        {/* ── KPI Strip ──────────────────────────────────────────────── */}
        <div className="bal-kpi-grid">
          {/* Primary Hero: Net Balance */}
          <article className="bal-kpi bal-kpi--hero">
            <div className="bal-kpi-top">
              <div className="bal-kpi-label-wrap">
                <span className="bal-kpi-icon" aria-hidden="true">
                  <FiShield size={17} />
                </span>
                <span className="bal-kpi-label">Net balance</span>
              </div>
              {known.length > 0 && grossVolume > 0 && (
                <span
                  className={`bal-kpi-pill ${netPositive ? 'bal-kpi-pill--hero' : 'bal-kpi-pill--hero-neg'}`}
                >
                  {netPositive ? `${fmtPct(liquidRatio)} assets` : 'Net owed'}
                </span>
              )}
            </div>

            <p className={`bal-kpi-value ${known.length ? (netPositive ? 'is-positive' : 'is-negative') : ''}`}>
              {known.length ? money.format(netBalance) : '—'}
            </p>

            <div className="bal-kpi-foot">
              <div className="bal-meter" aria-hidden="true">
                {grossVolume > 0 && (
                  <>
                    <div
                      className="bal-meter-fill bal-meter-fill--asset"
                      style={{ width: `${(Math.max(0, bankTotal) / grossVolume) * 100}%`, borderRadius: 0 }}
                    />
                    <div
                      className="bal-meter-fill bal-meter-fill--debt"
                      style={{ width: `${(Math.max(0, cardTotal) / grossVolume) * 100}%`, borderRadius: 0 }}
                    />
                  </>
                )}
              </div>
              <p className="bal-kpi-sub">
                <span>Bank balances minus card debt</span>
                <span><strong>{known.length}</strong> of {scoped.length} tracked</span>
              </p>
            </div>
          </article>

          {/* Bank Assets */}
          <article className="bal-kpi bal-kpi--assets">
            <div className="bal-kpi-top">
              <div className="bal-kpi-label-wrap">
                <span className="bal-kpi-icon" aria-hidden="true">
                  <FiBriefcase size={16} />
                </span>
                <span className="bal-kpi-label">Money in bank accounts</span>
              </div>
              <span className="bal-kpi-pill bal-kpi-pill--assets">
                {knownBanks.length}/{banks.length} accounts
              </span>
            </div>

            <p className="bal-kpi-value">
              {knownBanks.length ? money.format(bankTotal) : '—'}
            </p>

            <div className="bal-kpi-foot">
              <div className="bal-meter" aria-hidden="true">
                <div
                  className="bal-meter-fill bal-meter-fill--asset"
                  style={{ width: `${grossVolume > 0 ? (Math.max(0, bankTotal) / grossVolume) * 100 : 0}%` }}
                />
              </div>
              <p className="bal-kpi-sub">
                {topBank ? (
                  <>
                    <span>Top: <strong>{accountLabel(topBank)}</strong></span>
                    <span>{bankTotal > 0 ? fmtPct(Math.max(0, topBank.balance ?? 0) / bankTotal) : '0%'}</span>
                  </>
                ) : (
                  <span>No bank accounts selected</span>
                )}
              </p>
            </div>
          </article>

          {/* Credit Card Debt */}
          <article className="bal-kpi bal-kpi--debt">
            <div className="bal-kpi-top">
              <div className="bal-kpi-label-wrap">
                <span className="bal-kpi-icon" aria-hidden="true">
                  <FiCreditCard size={16} />
                </span>
                <span className="bal-kpi-label">Outstanding on cards</span>
              </div>
              <span className="bal-kpi-pill bal-kpi-pill--debt">
                {knownCards.length}/{cards.length} cards
              </span>
            </div>

            <p className="bal-kpi-value">
              {knownCards.length ? money.format(cardTotal) : '—'}
            </p>

            <div className="bal-kpi-foot">
              <div className="bal-meter" aria-hidden="true">
                <div
                  className={`bal-meter-fill ${
                    cardUtilization != null && cardUtilization < 0.3
                      ? 'bal-meter-fill--asset'
                      : cardUtilization != null && cardUtilization < 0.7
                        ? 'bal-meter-fill--warn'
                        : 'bal-meter-fill--debt'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      cardUtilization != null
                        ? cardUtilization * 100
                        : debtToCash != null
                          ? debtToCash * 100
                          : 0,
                    )}%`,
                  }}
                />
              </div>
              <p className="bal-kpi-sub">
                {cardUtilization != null ? (
                  <>
                    <span>Credit utilization</span>
                    <span><strong>{fmtPct(cardUtilization)}</strong> of {moneyCompact.format(totalCreditLimit)}</span>
                  </>
                ) : cards.length > 0 && debtToCash != null ? (
                  <>
                    <span>Debt-to-bank ratio</span>
                    <span><strong>{fmtPct(debtToCash)}</strong> of bank balance</span>
                  </>
                ) : (
                  <span>{cards.length ? 'No balance data available' : 'No credit cards selected'}</span>
                )}
              </p>
            </div>
          </article>
        </div>

        {/* ── Insights Row: Chart + Snapshot ─────────────────────────── */}
        {scoped.length > 0 && (
          <div className="bal-insights-grid">
            {/* Balance Distribution Chart */}
            <section className="bal-panel" aria-label="Balance distribution">
              <div className="bal-panel-header">
                <div className="bal-panel-title-wrap">
                  <h2 className="bal-panel-title">Balance distribution</h2>
                  <p className="bal-panel-sub">
                    {maskAmounts
                      ? 'Proportional share across selected accounts (amounts hidden)'
                      : 'Compare balances across bank accounts and credit cards'}
                  </p>
                </div>
                <div className="bal-comp-legend">
                  <span className="bal-comp-legend-item">
                    <i className="bal-dot" style={{ background: '#10b981' }} />
                    Banks <strong>{grossVolume > 0 ? fmtPct(Math.max(0, bankTotal) / grossVolume) : '0%'}</strong>
                  </span>
                  <span className="bal-comp-legend-item">
                    <i className="bal-dot" style={{ background: '#ef4444' }} />
                    Cards <strong>{grossVolume > 0 ? fmtPct(Math.max(0, cardTotal) / grossVolume) : '0%'}</strong>
                  </span>
                </div>
              </div>

              {chartData.length > 0 ? (
                <>
                  <div className="bal-comp-bar" aria-hidden="true">
                    {chartData.map((d) => (
                      <div
                        key={d.id}
                        className="bal-comp-seg"
                        style={{
                          width: `${Math.max(0, d.totalShare * 100)}%`,
                          background: d.color,
                        }}
                        title={`${d.name}: ${fmtPct(d.totalShare)}`}
                      />
                    ))}
                  </div>

                  <div className="bal-chart-wrap" style={{ height: chartHeight }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={chartData}
                        layout="vertical"
                        margin={{ top: 4, right: 20, left: 4, bottom: 0 }}
                      >
                        <CartesianGrid horizontal={false} stroke="var(--border-subtle)" strokeDasharray="3 4" />
                        <XAxis
                          type="number"
                          axisLine={false}
                          tickLine={false}
                          tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                          tickFormatter={maskAmounts ? (v) => `${v}%` : compactInrAxis}
                        />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={96}
                          axisLine={false}
                          tickLine={false}
                          tick={{ fontSize: 12, fill: 'var(--text-main)', fontWeight: 600 }}
                        />
                        <Tooltip
                          cursor={{ fill: 'var(--surface-2)' }}
                          content={<BalanceTooltip maskAmounts={maskAmounts} />}
                        />
                        <Bar dataKey="plotValue" radius={[0, 7, 7, 0]} maxBarSize={26}>
                          {chartData.map((entry) => (
                            <Cell key={entry.id} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </>
              ) : (
                <div className="bal-empty">
                  <span className="bal-empty-icon"><FiBriefcase size={20} /></span>
                  <h3>No balance figures yet</h3>
                  <p>Import a bank or credit card statement to visualize account balances here.</p>
                </div>
              )}
            </section>

            {/* Account Health & Quick Actions */}
            <section className="bal-panel" aria-label="Account snapshot">
              <div className="bal-panel-header">
                <div className="bal-panel-title-wrap">
                  <h2 className="bal-panel-title">Snapshot &amp; freshness</h2>
                  <p className="bal-panel-sub">Quick summary of your current statement coverage</p>
                </div>
              </div>

              <div className="bal-health-list">
                <div className="bal-health-item">
                  <div className="bal-health-item-left">
                    <span className={`bal-health-icon ${netPositive ? 'is-good' : 'is-bad'}`}>
                      {netPositive ? <FiTrendingUp size={15} /> : <FiTrendingDown size={15} />}
                    </span>
                    <div className="bal-health-meta">
                      <span className="bal-health-label">
                        {totalCreditLimit ? 'Available credit' : 'Cash coverage'}
                      </span>
                      <span className="bal-health-hint">
                        {totalCreditLimit
                          ? 'Remaining across card limits'
                          : 'Bank balance vs card debt'}
                      </span>
                    </div>
                  </div>
                  <span className="bal-health-value">
                    {totalCreditLimit
                      ? moneyCompact.format(Math.max(0, totalCreditLimit - cardTotal))
                      : cardTotal > 0
                        ? `${(bankTotal / cardTotal).toFixed(1)}×`
                        : 'Debt-free'}
                  </span>
                </div>

                <div className="bal-health-item">
                  <div className="bal-health-item-left">
                    <span className="bal-health-icon">
                      <FiClock size={15} />
                    </span>
                    <div className="bal-health-meta">
                      <span className="bal-health-label">Most recent update</span>
                      <span className="bal-health-hint">
                        {latestAccount ? accountLabel(latestAccount) : 'No transactions yet'}
                      </span>
                    </div>
                  </div>
                  <span className="bal-health-value">
                    {latestAccount?.lastTransaction?.date
                      ? dayLabel(latestAccount.lastTransaction.date)
                      : '—'}
                  </span>
                </div>

                <div className="bal-health-item">
                  <div className="bal-health-item-left">
                    <span className={`bal-health-icon ${staleCount > 0 ? 'is-warn' : 'is-good'}`}>
                      {staleCount > 0 ? <FiAlertCircle size={15} /> : <FiShield size={15} />}
                    </span>
                    <div className="bal-health-meta">
                      <span className="bal-health-label">Statement freshness</span>
                      <span className="bal-health-hint">
                        {staleCount > 0
                          ? `${staleCount} account${staleCount === 1 ? '' : 's'} older than 30 days`
                          : 'All accounts updated within 30 days'}
                      </span>
                    </div>
                  </div>
                  <span className="bal-health-value">
                    {scoped.length - staleCount}/{scoped.length} fresh
                  </span>
                </div>
              </div>

              <div className="bal-quick-actions">
                <Link to="/transactions" className="bal-action-btn bal-action-btn--primary">
                  Transactions <FiArrowRight size={13} />
                </Link>
                <Link to="/settings?tab=accounts" className="bal-action-btn">
                  <FiSettings size={13} /> Manage accounts
                </Link>
                {openAddAccount && (
                  <button type="button" className="bal-action-btn" onClick={openAddAccount}>
                    <FiPlus size={14} /> Add account
                  </button>
                )}
              </div>
            </section>
          </div>
        )}

        {/* ── Accounts Breakdown Panel ───────────────────────────────── */}
        <section className="bal-panel" aria-label="Balance by account">
          <div className="bal-panel-header">
            <div className="bal-panel-title-wrap">
              <h2 className="bal-panel-title">Balance by account</h2>
              <p className="bal-panel-sub">
                Select any account to inspect its imported transactions and cash flow
              </p>
            </div>
          </div>

          {known.length < scoped.length && (
            <div className="bal-note-banner" role="note">
              <FiAlertCircle size={15} />
              <span>
                {scoped.length - known.length} account{scoped.length - known.length === 1 ? '' : 's'} without an available balance are excluded from the summary totals.
              </span>
            </div>
          )}

          {scoped.length > 0 && (
            <div className="bal-toolbar">
              <div className="bal-tabs" role="tablist" aria-label="Filter accounts by type">
                {[
                  { id: 'all', label: 'All', count: scoped.length },
                  { id: 'bank', label: 'Bank accounts', count: banks.length },
                  { id: 'card', label: 'Credit cards', count: cards.length },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={typeFilter === tab.id}
                    className={`bal-tab${typeFilter === tab.id ? ' is-active' : ''}`}
                    onClick={() => setTypeFilter(tab.id)}
                  >
                    {tab.label}
                    <span className="bal-tab-count">{tab.count}</span>
                  </button>
                ))}
              </div>

              <div className="bal-controls-right">
                <select
                  className="bal-sort-select"
                  aria-label="Sort accounts"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                >
                  <option value="balance-desc">Sort: Highest balance</option>
                  <option value="balance-asc">Sort: Lowest balance</option>
                  <option value="recent">Sort: Latest activity</option>
                  <option value="name">Sort: Account name</option>
                </select>

                <div className="bal-view-toggle" role="group" aria-label="Display layout">
                  <button
                    type="button"
                    className={`bal-view-btn${viewMode === 'table' ? ' is-active' : ''}`}
                    aria-label="Table view"
                    aria-pressed={viewMode === 'table'}
                    onClick={() => setViewMode('table')}
                    title="Table view"
                  >
                    <FiList size={15} />
                  </button>
                  <button
                    type="button"
                    className={`bal-view-btn${viewMode === 'cards' ? ' is-active' : ''}`}
                    aria-label="Card grid view"
                    aria-pressed={viewMode === 'cards'}
                    onClick={() => setViewMode('cards')}
                    title="Card view"
                  >
                    <FiGrid size={15} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {scoped.length === 0 ? (
            <div className="bal-empty">
              <span className="bal-empty-icon"><FiBriefcase size={20} /></span>
              <h3>No accounts in this selection</h3>
              <p>Add a bank account or credit card, or switch the account filter at the top of the page.</p>
              {openAddAccount && (
                <button type="button" className="bal-action-btn bal-action-btn--primary" onClick={openAddAccount}>
                  <FiPlus size={14} /> Add account
                </button>
              )}
            </div>
          ) : visibleAccounts.length === 0 ? (
            <div className="bal-empty">
              <span className="bal-empty-icon"><FiCreditCard size={20} /></span>
              <h3>No {typeFilter === 'card' ? 'credit cards' : 'bank accounts'} match this filter</h3>
              <p>Switch back to all account types to view everything in your current selection.</p>
              <button type="button" className="bal-action-btn" onClick={() => setTypeFilter('all')}>
                Show all accounts
              </button>
            </div>
          ) : viewMode === 'table' ? (
            <div className="bal-table-wrap" role="region" aria-label="Balances by account" tabIndex={0}>
              <table className="bal-table">
                <thead>
                  <tr>
                    <th scope="col">Account</th>
                    <th scope="col">Type</th>
                    <th scope="col">Latest activity</th>
                    <th scope="col">Share / limit</th>
                    <th scope="col" className="bal-col-num">Balance</th>
                    <th scope="col" aria-label="Open transactions" />
                  </tr>
                </thead>
                <tbody>
                  {visibleAccounts.map((account) => {
                    const card = isCreditCard(account);
                    const ageDays = daysSince(account.lastTransaction?.date);
                    const freshness = freshnessState(ageDays);
                    const share = getShareMeta(account);
                    const lastAmt = account.lastTransaction?.amount;
                    const holder = account.accountHolderName ? maskName(account.accountHolderName) : null;
                    const txnDesc = account.lastTransaction?.description
                      ? maskName(account.lastTransaction.description)
                      : null;

                    return (
                      <tr
                        key={account.id}
                        onClick={() => navigate(`/transactions?accountId=${account.id}`)}
                      >
                        <td>
                          <div className="bal-acc-cell">
                            <span className={`bal-avatar bal-avatar--${avatarTone(account)}`} aria-hidden="true">
                              {bankMonogram(account)}
                            </span>
                            <div className="bal-acc-info">
                              <Link
                                to={`/transactions?accountId=${account.id}`}
                                className="bal-acc-name"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {accountLabel(account)}
                              </Link>
                              <span className="bal-acc-meta">
                                {holder || (card ? 'Credit card account' : 'Bank account')}
                                {account.statementDay ? ` · Bill day ${account.statementDay}` : ''}
                              </span>
                            </div>
                          </div>
                        </td>

                        <td>
                          <span className={`bal-type-pill ${card ? 'bal-type-pill--card' : 'bal-type-pill--bank'}`}>
                            {card ? <FiCreditCard size={12} /> : <FiBriefcase size={12} />}
                            {card ? 'Credit card' : 'Bank account'}
                          </span>
                        </td>

                        <td>
                          {account.lastTransaction?.date ? (
                            <div className="bal-activity-cell">
                              <span className="bal-activity-desc" title={txnDesc || undefined}>
                                {txnDesc || dayLabel(account.lastTransaction.date)}
                              </span>
                              <span className="bal-activity-sub">
                                <span>{dayLabel(account.lastTransaction.date)}</span>
                                {freshness && (
                                  <span className={`bal-freshness ${freshness.cls}`}>
                                    {relativeAge(ageDays)}
                                  </span>
                                )}
                                {lastAmt != null && !maskAmounts && (
                                  <span className={lastAmt >= 0 ? 'bal-delta-pos' : 'bal-delta-neg'}>
                                    {lastAmt >= 0 ? '+' : ''}{moneyCompact.format(lastAmt)}
                                  </span>
                                )}
                              </span>
                            </div>
                          ) : (
                            <span className="bal-acc-meta">No transactions</span>
                          )}
                        </td>

                        <td>
                          <div className="bal-share-cell">
                            <div className="bal-share-top">
                              <span>{share.label}</span>
                              <strong>{share.valueText}</strong>
                            </div>
                            <div className="bal-meter" aria-hidden="true">
                              <div
                                className={`bal-meter-fill bal-meter-fill--${share.tone}`}
                                style={{ width: `${share.pct}%` }}
                              />
                            </div>
                          </div>
                        </td>

                        <td className="bal-col-num">
                          {account.balance == null ? (
                            <span className="bal-unavailable-pill">Unavailable</span>
                          ) : (
                            <>
                              <span
                                className={`bal-amount ${
                                  card
                                    ? 'bal-amount--card'
                                    : account.balance < 0
                                      ? 'bal-amount--neg'
                                      : 'bal-amount--bank'
                                }`}
                              >
                                {money.format(account.balance)}
                              </span>
                              <span className="bal-amount-sub">
                                {card ? 'Outstanding' : 'Available'}
                              </span>
                            </>
                          )}
                        </td>

                        <td className="bal-col-num">
                          <Link
                            to={`/transactions?accountId=${account.id}`}
                            className="bal-row-link"
                            aria-label={`View transactions for ${accountLabel(account)}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <FiChevronRight size={16} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {visibleNet != null && (
                  <tfoot>
                    <tr>
                      <td colSpan={4}>
                        {typeFilter === 'all'
                          ? `Net across ${visibleAccounts.length} accounts (banks minus cards)`
                          : typeFilter === 'bank'
                            ? `Total across ${visibleAccounts.length} bank accounts`
                            : `Total outstanding across ${visibleAccounts.length} credit cards`}
                      </td>
                      <td className="bal-col-num">
                        <span className={typeFilter === 'card' ? 'bal-amount--card' : ''}>
                          {money.format(visibleNet)}
                        </span>
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          ) : (
            <div className="bal-cards-grid">
              {visibleAccounts.map((account) => {
                const card = isCreditCard(account);
                const ageDays = daysSince(account.lastTransaction?.date);
                const freshness = freshnessState(ageDays);
                const share = getShareMeta(account);
                const holder = account.accountHolderName ? maskName(account.accountHolderName) : null;

                return (
                  <Link
                    key={account.id}
                    to={`/transactions?accountId=${account.id}`}
                    className="bal-acc-card"
                  >
                    <div className="bal-acc-card-head">
                      <div className="bal-acc-cell" style={{ minWidth: 0 }}>
                        <span className={`bal-avatar bal-avatar--${avatarTone(account)}`} aria-hidden="true">
                          {bankMonogram(account)}
                        </span>
                        <div className="bal-acc-info">
                          <span className="bal-acc-name">{accountLabel(account)}</span>
                          <span className="bal-acc-meta">
                            {holder || (card ? 'Credit card' : 'Bank account')}
                          </span>
                        </div>
                      </div>
                      <span className={`bal-type-pill ${card ? 'bal-type-pill--card' : 'bal-type-pill--bank'}`}>
                        {card ? 'Card' : 'Bank'}
                      </span>
                    </div>

                    <div className="bal-acc-card-balance">
                      <span className="bal-acc-card-bal-label">
                        {card ? 'Outstanding balance' : 'Latest balance'}
                      </span>
                      {account.balance == null ? (
                        <span className="bal-unavailable-pill" style={{ width: 'fit-content' }}>Unavailable</span>
                      ) : (
                        <span className={`bal-acc-card-bal-value${card ? ' is-card' : ''}`}>
                          {money.format(account.balance)}
                        </span>
                      )}
                    </div>

                    <div className="bal-share-cell" style={{ maxWidth: 'none' }}>
                      <div className="bal-share-top">
                        <span>{share.label}</span>
                        <strong>{share.valueText}</strong>
                      </div>
                      <div className="bal-meter" aria-hidden="true">
                        <div
                          className={`bal-meter-fill bal-meter-fill--${share.tone}`}
                          style={{ width: `${share.pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="bal-acc-card-foot">
                      <span className="bal-activity-sub">
                        {account.lastTransaction?.date ? (
                          <>
                            {dayLabel(account.lastTransaction.date)}
                            {freshness && (
                              <span className={`bal-freshness ${freshness.cls}`}>
                                {relativeAge(ageDays)}
                              </span>
                            )}
                          </>
                        ) : (
                          'No transactions'
                        )}
                      </span>
                      <span className="bal-acc-card-cta">
                        Transactions <FiChevronRight size={14} />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </DashboardSection>
  );
}
