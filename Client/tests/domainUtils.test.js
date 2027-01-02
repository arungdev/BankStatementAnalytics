import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertThrowsMessage,
  assertValidDateRange,
  assertContractKeys,
  createMockHttpClient,
  httpResponse,
} from '../../Tests/ReusableTestFramework/unit/index.js';
import {
  MASKED_AMOUNT,
  setAmountMasking,
  isAmountMasked,
  setNameMasking,
  isNameMasked,
  maskName,
  currencyFormatter,
  currencyFormatterFull,
  formatDate,
} from '../src/utils/format.js';
import {
  CATEGORY_NAME_MAX,
  normalizeCategoryName,
  validateCategoryName,
  findExistingName,
} from '../src/utils/categoryName.js';
import {
  isImportedGPayExpense,
  isImportedGPayGroup,
  getGroupDisplayMembers,
} from '../src/utils/groupMembers.js';
import { findLinkedTransaction } from '../src/utils/linkedTransaction.js';
import {
  isDeploymentFeatureAvailable,
  resolveSettingsTab,
} from '../src/utils/deploymentFeatures.js';
import { sharedBillReportRange } from '../src/utils/sharedBills.js';

test('currency and name masking honour privacy toggles and always reset cleanly', () => {
  try {
    setAmountMasking(false);
    setNameMasking(false);
    assert.equal(isAmountMasked(), false);
    assert.equal(isNameMasked(), false);
    assert.equal(currencyFormatter.format(12500), '₹12,500');
    assert.equal(currencyFormatterFull.format(12500.5), '₹12,500.50');
    assert.equal(maskName('Swiggy'), 'Swiggy');

    setAmountMasking(true);
    setNameMasking(true);
    assert.equal(currencyFormatter.format(12500), MASKED_AMOUNT);
    assert.equal(currencyFormatterFull.format(99.99), MASKED_AMOUNT);
    assert.equal(maskName('swiggy'), 'S•••');
    assert.equal(maskName('   '), '   ');
    assert.equal(maskName(''), '');
    assert.match(formatDate('2026-06-03T00:00:00Z'), /Jun\s+2026/);
  } finally {
    setAmountMasking(false);
    setNameMasking(false);
  }
});

test('category name normalization, validation, and case-insensitive dedupe match server rules', () => {
  assert.equal(normalizeCategoryName('  Food   Delivery \t '), 'Food Delivery');
  assert.deepEqual(validateCategoryName('   '), { name: '', error: 'Category name is required.' });
  assert.deepEqual(
    validateCategoryName('  ', 'Sub-category'),
    { name: '', error: 'Sub-category name is required.' }
  );
  const tooLong = 'x'.repeat(CATEGORY_NAME_MAX + 1);
  assert.match(validateCategoryName(tooLong).error ?? '', /at most 50 characters/);
  assert.deepEqual(validateCategoryName('Food  &  Dining'), { name: 'Food & Dining', error: null });

  assert.equal(findExistingName(['Food & Dining', 'Travel'], '  food   & dining '), 'Food & Dining');
  assert.equal(findExistingName(['Travel'], 'Bills'), undefined);
});

test('group display members detect imported GPay expenses and deduplicate participants', () => {
  assert.equal(isImportedGPayExpense({ sourceKey: 'gpay:123' }), true);
  assert.equal(isImportedGPayExpense({ description: 'Google Pay expense created by Arun' }), true);
  assert.equal(isImportedGPayExpense({ description: 'Manual split' }), false);

  assert.equal(isImportedGPayGroup({ description: 'Google Pay Group (3 expenses)' }), true);
  assert.equal(isImportedGPayGroup({ splits: [{ sourceKey: 'gpay:1' }] }), true);
  assert.equal(isImportedGPayGroup({ description: 'Flatmates', splits: [] }), false);

  const members = getGroupDisplayMembers({
    members: [{ name: 'Arun', vpa: 'arun@okaxis' }, { name: 'Priya', vpa: '' }],
    splits: [{
      members: [
        { participantName: 'arun', participantVpa: 'arun@okaxis', isUser: true },
        { participantName: 'Priya', participantVpa: 'priya@okicici', isUser: false },
        { participantName: 'Karthik', participantVpa: 'k@okhdfc', isUser: false },
      ],
    }],
  });
  assert.equal(members.length, 3);
  assert.deepEqual(members[0], { name: 'Arun', vpa: 'arun@okaxis', isUser: true });
  assert.deepEqual(members[1], { name: 'Priya', vpa: 'priya@okicici', isUser: false });
  assert.deepEqual(members[2], { name: 'Karthik', vpa: 'k@okhdfc', isUser: false });
});

test('findLinkedTransaction matches uniquely and throws clear errors on missing or ambiguous links', () => {
  const rows = [
    { accountId: 1, bankReference: 'REF-1', bankType: 'HDFC', transactionType: 'DR', debit: 500, credit: 0 },
    { accountId: 1, bankReference: 'REF-2', bankType: 'IOB', debit: 0, credit: 1000 },
    { accountId: 2, bankReference: 'DUP', bankType: 'HDFC', transactionType: 'DR', debit: 50, credit: 0 },
    { accountId: 2, bankReference: 'DUP', bankType: 'HDFC', transactionType: 'DR', debit: 50, credit: 0 },
  ];

  const found = findLinkedTransaction(rows, { accountId: '1', bankReference: 'REF-1', bankType: 'HDFC', transactionType: 'DR' });
  assert.equal(found.debit, 500);

  const inferredCredit = findLinkedTransaction(rows, { accountId: 1, bankReference: 'REF-2', bankType: 'IOB', transactionType: 'CR' });
  assert.equal(inferredCredit.credit, 1000);

  assertThrowsMessage(
    () => findLinkedTransaction(rows, { accountId: 9, bankReference: 'MISSING', bankType: 'HDFC' }),
    /no longer available/
  );
  assertThrowsMessage(
    () => findLinkedTransaction(rows, { accountId: 2, bankReference: 'DUP', bankType: 'HDFC', transactionType: 'DR' }),
    /More than one transaction/
  );
});

test('deployment feature flags and settings tab resolution fail closed', () => {
  const options = {
    loading: false,
    unavailable: false,
    features: { instanceBackup: true, importHistory: true, networkAccess: false },
    administratorFeatures: ['instanceBackup'],
  };
  assert.equal(isDeploymentFeatureAvailable(options, undefined, false), true);
  assert.equal(isDeploymentFeatureAvailable({ ...options, loading: true }, 'importHistory', true), false);
  assert.equal(isDeploymentFeatureAvailable({ ...options, unavailable: true }, 'importHistory', true), false);
  assert.equal(isDeploymentFeatureAvailable(options, 'instanceBackup', false), false);
  assert.equal(isDeploymentFeatureAvailable(options, 'instanceBackup', true), true);
  assert.equal(isDeploymentFeatureAvailable(options, 'networkAccess', true), false);

  const sections = [{ id: 'accounts' }, { id: 'rules' }, { id: 'privacy' }];
  assert.equal(resolveSettingsTab(sections, 'rules'), 'rules');
  assert.equal(resolveSettingsTab(sections, 'unknown-tab'), 'accounts');
});

test('shared bill report ranges cover years, months, leap Februaries, and reject malformed input', () => {
  const leap = sharedBillReportRange('month', '2024-02');
  assertValidDateRange(leap);
  assert.deepEqual(leap, { startDate: '2024-02-01', endDate: '2024-02-29' });

  const nonLeap = sharedBillReportRange('month', '2026-02');
  assert.deepEqual(nonLeap, { startDate: '2026-02-01', endDate: '2026-02-28' });

  const year = sharedBillReportRange('annual', '2026');
  assertValidDateRange(year);
  assert.deepEqual(year, { startDate: '2026-01-01', endDate: '2026-12-31' });

  assert.equal(sharedBillReportRange('month', '2026-13'), null);
  assert.equal(sharedBillReportRange('year', '26'), null);
  assert.equal(sharedBillReportRange('quarter', '2026-Q1'), null);
});

test('reusable HTTP client validates API contracts offline for goals workflow', async () => {
  const client = createMockHttpClient({
    'GET /api/goals': [{ id: 1, name: 'Emergency Fund', targetAmount: 100000, currentSaved: 25000, status: 'Active' }],
    'POST /api/goals': ({ data }) => (data.targetAmount > 0
      ? httpResponse(201, { id: 2, ...data, status: 'Active' })
      : httpResponse(400, { message: 'Target amount must be positive' })),
  });

  const list = await client.get('/api/goals');
  assertContractKeys(list.data[0], ['id', 'name', 'targetAmount', 'currentSaved', 'status'], 'goal');

  const created = await client.post('/api/goals', { name: 'Laptop', targetAmount: 80000, currentSaved: 0 });
  assert.equal(created.status, 201);
  assert.equal(created.data.id, 2);
  await assert.rejects(() => client.post('/api/goals', { name: 'Bad', targetAmount: 0 }), /Target amount/);
});
