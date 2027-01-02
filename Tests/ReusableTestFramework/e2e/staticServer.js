import http from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

/**
 * Serves an immutable in-memory snapshot of any built SPA directory (Vite, CRA, Angular, etc.).
 * Prevents concurrent dev rebuilds from breaking hashed chunks during E2E runs.
 */
export async function startStaticSpaServer({
  rootDir,
  host = '127.0.0.1',
  port = 4173,
  spaFallback = '/index.html',
  mimeTypes = DEFAULT_MIME_TYPES,
} = {}) {
  if (!rootDir) throw new Error('startStaticSpaServer requires rootDir');

  const assets = new Map();
  async function collect(dir, prefix = '') {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const key = `${prefix}/${entry.name}`;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) await collect(fullPath, key);
      else assets.set(key, await readFile(fullPath));
    }
  }
  await collect(rootDir);

  if (!assets.has(spaFallback)) {
    throw new Error(`SPA fallback "${spaFallback}" not found in "${rootDir}". Build the frontend first.`);
  }

  const server = http.createServer((request, response) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(request.url, `http://${host}`).pathname);
    } catch {
      response.writeHead(400).end();
      return;
    }
    const key = assets.has(urlPath) ? urlPath : (path.extname(urlPath) ? null : spaFallback);
    if (!key) {
      response.writeHead(404).end();
      return;
    }
    const ext = path.extname(key).toLowerCase();
    response.writeHead(200, {
      'Content-Type': mimeTypes[ext] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(assets.get(key));
  });

  await new Promise((resolve) => server.listen(port, host, resolve));
  const address = server.address();
  return {
    server,
    url: `http://${host}:${address.port}`,
    assetCount: assets.size,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
