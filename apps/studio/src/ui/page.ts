/**
 * The studio page's delivery rules. The browser app (browser/, Preact) is built
 * to static files that the Worker serves through its `ASSETS` binding; this
 * file holds what the Worker adds to them: the page routes of the single-page
 * app, the Content-Security-Policy, and the cache rules. The page has no
 * inline script or style, so the policy can be strict.
 */

/** Paths that serve the app shell (index.html); the app's own router draws the page. */
export const APP_ROUTES: readonly string[] = ['/', '/live', '/studio', '/library', '/themes'];

/**
 * Whether a path is one a person could have typed into the address bar: its last segment has no file extension
 * (`/nope`, `/live/extra`). Such a path that is not one of the app's routes answers with the app shell and a 404
 * status, so the page opens instead of a bare JSON error; a missing file (`/assets/x.js`, `/favicon.ico`) is a JSON
 * 404 still.
 */
export const isPagePath = (pathname: string): boolean => !/\.[^/]*$/.test(pathname);

/**
 * `wasm-unsafe-eval` lets CanvasKit compile its WebAssembly module (no `eval` of text). Fonts, the wasm file and the
 * voice tap's worklet are same-origin files; the live lesson page draws on a canvas and plays audio from buffers.
 */
export const PAGE_CSP =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; font-src 'self'; media-src 'self' blob:; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** The page's CSP, with the hosted engine's room origins (`STUDIO_ENGINE_CONNECT_SRC`) added to connect-src. */
export function pageCsp(connect: readonly string[] = []): string {
  return connect.length === 0
    ? PAGE_CSP
    : PAGE_CSP.replace("connect-src 'self'", `connect-src 'self' ${connect.join(' ')}`);
}

/** Hashed files under /assets/ never change; everything else is revalidated (ETag) on each visit. */
export const cacheControl = (path: string): string =>
  path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
