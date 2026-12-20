/**
 * Entry point that serves the web app from files bundled into the Worker instead of
 * Cloudflare's static-asset upload. Behaviour matches the assets setup: same security
 * headers, SPA fallback, and API routes handled by the main worker.
 */
import worker from './index';
import { EMBEDDED } from './embedded-assets.generated';
import type { Env } from './env';

export { HomeHub } from './realtime';

const HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000',
};
const bytes = new Map<string, Uint8Array<ArrayBuffer>>();

function serve(req: Request): Response {
  const url = new URL(req.url);
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith('/')) path += 'index.html';
  let file = EMBEDDED[path];
  // Single-page app: unknown paths without a file extension get the app shell.
  if (!file && !/\.[a-z0-9]+$/i.test(path)) { path = '/index.html'; file = EMBEDDED[path]; }
  if (!file) return new Response('Not found', { status: 404, headers: HEADERS });
  const etag = `"${file.etag}"`;
  const headers = { ...HEADERS, 'Content-Type': file.type, ETag: etag, 'Cache-Control': path.startsWith('/fonts/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
  if (req.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers });
  if (!bytes.has(path)) bytes.set(path, Uint8Array.from(atob(file.body), (c) => c.charCodeAt(0)));
  return new Response(req.method === 'HEAD' ? null : bytes.get(path), { headers });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(req.url);
    if (/^\/(api|oauth|hooks)\//.test(pathname)) return worker.fetch(req, { ...env, ASSETS: { fetch: async (r: any) => serve(new Request(r)) } as any });
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: HEADERS });
    return serve(req);
  },
  scheduled: worker.scheduled,
} satisfies ExportedHandler<Env>;
