import { useState, useCallback, useId, useRef } from 'react';
import { FiCheck } from 'react-icons/fi';
import api from '../api/client';
import './CreateAccount.css';
import { apiErrorMessage } from '../utils/apiError';
import { RequestError, useAsyncResource } from '@common/client';

/** Short bank monogram for the tile avatar — "HDFC Credit Card" → "HCC" */
const monogram = (name = '') => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return words.map(w => w[0]).slice(0, 3).join('').toUpperCase();
  return (words[0] || '?').slice(0, 3).toUpperCase();
};

export default function CreateAccount({ onClose, onCreate }) {
  const fieldId = useId();
  const [holder, setHolder] = useState('');
  const [number, setNumber] = useState('');
  const [selectedBank, setBank] = useState('');
  const loadBanks = useCallback(signal => api.get('/accounts/banks', { signal }).then(res => res.data || []), []);
  const { data: banks, loading, error: bankError, retry: retryBanks } = useAsyncResource(loadBanks, []);
  const bank = banks.some(item => item.value === selectedBank) ? selectedBank : (banks[0]?.value ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!bank || bankError || submitting.current) return;
    submitting.current = true;
    setError('');
    setSaving(true);
    try {
      await onCreate({ AccountHolderName: holder, AccountNumber: number, BankName: bank });
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not create account. Please try again.'));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="ca-form">
      <div className="ca-field-grid">
        <div className="form-row">
          <label className="form-label" htmlFor={`${fieldId}-holder`}>Account holder name</label>
          <input
            id={`${fieldId}-holder`}
            className="field-input"
            value={holder}
            onChange={e => setHolder(e.target.value.slice(0, 25))}
            maxLength={25}
            placeholder="e.g. John Doe"
            autoFocus
            required
          />
        </div>
        <div className="form-row">
          <label className="form-label" htmlFor={`${fieldId}-number`}>Account number (last 4 digits)</label>
          <input
            id={`${fieldId}-number`}
            className="field-input"
            value={number}
            onChange={e => setNumber(e.target.value.replace(/\D/g, '').slice(0, 4))}
            inputMode="numeric"
            pattern="\d{4}"
            maxLength={4}
            placeholder="e.g. 1234"
            required
          />
        </div>
      </div>

      <div className="form-row">
        <label className="form-label">Bank</label>
        <RequestError error={bankError} onRetry={retryBanks} />
        {loading ? (
          <div className="ca-bank-grid" aria-hidden="true">
            {[0, 1, 2].map(i => <div key={i} className="ca-bank-option skeleton" />)}
          </div>
        ) : banks.length === 0 && !bankError ? <p role="status">No supported banks are available. <button type="button" className="btn small" onClick={retryBanks}>Retry</button></p> : (
          <div className="ca-bank-grid" role="radiogroup" aria-label="Bank">
            {banks.map(b => {
              const active = bank === b.value;
              return (
                <button
                  type="button"
                  key={b.value}
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  className={`ca-bank-option${active ? ' active' : ''}`}
                  onClick={() => setBank(b.value)}
                  onKeyDown={event => {
                    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const index = banks.findIndex(item => item.value === b.value);
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? banks.length - 1 :
                      (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + banks.length) % banks.length;
                    setBank(banks[next].value);
                    event.currentTarget.parentElement.querySelectorAll('[role="radio"]')[next].focus();
                  }}
                >
                  <span className="ca-bank-avatar">{monogram(b.label)}</span>
                  <span className="ca-bank-label">{b.label}</span>
                  {active && <FiCheck size={15} className="ca-bank-check" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && <div role="alert" className="auth-error">{error}</div>}
      <div className="ca-footer">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn primary" disabled={saving || loading || !!bankError || !bank}>
          {saving ? 'Creating…' : 'Create account'}
        </button>
      </div>
    </form>
  );
}
