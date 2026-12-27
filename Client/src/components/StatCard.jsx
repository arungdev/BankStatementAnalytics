/**
 * StatCard — unified KPI tile used across Overview, Trends, Insights, Reports,
 * Budgets, Goals, Bills, Investments, Merchants, and Transfers.
 *
 * The first card in a stat row renders as the branded dark-indigo hero tile
 * while sibling cards render as clean elevated surface tiles with semantic
 * top accent borders (income/emerald, spend/coral, warn/amber, primary/indigo)
 * and theme-aware contrast in both light and dark modes.
 */

import { Skeleton } from './LoadingState';

function resolveTone(valueColor, accent) {
  const raw = String(valueColor || accent || '').toLowerCase();
  if (!raw) return 'primary';
  if (
    raw.includes('income') ||
    raw.includes('success') ||
    raw.includes('34d399') ||
    raw.includes('10b981') ||
    raw.includes('059669') ||
    raw.includes('86efac') ||
    raw.includes('4ade80') ||
    raw.includes('12a594') ||
    raw.includes('16a34a') ||
    raw.includes('15803d') ||
    raw.includes('green')
  ) {
    return 'income';
  }
  if (
    raw.includes('spend') ||
    raw.includes('danger') ||
    raw.includes('f87171') ||
    raw.includes('ef4444') ||
    raw.includes('dc2626') ||
    raw.includes('fda4af') ||
    raw.includes('e5484d') ||
    raw.includes('b91c1c') ||
    raw.includes('red')
  ) {
    return 'spend';
  }
  if (
    raw.includes('warn') ||
    raw.includes('amber') ||
    raw.includes('fbbf24') ||
    raw.includes('f59e0b') ||
    raw.includes('d97706') ||
    raw.includes('b45309') ||
    raw.includes('facc15')
  ) {
    return 'warn';
  }
  return 'primary';
}

export default function StatCard({ label, value, sub, accent, valueColor, onClick, active = false, loading = false, title }) {
  // Full INR amounts (e.g. "-₹10,04,845.65") can outgrow narrow tiles; step
  // the font down by length so the value never clips awkwardly.
  const len = String(value ?? '').length;
  const sizeClass =
    len >= 16 ? 'stat-card-value--xs'
    : len >= 14 ? 'stat-card-value--sm'
    : len >= 11 ? 'stat-card-value--md'
    : '';

  const clickable = !loading && typeof onClick === 'function';
  const tone = resolveTone(valueColor, accent);
  const subIsSemantic = Boolean(accent && tone !== 'primary');

  const className = [
    'stat-card',
    `stat-card--${tone}`,
    clickable ? 'is-clickable' : '',
    active ? 'is-active' : '',
  ].filter(Boolean).join(' ');

  return (
    <div
      className={className}
      onClick={clickable ? onClick : undefined}
      onKeyDown={clickable ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(e); }
      } : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      title={title}
      aria-pressed={clickable ? active : undefined}
      aria-busy={loading || undefined}
    >
      <p className="stat-card-label">{label}</p>
      {loading ? (
        <>
          <div style={{ marginTop: 4, marginBottom: 4 }}>
            <Skeleton height={26} width="64%" radius={7} />
          </div>
          <Skeleton height={11} width="46%" radius={5} />
        </>
      ) : (
        <>
          <p className={`stat-card-value${sizeClass ? ` ${sizeClass}` : ''}${valueColor ? ' has-tone' : ''}`}>
            {value}
          </p>
          {sub && (
            <p className={`stat-card-sub${subIsSemantic ? ' has-tone' : ''}`}>
              {sub}
            </p>
          )}
        </>
      )}
    </div>
  );
}
