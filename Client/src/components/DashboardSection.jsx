import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FiChevronRight } from 'react-icons/fi';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import DateRangePicker from './Daterangepicker';
import RequestError from './RequestError';
import { LoadingState } from './LoadingState';
import { currencyFormatter } from '../utils/format';
import './DashboardSection.css';

export function DashboardSection({ title, description, controls, children, showHeading = true }) {
  return <section className="analysis-page" aria-label={title}>
    {showHeading && <header className="analysis-header"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>
      {controls && <div className="analysis-controls">{controls}</div>}</header>}
    {children}
  </section>;
}

export function Panel({ title, description, children, aside }) {
  return <section className="analysis-panel"><header><div><h2>{title}</h2>{description && <p className="analysis-note">{description}</p>}</div>{aside}</header>{children}</section>;
}

export function SourceState({ resource, children }) {
  if (resource.error) return <RequestError error={resource.error} onRetry={resource.retry} />;
  return resource.loading ? <LoadingState variant="card" message="Loading records…" /> : children;
}

export function Period({ range, onChange }) {
  return <DateRangePicker value={range} onChange={onChange} showTime={false} align="left" placeholder={range.start && !range.end
    ? `From ${range.start.toLocaleDateString('en-IN')}` : 'All Time'} />;
}

export function RecordsTable({ label, headings, numeric, rows, empty }) {
  const [limit, setLimit] = useState(12);
  if (!rows.length) return <p className="analysis-empty">{empty}</p>;
  const alignment = index => numeric.includes(index) ? 'is-numeric' : undefined;
  return <><div className="analysis-scroll" role="region" aria-label={label} tabIndex={0}>
    <table aria-label={label}><thead><tr>{headings.map((h,i) => <th key={h} scope="col" className={alignment(i)}>{h}</th>)}</tr></thead>
      <tbody>{rows.slice(0, limit).map(({ key, cells }) => <tr key={key}>{cells.map((cell, index) =>
        <td key={headings[index]} className={alignment(index)}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>{rows.length > 12 && <footer className="analysis-table-footer"><span>Showing {Math.min(limit, rows.length)} of {rows.length}</span>
    {rows.length > limit && <button type="button" className="btn btn--outline" onClick={() => setLimit(n => n + 24)}>Show more</button>}</footer>}</>;
}

export function MonthlyChart({ data, series, money = false }) {
  if (!data.length) return <p className="analysis-empty">No dated records in this period.</p>;
  return <><div className="analysis-key">{series.map(s => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</div>
    <ResponsiveContainer width="100%" height={200}><BarChart data={data} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
      <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
      <XAxis dataKey="label" minTickGap={16} axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
      <YAxis width={58} axisLine={false} tickLine={false} allowDecimals={money} tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
        tickFormatter={v => (money ? '₹' : '') + Intl.NumberFormat('en-IN', { notation: 'compact' }).format(v)} />
      <Tooltip formatter={v => money ? currencyFormatter.format(v) : v} contentStyle={{ background: 'var(--card-bg)', borderColor: 'var(--border)', borderRadius: 8 }} />
      {series.map(s => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4,4,0,0]} maxBarSize={34} />)}
    </BarChart></ResponsiveContainer></>;
}

export function TransactionLink({ accountId, children }) {
  return <Link className="analysis-record-link" to={`/transactions?accountId=${accountId}`}>{children}<FiChevronRight aria-hidden="true" /></Link>;
}
