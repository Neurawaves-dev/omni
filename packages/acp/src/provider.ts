/**
 * An ACP agent as an @omni/llm provider: Omni's live engine, the CLI and the
 * OpenAI-compatible server can then use a coding agent (Kiro, or any agent
 * that speaks ACP) as their model, with the agent's own login and billing.
 *
 * One agent process and one session serve every request, so the agent keeps
 * its context between turns. `warm()` starts the process, opens the session
 * and sends `prime` (the knowledge the agent needs) before the first request,
 * so the first real turn starts at once. Each request sends only what the
 * session has not seen: the system prompt when it changed, then the newest
 * user message. Tokens are not reported by ACP; vendor metering (Kiro's
 * credits) is summed in `metering`.
 */
import { defineProvider, type LlmProvider, type LlmRequest, type Message, TEXT_ONLY } from '@omni/llm';
import { AcpClient, type AcpExtension, type McpServerConfig, type PermissionPolicy } from './client.ts';
import { acpError } from './errors.ts';

export type AcpProviderOptions = {
  /** The agent's command line, for example ["kiro-cli", "acp", "--model", "claude-haiku-5.5"]. */
  command: readonly string[];
  cwd: string;
  env?: Readonly<Record<string, string | undefined>>;
  /** Provider id in results and errors. Default "acp". */
  id?: string;
  /** Knowledge sent once, when the session opens, before any request. */
  prime?: string;
  /** Default: refuse every tool call, so the agent answers in text. */
  permission?: PermissionPolicy;
  mcpServers?: McpServerConfig[];
  onExtension?: (event: AcpExtension) => void;
  onStderr?: (line: string) => void;
  startTimeout?: number;
};

export type AcpMetering = {
  /** Vendor units summed over turns, by unit name (Kiro reports "credit"). */
  units: Record<string, number>;
  turns: number;
};

export type AcpProvider = LlmProvider & {
  /** Start the agent, open the session and send the prime. Requests call it too. */
  warm(): Promise<void>;
  close(): Promise<void>;
  readonly sessionId: string | null;
  readonly metering: AcpMetering;
};

const TEXT_RULE =
  'You are used as a text model through a protocol bridge. Answer every message with the reply text only: no tools, no files, no markdown fences, no preamble.';

function contentText(message: Message): string {
  const c = message.content as unknown;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c
      .map((p) =>
        typeof p === 'object' && p !== null && (p as { type?: string }).type === 'text'
          ? String((p as { text?: string }).text ?? '')
          : '',
      )
      .join('');
  }
  return '';
}

/** Read Kiro-style metering from a vendor notification. */
export function meteringOf(event: AcpExtension): { unit: string; value: number }[] {
  const params = event.params as { meteringUsage?: { value?: unknown; unit?: unknown }[] } | null;
  const rows = Array.isArray(params?.meteringUsage) ? params.meteringUsage : [];
  return rows
    .filter((r) => typeof r.value === 'number' && Number.isFinite(r.value))
    .map((r) => ({ unit: String(r.unit ?? 'unit'), value: r.value as number }));
}

export function acpProvider(options: AcpProviderOptions): AcpProvider {
  if (options.command.length === 0) throw acpError('OMNI_ACP_BAD_OPTIONS', 'acpProvider needs `command`.');
  const id = options.id ?? 'acp';
  const metering: AcpMetering = { units: {}, turns: 0 };
  const client = new AcpClient({
    command: options.command,
    cwd: options.cwd,
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.permission === undefined ? {} : { permission: options.permission }),
    ...(options.onStderr === undefined ? {} : { onStderr: options.onStderr }),
    ...(options.startTimeout === undefined ? {} : { startTimeout: options.startTimeout }),
    onExtension: (event) => {
      const rows = meteringOf(event);
      if (rows.length > 0) metering.turns++;
      for (const r of rows) metering.units[r.unit] = (metering.units[r.unit] ?? 0) + r.value;
      options.onExtension?.(event);
    },
  });
  let sessionId: string | null = null;
  let warming: Promise<void> | null = null;
  let lastSystem: string | undefined;
  let seen = 0;
  /** One prompt at a time: ACP sessions run one turn at once. */
  let chain: Promise<unknown> = Promise.resolve();

  const warm = () => {
    warming ??= (async () => {
      await client.start();
      const session = await client.newSession({ mcpServers: options.mcpServers ?? [] });
      sessionId = session.sessionId;
      const prime = [TEXT_RULE, options.prime].filter((s) => s !== undefined && s !== '').join('\n\n');
      for await (const _ of client.prompt(sessionId, `${prime}\n\nReply with the single word: ready`)) {
        // The answer to the prime is not needed.
      }
    })();
    return warming;
  };

  /** What the session has not seen yet, as one prompt. */
  function promptFor(request: LlmRequest): string {
    const messages: Message[] =
      request.messages !== undefined
        ? [...request.messages]
        : typeof request.input === 'string'
          ? [{ role: 'user', content: request.input }]
          : [...(request.input ?? [])];
    const parts: string[] = [];
    if (request.system !== undefined && request.system !== lastSystem) {
      parts.push(`<context>\n${request.system}\n</context>`);
      lastSystem = request.system;
    }
    // A shorter history than before means the caller dropped old turns: only the newest message is new.
    const fresh = messages.length > seen ? messages.slice(seen) : messages.slice(-1);
    seen = messages.length + 1;
    const earlier = fresh.slice(0, -1).map((m) => `${m.role === 'assistant' ? 'you' : 'them'}: ${contentText(m)}`);
    if (earlier.length > 0) parts.push(`Earlier in this conversation:\n${earlier.join('\n')}`);
    const last = fresh[fresh.length - 1];
    if (last !== undefined) parts.push(contentText(last));
    return parts.join('\n\n');
  }

  const provider = defineProvider({
    id,
    family: id,
    capabilities: () => TEXT_ONLY,
    secrets: [],
    run: (request, { signal }) =>
      (async function* () {
        await warm();
        const text = promptFor(request as unknown as LlmRequest);
        let release: () => void = () => {};
        const turn = new Promise<void>((r) => {
          release = r;
        });
        const previous = chain;
        chain = previous.then(() => turn);
        await previous;
        try {
          for await (const update of client.prompt(sessionId as string, text, signal)) {
            if (update.kind === 'text' && update.text !== '') yield { type: 'text' as const, text: update.text };
          }
          yield { type: 'finish' as const, reason: 'stop' as const };
        } finally {
          release();
        }
      })(),
  });

  return {
    ...provider,
    warm,
    close: () => client.close(),
    get sessionId() {
      return sessionId;
    },
    metering,
  };
}
