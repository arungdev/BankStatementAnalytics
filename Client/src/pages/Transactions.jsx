import usePagePreference from '../hooks/usePagePreference';
import { preferenceValidators, oneOf } from '../utils/viewPreferences';
import { canEditWorkspace } from '../utils/workspacePermissions';
import useAsyncResource from '../hooks/useAsyncResource';
import useDeploymentFeature from '../hooks/useDeploymentFeature';
import { useEffect, useState, useRef, useCallback } from "react";
import { useLocation, useOutletContext, useSearchParams, useNavigate } from "react-router-dom";
import api from "../api/client";
import ConfirmDialog from "../components/ConfirmDialog";
import { notify } from "../utils/notify";
import useTransactions from "../hooks/useTransactions";
import RequestError from "../components/RequestError";
import { buildTransactionParams } from "../utils/transactionQuery";
import { Avatar, Badge, Button, Drawer, EmptyState, Tabs, useAuth } from "@common/client";
import { useAccount } from "../context/useAccount";
import { ALL_ACCOUNTS } from "../components/AccountFilter";
import { FiDownload, FiFileText, FiRotateCcw, FiFilter, FiSearch, FiAlertCircle, FiScissors, FiTag, FiUsers } from "react-icons/fi";
import { getUploads, revertStatement, retryAutoImport } from "../api/statements";
// ── Same DateRangePicker component used on Insights/Trends ──────────────


import Pagination from "../components/Pagination";
import TablePageTransition from "../components/TablePageTransition";
import { PageSkeleton, SkeletonRows, Spinner } from "../components/LoadingState";
import CategoryPicker from "../components/CategoryPicker";
import SplitTransactionModal from "../components/SplitTransactionModal";
import TransactionGPayContext from "../components/TransactionGPayContext";
import TransactionBillSplits from "../components/TransactionBillSplits";
import { getPersonalTransactionNote, withPersonalTransactionNote } from "../utils/gpayContext";
import TagPicker from "../components/TagPicker";
import ManageTagsModal from "../components/ManageTagsModal";
import { currencyFormatter, maskName } from "../utils/format";
import { validateCategoryName, findExistingName } from "../utils/categoryName";

/* ─── Design tokens — mapped to the global CSS variable system so both the
 * inline styles and the injected <style> block below pick up light/dark. */
const T = {
  indigo:     'var(--primary)',
  indigoDim:  'var(--primary-light)',
  surface:    'var(--surface)',
  bg:         'var(--surface-2)',
  border:     'var(--border-color)',
  borderSub:  'var(--border-subtle)',
  text:       'var(--text-main)',
  muted:      'var(--text-muted)',
  faint:      'var(--text-faint)',
  red:        'var(--danger)',
  green:      'var(--success)',
  blue:       'var(--primary)',
  blueDim:    'var(--primary-light)',
};

/* ─── TransactionsFilters — rendered in Layout's PageHeader filter row ──── */


export default function Transactions() {
  const { role } = useAuth();
  const canEdit = canEditWorkspace(role);
  const importHistoryEnabled = useDeploymentFeature('importHistory');
  const canRetryImport = useDeploymentFeature('hostFiles');
  const { selectedAccountId } = useAccount();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  // ── Date filter now lives in Layout, shared with the header row ───────
  const {
    accounts = [],
    registerAssistantSelection,
    transactionsRange: dateRange = { start: null, end: null, preset: 'ALL' },
  } = useOutletContext() ?? {};

  // "All accounts" is a real combined view: accountId 0 plus an accountIds CSV
  // (the same contract Trends/Insights use), with each row carrying its own
  // account. A specific selection stays the single-account path.
  const linkedUploadId = searchParams.get('uploadId');
  const linkedAccountId = /^[1-9]\d*$/.test(searchParams.get('accountId') || '')
    ? Number(searchParams.get('accountId')) : null;
  const isAllAccounts = !linkedAccountId && selectedAccountId === ALL_ACCOUNTS;
  const effectiveAccountId = linkedAccountId || (isAllAccounts ? (accounts.length > 0 ? 0 : null) : selectedAccountId);
  const accountScope = isAllAccounts ? accounts.map(a => a.id).join(',') : String(effectiveAccountId ?? '');
  const preferenceScope = isAllAccounts ? 'all' : effectiveAccountId ?? 'pending';
  const accountById = new Map(accounts.map(a => [a.id, a]));
  const accountLabel = (accountId, fallback = '') => {
    const a = accountById.get(accountId);
    return a ? `${a.bankName} ····${a.accountNumber?.slice(-4) || '****'}` : fallback;
  };
  // Rows are identified by account + bank + reference — a BankReference alone
  // can repeat across accounts once the list spans all of them.
  const txKey = (t) => `${t.accountId}|${t.bankType}|${t.id}`;



  const [splitModalTx, setSplitModalTx] = useState(null);
  const [confirmTxAction, setConfirmTxAction] = useState(null);
  // Full-page loader only before the first load — later refetches (search typing,
  // paging) keep the list mounted so the search input doesn't lose focus.



  // Categories from API
  const [categories, setCategories] = useState([]);
  // Most-used category values (names), ranked by usage — drives the "Frequently used" group.
  const [frequentCategories, setFrequentCategories] = useState([]);

  // Pagination state (itemsPerPage persists across reloads; page resets to 1)
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = usePagePreference('transactions', 'pageSize', 10, { scope: preferenceScope, legacyKey: 'transactionsPerPage', validate: preferenceValidators.pageSize });

  // ── Column sort ───────────────────────────────────────────────────────
  // Server-side (the list is server-paginated); date-descending is the default.
  const [sortBy, setSortBy] = usePagePreference('transactions', 'sortBy', 'date', { scope: preferenceScope, validate: oneOf('date', 'merchant', 'category', 'amount') });
  const [sortDir, setSortDir] = usePagePreference('transactions', 'sortDir', 'desc', { scope: preferenceScope, validate: oneOf('asc', 'desc') });
  const toggleSort = (col) => {
    if (sortBy === col) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      // Text columns read naturally A→Z first; date/amount biggest-first.
      setSortDir(col === 'merchant' || col === 'category' ? 'asc' : 'desc');
    }
    setCurrentPage(1);
  };

  // Quick filter: show only transactions with no category yet
  const [uncategorizedOnly, setUncategorizedOnly] = usePagePreference('transactions', 'uncategorizedOnly', false, { scope: preferenceScope });
  const toggleUncategorized = () => {
    setUncategorizedOnly(v => !v);
    setCurrentPage(1);
  };

  // Quick filter: min/max transaction amount range
  const [minAmount, setMinAmount] = usePagePreference('transactions', 'minAmount', null, { scope: preferenceScope, validate: preferenceValidators.amount });
  const [maxAmount, setMaxAmount] = usePagePreference('transactions', 'maxAmount', null, { scope: preferenceScope, validate: preferenceValidators.amount });
  // Quick filter: specific category name ('' = all).
  const [selectedCategory, setSelectedCategory] = usePagePreference('transactions', 'category', '', { scope: preferenceScope });
  // Column header dropdown: which header menu is open ('category' | 'amount' | null).
  const [headerMenu, setHeaderMenu] = useState(null);
  const headerMenuRef = useRef(null);

  // ── Bulk selection ────────────────────────────────────────────────────
  // Set of BankReferences. Kept across pages (so you can page through and act
  // once) but cleared whenever the account or filters change underneath it.
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [selectionFilterKey, setSelectionFilterKey] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkTag, setBulkTag] = useState('');
  const clearSelection = () => setSelectedIds(new Set());

  const toggleSelected = (key) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  // Search — searchInput follows the textbox, search is its debounced value used for fetching
  const linkedSearch = searchParams.get('search') ?? searchParams.get('q');
  const [searchInput, setSearchInput] = usePagePreference('transactions', 'search', '', { scope: preferenceScope });
  const [search, setSearch] = useState(searchInput.trim());
  const [uploadFilter, setUploadFilter] = useState(null); // { id, fileName, accountId } | null
  const anomalyNavigationKey = location.state?.fromAnomaly ? location.key : null;
  const linkedSearchKey = JSON.stringify([preferenceScope, linkedSearch, linkedUploadId, anomalyNavigationKey]);
  const [previousLinkedSearch, setPreviousLinkedSearch] = useState(null);
  if (previousLinkedSearch !== linkedSearchKey) {
    setPreviousLinkedSearch(linkedSearchKey);
    if (linkedSearch !== null) { setSearchInput(linkedSearch); setSearch(linkedSearch.trim()); }
    if (linkedSearch !== null || linkedUploadId) {
      setUncategorizedOnly(false); setSelectedCategory(''); setMinAmount(null); setMaxAmount(null);
    }
    if (anomalyNavigationKey) setUploadFilter(null);
    setCurrentPage(1);
  }
  useEffect(() => {
    const handle = setTimeout(() => {
      setSearch(searchInput.trim());
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(handle);
  }, [searchInput]);

  // Close column header dropdown on outside click.
  useEffect(() => {
    if (!headerMenu) return;
    const handler = (e) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target)) setHeaderMenu(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [headerMenu]);

  // Sidebar state
  const [selectedTx, setSelectedTx] = useState(null);
  const [sidebarWidth, setSidebarWidth] = usePagePreference('transactions', 'drawerWidth', 450, { validate: preferenceValidators.width });
  const [tags, setTags] = useState([]);
  const [recentTags, setRecentTags] = useState([]);
  const [manageTagsModalOpen, setManageTagsModalOpen] = useState(false);
  const [, setTagEditRowId] = useState(null);   // row whose inline "+ tag" input is open
  const [noteEditRowId, setNoteEditRowId] = useState(null); // row whose inline note input is open

  // Upload modal + a bump to force the transaction list to re-fetch after an upload
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    if (!canEdit || !registerAssistantSelection || selectedIds.size === 0) return;
    return registerAssistantSelection({
      selection: [...selectedIds],
      onApplied: () => {
        setSelectedTx(null);
        setRefreshKey(key => key + 1);
      },
    });
  }, [canEdit, registerAssistantSelection, selectedIds]);

  // Upload-history RHS drawer
  const [showUploadHistory, setShowUploadHistory] = useState(false);
  const [uploadTab, setUploadTab] = useState('success'); // 'success' | 'failed'

  // The reminders panel deep-links here as /transactions?uploads=1 to surface a
  // failed import's "Try again". Derived rather than synced into state via an
  // effect, so it also works when this page is already mounted.
  const deepLinkedToUploads = searchParams.get('uploads') === '1';
  const uploadHistoryOpen = showUploadHistory || deepLinkedToUploads;

  const closeUploadHistory = () => {
    setShowUploadHistory(false);
    if (searchParams.has('uploads')) {
      const next = new URLSearchParams(searchParams);
      next.delete('uploads');
      setSearchParams(next, { replace: true });
    }
  };

  // "Try again" on a failed auto-import: a per-row PDF-password draft and busy flag.
  const [retryPw, setRetryPw] = useState({});
  const [retrying, setRetrying] = useState({});

  const handleRetryImport = async (fail) => {
    setRetrying(prev => ({ ...prev, [fail.id]: true }));
    try {
      await retryAutoImport(fail.id, retryPw[fail.id] || '');
      // Imported (or already present): drop the failed row and refresh the list.
      setImportFails(prev => prev.filter(f => f.id !== fail.id));
      setRetryPw(prev => { const next = { ...prev }; delete next[fail.id]; return next; });
      setRefreshKey(k => k + 1);
      getUploads()
        .then(res => setUploads((res.data || [])
          .filter(u => isAllAccounts || String(u.accountId) === String(effectiveAccountId))
          .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))))
        .catch(() => {});
    } catch (err) {
      notify(err.response?.data?.message || "Retry failed. Please check the password and try again.");
    } finally {
      setRetrying(prev => { const next = { ...prev }; delete next[fail.id]; return next; });
    }
  };

  // "N new" drill-down: restrict the list to the transactions a given upload added.
  // Tagged with its account so it silently stops applying if the account changes.
  const activeUploadFilter =
    uploadFilter && String(uploadFilter.accountId) === String(effectiveAccountId)
      ? uploadFilter
      : null;

  const showNewTransactions = (upload) => {
    closeUploadHistory();
    setSelectedTx(null);
    setSearchInput(''); setSearch(''); setUncategorizedOnly(false); setSelectedCategory(''); setMinAmount(null); setMaxAmount(null);
    setUploadFilter({ id: upload.id, fileName: upload.fileName, accountId: effectiveAccountId });
    setCurrentPage(1);
  };

  const loadUploadHistory = useCallback(async signal => {
    if (!uploadHistoryOpen || effectiveAccountId == null) return { uploads: [], importFails: [] };
    const [success, failures] = await Promise.all([
      api.get('/statements/uploads', { signal }), importHistoryEnabled ? api.get('/statements/auto-imports', { signal }) : null]);
    return {
      uploads: (success.data || []).filter(u => isAllAccounts || String(u.accountId) === String(effectiveAccountId)),
      importFails: (failures?.data || []).filter(h => h.status === 'Failed' && (isAllAccounts || String(h.accountId) === String(effectiveAccountId))),
    };
  }, [uploadHistoryOpen, effectiveAccountId, isAllAccounts, importHistoryEnabled]);
  const { data: uploadHistory, loading: loadingUploads, error: historyError, retry: retryHistory, updateData: updateHistory } = useAsyncResource(loadUploadHistory, { uploads: [], importFails: [] });
  const { uploads, importFails } = uploadHistory;
  const setUploads = update => updateHistory(previous => ({ ...previous, uploads: typeof update === 'function' ? update(previous.uploads) : update }));
  const setImportFails = update => updateHistory(previous => ({ ...previous, importFails: typeof update === 'function' ? update(previous.importFails) : update }));
  const [historyLoaded, setHistoryLoaded] = useState(uploadHistory);
  if (historyLoaded !== uploadHistory) {
    setHistoryLoaded(uploadHistory);
    if (deepLinkedToUploads && importFails.length > 0) setUploadTab('failed');
  }

  const executeRevert = async (upload) => {
    setConfirmTxAction(null);
    try {
      await revertStatement(upload.id);
      setUploads(prev => prev.filter(u => u.id !== upload.id));
      setUploadFilter(f => (f && f.id === upload.id ? null : f));
      setRefreshKey(k => k + 1);
    } catch {
      notify("Could not revert this upload. Please try again.");
    }
  };

  const handleRevert = (upload) => {
    if (!upload?.id) return;
    setConfirmTxAction({
      title: "Revert statement upload",
      message: `Revert "${upload.fileName}"? Its imported transactions will be removed.`,
      confirmLabel: "Revert",
      danger: true,
      onConfirm: () => executeRevert(upload),
    });
  };

  // Refetch on tab focus (throttled) so transactions the watcher imported while
  // the user was away — e.g. right after dropping a file in the folder — appear
  // without a manual reload.
  useEffect(() => {
    let last = Date.now();
    const onFocus = () => {
      if (Date.now() - last > 15000) {
        last = Date.now();
        setRefreshKey(k => k + 1);
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const loadFrequentCategories = () => {
    api.get('/categories/usage')
      .then(res => setFrequentCategories((res.data || []).map(x => x.name)))
      .catch(err => console.error("Failed to load category usage", err));
  };

  useEffect(() => {
    api.get('/categories')
      .then(res => setCategories(res.data || []))
      .catch(err => console.error("Failed to load categories", err));

    loadFrequentCategories();

    api.get('/tags')
      .then(res => setTags(res.data || []))
      .catch(err => console.error("Failed to load tags", err));

    api.get('/tags/recent')
      .then(res => setRecentTags(res.data || []))
      .catch(err => console.error("Failed to load recent tags", err));
  }, []);

  // ── Helper: Date → "yyyy-MM-dd" string in local time ──────────────────
  const toLocalDate = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const rangeKey = String(dateRange.start) + '|' + String(dateRange.end);
  const [previousRangeKey, setPreviousRangeKey] = useState(rangeKey);
  if (previousRangeKey !== rangeKey) { setPreviousRangeKey(rangeKey); setCurrentPage(1); }
  const [previousAccountId, setPreviousAccountId] = useState(effectiveAccountId);
  if (previousAccountId !== effectiveAccountId) {
    setPreviousAccountId(effectiveAccountId);
    setSearch((linkedSearch ?? searchInput).trim());
    setSelectedTx(null); setTagEditRowId(null); setNoteEditRowId(null); setCurrentPage(1);
  }

  // Selection survives paging, but not a change to what's being listed — acting
  // on rows the user can no longer see would be a surprise. Reset during render
  // rather than in an effect so no stale selection is ever painted.
  const filterKey = [
    accountScope,
    dateRange.start, dateRange.end,
    uncategorizedOnly, search, uploadFilter?.id ?? '', linkedUploadId,
    minAmount, maxAmount, selectedCategory,
  ].join('|');
  if (selectionFilterKey !== filterKey) {
    setSelectionFilterKey(filterKey);
    if (selectedIds.size > 0) setSelectedIds(new Set());
  }

  const { data: transactionData, loading, hasLoaded, error: transactionError, retry: retryTransactions, setTransactions: setTx } = useTransactions(
    effectiveAccountId, {
      page: currentPage, pageSize: itemsPerPage,
      accountIds: isAllAccounts ? accountScope : undefined,
      startDate: dateRange.start ? toLocalDate(dateRange.start) : undefined,
      endDate: dateRange.end ? toLocalDate(dateRange.end) : undefined,
      uploadId: linkedUploadId || activeUploadFilter?.id, uncategorizedOnly, search,
      sortBy, sortDir, minAmount, maxAmount, category: selectedCategory,
    }, refreshKey);
  const tx = transactionData.transactions || [];
  const loadedPageKey = tx.map(t => `${t.accountId}|${t.bankType}|${t.id}`).join(';');
  const totalTransactions = transactionData.totalCount || 0;

  if (loading && !hasLoaded) {
    return <PageSkeleton variant="table" label="Loading transactions…" />;
  }

  if (effectiveAccountId == null) {
    return (
      <EmptyState
        title="No account selected"
        message="Add or select an account to see transactions."
      />
    );
  }

  // Pagination logic
  const totalPages = Math.ceil(totalTransactions / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;

  const handleCategoryChange = (t, selectedValue) => {
    const previousCategory = t.category;
    const previousSubCategory = t.subCategory;
    let resolvedCategory = selectedValue;
    let resolvedSubCategory = null;

    if (selectedValue) {
      for (const cat of categories) {
        if (cat.subCategories?.includes(selectedValue)) {
          resolvedCategory = cat.name;
          resolvedSubCategory = selectedValue;
          break;
        }
      }
    } else {
      resolvedCategory = null;
      resolvedSubCategory = null;
    }

    const displayLabel = resolvedSubCategory || resolvedCategory || '';

    setTx(prev => prev.map(item =>
      txKey(item) === txKey(t)
        ? { ...item, category: displayLabel, subCategory: resolvedSubCategory }
        : item
    ));

    setSelectedTx(prev =>
      prev && txKey(prev) === txKey(t)
        ? { ...prev, category: displayLabel, subCategory: resolvedSubCategory }
        : prev
    );

    api.patch(`/transactions/category`, {
      AccountId: t.accountId,
      BankReference: t.id,
      BankType: t.bankType,
      Category: resolvedCategory,
      SubCategory: resolvedSubCategory
    }).then(() => {
      // Keep the "Frequently used" group in step with the change just made.
      loadFrequentCategories();
      // Reapply the active filters and update the server's count after categorizing.
      if (uncategorizedOnly || selectedCategory) setRefreshKey(k => k + 1);
    }).catch(err => {
      console.error("Failed to update category", err);
      notify("Failed to update category. Please try again.");
      setTx(prev => prev.map(item =>
        txKey(item) === txKey(t)
          ? { ...item, category: previousCategory, subCategory: previousSubCategory }
          : item
      ));
      setSelectedTx(prev =>
        prev && txKey(prev) === txKey(t)
          ? { ...prev, category: previousCategory, subCategory: previousSubCategory }
          : prev
      );
    });
  };

  // Inline "Create category" from the picker: reuse an existing match if one
  // exists, otherwise persist the new top-level category, add it to the local
  // list, then assign it to the transaction.
  const handleCreateCategory = (t, raw) => {
    const { name, error } = validateCategoryName(raw);
    if (error) { notify(error); return; }
    const existing = findExistingName(categories.map(c => c.name), name);
    if (existing) {
      handleCategoryChange(t, existing);
      return;
    }
    api.post('/categories', { name })
      .then(res => {
        const created = res.data;
        setCategories(prev => [
          ...prev,
          { id: created.id, name: created.name, subCategories: created.subCategories || [] },
        ]);
        handleCategoryChange(t, created.name);
      })
      .catch(err => {
        console.error("Failed to create category", err);
        notify(err.response?.data || "Failed to create category.");
      });
  };

  const updateTags = (t, updatedTags) => {
    const previousTags = t.tags;

    setSelectedTx(prev => prev && txKey(prev) === txKey(t) ? { ...prev, tags: updatedTags } : prev);
    setTx(prev => prev.map(item =>
      txKey(item) === txKey(t) ? { ...item, tags: updatedTags } : item
    ));

    api.patch(`/transactions/tags`, {
      AccountId: t.accountId,
      BankReference: t.id,
      BankType: t.bankType,
      Tags: updatedTags
    }).catch(err => {
      console.error("Failed to update tags", err);
      notify("Failed to update tags. Please try again.");
      setSelectedTx(prev => prev && txKey(prev) === txKey(t) ? { ...prev, tags: previousTags } : prev);
      setTx(prev => prev.map(item =>
        txKey(item) === txKey(t) ? { ...item, tags: previousTags } : item
      ));
    });
  };

  const handleTagChange = (updatedTags) => updateTags(selectedTx, updatedTags);

  const handleSelectTag = (tagName) => {
    if (!selectedTx) return;
    const current = selectedTx.tags || [];
    if (!current.includes(tagName)) {
      handleTagChange([...current, tagName]);
      setRecentTags(prev => [tagName, ...prev.filter(t => t.toLowerCase() !== tagName.toLowerCase())]);
    }
  };

  const handleCreateTag = async (raw, targetTx = selectedTx) => {
    let name = (raw || '').trim();
    if (name.startsWith('#')) name = name.slice(1).trim();
    if (!name) return;
    try {
      const res = await api.post('/tags', { name });
      const created = res.data;
      setTags(prev => {
        if (prev.some(t => t.name.toLowerCase() === created.name.toLowerCase())) return prev;
        return [...prev, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      setRecentTags(prev => [created.name, ...prev.filter(t => t.toLowerCase() !== created.name.toLowerCase())]);
      if (targetTx) {
        const current = targetTx.tags || [];
        if (!current.includes(created.name)) {
          updateTags(targetTx, [...current, created.name]);
        }
      }
    } catch (err) {
      console.error("Failed to create tag", err);
      notify(err.response?.data || "Failed to create tag.");
    }
  };


  const handleRemoveTag = (tagToRemove) => {
    handleTagChange((selectedTx.tags || []).filter(t => t !== tagToRemove));
  };

  const updateNote = (t, newNote) => {
    const trimmed = withPersonalTransactionNote(t.note, newNote);
    const previousNote = t.note;
    if (trimmed === (previousNote || '')) return; // nothing changed

    setSelectedTx(prev => prev && txKey(prev) === txKey(t) ? { ...prev, note: trimmed } : prev);
    setTx(prev => prev.map(item =>
      txKey(item) === txKey(t) ? { ...item, note: trimmed } : item
    ));

    api.patch(`/transactions/note`, {
      AccountId: t.accountId,
      BankReference: t.id,
      BankType: t.bankType,
      Note: trimmed
    }).catch(err => {
      console.error("Failed to update note", err);
      notify("Failed to update note. Please try again.");
      setSelectedTx(prev => prev && txKey(prev) === txKey(t) ? { ...prev, note: previousNote } : prev);
      setTx(prev => prev.map(item =>
        txKey(item) === txKey(t) ? { ...item, note: previousNote } : item
      ));
    });
  };

  const handleNoteChange = (newNote) => updateNote(selectedTx, newNote);

  // ── Bulk actions ──────────────────────────────────────────────────────
  // The bulk endpoint acts on one account at a time, and in the combined view a
  // selection can span accounts — so split the selection keys back into
  // (account, bankType) groups and PATCH each. The list is refetched afterwards
  // so the rows reflect server truth (merchant defaults, normalised tags)
  // rather than an optimistic guess applied to many rows at once.
  const runBulk = async (payload, describe) => {
    if (selectedIds.size === 0) return;
    const groups = new Map();
    for (const key of selectedIds) {
      const [accId, bType, ...refParts] = key.split('|');
      const groupKey = `${accId}|${bType}`;
      if (!groups.has(groupKey)) groups.set(groupKey, { accountId: Number(accId), bankType: bType, refs: [] });
      groups.get(groupKey).refs.push(refParts.join('|'));
    }
    setBulkBusy(true);
    try {
      let updated = 0;
      for (const group of groups.values()) {
        const res = await api.patch('/transactions/bulk', {
          AccountId: group.accountId,
          BankType: group.bankType,
          BankReferences: group.refs,
          ...payload,
        });
        updated += res.data?.updated ?? group.refs.length;
      }
      clearSelection();
      setSelectedTx(null);
      setRefreshKey(k => k + 1);
      if (updated === 0) notify(`Nothing to change — ${describe} left every selected transaction as it was.`, "info");
    } catch (err) {
      console.error("Bulk update failed", err);
      notify(err.response?.data?.message || "Bulk update failed. Please try again.");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkCategory = (selectedValue) => {
    let resolvedCategory = selectedValue;
    let resolvedSubCategory = null;
    if (selectedValue) {
      for (const cat of categories) {
        if (cat.subCategories?.includes(selectedValue)) {
          resolvedCategory = cat.name;
          resolvedSubCategory = selectedValue;
          break;
        }
      }
    } else {
      resolvedCategory = null;
    }
    runBulk(
      { Action: 'category', Category: resolvedCategory, SubCategory: resolvedSubCategory },
      'that category',
    ).then(loadFrequentCategories);
  };

  const handleBulkTag = (action, value) => {
    const tag = (value || '').trim().toLowerCase();
    if (!tag) return;
    runBulk({ Action: action, Tag: tag }, `#${tag}`);
  };

  const handleExportCSV = () => {
    const { start: startDate, end: endDate } = dateRange;
    const params = buildTransactionParams({ pageSize: 0,
      accountIds: isAllAccounts ? accountScope : undefined,
      startDate: startDate ? toLocalDate(startDate) : undefined,
      endDate: endDate ? toLocalDate(endDate) : undefined,
      uploadId: linkedUploadId || activeUploadFilter?.id, uncategorizedOnly, search,
      sortBy, sortDir, minAmount, maxAmount, category: selectedCategory,
    });

    api.get(`/statements/${effectiveAccountId}?${params.toString()}`)
      .then(res => {
        let allTx = Array.isArray(res.data) ? res.data : (res.data.transactions || []);
        if (allTx.length === 0) { notify("No transactions to export.", "info"); return; }

        const headers = ["Date", "Merchant", "Category", "Description", "Debit", "Credit", "Balance", "Mode", "UPI Reference"];
        if (isAllAccounts) headers.unshift("Account");
        const csvRows = [headers.join(",")];

        allTx.forEach(t => {
          const row = [
            new Date(t.transactionDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
            `"${(t.merchant || '-').replace(/"/g, '""')}"`,
            `"${(t.category || '-').replace(/"/g, '""')}"`,
            `"${(t.description || '-').replace(/"/g, '""')}"`,
            t.debit || 0,
            t.credit || 0,
            t.balance || 0,
            `"${t.mode || ''}"`,
            `"${t.upiReference || ''}"`
          ];
          if (isAllAccounts) row.unshift(`"${accountLabel(t.accountId, t.bankType).replace(/"/g, '""')}"`);
          csvRows.push(row.join(","));
        });

        const blob = new Blob([csvRows.join("\n")], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.setAttribute("download", `Transactions_${new Date().toISOString().split('T')[0]}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      })
      .catch(err => {
        console.error("Export failed", err);
        notify("Failed to export transactions.");
      });
  };

  // Select-all applies to the rows currently on screen; the selection itself may
  // already hold rows from other pages, so count them separately.
  const pageIds = tx.filter(t => t.id).map(txKey);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.has(id));
  const someOnPageSelected = pageIds.some(id => selectedIds.has(id));

  const toggleSelectPage = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allOnPageSelected) pageIds.forEach(id => next.delete(id));
      else pageIds.forEach(id => next.add(id));
      return next;
    });
  };

  return (
    <div className="tx-page-shell" style={{ marginRight: (selectedTx || uploadHistoryOpen) && (typeof window !== 'undefined' && window.innerWidth > 1024) ? sidebarWidth : 0, transition: 'margin-right 0.2s ease' }}>
      <RequestError error={historyError} onRetry={retryHistory} />
      <RequestError error={transactionError} onRetry={retryTransactions} />
      {linkedUploadId && <div role="status" style={{ marginBottom: '12px' }}>
        Showing imported transactions for {accountLabel(effectiveAccountId)}.{' '}
        <button className="btn small" type="button" onClick={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('uploadId'); next.delete('accountId');
          setSearchParams(next, { replace: true });
        }}>Clear import filter</button>
      </div>}
      {loading && hasLoaded && (
        <div className="ui-loading-bar-pill" role="status" aria-live="polite">
          <Spinner size="xs" />
          <span>Refreshing transactions…</span>
        </div>
      )}
      <style>{`
        .tx-page-shell {
          container-type: inline-size;
          container-name: tx-page;
        }
        .tx-row {
          display: grid;
          grid-template-columns: ${canEdit ? '36px ' : ''}72px minmax(0,1fr) 156px 116px;
          align-items: center;
          gap: 14px;
          padding: 13px 18px;
          border-bottom: 1px solid ${T.borderSub};
          border-left: 3px solid transparent;
          cursor: pointer;
          transition: background 0.12s, border-left-color 0.12s;
        }
        .tx-row:hover { background: var(--surface-2); }
        .tx-row.selected { background: ${T.indigoDim}; border-left-color: ${T.indigo}; }
        .tx-row.checked { background: ${T.indigoDim}; border-left-color: ${T.indigo}; }
        .tx-row:last-child { border-bottom: none; }
        .tx-check-cell {
          display: flex; align-items: center; justify-content: center;
          width: 36px; height: 100%; min-height: 40px;
          cursor: pointer;
        }
        .tx-check {
          width: 17px; height: 17px; cursor: pointer; accent-color: ${T.indigo};
          margin: 0; display: block;
        }
        .tx-head {
          display: grid;
          grid-template-columns: ${canEdit ? '36px ' : ''}72px minmax(0,1fr) 156px 116px;
          gap: 14px;
          padding: 12px 18px;
          font-size: 11px; font-weight: 700; letter-spacing: 0.06em;
          text-transform: uppercase; color: ${T.muted};
          border-bottom: 1px solid ${T.border};
          background: var(--surface-2);
        }
        .tx-sort {
          display: inline-flex; align-items: center; gap: 4px;
          cursor: pointer; user-select: none;
          transition: color 0.12s;
        }
        .tx-sort:hover { color: ${T.muted}; }
        .tx-sort.active { color: ${T.indigo}; }
        .tx-sort.filtered { color: ${T.green}; }
        .tx-sort.filtered.active { color: ${T.indigo}; }
        .tx-sort-arrow { font-size: 8px; line-height: 1; }
        .tx-header-menu {
          position: absolute; top: calc(100% + 6px); left: 0;
          min-width: 200px; max-height: 320px; overflow-y: auto;
          background: ${T.surface}; border: 1px solid ${T.border};
          border-radius: 10px; box-shadow: 0 16px 48px rgba(0,0,0,0.14);
          z-index: 100; padding: 5px;
          animation: filter-chip-menu-pop 0.13s ease;
          scrollbar-width: thin; scrollbar-color: var(--gray-300) transparent;
          text-transform: none; letter-spacing: normal;
        }
        .tx-header-menu-right { left: auto; right: 0; }
        .tx-header-group {
          padding: 7px 10px 3px; font-size: 9px; font-weight: 700;
          color: ${T.faint}; letter-spacing: 0.08em; text-transform: uppercase;
        }
        .tx-header-group:not(:first-child) {
          margin-top: 4px; border-top: 1px solid ${T.borderSub}; padding-top: 9px;
        }
        .tx-header-opt {
          display: flex; align-items: center; gap: 10px; width: 100%;
          padding: 7px 10px; border: none; border-radius: 7px;
          background: transparent; color: ${T.text};
          font-family: inherit; font-size: 13px; font-weight: 600;
          text-align: left; cursor: pointer; text-transform: none; letter-spacing: normal;
        }
        .tx-header-opt:hover { background: var(--gray-100); }
        .tx-header-opt.active { background: ${T.indigoDim}; color: ${T.indigo}; }
        .tx-header-input {
          width: 100%; padding: 6px 10px; margin-top: 2px;
          border: 1px solid ${T.border}; border-radius: 7px;
          background: ${T.surface}; color: ${T.text};
          font-family: inherit; font-size: 13px; font-weight: 600;
          outline: none; box-sizing: border-box;
          text-transform: none; letter-spacing: normal;
        }
        .tx-header-input:focus { border-color: ${T.indigo}; }
        .tx-tag {
          display: inline-flex; align-items: center; gap: 4px;
          background: ${T.blueDim}; color: ${T.blue};
          padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600;
        }
        .tx-tag-x { cursor: pointer; opacity: 0.55; font-weight: 700; line-height: 1; }
        .tx-tag-x:hover { opacity: 1; }
        .tx-tag-add {
          display: inline-flex; align-items: center;
          border: 1px dashed ${T.border}; color: ${T.faint};
          padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600;
          cursor: pointer; white-space: nowrap; opacity: 0;
          transition: opacity 0.12s, color 0.12s, border-color 0.12s;
        }
        .tx-row:hover .tx-tag-add, .tx-tag-add.open { opacity: 1; }
        .tx-tag-add:hover { color: ${T.indigo}; border-color: ${T.indigo}; background: ${T.indigoDim}; }
        .tx-tag-input {
          width: 96px; padding: 1px 8px; font-size: 11px; font-weight: 600;
          border: 1px solid ${T.indigo}; border-radius: 999px; outline: none;
          background: ${T.surface}; color: ${T.text}; font-family: inherit;
        }
        .tx-note {
          font-size: 11px; font-style: italic; color: ${T.muted};
          max-width: 200px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          cursor: pointer;
        }
        .tx-note:hover { color: ${T.indigo}; }
        .tx-note-input {
          flex: 1 1 120px; min-width: 100px; max-width: 240px;
          padding: 1px 8px; font-size: 11px;
          border: 1px solid ${T.indigo}; border-radius: 999px; outline: none;
          background: ${T.surface}; color: ${T.text}; font-family: inherit;
        }
        .tx-search {
          width: 100%; padding: 8px 14px 8px 36px;
          border: 1px solid ${T.border}; border-radius: 10px;
          font-size: 13px; font-family: inherit; background: ${T.surface};
          color: ${T.text}; outline: none; transition: border-color 0.15s, box-shadow 0.15s;
        }
        .tx-search:focus { border-color: ${T.indigo}; box-shadow: 0 0 0 3px ${T.indigoDim}; }
        .tx-search::placeholder { color: ${T.faint}; }
        .tx-bulkbar {
          display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
          padding: 10px 14px; margin-bottom: var(--space-3);
          background: ${T.indigoDim}; border: 1px solid ${T.indigo};
          border-radius: 12px;
        }
        .tx-bulk-count { font-size: 13px; font-weight: 700; color: ${T.indigo}; }
        .tx-bulk-tag {
          width: 130px; padding: 5px 10px; font-size: 13px;
          border: 1px solid ${T.border}; border-radius: 8px; outline: none;
          background: ${T.surface}; color: ${T.text}; font-family: inherit;
        }
        .tx-bulk-tag:focus { border-color: ${T.indigo}; }
        .tx-tablet-cat {
          display: none;
          font-size: 10.5px; font-weight: 600; color: ${T.muted};
          background: var(--surface-2); border: 1px solid ${T.borderSub};
          padding: 0 7px; border-radius: 999px; white-space: nowrap; flex-shrink: 0;
        }
        @container tx-page (max-width: 680px) {
          .tx-row, .tx-head { grid-template-columns: ${canEdit ? '36px ' : ''}58px minmax(0,1fr) 104px; gap: 10px; padding: 12px 14px; }
          .tx-col-cat { display: none; }
          .tx-tablet-cat { display: inline-flex; }
        }
        @media (max-width: 800px) {
          .tx-row, .tx-head { grid-template-columns: ${canEdit ? '36px ' : ''}60px minmax(0,1fr) 110px; }
          .tx-col-cat { display: none; }
          .tx-tablet-cat { display: inline-flex; }
        }
        @media (max-width: 640px) {
          .tx-search-container {
            flex: 1 1 100% !important;
            margin-right: 0 !important;
          }
          .tx-action-strip {
            gap: 8px !important;
          }
          .tx-head {
            display: none !important;
          }
          .tx-row {
            display: flex !important;
            flex-wrap: wrap !important;
            align-items: center !important;
            justify-content: space-between !important;
            gap: 8px 10px !important;
            padding: 12px 14px !important;
          }
          .tx-check-cell {
            order: 0;
            width: 24px !important;
            min-height: auto !important;
          }
          .tx-date-desktop {
            display: none !important;
          }
          .tx-mobile-date {
            display: inline-block !important;
          }
          .tx-merchant-col {
            flex: 1 1 50% !important;
            min-width: 0 !important;
            order: 1 !important;
          }
          .tx-amount-col {
            flex: 0 0 auto !important;
            order: 2 !important;
            text-align: right !important;
          }
          .tx-tablet-cat { display: none !important; }
          .tx-col-cat {
            order: 3 !important;
            flex: 1 1 100% !important;
            display: flex !important;
            align-items: center !important;
            gap: 8px !important;
            padding-left: ${canEdit ? '28px' : '0'} !important;
            margin-top: 2px !important;
          }
        }
      `}</style>

      {/* ── Action strip — title/date-filter now live in the shared header ── */}
      <div className="tx-action-strip" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', marginBottom: 'var(--space-5)', flexWrap: 'wrap' }}>
        <div className="tx-search-container" style={{ position: 'relative', flex: '0 1 300px', marginRight: 'auto' }}>
          <FiSearch size={15} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: T.faint, pointerEvents: 'none' }} />
          <input
            type="text"
            placeholder="Search merchant, description, UPI…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="tx-search"
          />
        </div>
        <Button onClick={handleExportCSV} style={{ fontSize: 'var(--text-sm)' }}>
          <FiDownload size={14} /> Export CSV
        </Button>
        {(searchInput || uncategorizedOnly || selectedCategory || minAmount != null || maxAmount != null) && <Button onClick={() => { setSearchInput(''); setSearch(''); setUncategorizedOnly(false); setSelectedCategory(''); setMinAmount(null); setMaxAmount(null); setCurrentPage(1); }}>Clear table filters</Button>}
        <Button
          variant={uncategorizedOnly ? 'primary' : 'secondary'}
          onClick={toggleUncategorized}
          title="Show only transactions without a category"
          style={{ fontSize: 'var(--text-sm)' }}
        >
          <FiFilter size={14} /> Uncategorized
        </Button>

        {activeUploadFilter && (
          <Badge
            variant="green"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', maxWidth: '280px' }}
            title={`Showing transactions added by ${activeUploadFilter.fileName}`}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              New in {activeUploadFilter.fileName}
            </span>
            <span
              onClick={() => { setUploadFilter(null); setCurrentPage(1); }}
              style={{ cursor: 'pointer', fontWeight: 700, flexShrink: 0 }}
              title="Clear upload filter"
            >
              ×
            </span>
          </Badge>
        )}

        <Badge variant="blue">
          {totalTransactions} {uncategorizedOnly ? 'Uncategorized' : 'Total'} Transactions
        </Badge>
      </div>

      {/* ── Bulk action bar — only while something is selected ────────────── */}
      {canEdit && selectedIds.size > 0 && (
        <div className="tx-bulkbar">
          <span className="tx-bulk-count">{selectedIds.size} selected</span>

          <div style={{ width: '190px' }} onClick={(e) => e.stopPropagation()}>
            <CategoryPicker
              value=""
              categories={categories}
              frequentCategories={frequentCategories}
              onChange={handleBulkCategory}
              disabled={bulkBusy}
              size="sm"
              placeholder="Set category…"
            />
          </div>

          <input
            className="tx-bulk-tag"
            list="tx-row-tags-list"
            placeholder="tag…"
            value={bulkTag}
            disabled={bulkBusy}
            onChange={(e) => setBulkTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && bulkTag.trim()) {
                handleBulkTag('addTag', bulkTag);
                setBulkTag('');
              }
            }}
          />
          <Button
            variant="secondary"
            disabled={bulkBusy || !bulkTag.trim()}
            onClick={() => { handleBulkTag('addTag', bulkTag); setBulkTag(''); }}
            style={{ fontSize: 'var(--text-sm)' }}
          >
            Add tag
          </Button>
          <Button
            variant="secondary"
            disabled={bulkBusy || !bulkTag.trim()}
            onClick={() => { handleBulkTag('removeTag', bulkTag); setBulkTag(''); }}
            style={{ fontSize: 'var(--text-sm)' }}
          >
            Remove tag
          </Button>

          <Button
            variant="secondary"
            onClick={clearSelection}
            disabled={bulkBusy}
            style={{ fontSize: 'var(--text-sm)', marginLeft: 'auto' }}
          >
            Clear
          </Button>
          {bulkBusy && <span style={{ fontSize: '12px', color: T.muted }}>Applying…</span>}
        </div>
      )}

      <div style={{
        background: T.surface, border: `1px solid ${T.border}`,
        borderRadius: '16px', boxShadow: 'var(--shadow-sm)', overflowX: 'auto', overflowY: 'hidden',
      }}>
        <div className="tx-head">
          {canEdit && (
            <label
              className="tx-check-cell"
              title={allOnPageSelected ? 'Clear this page' : 'Select every transaction on this page'}
            >
              <input
                type="checkbox"
                className="tx-check"
                checked={allOnPageSelected}
                ref={el => { if (el) el.indeterminate = !allOnPageSelected && someOnPageSelected; }}
                onChange={toggleSelectPage}
                disabled={pageIds.length === 0}
              />
            </label>
          )}
          {[
            { col: 'date', label: 'Date' },
            { col: 'merchant', label: 'Merchant' },
            { col: 'category', label: 'Category', className: 'tx-col-cat', filterable: true },
            { col: 'amount', label: 'Amount', style: { justifyContent: 'flex-end' }, filterable: true },
          ].map(({ col, label, className, style, filterable }) => {
            const isSorted = sortBy === col;
            const isFiltered = col === 'category' ? !!selectedCategory : col === 'amount' ? (minAmount != null || maxAmount != null) : false;
            const isMenuOpen = headerMenu === col;
            const isRight = col === 'amount';
            return (
              <span
                key={col}
                className={`tx-sort${isSorted ? ' active' : ''}${isFiltered ? ' filtered' : ''}${className ? ` ${className}` : ''}`}
                style={{ ...style, position: filterable ? 'relative' : undefined }}
                onClick={() => {
                  if (filterable) {
                    setHeaderMenu(v => v === col ? null : col);
                  } else {
                    toggleSort(col);
                  }
                }}
                title={filterable ? `Sort & filter by ${label.toLowerCase()}` : `Sort by ${label.toLowerCase()}`}
              >
                {label}
                {isSorted && (
                  <span className="tx-sort-arrow">{sortDir === 'asc' ? '▲' : '▼'}</span>
                )}
                {!isSorted && filterable && (
                  <span style={{ fontSize: '10px', opacity: 0.6, marginLeft: '2px' }}>▾</span>
                )}
                {isFiltered && <span style={{ color: T.green, marginLeft: '2px', fontSize: '10px' }}>●</span>}

                {/* ── Column header dropdown (sort + filter) ── */}
                {filterable && isMenuOpen && (
                  <div
                    ref={headerMenuRef}
                    className={`tx-header-menu${isRight ? ' tx-header-menu-right' : ''}`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* Sort section */}
                    <div className="tx-header-group">Sort</div>
                    <button
                      type="button"
                      className={`tx-header-opt${isSorted && sortDir === 'asc' ? ' active' : ''}`}
                      onClick={() => {
                        setSortBy(col);
                        setSortDir('asc');
                        setCurrentPage(1);
                      }}
                    >
                      ▲ Ascending
                    </button>
                    <button
                      type="button"
                      className={`tx-header-opt${isSorted && sortDir === 'desc' ? ' active' : ''}`}
                      onClick={() => {
                        setSortBy(col);
                        setSortDir('desc');
                        setCurrentPage(1);
                      }}
                    >
                      ▼ Descending
                    </button>
                    {isSorted && (col !== 'date' || sortDir !== 'desc') && (
                      <button
                        type="button"
                        className="tx-header-opt"
                        onClick={() => {
                          setSortBy('date');
                          setSortDir('desc');
                          setCurrentPage(1);
                        }}
                      >
                        ✕ Reset sort
                      </button>
                    )}

                    {/* Filter section — Category */}
                    {col === 'category' && (
                      <>
                        <div className="tx-header-group">Filter</div>
                        <button
                          type="button"
                          className={`tx-header-opt${!selectedCategory ? ' active' : ''}`}
                          onClick={() => {
                            setSelectedCategory('');
                            setCurrentPage(1);
                            setHeaderMenu(null);
                          }}
                        >
                          All Categories
                        </button>
                        {categories.map(cat => (
                          <button
                            type="button"
                            key={cat.id || cat.name}
                            className={`tx-header-opt${selectedCategory === cat.name ? ' active' : ''}`}
                            onClick={() => {
                              setSelectedCategory(cat.name);
                              setCurrentPage(1);
                              setHeaderMenu(null);
                            }}
                          >
                            {cat.name}
                          </button>
                        ))}
                      </>
                    )}

                    {/* Filter section — Amount (min/max) */}
                    {col === 'amount' && (
                      <>
                        <div className="tx-header-group">Filter</div>
                        <div style={{ padding: '4px 10px' }}>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: T.faint, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '2px' }}>
                            Min (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="No minimum"
                            className="tx-header-input"
                            value={minAmount ?? ''}
                            onChange={(e) => {
                              setMinAmount(e.target.value !== '' ? Number(e.target.value) : null);
                              setCurrentPage(1);
                            }}
                            onKeyDown={(e) => { if (e.key === 'Enter') setHeaderMenu(null); }}
                          />
                        </div>
                        <div style={{ padding: '4px 10px' }}>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: T.faint, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '2px' }}>
                            Max (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="No maximum"
                            className="tx-header-input"
                            value={maxAmount ?? ''}
                            onChange={(e) => {
                              setMaxAmount(e.target.value !== '' ? Number(e.target.value) : null);
                              setCurrentPage(1);
                            }}
                            onKeyDown={(e) => { if (e.key === 'Enter') setHeaderMenu(null); }}
                          />
                        </div>
                        {(minAmount != null || maxAmount != null) && (
                          <button
                            type="button"
                            className="tx-header-opt"
                            onClick={() => {
                              setMinAmount(null);
                              setMaxAmount(null);
                              setCurrentPage(1);
                              setHeaderMenu(null);
                            }}
                          >
                            ✕ Clear filter
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </span>
            );
          })}
        </div>

        <datalist id="tx-row-tags-list">
          {tags.map(tag => (
            <option key={tag.id} value={tag.name} />
          ))}
        </datalist>

        <TablePageTransition loading={loading} pageKey={loadedPageKey}>
        <div style={{ maxHeight: 'calc(100vh - 320px)', overflowY: 'auto' }}>
          {tx.length === 0 ? (
            <EmptyState icon="🧾" title="No transactions" message="No transactions found for the selected filters." />
          ) : (
            tx.map((t, index) => {
              const isCredit = t.credit > 0;
              const d = new Date(t.transactionDate);
              const catValue = t.subCategory || t.category || '';
              const rowTags = t.tags || [];
              const personalNote = getPersonalTransactionNote(t.note);
              const rowKey = txKey(t);
              const isChecked = selectedIds.has(rowKey);
              return (
                <div
                  key={t.id ? rowKey : index}
                  className={`tx-row${selectedTx && txKey(selectedTx) === rowKey ? ' selected' : ''}${isChecked ? ' checked' : ''}`}
                  onClick={() => { closeUploadHistory(); setSelectedTx(t); }}
                >
                  {canEdit && (
                    <label
                      className="tx-check-cell"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        className="tx-check"
                        checked={isChecked}
                        onChange={() => toggleSelected(rowKey)}
                      />
                    </label>
                  )}
                  <div className="tx-date-desktop" style={{ textAlign: 'center' }}>
                    <div className="tnum" style={{ fontSize: '17px', fontWeight: 800, color: T.text, lineHeight: 1.1 }}>
                      {d.toLocaleDateString('en-IN', { day: '2-digit' })}
                    </div>
                    <div style={{ fontSize: '11px', fontWeight: 600, color: T.faint, textTransform: 'uppercase' }}>
                      {d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })}
                    </div>
                  </div>

                  <div className="tx-merchant-col" style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <Avatar name={maskName(t.merchant) || '?'} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                        <span style={{
                          fontSize: '14px', fontWeight: 700, color: T.text,
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        }}>
                          {maskName(t.merchant) || '—'}
                        </span>
                        <TransactionGPayContext note={t.note} />
                        {t.isTransfer && (
                          <span
                            title="Money moved between your own accounts — excluded from income/spend analytics"
                            style={{
                              fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em',
                              color: 'var(--text-muted)', background: 'var(--surface-2)',
                              border: '1px solid var(--border-color)', padding: '1px 7px',
                              borderRadius: '999px', whiteSpace: 'nowrap', flexShrink: 0,
                            }}
                          >
                            ⇄ Transfer
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px', minWidth: 0, flexWrap: 'wrap' }}>
                        <span className="tx-mobile-date" style={{ display: 'none', fontSize: '11px', fontWeight: 600, color: T.faint }}>
                          {d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ·
                        </span>
                        {t.category && (
                          <span className="tx-tablet-cat">{t.category}</span>
                        )}
                        {isAllAccounts && (
                          <span
                            title="Account"
                            style={{
                              fontSize: '10px', fontWeight: 700, color: T.muted,
                              background: T.bg, border: `1px solid ${T.borderSub}`,
                              padding: '0 6px', borderRadius: '999px',
                              whiteSpace: 'nowrap', flexShrink: 0,
                            }}
                          >
                            {accountLabel(t.accountId, t.bankType)}
                          </span>
                        )}
                        <span style={{ fontSize: '12px', color: T.faint, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {t.mode || 'Transfer'}
                        </span>
                        {rowTags.slice(0, 2).map(tag => (
                          <span key={tag} className="tx-tag">
                            #{tag}
                            <span
                              className="tx-tag-x"
                              title="Remove tag"
                              onClick={(e) => { e.stopPropagation(); updateTags(t, rowTags.filter(x => x !== tag)); }}
                            >×</span>
                          </span>
                        ))}
                        {rowTags.length > 2 && <span style={{ fontSize: '11px', color: T.faint }}>+{rowTags.length - 2}</span>}
                        {canEdit && (
                          <TagPicker
                            variant="chip"
                            tags={tags}
                            recentTags={recentTags}
                            selectedTags={rowTags}
                            onSelect={(tag) => {
                              if (!rowTags.includes(tag)) {
                                updateTags(t, [...rowTags, tag]);
                                setRecentTags(prev => [tag, ...prev.filter(x => x.toLowerCase() !== tag.toLowerCase())]);
                              }
                            }}
                            onCreate={(newTag) => {
                              handleCreateTag(newTag, t);
                            }}
                            onManage={() => setManageTagsModalOpen(true)}
                            size="sm"
                          />
                        )}
                        {noteEditRowId === rowKey ? (
                          <input
                            className="tx-note-input"
                            autoFocus
                            defaultValue={personalNote}
                            placeholder="note…"
                            aria-label="Personal transaction note"
                            onClick={(e) => e.stopPropagation()}
                            onBlur={(e) => { updateNote(t, e.target.value); setNoteEditRowId(null); }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') { updateNote(t, e.target.value); setNoteEditRowId(null); }
                              else if (e.key === 'Escape') setNoteEditRowId(null);
                            }}
                          />
                        ) : personalNote ? (
                          <span
                            className="tx-note"
                            title={personalNote}
                            onClick={(e) => { e.stopPropagation(); setTagEditRowId(null); setNoteEditRowId(rowKey); }}
                          >✎ {personalNote}</span>
                        ) : (
                          <span
                            className="tx-tag-add"
                            onClick={(e) => { e.stopPropagation(); setTagEditRowId(null); setNoteEditRowId(rowKey); }}
                          >+ note</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="tx-col-cat" onClick={(e) => e.stopPropagation()}>
                    {(t.hasSplits || t.HasSplits) ? (
                      <button
                        type="button"
                        onClick={() => setSplitModalTx(t)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          fontSize: '12px',
                          padding: '4px 8px',
                          background: 'var(--primary-light)',
                          color: 'var(--primary)',
                          border: '1px solid var(--primary)',
                          borderRadius: '6px',
                          cursor: 'pointer',
                          fontWeight: 600,
                          maxWidth: '100%',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                        title={`Split into ${t.splitsCount || t.SplitsCount} categories: ${(t.splitCategories || t.SplitCategories || []).join(', ')}. Click to edit.`}
                      >
                        <FiScissors size={12} /> Split ({t.splitsCount || t.SplitsCount})
                      </button>
                    ) : (
                      <CategoryPicker
                        value={catValue}
                        categories={categories}
                        frequentCategories={frequentCategories}
                        onChange={(val) => handleCategoryChange(t, val)}
                        onCreate={canEdit ? (name) => handleCreateCategory(t, name) : undefined}
                        size="sm"
                      />
                    )}
                  </div>

                  <div className="tx-amount-col tnum" style={{ textAlign: 'right', fontSize: '15px', fontWeight: 800, color: isCredit ? T.green : T.red, letterSpacing: '-0.3px' }}>
                    {isCredit ? '+' : '−'}{currencyFormatter.format(Math.max(t.credit, t.debit))}
                    {t.originalCurrency && t.originalAmount && (
                      <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', marginTop: '2px' }}>
                        <span style={{ background: 'var(--surface-2)', padding: '1px 5px', borderRadius: '4px', border: '1px solid var(--border-subtle)', marginRight: '4px', fontSize: '10px' }}>
                          🌐 {t.originalCurrency}
                        </span>
                        {t.originalCurrency} {Number(t.originalAmount).toFixed(2)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
        </TablePageTransition>
      </div>

      {/* Pagination Controls */}
      <Pagination
        loading={loading}
        currentPage={currentPage}
        totalPages={totalPages}
        itemsPerPage={itemsPerPage}
        currentCount={tx.length}
        totalCount={totalTransactions}
        startIndex={startIndex}
        itemLabel="transactions"
        onPageChange={setCurrentPage}
        onItemsPerPageChange={(size) => { setItemsPerPage(size); setCurrentPage(1); }}
      />

      {/* RHS detail drawer — non-modal so the list & sidebar stay interactive */}
      <Drawer
        open={!!selectedTx}
        onClose={() => setSelectedTx(null)}
        title="Transaction Details"
        width={typeof window !== 'undefined' && window.innerWidth <= 640 ? '100vw' : sidebarWidth}
        onWidthChange={setSidebarWidth}
        modal={typeof window !== 'undefined' && window.innerWidth <= 1024}
      >
        {selectedTx && (
          <>
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px',
              padding: '8px 0 22px', borderBottom: `1px solid ${T.border}`, marginBottom: '24px',
            }}>
              <Avatar name={maskName(selectedTx.merchant) || '?'} size={52} />
              <div className="tnum" style={{ fontSize: '34px', fontWeight: 800, letterSpacing: '-0.5px', color: selectedTx.credit ? T.green : T.red }}>
                {selectedTx.credit ? '+' : '−'}{currencyFormatter.format(Math.max(selectedTx.credit, selectedTx.debit))}
              </div>
              <div style={{ color: T.muted, fontSize: '15px', fontWeight: 600, textAlign: 'center' }}>
                {maskName(selectedTx.merchant)}
              </div>
            </div>

            <TransactionGPayContext note={selectedTx.note} detail />
            <TransactionBillSplits transaction={selectedTx} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', marginBottom: '24px' }}>
              {isAllAccounts && (
                <div style={{ gridColumn: 'span 2' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Account</div>
                  <div style={{ marginTop: '4px', color: 'var(--text-main)', fontWeight: 500 }}>{accountLabel(selectedTx.accountId, selectedTx.bankType)}</div>
                </div>
              )}
              <div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Date</div>
                <div style={{ marginTop: '4px', color: 'var(--text-main)', fontWeight: 500 }}>{new Date(selectedTx.transactionDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
              </div>
              <div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Mode</div>
                <div style={{ marginTop: '4px', color: 'var(--text-main)', fontWeight: 500 }}>{selectedTx.mode || '-'}</div>
              </div>
              <div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Reference / UPI ID</div>
                <div style={{ marginTop: '4px', color: 'var(--text-main)', fontWeight: 500, wordBreak: 'break-all' }}>{selectedTx.transferReference || selectedTx.upiReference || '-'}</div>
              </div>
              <div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Balance</div>
                <div style={{ marginTop: '4px', color: 'var(--text-main)', fontWeight: 500 }}>{selectedTx.balance ? currencyFormatter.format(selectedTx.balance) : '-'}</div>
              </div>
              <div style={{ gridColumn: 'span 2' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Description</div>
                <div style={{ marginTop: '4px', color: 'var(--text-main)', fontWeight: 500 }}>{maskName(selectedTx.description) || '-'}</div>
              </div>
              {selectedTx.originalCurrency && selectedTx.originalAmount && (
                <div style={{ gridColumn: 'span 2', background: 'var(--surface-2)', padding: '12px 14px', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '11px', color: 'var(--primary)', fontWeight: 700, textTransform: 'uppercase' }}>
                    🌐 Foreign Currency Transaction
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
                    <span style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-main)' }}>
                      {selectedTx.originalCurrency} {Number(selectedTx.originalAmount).toFixed(2)}
                    </span>
                    {selectedTx.forexMarkupPercent && (
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        Markup fee: ~{selectedTx.forexMarkupPercent}%
                      </span>
                    )}
                  </div>
                </div>
              )}
              <div style={{ gridColumn: 'span 2' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
                    {(selectedTx.hasSplits || selectedTx.HasSplits) ? 'Category (Split)' : 'Category'}
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setSplitModalTx(selectedTx)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        fontSize: '12px',
                        padding: '3px 8px',
                        color: (selectedTx.hasSplits || selectedTx.HasSplits) ? 'var(--primary)' : undefined,
                        borderColor: (selectedTx.hasSplits || selectedTx.HasSplits) ? 'var(--primary)' : undefined,
                      }}
                      title="Split into multiple categories"
                    >
                      <FiScissors size={13} /> {(selectedTx.hasSplits || selectedTx.HasSplits) ? `Edit Splits (${selectedTx.splitsCount || selectedTx.SplitsCount})` : 'Split Categories'}
                    </button>
                    {(selectedTx.debit > 0 || (selectedTx.amount > 0 && !selectedTx.credit)) && (
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => navigate('/splits', { state: { createForTx: selectedTx } })}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          fontSize: '12px',
                          padding: '3px 8px',
                          color: 'var(--primary)',
                          borderColor: 'var(--primary)',
                        }}
                        title="Split this bill with friends"
                      >
                        <FiUsers size={13} /> Split with Friends
                      </button>
                    )}
                  </div>
                </div>
                {(selectedTx.hasSplits || selectedTx.HasSplits) && (selectedTx.splits || selectedTx.Splits)?.length > 0 ? (
                  <div style={{
                    marginTop: '8px',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px'
                  }}>
                    {((selectedTx.splits || selectedTx.Splits)).map((sp, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px' }}>
                        <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                          {sp.category || sp.Category || 'Uncategorized'}
                          {(sp.note || sp.Note) && <span style={{ color: 'var(--text-muted)', fontWeight: 400, fontSize: '11px', marginLeft: '6px' }}>({sp.note || sp.Note})</span>}
                        </span>
                        <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                          {currencyFormatter.format(sp.amount || sp.Amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ marginTop: '8px' }}>
                    <CategoryPicker
                      value={selectedTx.subCategory || selectedTx.category || ''}
                      categories={categories}
                      frequentCategories={frequentCategories}
                      onChange={(val) => handleCategoryChange(selectedTx, val)}
                      onCreate={canEdit ? (name) => handleCreateCategory(selectedTx, name) : undefined}
                      disabled={!canEdit}
                      size="md"
                    />
                  </div>
                )}
              </div>

              <div style={{ gridColumn: 'span 2' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Tags</div>
                  {canEdit && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setManageTagsModalOpen(true)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', padding: '3px 8px' }}
                      title="Manage all tags"
                    >
                      <FiTag size={13} /> Manage
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                  {(selectedTx.tags || []).map(tag => (
                    <span key={tag} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--primary-light)', color: 'var(--primary)', padding: '3px 8px', borderRadius: 'var(--radius-full)', fontSize: '12px', fontWeight: 600 }}>
                      #{tag}
                      {canEdit && (
                        <span onClick={() => handleRemoveTag(tag)} style={{ cursor: 'pointer', color: 'var(--primary)', opacity: 0.6, fontWeight: 700, fontSize: '14px', lineHeight: 1 }}>×</span>
                      )}
                    </span>
                  ))}
                </div>
                {canEdit && (
                  <div style={{ marginTop: '8px' }}>
                    <TagPicker
                      tags={tags}
                      recentTags={recentTags}
                      selectedTags={selectedTx.tags || []}
                      onSelect={handleSelectTag}
                      onCreate={(name) => handleCreateTag(name, selectedTx)}
                      onManage={() => setManageTagsModalOpen(true)}
                      disabled={!canEdit}
                      size="md"
                    />
                  </div>
                )}
              </div>

              <div style={{ gridColumn: 'span 2' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Note</div>
                {canEdit ? (
                  <textarea
                    key={selectedTx.id}
                    defaultValue={getPersonalTransactionNote(selectedTx.note)}
                    aria-label="Personal transaction note"
                    placeholder="Add a note for this transaction…"
                    className="field-input"
                    rows={3}
                    onBlur={(e) => handleNoteChange(e.target.value)}
                    style={{ marginTop: '8px', width: '100%', resize: 'vertical' }}
                  />
                ) : (
                  <div style={{ marginTop: '4px', color: 'var(--text-main)', fontWeight: 500, whiteSpace: 'pre-wrap' }}>
                    {getPersonalTransactionNote(selectedTx.note) || '-'}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </Drawer>

      {/* Upload history — RHS drawer */}
      <Drawer
        open={uploadHistoryOpen}
        onClose={closeUploadHistory}
        title="Upload History"
        width={typeof window !== 'undefined' && window.innerWidth <= 640 ? '100vw' : sidebarWidth}
        onWidthChange={setSidebarWidth}
        modal={typeof window !== 'undefined' && window.innerWidth <= 1024}
      >
        {loadingUploads ? (
          <SkeletonRows count={5} columns={2} label="Loading upload history…" />
        ) : (
          <>
            <div style={{ marginBottom: '14px' }}>
              <Tabs
                variant="underline"
                active={importHistoryEnabled ? uploadTab : 'success'}
                onChange={setUploadTab}
                tabs={[
                  { key: 'success', label: 'Imported', count: uploads.length },
                  ...(importHistoryEnabled ? [{ key: 'failed', label: 'Failed', count: importFails.length }] : []),
                ]}
              />
            </div>

            {(!importHistoryEnabled || uploadTab === 'success') ? (
              uploads.length === 0 ? (
                <EmptyState message={isAllAccounts
                  ? "No statements have been imported yet."
                  : "No statements have been imported for this account yet."} />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {uploads.map(upload => (
                    <div key={`u-${upload.id}`} className="card" style={{ padding: '14px' }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                        <FiFileText size={22} color="var(--primary)" style={{ flexShrink: 0, marginTop: '2px' }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '14px', wordBreak: 'break-all' }}>{upload.fileName}</div>
                          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                            {new Date(upload.uploadedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            {isAllAccounts && accountById.has(upload.accountId) && ` · ${accountLabel(upload.accountId)}`}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
                            <Badge variant="blue">{upload.totalCount ?? upload.transactionCount ?? 0} total</Badge>
                            {(upload.newCount ?? 0) > 0 ? (
                              <Badge
                                variant="green"
                                onClick={() => showNewTransactions(upload)}
                                style={{ cursor: 'pointer', textDecoration: 'underline' }}
                                title="Show the transactions this upload added"
                              >
                                {upload.newCount} new
                              </Badge>
                            ) : (
                              <Badge variant="green">0 new</Badge>
                            )}
                            {upload.autoImported && <Badge variant="purple">Auto</Badge>}
                            {canEdit && (
                              <button className="btn danger small" onClick={() => handleRevert(upload)}>
                                <FiRotateCcw size={12} /> Revert
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              importFails.length === 0 ? (
                <EmptyState message={isAllAccounts
                  ? "No failed imports."
                  : "No failed imports for this account."} />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {importFails.map(fail => (
                    <div key={`f-${fail.id}`} className="card" style={{ padding: '14px' }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                        <FiAlertCircle size={22} color="var(--danger, #dc2626)" style={{ flexShrink: 0, marginTop: '2px' }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '14px', wordBreak: 'break-all' }}>{fail.fileName}</div>
                          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                            {new Date(fail.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            {isAllAccounts && accountById.has(fail.accountId) && ` · ${accountLabel(fail.accountId)}`}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
                            <Badge variant="red">Auto-import failed</Badge>
                            {fail.attempts > 1 && (
                              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{fail.attempts} attempts</span>
                            )}
                          </div>
                          {fail.error && (
                            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px' }}>{fail.error}</div>
                          )}
                          {canEdit && canRetryImport && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
                              <input
                                type="password"
                                placeholder="PDF password"
                                value={retryPw[fail.id] || ''}
                                onChange={(e) => setRetryPw(prev => ({ ...prev, [fail.id]: e.target.value }))}
                                onKeyDown={(e) => { if (e.key === 'Enter') handleRetryImport(fail); }}
                                className="field-input"
                                style={{ width: '150px' }}
                              />
                              <button
                                className="btn primary small"
                                disabled={!!retrying[fail.id]}
                                onClick={() => handleRetryImport(fail)}
                              >
                                <FiRotateCcw size={12} /> {retrying[fail.id] ? 'Retrying…' : 'Try again'}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </>
        )}
      </Drawer>

      <SplitTransactionModal
        open={!!splitModalTx}
        onClose={() => setSplitModalTx(null)}
        transaction={splitModalTx}
        categories={categories}
        onSaved={() => {
          setSelectedTx(null);
          setRefreshKey(k => k + 1);
        }}
      />

      <ManageTagsModal
        open={manageTagsModalOpen}
        onClose={() => setManageTagsModalOpen(false)}
        tags={tags}
        onTagsUpdated={setTags}
        onTagRenamed={(oldName, newName) => {
          setRecentTags(prev => prev.map(t => t.toLowerCase() === oldName.toLowerCase() ? newName : t));
          setSelectedTx(prev => {
            if (!prev || !prev.tags) return prev;
            return { ...prev, tags: prev.tags.map(t => t.toLowerCase() === oldName.toLowerCase() ? newName : t) };
          });
          setTx(prev => prev.map(item => {
            if (!item.tags) return item;
            return { ...item, tags: item.tags.map(t => t.toLowerCase() === oldName.toLowerCase() ? newName : t) };
          }));
        }}
        onTagDeleted={(deletedName) => {
          setRecentTags(prev => prev.filter(t => t.toLowerCase() !== deletedName.toLowerCase()));
          setSelectedTx(prev => {
            if (!prev || !prev.tags) return prev;
            return { ...prev, tags: prev.tags.filter(t => t.toLowerCase() !== deletedName.toLowerCase()) };
          });
          setTx(prev => prev.map(item => {
            if (!item.tags) return item;
            return { ...item, tags: item.tags.filter(t => t.toLowerCase() !== deletedName.toLowerCase()) };
          }));
        }}
      />
      <ConfirmDialog
        open={!!confirmTxAction}
        title={confirmTxAction?.title}
        message={confirmTxAction?.message}
        confirmLabel={confirmTxAction?.confirmLabel}
        danger={confirmTxAction?.danger}
        onConfirm={() => confirmTxAction?.onConfirm?.()}
        onCancel={() => setConfirmTxAction(null)}
      />
    </div>
  );
}
