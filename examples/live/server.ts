/**
 * The live demo's dev server, on 127.0.0.1 only. It bundles the page and
 * serves it with CanvasKit, the fonts and the demo media. When this process's
 * environment has credentials it also serves the two routes the page's real
 * mode calls, so keys stay on the server:
 *
 * - POST /llm/chat/completions: @omni/llm's chat-completions handler over the
 *   first configured provider: OMNI_LIVE_LLM_URL (any OpenAI-compatible
 *   endpoint, with OMNI_LIVE_LLM_KEY and OMNI_LIVE_LLM_MODEL), else
 *   CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Muse Ember at minimal
 *   effort), else OPENROUTER_API_KEY, else ANTHROPIC_API_KEY.
 * - /voice/speech, /voice/transcribe, /voice/voices: @omni/live's speech
 *   handler over @omni/speech/node's provider hook (OMNI_VOICE_PROVIDER, for
 *   example module:/abs/path/provider.ts, else the Neurawaves adapter with
 *   NEURAWAVES_API_KEY).
 *
 *   node examples/live/server.ts [--port 8787]
 *
 * Then open http://127.0.0.1:8787/ and press Start. Without credentials the
 * page runs offline on the scripted model and fake speech.
 */
import { copyFileSync, createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createSpeechHandler, type SpeechHandler } from '@omni/live';
import {
  anthropic,
  cloudflareRest,
  createChatCompletionsHandler,
  type Effort,
  type LlmProvider,
  openaiCompatible,
  openrouter,
} from '@omni/llm';
import { bundle, resolveMount } from '@omni/parity';
import type { SpeechProvider } from '@omni/speech/core';

const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1] ?? 8787) || 8787;
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const OUT = join(ROOT, 'out/live-server');
const env = process.env;
const log = (line: string) => process.stdout.write(`${line}\n`);

function chooseModel(): { provider: LlmProvider; model: string; effort?: Effort; name: string } | null {
  if (env.OMNI_LIVE_LLM_URL) {
    return {
      provider: openaiCompatible({
        baseUrl: env.OMNI_LIVE_LLM_URL,
        ...(env.OMNI_LIVE_LLM_KEY ? { apiKey: env.OMNI_LIVE_LLM_KEY } : {}),
        prices: 'free',
      }),
      model: env.OMNI_LIVE_LLM_MODEL ?? 'default',
      name: 'OpenAI-compatible endpoint',
    };
  }
  if (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN) {
    return {
      provider: cloudflareRest({ accountId: env.CLOUDFLARE_ACCOUNT_ID, apiToken: env.CLOUDFLARE_API_TOKEN }),
      model: 'meta/muse-ember-1.0',
      effort: 'minimal',
      name: 'Cloudflare Workers AI (Muse Ember)',
    };
  }
  if (env.OPENROUTER_API_KEY) {
    return {
      provider: openrouter({ apiKey: env.OPENROUTER_API_KEY }),
      model: env.OMNI_LIVE_LLM_MODEL ?? 'meta/muse-ember',
      name: 'OpenRouter',
    };
  }
  if (env.ANTHROPIC_API_KEY) {
    return {
      provider: anthropic({ apiKey: env.ANTHROPIC_API_KEY }),
      model: 'claude-haiku-5-5',
      effort: 'low',
      name: 'Anthropic',
    };
  }
  return null;
}

const model = chooseModel();
const llmHandler =
  model === null
    ? null
    : createChatCompletionsHandler(
        model.provider,
        { beforeCall: (ctx) => ({ ...ctx.request, ...(model.effort === undefined ? {} : { effort: model.effort }) }) },
        { model: model.model },
      );
let voiceHandler: SpeechHandler | null = null;
try {
  // @omni/speech/node is Node-typed; this file is checked with DOM types for @omni/live, so load it untyped.
  const speechNode = '@omni/speech/node';
  const { loadProvider } = (await import(speechNode)) as {
    loadProvider(spec?: string, options?: { log?: (line: string) => void }): Promise<SpeechProvider>;
  };
  voiceHandler = createSpeechHandler(await loadProvider(undefined, { log: (line) => log(`voice: ${line}`) }));
} catch (error) {
  log(`voice: not configured (${(error as { code?: string }).code ?? (error as Error).message})`);
}
log(`model: ${model === null ? 'not configured' : `${model.name}, ${model.model}`}`);
log(`voice: ${voiceHandler === null ? 'offline only' : 'configured'}`);

const built = await bundle({ entries: { page: join(HERE, 'page.ts') }, outDir: join(OUT, 'bundle') });
copyFileSync(join(HERE, 'index.html'), join(OUT, 'bundle/index.html'));
log(`bundled ${built.files.length} files`);

const canvasKitDir = dirname(
  createRequire(createRequire(import.meta.url).resolve('@omni/render/package.json')).resolve('canvaskit-wasm/full'),
);
const mounts = [
  { prefix: '/', dir: join(OUT, 'bundle') },
  { prefix: '/canvaskit/', dir: canvasKitDir },
  { prefix: '/fonts/', dir: join(ROOT, 'packages/text/fonts') },
  { prefix: '/media/', dir: join(ROOT, 'examples/spine/assets') },
];
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.map': 'application/json',
};

/** Hand a Node request to a fetch handler and stream its Response back. */
async function viaFetch(handler: (r: Request) => Promise<Response>, req: IncomingMessage, res: ServerResponse) {
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const body =
    req.method === 'GET' || req.method === 'HEAD' ? undefined : (Readable.toWeb(req) as ReadableStream<Uint8Array>);
  const request = new Request(`http://127.0.0.1:${port}${req.url ?? '/'}`, {
    method: req.method ?? 'GET',
    headers: req.headers as Record<string, string>,
    signal: controller.signal,
    ...(body === undefined ? {} : { body, duplex: 'half' }),
  } as RequestInit);
  const response = await handler(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body === null) return void res.end();
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
  res.end();
}

const server = createServer((req, res) => {
  const url = req.url ?? '/';
  const fail = (status: number, message: string): void => {
    res.writeHead(status, { 'content-type': 'text/plain' }).end(message);
  };
  if (url === '/config.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return void res.end(
      JSON.stringify({ llm: model === null ? null : { model: model.model }, voice: voiceHandler !== null }),
    );
  }
  if (url.startsWith('/llm/')) {
    if (llmHandler === null) return fail(503, 'No model is configured on this server.');
    return void viaFetch(llmHandler, req, res).catch((e) => fail(500, String((e as Error).message)));
  }
  if (url.startsWith('/voice/')) {
    if (voiceHandler === null) return fail(503, 'No voice is configured on this server.');
    return void viaFetch(voiceHandler, req, res).catch((e) => fail(500, String((e as Error).message)));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'GET only');
  let file = resolveMount(mounts, url);
  if (file === null) return fail(404, 'not found');
  try {
    if (statSync(file).isDirectory()) file = join(file, 'index.html');
    const size = statSync(file).size;
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-length': String(size),
      'cache-control': 'no-store',
    });
    createReadStream(file).pipe(res);
  } catch {
    fail(404, 'not found');
  }
});
server.listen(port, '127.0.0.1', () => log(`live demo on http://127.0.0.1:${port}/`));
