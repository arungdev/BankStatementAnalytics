import { canEditWorkspace } from '../utils/workspacePermissions';
import useAsyncResource from '../hooks/useAsyncResource';
import useAuthenticationOptions from '../hooks/useAuthenticationOptions';
import { DriveImportHistory, DriveUploadChoice } from '../components/GoogleDriveUpload';
import { queueDriveUpload, useDriveConnection } from '../hooks/useDriveConnection';
import RequestError from '../components/RequestError';
import ImportWarnings from '../components/ImportWarnings';
import PaginatedTable from '../components/PaginatedTable';
import { useCallback, useId, useState, useRef } from "react";
import { useAccount } from "../context/useAccount";
import { ALL_ACCOUNTS } from "../components/AccountFilter";
import { Badge, useAuth } from "@common/client";
import { uploadStatement, revertStatement } from "../api/statements";
import api from "../api/client";
import ConfirmDialog from "../components/ConfirmDialog";
import { FiUploadCloud, FiFileText, FiTrash2, FiCheckCircle, FiAlertCircle, FiRotateCcw, FiHelpCircle } from "react-icons/fi";

export default function UploadStatement({ onUploaded, showHistory = true, accountId } = {}) {
  const fieldId = useId();
  const { role } = useAuth();
  const canEdit = canEditWorkspace(role);
  const authenticationOptions = useAuthenticationOptions();
  const drive = useDriveConnection(canEdit);
  const [queueWithDrive, setQueueWithDrive] = useState(false);
  const [keepDriveOriginal, setKeepDriveOriginal] = useState(false);
  const [driveVersion, setDriveVersion] = useState(0);
  const [accountDraft, setSelectedAccount] = useState("");
  const [file, setFile]                   = useState(null);
  const [password, setPassword]           = useState("");
  const [progress, setProgress]           = useState(null);
  const [loading, setLoading]             = useState(false);
  const [confirmRevertUpload, setConfirmRevertUpload] = useState(null);
  // { text, isError } — the flag is set explicitly at each call site so server
  // messages (e.g. PDF password errors) never get mis-styled by keyword sniffing.
  const [message, setMessage]             = useState(null);
  const fileInputRef = useRef(null);

  const { selectedAccountId } = useAccount();
  // Uploads target a single account; ignore the global "All accounts" selection.
  const forcedAccountId =
    accountId ?? (selectedAccountId && selectedAccountId !== ALL_ACCOUNTS ? selectedAccountId : null);

  const loadUploadPage = useCallback(async signal => {
    const [accounts, uploads] = await Promise.all([
      api.get('/statements/accounts', { signal }), api.get('/statements/uploads', { signal })]);
    return { accounts: accounts.data || [], uploads: (uploads.data || []).map(u => ({
      id: u.id, fileName: u.fileName, accountId: u.accountId, time: new Date(u.uploadedAt).getTime(),
      transactionCount: u.transactionCount || 0, autoImported: u.autoImported === true, response: u })) };
  }, []);
  const { data: uploadPage, error: pageError, retry: retryPage, updateData } = useAsyncResource(loadUploadPage, { accounts: [], uploads: [] });
  const { accounts, uploads } = uploadPage;
  const setUploads = update => updateData(previous => ({ ...previous, uploads: typeof update === 'function' ? update(previous.uploads) : update }));
  const selectedAccount = forcedAccountId || accountDraft || accounts[0]?.id || '';
  const [previousAccount, setPreviousAccount] = useState(selectedAccount);
  if (previousAccount !== selectedAccount) {
    setPreviousAccount(selectedAccount); setFile(null); setPassword(''); setMessage(null);
  }
  const loadFormats = useCallback(async signal => selectedAccount
    ? (await api.get(`/accounts/${selectedAccount}/supported-formats`, { signal })).data
    : { formats: [], label: 'TXT, CSV', bankName: '', downloadGuide: null }, [selectedAccount]);
  const { data: formats, loading: loadingFormats, error: formatsError, retry: retryFormats } = useAsyncResource(loadFormats,
    { formats: [], label: 'TXT, CSV', bankName: '', downloadGuide: null });

  const acceptAttr = formats.formats.join(',');
  const isPdf = !!file && file.name.toLowerCase().endsWith('.pdf');

  const isValidFormat = (f) => {
    const ext = '.' + f.name.split('.').pop().toLowerCase();
    return formats.formats.includes(ext);
  };

  const handleFileChange = (e) => {
    const picked = e.target.files?.[0];
    setFile(null);
    setPassword('');
    setProgress(null);
    if (!picked) return;
    if (!selectedAccount) { setMessage({ text: "Please select an account first.", isError: true }); return; }
    if (!isValidFormat(picked)) {
      setMessage({ text: `Only ${formats.label} files are supported for ${formats.bankName || 'this account'}.`, isError: true });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (picked.size > 25_000_000) { setMessage({ text: 'Statement exceeds the 25 MB limit.', isError: true }); e.target.value = ''; return; }
    setMessage(null);
    setFile(picked);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage(null);

    if (!selectedAccount) { setMessage({ text: "Please select an account.", isError: true }); return; }
    if (!file)            { setMessage({ text: "Please select a statement file to upload.", isError: true }); return; }

    setLoading(true);
    setProgress(0);

    try {
      if (queueWithDrive && drive.connected) {
        await queueDriveUpload('statement', file, {
          accountId: selectedAccount, password: isPdf ? password : undefined, keepOriginal: keepDriveOriginal
        }, event => setProgress(event.total ? Math.round(event.loaded * 100 / event.total) : null));
        setMessage({ text: 'Statement queued. Track it in Background Upload History.', isError: false });
        setDriveVersion(value => value + 1);
        setFile(null);
        setPassword('');
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }

      const res = await uploadStatement(selectedAccount, file, (evt) => {
        if (!evt) return;
        const percent = evt.total ? Math.round((evt.loaded * 100) / evt.total) : null;
        setProgress(percent);
      }, isPdf ? password : undefined);

      const total = res?.data?.totalCount ?? res?.data?.transactionCount ?? 0;
      const added = res?.data?.newCount ?? total;
      setMessage({ text: `Upload successful — ${added} new and ${total - added} duplicate transactions (${total} parsed).`, isError: false, warnings: res.data.warnings || [], uploadId: res.data.id, accountId: selectedAccount });
      setFile(null);
      setPassword("");
      setProgress(100);
      if (fileInputRef.current) fileInputRef.current.value = "";



      setUploads((prev) => [{
        id: res?.data?.id ?? null,
        fileName: file.name,
        accountId: selectedAccount,
        time: Date.now(),
        transactionCount: total,
        response: res?.data,
      }, ...prev]);

      // Let a host page (e.g. Transactions) refresh its list after a successful upload.
      onUploaded?.();
    } catch (err) {
      console.error(err);
      // Show the server's message (e.g. duplicate-file 409, PDF password errors) when present.
      const serverMsg = err.response?.data;
      setMessage({
        text: typeof serverMsg === "string" && serverMsg ? serverMsg : "Upload failed. Please try again.",
        isError: true,
      });
      setProgress(null);
    } finally {
      setLoading(false);
    }
  };

  const handleRevert = async (item) => {
    setMessage(null);
    if (!item?.id) { setMessage({ text: "Cannot revert: no server id for this upload.", isError: true }); return; }
    try {
      await revertStatement(item.id);
      setUploads((prev) => prev.filter((u) => u.id !== item.id));
      setMessage({ text: "Reverted upload.", isError: false });
    } catch (err) {
      console.error(err);
      setMessage({ text: "Revert failed. Please try again.", isError: true });
    }
  };

  const filteredUploads = uploads.filter(
    u => !selectedAccount || String(u.accountId) === String(selectedAccount)
  );

  return (
    <div>
      <RequestError error={pageError} onRetry={retryPage} />
      <RequestError error={formatsError} onRetry={retryFormats} />
      <ImportWarnings warnings={message?.warnings} uploadId={message?.uploadId} accountId={message?.accountId} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
        <h1 style={{ marginBottom: 0 }}>Upload Statement</h1>
      </div>
      {!queueWithDrive && authenticationOptions.retainOriginalUploads === false && <p className="text-muted">
        Your statement is processed in memory. Transactions and import history are saved; the original file is not retained.
      </p>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-8)' }}>
        {/* Upload Form Card */}
        <div className="card" style={{ maxWidth: '700px', width: '100%', display: 'block' }}>
          <form onSubmit={handleSubmit}>

            {/* Account selector */}
            <div style={{ marginBottom: 'var(--space-6)' }}>
              <label htmlFor={`${fieldId}-account`} style={{ display: 'block', fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--gray-700)', marginBottom: 'var(--space-2)' }}>Select Account</label>
              <select
                id={`${fieldId}-account`}
                value={selectedAccount}
                onChange={(e) => setSelectedAccount(e.target.value)}
                disabled={!!forcedAccountId || loading}
                className="field-select"
              >
                <option value="">Select an account...</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                 {acc.accountHolderName} · {acc.bankName} - {acc.accountNumber || acc.maskedAccountNumber || "****"}
                  </option>
                ))}
              </select>
              {forcedAccountId && (
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 'var(--space-2)' }}>{accountId ? 'This statement will be imported into the account selected in Settings.' : 'Using the currently active account.'}</div>
              )}
            </div>

            {/* File drop zone */}
            <div style={{ marginBottom: 'var(--space-8)' }}>
              <label htmlFor={`${fieldId}-file`} style={{ display: 'block', fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--gray-700)', marginBottom: 'var(--space-2)' }}>Statement File</label>

              {!selectedAccount ? (
                <div style={{ border: '2px dashed var(--border-color)', borderRadius: 'var(--radius-sm)', padding: 'clamp(28px, 6vw, 48px) 16px', textAlign: 'center', backgroundColor: 'var(--gray-100)' }}>
                  <FiUploadCloud size={40} color="var(--gray-300)" style={{ marginBottom: 'var(--space-4)' }} />
                  <p style={{ margin: 0, fontSize: 'var(--text-md)', color: 'var(--gray-400)', fontWeight: 600 }}>Select an account first</p>
                </div>
              ) : !file ? (
                <div
                  style={{ position: 'relative', border: '2px dashed var(--gray-300)', borderRadius: 'var(--radius-sm)', padding: 'clamp(28px, 6vw, 48px) 16px', textAlign: 'center', backgroundColor: 'var(--gray-50)', cursor: 'pointer', transition: 'all 0.2s ease' }}
                  onMouseOver={e => { e.currentTarget.style.borderColor = 'var(--primary)'; e.currentTarget.style.backgroundColor = 'var(--primary-light)'; }}
                  onMouseOut={e => { e.currentTarget.style.borderColor = 'var(--gray-300)'; e.currentTarget.style.backgroundColor = 'var(--gray-50)'; }}
                >
                  <FiUploadCloud size={40} color="var(--gray-400)" style={{ marginBottom: 'var(--space-4)' }} />
                  <p style={{ margin: '0 0 8px 0', fontSize: 'var(--text-md)', color: 'var(--gray-600)', fontWeight: 600 }}>Click to browse or drag and drop</p>
                  <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--gray-400)' }}>
                    {loadingFormats
                      ? 'Loading supported formats...'
                      : `${formats.label} format supported${formats.bankName ? ` for ${formats.bankName}` : ''}`
                    }
                  </p>
                  <input
                    id={`${fieldId}-file`}
                    aria-label="Statement File"
                    disabled={loadingFormats || !!formatsError || !canEdit}
                    type="file"
                    key={selectedAccount}
                    ref={fileInputRef}
                    accept={acceptAttr}
                    onChange={handleFileChange}
                    style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer', width: '100%', height: '100%' }}
                  />
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', padding: 'var(--space-4)', backgroundColor: 'var(--primary-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--primary)', flexWrap: 'wrap', gap: '8px' }}>
                  <FiFileText color="var(--primary)" size={28} style={{ marginRight: 'var(--space-4)' }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--text-main)' }}>{file.name}</div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '4px' }}>{(file.size / 1024).toFixed(1)} KB</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setFile(null); setPassword(""); if (fileInputRef.current) fileInputRef.current.value = ""; setProgress(null); setMessage(null); }}
                    style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', padding: 'var(--space-2)', borderRadius: 'var(--radius-sm)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    onMouseOver={e => e.currentTarget.style.backgroundColor = 'var(--danger-light)'}
                    onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}
                    title="Remove file"
                  >
                    <FiTrash2 size={20} />
                  </button>
                </div>
              )}

              {/* Where-to-download guidance */}
              {selectedAccount && !file && !loadingFormats && formats.downloadGuide && (
                <details style={{ marginTop: 'var(--space-3)', fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>
                  <summary style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)', color: 'var(--primary)', fontWeight: 600 }}>
                    <FiHelpCircle size={15} />
                    Where do I download this file?
                  </summary>
                  <div style={{ marginTop: 'var(--space-3)', paddingLeft: 'var(--space-2)' }}>
                    <div style={{ fontWeight: 600, color: 'var(--gray-700)', marginBottom: 'var(--space-2)' }}>
                      {formats.downloadGuide.label}
                    </div>
                    <ol style={{ margin: 0, paddingLeft: 'var(--space-6)', lineHeight: 1.7 }}>
                      {formats.downloadGuide.steps.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                  </div>
                </details>
              )}
            </div>

            {/* PDF password (only for protected e-statement PDFs) */}
            {isPdf && (
              <div style={{ marginBottom: 'var(--space-6)' }}>
                <label htmlFor={`${fieldId}-password`} style={{ display: 'block', fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--gray-700)', marginBottom: 'var(--space-2)' }}>
                  PDF Password
                </label>
                <input
                  id={`${fieldId}-password`}
                  type="password"
                  className="field-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                    placeholder="Leave blank to use the account's saved password"
                  autoComplete="off"
                />
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 'var(--space-2)' }}>
                  Emailed e-statements are usually protected — the password format is described in the bank's email.
                </div>
              </div>
            )}

            {/* Progress bar */}
            {progress !== null && (
              <div style={{ marginBottom: 'var(--space-6)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                  <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: progress === 100 ? 'var(--success)' : 'var(--gray-700)' }}>
                    {progress === 100 ? 'Upload Complete' : 'Uploading...'}
                  </span>
                  <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: progress === 100 ? 'var(--success)' : 'var(--primary)' }}>{progress}%</span>
                </div>
                <div className="progress" role="progressbar" aria-label="Statement upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ?? undefined}>
                  <div className="progress-bar" style={{ width: `${progress}%`, background: progress === 100 ? 'var(--success)' : 'var(--primary)' }} />
                </div>
              </div>
            )}

            {/* Message */}
            {message && (
              <div role={message.isError ? 'alert' : 'status'} style={{ marginBottom: 'var(--space-6)', padding: 'var(--space-3) var(--space-4)', borderRadius: 'var(--radius-sm)', display: 'flex', alignItems: 'center', backgroundColor: message.isError ? 'var(--danger-light)' : 'var(--success-light)', color: message.isError ? 'var(--danger)' : 'var(--success)', border: `1px solid ${message.isError ? 'var(--danger-border)' : 'var(--success)'}` }}>
                {message.isError
                  ? <FiAlertCircle size={18} style={{ marginRight: 'var(--space-2)' }} />
                  : <FiCheckCircle size={18} style={{ marginRight: 'var(--space-2)' }} />
                }
                <span style={{ fontSize: 'var(--text-base)', fontWeight: 500 }}>{message.text}</span>
              </div>
            )}

            <DriveUploadChoice connection={drive} queued={queueWithDrive} keepOriginal={keepDriveOriginal}
              onQueued={setQueueWithDrive} onKeepOriginal={setKeepDriveOriginal} />
            {/* Submit */}
            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                className="btn primary"
                type="submit"
                disabled={loading || !file || loadingFormats || !!formatsError || !selectedAccount || !canEdit}
                title={canEdit ? undefined : "Viewers cannot upload statements"}
                style={{ flex: 1, padding: '12px', fontSize: '15px', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8px' }}
              >
                {loading ? <span className="spinner" style={{ width: '16px', height: '16px', borderTopColor: '#fff', borderRightColor: '#fff' }}></span> : <FiUploadCloud size={18} />}
                {loading ? (queueWithDrive ? "Staging in Drive..." : "Processing...") : queueWithDrive && drive.connected ? "Queue Statement Import" : "Upload Statement"}
              </button>
            </div>
          </form>
        </div>

        {drive.enabled && <DriveImportHistory key={forcedAccountId ?? "all"} kind="statement"
          accountId={forcedAccountId} version={driveVersion} onCompleted={retryPage} />}
        {/* Upload History */}
        {showHistory && filteredUploads.length > 0 && (
          <div>
            <h2 style={{ fontSize: 'var(--text-lg)', color: 'var(--text-main)', marginBottom: 'var(--space-4)', marginTop: 0 }}>Upload History</h2>
            <div className="table-responsive">
              <PaginatedTable preferenceId="upload-history">
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Date</th>
                    <th>TX Count</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUploads.map((u) => (
                    <tr key={`${u.id || u.time}-${u.fileName}`}>
                      <td>
                        <div style={{ fontWeight: 500, color: 'var(--gray-700)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {u.fileName}
                          {u.autoImported && <Badge variant="green">Auto</Badge>}
                          {u.response?.importStatus === 'Pending' && <Badge variant="blue">Importing</Badge>}
                          {u.response?.importStatus === 'Deleting' && <Badge variant="red">Revert cleanup pending</Badge>}
                        </div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '2px' }}>
                          {accounts.find(a => String(a.id) === String(u.accountId))?.bankName || u.accountId}
                        </div>
                      </td>
                      <td style={{ fontSize: 'var(--text-sm)' }}>
                        {new Date(u.time).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td><Badge variant="blue">{u.transactionCount}</Badge><ImportWarnings warnings={u.response?.warnings} uploadId={u.id} accountId={u.accountId} /></td>
                      <td style={{ textAlign: 'right' }}>
                        {canEdit && (
                          <button
                            className="btn danger small"
                            disabled={u.response?.importStatus === 'Pending'}
                            onClick={() => setConfirmRevertUpload(u)}
                          >
                            <FiRotateCcw size={12} /> Revert
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </PaginatedTable>
            </div>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={!!confirmRevertUpload}
        title="Revert upload?"
        message={confirmRevertUpload ? `Revert "${confirmRevertUpload.fileName || 'this upload'}"? Its imported transactions will be removed.` : ''}
        confirmLabel="Revert"
        danger
        onConfirm={() => { const target = confirmRevertUpload; setConfirmRevertUpload(null); if (target) handleRevert(target); }}
        onCancel={() => setConfirmRevertUpload(null)}
      />
    </div>
  );
}
