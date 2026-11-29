import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

// Provisional build-size smoke budgets, not production loading-speed targets.
const directory = new URL('../../BankStatementAnalytics/wwwroot/assets/', import.meta.url);
const chunks = [];
for (const name of await readdir(directory)) {
  if (!name.endsWith('.js')) continue;
  const body = await readFile(new URL(name, directory));
  chunks.push({ name, bytes: body.length, gzipBytes: gzipSync(body).length });
}
assert(chunks.length > 0, 'Build the client first');
const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.bytes, 0);
const largest = [...chunks].sort((a, b) => b.bytes - a.bytes)[0];
const result = { measuredAt: new Date().toISOString(), chunks, totalBytes, largest, budgets: { maxChunkBytes: 350 * 1024, maxChunkGzipBytes: 125 * 1024, totalBytes: 2 * 1024 * 1024 } };
const output = new URL('../../.build/validation-evidence/', import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL('bundle-sizes.json', output), JSON.stringify(result, null, 2));
assert(totalBytes <= result.budgets.totalBytes, `Total JS ${totalBytes} exceeds smoke budget`);
for (const chunk of chunks) {
  assert(chunk.bytes <= result.budgets.maxChunkBytes, `${chunk.name} exceeds raw size budget`);
  assert(chunk.gzipBytes <= result.budgets.maxChunkGzipBytes, `${chunk.name} exceeds gzip size budget`);
}
console.log(`PASS bundle budgets: ${chunks.length} JS chunks, ${totalBytes} total bytes; largest ${largest.name}: ${largest.bytes} raw / ${largest.gzipBytes} gzip bytes`);
