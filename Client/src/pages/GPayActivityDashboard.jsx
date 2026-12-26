import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  FiActivity,
  FiArrowDownLeft,
  FiArrowRight,
  FiArrowUpRight,
  FiCheckCircle,
  FiClock,
  FiHelpCircle,
  FiSlash,
  FiUser,
  FiXCircle,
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
import api from '../api/client';
import useAsyncResource from '../hooks/useAsyncResource';
import { usePrivacy } from '../context/usePrivacy';
import { DashboardSection, Period, SourceState } from '../components/DashboardSection';
import { FilterDropdownChip, FilterGroup } from '../components/PageHeader';
import { currencyFormatterFull as money, maskName } from '../utils/format';
import { DEFAULT as allTime } from '../utils/dateRangePreferences';
import { dayLabel, inPeriod, monthlySeries } from '../utils/dashboardDates';
import './GPayActivityDashboard.css';

const profilesRequest = (signal) =>
  api.get('/split-groups/gpay-profiles', { signal }).then((res) => res.data);

const number = new Intl.NumberFormat('en-IN');
const compactAmount = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const fmtPct = (ratio) => `${(Math.max(0, ratio) * 100).toFixed(1)}%`;

function GPayTooltip({ active, payload, label, maskAmounts }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="gp-tooltip">
      <div className="gp-tooltip-title">{label}</div>
      {payload.map((entry) => (
        <div key={entry.dataKey} className="gp-tooltip-row">
          <span>
            <i className="gp-dot" style={{ background: entry.color }} />
            {entry.name}
          </span>
          <strong>{maskAmounts ? number.format(entry.value) : money.format(entry.value)}</strong>
        </div>
      ))}
    </div>
  );
}

export default function GPayActivityDashboard() {
  const { setPageHeader } = useOutletContext();
  const [range, setRange] = useState(allTime);
  const [profileId, setProfile] = useState('all');
  const [limit, setLimit] = useState(12);
  const { maskAmounts } = usePrivacy();

  const profiles = useAsyncResource(profilesRequest, []);
  const load = useCallback(
    (signal) =>
      api.get('/split-groups/evidence/activity-days', { params: { profileId }, signal }).then((res) => res.data),
    [profileId],
  );
  const resource = useAsyncResource(load, []);

  const matches = inPeriod(range);
  const days = resource.data.filter((d) => matches(d.date));
  const sum = (key) => days.reduce((total, day) => total + (Number(day[key]) || 0), 0);

  const attempts = sum('attempts');
  const completed = sum('completed');
  const failed = sum('failed');
  const pending = sum('pending');
  const cancelled = sum('cancelled');
  const other = sum('other');
  const sent = sum('sent');
  const received = sum('received');
  const netFlow = received - sent;
  const volume = Math.max(0, received) + Math.max(0, sent);
  const receivedShare = volume > 0 ? Math.max(0, received) / volume : 0;
  const sentShare = volume > 0 ? Math.max(0, sent) / volume : 0;

  const statuses = [
    {
      name: 'Completed',
      count: completed,
      color: '#10b981',
      bg: 'var(--success-light)',
      fg: 'var(--chart-income)',
      Icon: FiCheckCircle,
    },
    {
      name: 'Failed',
      count: failed,
      color: '#ef4444',
      bg: 'var(--danger-light)',
      fg: 'var(--chart-spend)',
      Icon: FiXCircle,
    },
    {
      name: 'Pending',
      count: pending,
      color: '#f59e0b',
      bg: 'var(--warning-light)',
      fg: 'var(--warning)',
      Icon: FiClock,
    },
    {
      name: 'Cancelled',
      count: cancelled,
      color: '#64748b',
      bg: 'var(--gray-100)',
      fg: 'var(--text-muted)',
      Icon: FiSlash,
    },
    {
      name: 'Other or unknown',
      count: other,
      color: '#94a3b8',
      bg: 'var(--gray-100)',
      fg: 'var(--text-muted)',
      Icon: FiHelpCircle,
    },
  ];

  const series = maskAmounts
    ? [{ key: 'attempts', label: 'Payment attempts', color: '#4f46e5' }]
    : [
        { key: 'received', label: 'Money received', color: '#10b981' },
        { key: 'sent', label: 'Money sent', color: '#ef4444' },
      ];

  const chart = monthlySeries(
    days,
    (d) => d.date,
    Object.fromEntries(series.map((s) => [s.key, (day) => day[s.key]])),
  );

  const profileOptions = useMemo(
    () => [
      { value: 'all', label: 'All GPay profiles' },
      ...profiles.data.map((p) => ({ value: String(p.id), label: maskName(p.name) })),
    ],
    [profiles.data],
  );

  const headerFilters = useMemo(
    () => (
      <>
        <FilterGroup>
          <FilterDropdownChip
            prefix="Profile"
            icon={<FiUser size={13} style={{ color: 'var(--text-faint)', flexShrink: 0 }} />}
            value={String(profileId)}
            options={profileOptions}
            onSelect={(value) => {
              setProfile(value);
              setLimit(12);
            }}
            placeholder="All GPay profiles"
            menuWidth={230}
          />
        </FilterGroup>
        <FilterGroup>
          <Period
            range={range}
            onChange={(next) => {
              setRange(next);
              setLimit(12);
            }}
          />
        </FilterGroup>
      </>
    ),
    [profileId, profileOptions, range],
  );

  useEffect(() => {
    setPageHeader({
      path: '/gpay-activity',
      title: 'GPay',
      subtitle: 'Payments from your GPay imports',
      filters: headerFilters,
    });
    return () => setPageHeader((current) => (current?.path === '/gpay-activity' ? null : current));
  }, [headerFilters, setPageHeader]);

  const successRate = attempts > 0 ? completed / attempts : 0;

  return (
    <DashboardSection
      title="GPay"
      description="Money sent and received through Google Pay during the selected period."
      showHeading={false}
    >
      <div className="gp-page">
        {profiles.error && <SourceState resource={profiles} />}
        <SourceState resource={resource}>
          {/* ── KPI Strip ──────────────────────────────────────────────── */}
          <div className="gp-kpi-grid">
            <article className="gp-kpi gp-kpi--hero">
              <div className="gp-kpi-top">
                <div className="gp-kpi-label-wrap">
                  <span className="gp-kpi-icon" aria-hidden="true">
                    <FiActivity size={17} />
                  </span>
                  <span className="gp-kpi-label">Net GPay flow</span>
                </div>
                <span
                  className={`gp-kpi-pill ${
                    volume === 0
                      ? 'gp-kpi-pill--hero'
                      : netFlow >= 0
                        ? 'gp-kpi-pill--hero-pos'
                        : 'gp-kpi-pill--hero-neg'
                  }`}
                >
                  {attempts > 0 ? `${fmtPct(successRate)} success` : 'No activity'}
                </span>
              </div>
              <p className={`gp-kpi-value${netFlow < 0 ? ' is-negative' : ''}`}>
                {maskAmounts ? money.format(netFlow) : `${netFlow > 0 ? '+' : ''}${money.format(netFlow)}`}
              </p>
              <div className="gp-kpi-foot">
                <div className="gp-meter" aria-hidden="true">
                  {volume > 0 && (
                    <>
                      <div
                        className="gp-meter-fill gp-meter-fill--asset"
                        style={{ width: `${receivedShare * 100}%`, borderRadius: 0 }}
                      />
                      <div
                        className="gp-meter-fill gp-meter-fill--debt"
                        style={{ width: `${sentShare * 100}%`, borderRadius: 0 }}
                      />
                    </>
                  )}
                </div>
                <p className="gp-kpi-sub">
                  <span>Received minus sent</span>
                  <span><strong>{number.format(attempts)}</strong> attempts</span>
                </p>
              </div>
            </article>

            <article className="gp-kpi gp-kpi--received">
              <div className="gp-kpi-top">
                <div className="gp-kpi-label-wrap">
                  <span className="gp-kpi-icon" aria-hidden="true">
                    <FiArrowDownLeft size={17} />
                  </span>
                  <span className="gp-kpi-label">Money received</span>
                </div>
                <span className="gp-kpi-pill gp-kpi-pill--received">
                  {volume > 0 ? fmtPct(receivedShare) : '0.0%'}
                </span>
              </div>
              <p className="gp-kpi-value">{money.format(received)}</p>
              <div className="gp-kpi-foot">
                <div className="gp-meter" aria-hidden="true">
                  <div className="gp-meter-fill gp-meter-fill--asset" style={{ width: `${receivedShare * 100}%` }} />
                </div>
                <p className="gp-kpi-sub">
                  <span>Completed incoming payments</span>
                  <span>of volume</span>
                </p>
              </div>
            </article>

            <article className="gp-kpi gp-kpi--sent">
              <div className="gp-kpi-top">
                <div className="gp-kpi-label-wrap">
                  <span className="gp-kpi-icon" aria-hidden="true">
                    <FiArrowUpRight size={17} />
                  </span>
                  <span className="gp-kpi-label">Money sent</span>
                </div>
                <span className="gp-kpi-pill gp-kpi-pill--sent">
                  {volume > 0 ? fmtPct(sentShare) : '0.0%'}
                </span>
              </div>
              <p className="gp-kpi-value">{money.format(sent)}</p>
              <div className="gp-kpi-foot">
                <div className="gp-meter" aria-hidden="true">
                  <div className="gp-meter-fill gp-meter-fill--debt" style={{ width: `${sentShare * 100}%` }} />
                </div>
                <p className="gp-kpi-sub">
                  <span>Completed outgoing payments</span>
                  <span>of volume</span>
                </p>
              </div>
            </article>
          </div>

          {/* ── Insights Row ───────────────────────────────────────────── */}
          <div className="gp-insights-grid">
            <section className="gp-panel" aria-label="Monthly GPay cash flow">
              <div className="gp-panel-header">
                <div className="gp-panel-title-wrap">
                  <h2 className="gp-panel-title">
                    {maskAmounts ? 'Payments by month' : 'Money sent and received'}
                  </h2>
                  <p className="gp-panel-sub">
                    {chart.length
                      ? [...new Set([chart[0].label, chart.at(-1).label])].join(' – ')
                      : 'Monthly totals for your selected period'}
                  </p>
                </div>
                <div className="gp-legend">
                  {series.map((s) => (
                    <span key={s.key} className="gp-legend-item">
                      <i className="gp-dot" style={{ background: s.color }} />
                      {s.label}
                    </span>
                  ))}
                </div>
              </div>

              {chart.length > 0 ? (
                <div style={{ width: '100%', height: 240, flex: 1 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chart} margin={{ top: 8, right: 10, left: 0, bottom: 0 }} barGap={4}>
                      <CartesianGrid vertical={false} stroke="var(--border-subtle)" strokeDasharray="3 4" />
                      <XAxis
                        dataKey="label"
                        minTickGap={16}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                      />
                      <YAxis
                        width={56}
                        axisLine={false}
                        tickLine={false}
                        allowDecimals={!maskAmounts}
                        tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                        tickFormatter={(v) => (maskAmounts ? number.format(v) : `₹${compactAmount.format(v)}`)}
                      />
                      <Tooltip
                        cursor={{ fill: 'var(--surface-2)' }}
                        content={<GPayTooltip maskAmounts={maskAmounts} />}
                      />
                      {series.map((s) => (
                        <Bar
                          key={s.key}
                          dataKey={s.key}
                          name={s.label}
                          fill={s.color}
                          radius={[5, 5, 0, 0]}
                          maxBarSize={28}
                        />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="gp-empty">No dated GPay records in this period.</div>
              )}
            </section>

            <section className="gp-panel" aria-label="Payment outcomes">
              <div className="gp-panel-header">
                <div className="gp-panel-title-wrap">
                  <h2 className="gp-panel-title">Payment outcomes</h2>
                  <p className="gp-panel-sub">
                    {number.format(attempts)} payment {attempts === 1 ? 'attempt' : 'attempts'} in this period
                  </p>
                </div>
              </div>

              {attempts > 0 && (
                <div className="gp-outcome-bar" aria-hidden="true">
                  {statuses
                    .filter((s) => s.count > 0)
                    .map((s) => (
                      <div
                        key={s.name}
                        className="gp-outcome-seg"
                        style={{ width: `${(100 * s.count) / attempts}%`, background: s.color }}
                        title={`${s.name}: ${fmtPct(s.count / attempts)}`}
                      />
                    ))}
                </div>
              )}

              <ul className="gp-outcome-list">
                {statuses.map(({ name, count, color, bg, fg, Icon }) => {
                  const pct = attempts > 0 ? count / attempts : 0;
                  return (
                    <li key={name} className="gp-outcome-item">
                      <div className="gp-outcome-row">
                        <span className="gp-outcome-left">
                          <span className="gp-outcome-icon" style={{ background: bg, color: fg }} aria-hidden="true">
                            <Icon size={14} />
                          </span>
                          <span className="gp-outcome-name">{name}</span>
                        </span>
                        <span className="gp-outcome-right">
                          <span className="gp-outcome-pct">{fmtPct(pct)}</span>
                          <strong className="gp-outcome-count">{number.format(count)}</strong>
                        </span>
                      </div>
                      <div className="gp-outcome-track" aria-hidden="true">
                        <i style={{ width: `${pct * 100}%`, background: color }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          {/* ── Daily Payments Table ───────────────────────────────────── */}
          <section className="gp-panel" aria-label="Payments by day">
            <div className="gp-panel-header">
              <div className="gp-panel-title-wrap">
                <h2 className="gp-panel-title">Payments by day</h2>
                <p className="gp-panel-sub">Dates follow India Standard Time.</p>
              </div>
              <Link
                className="gp-action-btn"
                to={`/splits?view=gpay&profileId=${encodeURIComponent(profileId)}`}
              >
                Review GPay records <FiArrowRight size={13} />
              </Link>
            </div>

            {days.length === 0 ? (
              <div className="gp-empty">No GPay payments in this selection.</div>
            ) : (
              <>
                <div className="gp-table-wrap" role="region" aria-label="Daily Google Pay activity" tabIndex={0}>
                  <table className="gp-table">
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col" className="gp-col-num">Attempts</th>
                        <th scope="col" className="gp-col-num">Completed</th>
                        <th scope="col" className="gp-col-num">Failed</th>
                        <th scope="col" className="gp-col-num">Pending</th>
                        <th scope="col" className="gp-col-num">Cancelled</th>
                        <th scope="col" className="gp-col-num">Other</th>
                        <th scope="col" className="gp-col-num">Sent</th>
                        <th scope="col" className="gp-col-num">Received</th>
                      </tr>
                    </thead>
                    <tbody>
                      {days.slice(0, limit).map((d) => (
                        <tr key={d.date ?? 'undated'}>
                          <td className="gp-date-cell">{dayLabel(d.date)}</td>
                          <td className="gp-col-num">{number.format(d.attempts)}</td>
                          <td className="gp-col-num">
                            {d.completed > 0 ? (
                              <span className="gp-count-badge gp-count-badge--completed">
                                {number.format(d.completed)}
                              </span>
                            ) : (
                              <span className="gp-count-muted">0</span>
                            )}
                          </td>
                          <td className="gp-col-num">
                            {d.failed > 0 ? (
                              <span className="gp-count-badge gp-count-badge--failed">
                                {number.format(d.failed)}
                              </span>
                            ) : (
                              <span className="gp-count-muted">0</span>
                            )}
                          </td>
                          <td className="gp-col-num">
                            {d.pending > 0 ? (
                              <span className="gp-count-badge gp-count-badge--pending">
                                {number.format(d.pending)}
                              </span>
                            ) : (
                              <span className="gp-count-muted">0</span>
                            )}
                          </td>
                          <td className="gp-col-num">
                            <span className={d.cancelled > 0 ? '' : 'gp-count-muted'}>
                              {number.format(d.cancelled)}
                            </span>
                          </td>
                          <td className="gp-col-num">
                            <span className={d.other > 0 ? '' : 'gp-count-muted'}>
                              {number.format(d.other)}
                            </span>
                          </td>
                          <td className="gp-col-num">
                            <span className={d.sent > 0 ? 'gp-amt-sent' : 'gp-count-muted'}>
                              {money.format(d.sent)}
                            </span>
                          </td>
                          <td className="gp-col-num">
                            <span className={d.received > 0 ? 'gp-amt-received' : 'gp-count-muted'}>
                              {money.format(d.received)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Total ({days.length} {days.length === 1 ? 'day' : 'days'})</td>
                        <td className="gp-col-num">{number.format(attempts)}</td>
                        <td className="gp-col-num">{number.format(completed)}</td>
                        <td className="gp-col-num">{number.format(failed)}</td>
                        <td className="gp-col-num">{number.format(pending)}</td>
                        <td className="gp-col-num">{number.format(cancelled)}</td>
                        <td className="gp-col-num">{number.format(other)}</td>
                        <td className="gp-col-num">
                          <span className="gp-amt-sent">{money.format(sent)}</span>
                        </td>
                        <td className="gp-col-num">
                          <span className="gp-amt-received">{money.format(received)}</span>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {days.length > 12 && (
                  <div className="gp-table-footer">
                    <span>Showing {Math.min(limit, days.length)} of {days.length} days</span>
                    {days.length > limit && (
                      <button type="button" className="btn small" onClick={() => setLimit((n) => n + 24)}>
                        Show more
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        </SourceState>
      </div>
    </DashboardSection>
  );
}
