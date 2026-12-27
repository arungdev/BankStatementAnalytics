import { useEffect, useState } from 'react';
import { Button } from '@common/client';
import { FiCheckCircle, FiChevronDown, FiExternalLink, FiEye, FiEyeOff, FiKey, FiShield } from 'react-icons/fi';
import api from '../api/client';
import { apiErrorMessage } from '../utils/apiError';
import { LoadingState } from './LoadingState';
import './TransactionAiSettings.css';

export default function TransactionAiSettings() {
  const [connection, setConnection] = useState(null);
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const showConnection = (data) => {
    const current = data.providers.find(p => p.id === data.provider) || data.providers[0];
    setConnection(data);
    setProvider(current?.id || '');
    setModel(current?.id === data.provider ? data.model : current?.defaultModel || '');
  };

  useEffect(() => {
    let active = true;
    api.get('/transaction-ai/connection').then(({ data }) => {
      if (active) showConnection(data);
    }).catch(err => {
      if (active) setError(apiErrorMessage(err, 'Could not load AI settings.'));
    });
    return () => { active = false; };
  }, []);

  const changeConnection = async (disconnect) => {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      if (disconnect) await api.delete('/transaction-ai/connection');
      else await api.put('/transaction-ai/connection', { provider, model, apiKey });
      setApiKey('');
      setShowKey(false);
      const { data } = await api.get('/transaction-ai/connection');
      showConnection(data);
      setStatus(disconnect ? 'AI provider disconnected.' : 'Connection tested and saved.');
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not update the AI connection.'));
    } finally {
      setBusy(false);
    }
  };

  const canReuseKey = connection?.configured && connection.provider === provider;

  return (
    <div className="transaction-ai-settings">
      <div className="transaction-ai-overview">
        <div>
          <strong>AI connection</strong>
          <p>Connect your Google AI Studio project for Ask AI and category suggestions.</p>
        </div>
        {connection && <span className="transaction-ai-state" data-connected={connection.configured}>
          {connection.configured && <FiCheckCircle aria-hidden="true" />}
          {connection.configured ? 'Key saved' : 'Setup required'}
        </span>}
      </div>
      {connection && (
        <form onSubmit={event => { event.preventDefault(); changeConnection(false); }}>
          <fieldset disabled={busy} className="transaction-ai-fields">
            <label className="transaction-ai-field">Provider
              <select className="field-select" value={provider} onChange={event => {
                const next = connection.providers.find(p => p.id === event.target.value);
                setProvider(next.id);
                setModel(next.id === connection.provider ? connection.model : next.defaultModel);
                setApiKey('');
                setShowKey(false);
              }}>
                {connection.providers.map(p => <option key={p.id} value={p.id}>{p.id === 'gemini' ? 'Gemini' : p.id}</option>)}
              </select>
            </label>
            <label className="transaction-ai-field">Model
              <input className="field-input" value={model} onChange={event => setModel(event.target.value)} maxLength={100} />
            </label>
            <div className="transaction-ai-field transaction-ai-key">
              <label htmlFor="transaction-ai-api-key">API key</label>
              <div className="transaction-ai-secret">
                <input id="transaction-ai-api-key" className="field-input" type={showKey ? 'text' : 'password'} value={apiKey}
                  placeholder={canReuseKey ? 'Enter a new key to replace it' : 'Paste your Gemini API key'}
                  onChange={event => { setApiKey(event.target.value); if (!event.target.value) setShowKey(false); }}
                  required={!canReuseKey} autoComplete="off" maxLength={512}
                  spellCheck={false}
                  aria-describedby={canReuseKey ? 'transaction-ai-key-hint' : undefined} />
                <button type="button" className="btn icon" disabled={!apiKey}
                  aria-label={showKey ? 'Hide entered key' : 'Show entered key'} onClick={() => setShowKey(visible => !visible)}>
                  {showKey ? <FiEyeOff aria-hidden="true" /> : <FiEye aria-hidden="true" />}
                </button>
              </div>
            </div>
            {canReuseKey && <p id="transaction-ai-key-hint" className="transaction-ai-key">Leave blank to keep your saved key.</p>}
            <div className="transaction-ai-actions">
              <Button type="submit" disabled={!provider || (!canReuseKey && !apiKey.trim()) || busy}>
                {busy ? 'Working…' : 'Test and save'}
              </Button>
              {connection.configured && (
                <Button type="button" variant="secondary" disabled={busy} onClick={() => changeConnection(true)}>Disconnect</Button>
              )}
            </div>
          </fieldset>
        </form>
      )}
      {!connection && !error && <LoadingState variant="inline" message="Loading AI settings…" />}
      {status && <p className="transaction-ai-success" role="status">{status}</p>}
      {error && <p className="transaction-ai-error" role="alert">{error}</p>}
      <div className="transaction-ai-resources">
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer"><FiKey aria-hidden="true" /> Create Gemini key <FiExternalLink aria-hidden="true" /></a>
        <a href="https://aistudio.google.com/rate-limit?timeRange=last-28-days" target="_blank" rel="noreferrer">View Gemini limits <FiExternalLink aria-hidden="true" /></a>
      </div>
      <details className="transaction-ai-privacy">
        <summary><FiShield aria-hidden="true" /> <span>Data sharing and quota</span><FiChevronDown className="transaction-ai-chevron" aria-hidden="true" /></summary>
        <p>Ask AI shows which data will be shared before you approve a financial attachment or category suggestion. Requests use your Google project’s quota and billing.</p>
        {connection?.requestsPerMinute && <p>The app allows {connection.requestsPerMinute} AI requests per minute per user.</p>}
      </details>
    </div>
  );
}
