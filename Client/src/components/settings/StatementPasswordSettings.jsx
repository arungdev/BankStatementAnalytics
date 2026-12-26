import { useId, useState } from 'react';
import { FiCheckCircle, FiEye, FiEyeOff, FiLock, FiTrash2 } from 'react-icons/fi';
import { Badge } from '@common/client';
import { updateStatementPassword } from '../../api/accounts';
import { apiErrorMessage } from '../../utils/apiError';

export default function StatementPasswordSettings({ account, onSaved }) {
  const headingId = useId();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function save(clear = false) {
    setBusy(true);
    setMessage('');
    try {
      const { data } = await updateStatementPassword(account.id, clear ? '' : password);
      onSaved(account.id, data);
      setPassword('');
      setMessage(clear ? 'Saved password removed.' : 'Password saved for future statement uploads.');
    } catch (error) {
      setMessage(apiErrorMessage(error, 'Unable to save the statement password.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="account-panel account-password-panel"
      aria-labelledby={headingId}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && password) save();
      }}
    >
      <div className="account-panel-head">
        <div className="account-panel-title-group">
          <h4 id={headingId} className="account-panel-title">
            <FiLock size={13} className="account-panel-title-icon" aria-hidden="true" />
            <span>Statement PDF password</span>
            {account.hasStatementPassword && (
              <Badge variant="green">
                <FiCheckCircle size={11} style={{ marginRight: 4 }} /> Saved
              </Badge>
            )}
          </h4>
          <span className="account-panel-hint">
            Used automatically for protected PDF uploads. A password entered during upload overrides it.
          </span>
        </div>
      </div>

      <div className="account-password-row">
        <label className="account-password-input-wrap">
          <span className="sr-only">New password</span>
          <span className="field-affix">
            <input
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              maxLength={200}
              value={password}
              placeholder={account.hasStatementPassword ? 'Enter new password to replace saved password' : 'No saved password — enter one here'}
              disabled={busy}
              onChange={(event) => setPassword(event.target.value)}
              className="field-input"
            />
            <button
              type="button"
              className="field-affix-btn"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((value) => !value)}
            >
              {showPassword ? <FiEyeOff size={14} /> : <FiEye size={14} />}
            </button>
          </span>
        </label>

        <div className="account-password-actions">
          <button type="submit" className="btn small primary" disabled={busy || !password}>
            Save password
          </button>
          <button
            type="button"
            className="btn small"
            disabled={busy || !account.hasStatementPassword}
            onClick={() => save(true)}
            title="Clear saved password"
          >
            <FiTrash2 size={12} /> Clear
          </button>
        </div>
      </div>

      {message && (
        <p className="account-password-status" role="status">
          {message}
        </p>
      )}
    </form>
  );
}
