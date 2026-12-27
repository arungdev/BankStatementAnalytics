import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FiArrowDownLeft,
  FiArrowUpRight,
  FiCalendar,
  FiCheckCircle,
  FiChevronRight,
  FiLayers,
  FiUsers,
  FiX,
} from 'react-icons/fi';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import DateRangePicker from './Daterangepicker';
import { FilterDropdownChip, FilterGroup } from './PageHeader';
import { DEFAULT as allTime } from '../utils/dateRangePreferences';
import { currencyFormatterFull, isAmountMasked, maskName } from '../utils/format';
import './GroupExpenseDashboard.css';

const amount = currencyFormatterFull.format;
const number = new Intl.NumberFormat('en-IN');
const dayFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateLabel = (key, formatter = dayFormat) =>
  key ? formatter.format(new Date(`${key.length === 7 ? `${key}-01` : key}T00:00:00Z`)) : 'Undated';
const localDay = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const periodPageSize = 7;
const monthTick = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const compactAmount = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

const GROUP_COLORS = [
  'linear-gradient(135deg, #4f46e5, #6366f1)',
  'linear-gradient(135deg, #0d9488, #14b8a6)',
  'linear-gradient(135deg, #2563eb, #3b82f6)',
  'linear-gradient(135deg, #7c3aed, #a855f7)',
  'linear-gradient(135deg, #d97706, #f59e0b)',
];
const GROUP_BAR_COLORS = ['#4f46e5', '#0d9488', '#2563eb', '#7c3aed', '#d97706'];

const groupInitials = (name = '') => {
  const words = String(name).replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] || 'G').slice(0, 2).toUpperCase();
};

const fmtPct = (ratio) => `${(Math.max(0, ratio) * 100).toFixed(1)}%`;

function GroupTooltip({ active, payload, label, masked }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="gd-tooltip">
      <div className="gd-tooltip-title">{label}</div>
      {payload.map((entry) => (
        <div key={entry.dataKey} className="gd-tooltip-row">
          <span>
            <i className="gd-tooltip-dot" style={{ background: entry.color }} />
            {entry.name}
          </span>
          <strong>{masked ? number.format(entry.value) : amount(entry.value)}</strong>
        </div>
      ))}
    </div>
  );
}

function expenseInsights(expenses, masked) {
  const months = new Map();
  const groupTotals = new Map();
  let grandTotal = 0;
  for (const { split, day, group } of expenses) {
    const value = split.totalAmount ?? 0;
    const metric = masked ? 1 : value;
    grandTotal += metric;
    groupTotals.set(group, (groupTotals.get(group) ?? 0) + metric);
    if (!day) continue;
    const key = day.slice(0, 7);
    const month = months.get(key) ?? { total: 0, share: 0, count: 0 };
    month.total += value;
    month.share += split.userShareAmount ?? 0;
    month.count++;
    months.set(key, month);
  }
  const keys = [...months.keys()].sort();
  const series = [];
  if (keys.length) {
    const cursor = new Date(keys.at(-1) + '-01T00:00:00Z');
    for (let i = 0; i < 12; i++) {
      const key = cursor.toISOString().slice(0, 7);
      if (key < keys[0]) break;
      const month = months.get(key) ?? { total: 0, share: 0, count: 0 };
      series.unshift({ label: monthTick.format(cursor), ...(masked ? { count: month.count } : month) });
      cursor.setUTCMonth(cursor.getUTCMonth() - 1);
    }
  }
  return {
    series,
    ranked: [...groupTotals].sort((a, b) => b[1] - a[1]).slice(0, 5),
    groupCount: groupTotals.size,
    grandTotal,
  };
}

function getTotals(expenses) {
  const totals = { total: 0, share: 0, repaid: 0, verified: 0, collect: 0, owe: 0 };
  for (const { split } of expenses) {
    totals.total += split.totalAmount ?? 0;
    totals.share += split.userShareAmount ?? 0;
    totals.repaid += split.settledAmount ?? 0;
    totals.verified += split.verifiedAmount ?? 0;
    if (split.isCreatedByUser) totals.collect += split.pendingAmount ?? 0;
    else totals.owe += split.pendingAmount ?? 0;
  }
  return totals;
}

export default function GroupExpenseDashboard({ groups, onExpense, setPageHeader }) {
  const [range, setRange] = useState(allTime);
  const [selectedGroup, setSelectedGroup] = useState('');
  const [interval, setInterval] = useState('day');
  const [flow, setFlow] = useState('');
  const [visible, setVisible] = useState(periodPageSize);
  const timelineHeading = useRef(null);

  const groupId = groups.some((group) => String(group.id) === selectedGroup) ? selectedGroup : '';
  const from = range.start && localDay.format(range.start);
  const through = range.end && localDay.format(range.end);

  const filtered = groups
    .filter((group) => !groupId || String(group.id) === groupId)
    .flatMap((group) => (group.splits ?? []).map((split) => ({ group, split, day: split.date?.slice(0, 10) || '' })))
    .filter(({ day }) => (!(from || through) || Boolean(day)) && (!from || day >= from) && (!through || day <= through));

  const totals = getTotals(filtered);
  const masked = isAmountMasked();
  const { series, ranked, groupCount, grandTotal } = expenseInsights(filtered, masked);
  const timeline = flow
    ? filtered.filter(({ split }) => split.pendingAmount > 0 && Boolean(split.isCreatedByUser) === (flow === 'collect'))
    : filtered;

  const periods = new Map();
  for (const expense of timeline) {
    const key = interval === 'month' ? expense.day.slice(0, 7) : expense.day;
    if (!periods.has(key)) periods.set(key, []);
    periods.get(key).push(expense);
  }
  const rows = Array.from(periods, ([key, expenses]) => ({
    key,
    expenses,
    total: expenses.reduce((sum, { split }) => sum + ((flow ? split.pendingAmount : split.totalAmount) ?? 0), 0),
  })).sort((first, second) => second.key.localeCompare(first.key));

  const selectGroup = (value) => {
    setSelectedGroup(value);
    setVisible(periodPageSize);
  };

  const toggleFlow = (value) => {
    setFlow((current) => (current === value ? '' : value));
    setVisible(periodPageSize);
    timelineHeading.current?.focus();
  };

  const groupOptions = useMemo(
    () => [
      { value: '', label: 'All groups' },
      ...groups.map((group) => ({ value: String(group.id), label: maskName(group.name) })),
    ],
    [groups],
  );

  const headerFilters = useMemo(
    () => (
      <>
        <FilterGroup>
          <FilterDropdownChip
            prefix="Group"
            icon={<FiUsers size={13} style={{ color: 'var(--text-faint)', flexShrink: 0 }} />}
            value={groupId}
            options={groupOptions}
            onSelect={selectGroup}
            placeholder="All groups"
            menuWidth={268}
            searchable
            searchPlaceholder="Search groups…"
          />
        </FilterGroup>
        <FilterGroup>
          <DateRangePicker
            key={range === allTime ? 'default' : 'applied'}
            value={range}
            showTime={false}
            align="left"
            placeholder={from && !through ? `From ${dayFormat.format(new Date(from))}` : 'All Time'}
            onChange={(next) => {
              setRange(next);
              setVisible(periodPageSize);
            }}
          />
        </FilterGroup>
        {(groupId || from || through) && (
          <FilterGroup>
            <button
              type="button"
              className="gd-clear-btn"
              onClick={() => {
                setRange(allTime);
                setFlow('');
                selectGroup('');
              }}
            >
              <FiX size={13} /> Clear filters
            </button>
          </FilterGroup>
        )}
      </>
    ),
    [groupId, groupOptions, range, from, through],
  );

  useEffect(() => {
    if (!setPageHeader) return;
    setPageHeader({
      path: '/group-expenses',
      title: 'Groups',
      subtitle: 'Shared spending and repayment balances',
      filters: headerFilters,
    });
    return () => setPageHeader((current) => (current?.path === '/group-expenses' ? null : current));
  }, [headerFilters, setPageHeader]);

  const shareRatio = totals.total > 0 ? Math.min(1, Math.max(0, totals.share / totals.total)) : 0;
  const repaidRatio = totals.total > 0 ? Math.min(1, Math.max(0, totals.repaid / totals.total)) : 0;
  const openTotal = Math.max(0, totals.collect) + Math.max(0, totals.owe);
  const collectRatio = openTotal > 0 ? Math.max(0, totals.collect) / openTotal : 0;
  const oweRatio = openTotal > 0 ? Math.max(0, totals.owe) / openTotal : 0;

  return (
    <section className="group-expense-dashboard" aria-label="Group Expense Dashboard">
      {/* ── KPI Strip ─────────────────────────────────────────────────── */}
      <div className="group-dashboard-cards">
        <article className="gd-kpi gd-kpi--hero">
          <div className="gd-kpi-top">
            <div className="gd-kpi-label-wrap">
              <span className="gd-kpi-icon" aria-hidden="true">
                <FiLayers size={17} />
              </span>
              <span className="gd-kpi-label">Total expenses</span>
            </div>
            <span className="gd-kpi-pill gd-kpi-pill--hero">
              {number.format(filtered.length)} {filtered.length === 1 ? 'item' : 'items'}
            </span>
          </div>
          <p className="gd-kpi-value">{amount(totals.total)}</p>
          <div className="gd-kpi-foot">
            <div className="gd-meter" aria-hidden="true">
              <div className="gd-meter-fill gd-meter-fill--asset" style={{ width: `${shareRatio * 100}%` }} />
            </div>
            <p className="gd-kpi-sub">
              <span>Your share: <strong>{amount(totals.share)}</strong></span>
              <span>{fmtPct(shareRatio)}</span>
            </p>
          </div>
        </article>

        <article className="gd-kpi gd-kpi--repaid">
          <div className="gd-kpi-top">
            <div className="gd-kpi-label-wrap">
              <span className="gd-kpi-icon" aria-hidden="true">
                <FiCheckCircle size={16} />
              </span>
              <span className="gd-kpi-label">Repayments</span>
            </div>
            <span className="gd-kpi-pill gd-kpi-pill--repaid">{fmtPct(repaidRatio)}</span>
          </div>
          <p className="gd-kpi-value">{amount(totals.repaid)}</p>
          <div className="gd-kpi-foot">
            <div className="gd-meter" aria-hidden="true">
              <div className="gd-meter-fill gd-meter-fill--indigo" style={{ width: `${repaidRatio * 100}%` }} />
            </div>
            <p className="gd-kpi-sub">
              <span>{amount(totals.verified)} bank verified</span>
              <span>of total</span>
            </p>
          </div>
        </article>

        <button
          type="button"
          className={`gd-kpi gd-kpi--collect${flow === 'collect' ? ' is-active' : ''}`}
          aria-pressed={flow === 'collect'}
          onClick={() => toggleFlow('collect')}
        >
          <div className="gd-kpi-top">
            <div className="gd-kpi-label-wrap">
              <span className="gd-kpi-icon" aria-hidden="true">
                <FiArrowDownLeft size={17} />
              </span>
              <span className="gd-kpi-label">To collect</span>
            </div>
            <span className="gd-kpi-pill gd-kpi-pill--collect">Owed to you</span>
          </div>
          <p className="gd-kpi-value">{amount(totals.collect)}</p>
          <div className="gd-kpi-foot">
            <div className="gd-meter" aria-hidden="true">
              <div className="gd-meter-fill gd-meter-fill--asset" style={{ width: `${collectRatio * 100}%` }} />
            </div>
            <p className="gd-kpi-sub">
              <span className="gd-kpi-action">
                {flow === 'collect' ? 'Show all expenses' : 'View amounts owed to you'}
                <FiChevronRight size={13} aria-hidden="true" />
              </span>
            </p>
          </div>
        </button>

        <button
          type="button"
          className={`gd-kpi gd-kpi--owe${flow === 'owe' ? ' is-active' : ''}`}
          aria-pressed={flow === 'owe'}
          onClick={() => toggleFlow('owe')}
        >
          <div className="gd-kpi-top">
            <div className="gd-kpi-label-wrap">
              <span className="gd-kpi-icon" aria-hidden="true">
                <FiArrowUpRight size={17} />
              </span>
              <span className="gd-kpi-label">You owe</span>
            </div>
            <span className="gd-kpi-pill gd-kpi-pill--owe">Pending</span>
          </div>
          <p className="gd-kpi-value">{amount(totals.owe)}</p>
          <div className="gd-kpi-foot">
            <div className="gd-meter" aria-hidden="true">
              <div className="gd-meter-fill gd-meter-fill--debt" style={{ width: `${oweRatio * 100}%` }} />
            </div>
            <p className="gd-kpi-sub">
              <span className="gd-kpi-action">
                {flow === 'owe' ? 'Show all expenses' : 'View amounts you owe'}
                <FiChevronRight size={13} aria-hidden="true" />
              </span>
            </p>
          </div>
        </button>
      </div>

      {/* ── Insights Row ──────────────────────────────────────────────── */}
      {filtered.length > 0 && (
        <div className="group-dashboard-insights">
          <section className="group-dashboard-panel">
            <header className="group-dashboard-header">
              <div>
                <h3>{masked ? 'Monthly expense count' : 'Monthly spending'}</h3>
                {series.length > 0 && (
                  <p>{[...new Set([series[0].label, series.at(-1).label])].join(' – ')}</p>
                )}
              </div>
              <div className="group-dashboard-share">
                <small>Your share</small>
                <strong>{amount(totals.share)}</strong>
              </div>
            </header>
            {series.length ? (
              <>
                <div className="group-dashboard-legend">
                  <span>{masked ? 'Expense count' : 'Group expenses'}</span>
                  {!masked && <span>Your share</span>}
                </div>
                <ResponsiveContainer width="100%" height={210}>
                  <BarChart data={series} margin={{ left: 0, right: 8, top: 6, bottom: 0 }} barGap={4}>
                    <CartesianGrid vertical={false} stroke="var(--border-subtle)" strokeDasharray="3 4" />
                    <XAxis
                      dataKey="label"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                      minTickGap={16}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      allowDecimals={!masked}
                      width={56}
                      tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                      tickFormatter={(value) => (masked ? number.format(value) : `₹${compactAmount.format(value)}`)}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--surface-2)' }}
                      content={<GroupTooltip masked={masked} />}
                    />
                    <Bar
                      dataKey={masked ? 'count' : 'total'}
                      name={masked ? 'Expense count' : 'Group expenses'}
                      fill="#4f46e5"
                      maxBarSize={28}
                      radius={[5, 5, 0, 0]}
                    />
                    {!masked && (
                      <Bar
                        dataKey="share"
                        name="Your share"
                        fill="#10b981"
                        maxBarSize={28}
                        radius={[5, 5, 0, 0]}
                      />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </>
            ) : (
              <p className="group-dashboard-empty">No dated expenses in this selection.</p>
            )}
          </section>

          <section className="group-dashboard-panel">
            <div>
              <h3>{masked ? 'Groups by expense count' : 'Top spending groups'}</h3>
              <p className="group-dashboard-caption">
                {ranked.length === groupCount ? groupCount : `Top ${ranked.length} of ${groupCount}`}{' '}
                {groupCount === 1 ? 'group' : 'groups'} with expenses
              </p>
            </div>
            <ul className="group-dashboard-ranks">
              {ranked.map(([group, total], idx) => {
                const barWidth = ranked[0][1] > 0 ? (Math.max(0, total) / ranked[0][1]) * 100 : 0;
                const sharePct = grandTotal > 0 ? fmtPct(Math.max(0, total) / grandTotal) : '0%';
                const isSelected = String(group.id) === groupId;
                return (
                  <li key={group.id}>
                    <button
                      type="button"
                      className={isSelected ? 'is-selected' : undefined}
                      onClick={() => selectGroup(isSelected ? '' : String(group.id))}
                      title={isSelected ? 'Clear group filter' : `Filter to ${maskName(group.name)}`}
                    >
                      <span
                        className="gd-group-avatar"
                        style={{ background: GROUP_COLORS[idx % GROUP_COLORS.length] }}
                        aria-hidden="true"
                      >
                        {groupInitials(maskName(group.name))}
                      </span>
                      <span className="gd-group-name-wrap">
                        <span className="gd-group-name">{maskName(group.name)}</span>
                        <span className="gd-group-pct">{sharePct}</span>
                      </span>
                      <strong className="gd-group-total">{masked ? number.format(total) : amount(total)}</strong>
                      <FiChevronRight aria-hidden="true" />
                      <span className="group-dashboard-bar">
                        <span
                          style={{
                            width: `${barWidth}%`,
                            background: GROUP_BAR_COLORS[idx % GROUP_BAR_COLORS.length],
                          }}
                        />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}

      {/* ── Timeline Panel ────────────────────────────────────────────── */}
      <section
        className="group-dashboard-timeline"
        id="group-expense-timeline"
        aria-labelledby="group-expense-timeline-heading"
      >
        <header className="group-dashboard-header">
          <div>
            <h3 id="group-expense-timeline-heading" ref={timelineHeading} tabIndex={-1}>
              {flow === 'collect' ? 'Expenses to collect' : flow === 'owe' ? 'Expenses you owe' : 'Expenses by date'}
              {flow && (
                <span className={`gd-flow-pill gd-flow-pill--${flow}`}>
                  {flow === 'collect' ? 'Owed to you' : 'You owe'}
                </span>
              )}
            </h3>
            <p>
              {flow === 'collect'
                ? 'Current balances others owe you, grouped by expense date.'
                : flow === 'owe'
                  ? 'Current balances you owe, grouped by expense date.'
                  : 'Select a date to see individual expenses and your share.'}
            </p>
          </div>
          <div className="group-dashboard-timeline-controls">
            {flow && (
              <button className="gd-clear-btn" type="button" onClick={() => toggleFlow(flow)}>
                <FiX size={13} /> Show all expenses
              </button>
            )}
            <div className="group-dashboard-interval" role="group" aria-label="Group expenses by">
              {['day', 'month'].map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={interval === value}
                  onClick={() => {
                    setInterval(value);
                    setVisible(periodPageSize);
                  }}
                >
                  {value === 'day' ? 'Daily' : 'Monthly'}
                </button>
              ))}
            </div>
          </div>
        </header>

        {rows.length === 0 ? (
          <p className="group-dashboard-empty">
            {groups.length
              ? 'No group expenses match these filters.'
              : 'Create or import a group with expenses to see its activity here.'}
          </p>
        ) : (
          <div className="gd-timeline-frame">
            <div className="group-dashboard-columns" aria-hidden="true">
              <span>{interval === 'day' ? 'Expense date' : 'Expense month'}</span>
              <span>Expenses</span>
              <span>{flow ? 'Outstanding' : 'Total amount'}</span>
            </div>
            {rows.slice(0, visible).map((row) => (
              <details key={`${interval}-${row.key}`} className="group-dashboard-period">
                <summary>
                  <FiChevronRight className="group-dashboard-chevron" aria-hidden="true" />
                  <span className="gd-date-cell">
                    <span className="gd-date-icon" aria-hidden="true">
                      <FiCalendar size={13} />
                    </span>
                    {dateLabel(row.key, interval === 'month' ? monthFormat : dayFormat)}
                  </span>
                  <span className="gd-count-pill">
                    {number.format(row.expenses.length)} {row.expenses.length === 1 ? 'expense' : 'expenses'}
                  </span>
                  <strong className={flow ? `gd-total--${flow}` : undefined}>{amount(row.total)}</strong>
                </summary>
                <ul>
                  {[...row.expenses]
                    .sort((first, second) => second.day.localeCompare(first.day))
                    .map(({ group, split, day }) => (
                      <li key={split.id}>
                        <button type="button" className="group-dashboard-expense" onClick={() => onExpense(split)}>
                          <span>
                            <strong>{maskName(split.title)}</strong>
                            <small className="gd-exp-meta">
                              <span className="gd-exp-group-tag">{maskName(group.name)}</span>
                              {interval === 'month' && day && <span>{dateLabel(day)}</span>}
                            </small>
                          </span>
                          <span>
                            <strong className={flow ? `gd-total--${flow}` : undefined}>
                              {amount((flow ? split.pendingAmount : split.totalAmount) ?? 0)}
                            </strong>
                            <small style={{ color: 'var(--text-muted)' }}>
                              {flow ? 'Outstanding' : `Your share ${amount(split.userShareAmount ?? 0)}`}
                            </small>
                          </span>
                          <FiChevronRight aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
                        </button>
                      </li>
                    ))}
                </ul>
              </details>
            ))}
          </div>
        )}

        {visible < rows.length && (
          <button
            type="button"
            className="btn group-dashboard-more"
            onClick={() => setVisible((count) => count + periodPageSize)}
          >
            <FiCalendar aria-hidden="true" /> Show earlier {interval === 'day' ? 'days' : 'months'}
          </button>
        )}
      </section>
    </section>
  );
}
