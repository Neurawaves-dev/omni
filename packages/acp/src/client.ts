/**
 * A client for the Agent Client Protocol (ACP): JSON-RPC 2.0 over the stdio
 * of an agent process (one JSON message per line). It starts the agent,
 * runs `initialize` and `session/new`, sends `session/prompt` and streams
 * the agent's `session/update` notifications (message and thought chunks,
 * tool calls and their updates), answers permission requests through a
 * policy you give, and cancels with `session/cancel`. Any ACP agent works:
 * `kiro-cli acp`, and other CLIs that speak the protocol. Node only.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { acpError } from './errors.ts';

export type AcpUpdate =
  | { kind: 'text'; text: string }
  | { kind: 'thought'; text: string }
  | { kind: 'tool_call'; id: string; title: string; status: string; input?: unknown }
  | { kind: 'tool_update'; id: string; status: string; output?: unknown }
  | { kind: 'other'; type: string; value: unknown };

/** Vendor notifications outside the spec (for example metering), passed through as they come. */
export type AcpExtension = { method: string; params: unknown };

export type PermissionRequest = {
  sessionId: string;
  toolCall: { toolCallId?: string; title?: string; kind?: string; rawInput?: unknown };
  options: { optionId: string; name?: string; kind?: string }[];
};

/** Return an optionId to choose, or null to cancel the tool call. */
export type PermissionPolicy = (request: PermissionRequest) => string | null;

export type McpServerConfig = {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
};

export type AcpClientOptions = {
  /** The agent's command line, for example ["kiro-cli", "acp", "--model", "claude-haiku-5.5"]. */
  command: readonly string[];
  /** Working directory of the agent and its sessions. */
  cwd: string;
  env?: Readonly<Record<string, string | undefined>>;
  /** Default: refuse every tool call. */
  permission?: PermissionPolicy;
  /** Called with each vendor notification (methods that start with "_"). */
  onExtension?: (event: AcpExtension) => void;
  /** Called with the agent's stderr, line by line. Default: dropped. */
  onStderr?: (line: string) => void;
  /** Milliseconds to wait for `initialize` and `session/new`. Default 60000. */
  startTimeout?: number;
};

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; method: string };

/** Choose the first "allow once" option, else the first allow option. */
export function allowOnce(request: PermissionRequest): string | null {
  const allow =
    request.options.find((o) => o.kind === 'allow_once') ?? request.options.find((o) => o.kind?.startsWith('allow'));
  return allow?.optionId ?? null;
}

/** Allow tool calls whose title or input names one of these tools; refuse everything else. */
export function allowTools(names: readonly string[]): PermissionPolicy {
  return (request) => {
    const blob = JSON.stringify(request.toolCall ?? {});
    return names.some((n) => blob.includes(n)) ? allowOnce(request) : null;
  };
}

export class AcpClient {
  readonly #options: AcpClientOptions;
  readonly #pending = new Map<number, Pending>();
  readonly #listeners = new Map<string, Set<(update: AcpUpdate) => void>>();
  #child: ChildProcess | null = null;
  #nextId = 1;
  #closed = false;
  #exit: Promise<void> | null = null;
  /** What `initialize` returned. */
  agent: Record<string, unknown> = {};

  constructor(options: AcpClientOptions) {
    if (options.command.length === 0) throw acpError('OMNI_ACP_BAD_OPTIONS', 'AcpClient needs a command.');
    this.#options = options;
  }

  get running(): boolean {
    return this.#child !== null && !this.#closed;
  }

  /** Start the agent and run `initialize`. */
  async start(): Promise<void> {
    if (this.#child !== null) return;
    const [cmd, ...args] = this.#options.command as [string, ...string[]];
    const env = { ...process.env, ...this.#options.env } as NodeJS.ProcessEnv;
    const child = spawn(cmd, args, { cwd: this.#options.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.#child = child;
    this.#exit = new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        this.#closed = true;
        const reason = `The agent exited (${signal ?? `code ${code}`}).`;
        for (const p of this.#pending.values()) p.reject(acpError('OMNI_ACP_EXITED', `${p.method}: ${reason}`));
        this.#pending.clear();
        resolve();
      });
    });
    child.once('error', (error) => {
      this.#closed = true;
      for (const p of this.#pending.values()) {
        p.reject(acpError('OMNI_ACP_EXITED', `Could not start ${cmd}: ${error.message}`, { cause: error }));
      }
      this.#pending.clear();
    });
    createInterface({ input: child.stdout as NodeJS.ReadableStream }).on('line', (line) => this.#onLine(line));
    if (child.stderr !== null) {
      createInterface({ input: child.stderr }).on('line', (line) => this.#options.onStderr?.(line));
    }
    this.agent = (await this.#request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'omni', version: '0.0.0' },
      },
      this.#options.startTimeout ?? 60_000,
    )) as Record<string, unknown>;
  }

  /** A new session; `mcpServers` are started by the agent for this session. */
  async newSession(options: { mcpServers?: McpServerConfig[] } = {}): Promise<{ sessionId: string; raw: unknown }> {
    const result = (await this.#request(
      'session/new',
      { cwd: this.#options.cwd, mcpServers: options.mcpServers ?? [] },
      this.#options.startTimeout ?? 60_000,
    )) as { sessionId?: unknown };
    if (typeof result?.sessionId !== 'string') {
      throw acpError('OMNI_ACP_PROTOCOL', 'session/new returned no sessionId.', { details: { result } });
    }
    return { sessionId: result.sessionId, raw: result };
  }

  /**
   * Send a prompt and stream its updates. The generator ends with the turn
   * (its return value is the stop reason). Breaking out early cancels it.
   */
  async *prompt(sessionId: string, text: string, signal?: AbortSignal): AsyncGenerator<AcpUpdate, string, undefined> {
    const queue: AcpUpdate[] = [];
    let wake: (() => void) | null = null;
    let done: { stop: string } | { error: Error } | null = null;
    const notify = () => {
      const w = wake;
      wake = null;
      w?.();
    };
    const off = this.#subscribe(sessionId, (u) => {
      queue.push(u);
      notify();
    });
    const onAbort = () => this.cancel(sessionId);
    signal?.addEventListener('abort', onAbort, { once: true });
    this.#request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }).then(
      (r) => {
        done = { stop: String((r as { stopReason?: unknown })?.stopReason ?? 'end_turn') };
        notify();
      },
      (error: Error) => {
        done = { error };
        notify();
      },
    );
    let finished = false;
    try {
      while (true) {
        while (queue.length > 0) yield queue.shift() as AcpUpdate;
        const end = done as { stop: string } | { error: Error } | null;
        if (end !== null) {
          // Updates can trail the response on the same pipe: drain what has arrived.
          await new Promise((r) => setImmediate(r));
          while (queue.length > 0) yield queue.shift() as AcpUpdate;
          if ('error' in end) throw end.error;
          finished = true;
          return end.stop;
        }
        await new Promise<void>((r) => {
          wake = r;
        });
      }
    } finally {
      off();
      signal?.removeEventListener('abort', onAbort);
      if (!finished && done === null) this.cancel(sessionId);
    }
  }

  /** Ask the agent to stop the session's current turn. */
  cancel(sessionId: string): void {
    this.#send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
  }

  async close(): Promise<void> {
    if (this.#child === null || this.#closed) return;
    this.#child.stdin?.end();
    this.#child.kill('SIGTERM');
    const timer = setTimeout(() => this.#child?.kill('SIGKILL'), 3000);
    await this.#exit;
    clearTimeout(timer);
  }

  #subscribe(sessionId: string, fn: (u: AcpUpdate) => void): () => void {
    let set = this.#listeners.get(sessionId);
    if (set === undefined) {
      set = new Set();
      this.#listeners.set(sessionId, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  #send(message: unknown): void {
    if (this.#child?.stdin === null || this.#child === null || this.#closed) return;
    this.#child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  #request(method: string, params: unknown, timeout?: number): Promise<unknown> {
    if (this.#child === null || this.#closed) {
      return Promise.reject(acpError('OMNI_ACP_EXITED', `${method}: the agent is not running.`));
    }
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const settle = (fn: () => void) => {
        if (timer !== undefined) clearTimeout(timer);
        fn();
      };
      this.#pending.set(id, {
        method,
        resolve: (v) => settle(() => resolve(v)),
        reject: (e) => settle(() => reject(e)),
      });
      if (timeout !== undefined) {
        timer = setTimeout(() => {
          this.#pending.delete(id);
          reject(acpError('OMNI_ACP_TIMEOUT', `${method} got no answer in ${timeout} ms.`));
        }, timeout);
      }
      this.#send({ jsonrpc: '2.0', id, method, params });
    });
  }

  #onLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = msg.id;
    const method = typeof msg.method === 'string' ? msg.method : undefined;
    if (method === undefined && typeof id === 'number') {
      const p = this.#pending.get(id);
      if (p === undefined) return;
      this.#pending.delete(id);
      if (msg.error !== undefined) {
        const e = msg.error as { message?: string; code?: number };
        p.reject(
          acpError('OMNI_ACP_PROTOCOL', `${p.method} failed: ${e.message ?? JSON.stringify(e)}`, {
            details: { error: e },
          }),
        );
      } else p.resolve(msg.result);
      return;
    }
    if (method === undefined) return;
    const params = (msg.params ?? {}) as Record<string, unknown>;
    if (method === 'session/update') {
      const update = (params.update ?? {}) as Record<string, unknown>;
      const set = this.#listeners.get(String(params.sessionId));
      if (set === undefined) return;
      const parsed = parseUpdate(update);
      for (const fn of set) fn(parsed);
      return;
    }
    if (method === 'session/request_permission' && id !== undefined) {
      const policy = this.#options.permission ?? (() => null);
      let choice: string | null = null;
      try {
        choice = policy(params as unknown as PermissionRequest);
      } catch {
        choice = null;
      }
      this.#send({
        jsonrpc: '2.0',
        id,
        result: { outcome: choice === null ? { outcome: 'cancelled' } : { outcome: 'selected', optionId: choice } },
      });
      return;
    }
    if (id !== undefined) {
      // A client method we do not offer (file system, terminal).
      this.#send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `${method} is not supported by this client.` },
      });
      return;
    }
    if (method.startsWith('_')) this.#options.onExtension?.({ method, params });
  }
}

function textOf(content: unknown): string {
  if (typeof content !== 'object' || content === null) return '';
  const c = content as { type?: string; text?: string };
  return c.type === 'text' && typeof c.text === 'string' ? c.text : '';
}

function parseUpdate(u: Record<string, unknown>): AcpUpdate {
  const type = String(u.sessionUpdate ?? '');
  switch (type) {
    case 'agent_message_chunk':
      return { kind: 'text', text: textOf(u.content) };
    case 'agent_thought_chunk':
      return { kind: 'thought', text: textOf(u.content) };
    case 'tool_call':
      return {
        kind: 'tool_call',
        id: String(u.toolCallId ?? ''),
        title: String(u.title ?? ''),
        status: String(u.status ?? 'pending'),
        input: u.rawInput,
      };
    case 'tool_call_update':
      return {
        kind: 'tool_update',
        id: String(u.toolCallId ?? ''),
        status: String(u.status ?? ''),
        output: u.rawOutput ?? u.content,
      };
    default:
      return { kind: 'other', type, value: u };
  }
}
