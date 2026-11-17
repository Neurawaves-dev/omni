/**
 * The studio on workerd with Omni's own engine faked (the fake model and the fake voice) and the hosted engine real:
 * the Worker mints sessions through a hosted-engine adapter running on this machine (127.0.0.1), whose platform is the
 * real one. For the real run of T21d; nothing here is deployed, and nothing but the adapter on loopback is reached
 * from the Worker. The page's browser reaches the platform's call room itself.
 *
 *   AGENT_ENGINE_KEY=<the adapter's key> node scripts/dev-hosted.ts [--port 8788] [--password <p>]
 *     [--engine-url http://127.0.0.1:8790] [--minutes 2]
 *
 * The call limit is `--minutes` (default 2, `STUDIO_LIVE_MINUTES`); the price of a minute is the studio's own
 * (`STUDIO_HOSTED_USD_PER_MINUTE`, else the platform's price of the day). `STUDIO_ENGINE_CONNECT_SRC` lets the page
 * reach rooms on `livekit.cloud`; set the same variable if the adapter returns another host.
 */
import { randomToken } from '../src/auth/password.ts';
import { startLocalStudio } from './local-runtime.ts';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
};
const port = Number(opt('port', '8788'));
const origin = `http://127.0.0.1:${port}`;
const engineUrl = opt('engine-url', 'http://127.0.0.1:8790');
const engineKey = process.env.AGENT_ENGINE_KEY?.trim() ?? '';
if (engineKey === '') {
  console.log("BLOCKED: set AGENT_ENGINE_KEY to the adapter's key (the adapter and this studio share it).");
  process.exit(2);
}
const studio = await startLocalStudio({
  port,
  engineUrl,
  engineKey,
  vars: {
    STUDIO_ORIGIN: origin,
    STUDIO_LOGIN_MAX_FAILURES_PER_IP: '1000',
    STUDIO_LIVE_MINUTES: opt('minutes', '2'),
    STUDIO_ENGINE_CONNECT_SRC: process.env.STUDIO_ENGINE_CONNECT_SRC ?? 'wss://*.livekit.cloud https://*.livekit.cloud',
    ...(process.env.STUDIO_HOSTED_USD_PER_MINUTE === undefined
      ? {}
      : { STUDIO_HOSTED_USD_PER_MINUTE: process.env.STUDIO_HOSTED_USD_PER_MINUTE }),
  },
});
const given = args.indexOf('--password');
const password = given >= 0 ? (args[given + 1] ?? randomToken(15)) : randomToken(15);
await studio.addUser('judge', password);
console.log(`studio on ${origin} (hosted engine: the adapter on ${engineUrl}). Sign in as judge / ${password}`);
process.on('SIGINT', () => {
  void studio.dispose().then(() => process.exit(0));
});
