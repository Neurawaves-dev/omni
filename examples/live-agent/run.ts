/**
 * Record a live episode made by an agent. A coding agent over ACP (Claude
 * Haiku 5.5 by default) gets the episode's knowledge before the first message
 * and three tools (speak, look, listen). On "Go" it narrates and
 * invents every visual as it speaks; Omni's engine voices each sentence and
 * fires each cue on its word, in real time. A scripted viewer interrupts
 * once with a spoken question, which is transcribed and handed to the agent.
 * The session is then written as a JSON scene (`omni render` reads it), its
 * voice and viewer tracks, and a log with every step's session time.
 *
 *   node examples/live-agent/run.ts --voice-provider module:<path> [--model claude-haiku-5.5]
 *     [--voice <tutor voice id>] [--agent-cmd "<any ACP harness command>"] [--asr stream|file]
 *     [--minutes 2.5] [--viewer-after 70] [--out <dir>] [--max-seconds 330]
 *
 * Real calls: the agent's (its own billing) and speech plus the viewer's
 * transcription through the voice provider (its realtime model when it has
 * one). Nothing listens beyond 127.0.0.1.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AcpClient, allowTools, kiroCommand, meteringOf, writeKiroAgent } from '@omni/acp';
import { decodeWav, encodeWav } from '@omni/audio';
import { composition, group, parse, path, rect } from '@omni/core';
import { compileRecording, summarize } from '@omni/live';
import '@omni/math';
import { printScene, sceneText } from '@omni/scene';
import { loadProvider } from '@omni/speech/node';
import { textReady } from '@omni/text';
import '@omni/themes';
import { agentKnowledge, NOISE_CANCELLING } from './knowledge.ts';
import { LiveAgentSession, type LogEvent } from './session.ts';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(option('--out', join(process.env.KIROCREW_SCRATCH ?? join(HERE, '../../out'), 'live-agent')));
const MODEL = option('--model', 'claude-haiku-5.5');
const EFFORT = option('--effort', '');
const MINUTES = Number(option('--minutes', '2.5'));
const VIEWER_AFTER = Number(option('--viewer-after', '70'));
const MAX_SECONDS = Number(option('--max-seconds', '330'));
const VOICE_PROVIDER = option('--voice-provider', process.env.OMNI_VOICE_PROVIDER ?? '');
const VIEWER_VOICE = option('--viewer-voice', 'cbc3add1f54546e6a4a1964bacb8b122');
/** The tutor's voice: "explainer", a middle-aged male narration voice (the owner's pick), distinct from the viewer. */
const TUTOR_VOICE = option('--voice', 'be01ea92181349ea8a9d9036208389fb');
/** "stream" (default): the viewer's question goes to the provider's realtime model as it is spoken. "file": one transcription after it. */
const ASR = option('--asr', 'stream');
/**
 * Any ACP harness, as a command line ("kiro-cli acp", "opencode acp", "npx @agentclientprotocol/claude-agent-acp",
 * ...). Plain ACP: the tools go in `session/new` as an MCP server and the knowledge is the first prompt. Without
 * it, the runner uses Kiro (kiro-cli acp) with a local agent config that carries the knowledge as its standing prompt.
 */
const AGENT_CMD = option('--agent-cmd', '');
const VIEWER_TEXT = option('--viewer-text', 'Wait, so why can I still hear people talking?');
mkdirSync(OUT, { recursive: true });
const write = (line: string) => process.stdout.write(`${line}\n`);

// ---- the canvas ------------------------------------------------------------------------------------------------
export const THEME = {
  accent: '#22d3ee',
  anti: '#f472b6',
  sum: '#fbbf24',
  text: '#f1f5f9',
  muted: '#7c8aa5',
  good: '#4ade80',
};
const W = 1920;
const H = 1080;
const gridLines: string[] = [];
for (let x = 160; x < W; x += 160) gridLines.push(`M ${x} 0 L ${x} ${H}`);
for (let y = 180; y < H; y += 180) gridLines.push(`M 0 ${y} L ${W} ${y}`);
const base = composition({
  id: 'live-episode',
  width: W,
  height: H,
  fps: 30,
  duration: 1,
  theme: { id: 'noir' },
  children: [
    rect({
      id: 'bg',
      x: W / 2,
      y: H / 2,
      width: W,
      height: H,
      fill: {
        type: 'radial',
        center: [0, -120],
        radius: 1250,
        stops: [
          { offset: 0, color: '#111a2e' },
          { offset: 0.55, color: '#080c17' },
          { offset: 1, color: '#04060b' },
        ],
      },
    }),
    path({ id: 'grid', d: gridLines.join(' '), stroke: '#1a2338', strokeWidth: 1, opacity: 0.55 }),
    group({ id: 'stage', children: [] }),
  ],
});

await textReady();

// ---- speech -----------------------------------------------------------------------------------------------------
if (VOICE_PROVIDER === '')
  throw new Error('Give --voice-provider (or OMNI_VOICE_PROVIDER): neurawaves or module:<path>.');
const loaded = await loadProvider(VOICE_PROVIDER, {
  options: { model: 'expressive', format: 'wav', reason: `live agent episode ${NOISE_CANCELLING.id}` },
});
/** Retry a speech call that never reached the upstream (a dropped connection), twice, before giving up. */
const retry =
  <A extends unknown[], R>(fn: (...a: A) => Promise<R>) =>
  async (...a: A): Promise<R> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(...a);
      } catch (error) {
        const code = (error as { details?: { code?: string } }).details?.code;
        if (attempt >= 2 || code !== 'network_error') throw error;
        write(`speech: network error, retry ${attempt + 1}`);
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
  };
const speech = {
  ...loaded,
  synthesize: retry(loaded.synthesize.bind(loaded)),
  ...(loaded.transcribe === undefined ? {} : { transcribe: retry(loaded.transcribe.bind(loaded)) }),
} as typeof loaded;
write('synthesizing the viewer question');
const viewerSynth = await speech.synthesize({ text: VIEWER_TEXT, lang: 'en', voice: VIEWER_VOICE });
const viewerAudio = decodeWav(viewerSynth.bytes);

// ---- the session ------------------------------------------------------------------------------------------------
const logFile = join(OUT, 'events.jsonl');
writeFileSync(logFile, '');
const lines: string[] = [];
const session = new LiveAgentSession({
  base,
  theme: THEME,
  speech,
  speechModel: 'expressive',
  voice: TUTOR_VOICE,
  viewer: { after: VIEWER_AFTER, audio: viewerAudio, script: VIEWER_TEXT },
  streamingAsr: ASR !== 'file',
  asrTerms: ['noise-cancelling', 'anti-noise'],
  log: (e: LogEvent) => {
    lines.push(JSON.stringify(e));
    appendFileSync(logFile, `${JSON.stringify(e)}\n`);
    if (
      [
        'speak',
        'interrupt',
        'viewer-start',
        'asr',
        'asr-open',
        'asr-failed',
        'first-word',
        'tool-error',
        'agent-text',
        'go',
      ].includes(e.kind)
    ) {
      write(`${e.t.toFixed(2).padStart(7)} ${e.kind} ${JSON.stringify(e).slice(0, 220)}`);
    }
  },
});
const control = await session.serve();

const agentDir = join(OUT, 'agent');
mkdirSync(agentDir, { recursive: true });
const knowledge = agentKnowledge({
  actions: session.actions,
  summary: summarize(session.scene, 0),
  theme: THEME,
  subject: NOISE_CANCELLING,
  minutes: MINUTES,
});
writeFileSync(join(OUT, 'knowledge.md'), knowledge);
const omniLive = {
  command: process.execPath,
  args: [join(HERE, 'mcp.ts')],
  env: { OMNI_LIVE_URL: control.url, OMNI_LIVE_TOKEN: session.token },
};
const plain = AGENT_CMD !== '';
if (!plain) {
  writeKiroAgent(agentDir, {
    name: 'omni-live',
    description: 'Omni live episode host',
    prompt: knowledge,
    mcpServers: { 'omni-live': omniLive },
    tools: ['@omni-live'],
    allowedTools: ['@omni-live'],
  });
}

const credits: number[] = [];
const agent = new AcpClient({
  command: plain
    ? AGENT_CMD.split(/\s+/).filter(Boolean)
    : [...kiroCommand({ agent: 'omni-live', model: MODEL }), ...(EFFORT === '' ? [] : ['--effort', EFFORT])],
  cwd: agentDir,
  permission: allowTools(['speak', 'look', 'listen', 'omni-live']),
  onExtension: (e) => {
    for (const m of meteringOf(e)) credits.push(m.value);
  },
});
const wall0 = performance.now();
await agent.start();
const { sessionId } = await agent.newSession(
  plain
    ? {
        mcpServers: [
          {
            name: 'omni-live',
            command: omniLive.command,
            args: omniLive.args,
            env: Object.entries(omniLive.env).map(([name, value]) => ({ name, value })),
          },
        ],
      }
    : {},
);
if (plain) {
  // Plain ACP has no standing prompt, so the knowledge is the session's first turn.
  for await (const _ of agent.prompt(sessionId, `${knowledge}\n\nReply with the single word: ready. Wait for "Go."`)) {
    // The answer to the prime is not needed.
  }
}
const warmMs = Math.round(performance.now() - wall0);
write(`agent ready in ${warmMs} ms (${plain ? AGENT_CMD : MODEL})`);

await session.engine.start();
session.log('go', { model: MODEL, warmMs });
const timer = setTimeout(() => {
  write('time limit: cancelling the agent turn');
  agent.cancel(sessionId);
}, MAX_SECONDS * 1000);
let agentText = '';
let stop = 'unknown';
try {
  const turn = agent.prompt(sessionId, 'Go.');
  while (true) {
    const step = await turn.next();
    if (step.done === true) {
      stop = step.value;
      break;
    }
    const u = step.value;
    if (u.kind === 'text') agentText += u.text;
    else if (u.kind === 'tool_call') session.log('agent-tool', { title: u.title, status: u.status });
    else if (u.kind === 'thought') session.log('agent-thought', { chars: u.text.length });
    else if (u.kind === 'tool_update' && u.status === 'failed') session.log('agent-tool-failed', { id: u.id });
  }
} finally {
  clearTimeout(timer);
}
session.log('agent-text', { text: agentText.slice(0, 400), stop });
const within = <T>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([
    p,
    new Promise<void>((r) =>
      setTimeout(() => {
        write(`${what}: gave up after ${ms} ms`);
        r();
      }, ms),
    ),
  ]);
await within(session.finish(), 40_000, 'finish');
await within(agent.close(), 5000, 'agent close');
await within(control.close(), 2000, 'control close');

// ---- write the recording ---------------------------------------------------------------------------------------
const recording = session.engine.recording();
const compiled = compileRecording(recording, { id: 'live-episode', tail: 1 });
const irText = JSON.stringify(compiled.composition);
writeFileSync(join(OUT, 'session.ir.json'), `${irText}\n`);
writeFileSync(join(OUT, 'session.json'), sceneText(printScene(parse(irText))));
if (compiled.voice !== null) writeFileSync(join(OUT, 'voice.wav'), encodeWav(compiled.voice, { format: 's16' }));
writeFileSync(join(OUT, 'viewer.wav'), encodeWav(viewerAudio, { format: 's16' }));
const words = recording.segments.flatMap((s) =>
  (s.words ?? []).filter((w) => s.cut === null || w.start < s.cut).map((w) => ({ ...w, turn: s.turn })),
);
writeFileSync(join(OUT, 'words.json'), `${JSON.stringify(words)}\n`);
const summary = {
  date: new Date().toISOString(),
  model: MODEL,
  agentWarmMs: warmMs,
  stop,
  duration: compiled.duration,
  viewerStart: session.viewerStart,
  tutorVoice: TUTOR_VOICE,
  asr: session.events.find((e) => e.kind === 'asr')?.mode ?? null,
  credits: credits.reduce((a, b) => a + b, 0),
  creditTurns: credits.length,
  turns: session.metrics,
  cues: {
    fired: session.events.filter((e) => e.kind === 'cue' && e.status === 'fired').length,
    dropped: session.events.filter((e) => e.kind === 'cue' && e.status === 'dropped').length,
  },
};
writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
write(JSON.stringify({ ...summary, turns: summary.turns.length }, null, 2));
write(`wrote ${OUT}`);
process.exit(0);
