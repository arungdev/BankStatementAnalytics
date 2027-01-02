import assert from 'node:assert/strict';

/**
 * Reusable assertions built on `node:assert/strict`.
 */

export function assertThrowsMessage(fn, pattern, message) {
  assert.throws(fn, (err) => {
    const text = err instanceof Error ? err.message : String(err);
    if (pattern instanceof RegExp) return pattern.test(text);
    return text.includes(String(pattern));
  }, message);
}

export async function assertRejectsMessage(asyncFn, pattern, message) {
  await assert.rejects(asyncFn, (err) => {
    const text = err instanceof Error ? err.message : String(err);
    if (pattern instanceof RegExp) return pattern.test(text);
    return text.includes(String(pattern));
  }, message);
}

export function assertContractKeys(actual, expectedKeys, label = 'object') {
  assert.ok(actual && typeof actual === 'object', `${label} must be a non-null object`);
  for (const key of expectedKeys) {
    assert.ok(Object.hasOwn(actual, key), `${label} is missing required key "${key}"`);
  }
}

export function assertQueryParamsMatch(paramsA, paramsB, keys) {
  const a = paramsA instanceof URLSearchParams ? paramsA : new URLSearchParams(paramsA);
  const b = paramsB instanceof URLSearchParams ? paramsB : new URLSearchParams(paramsB);
  for (const key of keys) {
    assert.equal(a.get(key), b.get(key), `Query parameter "${key}" mismatch`);
  }
}

export function assertValidDateRange(range, label = 'date range') {
  assertContractKeys(range, ['startDate', 'endDate'], label);
  assert.match(range.startDate, /^\d{4}-\d{2}-\d{2}$/, `${label}.startDate must be YYYY-MM-DD`);
  assert.match(range.endDate, /^\d{4}-\d{2}-\d{2}$/, `${label}.endDate must be YYYY-MM-DD`);
  assert.ok(range.startDate <= range.endDate, `${label}.startDate must be <= endDate`);
}
