import usePagePreference from '../hooks/usePagePreference';
import { preferenceValidators } from '../utils/viewPreferences';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { FiRefreshCw, FiLock, FiCheckCircle, FiClock, FiEdit2, FiTrash2, FiChevronRight, FiX } from 'react-icons/fi';
import api from '../api/client';
import StatCard from '../components/StatCard';
import { PageSkeleton, SkeletonRows, Spinner } from '../components/LoadingState';
import ConfirmDialog from '../components/ConfirmDialog';
import { Avatar, Drawer, EmptyState } from "@common/client";
import './Planning.css';
import { currencyFormatter as fmt } from '../utils/format';
import { usePrivacy } from '../context/usePrivacy';
import { useAccount } from '../context/useAccount';
import { ALL_ACCOUNTS } from '../components/AccountFilter';

/* ─── Design tokens — mapped to the global CSS variable system ─────────────
 * Keys kept stable so the inline styles below read straight from var()s and
 * pick up light/dark automatically. */
const T = {
  indigo:     'var(--primary)',
  indigoDim:  'var(--primary-light)',
  indigoSoft: 'var(--stat-tile-label)',
  surface:    'var(--surface)',
  bg:         'var(--bg)',
  border:     'var(--border-color)',
  borderSub:  'var(--border-subtle)',
  text:       'var(--text-main)',
  muted:      'var(--text-muted)',
  faint:      'var(--text-faint)',
  green:      'var(--success)',
  greenDim:   'var(--success-light)',
  amber:      'var(--warning)',
  red:        'var(--danger)',
};

const fmtDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

// ISO datetime → yyyy-mm-dd for <input type="date">. Uses local date parts —
// toISOString() shifts to UTC, which rolls IST midnight back to the previous day.
const toDateInput = (d) => {
  if (!d) return '';
  const dt = new Date(d);
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
};

// FD maturity projection with quarterly compounding (Indian bank convention).
// Mirrors the server-side formula in DepositService so list and drawer agree.
const fdProjection = (principal, rate, placedOn, maturityDate) => {
  if (!(principal > 0) || !(rate > 0) || !placedOn || !maturityDate) return null;
  const days = Math.round((new Date(maturityDate) - new Date(placedOn)) / 86400000);
  if (!(days > 0)) return null;
  const value = Math.round(principal * Math.pow(1 + rate / 400, (4 * days) / 365));
  return { value, interest: value - principal, days };
};

const s = {
  page: { background: T.bg, minHeight: '100%' },
  statsRow: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '16px', marginBottom: '20px' },
  card: {
    background: T.surface, borderRadius: '14px', padding: '22px 24px',
    border: `1px solid ${T.border}`, boxShadow: 'var(--shadow-sm)',
  },
  cardTitle: { margin: '0 0 4px', fontSize: '13px', fontWeight: 700, color: T.text },
  cardSub: { margin: '0 0 18px', fontSize: '12px', color: T.muted },
  iconBox: (bg, fg) => ({
    width: '38px', height: '38px', borderRadius: '10px', background: bg,
    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: fg,
  }),
  row: (last) => ({
    display: 'flex', alignItems: 'center', gap: '12px', padding: '14px 0',
    borderBottom: last ? 'none' : `1px solid ${T.borderSub}`, cursor: 'pointer',
  }),
  metaLabel: { display: 'block', fontSize: '12px', fontWeight: 600, color: T.muted, marginBottom: '4px' },
};

export default function Investments() {
  // Subscribe to the mask flag so toggling "hide amounts" re-renders this page.
  // This page reads no outlet context, so without this subscription React
  // Router's cached outlet element bails out of re-rendering and the
  // fmt.format() amounts stay stale until the next unrelated render.
  usePrivacy();

  // Account scoping: "All accounts" (or no selection yet) sends no params, which the
  // API treats as every owned account.
  const { selectedAccountId } = useAccount();
  const accountParams = useMemo(
    () => (!selectedAccountId || selectedAccountId === ALL_ACCOUNTS ? {} : { accountId: selectedAccountId }),
    [selectedAccountId],
  );

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const [selected, setSelected] = useState(null);   // { kind, ...deposit }
  const [drawerWidth, setDrawerWidth] = usePagePreference('investments', 'drawerWidth', 460, { validate: preferenceValidators.width });
  const [txns, setTxns] = useState([]);
  const [loadingTxns, setLoadingTxns] = useState(false);
  const [form, setForm] = useState(null);           // editable metadata
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);

  // Reloads on mount and whenever the selected account changes (accountParams is
  // the dependency behind `load`).
  const load = useCallback(() => {
    return api.get('/deposits', { params: accountParams })
      .then((res) => {
        setData(res.data);
        // Whatever the drawer was showing belonged to the previous account scope.
        setSelected(null);
        setForm(null);
        setTxns([]);
      })
      .catch((err) => { console.error('Failed to fetch deposits', err); setData(null); })
      .finally(() => setLoading(false));
  }, [accountParams]);

  useEffect(() => { load(); }, [load]);

  const openDeposit = (kind, d) => {
    setSelected({ kind, ...d });
    setForm({
      nickname: d.name ?? '',
      interestRate: d.interestRate ?? '',
      maturityDate: toDateInput(d.maturityDate),
      termMonths: d.termMonths ?? '',
      note: d.note ?? '',
    });
    setTxns([]);
    setLoadingTxns(true);
    api.get('/deposits/transactions', { params: { kind, matchKey: d.matchKey, ...accountParams } })
      .then((res) => setTxns(res.data || []))
      .catch((err) => console.error(err))
      .finally(() => setLoadingTxns(false));
  };

  const closeDrawer = useCallback(() => { setSelected(null); setForm(null); setTxns([]); }, []);

  useEffect(() => {
    if (!selected || confirmReset) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDrawer();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selected, confirmReset, closeDrawer]);

  const saveMeta = () => {
    if (!selected) return;
    setSaving(true);
    api.put('/deposits', {
      kind: selected.kind,
      matchKey: selected.matchKey,
      nickname: form.nickname?.trim() || null,
      interestRate: form.interestRate === '' ? null : Number(form.interestRate),
      maturityDate: form.maturityDate || null,
      termMonths: form.termMonths === '' ? null : Number(form.termMonths),
      note: form.note?.trim() || null,
    })
      .then(load)
      .then(() => closeDrawer())
      .catch((err) => { console.error(err); setNotice('Failed to save deposit details.'); })
      .finally(() => setSaving(false));
  };

  const resetMeta = () => {
    if (!selected) return;
    setConfirmReset(true);
  };

  const confirmResetMeta = () => {
    if (!selected) return;
    setSaving(true);
    api.delete('/deposits', { params: { kind: selected.kind, matchKey: selected.matchKey } })
      .then(load)
      .then(() => { setConfirmReset(false); closeDrawer(); })
      .catch((err) => { console.error(err); setNotice('Failed to clear saved details.'); setConfirmReset(false); })
      .finally(() => setSaving(false));
  };

  if (loading) {
    return <PageSkeleton variant="cards" label="Loading investments…" />;
  }

  const rds = data?.recurringDeposits ?? [];
  const fds = data?.fixedDeposits ?? [];
  const activeRdCount = rds.filter(r => !r.isClosed).length;
  const empty = rds.length === 0 && fds.length === 0;

  return (
    <div className="inv-page-shell" style={{ ...s.page, marginRight: selected && (typeof window !== 'undefined' && window.innerWidth > 1024) ? drawerWidth : 0, transition: 'margin-right 0.2s ease' }}>
      <style>{`
        .inv-page-shell {
          container-type: inline-size;
          container-name: inv-page;
        }
        @container inv-page (max-width: 780px) {
          .inv-page-shell .stats-grid-responsive {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 12px;
          }
        }
        @container inv-page (max-width: 440px) {
          .inv-page-shell .stats-grid-responsive {
            grid-template-columns: minmax(0, 1fr);
          }
        }
      `}</style>
      {notice && (
        <div className="ui-notice ui-notice--error" role="alert">
          <span>{notice}</span>
          <button type="button" className="ui-notice-close" onClick={() => setNotice(null)} aria-label="Dismiss message"><FiX size={15} /></button>
        </div>
      )}
      {/* ── Stat cards ── */}
      <div className="stats-grid-responsive">
        <StatCard label="Total invested" value={fmt.format(data?.totalInvested ?? 0)} accent={T.indigoSoft} sub="RD contributions + FD principal" />
        <StatCard label="Monthly RD commitment" value={fmt.format(data?.monthlyRdCommitment ?? 0)} valueColor="var(--stat-tile-label)" sub={`${activeRdCount} active recurring deposit${activeRdCount === 1 ? '' : 's'}`} />
        <StatCard label="Fixed deposits" value={fmt.format(data?.totalFdPrincipal ?? 0)} valueColor="#38bdf8" sub={`${data?.activeFdCount ?? 0} active`} />
        <StatCard label="FD returns received" value={fmt.format(data?.totalFdReturns ?? 0)} valueColor="#34d399" sub="Matured / interest credited" />
      </div>

      {empty ? (
        <div style={s.card}>
          <EmptyState icon="🏦" title="No deposits detected" subtitle="RD installments and fixed deposits from your statements will show up here automatically." />
        </div>
      ) : (
        <div className="layout-equal-2col">
          {/* ── Recurring Deposits ── */}
          <div style={s.card}>
            <p style={s.cardTitle}>Recurring Deposits</p>
            <p style={s.cardSub}>{fmt.format(data.monthlyRdCommitment)}/month across {activeRdCount} active plan{activeRdCount === 1 ? '' : 's'}</p>
            {rds.length === 0 ? (
              <EmptyState icon="🔁" title="No RDs" subtitle="No recurring-deposit installments found." compact />
            ) : (
              <div>
                {rds.map((r) => (
                  <div key={r.matchKey} className="deposit-row" role="button" tabIndex={0} onClick={() => openDeposit('RD', r)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDeposit('RD', r); } }} title="View & edit">
                    <div style={s.iconBox(r.isClosed ? T.greenDim : T.indigoDim, r.isClosed ? T.green : T.indigo)}>
                      {r.isClosed ? <FiCheckCircle size={16} /> : <FiRefreshCw size={16} />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: '13px', fontWeight: 700, color: T.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {r.name}
                      </p>
                      <p style={{ margin: '2px 0 0', fontSize: '11px', color: T.muted }}>
                        {r.isClosed
                          ? `Closed ${fmtDate(r.closedOn)} · ${r.installmentsPaid} installments paid`
                          : `${r.installmentsPaid} paid · ${fmt.format(r.totalInvested)} so far · next ~${fmtDate(r.nextInstallmentDate)}`}
                      </p>
                      {!r.isClosed && r.progressPct != null && (
                        <div style={{ marginTop: '7px' }}>
                          <div className="ui-progress ui-progress--sm">
                            <div className="ui-progress-fill" style={{ width: `${Math.max(0, Math.min(100, r.progressPct))}%`, background: T.indigo }} />
                          </div>
                          <p style={{ margin: '3px 0 0', fontSize: '10px', color: T.faint }}>
                            {r.installmentsPaid} of {r.termMonths} installments · {r.monthsRemaining} left
                            {r.maturityDate ? ` · matures ${fmtDate(r.maturityDate)}` : ''}
                          </p>
                        </div>
                      )}
                    </div>
                    <p className="tnum" style={{ margin: 0, fontSize: '14px', fontWeight: 800, color: T.indigo, flexShrink: 0 }}>{fmt.format(r.isClosed ? r.totalInvested : r.monthlyAmount)}</p>
                    <FiChevronRight size={15} className="deposit-row-chevron" />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── Fixed Deposits ── */}
          <div style={s.card}>
            <p style={s.cardTitle}>Fixed Deposits</p>
            <p style={s.cardSub}>{fmt.format(data.totalFdPrincipal)} principal · {data.activeFdCount} active</p>
            {fds.length === 0 ? (
              <EmptyState icon="🔒" title="No FDs" subtitle="No fixed-deposit transactions found." compact />
            ) : (
              <div>
                {fds.map((f) => (
                  <div key={f.matchKey} className="deposit-row" role="button" tabIndex={0} onClick={() => openDeposit('FD', f)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDeposit('FD', f); } }} title="View & edit">
                    <div style={s.iconBox(f.isMatured ? T.greenDim : T.indigoDim, f.isMatured ? T.green : T.indigo)}>
                      {f.isMatured ? <FiCheckCircle size={16} /> : <FiLock size={16} />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: '13px', fontWeight: 700, color: T.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {f.name}
                      </p>
                      <p style={{ margin: '2px 0 0', fontSize: '11px', color: T.muted, display: 'flex', alignItems: 'center', gap: '5px' }}>
                        {f.isMatured
                          ? <><FiCheckCircle size={11} style={{ color: T.green }} /> Matured · {fmt.format(f.returns)} received{f.netGain > 0 ? ` · +${fmt.format(f.netGain)} gain` : ''}</>
                          : f.maturityDate
                            ? <><FiClock size={11} style={{ color: T.amber }} /> Matures {fmtDate(f.maturityDate)}{f.daysToMaturity != null && f.daysToMaturity >= 0 ? ` · ${f.daysToMaturity}d` : ''}</>
                            : <><FiClock size={11} style={{ color: T.amber }} /> Placed {fmtDate(f.placedOn)}</>}
                      </p>
                      {f.maturityValue != null && (
                        <p style={{ margin: '3px 0 0', fontSize: '10px', color: T.faint }}>
                          Projected maturity value {fmt.format(f.maturityValue)}{f.interestRate ? ` @ ${f.interestRate}%` : ''}
                        </p>
                      )}
                    </div>
                    <p className="tnum" style={{ margin: 0, fontSize: '14px', fontWeight: 800, color: f.isMatured ? T.green : T.text, flexShrink: 0 }}>
                      {fmt.format(f.principal > 0 ? f.principal : f.returns)}
                    </p>
                    <FiChevronRight size={15} className="deposit-row-chevron" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Detail + edit drawer ── */}
      <Drawer
        open={!!selected}
        onClose={closeDrawer}
        title={selected?.kind === 'FD' ? 'Fixed deposit' : 'Recurring deposit'}
        width={typeof window !== 'undefined' && window.innerWidth <= 640 ? '100vw' : drawerWidth}
        onWidthChange={setDrawerWidth}
        minWidth={typeof window !== 'undefined' && window.innerWidth <= 640 ? 280 : 420}
        modal={typeof window !== 'undefined' && window.innerWidth <= 1024}
      >
        {selected && form && (
          <>
            {/* Summary header */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '8px 0 22px', borderBottom: `1px solid ${T.border}`, marginBottom: '22px' }}>
              <Avatar name={selected.name} size={52} />
              <div style={{ fontSize: '32px', fontWeight: 800, letterSpacing: '-0.5px', color: T.indigo }}>
                {fmt.format(selected.kind === 'FD' ? (selected.principal > 0 ? selected.principal : selected.returns) : selected.totalInvested)}
              </div>
              <div style={{ color: T.muted, fontSize: '14px', fontWeight: 600, textAlign: 'center' }}>{selected.name}</div>
              <div style={{ color: T.faint, fontSize: '12px', textAlign: 'center' }}>
                {selected.kind === 'FD'
                  ? `Placed ${fmtDate(selected.placedOn)}${selected.isMatured ? ` · matured` : ''}`
                  : `${selected.installmentsPaid} installments of ${fmt.format(selected.monthlyAmount)} · since ${fmtDate(selected.firstInstallmentDate)}${selected.isClosed ? ` · closed ${fmtDate(selected.closedOn)}` : ''}`}
              </div>
            </div>

            {/* Editable metadata */}
            <div style={{ marginBottom: '24px' }}>
              <div style={{ fontSize: '11px', color: T.faint, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px' }}>Details</div>
              <label style={s.metaLabel}>Nickname</label>
              <input className="field-input" style={{ width: '100%', marginBottom: '12px' }} value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} placeholder={selected.name} />

              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={s.metaLabel}>Interest rate (%)</label>
                  <input className="field-input" type="number" step="0.01" style={{ width: '100%', marginBottom: '12px' }} value={form.interestRate} onChange={(e) => setForm({ ...form, interestRate: e.target.value })} placeholder="e.g. 7.1" />
                </div>
                {selected.kind === 'RD' && (
                  <div style={{ flex: 1 }}>
                    <label style={s.metaLabel}>Tenure (months)</label>
                    <input className="field-input" type="number" style={{ width: '100%', marginBottom: '12px' }} value={form.termMonths} onChange={(e) => setForm({ ...form, termMonths: e.target.value })} placeholder="e.g. 12" />
                  </div>
                )}
              </div>

              <label style={s.metaLabel}>Maturity date</label>
              <input className="field-input" type="date" style={{ width: '100%', marginBottom: '12px' }} value={form.maturityDate} onChange={(e) => setForm({ ...form, maturityDate: e.target.value })} />

              {selected.kind === 'FD' && (() => {
                const proj = fdProjection(selected.principal, Number(form.interestRate), selected.placedOn, form.maturityDate);
                return proj && (
                  <div style={{ background: T.indigoDim, border: `1px solid ${T.border}`, borderRadius: '10px', padding: '12px 14px', marginBottom: '12px' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: T.muted, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px' }}>Projected maturity value</div>
                    <div style={{ fontSize: '22px', fontWeight: 800, letterSpacing: '-0.5px', color: T.indigo }}>{fmt.format(proj.value)}</div>
                    <div style={{ fontSize: '11px', color: T.muted, marginTop: '3px' }}>
                      +{fmt.format(proj.interest)} interest @ {form.interestRate}% · {proj.days} days · compounded quarterly
                    </div>
                  </div>
                );
              })()}

              <label style={s.metaLabel}>Note</label>
              <textarea className="field-input" rows={2} style={{ width: '100%', marginBottom: '14px', resize: 'vertical' }} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />

              <div style={{ display: 'flex', gap: '8px' }}>
                <button className="btn primary" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }} onClick={saveMeta} disabled={saving}>
                  <FiEdit2 size={14} /> {saving ? 'Saving…' : 'Save details'}
                </button>
                <button className="btn" title="Clear saved details" onClick={resetMeta} disabled={saving} style={{ display: 'flex', alignItems: 'center', gap: '6px', color: T.red }}>
                  <FiTrash2 size={14} />
                </button>
              </div>
            </div>

            {/* Transaction history */}
            <div style={{ fontSize: '11px', color: T.faint, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: 6 }}>
              {loadingTxns ? <><Spinner size="xs" /> Loading transactions…</> : `${txns.length} transaction${txns.length === 1 ? '' : 's'}`}
            </div>
            {loadingTxns ? (
              <SkeletonRows count={4} columns={2} showAvatar label="Loading transactions…" />
            ) : txns.length === 0 ? (
              <EmptyState icon="📭" title="No transactions" subtitle="No transactions matched this deposit." compact />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {txns.map((t, idx) => (
                  <div key={`${t.bankReference}-${idx}`} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 0', borderBottom: idx < txns.length - 1 ? `1px solid ${T.borderSub}` : 'none' }}>
                    <Avatar name={selected.name} size={36} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, color: T.text, fontSize: '13px' }}>{fmtDate(t.date)}</div>
                      <div style={{ fontSize: '11px', color: T.muted, marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.description}</div>
                    </div>
                    <div style={{ fontWeight: 800, fontSize: '14px', color: t.isCredit ? T.green : T.indigo, whiteSpace: 'nowrap' }}>
                      {t.isCredit ? '+' : '−'}{fmt.format(t.amount)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </Drawer>

      <ConfirmDialog
        open={confirmReset}
        title="Clear deposit details?"
        message="Remove the saved nickname, rate, maturity date, and note for this deposit?"
        confirmLabel="Clear details"
        danger
        busy={saving}
        onConfirm={confirmResetMeta}
        onCancel={() => !saving && setConfirmReset(false)}
      />
    </div>
  );
}
