import { useEffect, useRef, useState } from 'react';
import { Button, Drawer } from '@common/client';
import { Link } from 'react-router-dom';
import { FiArrowUp, FiBarChart2, FiCheck, FiExternalLink, FiEye, FiMessageSquare, FiMoreHorizontal, FiPaperclip, FiPlus, FiSliders, FiTag, FiX } from 'react-icons/fi';
import api from '../api/client';
import ConfirmDialog from './ConfirmDialog';
import { apiErrorMessage } from '../utils/apiError';
import { currencyFormatter } from '../utils/format';
import CategoryReview, { CategoryPayloadPreview } from './TransactionAiSuggestions';
import AssistantDataView from './AssistantDataView';
import { getAssistantPrompts, getAttachmentPrompts } from './assistantPrompts';
import './AssistantDrawer.css';

const getError = (err, fallback) => err.response?.status === 429
  ? 'Too many AI requests. Wait a minute and try again.'
  : apiErrorMessage(err, fallback);

function getAttachmentFields(attachment) {
  const comparePeakSpending = attachment === 'spendingDrivers';
  const spendingGroup = comparePeakSpending ? 'category'
    : attachment === 'category' || attachment === 'merchant' ? attachment : undefined;
  const includeCashFlow = attachment === 'cashFlow' || comparePeakSpending;
  return { includeCashFlow, spendingGroup, comparePeakSpending,
    summaryKind: attachment && attachment !== 'merchantPayments' && !includeCashFlow && !spendingGroup ? attachment : undefined };
}

function getMerchantGuess(value) {
  const text = value?.trim();
  if (!text || text.length < 3 || text.length > 120) return null;
  const paymentQuestion = text.match(/^(.+?)\s+(?:paid|payment|payments)\s+(?:a?mount|amaunt|total)\??$/i);
  if (paymentQuestion) return paymentQuestion[1];
  return /^(?=.*[A-Z])[A-Z0-9][A-Z0-9 &'.,-]+$/.test(text) ? text : null;
}

const attachments = [
  { id: 'cashFlow', label: 'Cash flow', detail: 'Income and spending over six months' },
  { id: 'spendingDrivers', label: 'Spending drivers', detail: 'Six months of cash flow and categories for the highest-spending month' },
  { id: 'dailySpending', label: 'Highest-spending days', detail: 'Top five days in the last 90 days, excluding transfers' },
  { id: 'category', label: 'Category spending', detail: 'Top categories this month' },
  { id: 'merchant', label: 'Merchant spending', detail: 'Top merchants this month' },
  { id: 'merchantPayments', label: 'Merchant payments', detail: 'Preview matching payment amounts and dates' },
  { id: 'transfers', label: 'Outgoing transfers', detail: 'Count and total this month' },
  { id: 'splits', label: 'Bill splits', detail: 'Workspace split counts by status' },
  { id: 'budgets', label: 'Budget limits', detail: 'Workspace budget count and combined limits' },
  { id: 'goals', label: 'Savings goals', detail: 'Workspace active goals, saved amounts, and targets' },
  { id: 'bills', label: 'Recurring bills', detail: 'Workspace bill counts and expected monthly total' },
  { id: 'investments', label: 'Investments summary', detail: 'Deposit balances, monthly commitments, and recorded maturities' },
];

function SharingDetails({ attachment, response, reviewKind, account, masked, onView }) {
  const selected = attachments.find(item => item.id === attachment);
  const data = [];
  if (reviewKind) {
    data.push('Merchant names and available category and subcategory labels');
    if (reviewKind === 'transaction') data.push('Debit or credit direction for eligible transactions');
  } else {
    data.push('Your message and up to 12 recent messages from this chat');
    if (response?.cashFlow || attachment === 'cashFlow' || attachment === 'spendingDrivers')
      data.push('Monthly income and spending totals, with month labels');
    const group = response?.spending?.group ?? (attachment === 'spendingDrivers' ? 'category' : attachment);
    if (group === 'category') data.push('Category labels and their spending totals');
    if (group === 'merchant') data.push('Numbered merchant labels and spending totals');
    if (response?.merchantPayments || attachment === 'merchantPayments')
      data.push('Merchant search label, matching debit count and total, and up to ten payment dates and amounts');
    if (response?.summary) data.push(response.summary.scope + ' · ' + response.summary.metrics.map(metric => metric.label).join(', '));
    else if (selected && !['cashFlow', 'spendingDrivers', 'category', 'merchant', 'merchantPayments'].includes(attachment))
      data.push(selected.detail + (['transfers', 'investments', 'dailySpending'].includes(attachment)
        ? ' · ' + (account ? 'Selected account' : 'All owned accounts') : ' · All workspace records'));
    if (!response && ['cashFlow', 'spendingDrivers', 'category', 'merchant'].includes(attachment))
      data.push(account ? 'Scope: selected account' : 'Scope: all owned accounts');
  }
  return (
    <div className="assistant-sharing-controls">
      {!masked && response?.attachedDataJson && <button type="button" className="btn secondary"
        onClick={event => onView('Data shared with AI', response.attachedDataJson, event.currentTarget)}>View data</button>}
      <details className="assistant-sharing-details">
        <summary>{response ? 'Data shared with AI' : 'What is shared with AI?'}</summary>
        <ul>{data.map(entry => <li key={entry}>{entry}</li>)}</ul>
        <small>Common identifiers are removed where detected. Avoid entering passwords or verification codes.</small>
      </details>
    </div>
  );
}

const paymentDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const formatPaymentDate = value => paymentDate.format(new Date(value));

function MerchantPaymentCard({ data }) {
  const rows = data.recentPayments ?? [];
  return (
    <section className="assistant-payment-card" aria-label="Merchant payment results">
      <div className="assistant-payment-header">
        <div>
          <h4>{data.merchant}</h4>
          <small>{data.scope} · {formatPaymentDate(data.from)}–{formatPaymentDate(data.through)}</small>
        </div>
        <div className="assistant-payment-total">
          <strong>{currencyFormatter.format(data.totalPaid)}</strong>
          <small>{data.paymentCount} {data.paymentCount === 1 ? 'payment' : 'payments'}</small>
        </div>
      </div>
      {rows.length > 0 && (
        <details className="assistant-sharing-details">
          <summary>{rows.length === data.paymentCount ? 'Payment details' : 'Latest ' + rows.length + ' payments'}</summary>
          <table className="assistant-payment-table">
            <thead><tr><th scope="col">Date</th><th scope="col">Amount</th></tr></thead>
            <tbody>{rows.map((row, index) => <tr key={index}>
              <td>{formatPaymentDate(row.date)}</td><td>{currencyFormatter.format(row.debit)}</td>
            </tr>)}</tbody>
          </table>
        </details>
      )}
      {data.paymentCount === 0 && <small>No matching payments in this period.</small>}
    </section>
  );
}

function AttachmentPicker({ value, onChange, disabled, open, setOpen, trigger }) {
  const selected = attachments.find(item => item.id === value);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div className="assistant-attachment" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }} onKeyDown={event => {
      if (!open || event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    }}>
      <div className="assistant-attachment-chip" data-attached={Boolean(selected)}>
        <button ref={trigger} type="button" className="assistant-attachment-trigger"
          data-attached={Boolean(selected)} disabled={disabled} aria-expanded={open} aria-controls="assistant-data-options"
          onClick={() => setOpen(current => !current)}>
          <FiPaperclip size={13} aria-hidden="true" />
          <span>{selected?.label || 'Attach data'}</span>
        </button>
        {selected && <button type="button" className="assistant-attachment-remove" aria-label="Remove attachment"
          disabled={disabled} onClick={() => { onChange(''); close(); }}><FiX size={13} aria-hidden="true" /></button>}
      </div>
      <div id="assistant-data-options" className="assistant-attachment-options" hidden={!open}>
        {attachments.map(item => (
          <button key={item.id} type="button" className="assistant-attachment-option"
            aria-pressed={item.id === value} disabled={disabled} onClick={() => { onChange(item.id); close(); }}>
            <FiBarChart2 size={15} aria-hidden="true" />
            <span><strong>{item.label}</strong><small>{item.detail}</small></span>
            {item.id === value && <FiCheck size={15} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </div>
  );
}

function CashFlow({ rows }) {
  const max = Math.max(1, ...rows.flatMap(row => [row.debit, row.credit]));
  return (
    <figure className="assistant-chart">
      <figcaption>Cash flow · INR · transfers excluded</figcaption>
      {rows.map(row => (
        <div className="assistant-chart-row" key={row.month}>
          <span>{row.month}</span>
          <div>
            {[['Money out', row.debit, 'debit'], ['Money in', row.credit, 'credit']].map(([label, value, type]) => (
              <div className="assistant-chart-value" key={type}>
                <span className={type} style={{ width: (Math.max(0, value) / max * 100) + '%' }} />
                <small>{label} {currencyFormatter.format(value)}</small>
              </div>
            ))}
          </div>
        </div>
      ))}
    </figure>
  );
}

function Spending({ summary }) {
  const max = Math.max(1, ...summary.rows.map(row => row.debit));
  return (
    <figure className="assistant-chart">
      <figcaption>Spending by {summary.group} · {summary.start} to {summary.end}</figcaption>
      {summary.rows.length > 0 ? <ol className="assistant-spending-bars">
        {summary.rows.map(row => <li key={row.label} className="assistant-chart-value">
          <small>{row.label} · {currencyFormatter.format(row.debit)}</small>
          <span aria-hidden="true" style={{ width: (row.debit / max * 100) + '%' }} />
        </li>)}
      </ol> : <p>No spending recorded for this period.</p>}
      <small>Top 10 debit totals, excluding transfers. Split allocations are not included.</small>
    </figure>
  );
}

export default function AssistantDrawer({ request, onClose, dockWidth, width, onWidthChange, page, path, account, masked }) {
  const [threads, setThreads] = useState([]);
  const [thread, setThread] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [attachment, setAttachment] = useState('');
  const [merchant, setMerchant] = useState('');
  const [merchantPreview, setMerchantPreview] = useState(null);
  const [financialPreview, setFinancialPreview] = useState(null);
  const [dataView, setDataView] = useState(null);
  const dataViewTrigger = useRef(null);
  const lookup = attachment === 'merchantPayments';
  const approvedLookup = lookup && !masked && merchantPreview?.merchant === merchant.trim()
    && merchantPreview.accountId === account?.id;
  const approvedFinancial = Boolean(attachment && !lookup && !masked && financialPreview?.attachment === attachment
    && financialPreview.accountId === account?.id);
  const previewReady = approvedLookup || approvedFinancial;
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const attachmentTrigger = useRef(null);
  const [rename, setRename] = useState(null);
  const [error, setError] = useState('');
  const [confirmDeleteThread, setConfirmDeleteThread] = useState(false);
  const [review, setReview] = useState(null);
  const [pending, setPending] = useState('');
  const reviewSequence = useRef(0);
  const transcript = useRef(null);
  const composer = useRef(null);
  const open = Boolean(request);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api.get('/assistant/threads', { signal: controller.signal })
      .then(({ data }) => setThreads(data))
      .catch(err => {
        if (!controller.signal.aborted) setError(getError(err, 'Could not load past chats.'));
      });
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    const list = transcript.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [thread, open, review, pending, error, previewReady]);

  const newChat = () => {
    setThread(null);
    setMessage('');
    setError('');
    setAttachment('');
    setMerchantPreview(null);
    setFinancialPreview(null);
    setRename(null);
    setReview(null);
  };

  const run = async (action) => {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (err) { setError(getError(err, 'Could not complete the request.')); }
    finally { setBusy(false); }
  };

  const reviewPage = path === '/transactions' || path === '/merchants';
  const selectionName = path === '/merchants' ? 'merchants' : 'transactions';
  const startReview = (text = 'Categorize my selected ' + selectionName) => {
    setError('');
    if (!request?.selection?.length || request.selection.length > 25) {
      setError('Select 1 to 25 ' + selectionName + (dockWidth ? '.' : ', then reopen Ask AI.'));
      return;
    }
    setReview({ ...request, id: ++reviewSequence.current, text, after: thread?.messages.length ?? 0 });
    setMessage('');
  };

  const prompt = (text, data = '') => {
    setMessage(text);
    setAttachment(data);
    composer.current?.focus();
  };

  const send = (event) => {
    event.preventDefault();
    const text = message.trim();
    if (busy || !text || (attachment && !previewReady)) return;
    if (reviewPage && /^(?:please\s+)?(?:categorize|categorise|suggest categories for)\s+(?:(?:my|the)\s+)?(?:selected|these)\s+(?:transactions|merchants|rows)[.!?]?$/i.test(text)) {
      startReview(text);
      return;
    }
    setPending(text);
    run(async () => {
      try {
        const { data } = await api.post('/assistant/messages', {
          threadId: thread?.id, message: text, accountId: account?.id,
          ...getAttachmentFields(attachment),
          attachmentFingerprint: approvedFinancial ? financialPreview.fingerprint : undefined,
          merchant: lookup ? merchant.trim() : undefined,
          merchantFingerprint: lookup ? merchantPreview.fingerprint : undefined,
        });
        setThread(data);
        setMessage('');
        setAttachment('');
        setMerchantPreview(null);
        setFinancialPreview(null);
        setThreads(items => [{ id: data.id, title: data.title }, ...items.filter(item => item.id !== data.id)]);
      } catch (err) {
        if (err.response?.status === 409) {
          setMerchantPreview(null);
          setFinancialPreview(null);
        }
        throw err;
      } finally {
        setPending('');
      }
    });
  };

  const previewPayments = () => run(async () => {
    setMerchantPreview(null);
    const name = merchant.trim();
    const accountId = account?.id;
    const { data } = await api.post('/assistant/merchant-payments/preview', { merchant: name, accountId });
    setMerchantPreview({ ...data, merchant: name, accountId });
  });

  const previewFinancial = () => run(async () => {
    setFinancialPreview(null);
    const accountId = account?.id;
    const { data } = await api.post('/assistant/messages', {
      message: '', accountId, ...getAttachmentFields(attachment), previewAttachment: true,
    });
    setFinancialPreview({ ...data, attachment, accountId });
  });

  const openThread = (id) => {
    if (!id) { newChat(); return; }
    run(async () => {
      const { data } = await api.get('/assistant/threads/' + id);
      setThread(data);
      setMessage('');
      setAttachment('');
      setMerchantPreview(null);
      setFinancialPreview(null);
      setRename(null);
      setReview(null);
    });
  };

  const deleteThread = () => {
    if (!thread) return;
    setConfirmDeleteThread(true);
  };
  const executeDeleteThread = () => {
    if (!thread) return;
    setConfirmDeleteThread(false);
    run(async () => {
      await api.delete('/assistant/threads/' + thread.id);
      setThreads(items => items.filter(item => item.id !== thread.id));
      newChat();
    });
  };

  const renameThread = (event) => {
    event.preventDefault();
    if (!thread || !rename?.trim()) return;
    run(async () => {
      const { data } = await api.patch('/assistant/threads/' + thread.id, { title: rename.trim() });
      setThread(data);
      setThreads(items => items.map(item => item.id === data.id ? { ...item, title: data.title } : item));
      setRename(null);
    });
  };

  const messages = thread?.messages || [];
  const merchantGuess = getMerchantGuess(message);
  const openMerchantLookup = name => {
    setMerchant(name);
    setMerchantPreview(null);
    setAttachment('merchantPayments');
    if (!message.trim()) setMessage('How much did I pay ' + name + '?');
  };
  const lastUserMessage = messages.at(-2);
  const recentMerchantGuess = lastUserMessage && !lastUserMessage.isAssistant ? getMerchantGuess(lastUserMessage.text) : null;
  const attachmentPrompts = attachment ? getAttachmentPrompts(attachment) : [];
  const suggestDailySpending = (!attachment || attachment === 'cashFlow')
    && /\b(?:day|date)\b/i.test(message) && /\b(?:spend|spent|spending)\b/i.test(message);
  const suggestSpendingDrivers = !suggestDailySpending && (!attachment || attachment === 'cashFlow')
    && /\b(?:spend(?:ing|s)?|expenses?)\b/i.test(message)
    && /\b(?:why|how|what|lot|most|high|more|much)\b/i.test(message);
  const selectedCount = request?.selection?.length ?? 0;
  const canReview = selectedCount > 0 && selectedCount <= 25;
  const viewData = (title, json, trigger) => {
    dataViewTrigger.current = trigger;
    setDataView({ title, json });
  };
  const backToChat = () => {
    setDataView(null);
    requestAnimationFrame(() => dataViewTrigger.current?.focus());
  };
  const showingData = Boolean(dataView && !masked);
  const previewJson = approvedLookup ? merchantPreview.attachedDataJson : financialPreview?.attachedDataJson;
  const close = () => {
    if (showingData) {
      backToChat();
      return;
    }
    if (attachmentOpen) {
      setAttachmentOpen(false);
      attachmentTrigger.current?.focus();
      return;
    }
    setReview(null);
    onClose();
  };

  const renderMessages = (items, offset = 0) => items.map((item, index) => (
    <li key={offset + index} className={item.isAssistant ? 'assistant-reply' : 'assistant-user'}>
      {item.isAssistant
        ? <span className="assistant-role">Assistant</span>
        : <span className="sr-only">You</span>}
      <p>{masked ? 'Message hidden by privacy mode.' : item.isAssistant
        ? item.text.split(/(\*\*[^*\n]+\*\*)/).map((part, index) => index % 2
          ? <strong key={index}>{part.slice(2, -2)}</strong> : part)
        : item.text}</p>
      {!masked && item.cashFlow && <CashFlow rows={item.cashFlow} />}
      {!masked && item.spending && <Spending summary={item.spending} />}
      {!masked && item.summary && (
        <figure className="assistant-chart">
          <figcaption>{item.summary.title} · {item.summary.scope}</figcaption>
          <dl className="assistant-summary">
            {item.summary.metrics.map(metric => (
              <div key={metric.label}>
                <dt>{metric.label}</dt>
                <dd>{metric.currency ? currencyFormatter.format(metric.value) : metric.value.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
        </figure>
      )}
      {!masked && item.merchantPayments && <MerchantPaymentCard data={item.merchantPayments} />}
      {item.isAssistant && <SharingDetails response={item} masked={masked} onView={viewData} />}
      {item.isAssistant && offset + index === messages.length - 1 && !item.merchantPayments
        && recentMerchantGuess && !lookup && !masked && (
          <button type="button" className="btn secondary assistant-merchant-followup" disabled={busy}
            onClick={() => openMerchantLookup(recentMerchantGuess)}>Look up merchant payments</button>
        )}
    </li>
  ));

  return (
    <Drawer open={open} onClose={close} title="AI assistant" width={width} onWidthChange={onWidthChange}
      minWidth={320} modal={!dockWidth}>
      {showingData && <div className="assistant-data-shell" onKeyDown={event => {
        if (dockWidth && event.key === 'Escape' && !event.defaultPrevented) backToChat();
      }}><AssistantDataView data={dataView} onBack={backToChat} /></div>}
      <div className="assistant-drawer" hidden={showingData} onKeyDown={event => {
        if (dockWidth && event.key === 'Escape' && !event.defaultPrevented) close();
      }}>
        <header className="assistant-top">
          <div className="assistant-context">
            <span className="assistant-context-chip" title={`${page} · ${account?.bankName || 'All accounts'}`}>
              <i aria-hidden="true" />
              <span>{page} · {account?.bankName || 'All accounts'}</span>
            </span>
            <div className="assistant-context-links">
              <Link to="/settings?tab=ai" onClick={close}>
                <FiSliders size={12} aria-hidden="true" /> AI settings
              </Link>
              <a href="https://aistudio.google.com/rate-limit?timeRange=last-28-days" target="_blank" rel="noreferrer">
                Gemini limits <FiExternalLink size={11} aria-hidden="true" />
              </a>
            </div>
          </div>
          <div className="assistant-history">
            <label><span className="sr-only">Past chats</span>
              <select className="field-select" value={thread?.id || ''} disabled={busy} onChange={event => openThread(event.target.value)}>
                <option value="">Past chats</option>
                {threads.map((item, index) => <option key={item.id} value={item.id}>{masked ? 'Saved conversation ' + (index + 1) : item.title}</option>)}
              </select>
            </label>
            <Button variant="secondary" disabled={busy || (!thread && !message && !review)} onClick={newChat}>
              <FiPlus size={14} aria-hidden="true" /> New chat
            </Button>
            {thread && (
              <details className="assistant-chat-options">
                <summary aria-label="Manage chat" title="Manage chat">
                  <FiMoreHorizontal size={16} aria-hidden="true" />
                </summary>
                <div className="assistant-chat-menu">
                  <Button variant="secondary" disabled={busy || masked} onClick={() => setRename(thread.title)}>Rename</Button>
                  <Button variant="danger" disabled={busy} onClick={deleteThread}>Delete</Button>
                </div>
              </details>
            )}
          </div>
          {rename !== null && !masked && (
            <form className="assistant-rename-form" onSubmit={renameThread}>
              <label htmlFor="assistant-thread-title">Chat title</label>
              <div className="assistant-rename-row">
                <input id="assistant-thread-title" className="field-input" value={rename}
                  onChange={event => setRename(event.target.value)} maxLength={70} disabled={busy} />
                <Button type="submit" disabled={busy || !rename.trim()}>Save</Button>
                <Button type="button" variant="secondary" onClick={() => setRename(null)}>Cancel</Button>
              </div>
            </form>
          )}
        </header>

        <div ref={transcript} className="assistant-transcript">
          {!messages.length && !review && !pending && !attachment && (
            <div className="assistant-welcome">
              <span className="assistant-welcome-icon" aria-hidden="true"><FiMessageSquare size={22} /></span>
              <h3>What would you like to do?</h3>
              <p className="assistant-welcome-sub">Ask questions about your statements, spending trends, or attach a scoped summary.</p>
              <div className="assistant-prompts">
                {getAssistantPrompts(path).map(([label, text, data]) => (
                  <button key={label} type="button" className="btn secondary" disabled={busy} onClick={() => prompt(text, data)}>
                    {data ? <FiBarChart2 size={14} aria-hidden="true" /> : <FiMessageSquare size={14} aria-hidden="true" />} {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <ol className="assistant-messages" aria-label="Conversation" aria-live="polite">
            {renderMessages(review ? messages.slice(0, review.after) : messages)}
            {review && (
              <>
                <li className="assistant-user"><span className="sr-only">You</span><p>{review.text}</p></li>
                <li className="assistant-reply">
                  <span className="assistant-role">Category suggestions</span>
                  <SharingDetails reviewKind={review.kind ?? 'transaction'} />
                  {review.previewFingerprint
                    ? <CategoryReview key={review.id} selection={review.selection} kind={review.kind} masked={masked}
                        previewFingerprint={review.previewFingerprint} onApplied={review.onApplied}
                        onReviewAgain={() => setReview(current => ({ ...current, previewFingerprint: null }))} />
                    : <CategoryPayloadPreview key={review.id} selection={review.selection} kind={review.kind} masked={masked}
                        onConfirm={previewFingerprint => setReview(current => ({ ...current, previewFingerprint }))}
                        onCancel={() => setReview(null)} />}
                </li>
                {renderMessages(messages.slice(review.after), review.after)}
              </>
            )}
            {pending && <>
              <li className="assistant-user"><span className="sr-only">You</span><p>{masked ? 'Message hidden by privacy mode.' : pending}</p></li>
              <li className="assistant-reply assistant-reply-pending" role="status">
                <span className="assistant-typing" aria-hidden="true"><i /><i /><i /></span>
                <span>Assistant is replying…</span>
              </li>
            </>}
          </ol>
          {error && <p className="assistant-error" role="alert">{error}</p>}
        </div>

        <form className="assistant-composer assistant-chat-input" onSubmit={send}>
          {merchantGuess && !lookup && !pending && <button type="button" className="btn secondary assistant-inline-suggestion" disabled={busy}
            onClick={() => openMerchantLookup(merchantGuess)}>
            Preview merchant payments
          </button>}
          {lookup && !approvedLookup && (
            <div className="assistant-lookup-card">
              <h4>Merchant payment lookup</h4>
              <label htmlFor="assistant-merchant">Merchant name</label>
              <div className="assistant-lookup-row">
                <input id="assistant-merchant" className="field-input" value={merchant} maxLength={120}
                  disabled={busy || masked} onChange={event => { setMerchant(event.target.value); setMerchantPreview(null); }}
                  onKeyDown={event => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    if (!busy && !masked && merchant.trim().length >= 3) previewPayments();
                  }} />
                <Button type="button" variant="secondary" disabled={busy || masked || merchant.trim().length < 3}
                  onClick={previewPayments}>Preview</Button>
              </div>
              <small>{masked ? 'Turn off privacy mode to review the payment data.' : 'Preview uses the selected account, or all your accounts when none is selected. It does not contact Gemini.'}</small>
            </div>
          )}
          {attachmentPrompts.length > 0 && !pending && (
            <div className="assistant-attachment-prompts" role="group" aria-label="Suggested messages for this attachment">
              <small>Suggested messages</small>
              <div className="assistant-prompts">
                {attachmentPrompts.map(([label, text]) => (
                  <button key={label} type="button" className="btn secondary" disabled={busy}
                    onClick={() => prompt(text, attachment)}>{label}</button>
                ))}
              </div>
            </div>
          )}
          {reviewPage && !canReview && !attachment && !message.trim() && <small className="assistant-hint">Select 1 to 25 {selectionName}{dockWidth ? ' on the page.' : ' before opening Ask AI.'}</small>}
          {suggestDailySpending && !pending && (
            <button type="button" className="btn secondary assistant-inline-suggestion" disabled={busy} onClick={() => setAttachment('dailySpending')}>
              <FiBarChart2 size={14} aria-hidden="true" /> Attach highest-spending days
            </button>
          )}
          {suggestSpendingDrivers && !pending && (
            <button type="button" className="btn secondary assistant-inline-suggestion" disabled={busy} onClick={() => setAttachment('spendingDrivers')}>
              <FiBarChart2 size={14} aria-hidden="true" /> Attach spending drivers
            </button>
          )}
          {path === '/investments' && !attachment && message.trim() && !pending && (
            <button type="button" className="btn secondary assistant-inline-suggestion" disabled={busy} onClick={() => setAttachment('investments')}>
              <FiBarChart2 size={14} aria-hidden="true" /> Attach investments summary
            </button>
          )}

          <div className="assistant-composer-box">
            {attachment && !lookup && !approvedFinancial && !pending && (
              <div className="assistant-attachment-bar assistant-attachment-bar--pending">
                <span>{masked ? 'Turn off privacy mode to review the data.' : 'Preview required before sending with data.'}</span>
                <button type="button" className="assistant-bar-btn" disabled={busy || masked} onClick={previewFinancial}>
                  <FiEye size={13} aria-hidden="true" /> Preview data
                </button>
              </div>
            )}
            {previewReady && !pending && (
              <div className="assistant-attachment-bar assistant-attachment-bar--ready" role="status">
                <div className="assistant-attachment-bar-meta">
                  <span className="assistant-ready-dot" aria-hidden="true" />
                  <span>
                    <strong>{approvedLookup ? 'Payment data ready' : `${attachments.find(item => item.id === attachment)?.label} ready`}</strong>
                    {approvedLookup
                      ? <small>{merchantPreview.data.merchant} · {currencyFormatter.format(merchantPreview.data.totalPaid)} · {merchantPreview.data.paymentCount} payments</small>
                      : <small>Only sent when you choose Send with data</small>}
                  </span>
                </div>
                <div className="assistant-attachment-bar-actions">
                  <button type="button" className="assistant-bar-btn"
                    onClick={event => viewData('Sharing preview', previewJson, event.currentTarget)}>
                    <FiEye size={13} aria-hidden="true" /> View preview
                  </button>
                  {approvedLookup && <button type="button" className="assistant-bar-btn" disabled={busy}
                    onClick={() => setMerchantPreview(null)}>Edit</button>}
                </div>
              </div>
            )}
            <label htmlFor="assistant-question" className="sr-only">Message</label>
            <textarea ref={composer} id="assistant-question" className="assistant-textarea" rows={2} maxLength={4000}
              placeholder="Ask about your finances…"
              value={message} disabled={busy} onChange={event => setMessage(event.target.value)} aria-describedby="assistant-sharing"
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form.requestSubmit();
              }} />
            <div className="assistant-composer-toolbar">
              <div className="assistant-composer-tools">
                <AttachmentPicker value={attachment} onChange={next => { setAttachment(next); setMerchantPreview(null); setFinancialPreview(null); }} disabled={busy}
                  open={attachmentOpen} setOpen={setAttachmentOpen} trigger={attachmentTrigger} />
                {reviewPage && selectedCount > 0 && (
                  <button type="button" className="assistant-tool-btn" disabled={busy || !canReview} onClick={() => startReview()}>
                    <FiTag size={13} aria-hidden="true" /> Categorize {selectedCount}
                  </button>
                )}
              </div>
              <Button type="submit" className="assistant-send-btn" data-labeled={Boolean(attachment)}
                disabled={busy || !message.trim() || (attachment && !previewReady)}
                aria-label={attachment ? 'Send message with data' : 'Send message'}
                title={attachment ? 'Send message with data' : 'Send message'}>
                {attachment ? <><span>Send with data</span><FiArrowUp size={15} aria-hidden="true" /></> : <FiArrowUp size={17} aria-hidden="true" />}
              </Button>
            </div>
          </div>

          <div id="assistant-sharing" className="assistant-sharing-footer">
            <small>{attachment ? 'One-time attachment for this message.' : 'No new account data attached.'}</small>
            <SharingDetails attachment={attachment} account={account} />
          </div>
        </form>
      </div>
      <ConfirmDialog
        open={confirmDeleteThread}
        title="Delete chat?"
        message="Delete this chat and its saved messages?"
        confirmLabel="Delete"
        danger
        onConfirm={executeDeleteThread}
        onCancel={() => setConfirmDeleteThread(false)}
      />
    </Drawer>
  );
}
