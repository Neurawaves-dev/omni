/**
 * The studio's browser entry (Preact). It talks only to the studio's own /api
 * routes and the room the studio's session creation returns, and holds no
 * secret: the session lives in an HttpOnly cookie, and the CSRF value it echoes
 * is per session and useless without that cookie.
 */
import { render } from 'preact';
import { App } from './app.tsx';
import { bootstrap } from './session.ts';
import { startTheme } from './theme.ts';

startTheme();
void bootstrap();
const root = document.getElementById('app');
if (root !== null) render(<App />, root);
