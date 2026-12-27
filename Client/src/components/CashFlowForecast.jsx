import { useState, useCallback, useMemo } from "react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { FiTrendingUp, FiAlertTriangle } from "react-icons/fi";
import useAsyncResource from '../hooks/useAsyncResource';
import RequestError from '../components/RequestError';
import api from '../api/client';
import { currencyFormatter as fmt, isAmountMasked, MASKED_AMOUNT } from '../utils/format';

export default function CashFlowForecast({ accountId, accountIds }) {
  const [days, setDays] = useState(60);

  const loadForecast = useCallback(async signal => {
    if (!accountId && !accountIds) return null;
    const params = new URLSearchParams({ days });
    if (accountIds) params.set('accountIds', accountIds);
    else params.set('accountId', accountId);
    return (await api.get(`/forecast?${params}`, { signal })).data;
  }, [accountId, accountIds, days]);
  const { data, loading, error: loadError, retry } = useAsyncResource(loadForecast, null);

  const chartData = useMemo(() => {
    if (!data?.projections) return [];
    return data.projections.map(p => ({
      ...p,
      displayDate: new Date(`${p.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
    }));
  }, [data]);

  const hasDeficit = data?.lowestProjectedBalance < 0;

  return (
    <div
      className="cashflow-card"
      style={{
        background: 'var(--surface)',
        borderRadius: '16px',
        padding: 'clamp(16px, 3vw, 22px) clamp(16px, 3vw, 24px)',
        border: '1px solid var(--border-color)',
        boxShadow: 'var(--shadow-sm)',
        marginTop: '20px',
      }}
    >
      <RequestError error={loadError} onRetry={retry} />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FiTrendingUp style={{ color: 'var(--primary)' }} size={16} />
            <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--text-main)' }}>
              Cash Flow Forecast
            </h3>
          </div>
          <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
            Projected account balance accounting for upcoming bills, recurring income, and average daily spend.
          </p>
        </div>

        <div className="ui-segmented" role="group" aria-label="Forecast horizon">
          {[30, 60, 90].map(d => (
            <button
              type="button"
              key={d}
              onClick={() => setDays(d)}
              className={days === d ? 'active' : undefined}
              aria-pressed={days === d}
            >
              {d} Days
            </button>
          ))}
        </div>
      </div>

      {/* Alerts */}
      {data?.alerts && data.alerts.length > 0 && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 14px',
          borderRadius: '8px',
          background: hasDeficit ? 'rgba(239, 68, 68, 0.1)' : 'rgba(245, 158, 11, 0.1)',
          border: `1px solid ${hasDeficit ? 'var(--danger)' : 'var(--warning)'}`,
          marginBottom: '16px',
          fontSize: '12px',
          fontWeight: 600,
          color: hasDeficit ? 'var(--danger)' : 'var(--warning)',
        }}>
          <FiAlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span>{data.alerts[0]}</span>
        </div>
      )}

      {/* Summary metric tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '12px', marginBottom: '18px' }}>
        <div style={{ background: 'var(--surface-2)', padding: '13px 16px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Current Starting Balance</div>
          <div className="tnum" style={{ fontSize: '17px', fontWeight: 800, color: 'var(--text-main)', marginTop: '3px' }}>
            {isAmountMasked() ? MASKED_AMOUNT : fmt.format(data?.startingBalance ?? 0)}
          </div>
        </div>

        <div style={{ background: 'var(--surface-2)', padding: '13px 16px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Lowest Projected Balance</div>
          <div className="tnum" style={{
            fontSize: '17px',
            fontWeight: 800,
            color: hasDeficit ? 'var(--danger)' : 'var(--text-main)',
            marginTop: '3px',
          }}>
            {isAmountMasked() ? MASKED_AMOUNT : fmt.format(data?.lowestProjectedBalance ?? 0)}
          </div>
          {data?.lowestBalanceDate && (
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
              on {new Date(`${data.lowestBalanceDate}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
            </div>
          )}
        </div>

        <div style={{ background: 'var(--surface-2)', padding: '13px 16px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Est. Daily Spending</div>
          <div className="tnum" style={{ fontSize: '17px', fontWeight: 800, color: 'var(--text-main)', marginTop: '3px' }}>
            {isAmountMasked() ? MASKED_AMOUNT : fmt.format(data?.estimatedDailySpend ?? 0)}
          </div>
          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px' }}>Discretionary baseline</div>
        </div>
      </div>

      {/* Chart */}
      {loading ? (
        <div style={{ height: '220px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
          Computing projections…
        </div>
      ) : chartData.length === 0 ? (
        <div style={{ height: '220px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
          No forecast data available.
        </div>
      ) : (
        <div style={{ height: '220px', width: '100%' }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="forecastGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={hasDeficit ? '#ef4444' : 'var(--primary)'} stopOpacity={0.4} />
                  <stop offset="95%" stopColor={hasDeficit ? '#ef4444' : 'var(--primary)'} stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="displayDate"
                tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                axisLine={{ stroke: 'var(--border-color)' }}
                tickLine={false}
                minTickGap={30}
              />
              <YAxis
                tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={v => {
                  if (isAmountMasked()) return '••';
                  const sign = v < 0 ? '-' : '';
                  const abs = Math.abs(v);
                  return abs >= 100000 ? `${sign}${(abs / 100000).toFixed(1)}L` : abs >= 1000 ? `${sign}${(abs / 1000).toFixed(0)}k` : `${v}`;
                }}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const item = payload[0].payload;
                  return (
                    <div style={{
                      background: 'var(--surface)',
                      color: 'var(--text-main)',
                      border: '1px solid var(--border-color)',
                      padding: '10px 14px',
                      borderRadius: '10px',
                      boxShadow: 'var(--shadow-lg)',
                      fontSize: '12px',
                    }}>
                      <div style={{ fontWeight: 700, color: 'var(--primary)' }}>
                        {new Date(`${item.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                      </div>
                      <div className="tnum" style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-main)', marginTop: '4px' }}>
                        Balance: {isAmountMasked() ? MASKED_AMOUNT : fmt.format(item.balance)}
                      </div>
                      {item.events && item.events.length > 0 && (
                        <div style={{ marginTop: '6px', borderTop: '1px solid var(--border-subtle)', paddingTop: '6px' }}>
                          {item.events.map((ev, i) => (
                            <div key={i} style={{ color: ev.includes('+') ? 'var(--chart-income)' : 'var(--chart-spend)', fontSize: '11px', fontWeight: 600 }}>
                              {ev}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }}
              />
              {hasDeficit && <ReferenceLine y={0} stroke="var(--danger)" strokeDasharray="3 3" />}
              <Area
                type="monotone"
                dataKey="balance"
                stroke={hasDeficit ? 'var(--danger)' : 'var(--primary)'}
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#forecastGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
