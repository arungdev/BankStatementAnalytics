import { useState, useEffect, useRef } from "react";
import { useNavigate } from 'react-router-dom';
import { dashboardPages } from '../utils/dashboardPages';
import { FiSearch, FiArrowRight, FiTag, FiCalendar, FiX } from 'react-icons/fi';
import api from '../api/client';
import RequestError from './RequestError';
import { searchResultPath } from '../utils/searchNavigation';
import { currencyFormatter as fmt, maskName, isAmountMasked, MASKED_AMOUNT } from '../utils/format';
import './SearchModal.css';

export default function SearchModal({ isOpen, onClose }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState({ transactions: [], merchants: [], navigation: [] });
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef(null);
  const navigate = useNavigate();
  const [previousOpen, setPreviousOpen] = useState(isOpen);
  if (previousOpen !== isOpen) {
    setPreviousOpen(isOpen);
    if (isOpen) { setQuery(''); setResults({ transactions: [], merchants: [], navigation: [] }); setSelectedIndex(0); }
  }
  const [previousQuery, setPreviousQuery] = useState(query);
  if (previousQuery !== query) {
    setPreviousQuery(query); setSelectedIndex(0); setSearchError(null);
    if (query.trim().length < 2) { setResults({ transactions: [], merchants: [], navigation: [] }); setLoading(false); }
  }

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  // Debounced search
  useEffect(() => {
    if (!isOpen || !query || query.trim().length < 2) {
      return;
    }

    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      setSearchError(null);
      api.get(`/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal })
        .then(res => {
          if (!active) return;
          setResults(res.data || { transactions: [], merchants: [], navigation: [] });
          setSelectedIndex(0);
        })
        .catch(err => { if (active) setSearchError(err); })
        .finally(() => { if (active) setLoading(false); });
    }, 200);

    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [query, isOpen, searchAttempt]);

  // Flatten items for keyboard navigation
  const flatItems = [
    ...(results.navigation || []).map(item => ({ type: 'nav', data: item })),
    ...(results.merchants || []).map(item => ({ type: 'merchant', data: item })),
    ...(results.transactions || []).map(item => ({ type: 'tx', data: item })),
  ];

  const handleSelect = (item) => {
    if (!item) return;
    onClose();
    navigate(searchResultPath(item));
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev < flatItems.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => (prev > 0 ? prev - 1 : Math.max(0, flatItems.length - 1)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flatItems[selectedIndex]) {
        handleSelect(flatItems[selectedIndex]);
      }
    }
  };

  if (!isOpen) return null;

  let currentIndex = 0;

  return (
    <div
      className="search-modal-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="search-modal-box"
        role="dialog"
        aria-modal="true"
        aria-label="Global search"
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <RequestError error={searchError} onRetry={() => setSearchAttempt(value => value + 1)} />
        {/* Search Header */}
        <div className="search-modal-header">
          <FiSearch size={19} style={{ color: 'var(--primary)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            className="search-modal-input"
            placeholder="Search transactions, merchants, amounts, or jump to page..."
            value={query}
            onChange={e => setQuery(e.target.value)}
            aria-label="Search transactions, merchants, and pages"
          />
          {query && (
            <button
              type="button"
              className="search-modal-clear"
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <FiX size={15} />
            </button>
          )}
          <span className="search-modal-esc">ESC</span>
        </div>

        {/* Results Area */}
        <div className="search-modal-body">
          {loading && (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              Searching across transactions and merchants...
            </div>
          )}

          {!loading && !query && (
            <div style={{ padding: '10px 6px 6px' }}>
              <div className="search-modal-section-label">Quick Jump</div>
              <div className="search-quick-grid">
                {[
                  { label: 'Overview', path: '/' },
                  { label: 'Transactions', path: '/transactions' },
                  { label: 'Trends & Heatmap', path: '/trends' },
                  { label: 'Insights', path: '/insights' },
                  { label: 'Merchants', path: '/merchants' },
                  { label: 'Budgets', path: '/budgets' },
                  { label: 'Goals', path: '/goals' },
                  { label: 'Bills & Subs', path: '/bills' },
                  { label: 'Reports', path: '/reports' },
                  { label: 'Groups', path: '/group-expenses' },
                  ...dashboardPages,
                  { label: 'Settings', path: '/settings' },
                ].map(p => (
                  <button
                    type="button"
                    key={p.path}
                    className="search-quick-btn"
                    onClick={() => { onClose(); navigate(p.path); }}
                  >
                    <span>{p.label}</span>
                    <FiArrowRight size={12} style={{ opacity: 0.65, flexShrink: 0 }} />
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && !searchError && query && flatItems.length === 0 && (
            <div style={{ padding: '40px 20px', textAlign: 'center' }}>
              <p style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: 'var(--text-main)' }}>No results found</p>
              <p style={{ margin: '5px 0 0', fontSize: '12.5px', color: 'var(--text-muted)' }}>
                Try searching for a different merchant, amount, or tag
              </p>
            </div>
          )}

          {/* Navigation matches */}
          {results.navigation?.length > 0 && (
            <div style={{ marginBottom: '14px' }}>
              <div className="search-modal-section-label">Pages</div>
              {results.navigation.map(nav => {
                const isSelected = currentIndex === selectedIndex;
                const thisIdx = currentIndex++;
                return (
                  <div
                    key={nav.path}
                    className={`search-result-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => handleSelect({ type: 'nav', data: nav })}
                    onMouseEnter={() => setSelectedIndex(thisIdx)}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 700, color: isSelected ? 'var(--primary)' : 'var(--text-main)' }}>
                        {nav.title}
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>{nav.description}</div>
                    </div>
                    <FiArrowRight size={14} style={{ color: isSelected ? 'var(--primary)' : 'var(--text-muted)' }} />
                  </div>
                );
              })}
            </div>
          )}

          {/* Merchant matches */}
          {results.merchants?.length > 0 && (
            <div style={{ marginBottom: '14px' }}>
              <div className="search-modal-section-label">Merchants</div>
              {results.merchants.map(m => {
                const isSelected = currentIndex === selectedIndex;
                const thisIdx = currentIndex++;
                return (
                  <div
                    key={m.id}
                    className={`search-result-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => handleSelect({ type: 'merchant', data: m })}
                    onMouseEnter={() => setSelectedIndex(thisIdx)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <FiTag size={13} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                      <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {maskName(m.name)}
                      </span>
                      <span style={{
                        fontSize: '11px',
                        padding: '2px 8px',
                        background: 'var(--surface-2)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: '12px',
                        color: 'var(--text-muted)',
                        flexShrink: 0,
                      }}>
                        {m.category}
                      </span>
                    </div>
                    <span style={{ fontSize: '11px', color: isSelected ? 'var(--primary)' : 'var(--text-muted)', whiteSpace: 'nowrap' }}>Filter transactions →</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Transaction matches */}
          {results.transactions?.length > 0 && (
            <div>
              <div className="search-modal-section-label">
                Transactions ({results.transactions.length})
              </div>
              {results.transactions.map(t => {
                const isSelected = currentIndex === selectedIndex;
                const thisIdx = currentIndex++;
                const isCredit = t.credit > 0;
                const amt = isCredit ? t.credit : t.debit;
                const displayAmt = isAmountMasked() ? MASKED_AMOUNT : fmt.format(amt);
                const dt = new Date(t.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

                return (
                  <div
                    key={`${t.accountId}-${t.bankReference}-${t.date}`}
                    className={`search-result-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => handleSelect({ type: 'tx', data: t })}
                    onMouseEnter={() => setSelectedIndex(thisIdx)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{
                          fontSize: '13px',
                          fontWeight: 700,
                          color: 'var(--text-main)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}>
                          {maskName(t.merchant || t.description || 'Transaction')}
                        </span>
                        <span style={{
                          fontSize: '10px',
                          padding: '1px 7px',
                          borderRadius: '999px',
                          background: 'var(--surface-2)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-muted)',
                          flexShrink: 0,
                        }}>
                          {t.category}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px', fontSize: '11px', color: 'var(--text-muted)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                          <FiCalendar size={11} /> {dt}
                        </span>
                        {t.narration && (
                          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            · {t.narration}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="tnum" style={{
                      fontWeight: 800,
                      fontSize: '13px',
                      color: isCredit ? 'var(--chart-income)' : 'var(--text-main)',
                      flexShrink: 0,
                    }}>
                      {isCredit ? '+' : '−'}{displayAmt}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer info */}
        <div className="search-modal-footer">
          <div style={{ display: 'flex', gap: '14px' }}>
            <span><kbd>↑</kbd> <kbd>↓</kbd> to navigate</span>
            <span><kbd>↵</kbd> to select</span>
          </div>
          <span>Tip: Type an amount or merchant</span>
        </div>
      </div>
    </div>
  );
}
