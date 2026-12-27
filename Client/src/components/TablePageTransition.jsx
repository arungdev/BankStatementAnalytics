import { Spinner } from './LoadingState';
import './TablePageTransition.css';

export default function TablePageTransition({ loading = false, pageKey, children, className = '', message = 'Loading page…' }) {
  return (
    <div className={`table-page-transition${loading ? ' is-loading' : ''} ${className}`} aria-busy={loading}>
      {loading && <div className="table-page-track" aria-hidden="true" />}
      <div key={pageKey} className={`table-page-content${loading ? ' is-loading' : ''}`} inert={loading ? true : undefined}>
        {children}
      </div>
      {loading && (
        <div className="table-page-loading" role="status" aria-live="polite">
          <span className="table-page-pill">
            <Spinner size="xs" />
            <span>{message}</span>
          </span>
        </div>
      )}
    </div>
  );
}
