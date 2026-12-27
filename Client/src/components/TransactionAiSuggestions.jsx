import { useEffect, useState } from 'react';
import { Button } from '@common/client';
import api from '../api/client';
import { apiErrorMessage } from '../utils/apiError';
import { currencyFormatter } from '../utils/format';
import { LoadingState } from './LoadingState';

const transactionKey = ({ accountId, bankType, bankReference }) =>
  JSON.stringify([accountId, bankType, bankReference]);

const suggestionKey = item => item.merchantId ?? transactionKey(item.transaction);

function requestCategories(selection, kind, fields, signal) {
  if (kind === 'merchant') return api.post('/transaction-ai/merchant-suggestions', { merchantIds: selection, ...fields }, { signal });
  const transactions = selection.map(key => {
    const [accountId, bankType, ...reference] = key.split('|');
    return { accountId: Number(accountId), bankType, bankReference: reference.join('|') };
  });
  return api.post('/transaction-ai/suggestions', { transactions, ...fields }, { signal });
}

export function CategoryPayloadPreview({ selection, kind, masked, onConfirm, onCancel }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (masked) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await requestCategories(selection, kind, { preview: true }, controller.signal);
        if (!controller.signal.aborted) setPreview(data);
      } catch (err) {
        if (!controller.signal.aborted) setError(apiErrorMessage(err, 'Could not load the sharing preview.'));
      }
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [selection, kind, masked]);

  return (
    <div className="assistant-category-preview">
      {masked && <p>Turn off privacy mode to review the data before sharing.</p>}
      {!masked && error && <p role="alert">{error}</p>}
      {!masked && !error && !preview && <LoadingState variant="inline" message="Loading sharing preview…" />}
      {!masked && preview && (preview.transactions?.length ? (
        <>
          {preview.provider && <p>Provider: {preview.provider === 'gemini' ? 'Gemini' : preview.provider} · {preview.model}</p>}
          <p><strong>Merchant names to share ({preview.transactions.length})</strong></p>
          <ul>
            {preview.transactions.map(item => <li key={item.id}>{item.merchant}
              {kind !== 'merchant' && ' · ' + item.direction}</li>)}
          </ul>
          <details className="assistant-sharing-details">
            <summary>Category choices to share ({preview.options.length})</summary>
            <ul>{preview.options.map(item => <li key={item.id}>{[item.category, item.subCategory].filter(Boolean).join(' / ')}</li>)}</ul>
          </details>
          <details className="assistant-database-results">
            <summary>Raw data to share · JSON</summary>
            <pre tabIndex={0} aria-label="Category data to share">{JSON.stringify({
              transactions: preview.transactions, options: preview.options,
            }, null, 2)}</pre>
          </details>
        </>
      ) : <p>No eligible rows to share.</p>)}
      <div className="assistant-actions">
        <Button type="button" disabled={masked || !preview?.fingerprint}
          onClick={() => onConfirm(preview.fingerprint)}>Share and get suggestions</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

export default function CategoryReview({ selection, kind, previewFingerprint, onApplied, onReviewAgain, masked }) {
  const isMerchant = kind === 'merchant';
  const [suggestions, setSuggestions] = useState([]);
  const [excluded, setExcluded] = useState(new Set());
  const [busy, setBusy] = useState(true);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(0);
  const [error, setError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await requestCategories(selection, kind, { previewFingerprint }, controller.signal);
        if (!controller.signal.aborted) setSuggestions(data.suggestions);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(apiErrorMessage(err, 'Could not get category suggestions.'));
          setPreviewFailed(err.response?.status === 409);
        }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [selection, kind, previewFingerprint]);

  const checked = suggestions.filter(item => !excluded.has(suggestionKey(item)));

  const apply = async (items) => {
    setApplying(true);
    setError('');
    const completed = new Set();
    let failure = '';
    try {
      for (const { merchantId, transaction, category, subCategory } of items) {
        try {
          if (isMerchant) {
            const { data } = await api.post('/merchants/category-suggestions/apply', {
              items: [{ id: merchantId, category, subCategory }], onlyIfUncategorized: true,
            });
            if (data.updated !== 1) {
              failure ||= 'A merchant is no longer available.';
              continue;
            }
          } else {
            await api.patch('/transactions/category', { ...transaction, category, subCategory, onlyIfUncategorized: true });
          }
          completed.add(merchantId ?? transactionKey(transaction));
        } catch (err) {
          failure ||= apiErrorMessage(err, 'Could not apply a suggestion.');
        }
      }
      if (completed.size) {
        setSuggestions(current => current.filter(item => !completed.has(suggestionKey(item))));
        setApplied(count => count + completed.size);
        onApplied?.();
      }
      if (failure) setError(failure + ' Unapplied suggestions are still listed.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <section aria-label="Category review">
      {isMerchant && <p>Applying a suggestion sets the merchant’s default category. Transaction category overrides still take precedence.</p>}
      {busy && <p role="status">Requesting suggestions…</p>}
      {error && <p role="alert">{error}</p>}
      {previewFailed && <Button type="button" variant="secondary" onClick={onReviewAgain}>Review current data</Button>}
      {applied > 0 && <p role="status">Applied {applied} {applied === 1 ? 'suggestion' : 'suggestions'}.</p>}
      {!busy && !error && applied === 0 && suggestions.length === 0 && (
        <p>{isMerchant ? 'No suggestions for the selected uncategorized merchants.' : 'No suggestions. Select uncategorized transactions with merchants. Transfers and split transactions are skipped.'}</p>
      )}
      {suggestions.length > 0 && (
        <>
          <ul className="assistant-messages">
            {suggestions.map((suggestion, index) => {
              const key = suggestionKey(suggestion);
              return (
                <li key={key}>
                  <label className="assistant-context-toggle">
                    <input type="checkbox" checked={!excluded.has(key)} disabled={applying || masked}
                      onChange={() => setExcluded(current => {
                        const next = new Set(current);
                        if (next.has(key)) next.delete(key);
                        else next.add(key);
                        return next;
                      })} />
                    <strong>{masked ? (isMerchant ? 'Merchant ' : 'Transaction ') + (index + 1) : suggestion.merchant}</strong>
                  </label>
                  {!isMerchant && <p>{suggestion.date} · {suggestion.direction}{!masked && ' · ' + currencyFormatter.format(Math.abs(suggestion.amount))}</p>}
                  <p>{masked ? 'Category hidden' : [suggestion.category, suggestion.subCategory].filter(Boolean).join(' / ')}</p>
                  <Button variant="secondary" type="button" disabled={applying || masked} onClick={() => apply([suggestion])}>Apply</Button>
                </li>
              );
            })}
          </ul>
          <Button type="button" disabled={applying || checked.length === 0 || masked} onClick={() => apply(checked)}>
            {applying ? 'Applying…' : 'Apply selected (' + checked.length + ')'}
          </Button>
        </>
      )}
    </section>
  );
}
