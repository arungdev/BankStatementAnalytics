import './LoadingState.css';

const toCssSize = (value) => (typeof value === 'number' ? `${value}px` : value);

/**
 * Reusable circular spinner.
 * Pass `label` to expose an accessible status role; omit for decorative/inline use.
 */
export function Spinner({
  size = 'md',
  tone = 'primary',
  label,
  className = '',
  style,
}) {
  const classes = [
    'ui-spinner',
    `ui-spinner--${size}`,
    tone !== 'primary' ? `ui-spinner--${tone}` : '',
    className,
  ].filter(Boolean).join(' ');

  if (label) {
    return (
      <span className={classes} style={style} role="status" aria-label={label} />
    );
  }
  return <span className={classes} style={style} aria-hidden="true" />;
}

/**
 * Single shimmering skeleton block. Theme-aware and reduced-motion safe.
 */
export function Skeleton({
  w,
  h,
  width = '100%',
  height = 16,
  r,
  radius = 6,
  circle = false,
  className = '',
  style,
}) {
  const resolvedW = w ?? width;
  const resolvedH = h ?? height;
  const resolvedR = r ?? radius;
  return (
    <span
      aria-hidden="true"
      className={`ui-skeleton${circle ? ' ui-skeleton--circle' : ''}${className ? ` ${className}` : ''}`}
      style={{
        width: toCssSize(circle ? resolvedH : resolvedW),
        height: toCssSize(resolvedH),
        borderRadius: circle ? '999px' : toCssSize(resolvedR),
        ...style,
      }}
    />
  );
}

const ROW_WIDTHS = [
  ['34%', '20%', '16%', '14%', '12%'],
  ['26%', '24%', '18%', '12%', '14%'],
  ['38%', '18%', '14%', '16%', '10%'],
  ['30%', '22%', '20%', '10%', '14%'],
  ['28%', '26%', '16%', '14%', '12%'],
];

/**
 * Stacked skeleton rows for tables, lists, and slide-over drawers.
 */
export function SkeletonRows({
  count = 5,
  columns = 4,
  compact = false,
  table = false,
  showAvatar = false,
  label,
  className = '',
}) {
  const colCount = Math.max(1, Math.min(columns, 5));
  return (
    <div
      className={`ui-skeleton-rows${table ? ' ui-skeleton-rows--table' : ''}${className ? ` ${className}` : ''}`}
      role={label ? 'status' : undefined}
      aria-live={label ? 'polite' : undefined}
      aria-busy={label ? true : undefined}
    >
      {label && <span className="ui-page-skeleton-sr">{label}</span>}
      {Array.from({ length: count }).map((_, rowIdx) => {
        const pattern = ROW_WIDTHS[rowIdx % ROW_WIDTHS.length];
        return (
          <div key={rowIdx} className={`ui-skeleton-row${compact ? ' ui-skeleton-row--compact' : ''}`}>
            {showAvatar && <Skeleton height={compact ? 28 : 34} circle style={{ flexShrink: 0 }} />}
            {colCount === 1 ? (
              <Skeleton
                height={compact ? 14 : 18}
                width={pattern[0] === '34%' ? '100%' : `${70 + ((rowIdx * 11) % 28)}%`}
              />
            ) : (
              Array.from({ length: colCount }).map((__, colIdx) => (
                <Skeleton
                  key={colIdx}
                  height={compact ? 12 : 14}
                  width={pattern[colIdx]}
                  style={{ flex: colIdx === 0 ? '1 1 0' : '0 0 auto' }}
                />
              ))
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Responsive grid of card skeletons (for Bills, Goals, Budgets, Investments, etc.).
 */
export function SkeletonCardGrid({
  count = 6,
  columns = 3,
  lines = 3,
  label,
  className = '',
}) {
  const colClass = columns === 2 ? ' ui-skeleton-card-grid--cols-2' : columns === 4 ? ' ui-skeleton-card-grid--cols-4' : '';
  return (
    <div
      className={`ui-skeleton-card-grid${colClass}${className ? ` ${className}` : ''}`}
      role={label ? 'status' : undefined}
      aria-live={label ? 'polite' : undefined}
      aria-busy={label ? true : undefined}
    >
      {label && <span className="ui-page-skeleton-sr">{label}</span>}
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="ui-skeleton-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
              <Skeleton height={34} circle style={{ flexShrink: 0 }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 }}>
                <Skeleton height={13} width="68%" />
                <Skeleton height={10} width="42%" />
              </div>
            </div>
            <Skeleton height={22} width={64} radius={999} />
          </div>
          {lines >= 2 && <Skeleton height={24} width="48%" style={{ marginTop: 4 }} />}
          {lines >= 3 && <Skeleton height={8} width="100%" radius={999} />}
          {lines >= 4 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <Skeleton height={11} width="35%" />
              <Skeleton height={11} width="24%" />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Unified spinner + message component for inline, section, card, and page loads.
 */
export function LoadingState({
  message = 'Loading…',
  subtitle,
  variant = 'section',
  size,
  className = '',
  style,
}) {
  const spinnerSize = size ?? (variant === 'inline' ? 'xs' : variant === 'page' ? 'lg' : 'md');
  return (
    <div
      className={`ui-loading-state ui-loading-state--${variant}${className ? ` ${className}` : ''}`}
      style={style}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <Spinner size={spinnerSize} />
      {(message || subtitle) && (
        <div className="ui-loading-copy">
          {message && <span className="ui-loading-message">{message}</span>}
          {subtitle && <span className="ui-loading-subtitle">{subtitle}</span>}
        </div>
      )}
    </div>
  );
}

/**
 * Subtle progress bar + dimmed wrapper for refetching while keeping previous data visible.
 */
export function LoadingOverlay({
  loading = false,
  message,
  children,
  className = '',
  style,
}) {
  return (
    <div
      className={`ui-loading-overlay${loading ? ' is-loading' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      aria-busy={loading}
    >
      {loading && <div className="ui-loading-overlay-track" aria-hidden="true" />}
      <div className="ui-loading-overlay-body" inert={loading ? true : undefined}>
        {children}
      </div>
      {loading && message && (
        <div className="ui-loading-overlay-badge-wrap" role="status" aria-live="polite">
          <div className="ui-loading-overlay-badge">
            <Spinner size="xs" />
            <span>{message}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function SkeletonKpiRow({ count = 4 }) {
  return (
    <div className={`ui-page-skeleton-kpis${count === 3 ? ' ui-page-skeleton-kpis--3' : ''}`}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="ui-page-skeleton-kpi">
          <Skeleton height={11} width="46%" />
          <Skeleton height={26} width="68%" />
          <Skeleton height={10} width="54%" />
        </div>
      ))}
    </div>
  );
}

/**
 * Shape-matched page skeleton layouts for zero-layout-shift initial loading.
 * Variants: 'dashboard' | 'table' | 'cards' | 'analytics' | 'settings' | 'detail'
 */
export function PageSkeleton({
  variant = 'dashboard',
  label = 'Loading…',
  className = '',
}) {
  return (
    <div
      className={`ui-page-skeleton${className ? ` ${className}` : ''}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="ui-page-skeleton-sr">{label}</span>

      {variant === 'dashboard' && (
        <>
          <SkeletonKpiRow count={4} />
          <div className="ui-skeleton-card" style={{ padding: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Skeleton height={16} width={180} />
              <Skeleton height={26} width={110} radius={999} />
            </div>
            <Skeleton height={220} radius={10} />
          </div>
          <div className="ui-page-skeleton-grid-2">
            <div className="ui-skeleton-card">
              <Skeleton height={15} width="44%" style={{ marginBottom: 6 }} />
              <SkeletonRows count={5} columns={2} compact showAvatar />
            </div>
            <div className="ui-skeleton-card">
              <Skeleton height={15} width="48%" style={{ marginBottom: 6 }} />
              <SkeletonRows count={5} columns={2} compact showAvatar />
            </div>
          </div>
        </>
      )}

      {variant === 'analytics' && (
        <>
          <SkeletonKpiRow count={4} />
          <div className="ui-page-skeleton-grid-2">
            <div className="ui-skeleton-card" style={{ padding: 22 }}>
              <Skeleton height={15} width="42%" style={{ marginBottom: 8 }} />
              <Skeleton height={280} radius={10} />
            </div>
            <div className="ui-skeleton-card" style={{ padding: 22 }}>
              <Skeleton height={15} width="38%" style={{ marginBottom: 8 }} />
              <Skeleton height={280} radius={10} />
            </div>
          </div>
          <div className="ui-page-skeleton-table">
            <div className="ui-page-skeleton-table-head">
              <Skeleton height={11} width="26%" />
              <Skeleton height={11} width="18%" />
              <Skeleton height={11} width="16%" />
              <Skeleton height={11} width="14%" />
            </div>
            <SkeletonRows count={5} columns={4} table />
          </div>
        </>
      )}

      {variant === 'table' && (
        <>
          <div className="ui-page-skeleton-toolbar">
            <div className="ui-page-skeleton-toolbar-left">
              <Skeleton height={36} width="100%" radius={9} style={{ maxWidth: 320 }} />
              <Skeleton height={36} width={120} radius={9} />
              <Skeleton height={36} width={110} radius={9} />
            </div>
            <Skeleton height={36} width={132} radius={9} />
          </div>
          <div className="ui-page-skeleton-table">
            <div className="ui-page-skeleton-table-head">
              <Skeleton height={11} width="28%" />
              <Skeleton height={11} width="18%" />
              <Skeleton height={11} width="14%" />
              <Skeleton height={11} width="12%" />
              <Skeleton height={11} width="10%" />
            </div>
            <SkeletonRows count={8} columns={5} table showAvatar />
          </div>
        </>
      )}

      {variant === 'cards' && (
        <>
          <SkeletonKpiRow count={3} />
          <SkeletonCardGrid count={6} columns={3} lines={3} />
        </>
      )}

      {variant === 'settings' && (
        <div className="ui-page-skeleton-settings">
          <div className="ui-page-skeleton-settings-nav">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} height={34} radius={8} width={`${76 + ((i * 7) % 22)}%`} />
            ))}
          </div>
          <div className="ui-skeleton-card" style={{ padding: 24, gap: 18 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Skeleton height={20} width={190} />
              <Skeleton height={13} width="58%" />
            </div>
            <Skeleton height={44} radius={9} />
            <Skeleton height={44} radius={9} />
            <Skeleton height={92} radius={9} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <Skeleton height={36} width={96} radius={9} />
              <Skeleton height={36} width={128} radius={9} />
            </div>
          </div>
        </div>
      )}

      {variant === 'detail' && (
        <>
          <SkeletonKpiRow count={3} />
          <div className="ui-skeleton-card">
            <SkeletonRows count={6} columns={3} showAvatar />
          </div>
        </>
      )}
    </div>
  );
}

export default LoadingState;
