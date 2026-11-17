/**
 * Run the studio locally on workerd with the fake model and the fake voice
 * API, bound to 127.0.0.1. It seeds two accounts (judge, and low with a tiny
 * limit) and prints the password. The fake model teaches a scripted lesson for
 * each topic of the live page in English and Arabic, and the fake voice takes
 * as long as its words. With --smoke it signs in, makes one proxied chat call
 * over real HTTP, prints both answers and exits (the local-run check). Nothing
 * leaves the machine.
 *
 * The page offers Omni's own tutor only, so the first click of "Start lesson" runs a lesson. The hosted agent needs a
 * platform that can be reached, and the mock one cannot hold a call; `--mock-hosted` adds it, for checking what the
 * page says when a call cannot connect (scripts/ui-check.ts does this for its `lesson-hosted` scenario).
 *
 *   node scripts/dev-fake.ts [--port 8788] [--smoke] [--mock-hosted] [--password <judge password>]
 */
import { randomToken } from '../src/auth/password.ts';
import { lessonReply } from './fake-lessons.ts';
import { startLocalStudio } from './local-runtime.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--port');
const port = at >= 0 ? Number(args[at + 1]) : 8788;
const origin = `http://127.0.0.1:${port}`;
// Every local request shares one address, so the per-address login limit is lifted here (the per-username limit
// stays at 5, and test/auth.test.ts covers both): repeated runs of scripts/ui-check.ts must not lock the judge out.
const studio = await startLocalStudio({
  port,
  vars: {
    STUDIO_ORIGIN: origin,
    STUDIO_LOGIN_MAX_FAILURES_PER_IP: '1000',
    // Unset, the hosted agent is not offered (/api/config says engines.hosted is false).
    ...(args.includes('--mock-hosted') ? {} : { AGENT_ENGINE_URL: '' }),
  },
});
const given = args.indexOf('--password');
const password = given >= 0 ? (args[given + 1] ?? randomToken(15)) : randomToken(15);
await studio.addUser('judge', password);
// A second account whose limit is a fraction of a cent, to see what a lesson says when the budget is spent.
await studio.addUser('low', password, { capUsd: 0.0002 });
// Lessons: the voice takes as long as its words, and the model answers with a scripted lesson for the topic.
studio.voice.paced = true;
const plainReply = studio.ai.handle.bind(studio.ai);
studio.ai.handle = async (request) => {
  const run = (await request.clone().json()) as { inputs: unknown };
  if (!JSON.stringify(run.inputs).includes('You are a live tutor')) return plainReply(request);
  studio.ai.runs.push(run as never);
  return Response.json(lessonReply(run.inputs));
};
console.log(`studio on ${origin} (fake model, fake voice). Sign in as judge / ${password}`);
console.log(`Budget check: sign in as low / ${password} (limit USD 0.0002).`);

if (args.includes('--smoke')) {
  try {
    const login = await fetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ username: 'judge', password }),
    });
    const session = (await login.json()) as { csrf: string; user: { username: string } };
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    console.log(
      `POST /api/auth/login -> ${login.status} ${login.headers.get('set-cookie')?.replace(/=[^;]+/, '=<token>')}`,
    );
    const chat = await fetch(`${origin}/api/llm/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, cookie, 'x-csrf-token': session.csrf },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Say hello.' }] }),
    });
    const body = (await chat.json()) as { model: string; choices: { message: { content: string } }[]; usage: unknown };
    console.log(
      `POST /api/llm/chat/completions -> ${chat.status} ${body.model}: ${JSON.stringify(body.choices[0]?.message.content)}`,
    );
    const budget = await fetch(`${origin}/api/budget`, { headers: { cookie } });
    console.log(`GET /api/budget -> ${budget.status} ${JSON.stringify(await budget.json())}`);
    process.exitCode = login.status === 200 && chat.status === 200 ? 0 : 1;
  } finally {
    await studio.dispose();
  }
} else {
  process.on('SIGINT', () => {
    void studio.dispose().then(() => process.exit(0));
  });
}
