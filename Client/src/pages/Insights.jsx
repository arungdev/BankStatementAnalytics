import usePagePreference from '../hooks/usePagePreference';
import { preferenceValidators } from '../utils/viewPreferences';
import PaginatedTable from '../components/PaginatedTable';
import { useState, useCallback, useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useAccount } from '../context/useAccount';
import { ALL_ACCOUNTS } from '../components/AccountFilter';
import useAsyncResource from '../hooks/useAsyncResource';
import RequestError from '../components/RequestError';
import api from '../api/client';
import usePagedRows from '../hooks/usePagedRows';
import PagedRowsControls from '../components/PagedRowsControls';
import TablePageTransition from '../components/TablePageTransition';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell,
} from 'recharts';


import StatCard from '../components/StatCard';
import { Avatar, Drawer, EmptyState, useTheme } from "@common/client";
import { FiDownload } from "react-icons/fi";
import { getToken } from "../theme/chartTheme";
import { currencyFormatter as fmt, currencyFormatterFull as fmtFull, isAmountMasked, MASKED_AMOUNT, maskName } from '../utils/format';

/* ─── Design tokens — mapped to the global CSS variable system. DOM inline
 * styles consume var() directly; recharts SVG colors can't, so they're
 * resolved via getToken() into `chartC`/`palette` inside the component. */
const T = {
  indigo:     'var(--primary)',
  indigoDim:  'var(--primary-light)',
  indigoSoft: 'var(--stat-tile-label)',
  surface:    'var(--surface)',
  surface2:   'var(--surface-2)',
  bg:         'var(--bg)',
  border:     'var(--border-color)',
  borderSub:  'var(--border-subtle)',
  text:       'var(--text-main)',
  muted:      'var(--text-muted)',
  faint:      'var(--text-faint)',
  red:        'var(--danger)',
  greenSoft:  '#6ee7b7',
};

const GROUP_TABS = [
  { key: 'byCategory', label: 'Categories', singular: 'Category' },
  { key: 'byMerchant', label: 'Merchants',  singular: 'Merchant'  },
  { key: 'byTag',      label: 'Tags',       singular: 'Tag'       },
  { key: 'byForex',    label: 'Forex / Intl', singular: 'Currency' },
];

const fmtK = v => isAmountMasked()
  ? MASKED_AMOUNT
  : v >= 100000
  ? `₹${(v / 100000).toFixed(1)}L`
  : v >= 1000
  ? `₹${(v / 1000).toFixed(0)}k`
  : `₹${v}`;

const fmtDate = (d) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt)) return d;
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const toISODate = (d) => d ? d.toISOString().split('T')[0] : null;

/* ─── Custom bar-chart tooltip — theme-aware popover ─── */
const ChartTooltip = ({ active, payload, nameFormatter }) => {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const shownName = nameFormatter ? nameFormatter(d.name) : d.name;
  return (
    <div style={{
      background: 'var(--surface)', borderRadius: '10px',
      border: '1px solid var(--border-color)',
      padding: '10px 14px', boxShadow: 'var(--shadow-lg)',
    }}>
      <p style={{ margin: 0, fontWeight: 700, color: 'var(--text-main)', fontSize: '13px' }}>{shownName}</p>
      <p className="tnum" style={{ margin: '4px 0 0', color: 'var(--primary)', fontWeight: 800, fontSize: '14px' }}>{fmt.format(d.total)}</p>
      {d.count != null && (
        <p style={{ margin: '2px 0 0', color: 'var(--text-muted)', fontSize: '11px' }}>{d.count} transactions</p>
      )}
      <p style={{ margin: '6px 0 0', color: 'var(--text-faint)', fontSize: '10px' }}>Click to view transactions</p>
    </div>
  );
};

/* ─── InsightsFilters — rendered in PageHeader's filter row ────────────── */


/* Module scope, not inside Insights: a component declared during render gets a fresh
   identity every render, so React unmounts and remounts the whole skeleton subtree
   (restarting the shimmer) instead of updating it. Same definition as Overview.jsx. */
const Skeleton = ({ w = '100%', h = 16, r = 6 }) => (
  <div style={{
    width: w, height: h, borderRadius: r,
    background: 'linear-gradient(90deg, var(--gray-100) 25%, var(--gray-200) 50%, var(--gray-100) 75%)',
    backgroundSize: '200% 100%',
    animation: 'shimmer 1.4s infinite',
  }} />
);

/* ─── Main Component ────────────────────────────────────────────────────── */
export default function Insights() {
  const {
    accounts:     accounts = [],
    insightRange: range     = { start: null, end: null },
    insightGroupBy: groupBy = 'byCategory',
  } = useOutletContext() ?? {};
  const { selectedAccountId } = useAccount();
  const { theme } = useTheme();

  const [trayRequested, setTrayOpen]         = useState(false);
  const [drawerWidth, setDrawerWidth]   = usePagePreference('insights', 'drawerWidth', 400, { validate: preferenceValidators.width });
  const [selectedItem, setSelectedItem] = useState(null);
  const [txUrl, setTxUrl] = useState(null);
  const [trayScope, setTrayScope] = useState(null);

  // Resolved chart colors (recharts SVG can't read CSS var()). Recomputed on
  // theme flip; `palette` is the categorical series color set.
  const palette = useMemo(
    () => [1, 2, 3, 4, 5, 6, 7, 8].map((i) => getToken(`chart-${i}`)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [theme]
  );
  const chartC = useMemo(() => ({
    grid: getToken('chart-grid'),
    tick: getToken('chart-tick'),
    muted: getToken('text-muted'),
    cursor: getToken('primary-light'),
    tooltipBg: getToken('surface'),
    tooltipText: getToken('text-main'),
    tooltipBorder: getToken('border-color'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [theme]);

  // "All accounts" → every owned account id; otherwise the single selected id.
  const accountIdsParam = useMemo(() => {
    if (selectedAccountId === ALL_ACCOUNTS) return accounts.map(a => a.id).join(',');
    return selectedAccountId ? String(selectedAccountId) : '';
  }, [selectedAccountId, accounts]);

  const loadInsights = useCallback(async signal => {
    if (!accountIdsParam) return null;
    const p = new URLSearchParams({ accountIds: accountIdsParam });
    if (range.start) p.set('startDate', toISODate(range.start));
    if (range.end) p.set('endDate', toISODate(range.end));
    return (await api.get(`/dashboard/insights?${p}`, { signal })).data;
  }, [accountIdsParam, range]);
  const { data: insightsData, loading, error: loadError, retry } = useAsyncResource(loadInsights, null);

  const chartData     = insightsData?.[groupBy] || [];
  const grandTotal    = chartData.reduce((s, x) => s + x.total, 0);
  const topSpend      = chartData[0] || null;
  const mostFrequent  = chartData.reduce((best, item) => !best || item.count > best.count ? item : best, null);
  const avgSpend      = chartData.length ? grandTotal / chartData.length : 0;

  // Synthetic "slice" for the Total Spent tile: the drawer treats it like any other
  // selection, but its rows span every group in the range rather than one of them.
  const allSpendItem  = useMemo(
    () => ({ name: 'Total spent', total: grandTotal, count: null, isAll: true }),
    [grandTotal]
  );

  const currentScope = JSON.stringify([accountIdsParam, range.start, range.end, groupBy]);
  const trayOpen = trayRequested && trayScope === currentScope;
  const txPage = usePagedRows(trayOpen ? txUrl : null, 'insights-transactions');
  const { items: txList, loading: txLoading, error: txError } = txPage;

  const activeTab     = GROUP_TABS.find(g => g.key === groupBy);
  const groupLabel    = activeTab?.label    ?? '';
  const groupSingular = activeTab?.singular ?? '';
  const scopeNote = {
    byCategory: 'Split purchases contribute their assigned amounts to each category.',
    byMerchant: 'Totals cover the 20 highest-spending merchants with an identified name.',
    byTag: 'A purchase with multiple tags contributes its full amount to each tag.',
    byForex: 'Amounts are shown in rupees for purchases with a recorded original currency.',
  }[groupBy];

  // Merchant names are sensitive; category/tag names are not. maskName is a
  // no-op unless name masking is active (Settings → Privacy + eye toggle on).
  const maskLabel = (n) => (groupBy === 'byMerchant' ? maskName(n) : n);

  // `groupOverride` is 'all' for the Total Spent tile, whose rows span every group
  // rather than one slice; everything else drills into the clicked item.
  const handleSliceClick = useCallback((item, groupOverride) => {
    if (!item) return;
    setSelectedItem(item);
    setTrayOpen(true);
    setTrayScope(currentScope);
    setTxUrl(null);

    const p = new URLSearchParams();
    p.append('accountIds', accountIdsParam);
    if (range.start) p.append('startDate', toISODate(range.start));
    if (range.end)   p.append('endDate',   toISODate(range.end));
    p.append('groupBy',    groupOverride ?? groupBy);
    p.append('groupValue', item.name);

    setTxUrl(`/dashboard/insights/transactions?${p.toString()}`);
  }, [accountIdsParam, range, groupBy, currentScope]);

  const closeTray = () => {
    setTrayOpen(false);
    setSelectedItem(null);
    setTxUrl(null);
  };

  const accountMap = (accounts || []).reduce((m, a) => { m[a.id] = a.bankName; return m; }, {});
  const trayTotal = selectedItem?.total ?? txPage.totalAmount;

  const s = {
    page: {
      background: T.bg,
      minHeight: '100%',
      transition: 'margin-right 0.28s cubic-bezier(0.4,0,0.2,1)',
      overflow: 'visible',
    },
    card: {
      background: T.surface, borderRadius: '16px',
      padding: '22px 24px', border: `1px solid ${T.border}`,
      boxShadow: 'var(--shadow-sm)',
    },
    cardTitle: { margin: '0 0 18px', fontSize: '16px', fontWeight: 700, color: T.text, letterSpacing: '-0.1px' },
    emptyState: {
      background: T.surface, borderRadius: '14px',
      border: `1px solid ${T.border}`,
    },
    tableScroll: { maxHeight: '440px', overflowY: 'auto', margin: '0 -4px' },
    table: { width: '100%', borderCollapse: 'collapse', fontSize: '13px' },
    th: (right) => ({
      padding: '10px 14px', textAlign: right ? 'right' : 'left',
      fontWeight: 700, color: T.muted, fontSize: '11px',
      textTransform: 'uppercase', letterSpacing: '0.06em',
      background: T.surface2, boxShadow: `inset 0 -2px 0 ${T.border}`,
      position: 'sticky', top: 0, zIndex: 2,
    }),
    td: (right) => ({
      padding: '11px 14px', textAlign: right ? 'right' : 'left',
      borderBottom: `1px solid ${T.borderSub}`, verticalAlign: 'middle',
    }),
    dot: (color) => ({
      width: '8px', height: '8px', borderRadius: '50%',
      background: color, flexShrink: 0, boxShadow: `0 0 0 2px ${color}33`,
    }),
  };

  const handleExportBreakdown = () => {
    if (!chartData.length) return;
    const headers = [groupSingular, "Transactions", "Total Spend", "Share (%)"];
    const csvRows = [headers.join(",")];
    chartData.forEach(item => {
      const share = grandTotal > 0 ? ((item.total / grandTotal) * 100).toFixed(2) : 0;
      csvRows.push([
        `"${(item.name || '').replace(/"/g, '""')}"`,
        item.count ?? 0,
        item.total.toFixed(2),
        share
      ].join(","));
    });
    const blob = new Blob([csvRows.join("\n")], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `insights_${groupLabel.toLowerCase()}_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <RequestError error={loadError} onRetry={retry} />
      <div style={{ display: 'flex', minHeight: '100%', overflow: 'visible' }}>
      <div style={{ ...s.page, flex: 1, minWidth: 0, marginRight: trayOpen && (typeof window !== 'undefined' && window.innerWidth > 1024) ? drawerWidth : 0 }}>
        <style>{`
          @keyframes shimmer { 0%{background-position:200% 0} 100%{background-position:-200% 0} }
          @keyframes spin    { to { transform: rotate(360deg); } }
          .ins-row:hover { background: var(--surface-2) !important; cursor: pointer; }
          .ins-stat-row {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 16px;
            margin-bottom: 20px;
          }
          .ins-stat-row .stat-card { min-width: 0; width: 100%; }
          @media (max-width: 1024px) {
            .ins-stat-row { grid-template-columns: repeat(2, 1fr); gap: 12px; }
          }
          @media (max-width: 440px) {
            .ins-stat-row { grid-template-columns: repeat(2, 1fr); gap: 8px; }
          }
          .ins-charts-grid {
            display: grid;
            grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
            gap: 20px;
            margin-bottom: 20px;
            align-items: stretch;
          }
          @media (max-width: 960px) {
            .ins-charts-grid {
              grid-template-columns: 1fr;
              gap: 16px;
            }
          }
        `}</style>

        {/* ── Stat cards — each drills into the rows behind it. "Avg per …" has no
             underlying set of transactions, so it stays a plain tile. ── */}
        <header style={{ marginBottom: 16 }}>
          <h1 style={{ margin: 0, fontSize: 22 }}>Spending by {groupSingular.toLowerCase()}</h1>
          <p style={{ margin: '4px 0 0', color: T.muted, fontSize: 13 }}>{scopeNote}</p>
        </header>
        <div className="ins-stat-row">
          <StatCard
            label={groupBy === 'byCategory' ? 'Total spending' : 'Total across groups'}
            value={loading ? '—' : fmt.format(grandTotal)}
            sub={loading ? '' : `Across ${chartData.length} ${groupLabel.toLowerCase()}`}
            onClick={chartData.length ? () => handleSliceClick(allSpendItem, 'all') : undefined}
            active={trayOpen && selectedItem?.isAll === true}
            title="View all spending transactions in this period"
          />
          <StatCard
            label={`Top ${groupSingular}`}
            value={loading || !topSpend ? '—' : maskLabel(topSpend.name)}
            sub={loading || !topSpend ? '' : fmt.format(topSpend.total)}
            accent={T.indigoSoft}
            onClick={topSpend ? () => handleSliceClick(topSpend) : undefined}
            active={trayOpen && !!topSpend && selectedItem?.name === topSpend.name}
            title={`Show the transactions for this ${groupSingular.toLowerCase()}`}
          />
          <StatCard
            label={`Avg per ${groupSingular}`}
            value={loading ? '—' : fmtK(Math.round(avgSpend))}
            sub={loading ? '' : `${chartData.length} ${groupLabel.toLowerCase()} tracked`}
          />
          <StatCard
            label="Most transactions"
            value={loading || !mostFrequent ? '—' : (mostFrequent.count ?? '—')}
            sub={loading || !mostFrequent ? '' : maskLabel(mostFrequent.name)}
            accent={T.greenSoft}
            onClick={mostFrequent ? () => handleSliceClick(mostFrequent) : undefined}
            active={trayOpen && !!mostFrequent && selectedItem?.name === mostFrequent.name}
            title={`Show the transactions for this ${groupSingular.toLowerCase()}`}
          />
        </div>

        {/* ── Content ── */}
        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div className="ins-charts-grid">
              <div style={s.card}><Skeleton h={320} r={10} /></div>
              <div style={s.card}><Skeleton h={320} r={10} /></div>
            </div>
            <div style={s.card}>
              {[...Array(5)].map((_, i) => (
                <div key={i} style={{ display: 'flex', gap: '16px', padding: '12px 0', borderBottom: `1px solid ${T.borderSub}` }}>
                  <Skeleton w={24} h={14} /><Skeleton w="30%" h={14} /><Skeleton w="10%" h={14} /><Skeleton w="15%" h={14} /><Skeleton w="20%" h={14} />
                </div>
              ))}
            </div>
          </div>
        ) : chartData.length === 0 ? (
          <div style={s.emptyState}>
            <EmptyState
              icon="📊"
              title="No spending data"
              subtitle="Try adjusting your date range or selecting another account."
            />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div className="ins-charts-grid">
              {/* Bar chart */}
              <div style={s.card}>
                <h2 style={s.cardTitle}>Spending amounts</h2>
                <div style={{ maxHeight: 420, overflowY: 'auto', overflowX: 'hidden' }}>
                  <ResponsiveContainer width="100%" height={Math.max(260, chartData.length * 38)}>
                    <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 32, top: 4, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={chartC.grid} />
                      <XAxis type="number" tickFormatter={fmtK} tick={{ fontSize: 11, fill: chartC.tick }} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="name" width={120} tickFormatter={maskLabel} tick={{ fontSize: 11, fill: chartC.muted }} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip nameFormatter={maskLabel} />} cursor={{ fill: chartC.cursor }} />
                      <Bar
                        dataKey="total" radius={[0, 6, 6, 0]} maxBarSize={28}
                        onClick={(data) => handleSliceClick(data)}
                        style={{ cursor: 'pointer' }}
                      >
                        {chartData.map((_, i) => <Cell key={i} fill={palette[i % palette.length]} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Donut chart */}
              <div style={s.card}>
                <h2 style={s.cardTitle}>Share of spending</h2>
                <div style={{ position: 'relative' }}>
                  <ResponsiveContainer width="100%" height={260}>
                    <PieChart>
                      <Pie
                        data={chartData} cx="50%" cy="45%"
                        innerRadius={70} outerRadius={106}
                        dataKey="total" nameKey="name" paddingAngle={chartData.length > 1 ? 2 : 0}
                        isAnimationActive={false}
                        onClick={(data) => handleSliceClick(data)}
                        style={{ cursor: 'pointer' }}
                      >
                        {chartData.map((_, i) => <Cell key={i} fill={palette[i % palette.length]} stroke="none" />)}
                      </Pie>
                      <Tooltip
                        formatter={(v, n) => [fmt.format(v), maskLabel(n)]}
                        contentStyle={{ borderRadius: '10px', border: `1px solid ${chartC.tooltipBorder}`, background: chartC.tooltipBg, color: chartC.tooltipText, boxShadow: 'var(--shadow-lg)' }}
                        labelStyle={{ color: chartC.tooltipText }}
                        itemStyle={{ color: chartC.tooltipText }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div style={{
                    position: 'absolute', top: '45%', left: '50%',
                    transform: 'translate(-50%, -50%)',
                    textAlign: 'center', pointerEvents: 'none',
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: T.faint, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Total</div>
                    <div className="tnum" style={{ fontSize: '17px', fontWeight: 800, color: T.text, letterSpacing: '-0.5px' }}>{fmtK(grandTotal)}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '12px', maxHeight: 96, overflowY: 'auto', paddingRight: '4px' }}>
                  {chartData.map((item, i) => (
                    <div
                      key={i} onClick={() => handleSliceClick(item)}
                      style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11px', color: T.muted, cursor: 'pointer' }}
                    >
                      <span style={s.dot(palette[i % palette.length])} />
                      {maskLabel(item.name)}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Breakdown table */}
            <div style={s.card}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '18px' }}>
                <h2 style={{ ...s.cardTitle, margin: 0 }}>{groupSingular} breakdown</h2>
                <button
                  className="btn"
                  onClick={handleExportBreakdown}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '5px 12px', height: 'auto', background: 'var(--surface-2)', border: '1px solid var(--border-color)', borderRadius: '8px', cursor: 'pointer', color: 'var(--text-main)' }}
                  title="Export this breakdown to CSV"
                >
                  <FiDownload size={13} /> Export CSV
                </button>
              </div>
              <div className="table-responsive" style={s.tableScroll}>
              <PaginatedTable preferenceId="insights-breakdown" style={s.table}>
                <thead>
                  <tr>
                    <th style={s.th(false)}>#</th>
                    <th style={s.th(false)}>{groupSingular}</th>
                    <th style={s.th(true)}>Transactions</th>
                    <th style={s.th(true)}>Total Spend</th>
                    <th style={s.th(true)} />
                    <th style={s.th(true)}>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {chartData.map((item, i) => {
                    const share = grandTotal > 0 ? (item.total / grandTotal) * 100 : 0;
                    const barW  = `${share > 0 ? Math.max(share, 2).toFixed(1) : '0'}%`;
                    return (
                      <tr
                        key={i}
                        className="ins-row"
                        onClick={() => handleSliceClick(item)}
                        style={{ background: trayOpen && selectedItem?.name === item.name ? 'var(--primary-light)' : '' }}
                      >
                        <td style={s.td(false)}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={s.dot(palette[i % palette.length])} />
                            <span style={{ color: T.faint, fontWeight: 600, fontSize: '12px' }}>{i + 1}</span>
                          </span>
                        </td>
                        <td style={s.td(false)}>
                          <button type="button" onClick={event => { event.stopPropagation(); handleSliceClick(item); }}
                            style={{ padding: 0, border: 0, background: 'transparent', font: 'inherit', fontWeight: 700, color: T.indigo, textAlign: 'left', cursor: 'pointer' }}>
                            {maskLabel(item.name)}
                          </button>
                        </td>
                        <td className="tnum" style={{ ...s.td(true), color: T.muted }}>
                          {item.count != null ? item.count.toLocaleString('en-IN') : '—'}
                        </td>
                        <td className="tnum" style={{ ...s.td(true), fontWeight: 700, color: T.red }}>
                          {fmt.format(item.total)}
                        </td>
                        <td style={{ ...s.td(false), width: '120px' }}>
                          <div className="ui-progress ui-progress--sm" style={{ minWidth: '80px' }}>
                            <div className="ui-progress-fill" style={{
                              width: barW,
                              background: palette[i % palette.length],
                            }} />
                          </div>
                        </td>
                        <td className="tnum" style={{ ...s.td(true), fontWeight: 700, color: T.text, fontSize: '12px', minWidth: '44px' }}>
                          {share.toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3} style={{ padding: '12px 14px', fontWeight: 700, color: T.muted, fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.06em', background: T.surface2, boxShadow: `inset 0 2px 0 ${T.border}`, position: 'sticky', bottom: 0, zIndex: 2 }}>
                      Total — {chartData.length} {groupLabel.toLowerCase()}
                    </td>
                    <td className="tnum" style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 800, color: T.text, fontSize: '14px', background: T.surface2, boxShadow: `inset 0 2px 0 ${T.border}`, position: 'sticky', bottom: 0, zIndex: 2 }}>
                      {fmt.format(grandTotal)}
                    </td>
                    <td colSpan={2} style={{ background: T.surface2, boxShadow: `inset 0 2px 0 ${T.border}`, position: 'sticky', bottom: 0, zIndex: 2 }} />
                  </tr>
                </tfoot>
              </PaginatedTable>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── RHS transaction drawer (docked; page stays interactive) ── */}
      <Drawer
        open={trayOpen}
        onClose={closeTray}
        title={selectedItem?.isAll
          ? 'All transactions'
          : groupSingular ? `${groupSingular} transactions` : 'Transactions'}
        width={typeof window !== 'undefined' && window.innerWidth <= 640 ? '100vw' : drawerWidth}
        onWidthChange={setDrawerWidth}
        minWidth={typeof window !== 'undefined' && window.innerWidth <= 640 ? 280 : 400}
        modal={typeof window !== 'undefined' && window.innerWidth <= 1024}
      >
        {selectedItem && (
          <>
            {/* Header: identity + totals */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px', minWidth: 0 }}>
              {/* "Total spent" isn't a merchant name, so it's never masked. */}
              <Avatar name={(selectedItem.isAll ? selectedItem.name : maskLabel(selectedItem.name)) || '?'} size={44} />
              <div style={{ minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: '11px', fontWeight: 700, color: T.faint, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  {selectedItem.isAll ? `All ${groupLabel.toLowerCase()}` : groupSingular}
                </p>
                <h2 style={{ margin: '4px 0 0', fontSize: '18px', fontWeight: 800, color: T.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {selectedItem.isAll ? selectedItem.name : maskLabel(selectedItem.name)}
                </h2>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
              {[
                { label: 'Total',        value: fmt.format(trayTotal) },
                { label: 'Transactions', value: (txPage.totalCount).toLocaleString('en-IN') },
              ].map(stat => (
                <div key={stat.label} style={{ flex: 1, background: T.surface2, borderRadius: '8px', padding: '10px 12px', border: `1px solid ${T.border}` }}>
                  <p style={{ margin: 0, fontSize: '10px', fontWeight: 700, color: T.faint, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{stat.label}</p>
                  <p className="tnum" style={{ margin: '3px 0 0', fontSize: '15px', fontWeight: 800, color: T.text }}>{stat.value}</p>
                </div>
              ))}
            </div>

            {/* Transaction list */}
        <TablePageTransition loading={txLoading} pageKey={txPage.pageKey}>
        {txLoading && txList.length === 0 ? (
              <div style={{ padding: '48px 20px', textAlign: 'center' }}>
                <div style={{ width: '28px', height: '28px', borderRadius: '50%', border: `3px solid ${T.indigoDim}`, borderTopColor: 'var(--primary)', animation: 'spin 0.7s linear infinite', margin: '0 auto 12px' }} />
                <p style={{ margin: 0, fontSize: '13px', color: T.muted }}>Loading transactions…</p>
              </div>
            ) : txError ? (
              <div style={{ padding: '40px 20px', textAlign: 'center' }}>
                <p style={{ margin: 0, fontSize: '13px', color: T.red }}>{txError}</p>
              </div>
            ) : txList.length === 0 ? (
              <EmptyState icon="📭" title="No transactions" subtitle="Nothing found for this period." compact />
            ) : (
              <div className="table-page-content" key={txPage.pageKey} style={{ margin: '0 -8px' }}>
                {txList.map((tx, i) => (
                  <div
                    key={tx.id ?? i}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '12px',
                      padding: '13px 8px',
                      borderBottom: i < txList.length - 1 ? `1px solid ${T.borderSub}` : 'none',
                    }}
                  >
                    <Avatar name={maskName(tx.description) || maskLabel(selectedItem.name) || '?'} size={36} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: '13px', fontWeight: 600, color: T.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {maskName(tx.description) ?? '—'}
                      </p>
                      <p style={{ margin: '2px 0 0', fontSize: '11px', color: T.muted }}>
                        {fmtDate(tx.date)}
                        {accountMap[tx.accountId] ? ` · ${accountMap[tx.accountId]}` : ''}
                      </p>
                    </div>
                    <p className="tnum" style={{ margin: 0, fontSize: '13px', fontWeight: 700, color: T.red, flexShrink: 0 }}>
                      −{fmtFull.format(tx.amount)}
                    </p>
                  </div>
                ))}
              </div>
            )}
        </TablePageTransition>
        <PagedRowsControls data={txPage} />
          </>
        )}
      </Drawer>
    </div>
    </>
  );
}
