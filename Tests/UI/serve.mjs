// Serve an immutable, in-memory snapshot so concurrent development builds cannot
// invalidate hashed chunks halfway through a browser validation run.
import http from 'node:http';
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../BankStatementAnalytics/wwwroot/', import.meta.url));
const assets = new Map();
async function collect(dir, prefix = '') {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const key = `${prefix}/${entry.name}`;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await collect(file, key);
    else assets.set(key, await readFile(file));
  }
}
await collect(root);
if (!assets.has('/index.html')) throw new Error('Build Client before running browser tests');
const evidence = new URL('../../.build/validation-evidence/', import.meta.url);
await mkdir(evidence, { recursive: true });
await writeFile(new URL(`ui-assets${process.env.BSA_REPORT_SUFFIX ?? ''}.json`, evidence), JSON.stringify(
  [...assets].map(([name, body]) => ({ name, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') })), null, 2));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = http.createServer((request, response) => {
  let url;
  try { url = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname); }
  catch { response.writeHead(400).end(); return; }
  const key = assets.has(url) ? url : (path.extname(url) ? null : '/index.html');
  if (!key) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': types[path.extname(key)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  response.end(assets.get(key));
});
server.listen(5188, '127.0.0.1', () => console.log(`Serving ${assets.size} immutable production assets`));
