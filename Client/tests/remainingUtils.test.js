import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemoryStorage,
  createSpy,
  withStorage,
  assertContractKeys,
} from '../../Tests/ReusableTestFramework/unit/index.js';
import { apiErrorMessage } from '../src/utils/apiError.js';
import { localDay, dayLabel, inPeriod, monthlySeries } from '../src/utils/dashboardDates.js';
import { dashboardPages } from '../src/utils/dashboardPages.js';
import {
  getGPayContext,
  getPersonalTransactionNote,
  withPersonalTransactionNote,
} from '../src/utils/gpayContext.js';
import { gpayPreferenceKey, readGPayPreference } from '../src/utils/gpayPreferences.js';
import { notify, subscribeNotices } from '../src/utils/notify.js';

test('apiErrorMessage extracts safe API messages and rejects raw HTML bodies', () => {
  assert.equal(apiErrorMessage({ response: { data: { message: 'Invalid input' } } }), 'Invalid input');
  assert.equal(apiErrorMessage({ response: { data: { errors: { name: ['Name required'] } } } }), 'Name required');
  assert.equal(apiErrorMessage({ response: { data: '<html>502 Bad Gateway</html>' } }, 'Try again'), 'Try again');
  assert.equal(apiErrorMessage({}, 'Fallback'), "Can't reach the server. Check that it's running and try again.");
});

test('dashboardDates formats local days, filters inclusive periods, and caps monthly series at 12 months', () => {
  assert.equal(localDay(new Date(2026, 9, 5, 14, 30)), '2026-10-05');
  assert.equal(dayLabel(null), 'Undated');
  assert.match(dayLabel('2026-10-05'), /2026/);

  const inAll = inPeriod({ start: null, end: null });
  assert.equal(inAll('2026-10-05'), true);
  assert.equal(inAll(null), true);

  const inOct = inPeriod({ start: new Date(2026, 9, 1), end: new Date(2026, 9, 31) });
  assert.equal(inOct('2026-10-01'), true);
  assert.equal(inOct('2026-10-31'), true);
  assert.equal(inOct('2026-09-30'), false);
  assert.equal(inOct('2026-11-01'), false);
  assert.equal(Boolean(inOct(null)), false);

  assert.deepEqual(monthlySeries([], (r) => r.day, { spend: (r) => r.amount }), []);

  const records = Array.from({ length: 14 }, (_, i) => {
    const year = 2025 + Math.floor(i / 12);
    const month = String((i % 12) + 1).padStart(2, '0');
    return { day: `${year}-${month}-15`, amount: 100 + i };
  });
  records.push({ day: null, amount: 999 });
  const series = monthlySeries(records, (r) => r.day, { spend: (r) => r.amount });
  assert.equal(series.length, 12);
  assert.equal(series.at(-1).spend, 113);
  assert.equal(series[0].spend, 102);

  // Gaps between months are zero-filled.
  const gapped = monthlySeries(
    [{ day: '2026-01-10', amount: 50 }, { day: '2026-03-10', amount: 75 }],
    (r) => r.day,
    { spend: (r) => r.amount }
  );
  assert.equal(gapped.length, 3);
  assert.equal(gapped[1].spend, 0);
});

test('dashboardPages defines valid route metadata', () => {
  assert.ok(dashboardPages.length >= 2);
  for (const page of dashboardPages) {
    assertContractKeys(page, ['path', 'label', 'subtitle'], 'dashboardPage');
    assert.ok(page.path.startsWith('/'));
  }
});

test('gpayContext parses GPay annotations and preserves them when editing personal notes', () => {
  assert.deepEqual(getGPayContext(null), []);
  assert.equal(getPersonalTransactionNote(undefined), '');

  const raw = 'Dinner with team | GPay Paid: Arun (Ref: GPAY-9988) | Google Pay earned reward cashback';
  const context = getGPayContext(raw);
  assert.equal(context.length, 2);
  assert.equal(context[0].sourceId, 'GPAY-9988');
  assert.equal(context[1].sourceId, null);

  const legacy = 'GPay: Received; source legacy-src-1; 2026-10-01';
  assert.equal(getGPayContext(legacy)[0].sourceId, 'legacy-src-1');

  assert.equal(getPersonalTransactionNote(raw), 'Dinner with team');

  const updated = withPersonalTransactionNote(raw, 'Updated dinner note');
  assert.equal(
    updated,
    'Updated dinner note | GPay Paid: Arun (Ref: GPAY-9988) | Google Pay earned reward cashback'
  );
  assert.equal(withPersonalTransactionNote(raw, 'Dinner with team'), raw);
  assert.equal(
    withPersonalTransactionNote(raw, ''),
    'GPay Paid: Arun (Ref: GPAY-9988) | Google Pay earned reward cashback'
  );
});

test('gpayPreferences isolates named profiles and shares base keys for default scopes', async () => {
  assert.equal(gpayPreferenceKey('view', undefined), 'bsp_gpay_view');
  assert.equal(gpayPreferenceKey('view', 'default'), 'bsp_gpay_view');
  assert.equal(gpayPreferenceKey('view', 'all'), 'bsp_gpay_view');
  assert.equal(gpayPreferenceKey('view', 'custom'), 'bsp_gpay_view');
  assert.equal(gpayPreferenceKey('view', 'profile-2'), 'bsp_gpay_view:profile-2');

  const storage = createMemoryStorage({ 'bsp_gpay_sort:profile-2': 'amount' });
  await withStorage(storage, () => {
    assert.equal(readGPayPreference('sort', 'profile-2', 'date'), 'amount');
    assert.equal(readGPayPreference('sort', 'profile-3', 'date'), 'date');
  });
});

test('notify dispatches formatted notices to subscribers and cleanly unsubscribes', () => {
  const spy = createSpy();
  const unsubscribe = notify ? subscribeNotices(spy) : () => {};
  try {
    notify('Saved successfully', 'success');
    notify({ message: 'Network timeout' });
    notify({ error: 'Permission denied' });
    notify({});
    notify('');

    assert.equal(spy.callCount(), 4);
    assert.equal(spy.calls[0].args[0].text, 'Saved successfully');
    assert.equal(spy.calls[0].args[0].tone, 'success');
    assert.equal(spy.calls[1].args[0].text, 'Network timeout');
    assert.equal(spy.calls[1].args[0].tone, 'error');
    assert.equal(spy.calls[2].args[0].text, 'Permission denied');
    assert.equal(spy.calls[3].args[0].text, 'Something went wrong. Please try again.');

    const ids = spy.calls.map((c) => c.args[0].id);
    assert.equal(new Set(ids).size, 4);

    unsubscribe();
    notify('Ignored after unsubscribe');
    assert.equal(spy.callCount(), 4);
  } finally {
    unsubscribe();
  }
});
