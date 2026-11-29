import { useRef, useEffect, useState } from 'react';
import { Button } from '@common/client';
import { FiArrowLeft } from 'react-icons/fi';
import { currencyFormatter } from '../utils/format';

const money = value => currencyFormatter.format(value);

function DataTable({ caption, columns, rows }) {
  return (
    <table className="assistant-data-table">
      <caption>{caption}</caption>
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.length === 0 ? <tr><td colSpan={columns.length}>No results for this scope.</td></tr>
        : rows.map((row, index) => <tr key={index}>{row.map((cell, position) =>
          <td key={position}>{cell}</td>)}</tr>)}</tbody>
    </table>
  );
}

function readAttachment(json) {
  try { return JSON.parse(json); }
  catch { return null; }
}

export default function AssistantDataView({ data, onBack }) {
  const [raw, setRaw] = useState(false);
  const back = useRef(null);
  useEffect(() => { back.current?.focus(); }, []);
  const parsed = readAttachment(data.json);
  const { CashFlow, Spending, Summary, MerchantPayments } = parsed ?? {};
  const hasTable = Boolean(CashFlow || Spending || Summary || MerchantPayments);
  return (
    <section className="assistant-data-view" aria-labelledby="assistant-data-title">
      <header>
        <button ref={back} type="button" className="btn secondary" onClick={onBack}><FiArrowLeft aria-hidden="true" /> Back to chat</button>
        <h3 id="assistant-data-title">{data.title}</h3>
        {hasTable && <div className="assistant-actions" role="group" aria-label="Data display">
          <Button type="button" aria-pressed={!raw} variant={raw ? 'secondary' : 'primary'} onClick={() => setRaw(false)}>Summary</Button>
          <Button type="button" aria-pressed={raw} variant={raw ? 'primary' : 'secondary'} onClick={() => setRaw(true)}>Raw JSON</Button>
        </div>}
      </header>
      <div className="assistant-data-body">
        {raw || !hasTable ? <pre tabIndex={0} aria-label="Database results shared with AI">{data.json}</pre> : <>
          {CashFlow && <DataTable caption="Cash flow · INR" columns={['Month', 'Money out', 'Money in']}
            rows={CashFlow.map(row => [row.Month, money(row.Debit), money(row.Credit)])} />}
          {Spending && <DataTable caption={`Spending by ${Spending.Group} · ${Spending.Start} to ${Spending.End}`}
            columns={['Group', 'Amount']} rows={Spending.Rows.map(row => [row.Label, money(row.Debit)])} />}
          {Summary && <DataTable caption={`${Summary.Title} · ${Summary.Scope}`}
            columns={['Metric', 'Value']} rows={Summary.Metrics.map(metric => [metric.Label, metric.Currency ? money(metric.Value) : metric.Value])} />}
          {MerchantPayments && <>
            <p className="assistant-data-total"><strong>{money(MerchantPayments.TotalPaid)}</strong> across {MerchantPayments.PaymentCount} payments</p>
            <DataTable caption={`${MerchantPayments.Merchant} · ${MerchantPayments.From} to ${MerchantPayments.Through}`}
              columns={['Date', 'Amount']} rows={MerchantPayments.RecentPayments.map(row => [row.Date, money(row.Debit)])} />
          </>}
        </>}
      </div>
    </section>
  );
}
