/**
 * A static file server for harness pages, bound to 127.0.0.1 on a free port.
 * URL prefixes map to directories ("mounts"); paths that escape their mount
 * are refused. Responses are never cached and carry the cross-origin
 * isolation headers, so pages get SharedArrayBuffer and precise timers.
 */
import { createReadStream, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, resolve, sep } from 'node:path';

export type Mount = { prefix: string; dir: string };

export type StaticServer = {
  /** The base URL, for example "http://127.0.0.1:41234". */
  readonly origin: string;
  /** Paths served so far, with their status codes, oldest first. */
  readonly requests: { path: string; status: number }[];
  close(): Promise<void>;
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** The file a URL path maps to, or null when no mount holds it or it escapes its mount. */
export function resolveMount(mounts: readonly Mount[], urlPath: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(urlPath.split('?')[0] ?? '');
  } catch {
    return null;
  }
  if (path.includes('\0')) return null;
  // Longest prefix first, so "/a/b/" wins over "/a/".
  const sorted = [...mounts].sort((a, b) => b.prefix.length - a.prefix.length);
  for (const mount of sorted) {
    const prefix = mount.prefix.endsWith('/') ? mount.prefix : `${mount.prefix}/`;
    if (!path.startsWith(prefix)) continue;
    const root = resolve(mount.dir);
    const file = resolve(root, `.${sep}${path.slice(prefix.length)}`);
    if (file !== root && !file.startsWith(root + sep)) return null;
    return file;
  }
  return null;
}

/** Serve `mounts` on 127.0.0.1 (never another interface) until close(). */
export async function serveStatic(mounts: readonly Mount[]): Promise<StaticServer> {
  const requests: { path: string; status: number }[] = [];
  const server: Server = createServer((req, res) => {
    const urlPath = req.url ?? '/';
    const fail = (status: number) => {
      requests.push({ path: urlPath, status });
      res.writeHead(status, { 'content-type': 'text/plain' }).end(String(status));
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
    let file = resolveMount(mounts, urlPath);
    if (file === null) return fail(404);
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(file);
      if (stat.isDirectory()) {
        file = resolve(file, 'index.html');
        stat = statSync(file);
      }
    } catch {
      return fail(404);
    }
    requests.push({ path: urlPath, status: 200 });
    res.writeHead(200, {
      'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': String(stat.size),
      'cache-control': 'no-store',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-resource-policy': 'same-origin',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => done());
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
