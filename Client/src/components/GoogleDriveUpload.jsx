import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FiAlertCircle, FiCheck, FiChevronDown, FiClock, FiFileText, FiLock, FiSearch, FiUploadCloud } from 'react-icons/fi';
import api from '../api/client';
import { driveError, useDriveConnection } from '../hooks/useDriveConnection';
import { LoadingState } from './LoadingState';
import './GoogleDriveUpload.css';

export function DriveUploadChoice({ connection, queued, keepOriginal, onQueued, onKeepOriginal }) {
  if (!connection.enabled || connection.loading) return null;
  if (connection.error) return <p role="alert">Could not check Google Drive. <button type="button" className="btn small" onClick={connection.retry}>Retry</button></p>;
  if (!connection.connected) return <p><Link to="/settings?tab=profile">Connect Google Drive</Link> to import in the background.</p>;
  return <div style={{ marginBlock: 'var(--space-3)' }}>
    <label><input type="checkbox" checked={queued} onChange={event => onQueued(event.target.checked)} /> Import in the background using my Google Drive</label>
    {queued && <div><label><input type="checkbox" checked={keepOriginal} onChange={event => onKeepOriginal(event.target.checked)} /> Keep the original in my Drive</label></div>}
  </div>;
}

export function DriveSettings({ canEdit }) {
  const connection = useDriveConnection(canEdit);
  const [query] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!connection.enabled) return null;

  async function connect() {
    setBusy(true);
    setError('');
    try {
      const response = await api.post('/drive-imports/connect', { connect: true });
      window.location.assign(response.data.url);
    } catch (failure) {
      setError(driveError(failure, 'Could not start the Google Drive connection.'));
      setBusy(false);
    }
  }

  return <section className="card drive-settings">
    <header className="drive-settings-header">
      <div>
        <h2>Google Drive Upload</h2>
        <p>Import statements and Google Pay archives using your own Google Drive.</p>
      </div>
      {connection.connected && <span className="drive-status drive-status--completed" role="status"><FiCheck aria-hidden="true" /> Connected</span>}
    </header>
    {query.get('drive') === 'failed' && <p role="alert">Google Drive could not be connected. Try connecting again.</p>}
    {connection.error && <p role="alert">Could not check Google Drive. <button type="button" className="btn small" onClick={connection.retry}>Retry</button></p>}
    {error && <p role="alert">{error}</p>}
    <div className="drive-actions">
      {connection.connected && <>
        <Link className="btn primary" to="/settings?tab=accounts"><FiUploadCloud aria-hidden="true" /> Upload from Accounts</Link>
        <Link className="btn btn--outline" to="/splits" state={{ openDriveImport: true }}>Import Google Pay Takeout</Link>
      </>}
      <button type="button" className={connection.connected ? 'btn btn--outline drive-reconnect' : 'btn primary'}
        disabled={busy || connection.loading} onClick={connect}>
        {connection.connected ? 'Reconnect Google Drive' : 'Connect Google Drive'}
      </button>
    </div>
    <DriveImportHistory />
  </section>;
}

export function DriveImportHistory({ kind, accountId, version = 0, onCompleted }) {
  const [jobs, setJobs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [before, setBefore] = useState(null);
  const seenCompleted = useRef("");
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState('All');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    let timer;
    async function load() {
      try {
        const { data } = await api.get('/drive-imports', { params: { kind, beforeId: before }, signal: abort.signal });
        if (active) {
          setJobs(data);
          setLoaded(true);
          setError(previous => previous === 'Could not load background imports.' ? '' : previous);
        }
      } catch {
        if (active) setError('Could not load background imports.');
      } finally {
        if (active) timer = setTimeout(load, 5000);
      }
    }
    load();
    return () => { active = false; abort.abort(); clearTimeout(timer); };
  }, [kind, before, version, refresh]);

  const rows = jobs.filter(job => !accountId || String(job.accountId) === String(accountId));
  const activeStatuses = ['Staging', 'Queued', 'Processing'];
  const filters = [
    { name: 'All', icon: FiFileText, matches: () => true },
    { name: 'In progress', icon: FiClock, matches: job => activeStatuses.includes(job.status) },
    { name: 'Failed', icon: FiAlertCircle, matches: job => job.status === 'Failed' },
    { name: 'Completed', icon: FiCheck, matches: job => job.status === 'Completed' }
  ];
  const query = search.trim().toLowerCase();
  const visibleRows = rows.filter(job =>
    filters.find(option => option.name === filter).matches(job) && job.fileName.toLowerCase().includes(query));
  const completed = rows.filter(job => job.status === 'Completed').map(job => job.id).join(',');
  useEffect(() => {
    if (before === null && completed && seenCompleted.current !== completed) {
      seenCompleted.current = completed;
      onCompleted?.();
    }
  }, [before, completed, onCompleted]);

  async function act(action, fallback) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (failure) { setError(driveError(failure, fallback)); }
    finally { setBusy(false); }
  }

  return <section className="drive-history" aria-label="Background upload history">
    <h3>Background Upload History</h3>
    {error && <p className="drive-job-error" role="alert">{error}</p>}
    <div role="status">{notice && <p className="drive-notice"><FiCheck aria-hidden="true" /> {notice}</p>}</div>
    {!rows.length && !error && (loaded ? <p className="drive-empty">No background imports yet.</p> : <LoadingState variant="inline" message="Loading imports…" style={{ padding: '8px 0' }} />)}
    {rows.length > 0 && <div className="drive-toolbar">
      <div className="drive-filters" role="group" aria-label="Filter imports on this page">
        {filters.map(({ name, icon: Icon, matches }) => <button key={name} type="button"
          className="drive-filter" aria-pressed={filter === name} onClick={() => setFilter(name)}>
          <Icon aria-hidden="true" />
          <span>{name}</span>
          <strong>{rows.filter(matches).length}</strong>
        </button>)}
      </div>
      <label className="drive-search">
        <FiSearch aria-hidden="true" />
        <input className="field-input" type="search" aria-label="Search filenames on this page"
          placeholder="Search filenames on this page" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
    </div>}
    {rows.length > 0 && !visibleRows.length && <div className="drive-empty">
      <p>No imports on this page match your filters.</p>
      <button className="btn small" type="button" onClick={() => { setFilter('All'); setSearch(''); }}>Clear filters</button>
    </div>}
    <ul className="drive-job-list">
      {visibleRows.map(job => {
        const isPdf = job.kind === 'statement' && job.fileName.toLowerCase().endsWith('.pdf');
        const needsPassword = isPdf && /password/i.test(job.error ?? '');
        const hasFailures = job.status === 'Failed' || job.attempts > 1;
        const showingFailures = failures?.id === job.id;
        return <li key={job.id} className={`drive-job${job.status === 'Failed' ? ' drive-job--failed' : ''}`}>
          <div className="drive-job-heading">
            <div className="drive-file"><FiFileText aria-hidden="true" /><div>
              <strong>{job.fileName}</strong>
              <div className="drive-attempt-count">{job.attempts} {job.attempts === 1 ? 'attempt' : 'attempts'}</div>
            </div></div>
            <span className={`drive-status drive-status--${job.status.toLowerCase()}`}>{job.status}</span>
          </div>
          {job.error && <p className="drive-job-error"><FiAlertCircle aria-hidden="true" /> {job.error}</p>}
          {job.status === 'Expired' && <p className="drive-retry-hint">Upload the file again to start a new import.</p>}
          {job.canRetry &&
            <form className="drive-retry" onSubmit={event => {
              event.preventDefault();
              const form = event.currentTarget;
              const password = new FormData(form).get('password');
              act(async () => {
                await api.post(`/drive-imports/${job.id}/retry`, password ? { password } : {});
                form.reset();
                setNotice('Import queued again.');
                setRefresh(value => value + 1);
              }, 'Could not retry this import.');
            }}>
              {isPdf && <label>
                <span><FiLock aria-hidden="true" /> PDF password{needsPassword ? '' : ' (optional)'}</span>
                <input className="field-input" type="password" name="password" placeholder="Enter the PDF password"
                  autoComplete="off" maxLength={256} required={needsPassword} disabled={busy} />
              </label>}
              <button type="submit" className="btn primary" disabled={busy}>Retry import</button>
            </form>}
          {hasFailures && <button type="button" className="drive-history-toggle" aria-expanded={showingFailures}
            disabled={busy} onClick={() => {
              if (showingFailures) {
                setFailures(null);
                return;
              }
              act(async () => {
                const { data } = await api.get(`/drive-imports/${job.id}/failures`);
                setFailures({ id: job.id, data });
              }, 'Could not load failure history.');
            }}><FiChevronDown aria-hidden="true" /> Failure history</button>}
          {showingFailures && (failures.data.length ? <ul className="drive-failure-list">{failures.data.map(failure => <li key={failure.attempt}>
            <strong>Attempt {failure.attempt}</strong> · {new Date(failure.failedAt).toLocaleString()}
            <div>{failure.error}</div>
          </li>)}</ul> : <p>No recorded failures.</p>)}
        </li>;
      })}
    </ul>
    {before !== null && <button type="button" className="btn small" onClick={() => setBefore(null)}>Most recent</button>}
    {jobs.length === 50 && <button type="button" className="btn small" onClick={() => setBefore(jobs.at(-1).id)}>Older imports</button>}
  </section>;
}
