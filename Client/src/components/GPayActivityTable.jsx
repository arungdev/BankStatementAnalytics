import { useEffect, useRef, useState } from 'react';
import TablePageTransition from './TablePageTransition';
import { Avatar } from '@common/client';
import Pagination from './Pagination';
import { currencyFormatter, maskName } from '../utils/format';
import './GPayActivityTable.css';

const unpack = record => {
  try { return JSON.parse(record.source.data); } catch { return {}; }
};
const timestamp = value => {
  const normalized = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+)?$/.test(value)
    ? `${value.length === 10 ? `${value}T00:00:00` : value}+05:30`
    : value;
  const result = new Date(normalized).getTime();
  return Number.isFinite(result) ? result : 0;
};
const dateParts = value => {
  if (!value || !timestamp(value)) return ['—', ''];
  const date = new Date(timestamp(value));
  const options = { timeZone: 'Asia/Kolkata' };
  return [date.toLocaleDateString('en-GB', { ...options, day: '2-digit' }), date.toLocaleDateString('en-GB', { ...options, month: 'short', year: '2-digit' })];
};

export default function GPayActivityTable({ records, kind, onBank, onSelect, selectedId, page, onPageChange, pageSize, onPageSizeChange, sort, onSortChange, totalCount, loading = false, pageKey }) {
  const scrollRef = useRef(null);
  useEffect(() => { if (!loading) scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' }); }, [pageKey, loading]);
  const [loadedAt] = useState(() => Date.now());
  const vouchers = kind === 'vouchers';
  const showBank = kind === 'activities';
  const rows = records.map(record => {
    const data = unpack(record);
    return { record, data, name: data.CounterPartyName || data.Description || data.Summary || data.Type || 'Unnamed payment', date: data.Timestamp || data.Time || data.Date || data.ExpiryTimestamp };
  });
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = Math.min(page + 1, totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const visible = rows;
  const changeSort = field => onSortChange({ field, direction: sort.field === field && sort.direction === 'desc' ? 'asc' : 'desc' });
  const header = (field, label) => <th scope="col" aria-sort={sort.field === field ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}><button type="button" onClick={() => changeSort(field)}>{label}<span aria-hidden="true">{sort.field === field ? sort.direction === 'asc' ? '▴' : '▾' : '↕'}</span></button></th>;
  return <div className="gpay-activity-list">
    <TablePageTransition loading={loading} pageKey={pageKey}>
    <div ref={scrollRef} className="gpay-activity-scroll" tabIndex={0} aria-label="GPay records table, scroll for more rows">
      <table className={`gpay-activity-table${showBank ? ' has-bank' : ''}`}>
        <thead><tr>{header('date', vouchers ? 'Expires' : 'Date')}{header('name', 'Description')}<th scope="col">{kind === 'orders' ? 'Status / method' : 'Status'}</th>{showBank && <th scope="col">Bank match</th>}{vouchers ? <th scope="col">Voucher code</th> : header('amount', 'Amount')}</tr></thead>
        <tbody>{visible.map(row => {
          const { record, data, name } = row;
          const [day, month] = dateParts(row.date);
          const state = vouchers ? (!row.date || !timestamp(row.date) ? 'Expiry unknown' : timestamp(row.date) > loadedAt ? 'Not expired' : 'Expired') : data.Status || 'Earned';
          // Direction comes only from explicit source facts, never the merchant name.
          const direction = kind === 'rewards' || data.Type === 'Received' ? 'credit' : ['Paid', 'Sent'].includes(data.Type) ? 'debit' : '';
          return <tr key={record.id} className={selectedId === record.id ? 'is-selected' : ''} onClick={event => onSelect?.(record, event.currentTarget)}>
            <td className="gpay-activity-date"><div className="gpay-date-badge"><strong>{day}</strong><small>{month}</small></div></td>
            <td><div className="gpay-activity-merchant"><Avatar name={maskName(name) || '?'} size={36} /><div><button type="button" className="gpay-activity-detail-link" aria-label={`View details: ${maskName(name)}`} aria-expanded={selectedId === record.id} title={maskName(name)}>{maskName(name)}</button><div className="gpay-activity-meta">{record.source?.profileId && <span className="gpay-activity-account">{maskName(record.profileName || 'GPay profile')}</span>}{data.AccountSuffix && <span className="gpay-activity-account">Account ••••{data.AccountSuffix}</span>}<span title={maskName(data.RefId || data.TransactionId || data.Details)}>{maskName(data.RefId || data.TransactionId || data.Details)}</span></div></div></div></td>
            <td><span className={`gpay-activity-status ${state === 'Completed' || state === 'Complete' || state === 'Earned' || state === 'Not expired' ? 'is-complete' : state === 'Failed' || state === 'Expired' ? 'is-failed' : state === 'Pending' ? 'is-pending' : ''}`}>{state}</span>{data.PaymentMethod && <small>{maskName(data.PaymentMethod)}</small>}</td>
            {showBank && <td>{record.bankMatch?.bank ? <button type="button" className="btn btn--outline" title={record.bankMatch.reason} onClick={event => { event.stopPropagation(); onBank?.(record); }}>View transaction</button> : record.bankMatch?.status === 'Ambiguous' ? <button type="button" className="gpay-activity-match-options" title={record.bankMatch.reason} aria-label={`View possible bank matches for ${maskName(name)}, ${currencyFormatter.format(data.Amount ?? 0)}`} aria-expanded={selectedId === record.id}>{record.bankMatch.candidates?.length ? `${record.bankMatch.candidates.length} possible match${record.bankMatch.candidates.length === 1 ? '' : 'es'}` : 'Possible matches'}<small>Not linked · View details</small></button> : <span className={`gpay-activity-bank-state${record.bankMatch?.status === 'Ready' ? ' is-awaiting' : ''}`} title={record.bankMatch?.reason}>{record.bankMatch?.status === 'Ready' ? 'Awaiting match' : record.bankMatch?.status || 'Not linked'}</span>}</td>}
            <td className={`gpay-activity-amount ${direction ? `is-${direction}` : ''}`}>{vouchers ? maskName(data.Code) : <>{direction === 'credit' ? '+' : direction === 'debit' ? '−' : ''}{currencyFormatter.format(data.Amount ?? 0)}</>}</td>
          </tr>;
        })}{rows.length === 0 && (loading
      ? [0, 1, 2, 3, 4].map(i => (
          <tr key={`skel-${i}`} aria-hidden="true">
            <td colSpan={showBank ? 5 : 4} style={{ padding: '12px 14px' }}>
              <div style={{
                height: 22, borderRadius: 6,
                background: 'linear-gradient(90deg, var(--surface-2) 25%, var(--border-subtle) 50%, var(--surface-2) 75%)',
                backgroundSize: '200% 100%',
                animation: 'shimmer 1.4s infinite',
              }} />
            </td>
          </tr>
        ))
      : <tr><td colSpan={showBank ? 5 : 4} className="gpay-activity-empty">No matching records. Try changing the search or filters.</td></tr>)}</tbody>
      </table>
    </div>
    </TablePageTransition>
    <Pagination loading={loading} currentPage={currentPage} totalPages={totalPages} itemsPerPage={pageSize} currentCount={visible.length} totalCount={totalCount} startIndex={startIndex} itemLabel="records" onPageChange={value => onPageChange(value - 1)} onItemsPerPageChange={onPageSizeChange} />
  </div>;
}
