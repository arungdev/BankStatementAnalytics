/**
 * Reusable unit-test fixtures and mocks.
 * Zero external dependencies — works with Node's built-in `node:test` or any JS test runner.
 */

export function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [String(k), String(v)]));
  return {
    get length() { return store.size; },
    key: (index) => [...store.keys()][index] ?? null,
    getItem: (key) => (store.has(String(key)) ? store.get(String(key)) : null),
    setItem: (key, value) => { store.set(String(key), String(value)); },
    removeItem: (key) => { store.delete(String(key)); },
    clear: () => { store.clear(); },
    snapshot: () => Object.fromEntries(store.entries()),
  };
}

export function createBlockedStorage(errorMessage = 'Storage access denied') {
  const fail = () => { throw new Error(errorMessage); };
  return {
    get length() { return fail(); },
    key: fail,
    getItem: fail,
    setItem: fail,
    removeItem: fail,
    clear: fail,
  };
}

export function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function createSpy(impl = () => undefined) {
  const calls = [];
  const fn = (...args) => {
    const result = impl(...args);
    calls.push({ args, result });
    return result;
  };
  fn.calls = calls;
  fn.callCount = () => calls.length;
  fn.reset = () => { calls.length = 0; };
  fn.calledWith = (...expected) =>
    calls.some(({ args }) =>
      args.length === expected.length &&
      args.every((arg, i) => Object.is(arg, expected[i])));
  return fn;
}

/**
 * Wait for microtasks and macrotasks to flush.
 */
export const flushTicks = (count = 1) =>
  Array.from({ length: count }).reduce(
    (chain) => chain.then(() => new Promise((resolve) => setImmediate(resolve))),
    Promise.resolve()
  );

/**
 * Temporarily replace globalThis.localStorage/sessionStorage for a callback.
 */
export async function withStorage(storage, fn) {
  const prevLocal = globalThis.localStorage;
  const prevSession = globalThis.sessionStorage;
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: storage, configurable: true, writable: true });
  try {
    return await fn(storage);
  } finally {
    if (prevLocal === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', { value: prevLocal, configurable: true, writable: true });
    if (prevSession === undefined) delete globalThis.sessionStorage;
    else Object.defineProperty(globalThis, 'sessionStorage', { value: prevSession, configurable: true, writable: true });
  }
}
