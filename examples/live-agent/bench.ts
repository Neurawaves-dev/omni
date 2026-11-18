/**
 * How "live" each model is. For every model, an ACP agent (kiro-cli acp by
 * default) gets the episode's knowledge as its prime, then writes the same
 * three sections of narration with cues, as text. Measured per section: time
 * to the first text, writing speed, the share that is spoken, how many
 * times faster than the voice it writes (the realtime factor: 1 or more
 * keeps up), and how many of its cues run cleanly on a fresh live scene.
 * Real calls: the agent's own billing (Kiro credits), nothing else.
 *
 *   node examples/live-agent/bench.ts [--models a,b,c] [--out bench.json]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { acpProvider, kiroCommand, writeKiroAgent } from '@omni/acp';
import { composition, group, rect } from '@omni/core';
import { BUILTIN_ACTIONS, liveScene, MOTION_ACTIONS, parseUnits, summarize } from '@omni/live';
import { realtimeVerdict } from '@omni/llm';
import '@omni/math';
import { textReady } from '@omni/text';
import { agentKnowledge, NOISE_CANCELLING } from './knowledge.ts';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const MODELS = option(
  '--models',
  'claude-haiku-5.5,claude-sonnet-5.5,claude-opus-5.5,gpt-5.6-luna,qwen3-coder-next,deepseek-3.2,minimax-m2.5',
).split(',');
const OUT = option('--out', join(process.env.KIROCREW_SCRATCH ?? 'out', 'live-bench', 'bench.json'));
const SECTIONS = [
  'Narrate the section "Sound is a wave" now: three to four sentences with cues, as you would send to speak.',
  'Narrate the section "The trick: a mirror image" now: three to four sentences with cues.',
  'Narrate the section "The race against time" now: three to four sentences with cues.',
];
await textReady();
const actions = { ...BUILTIN_ACTIONS, ...MOTION_ACTIONS };
const base = () =>
  composition({
    id: 'bench',
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 1,
    children: [
      rect({ id: 'bg', x: 960, y: 540, width: 1920, height: 1080, fill: '#05070d' }),
      group({ id: 'stage', children: [] }),
    ],
  });
const THEME = {
  accent: '#22d3ee',
  anti: '#f472b6',
  sum: '#fbbf24',
  text: '#f1f5f9',
  muted: '#7c8aa5',
  good: '#4ade80',
};
const knowledge = agentKnowledge({
  actions,
  summary: summarize(liveScene({ base: base() }), 0),
  theme: THEME,
  subject: NOISE_CANCELLING,
  minutes: 2.5,
}).replace(
  /## Your tools[\s\S]*?## The cue language/,
  '## How you answer\nYou are asked for one section at a time. Answer with the narration and its cues only, exactly what you would pass to speak.\n\n## The cue language',
);

/** Run a reply's cues on a fresh scene, in order, a second apart: how many work. */
function cueCheck(reply: string): { cues: number; ok: number; problems: string[] } {
  const scene = liveScene({ base: base(), theme: THEME });
  let t = 0.5;
  let cues = 0;
  let ok = 0;
  const problems: string[] = [];
  for (const unit of parseUnits(reply)) {
    if (unit.error !== null) problems.push(unit.error.message.slice(0, 120));
    for (const cue of unit.cues) {
      if (cue.kind !== 'cue') continue;
      cues++;
      const action = actions[cue.verb];
      try {
        if (action === undefined) throw new Error(`unknown verb ${cue.verb}`);
        for (const m of action.run({ scene, at: t, end: t, span: false, args: cue.args })) scene.apply(m);
        ok++;
      } catch (error) {
        problems.push(`{${cue.verb}} ${(error as Error).message.slice(0, 100)}`);
      }
      t += 1;
    }
  }
  return { cues, ok, problems };
}

const spokenShare = (reply: string) => {
  const spoken = reply
    .replace(/\{[^}]*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim().length;
  return reply.length === 0 ? 0 : spoken / reply.length;
};

const results: Record<string, unknown>[] = [];
mkdirSync(join(OUT, '..'), { recursive: true });
for (const model of MODELS) {
  const cwd = join(OUT, '..', `agent-${model}`);
  mkdirSync(cwd, { recursive: true });
  writeKiroAgent(cwd, { name: 'omni-bench', prompt: knowledge });
  const provider = acpProvider({ command: kiroCommand({ agent: 'omni-bench', model }), cwd });
  const row: Record<string, unknown> = { model };
  try {
    const w0 = performance.now();
    await provider.warm();
    row.warmMs = Math.round(performance.now() - w0);
    const sections = [];
    for (const prompt of SECTIONS) {
      const t0 = performance.now();
      let first = -1;
      let reply = '';
      for await (const ev of provider.stream({ model, messages: [{ role: 'user', content: prompt }] })) {
        if (ev.type === 'text') {
          if (first < 0) first = performance.now() - t0;
          reply += ev.text;
        }
      }
      const totalMs = performance.now() - t0;
      const cps = reply.length / (totalMs / 1000);
      const share = spokenShare(reply);
      const check = cueCheck(reply);
      const verdict = realtimeVerdict({ firstTextSeconds: first / 1000, charsPerSecond: cps, spokenShare: share });
      sections.push({
        firstTextMs: Math.round(first),
        totalMs: Math.round(totalMs),
        chars: reply.length,
        charsPerSecond: Math.round(cps),
        spokenShare: Number(share.toFixed(2)),
        realtimeFactor: verdict.factor,
        cues: check.cues,
        cuesOk: check.ok,
        problems: check.problems.slice(0, 4),
        reply,
      });
      process.stdout.write(
        `${model.padEnd(18)} first ${String(Math.round(first)).padStart(5)} ms  total ${String(Math.round(totalMs)).padStart(5)} ms  ${String(Math.round(cps)).padStart(4)} ch/s  x${verdict.factor}  cues ${check.ok}/${check.cues}\n`,
      );
    }
    row.sections = sections;
    row.credits = provider.metering.units.credit ?? null;
  } catch (error) {
    row.error = (error as Error).message.slice(0, 300);
    process.stdout.write(`${model}: ${row.error}\n`);
  } finally {
    await Promise.race([provider.close(), new Promise((r) => setTimeout(r, 4000))]);
  }
  results.push(row);
  writeFileSync(OUT, `${JSON.stringify({ date: new Date().toISOString(), results }, null, 2)}\n`);
}
process.stdout.write(`wrote ${OUT}\n`);
process.exit(0);
