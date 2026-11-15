/**
 * The minimal page the Worker serves until the studio UI (T23): a sign-in
 * form, the signed-in user's budget, and sign-out. Its script is the browser
 * bundle built from browser/main.ts, which the bundle guard scans. The page
 * has no inline script or style, so the CSP can be strict.
 */
export const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Omni studio</title>
<link rel="stylesheet" href="/app.css">
<script type="module" src="/app.js"></script>
</head>
<body>
<main>
<h1>Omni studio</h1>
<form id="login" hidden>
<label for="username">Username</label>
<input id="username" name="username" autocomplete="username" required>
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button>
</form>
<section id="account" hidden>
<p id="who"></p>
<p id="budget"></p>
<button id="logout" type="button">Sign out</button>
<button id="hosted-start" type="button">Start a hosted lesson</button>
<button id="hosted-stop" type="button" hidden>End the lesson</button>
<pre id="lesson-log" aria-live="polite"></pre>
</section>
<p id="status" role="status" aria-live="polite"></p>
</main>
</body>
</html>
`;

export const PAGE_CSS = `:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}
main{max-width:28rem;margin:4rem auto;padding:0 1rem}
form{display:grid;gap:.5rem}
input,button{font:inherit;padding:.5rem .75rem}
button{cursor:pointer}
pre{white-space:pre-wrap;max-height:20rem;overflow:auto}
:focus-visible{outline:3px solid currentColor;outline-offset:2px}
`;

export const PAGE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** The page's CSP, with the hosted engine's room origins (`STUDIO_ENGINE_CONNECT_SRC`) added to connect-src. */
export function pageCsp(connect: readonly string[] = []): string {
  return connect.length === 0
    ? PAGE_CSP
    : PAGE_CSP.replace("connect-src 'self'", `connect-src 'self' ${connect.join(' ')}`);
}
