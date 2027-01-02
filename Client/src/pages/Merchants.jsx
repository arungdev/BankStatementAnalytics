import usePagePreference from '../hooks/usePagePreference';
import { preferenceValidators, oneOf } from '../utils/viewPreferences';
import { canEditWorkspace } from '../utils/workspacePermissions';
import useAsyncResource from '../hooks/useAsyncResource';
import { useOutletContext } from 'react-router-dom';
import RequestError from '../components/RequestError';
import { PageSkeleton, SkeletonRows } from '../components/LoadingState';
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import { FiFilter } from "react-icons/fi";
import api from "../api/client";
import ConfirmDialog from "../components/ConfirmDialog";
import { notify } from "../utils/notify";
import { Avatar, avatarColors, Button, Drawer, EmptyState, Modal, Tabs, useAuth, usePersistedState, useTheme } from "@common/client";
import { getToken } from "../theme/chartTheme";
import { currencyFormatter, isAmountMasked, MASKED_AMOUNT, maskName } from "../utils/format";
import { validateCategoryName, findExistingName } from "../utils/categoryName";
import CategoryPicker from "../components/CategoryPicker";
import Pagination from '../components/Pagination';
import { useAccount } from "../context/useAccount";
import { ALL_ACCOUNTS } from "../components/AccountFilter";
import { usePrivacy } from "../context/usePrivacy";

import StatCard from "../components/StatCard";
import "../components/filter-chip.css";

/* ─── Design tokens — mapped to the global CSS variable system so DOM inline
 * styles pick up light/dark automatically. (SVG chart colors can't use var()
 * and are resolved separately via getToken() — see `chartC` below.) */
const T = {
  indigo:     'var(--primary)',
  indigoDim:  'var(--primary-light)',
  indigoSoft: 'var(--stat-tile-label)',
  surface:    'var(--surface)',
  bg:         'var(--surface-2)',
  border:     'var(--border-color)',
  borderSub:  'var(--border-subtle)',
  text:       'var(--text-main)',
  muted:      'var(--text-muted)',
  faint:      'var(--text-faint)',
  red:        'var(--danger)',
  green:      'var(--success)',
};

/* Identity of a suggested-merge group, stable across reloads and independent of
 * which merchant union-find happened to pick as the root. Used to remember the
 * groups the user marked instead of merging. */
const groupSignature = (members) =>
  members.map(m => m.id).sort((a, b) => a - b).join('-');

/* Small label/value block reused across the detail drawer. */
function Field({ label, children }) {
  return (
    <div>
      <div style={{ fontSize: '11px', color: T.faint, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        {label}
      </div>
      <div style={{ marginTop: '5px', color: T.text, fontSize: '14px', fontWeight: 500 }}>{children}</div>
    </div>
  );
}

export default function Merchants() {
  const { registerAssistantSelection } = useOutletContext() ?? {};
  const { role } = useAuth();
  const canEdit = canEditWorkspace(role);
  const { theme } = useTheme();
  // Subscribe to the mask flag so toggling "hide amounts" re-renders this page;
  // its other contexts (auth/theme) don't change on toggle, so without this the
  // currencyFormatter amounts would stay stale until the next unrelated render.
  usePrivacy();
  // Resolved colors for the recharts sparkline (SVG can't consume var()).
  const chartC = useMemo(() => ({
    bar: getToken('primary'),
    grid: getToken('chart-grid'),
    tick: getToken('chart-tick'),
    tooltipBg: getToken('surface'),
    tooltipText: getToken('text-main'),
    tooltipBorder: getToken('border-color'),
    // `theme` is the trigger: getToken() reads resolved CSS vars off the DOM,
    // so we must recompute when the theme flips.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [theme]);


  const [searchQuery, setSearchQuery] = usePagePreference('merchants', 'search', '');
  // Quick filter, driven by both the "Uncategorized" button and the summary
  // tiles: 'all' | 'uncategorized' | 'categorized'.
  const [categoryFilter, setCategoryFilter] = usePagePreference('merchants', 'categoryFilter', 'all', { validate: oneOf('all', 'uncategorized', 'categorized') });
  // Quick filter: show only merchants that have merged aliases (from the "Merged groups" tile).
  const [mergedOnly, setMergedOnly] = usePagePreference('merchants', 'mergedOnly', false);
  // Quick filter: min/max spent amount range.
  const [minSpent, setMinSpent] = usePagePreference('merchants', 'minSpent', null, { validate: preferenceValidators.amount });
  const [maxSpent, setMaxSpent] = usePagePreference('merchants', 'maxSpent', null, { validate: preferenceValidators.amount });
  // Quick filter: specific category name ('' = all).
  const [selectedCategory, setSelectedCategory] = usePagePreference('merchants', 'category', '');
  // Column header dropdown: which header menu is open ('category' | 'spent' | null).
  const [headerMenu, setHeaderMenu] = useState(null);
  const [confirmMrcAction, setConfirmMrcAction] = useState(null);
  const headerMenuRef = useRef(null);

  // Sidebar state
  const [selectedMerchantId, setSelectedMerchantId] = useState(null);
  const [merchantDetails, setMerchantDetails] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({ friendlyName: '', notes: '', category: '', subCategory: '', shiftToNextMonth: false });
  // Column sort: null keeps the API's own order (transaction count desc).
  // Clicking a header cycles default direction → reversed → back to API order.
  const [listSort, setListSort] = usePagePreference('merchants', 'sort', null, { validate: value => value === null || value && ['merchant', 'category', 'identifiers', 'transactions', 'spent'].includes(value.col) && ['asc', 'desc'].includes(value.dir) }); // { col, dir } | null
  const [merchantPage, setMerchantPage] = useState(1);
  const [merchantPageSize, setMerchantPageSize] = usePagePreference('merchants', 'pageSize', 20, { validate: preferenceValidators.pageSize });
  const toggleListSort = (col) => {
    setListSort(prev => {
      const defaultDir = (col === 'merchant' || col === 'category') ? 'asc' : 'desc';
      if (!prev || prev.col !== col) return { col, dir: defaultDir };
      const next = prev.dir === 'asc' ? 'desc' : 'asc';
      return next === defaultDir ? null : { col, dir: next };
    });
  };
  // Row whose inline note input is open (same inline-edit UX as the Transactions page).
  const [noteEditRowId, setNoteEditRowId] = useState(null);
  const [sidebarWidth, setSidebarWidth] = usePagePreference('merchants', 'drawerWidth', 460, { validate: preferenceValidators.width });
  const [categoriesList, setCategoriesList] = useState([]);
  // Most-used category values (names), ranked by usage — drives the CategoryPicker
  // "Frequently used" group, same as the Transactions page.
  const [frequentCategories, setFrequentCategories] = useState([]);
  const [txFilterName, setTxFilterName] = useState('ALL');

  // Merge state
  const [selectedIds, setSelectedIds] = useState([]);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [primaryMergeId, setPrimaryMergeId] = useState("");
  // In-flight guard for the bulk "set category on all selected" action
  const [bulkSaving, setBulkSaving] = useState(false);

  // Auto-suggested merges (duplicate detection). A group the user isn't ready to
  // merge can be marked instead — it moves to the second tab and stops counting
  // towards the badge, but stays mergeable from there. Marks are keyed by the
  // group's member ids (see groupSignature) and persist locally, so a group that
  // gains a new duplicate resurfaces as a fresh suggestion.
  const [showSuggestModal, setShowSuggestModal] = useState(false);
  const [suggestPrimary, setSuggestPrimary] = useState({});
  const [mergingKey, setMergingKey] = useState(null);
  const [suggestTab, setSuggestTab] = useState('pending');
  const [markedGroups, setMarkedGroups] = usePersistedState('merchantMergeMarked', []);

  // Auto-categorization suggestions (keyword rules + similarity to already-
  // categorized merchants, computed server-side). catExcluded holds unticked
  // rows so the modal defaults to everything selected.

  const [showCatModal, setShowCatModal] = useState(false);
  const [catExcluded, setCatExcluded] = useState(() => new Set());
  const [applyingCats, setApplyingCats] = useState(false);
  const [promptModal, setPromptModal] = useState(null);
  const [promptValue, setPromptValue] = useState('');
  const [promptError, setPromptError] = useState('');

  // Account scoping: "All accounts" (or no selection yet) sends no params, which the
  // API treats as unfiltered — identical to the pre-filter behavior.
  const { selectedAccountId } = useAccount();
  const isAllAccounts = !selectedAccountId || selectedAccountId === ALL_ACCOUNTS;
  const accountQuery = isAllAccounts ? '' : `?accountId=${selectedAccountId}`;
  const listViewKey = JSON.stringify([accountQuery, searchQuery, categoryFilter, mergedOnly, minSpent, maxSpent, selectedCategory, listSort, merchantPageSize]);
  const [previousListViewKey, setPreviousListViewKey] = useState(listViewKey);
  if (previousListViewKey !== listViewKey) { setPreviousListViewKey(listViewKey); setMerchantPage(1); setSelectedIds([]); }

  // Suggestions refresh together with the list: merging or categorizing changes
  // what's left to suggest. The endpoint isn't account-scoped (categorization is
  // global); scoping happens at render via visibleCatSuggestions.
  const loadMerchants = useCallback(async signal => {
    const [list, suggestions] = await Promise.all([
      api.get(`/merchants${accountQuery}`, { signal }),
      canEdit ? api.get('/merchants/category-suggestions', { signal }) : Promise.resolve({ data: [] }),
    ]);
    return { data: list.data || [], catSuggestions: suggestions.data || [] };
  }, [accountQuery, canEdit]);
  const { data: resource, loading, error: loadError, retry, updateData } = useAsyncResource(loadMerchants, { data: [], catSuggestions: [] });
  useEffect(() => {
    if (!canEdit || !registerAssistantSelection || selectedIds.length === 0) return;
    return registerAssistantSelection({ selection: selectedIds, kind: 'merchant', onApplied: retry });
  }, [canEdit, registerAssistantSelection, retry, selectedIds]);
  const { data, catSuggestions } = resource;
  const setData = update => updateData(previous => ({ ...previous, data: typeof update === 'function' ? update(previous.data) : update }));
  const fetchMerchants = async () => { const next = await loadMerchants(); updateData(next); };

  useEffect(() => {
    api.get("/categories")
      .then(res => setCategoriesList(res.data || []))
      .catch(err => console.error("Failed to load categories", err));
    api.get("/categories/usage")
      .then(res => setFrequentCategories((res.data || []).map(x => x.name)))
      .catch(() => setFrequentCategories([]));
  }, []);

  const handleRowClick = (id) => {
    setSelectedMerchantId(id);
    setLoadingDetails(true);
    setTxFilterName('ALL');

    api.get(`/merchants/${id}${accountQuery}`)
      .then(res => {
        setMerchantDetails(res.data);
        setLoadingDetails(false);
      })
      .catch(err => {
        console.error(err);
        setLoadingDetails(false);
      });
  };

  // Declared above the account-change effect below, which calls it: as a const arrow
  // function it is in the temporal dead zone until this line runs.
  const closeSidebar = () => {
    setSelectedMerchantId(null);
    setMerchantDetails(null);
    setIsEditing(false);
    setTxFilterName('ALL');
  };

  const [previousAccountQuery, setPreviousAccountQuery] = useState(accountQuery);
  if (previousAccountQuery !== accountQuery) {
    setPreviousAccountQuery(accountQuery); setSelectedIds([]); setNoteEditRowId(null); closeSidebar();
  }

  // Close column header dropdown on outside click.
  useEffect(() => {
    if (!headerMenu) return;
    const handler = (e) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target)) setHeaderMenu(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [headerMenu]);

  const toggleSelection = (id, e) => {
    e.stopPropagation();
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleMergeSubmit = () => {
    if (!primaryMergeId) { notify("Select a primary merchant", "info"); return; }
    const secondaryIds = selectedIds.filter(id => id !== parseInt(primaryMergeId));

    api.post('/merchants/merge', {
      primaryId: parseInt(primaryMergeId),
      secondaryIds
    }).then(() => {
      fetchMerchants().then(() => {
        setSelectedIds([]);
        setShowMergeModal(false);
      });
    }).catch(err => {
      console.error(err);
      notify("Failed to merge merchants.");
    });
  };

  const executeUnmerge = (alias) => {
    setConfirmMrcAction(null);
    api.post('/merchants/unmerge', {
      primaryId: merchantDetails.id,
      aliasName: alias
    }).then(() => {
      // Refresh main table
      fetchMerchants();
      // Refresh sidebar details
      handleRowClick(merchantDetails.id);
      setTxFilterName('ALL');
    }).catch(err => {
      console.error(err);
      notify("Failed to unmerge merchant.");
    });
  };

  const handleUnmerge = (alias) => {
    setConfirmMrcAction({
      title: "Unmerge merchant",
      message: `Are you sure you want to unmerge "${alias}"? This will create a new merchant and attempt to restore its transactions.`,
      confirmLabel: "Unmerge",
      danger: true,
      onConfirm: () => executeUnmerge(alias),
    });
  };

  const handleEditClick = () => {
    setEditForm({
      friendlyName: merchantDetails.friendlyName || '',
      notes: merchantDetails.notes || '',
      category: merchantDetails.category || '',
      subCategory: merchantDetails.subCategory || '',
      shiftToNextMonth: merchantDetails.shiftToNextMonth || false
    });
    setIsEditing(true);
  };

  // Sentinel option values for the "+ Add new…" entries in the edit dropdowns.
  const NEW_CATEGORY = '__new_category__';
  const NEW_SUBCATEGORY = '__new_subcategory__';

  const handleAddCategory = () => {
    setPromptValue('');
    setPromptError('');
    setPromptModal({ kind: 'category', title: 'New category', label: 'Category name', placeholder: 'e.g. Healthcare' });
  };

  const handleAddSubCategory = () => {
    const category = categoriesList.find(c => c.name === editForm.category);
    if (!category) return;
    setPromptValue('');
    setPromptError('');
    setPromptModal({ kind: 'subcategory', category, title: `New sub-category under "${category.name}"`, label: 'Sub-category name', placeholder: 'e.g. Pharmacy' });
  };

  const handlePromptSubmit = (e) => {
    e?.preventDefault();
    if (!promptModal) return;
    if (promptModal.kind === 'category') {
      const { name, error } = validateCategoryName(promptValue);
      if (error) { setPromptError(error); return; }
      const existing = findExistingName(categoriesList.map(c => c.name), name);
      if (existing) {
        setEditForm(prev => ({ ...prev, category: existing, subCategory: '' }));
        setPromptModal(null);
        return;
      }
      api.post('/categories', { name })
        .then(res => {
          setCategoriesList(prev => [...prev, { id: res.data.id, name: res.data.name, subCategories: [] }]);
          setEditForm(prev => ({ ...prev, category: res.data.name, subCategory: '' }));
          setPromptModal(null);
        })
        .catch(err => {
          console.error('Failed to create category', err);
          setPromptError(typeof err.response?.data === 'string' ? err.response.data : 'Failed to create category.');
        });
    } else if (promptModal.kind === 'subcategory') {
      const category = promptModal.category;
      const { name, error } = validateCategoryName(promptValue, 'Sub-category');
      if (error) { setPromptError(error); return; }
      const existing = findExistingName(category.subCategories, name);
      if (existing) {
        setEditForm(prev => ({ ...prev, subCategory: existing }));
        setPromptModal(null);
        return;
      }
      api.post(`/categories/${category.id}/subcategories`, { name })
        .then(() => {
          setCategoriesList(prev => prev.map(c =>
            c.id === category.id ? { ...c, subCategories: [...(c.subCategories || []), name] } : c
          ));
          setEditForm(prev => ({ ...prev, subCategory: name }));
          setPromptModal(null);
        })
        .catch(err => {
          console.error('Failed to create sub-category', err);
          setPromptError(typeof err.response?.data === 'string' ? err.response.data : 'Failed to create sub-category.');
        });
    }
  };

  // The picker's value is a subCategory when set, else a category — split it back
  // into the {category, subCategory} pair the API stores.
  const resolveCategory = (selectedValue) => {
    if (!selectedValue) return { category: '', subCategory: '' };
    for (const cat of categoriesList) {
      if (cat.subCategories?.includes(selectedValue))
        return { category: cat.name, subCategory: selectedValue };
    }
    return { category: selectedValue, subCategory: '' };
  };

  // Inline categorization from the list rows (same UX as the Transactions page).
  const applyMerchantCategory = (merchant, selectedValue) => {
    const { category, subCategory } = resolveCategory(selectedValue);
    const previous = { category: merchant.category, subCategory: merchant.subCategory };
    const patch = (m) => ({ ...m, category, subCategory });
    setData(prev => prev.map(m => m.id === merchant.id ? patch(m) : m));
    if (merchantDetails?.id === merchant.id) setMerchantDetails(patch);

    api.put(`/merchants/${merchant.id}`, {
      category,
      subCategory,
      shiftToNextMonth: merchant.shiftToNextMonth || false,
    }).catch(err => {
      console.error("Failed to update category", err);
      notify("Failed to update category. Please try again.");
      const revert = (m) => ({ ...m, ...previous });
      setData(prev => prev.map(m => m.id === merchant.id ? revert(m) : m));
      if (merchantDetails?.id === merchant.id) setMerchantDetails(revert);
    });
  };

  // Inline note editing from the list rows (same UX as the Transactions page).
  // The PUT overwrites category/shift unconditionally, so resend the merchant's
  // current values alongside the note rather than sending the note alone.
  const updateMerchantNote = (merchant, newNote) => {
    const trimmed = (newNote ?? '').trim();
    const previousNotes = merchant.notes;
    if (trimmed === (previousNotes || '')) return; // nothing changed
    const notes = trimmed || null;

    const patch = (m) => ({ ...m, notes });
    setData(prev => prev.map(m => m.id === merchant.id ? patch(m) : m));
    if (merchantDetails?.id === merchant.id) setMerchantDetails(patch);

    api.put(`/merchants/${merchant.id}`, {
      category: merchant.category || null,
      subCategory: merchant.subCategory || null,
      shiftToNextMonth: merchant.shiftToNextMonth || false,
      notes,
    }).catch(err => {
      console.error("Failed to update note", err);
      notify("Failed to update note. Please try again.");
      const revert = (m) => ({ ...m, notes: previousNotes });
      setData(prev => prev.map(m => m.id === merchant.id ? revert(m) : m));
      if (merchantDetails?.id === merchant.id) setMerchantDetails(revert);
    });
  };

  // Inline "Create category" from the row picker: reuse an existing match if
  // one exists, otherwise persist the new top-level category, then assign it.
  const handleCreateRowCategory = (merchant, raw) => {
    const { name, error } = validateCategoryName(raw);
    if (error) { notify(error); return; }
    const existing = findExistingName(categoriesList.map(c => c.name), name);
    if (existing) {
      applyMerchantCategory(merchant, existing);
      return;
    }
    api.post('/categories', { name })
      .then(res => {
        setCategoriesList(prev => [...prev, { id: res.data.id, name: res.data.name, subCategories: [] }]);
        applyMerchantCategory(merchant, res.data.name);
      })
      .catch(err => {
        console.error('Failed to create category', err);
        notify(err.response?.data || 'Failed to create category.');
      });
  };

  // Bulk categorization: apply one category to every checked merchant in a single
  // request. Optimistic like the row picker, but the rollback has to restore each
  // merchant's own previous value rather than a single pair.
  const applyBulkCategory = (selectedValue) => {
    const ids = selectedIds;
    if (ids.length === 0 || bulkSaving) return;
    const { category, subCategory } = resolveCategory(selectedValue);
    const idSet = new Set(ids);
    const previous = new Map(
      data.filter(m => idSet.has(m.id)).map(m => [m.id, { category: m.category, subCategory: m.subCategory }])
    );

    const patch = (m) => ({ ...m, category, subCategory });
    setData(prev => prev.map(m => idSet.has(m.id) ? patch(m) : m));
    if (merchantDetails && idSet.has(merchantDetails.id)) setMerchantDetails(patch);

    setBulkSaving(true);
    api.post('/merchants/bulk-category', { ids, category, subCategory })
      .then(() => setSelectedIds([]))
      .catch(err => {
        console.error('Failed to update categories', err);
        notify('Failed to update categories. Please try again.');
        const revert = (m) => previous.has(m.id) ? { ...m, ...previous.get(m.id) } : m;
        setData(prev => prev.map(revert));
        if (merchantDetails && previous.has(merchantDetails.id)) setMerchantDetails(revert);
      })
      .finally(() => setBulkSaving(false));
  };

  // Inline "Create category" from the bulk picker — mirrors handleCreateRowCategory.
  const handleCreateBulkCategory = (raw) => {
    const { name, error } = validateCategoryName(raw);
    if (error) { notify(error); return; }
    const existing = findExistingName(categoriesList.map(c => c.name), name);
    if (existing) {
      applyBulkCategory(existing);
      return;
    }
    api.post('/categories', { name })
      .then(res => {
        setCategoriesList(prev => [...prev, { id: res.data.id, name: res.data.name, subCategories: [] }]);
        applyBulkCategory(res.data.name);
      })
      .catch(err => {
        console.error('Failed to create category', err);
        notify(err.response?.data || 'Failed to create category.');
      });
  };

  const handleSaveClick = () => {
    // Blank boxes mean "no value" — mirror the server's own normalization locally so the
    // list and drawer don't briefly show '' where the DB now holds null.
    const payload = {
      ...editForm,
      friendlyName: editForm.friendlyName.trim() || null,
      notes: editForm.notes.trim() || null,
    };
    api.put(`/merchants/${merchantDetails.id}`, payload)
      .then(() => {
        setMerchantDetails({ ...merchantDetails, ...payload });
        setIsEditing(false);
        // Update the main list so changes reflect immediately in the table
        setData(prevData => prevData.map(merchant =>
          merchant.id === merchantDetails.id ? { ...merchant, ...payload } : merchant
        ));
      })
      .catch(err => {
        console.error("Failed to update merchant", err);
        notify("Failed to save changes. Please try again.");
      });
  };

  // ── Merchant deep-dive: spend-over-time + headline stats, from loaded txns ──
  // Declared before the early return so hook order stays stable across renders.
  const spendStats = useMemo(() => {
    const txs = merchantDetails?.transactions || [];
    const debits = txs.filter((t) => (t.debit ?? 0) > 0);
    const totalSpent = debits.reduce((sum, t) => sum + (t.debit || 0), 0);
    const count = debits.length;
    const avg = count ? totalSpent / count : 0;

    const times = txs.map((t) => new Date(t.transactionDate).getTime()).filter((n) => !isNaN(n));
    const first = times.length ? new Date(Math.min(...times)) : null;
    const last = times.length ? new Date(Math.max(...times)) : null;

    const byMonth = {};
    debits.forEach((t) => {
      const d = new Date(t.transactionDate);
      if (isNaN(d)) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      byMonth[key] = (byMonth[key] || 0) + (t.debit || 0);
    });
    const monthly = Object.entries(byMonth)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([k, v]) => {
        const [y, m] = k.split("-");
        return {
          month: new Date(Number(y), Number(m) - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" }),
          total: v,
        };
      });
    return { totalSpent, count, avg, first, last, monthly };
  }, [merchantDetails]);

  // ── Auto-suggested merges: union-find over several conservative signals, so a
  // merchant linked to a group by any one of them joins that group:
  //  • identical normalized name / friendly name (case/space/punctuation-insensitive)
  //  • its name matching a name previously merged into another merchant (alias)
  //  • the same name apart from a month/year stamp ("RD JUL 2026" vs "RD JUN 2026")
  //  • the same name apart from a trailing number ("…TILL 30" vs "…TILL 31")
  //  • one name being a long (≥10 chars normalized) prefix of another — statement
  //    columns truncate payee names at different widths per format
  //  • the same UPI id recorded on two different merchants
  // Each group carries the reasons that formed it, shown in the review modal.
  const allMergeSuggestions = useMemo(() => {
    const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    // Month is only stripped when a year follows it, so real words like "May"
    // in an ordinary merchant name don't trigger false groupings.
    const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
    const dateStampRe = new RegExp(String.raw`\b(?:${MONTHS})[\s\-/.,']*\d{2,4}\b|\b\d{1,2}[-/]\d{4}\b|\b\d{4}[-/]\d{1,2}\b|\b(?:19|20)\d{2}\b`, 'gi');
    const dateless = (s) => norm((s || '').replace(dateStampRe, ' '));

    const parent = new Map(data.map(m => [m.id, m.id]));
    const find = (id) => {
      let root = id;
      while (parent.get(root) !== root) root = parent.get(root);
      while (parent.get(id) !== root) { const next = parent.get(id); parent.set(id, root); id = next; }
      return root;
    };
    const reasons = new Map(); // root id -> Set of reason labels
    const addReason = (root, reason) => {
      if (!reasons.has(root)) reasons.set(root, new Set());
      reasons.get(root).add(reason);
    };
    const union = (a, b, reason) => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) {
        parent.set(ra, rb);
        (reasons.get(ra) || []).forEach(r => addReason(rb, r));
        reasons.delete(ra);
      }
      addReason(find(b), reason);
    };

    // 1. Shared normalized identity. One map for all key kinds so a date-stripped
    // key can also meet a plain name ("RD JUL 2026" ↔ "RD"). Plain-name kinds are
    // listed first so a merchant whose dateless key equals its own name key
    // registers under the 'name' kind.
    const byKey = new Map(); // key -> { id, kind } of the first merchant seen with it
    data.forEach(m => {
      const seen = new Set();
      const entries = [
        [norm(m.name), 'name'],
        [norm(m.friendlyName), 'name'],
        ...(m.aliases || []).map(a => [norm(a), 'alias']),
        [dateless(m.name), 'date'],
        [dateless(m.friendlyName), 'date'],
      ];
      entries.forEach(([key, kind]) => {
        if (!key || key.length < 3 || seen.has(key)) return;
        seen.add(key);
        const first = byKey.get(key);
        if (!first) { byKey.set(key, { id: m.id, kind }); return; }
        if (first.id === m.id) return;
        const reason =
          first.kind === 'date' || kind === 'date' ? 'same name apart from a date'
          : first.kind === 'alias' || kind === 'alias' ? 'matches a merged alias'
          : 'same name';
        union(first.id, m.id, reason);
      });
    });

    // 2. Same name apart from a trailing number (only when digits were stripped).
    const byStem = new Map();
    data.forEach(m => {
      const key = norm(m.name);
      const stem = key.replace(/\d+$/, '');
      if (stem === key || stem.length < 6) return;
      const prev = byStem.get(stem);
      if (prev && prev !== m.id) union(prev, m.id, 'same name apart from a number');
      else byStem.set(stem, m.id);
    });

    // 3. Same UPI id on two merchants — strongest signal of the lot.
    const byUpi = new Map();
    data.forEach(m => (m.upiIds || []).forEach(u => {
      const key = (u || '').toLowerCase();
      if (!key) return;
      const prev = byUpi.get(key);
      if (prev && prev !== m.id) union(prev, m.id, 'shared UPI ID');
      else byUpi.set(key, m.id);
    }));

    // 4. Long-prefix containment (truncated names). Sorted order puts every
    // extension somewhere after its prefix; the stack links non-adjacent ones too.
    const prefixKeys = data
      .map(m => ({ key: norm(m.name), id: m.id }))
      .filter(x => x.key.length >= 10)
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const stack = [];
    for (const item of prefixKeys) {
      while (stack.length && !item.key.startsWith(stack[stack.length - 1].key)) stack.pop();
      if (stack.length && stack[stack.length - 1].key !== item.key)
        union(stack[stack.length - 1].id, item.id, 'one name truncates the other');
      stack.push(item);
    }

    const groupsByRoot = new Map();
    data.forEach(m => {
      const root = find(m.id);
      if (!groupsByRoot.has(root)) groupsByRoot.set(root, []);
      groupsByRoot.get(root).push(m);
    });
    return [...groupsByRoot.entries()]
      .filter(([, members]) => members.length > 1)
      .map(([root, members]) => {
        // Default primary: prefer a categorized merchant, then most transactions.
        members.sort((a, b) =>
          (b.category ? 1 : 0) - (a.category ? 1 : 0) ||
          (b.transactionCount ?? 0) - (a.transactionCount ?? 0) ||
          a.id - b.id);
        return {
          key: `g${root}`,
          sig: groupSignature(members),
          members,
          defaultPrimaryId: members[0].id,
          reasons: [...(reasons.get(root) || [])],
        };
      })
      .sort((a, b) => b.members.length - a.members.length);
  }, [data]);

  // Marked groups are held back from the badge count, the "merge all" sweep and
  // the first tab, but keep every per-group action available on the second tab.
  const markedSet = useMemo(() => new Set(markedGroups), [markedGroups]);
  const mergeSuggestions = useMemo(
    () => allMergeSuggestions.filter(g => !markedSet.has(g.sig)),
    [allMergeSuggestions, markedSet]);
  const markedSuggestions = useMemo(
    () => allMergeSuggestions.filter(g => markedSet.has(g.sig)),
    [allMergeSuggestions, markedSet]);

  const markSuggestion = (group) =>
    setMarkedGroups(prev => (prev.includes(group.sig) ? prev : [...prev, group.sig]));
  const unmarkSuggestion = (group) =>
    setMarkedGroups(prev => prev.filter(sig => sig !== group.sig));

  const mergeSuggestionGroup = (group) => {
    const primaryId = suggestPrimary[group.key] ?? group.defaultPrimaryId;
    const secondaryIds = group.members.map(m => m.id).filter(id => id !== primaryId);
    setMergingKey(group.key);
    return api.post('/merchants/merge', { primaryId, secondaryIds })
      // The group is gone once merged, so its mark (if any) is dead weight.
      .then(() => { unmarkSuggestion(group); return fetchMerchants(); })
      .catch(err => {
        console.error(err);
        notify('Failed to merge merchants.');
      })
      .finally(() => setMergingKey(null));
  };

  const mergeAllSuggestions = async () => {
    setMergingKey('__all__');
    try {
      // A merchant can sit in two groups (matched by name in one, friendly name
      // in another); once merged away it must not anchor or join a later group.
      const consumed = new Set();
      for (const group of mergeSuggestions) {
        const remaining = group.members.filter(m => !consumed.has(m.id));
        if (remaining.length < 2) continue;
        const chosen = suggestPrimary[group.key] ?? group.defaultPrimaryId;
        const primaryId = consumed.has(chosen) ? remaining[0].id : chosen;
        const secondaryIds = remaining.map(m => m.id).filter(id => id !== primaryId);
        await api.post('/merchants/merge', { primaryId, secondaryIds });
        secondaryIds.forEach(id => consumed.add(id));
      }
      await fetchMerchants();
      setShowSuggestModal(false);
    } catch (err) {
      console.error(err);
      notify('Failed to merge some groups.');
      await fetchMerchants();
    } finally {
      setMergingKey(null);
    }
  };

  // Only offer suggestions for merchants that are still uncategorized *and* in the
  // current account scope — an inline categorization drops its row immediately
  // without waiting for a refetch.
  const visibleCatSuggestions = useMemo(() => {
    const uncategorized = new Set(data.filter(m => !m.category).map(m => m.id));
    return catSuggestions.filter(s => uncategorized.has(s.merchantId));
  }, [data, catSuggestions]);

  const toggleCatSuggestion = (id) => {
    setCatExcluded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const applyCatSuggestions = () => {
    const items = visibleCatSuggestions
      .filter(s => !catExcluded.has(s.merchantId))
      .map(s => ({ id: s.merchantId, category: s.category, subCategory: s.subCategory }));
    if (items.length === 0 || applyingCats) return;
    setApplyingCats(true);
    api.post('/merchants/category-suggestions/apply', { items })
      .then(() => fetchMerchants())
      .then(() => setShowCatModal(false))
      .catch(err => {
        console.error(err);
        notify('Failed to apply category suggestions.');
      })
      .finally(() => setApplyingCats(false));
  };

  if (loading) {
    return <PageSkeleton variant="table" label="Loading merchants…" />;
  }

  const term = searchQuery.toLowerCase();
  const filteredData = data.filter(merchant => {
    if (categoryFilter === 'uncategorized' && merchant.category) return false;
    if (categoryFilter === 'categorized' && !merchant.category) return false;
    if (mergedOnly && !(merchant.aliases?.length > 0)) return false;
    if (minSpent != null && (merchant.totalSpent ?? 0) < minSpent) return false;
    if (maxSpent != null && (merchant.totalSpent ?? 0) > maxSpent) return false;
    if (selectedCategory && merchant.category !== selectedCategory) return false;
    return merchant.friendlyName?.toLowerCase().includes(term) ||
           merchant.name?.toLowerCase().includes(term) ||
           merchant.category?.toLowerCase().includes(term) ||
           merchant.upiIds?.some(upi => upi?.toLowerCase().includes(term)) ||
           merchant.aliases?.some(alias => alias?.toLowerCase().includes(term));
  });

  if (listSort) {
    const dir = listSort.dir === 'asc' ? 1 : -1;
    const displayName = (m) => (m.friendlyName || m.name || '').toLowerCase();
    const idCount = (m) => (m.upiIds?.length || 0) + (m.aliases?.length || 0);
    filteredData.sort((a, b) => {
      let cmp;
      switch (listSort.col) {
        case 'merchant': cmp = displayName(a).localeCompare(displayName(b)); break;
        case 'category': {
          // Uncategorized rows stay at the bottom in either direction.
          const ca = a.category || '', cb = b.category || '';
          if (!ca || !cb) return ca === cb ? 0 : (ca ? -1 : 1);
          cmp = ca.localeCompare(cb);
          break;
        }
        case 'identifiers': cmp = idCount(a) - idCount(b); break;
        case 'transactions': cmp = (a.transactionCount ?? 0) - (b.transactionCount ?? 0); break;
        default: cmp = (a.totalSpent ?? 0) - (b.totalSpent ?? 0);
      }
      return cmp * dir;
    });
  }

  const merchantTotalPages = Math.max(1, Math.ceil(filteredData.length / merchantPageSize));
  const currentMerchantPage = Math.min(merchantPage, merchantTotalPages);
  const merchantStart = (currentMerchantPage - 1) * merchantPageSize;
  const visibleMerchants = filteredData.slice(merchantStart, merchantStart + merchantPageSize);
  const categorizedCount = data.filter(m => m.category).length;
  const linkedCount = data.filter(m => (m.aliases?.length || 0) > 0).length;

  const displayedTxs = merchantDetails?.transactions?.filter(tx => {
    if (txFilterName === 'ALL') return true;

    // Assign the transaction to the longest name appearing in its text, so an alias
    // that is a substring of the primary name (or of another alias) can't claim
    // every transaction. Text matching no name defaults to the primary.
    const hay = `${tx.description || ''} ${tx.upiReference || ''}`.toLowerCase();
    let owner = null;
    for (const name of [merchantDetails.name, ...(merchantDetails.aliases || [])]) {
      const term = (name || '').trim().toLowerCase();
      if (term && hay.includes(term) && (!owner || term.length > owner.length)) owner = term;
    }

    const selected = txFilterName.trim().toLowerCase();
    if (selected === (merchantDetails.name || '').trim().toLowerCase()) {
      return owner === null || owner === selected;
    }
    return owner === selected;
  }) || [];

  const allSelected = visibleMerchants.length > 0 && visibleMerchants.every(merchant => selectedIds.includes(merchant.id));

  const fmtShort = (v) =>
    isAmountMasked() ? MASKED_AMOUNT :
    v >= 100000 ? `₹${(v / 100000).toFixed(1)}L` : v >= 1000 ? `₹${(v / 1000).toFixed(0)}k` : `₹${Math.round(v)}`;
  const fmtMY = (d) => (d ? d.toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : "—");

  return (
    <div className="mrc-page-shell" style={{ marginRight: selectedMerchantId && (typeof window !== 'undefined' && window.innerWidth > 1024) ? sidebarWidth : 0, transition: 'margin-right 0.2s ease' }}>
      <RequestError error={loadError} onRetry={retry} />
      <style>{`
        .mrc-page-shell {
          container-type: inline-size;
          container-name: mrc-page;
        }
        .mrc-row {
          display: grid;
          grid-template-columns: ${canEdit ? '32px ' : ''}minmax(170px, 2fr) minmax(140px, 1.15fr) minmax(72px, 0.65fr) 68px 88px 18px;
          align-items: center;
          gap: 12px;
          padding: 13px 16px;
          border-bottom: 1px solid ${T.borderSub};
          border-left: 3px solid transparent;
          cursor: pointer;
          transition: background 0.12s, border-left-color 0.12s;
        }
        .mrc-row:hover { background: var(--surface-2); }
        .mrc-row.selected {
          background: ${T.indigoDim};
          border-left-color: ${T.indigo};
        }
        .mrc-row:last-child { border-bottom: none; }
        .mrc-chevron { color: ${T.faint}; opacity: 0; transition: opacity 0.12s, transform 0.12s; }
        .mrc-row:hover .mrc-chevron { opacity: 1; transform: translateX(2px); }
        .mrc-check-cell {
          display: flex; align-items: center; justify-content: center;
          width: 36px; height: 100%; min-height: 40px;
          cursor: pointer;
        }
        .mrc-check {
          width: 17px; height: 17px;
          cursor: pointer; accent-color: ${T.indigo};
          margin: 0; display: block;
        }
        .mrc-head {
          display: grid;
          grid-template-columns: ${canEdit ? '32px ' : ''}minmax(170px, 2fr) minmax(140px, 1.15fr) minmax(72px, 0.65fr) 68px 88px 18px;
          gap: 12px;
          padding: 12px 16px;
          font-size: 11px; font-weight: 700; letter-spacing: 0.06em;
          text-transform: uppercase; color: ${T.muted};
          border-bottom: 1px solid ${T.border};
          background: var(--surface-2);
        }
        .mrc-sort {
          display: inline-flex; align-items: center; gap: 4px;
          background: none; border: none; padding: 0; cursor: pointer;
          font: inherit; color: inherit; letter-spacing: inherit;
          text-transform: inherit; white-space: nowrap;
        }
        .mrc-sort:hover { color: ${T.text}; }
        .mrc-sort.active { color: ${T.indigo}; }
        .mrc-sort.filtered { color: ${T.green}; }
        .mrc-sort.filtered.active { color: ${T.indigo}; }
        .mrc-header-menu {
          position: absolute; top: calc(100% + 6px); left: 0;
          min-width: 200px; max-height: 320px; overflow-y: auto;
          background: ${T.surface}; border: 1px solid ${T.border};
          border-radius: 10px; box-shadow: 0 16px 48px rgba(0,0,0,0.14);
          z-index: 100; padding: 5px;
          animation: filter-chip-menu-pop 0.13s ease;
          scrollbar-width: thin; scrollbar-color: var(--gray-300) transparent;
        }
        .mrc-header-menu-right { left: auto; right: 0; }
        .mrc-header-group {
          padding: 7px 10px 3px; font-size: 9px; font-weight: 700;
          color: ${T.faint}; letter-spacing: 0.08em; text-transform: uppercase;
        }
        .mrc-header-group:not(:first-child) {
          margin-top: 4px; border-top: 1px solid ${T.borderSub}; padding-top: 9px;
        }
        .mrc-header-opt {
          display: flex; align-items: center; gap: 10px; width: 100%;
          padding: 7px 10px; border: none; border-radius: 7px;
          background: transparent; color: ${T.text};
          font-family: inherit; font-size: 13px; font-weight: 600;
          text-align: left; cursor: pointer; text-transform: none; letter-spacing: normal;
        }
        .mrc-header-opt:hover { background: var(--gray-100); }
        .mrc-header-opt.active { background: ${T.indigoDim}; color: ${T.indigo}; }
        .mrc-header-input {
          width: 100%; padding: 6px 10px; margin-top: 2px;
          border: 1px solid ${T.border}; border-radius: 7px;
          background: ${T.surface}; color: ${T.text};
          font-family: inherit; font-size: 13px; font-weight: 600;
          outline: none; box-sizing: border-box;
          text-transform: none; letter-spacing: normal;
        }
        .mrc-header-input:focus { border-color: ${T.indigo}; }
        .mrc-chip {
          display: inline-flex; align-items: center; gap: 4px;
          font-size: 11px; font-weight: 600; color: ${T.muted};
          background: ${T.bg}; border: 1px solid ${T.border};
          padding: 2px 8px; border-radius: 999px;
        }
        /* Inline note line under the merchant name — mirrors .tx-note on Transactions.
           Keeps a fixed height so the hover-revealed "+ note" doesn't jog the row. */
        .mrc-note-line { display: flex; align-items: center; margin-top: 3px; min-height: 18px; }
        .mrc-note {
          font-size: 11px; font-style: italic; color: ${T.muted};
          max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          cursor: pointer;
        }
        .mrc-note:hover { color: ${T.indigo}; }
        .mrc-note-add {
          display: inline-flex; align-items: center;
          border: 1px dashed ${T.border}; color: ${T.faint};
          padding: 0 7px; border-radius: 999px; font-size: 11px; font-weight: 600;
          cursor: pointer; white-space: nowrap; opacity: 0;
          transition: opacity 0.12s, color 0.12s, border-color 0.12s;
        }
        .mrc-row:hover .mrc-note-add { opacity: 1; }
        .mrc-note-add:hover { color: ${T.indigo}; border-color: ${T.indigo}; background: ${T.indigoDim}; }
        .mrc-note-input {
          flex: 1 1 auto; min-width: 100px; max-width: 260px;
          padding: 1px 8px; font-size: 11px;
          border: 1px solid ${T.indigo}; border-radius: 999px; outline: none;
          background: ${T.surface}; color: ${T.text}; font-family: inherit;
        }
        .mrc-search {
          width: 100%; padding: 10px 14px 10px 38px;
          border: 1px solid ${T.border}; border-radius: 10px;
          font-size: 14px; font-family: inherit; background: ${T.surface};
          color: ${T.text}; outline: none; transition: border-color 0.15s, box-shadow 0.15s;
        }
        .mrc-search:focus { border-color: ${T.indigo}; box-shadow: 0 0 0 3px ${T.indigoDim}; }
        .mrc-cat-select {
          width: 100%; max-width: 100%;
          padding: 5px 8px; font-size: 12px; font-weight: 600;
          border: 1px solid ${T.border}; border-radius: 8px;
          background: ${T.surface}; font-family: inherit;
          outline: none; cursor: pointer; transition: border-color 0.15s, box-shadow 0.15s;
        }
        .mrc-cat-select:focus { border-color: ${T.indigo}; box-shadow: 0 0 0 3px ${T.indigoDim}; }
        .mrc-stat { cursor: pointer; transition: border-color 0.15s, box-shadow 0.15s, transform 0.1s; }
        .mrc-stat:hover { border-color: ${T.indigo}; }
        .mrc-stat:active { transform: scale(0.98); }
        .mrc-stat:focus-visible { outline: 2px solid ${T.indigo}; outline-offset: 2px; }
        .mrc-stat-row {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 12px;
          margin-bottom: 20px;
        }
        @container mrc-page (max-width: 780px) {
          .mrc-stat-row {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
          .mrc-row, .mrc-head {
            grid-template-columns: ${canEdit ? '32px ' : ''}minmax(140px, 1.8fr) minmax(120px, 1.1fr) 60px 80px 18px;
          }
          .mrc-col-meta { display: none; }
        }
        @container mrc-page (max-width: 560px) {
          .mrc-row, .mrc-head {
            grid-template-columns: ${canEdit ? '32px ' : ''}minmax(0, 1fr) 84px 18px;
          }
          .mrc-col-cat, .mrc-col-meta, .mrc-col-count { display: none; }
        }
        @media (max-width: 1024px) {
          .mrc-stat-row {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }
        @media (max-width: 440px) {
          .mrc-stat-row {
            grid-template-columns: repeat(2, 1fr);
            gap: 8px;
          }
        }
        @media (max-width: 720px) {
          .mrc-search-container {
            flex: 1 1 100% !important;
            margin-right: 0 !important;
          }
          .mrc-row, .mrc-head {
            grid-template-columns: ${canEdit ? '32px ' : ''}minmax(0,1fr) 90px 18px !important;
            gap: 10px !important;
            padding: 12px 14px !important;
          }
          /* Spend survives the squeeze — it's the column worth scanning on a phone. */
          .mrc-col-cat, .mrc-col-meta, .mrc-col-count { display: none; }
        }
      `}</style>

      {/* ── Selection actions: bulk categorize + merge (title/subtitle come from
           the shared PageHeader). Categorizing works on one row too; merging
           needs at least two. ── */}
      {canEdit && selectedIds.length > 0 && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
          marginBottom: '16px', padding: '10px 14px',
          background: T.indigoDim, border: `1px solid ${T.border}`, borderRadius: '12px',
        }}>
          <span style={{ fontSize: '13px', fontWeight: 700, color: T.text }}>
            {selectedIds.length} selected
          </span>
          <div style={{ flex: 1 }} />
          <span style={{ fontSize: '12px', fontWeight: 600, color: T.muted }}>Set category</span>
          <div style={{ width: '210px' }}>
            <CategoryPicker
              value=""
              placeholder={bulkSaving ? 'Applying…' : 'Choose category…'}
              categories={categoriesList}
              frequentCategories={frequentCategories}
              onChange={applyBulkCategory}
              onCreate={handleCreateBulkCategory}
              disabled={bulkSaving}
              size="sm"
            />
          </div>
          {selectedIds.length > 1 && (
            <button
              className="btn primary"
              onClick={() => { setShowMergeModal(true); setPrimaryMergeId(String(selectedIds[0])); }}
            >
              Merge selected ({selectedIds.length})
            </button>
          )}
          <button className="btn" onClick={() => setSelectedIds([])}>Clear</button>
        </div>
      )}

      {/* ── Summary strip — tiles double as quick filters for the list below ── */}
      <div className="mrc-stat-row">
        <StatCard
          label="Total merchants"
          value={data.length}
          accent={T.indigo}
          active={categoryFilter === 'all' && !mergedOnly}
          title="Show all merchants"
          onClick={() => { setCategoryFilter('all'); setMergedOnly(false); }}
        />
        <StatCard
          label="Categorized"
          value={`${categorizedCount} / ${data.length}`}
          valueColor="#34d399"
          sub={`${data.length > 0 ? Math.round((categorizedCount / data.length) * 100) : 0}% categorized`}
          accent="#34d399"
          active={categoryFilter === 'categorized'}
          title="Show only categorized merchants"
          onClick={() => setCategoryFilter(v => v === 'categorized' ? 'all' : 'categorized')}
        />
        <StatCard
          label="Uncategorized"
          value={`${data.length - categorizedCount}`}
          valueColor="#f87171"
          sub={`${data.length > 0 ? Math.round(((data.length - categorizedCount) / data.length) * 100) : 0}% unassigned`}
          accent="#f87171"
          active={categoryFilter === 'uncategorized'}
          title="Show only uncategorized merchants"
          onClick={() => setCategoryFilter(v => v === 'uncategorized' ? 'all' : 'uncategorized')}
        />
        <StatCard
          label="Merged groups"
          value={linkedCount}
          accent={T.indigoSoft}
          sub={`${linkedCount} linked aliases`}
          active={mergedOnly}
          title="Show only merchants with merged aliases"
          onClick={() => setMergedOnly(v => !v)}
        />
      </div>

      {/* ── Search + quick filters ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <div className="mrc-search-container" style={{ position: 'relative', flex: '0 1 340px' }}>
          <span style={{ position: 'absolute', left: '13px', top: '50%', transform: 'translateY(-50%)', color: T.faint, fontSize: '15px', pointerEvents: 'none' }}>
            🔍
          </span>
          <input
            type="text"
            placeholder="Search name, category, UPI…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="mrc-search"
          />
        </div>
        <Button
          variant={categoryFilter === 'uncategorized' ? 'primary' : 'secondary'}
          onClick={() => setCategoryFilter(v => v === 'uncategorized' ? 'all' : 'uncategorized')}
          title="Show only merchants without a category"
          style={{ fontSize: 'var(--text-sm)' }}
        >
          <FiFilter size={14} /> Uncategorized
        </Button>
        {/* Still offered when everything is marked, so the marked tab stays reachable. */}
        {canEdit && allMergeSuggestions.length > 0 && (
          <Button
            variant="secondary"
            onClick={() => {
              setSuggestPrimary({});
              setSuggestTab(mergeSuggestions.length > 0 ? 'pending' : 'marked');
              setShowSuggestModal(true);
            }}
            title="Merchants that look like duplicates of each other"
            style={{ fontSize: 'var(--text-sm)' }}
          >
            {mergeSuggestions.length > 0
              ? `✨ ${mergeSuggestions.length} suggested merge${mergeSuggestions.length > 1 ? 's' : ''}`
              : `✨ ${markedSuggestions.length} marked merge${markedSuggestions.length > 1 ? 's' : ''}`}
          </Button>
        )}
        {canEdit && visibleCatSuggestions.length > 0 && (
          <Button
            variant="secondary"
            onClick={() => { setCatExcluded(new Set()); setShowCatModal(true); }}
            title="Auto-detected categories for uncategorized merchants"
            style={{ fontSize: 'var(--text-sm)' }}
          >
            🏷️ {visibleCatSuggestions.length} category suggestion{visibleCatSuggestions.length > 1 ? 's' : ''}
          </Button>
        )}
      </div>

      {/* ── List ── */}
      <div style={{
        background: T.surface, border: `1px solid ${T.border}`,
        borderRadius: '14px', boxShadow: 'var(--shadow-sm)', overflow: 'hidden',
      }}>
        <div className="mrc-head">
          {canEdit && (
            <label className="mrc-check-cell">
              <input
                type="checkbox"
                className="mrc-check"
                checked={allSelected}
                aria-label="Select merchants on this page"
                onChange={(e) => setSelectedIds(previous => e.target.checked ? [...new Set([...previous, ...visibleMerchants.map(merchant => merchant.id)])] : previous.filter(id => !visibleMerchants.some(merchant => merchant.id === id)))}
              />
            </label>
          )}
          {[
            { col: 'merchant', label: 'Merchant' },
            { col: 'category', label: 'Category', className: 'mrc-col-cat', filterable: true },
            { col: 'identifiers', label: 'Identifiers', className: 'mrc-col-meta' },
            { col: 'transactions', label: 'Transactions', className: 'mrc-col-count', right: true },
            { col: 'spent', label: 'Spent', right: true, filterable: true },
          ].map(({ col, label, className, right, filterable }) => {
            const isSorted = listSort?.col === col;
            const isFiltered = col === 'category' ? !!selectedCategory : col === 'spent' ? (minSpent != null || maxSpent != null) : false;
            const isMenuOpen = headerMenu === col;
            return (
              <span key={col} className={className} style={{ ...(right ? { textAlign: 'right' } : {}), position: filterable ? 'relative' : undefined }}>
                <button
                  type="button"
                  className={`mrc-sort${isSorted ? ' active' : ''}${isFiltered ? ' filtered' : ''}`}
                  onClick={() => filterable ? setHeaderMenu(v => v === col ? null : col) : toggleListSort(col)}
                  title={filterable ? `Sort & filter by ${label.toLowerCase()}` : `Sort by ${label.toLowerCase()}`}
                >
                  {label} {isSorted ? (listSort.dir === 'desc' ? '▾' : '▴') : '⇅'}
                  {isFiltered && <span style={{ color: T.green, marginLeft: '2px', fontSize: '10px' }}>●</span>}
                </button>

                {/* ── Column header dropdown (sort + filter) ── */}
                {filterable && isMenuOpen && (
                  <div ref={headerMenuRef} className={`mrc-header-menu${right ? ' mrc-header-menu-right' : ''}`}>
                    {/* Sort section */}
                    <div className="mrc-header-group">Sort</div>
                    <button
                      className={`mrc-header-opt${isSorted && listSort.dir === 'asc' ? ' active' : ''}`}
                      onClick={() => { setListSort({ col, dir: 'asc' }); }}
                    >
                      ▴ Ascending
                    </button>
                    <button
                      className={`mrc-header-opt${isSorted && listSort.dir === 'desc' ? ' active' : ''}`}
                      onClick={() => { setListSort({ col, dir: 'desc' }); }}
                    >
                      ▾ Descending
                    </button>
                    {isSorted && (
                      <button
                        className="mrc-header-opt"
                        onClick={() => { setListSort(null); }}
                      >
                        ✕ Clear sort
                      </button>
                    )}

                    {/* Filter section — Category */}
                    {col === 'category' && (
                      <>
                        <div className="mrc-header-group">Filter</div>
                        <button
                          className={`mrc-header-opt${!selectedCategory ? ' active' : ''}`}
                          onClick={() => { setSelectedCategory(''); setHeaderMenu(null); }}
                        >
                          All Categories
                        </button>
                        {categoriesList.map(cat => (
                          <button
                            key={cat.name}
                            className={`mrc-header-opt${selectedCategory === cat.name ? ' active' : ''}`}
                            onClick={() => { setSelectedCategory(cat.name); setHeaderMenu(null); }}
                          >
                            {cat.name}
                          </button>
                        ))}
                      </>
                    )}

                    {/* Filter section — Spent (min/max) */}
                    {col === 'spent' && (
                      <>
                        <div className="mrc-header-group">Filter</div>
                        <div style={{ padding: '4px 10px' }}>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: T.faint, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '2px' }}>
                            Min (₹)
                          </label>
                          <input
                            type="number" min="0" step="any" placeholder="No minimum"
                            className="mrc-header-input"
                            value={minSpent ?? ''}
                            onChange={(e) => setMinSpent(e.target.value !== '' ? Number(e.target.value) : null)}
                            onKeyDown={(e) => { if (e.key === 'Enter') setHeaderMenu(null); }}
                          />
                        </div>
                        <div style={{ padding: '4px 10px' }}>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: T.faint, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '2px' }}>
                            Max (₹)
                          </label>
                          <input
                            type="number" min="0" step="any" placeholder="No maximum"
                            className="mrc-header-input"
                            value={maxSpent ?? ''}
                            onChange={(e) => setMaxSpent(e.target.value !== '' ? Number(e.target.value) : null)}
                            onKeyDown={(e) => { if (e.key === 'Enter') setHeaderMenu(null); }}
                          />
                        </div>
                        {(minSpent != null || maxSpent != null) && (
                          <button
                            className="mrc-header-opt"
                            onClick={() => { setMinSpent(null); setMaxSpent(null); setHeaderMenu(null); }}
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
          <span />
        </div>

        <div style={{ maxHeight: 'calc(100vh - 380px)', overflowY: 'auto' }}>
          {filteredData.length === 0 ? (
            <EmptyState
              icon="🏬"
              title={data.length === 0 ? "No merchants yet" : "No matches"}
              message={
                data.length === 0 ? "Upload a statement and merchants will appear here."
                : categoryFilter === 'uncategorized' ? "No uncategorized merchants match the current filters."
                : categoryFilter === 'categorized' ? "No categorized merchants match the current filters."
                : mergedOnly ? "No merged merchants match the current filters."
                : "No merchants match your search."
              }
            />
          ) : (
            visibleMerchants.map(merchant => {
              const display = maskName(merchant.friendlyName || merchant.name) || "-";
              const hasOriginal = merchant.friendlyName && merchant.name !== merchant.friendlyName;
              const upiCount = merchant.upiIds?.length || 0;
              const aliasCount = merchant.aliases?.length || 0;
              const spent = merchant.totalSpent ?? 0;
              const [, catFg] = avatarColors(merchant.category || '');
              return (
                <div
                  key={merchant.id}
                  className={`mrc-row${selectedMerchantId === merchant.id ? ' selected' : ''}`}
                  onClick={() => handleRowClick(merchant.id)}
                >
                  {canEdit && (
                    <label
                      className="mrc-check-cell"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        className="mrc-check"
                        checked={selectedIds.includes(merchant.id)}
                        onChange={(e) => toggleSelection(merchant.id, e)}
                      />
                    </label>
                  )}

                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <Avatar name={display} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{
                        fontSize: '14px', fontWeight: 700, color: T.text,
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}>
                        {display}
                      </div>
                      <div style={{
                        fontSize: '12px', color: T.faint, marginTop: '1px',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}>
                        {hasOriginal ? maskName(merchant.name) : (upiCount > 0 ? maskName(merchant.upiIds[0]) : 'No UPI on record')}
                      </div>

                      {/* Inline note — editable for admins, read-only otherwise (and
                          then only rendered when there is something to show). */}
                      {canEdit ? (
                        <div className="mrc-note-line" onClick={(e) => e.stopPropagation()}>
                          {noteEditRowId === merchant.id ? (
                            <input
                              className="mrc-note-input"
                              autoFocus
                              defaultValue={merchant.notes || ''}
                              placeholder="note…"
                              onBlur={(e) => { updateMerchantNote(merchant, e.target.value); setNoteEditRowId(null); }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') { updateMerchantNote(merchant, e.target.value); setNoteEditRowId(null); }
                                else if (e.key === 'Escape') setNoteEditRowId(null);
                              }}
                            />
                          ) : merchant.notes ? (
                            <span
                              className="mrc-note"
                              title={merchant.notes}
                              onClick={() => setNoteEditRowId(merchant.id)}
                            >✎ {merchant.notes}</span>
                          ) : (
                            <span
                              className="mrc-note-add"
                              onClick={() => setNoteEditRowId(merchant.id)}
                            >+ note</span>
                          )}
                        </div>
                      ) : merchant.notes ? (
                        <div className="mrc-note-line">
                          <span className="mrc-note" style={{ cursor: 'default' }} title={merchant.notes}>
                            {merchant.notes}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="mrc-col-cat" onClick={(e) => e.stopPropagation()}>
                    {canEdit ? (
                      <CategoryPicker
                        value={merchant.subCategory || merchant.category || ''}
                        categories={categoriesList}
                        frequentCategories={frequentCategories}
                        onChange={(val) => applyMerchantCategory(merchant, val)}
                        onCreate={(name) => handleCreateRowCategory(merchant, name)}
                        size="sm"
                      />
                    ) : merchant.category ? (
                      <span style={{
                        display: 'inline-block', maxWidth: '100%',
                        fontSize: '12px', fontWeight: 600, color: catFg,
                        background: avatarColors(merchant.category)[0],
                        padding: '3px 10px', borderRadius: '999px',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}>
                        {merchant.category}
                      </span>
                    ) : (
                      <span style={{ color: T.faint, fontSize: '13px' }}>Uncategorized</span>
                    )}
                  </div>

                  <div className="mrc-col-meta" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {upiCount > 0 && <span className="mrc-chip">🆔 {upiCount}</span>}
                    {aliasCount > 0 && <span className="mrc-chip">🔗 {aliasCount}</span>}
                    {upiCount === 0 && aliasCount === 0 && <span style={{ color: T.faint, fontSize: '13px' }}>—</span>}
                  </div>

                  <div className="mrc-col-count tnum" style={{ textAlign: 'right', fontSize: '14px', fontWeight: 700, color: T.text }}>
                    {(merchant.transactionCount ?? 0).toLocaleString('en-IN')}
                  </div>

                  <div
                    className="tnum"
                    style={{ textAlign: 'right', fontSize: '14px', fontWeight: 700, color: spent > 0 ? T.text : T.faint }}
                    title={spent > 0 && !isAmountMasked() ? currencyFormatter.format(spent) : undefined}
                  >
                    {spent > 0 ? fmtShort(spent) : '—'}
                  </div>

                  <span className="mrc-chevron">›</span>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Merge Modal */}
      <Pagination currentPage={currentMerchantPage} totalPages={merchantTotalPages} itemsPerPage={merchantPageSize} currentCount={visibleMerchants.length} totalCount={filteredData.length} startIndex={merchantStart} itemLabel="merchants" onPageChange={setMerchantPage} onItemsPerPageChange={setMerchantPageSize} />
      <Modal
        open={showMergeModal}
        onClose={() => setShowMergeModal(false)}
        title="Merge merchants"
        width={420}
        footer={
          <>
            <button className="btn" onClick={() => setShowMergeModal(false)}>Cancel</button>
            <button className="btn primary" onClick={handleMergeSubmit}>Confirm merge</button>
          </>
        }
      >
        <p style={{ color: T.muted, fontSize: '13px', margin: '0 0 20px' }}>
          Pick the primary merchant to keep. The other {selectedIds.length - 1} will be folded into it and removed.
        </p>
        <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600, fontSize: '13px', color: T.text }}>Primary merchant</label>
        <select
          value={primaryMergeId}
          onChange={e => setPrimaryMergeId(e.target.value)}
          className="field-select"
        >
          {selectedIds.map(id => {
            const merchant = data.find(x => x.id === id);
            return <option key={id} value={id}>{merchant?.friendlyName || merchant?.name}</option>;
          })}
        </select>
      </Modal>

      {/* Suggested merges modal — duplicate groups with one-click merge */}
      <Modal
        open={showSuggestModal}
        onClose={() => setShowSuggestModal(false)}
        title="Suggested merges"
        width={560}
        footer={
          <>
            <button className="btn" onClick={() => setShowSuggestModal(false)}>Close</button>
            {suggestTab === 'pending' && mergeSuggestions.length > 1 && (
              <button
                className="btn primary"
                disabled={mergingKey !== null}
                onClick={mergeAllSuggestions}
              >
                {mergingKey === '__all__' ? 'Merging…' : `Merge all (${mergeSuggestions.length} groups)`}
              </button>
            )}
          </>
        }
      >
        {(() => {
        const marked = suggestTab === 'marked';
        const groups = marked ? markedSuggestions : mergeSuggestions;
        return (
        <>
        <div style={{ marginBottom: '14px' }}>
          <Tabs
            tabs={[
              { key: 'pending', label: 'Suggestions', count: mergeSuggestions.length },
              { key: 'marked', label: 'Marked as merged', count: markedSuggestions.length },
            ]}
            active={suggestTab}
            onChange={setSuggestTab}
            variant="underline"
          />
        </div>
        {groups.length === 0 ? (
          <p style={{ color: T.muted, fontSize: '13px', margin: 0 }}>
            {marked
              ? 'Nothing marked yet. Use “Mark as merged” on a suggestion to park it here and merge it later.'
              : markedSuggestions.length > 0
                ? 'Nothing left to review — every remaining group is on the marked tab. 🎉'
                : 'No duplicate merchants detected. 🎉'}
          </p>
        ) : (
          <>
            <p style={{ color: T.muted, fontSize: '13px', margin: '0 0 16px' }}>
              {marked
                ? 'You marked these, so they stay out of the suggestions list. Nothing has actually been merged — they are still separate merchants. Merge whenever you are ready, or move a group back.'
                : 'These merchants look like duplicates — matching or similar names, truncated variants, or a shared UPI ID. Pick which one to keep in each group — the rest fold into it as aliases (you can unmerge later). Not ready? Mark the group instead.'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '55vh', overflowY: 'auto', paddingRight: '4px' }}>
              {groups.map(group => {
                const primaryId = suggestPrimary[group.key] ?? group.defaultPrimaryId;
                return (
                  <div key={group.key} style={{ border: `1px solid ${T.border}`, borderRadius: '12px', overflow: 'hidden', flexShrink: 0 }}>
                    {group.reasons?.length > 0 && (
                      <div style={{
                        padding: '6px 14px', fontSize: '10px', fontWeight: 700, color: T.faint,
                        background: T.bg, borderBottom: `1px solid ${T.borderSub}`,
                        textTransform: 'uppercase', letterSpacing: '0.05em',
                      }}>
                        {group.reasons.join(' · ')}
                      </div>
                    )}
                    {group.members.map((m, idx) => (
                      <label
                        key={m.id}
                        style={{
                          display: 'flex', alignItems: 'center', gap: '10px',
                          padding: '10px 14px', cursor: 'pointer',
                          borderTop: idx > 0 ? `1px solid ${T.borderSub}` : 'none',
                          background: m.id === primaryId ? T.indigoDim : 'transparent',
                        }}
                      >
                        <input
                          type="radio"
                          name={`suggest-${group.key}`}
                          checked={m.id === primaryId}
                          onChange={() => setSuggestPrimary(prev => ({ ...prev, [group.key]: m.id }))}
                          style={{ cursor: 'pointer' }}
                        />
                        <Avatar name={maskName(m.friendlyName || m.name)} size={28} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '13px', fontWeight: 700, color: T.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {maskName(m.friendlyName || m.name)}
                            {m.id === primaryId && (
                              <span style={{ marginLeft: '8px', fontSize: '10px', fontWeight: 700, color: T.indigo, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                keep
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '11px', color: T.faint, marginTop: '1px' }}>
                            {m.category || 'Uncategorized'} · {(m.transactionCount ?? 0).toLocaleString('en-IN')} txn{(m.transactionCount ?? 0) === 1 ? '' : 's'}
                          </div>
                        </div>
                      </label>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', padding: '8px 12px', borderTop: `1px solid ${T.borderSub}`, background: T.bg }}>
                      <button
                        className="btn small"
                        disabled={mergingKey !== null}
                        onClick={() => (marked ? unmarkSuggestion(group) : markSuggestion(group))}
                        title={marked
                          ? 'Put this group back in the suggestions list'
                          : 'Keep these merchants separate for now and hide this suggestion'}
                      >
                        {marked ? 'Move back' : 'Mark as merged'}
                      </button>
                      <button
                        className="btn small primary"
                        disabled={mergingKey !== null}
                        onClick={() => mergeSuggestionGroup(group)}
                      >
                        {mergingKey === group.key ? 'Merging…' : `Merge ${group.members.length} into one`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
        </>
        );
        })()}
      </Modal>

      {/* Category suggestions modal — review & bulk-apply auto-categorization */}
      <Modal
        open={showCatModal}
        onClose={() => setShowCatModal(false)}
        title="Suggested categories"
        width={640}
        footer={(() => {
          const selectedCount = visibleCatSuggestions.filter(s => !catExcluded.has(s.merchantId)).length;
          return (
            <>
              <button className="btn" onClick={() => setShowCatModal(false)}>Close</button>
              <button
                className="btn primary"
                disabled={applyingCats || selectedCount === 0}
                onClick={applyCatSuggestions}
              >
                {applyingCats ? 'Applying…' : `Apply ${selectedCount} suggestion${selectedCount === 1 ? '' : 's'}`}
              </button>
            </>
          );
        })()}
      >
        {visibleCatSuggestions.length === 0 ? (
          <p style={{ color: T.muted, fontSize: '13px', margin: 0 }}>
            Nothing left to suggest — every matching merchant is categorized. 🎉
          </p>
        ) : (
          <>
            <p style={{ color: T.muted, fontSize: '13px', margin: '0 0 16px' }}>
              Based on well-known merchant keywords and merchants you've already categorized.
              Untick anything that looks wrong — you can always change a category later.
            </p>
            <div style={{ border: `1px solid ${T.border}`, borderRadius: '12px', overflow: 'hidden auto', maxHeight: '55vh' }}>
              {visibleCatSuggestions.map((s, idx) => {
                const checked = !catExcluded.has(s.merchantId);
                const display = maskName(s.friendlyName || s.name) || '-';
                return (
                  <label
                    key={s.merchantId}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '10px',
                      padding: '10px 14px', cursor: 'pointer',
                      borderTop: idx > 0 ? `1px solid ${T.borderSub}` : 'none',
                      opacity: checked ? 1 : 0.55, transition: 'opacity 0.12s',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCatSuggestion(s.merchantId)}
                      style={{ cursor: 'pointer' }}
                    />
                    <Avatar name={display} size={28} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: 700, color: T.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {display}
                      </div>
                      <div style={{ fontSize: '11px', color: T.faint, marginTop: '1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {s.source === 'similar'
                          ? <>Similar to “{maskName(s.matchedOn)}”</>
                          : <>Name matches “{s.matchedOn}”</>}
                      </div>
                    </div>
                    <span style={{
                      flexShrink: 0, fontSize: '12px', fontWeight: 600, color: avatarColors(s.category)[1],
                      background: avatarColors(s.category)[0],
                      padding: '3px 10px', borderRadius: '999px', maxWidth: '220px',
                      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}>
                      {s.category}{s.subCategory ? ` › ${s.subCategory}` : ''}
                    </span>
                  </label>
                );
              })}
            </div>
          </>
        )}
      </Modal>

      {/* RHS detail drawer — non-modal so the list & sidebar stay interactive */}
      <Drawer
        open={!!selectedMerchantId}
        onClose={closeSidebar}
        title="Merchant Details"
        width={typeof window !== 'undefined' && window.innerWidth <= 640 ? '100vw' : sidebarWidth}
        onWidthChange={setSidebarWidth}
        minWidth={typeof window !== 'undefined' && window.innerWidth <= 640 ? 280 : 420}
        modal={typeof window !== 'undefined' && window.innerWidth <= 1024}
      >
        {loadingDetails ? (
          <SkeletonRows count={6} columns={2} showAvatar label="Loading merchant details…" />
        ) : merchantDetails ? (
          <div>
            {/* Identity header */}
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px', marginBottom: '24px' }}>
              <Avatar name={maskName(merchantDetails.friendlyName || merchantDetails.name)} size={52} />
              <div style={{ flex: 1, minWidth: 0 }}>
                {isEditing ? (
                  <>
                    {/* Shown unmasked: you can't meaningfully edit a masked value, and this
                        is admin-only. The bank's raw name stays visible underneath as the
                        reference for what's being renamed. */}
                    <input
                      type="text"
                      value={editForm.friendlyName}
                      onChange={(e) => setEditForm({ ...editForm, friendlyName: e.target.value })}
                      placeholder={merchantDetails.name}
                      className="mrc-search"
                      style={{ padding: '7px 10px', fontSize: '16px', fontWeight: 700 }}
                      autoFocus
                    />
                    <p style={{ margin: '6px 0 0', color: T.faint, fontSize: '12px' }}>
                      From statement: {merchantDetails.name}
                    </p>
                  </>
                ) : (
                  <>
                    <h3 style={{ margin: '0 0 2px 0', fontSize: '19px', color: T.text, letterSpacing: '-0.02em' }}>
                      {maskName(merchantDetails.friendlyName || merchantDetails.name)}
                    </h3>
                    <p style={{ margin: 0, color: T.muted, fontSize: '13px' }}>
                      {merchantDetails.friendlyName && merchantDetails.name !== merchantDetails.friendlyName
                        ? maskName(merchantDetails.name)
                        : 'Original name matches'}
                    </p>
                  </>
                )}
              </div>
              {canEdit && (!isEditing ? (
                <button className="btn small" onClick={handleEditClick}>Edit</button>
              ) : (
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button className="btn small" onClick={() => setIsEditing(false)}>Cancel</button>
                  <button className="btn primary small" onClick={handleSaveClick}>Save</button>
                </div>
              ))}
            </div>

            {/* Detail fields */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px', marginBottom: '24px' }}>
              <Field label="Category">
                {isEditing ? (
                  <select
                    value={editForm.category}
                    onChange={(e) => {
                      if (e.target.value === NEW_CATEGORY) { handleAddCategory(); return; }
                      setEditForm({ ...editForm, category: e.target.value, subCategory: '' });
                    }}
                    className="field-select"
                    style={{ marginTop: '2px' }}
                  >
                    <option value="">-- None --</option>
                    {categoriesList.map(cat => (
                      <option key={cat.id} value={cat.name}>{cat.name}</option>
                    ))}
                    <option value={NEW_CATEGORY}>＋ Add new category…</option>
                  </select>
                ) : (merchantDetails.category || <span style={{ color: T.faint }}>—</span>)}
              </Field>
              <Field label="Sub-Category">
                {isEditing ? (
                  <select
                    value={editForm.subCategory}
                    onChange={(e) => {
                      if (e.target.value === NEW_SUBCATEGORY) { handleAddSubCategory(); return; }
                      setEditForm({ ...editForm, subCategory: e.target.value });
                    }}
                    className="field-select"
                    style={{ marginTop: '2px' }}
                    disabled={!categoriesList.some(c => c.name === editForm.category)}
                  >
                    <option value="">-- None --</option>
                    {categoriesList.find(c => c.name === editForm.category)?.subCategories?.map(sub => (
                      <option key={sub} value={sub}>{sub}</option>
                    ))}
                    <option value={NEW_SUBCATEGORY}>＋ Add new sub-category…</option>
                  </select>
                ) : (merchantDetails.subCategory || <span style={{ color: T.faint }}>—</span>)}
              </Field>
              <Field label="Bank Code">
                {merchantDetails.bankCode || <span style={{ color: T.faint }}>—</span>}
              </Field>
              <Field label="Count toward next month">
                {isEditing ? (
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginTop: '4px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={editForm.shiftToNextMonth}
                      onChange={(e) => setEditForm({ ...editForm, shiftToNextMonth: e.target.checked })}
                      style={{ marginTop: '2px' }}
                    />
                    <span style={{ fontSize: '12px', color: T.muted }}>
                      Transactions on/after the 25th count in the following month (e.g. salary credited Jun 30 counts as July)
                    </span>
                  </label>
                ) : (merchantDetails.shiftToNextMonth ? 'Yes' : <span style={{ color: T.faint }}>—</span>)}
              </Field>
            </div>

            {/* Notes — free-text, admin-editable */}
            {(isEditing || merchantDetails.notes) && (
              <div style={{ marginBottom: '22px' }}>
                <div style={{ fontSize: '11px', color: T.faint, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '10px' }}>Notes</div>
                {isEditing ? (
                  <textarea
                    value={editForm.notes}
                    onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                    placeholder="Anything worth remembering about this merchant…"
                    rows={3}
                    maxLength={500}
                    className="mrc-search"
                    style={{ padding: '9px 12px', resize: 'vertical', lineHeight: 1.5 }}
                  />
                ) : (
                  <div style={{ fontSize: '13px', color: T.text, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                    {merchantDetails.notes}
                  </div>
                )}
              </div>
            )}

            {/* UPI IDs */}
            <div style={{ marginBottom: '22px' }}>
              <div style={{ fontSize: '11px', color: T.faint, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '10px' }}>UPI IDs</div>
              {merchantDetails.upiIds?.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {merchantDetails.upiIds.map((upi, idx) => (
                    <span key={`${upi}-${idx}`} style={{ fontFamily: 'ui-monospace, monospace', fontSize: '12px', color: T.text, background: T.bg, padding: '5px 10px', borderRadius: '8px', border: `1px solid ${T.border}` }}>
                      {upi}
                    </span>
                  ))}
                </div>
              ) : (
                <div style={{ color: T.faint, fontSize: '13px' }}>None on record</div>
              )}
            </div>

            {/* Aliases */}
            <div style={{ marginBottom: '4px' }}>
              <div style={{ fontSize: '11px', color: T.faint, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '10px' }}>Merged names (aliases)</div>
              {merchantDetails.aliases?.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {merchantDetails.aliases.map((alias, idx) => (
                    <span key={`${alias}-${idx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', backgroundColor: T.surface, color: T.muted, padding: '5px 10px', fontSize: '12px', fontWeight: 500, borderRadius: '8px', border: `1px dashed ${T.border}` }}>
                      {alias}
                      {canEdit && (
                        <button
                          onClick={(e) => { e.stopPropagation(); handleUnmerge(alias); }}
                          style={{ background: 'none', border: 'none', color: T.red, cursor: 'pointer', padding: 0, fontWeight: 'bold', lineHeight: 1, fontSize: '15px', display: 'flex', alignItems: 'center' }}
                          title="Unmerge"
                        >
                          &times;
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              ) : (
                <div style={{ color: T.faint, fontSize: '13px' }}>None</div>
              )}
            </div>

            <hr style={{ border: '0', borderTop: `1px solid ${T.border}`, margin: '24px 0' }} />

            {/* ── Spend deep-dive ── */}
            {spendStats.count > 0 && (
              <div style={{ marginBottom: '24px' }}>
                <h4 style={{ margin: '0 0 14px', fontSize: '15px', fontWeight: 700, color: T.text }}>Spending trend</h4>

                {/* Headline stats */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px', marginBottom: '16px' }}>
                  {[
                    { label: 'Total spent', value: currencyFormatter.format(spendStats.totalSpent), color: T.red },
                    { label: 'Payments', value: spendStats.count.toLocaleString('en-IN'), color: T.text },
                    { label: 'Avg / payment', value: currencyFormatter.format(Math.round(spendStats.avg)), color: T.text },
                    { label: 'Active since', value: fmtMY(spendStats.first), color: T.text },
                  ].map((st) => (
                    <div key={st.label} style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: '10px', padding: '10px 12px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: T.faint, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{st.label}</div>
                      <div className="tnum" style={{ marginTop: '3px', fontSize: '15px', fontWeight: 800, color: st.color, letterSpacing: '-0.3px' }}>{st.value}</div>
                    </div>
                  ))}
                </div>

                {/* Monthly spend chart */}
                {spendStats.monthly.length > 1 ? (
                  <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: '10px', padding: '14px 12px 6px' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: T.muted, marginBottom: '8px', paddingLeft: '4px' }}>
                      Monthly spend · last {spendStats.monthly.length} months
                    </div>
                    <ResponsiveContainer width="100%" height={160}>
                      <AreaChart data={spendStats.monthly} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                        <defs>
                          <linearGradient id="merchantSpendFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={chartC.bar} stopOpacity={0.2} />
                            <stop offset="100%" stopColor={chartC.bar} stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartC.grid} />
                        <XAxis dataKey="month" tick={{ fontSize: 10, fill: chartC.tick }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                        <YAxis tickFormatter={fmtShort} tick={{ fontSize: 10, fill: chartC.tick }} axisLine={false} tickLine={false} width={44} />
                        <Tooltip
                          formatter={(v) => currencyFormatter.format(v)}
                          cursor={{ stroke: chartC.grid, strokeWidth: 1 }}
                          contentStyle={{ borderRadius: '10px', border: `1px solid ${chartC.tooltipBorder}`, background: chartC.tooltipBg, color: chartC.tooltipText, boxShadow: 'var(--shadow-lg)', fontSize: '12px' }}
                          labelStyle={{ color: chartC.tooltipText }}
                          itemStyle={{ color: chartC.tooltipText }}
                        />
                        <Area
                          type="monotone" dataKey="total" name="Spend"
                          stroke={chartC.bar} strokeWidth={2} fill="url(#merchantSpendFill)"
                          dot={false} activeDot={{ r: 4, strokeWidth: 2 }}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div style={{ fontSize: '13px', color: T.faint }}>Not enough history yet for a monthly trend.</div>
                )}
              </div>
            )}

            {/* Transactions */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: T.text }}>Recent Transactions ({displayedTxs.length})</h4>
              {merchantDetails.aliases?.length > 0 && (
                <select
                  value={txFilterName}
                  onChange={(e) => setTxFilterName(e.target.value)}
                  style={{ padding: '5px 10px', borderRadius: '8px', border: `1px solid ${T.border}`, fontSize: '13px', background: T.surface, color: T.text, outline: 'none' }}
                >
                  <option value="ALL">All names</option>
                  <option value={merchantDetails.name}>{merchantDetails.name}</option>
                  {merchantDetails.aliases.map(alias => (
                    <option key={alias} value={alias}>{alias}</option>
                  ))}
                </select>
              )}
            </div>

            {displayedTxs.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', maxHeight: '420px', overflowY: 'auto', paddingRight: '4px' }}>
                {displayedTxs.map((tx, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '11px 0', borderBottom: idx < displayedTxs.length - 1 ? `1px solid ${T.borderSub}` : 'none' }}>
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: T.text }}>
                        {new Date(tx.transactionDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </div>
                      <div style={{ fontSize: '12px', color: T.muted, marginTop: '2px' }}>{tx.mode || 'Transfer'}</div>
                    </div>
                    <div className="tnum" style={{ fontSize: '14px', fontWeight: 700, color: tx.credit ? T.green : T.red }}>
                      {tx.credit ? '+' : '−'}{currencyFormatter.format(Math.max(tx.credit, tx.debit))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ color: T.faint, fontSize: '13px' }}>No matching transactions found for "{txFilterName}".</p>
            )}
          </div>
        ) : (
          <div style={{ textAlign: 'center', color: T.red }}>Failed to load details.</div>
        )}
      </Drawer>
      <Modal
        open={!!promptModal}
        onClose={() => setPromptModal(null)}
        title={promptModal?.title || 'Add item'}
        width={420}
      >
        <form onSubmit={handlePromptSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <label className="field-label" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span>{promptModal?.label}</span>
            <input
              type="text"
              className="field-input"
              value={promptValue}
              onChange={(e) => { setPromptValue(e.target.value); if (promptError) setPromptError(''); }}
              placeholder={promptModal?.placeholder}
              autoFocus
            />
          </label>
          {promptError && <div role="alert" style={{ color: T.red, fontSize: '13px' }}>{promptError}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
            <Button type="button" variant="secondary" onClick={() => setPromptModal(null)}>Cancel</Button>
            <Button type="submit" variant="primary">Add</Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={!!confirmMrcAction}
        title={confirmMrcAction?.title}
        message={confirmMrcAction?.message}
        confirmLabel={confirmMrcAction?.confirmLabel}
        danger={confirmMrcAction?.danger}
        onConfirm={() => confirmMrcAction?.onConfirm?.()}
        onCancel={() => setConfirmMrcAction(null)}
      />
    </div>
  );
}
