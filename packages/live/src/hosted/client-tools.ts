/**
 * Runs the client tools the agent calls (R15.8, design 15b) and answers on
 * the client topic: the built-in scene_state, snapshot, goto_step and
 * reset_board, plus the page's own. A failing or unknown tool answers with an
 * error result, and every answer fits the 64 KB message limit. Browser-safe.
 */
import type { Json, OmniError } from '@omni/core';
import type { ToolEvent } from '../engine/types.ts';
import { liveError } from '../errors.ts';
import { BUILTIN_ACTIONS, type CueActions } from '../scene/actions.ts';
import type { LiveScene } from '../scene/live-scene.ts';
import type { SceneSummary } from '../scene/summary.ts';
import type { AgentEvent, HostedProtocol } from './protocol.ts';
import { type ClientTool, type ClientToolContext, fitToolMessage } from './tools.ts';

export type Snapshot = { mime: string; data: string; width?: number; height?: number };

export type ToolRunnerOptions = {
  scene: LiveScene;
  actions: CueActions;
  protocol: HostedProtocol;
  time: () => number;
  signal: AbortSignal;
  tools?: Record<string, ClientTool> | undefined;
  snapshot?: ((source: 'canvas' | 'camera') => Promise<Snapshot>) | undefined;
  gotoStep?: ((step: string | number, ctx: ClientToolContext) => Json | Promise<Json>) | undefined;
  maxMessageBytes?: number | undefined;
  /** Send a message on the client topic. */
  publish: (message: Record<string, unknown>) => Promise<void>;
  /** Send a message to the session channel (snapshots). */
  channel: (message: Record<string, unknown>) => void;
  summary: (values: boolean) => SceneSummary;
  /** The board changed outside a cue: send the summary now. */
  changed: () => void;
  error: (error: OmniError) => void;
  emit: (event: ToolEvent) => void;
  turn: () => number;
};

export class ToolRunner {
  readonly #o: ToolRunnerOptions;
  readonly #tools: Record<string, ClientTool>;
  #snapshots = 0;

  constructor(options: ToolRunnerOptions) {
    this.#o = options;
    this.#tools = { ...this.#builtins(), ...(options.tools ?? {}) };
  }

  async run(call: Extract<AgentEvent, { kind: 'tool_call' }>): Promise<void> {
    const o = this.#o;
    const tool = this.#tools[call.name];
    const turn = o.turn();
    let result: Json = null;
    let error: string | undefined;
    try {
      if (tool === undefined) throw liveError('OMNI_LIVE_TOOL', `This page has no tool "${call.name}".`);
      result = await tool(call.arguments, { scene: o.scene, time: o.time(), signal: o.signal });
    } catch (cause) {
      error = (cause as Error)?.message ?? String(cause);
      o.error(
        liveError('OMNI_LIVE_TOOL', `The ${call.name} tool failed: ${error}`, { cause, details: { tool: call.name } }),
      );
    }
    if (o.signal.aborted) return;
    const fit = fitToolMessage(
      (r, e) =>
        o.protocol.encodeClientEvent({
          kind: 'tool_result',
          id: call.id,
          name: call.name,
          result: r,
          ...(e === undefined ? {} : { error: e }),
        }),
      result,
      error,
      o.maxMessageBytes,
    );
    if (fit.truncated && error === undefined) {
      o.error(
        liveError('OMNI_LIVE_TOOL', `The ${call.name} result was cut to fit the message limit.`, {
          details: { tool: call.name, bytes: fit.bytes },
        }),
      );
    }
    await o.publish(fit.message);
    const sent = fit.message.result;
    const sentError =
      typeof sent === 'object' && sent !== null && !Array.isArray(sent)
        ? (sent as { error?: unknown }).error
        : undefined;
    const errorText =
      typeof fit.message.error === 'string'
        ? fit.message.error
        : fit.message.isError === true && typeof sentError === 'string'
          ? sentError
          : error;
    o.emit({
      turn,
      id: call.id,
      name: call.name,
      arguments: call.arguments,
      bytes: fit.bytes,
      truncated: fit.truncated,
      ...(errorText === undefined ? {} : { error: errorText }),
    });
  }

  #builtins(): Record<string, ClientTool> {
    const o = this.#o;
    return {
      scene_state: (args) => o.summary(args.values === true) as unknown as Json,
      snapshot: async (args) => {
        if (o.snapshot === undefined) throw liveError('OMNI_LIVE_TOOL', 'This page cannot take snapshots.');
        const source = args.source === 'camera' ? 'camera' : 'canvas';
        const shot = await o.snapshot(source);
        const id = `snap-${++this.#snapshots}`;
        // The image goes to the session, where the endpoint attaches it to the model's next request.
        o.channel({ type: 'snapshot', id, mime: shot.mime, data: shot.data });
        return {
          snapshot: id,
          source,
          mime: shot.mime,
          ...(shot.width === undefined ? {} : { width: shot.width }),
          ...(shot.height === undefined ? {} : { height: shot.height }),
        };
      },
      goto_step: async (args, ctx) => {
        const step = args.step;
        if (typeof step !== 'string' && typeof step !== 'number')
          throw liveError('OMNI_LIVE_TOOL', 'goto_step needs `step`, a number or an id.');
        if (o.gotoStep === undefined) throw liveError('OMNI_LIVE_TOOL', 'This lesson has no steps.');
        const result = await o.gotoStep(step, ctx);
        o.changed();
        return result;
      },
      reset_board: () => {
        const at = o.time();
        const clear = o.actions.clear ?? BUILTIN_ACTIONS.clear;
        const mutations = clear?.run({ scene: o.scene, at, end: at, span: false, args: [] }) ?? [];
        for (const m of mutations) o.scene.apply(m);
        o.changed();
        return { cleared: mutations.length };
      },
    };
  }
}
