/**
 * Cue firing for the hosted engine: each cue of a reply waits until the
 * paced transcript reaches its word, then fires at the word's estimated start
 * (or end, with `@end`), plus its offset. A cue that needs an asset still
 * loading waits for it up to the hold timeout; the platform's narration
 * cannot be held, so such a cue fires late or is dropped. Cancelled cues are
 * the ones past an interruption. Browser-safe.
 */
import type { AssetRef, OmniError } from '@omni/core';
import { type AssetLoader, loadedInfo } from '../engine/sink.ts';
import type { CueEvent } from '../engine/types.ts';
import { liveError } from '../errors.ts';
import type { CueActions } from '../scene/actions.ts';
import type { LiveScene } from '../scene/live-scene.ts';
import type { Timers } from '../time.ts';
import { cueTarget } from './align.ts';
import type { HostedCue, Reply } from './reply.ts';

const EPS = 0.0005;

export type CueRunnerOptions = {
  scene: LiveScene;
  actions: CueActions;
  timers: Timers;
  /** Session seconds now. */
  time: () => number;
  loadAsset?: AssetLoader | undefined;
  /** Seconds a cue waits for its asset. */
  holdTimeout: number;
  signal: AbortSignal;
  emit: (event: CueEvent) => void;
  error: (error: OmniError, turn: number) => void;
  /** The scene changed (a cue fired). */
  changed: () => void;
};

export class CueRunner {
  readonly #o: CueRunnerOptions;
  readonly #assets = new Map<string, { state: 'loading' | 'ready' | 'failed'; ref: AssetRef }>();
  readonly #waiters = new Map<string, (() => void)[]>();
  readonly #live = new Set<HostedCue>();

  constructor(options: CueRunnerOptions) {
    this.#o = options;
  }

  /** A cue arrived: start loading what it needs (R15.2: preparation starts when the cue is known). */
  prepare(cue: HostedCue): void {
    const action = this.#o.actions[cue.verb];
    for (const { id, asset } of action?.assets?.(cue.args) ?? []) {
      if (this.#assets.has(id)) continue;
      const load = this.#o.loadAsset;
      if (load === undefined) {
        this.#assets.set(id, { state: 'ready', ref: asset });
        continue;
      }
      this.#assets.set(id, { state: 'loading', ref: asset });
      load(asset, id, this.#o.signal).then(
        (info) => this.#assetDone(id, { state: 'ready', ref: { ...asset, ...loadedInfo(info) } }),
        (cause: unknown) => {
          this.#assetDone(id, { state: 'failed', ref: asset });
          this.#o.error(
            liveError('OMNI_LIVE_ASSET', `Asset "${id}" (${asset.src}) failed to load; its cue is dropped.`, {
              cause,
              details: { id, src: asset.src },
            }),
            cue.reply.turn.id,
          );
        },
      );
    }
  }

  /** Fire, schedule or keep waiting each pending cue of a reply, from what the transcript reached. */
  evaluate(reply: Reply): void {
    if (reply.done && reply.status !== 'heard') return;
    const a = reply.align;
    const words = a.spokenWords;
    const now = this.#o.time();
    for (const cue of reply.cues) {
      if (cue.status !== 'pending' && cue.status !== 'scheduled') continue;
      const target = cueTarget(words, cue.offset, cue.edge);
      let base: number | null = null;
      if (target < 0) {
        // No word after it: the end of the reply. No word before an @end cue: the start of speech.
        if (cue.edge === 'end') base = a.firstHeard;
        else if (reply.status === 'heard') base = now;
      } else if (target <= a.reached) base = cue.edge === 'start' ? a.start(target) : a.end(target);
      else if (reply.status === 'heard') base = now;
      if (base === null) continue;
      const due = base + cue.delay;
      cue.time = due;
      if (due <= now + EPS) this.fire(cue);
      else this.#schedule(cue, due);
    }
  }

  fire(cue: HostedCue): void {
    if (cue.status === 'done') return;
    this.#clear(cue);
    const action = this.#o.actions[cue.verb];
    if (action === undefined) {
      this.drop(cue, `unknown verb "${cue.verb}"`);
      return;
    }
    const needed = action.assets?.(cue.args) ?? [];
    const loading = needed.find((a) => this.#assets.get(a.id)?.state === 'loading');
    if (loading !== undefined) {
      this.#waitFor(cue, loading.id);
      return;
    }
    const failed = needed.find((a) => this.#assets.get(a.id)?.state !== 'ready');
    if (failed !== undefined) {
      this.drop(cue, `asset "${failed.id}" is not ready`);
      return;
    }
    const at = this.#o.time();
    const time = cue.time ?? at;
    try {
      const mutations = action.run({
        scene: this.#o.scene,
        at: time,
        end: this.#spanEnd(cue, time),
        span: cue.span,
        args: cue.args,
        asset: (id) => this.#assets.get(id)?.ref,
      });
      for (const m of mutations) this.#o.scene.apply(m);
    } catch (error) {
      const code = (error as { code?: string }).code;
      this.#o.error(
        code?.startsWith('OMNI_LIVE_') === true
          ? (error as OmniError)
          : liveError('OMNI_LIVE_CUE', `{${cue.verb} ${cue.args.join(' ')}} failed.`, { cause: error }),
        cue.reply.turn.id,
      );
      this.drop(cue, (error as Error).message);
      return;
    }
    this.#finish(cue);
    cue.reply.turn.errors.push(at - time);
    this.#o.emit({
      ...this.#event(cue, at),
      status: 'fired',
      ...(cue.note === undefined ? {} : { reason: cue.note }),
    });
    this.#o.changed();
  }

  drop(cue: HostedCue, reason: string): void {
    if (cue.status === 'done') return;
    this.#finish(cue);
    cue.reply.turn.dropped++;
    this.#o.emit({ ...this.#event(cue, this.#o.time()), status: 'dropped', reason });
  }

  cancel(cue: HostedCue, at: number): void {
    if (cue.status === 'done') return;
    this.#finish(cue);
    cue.reply.turn.cancelled++;
    this.#o.emit({ ...this.#event(cue, at), status: 'cancelled' });
  }

  /** A reply that was never spoken: its cues are dropped. */
  supersede(reply: Reply): void {
    if (reply.done) return;
    reply.status = 'superseded';
    for (const cue of reply.cues) this.drop(cue, 'its reply was never spoken');
  }

  /** A reply cut short: the cues it did not reach are cancelled. */
  cut(reply: Reply, at: number): void {
    reply.status = 'interrupted';
    for (const cue of reply.cues) this.cancel(cue, at);
  }

  dispose(): void {
    for (const cue of this.#live) this.#clear(cue);
    this.#live.clear();
  }

  #schedule(cue: HostedCue, due: number): void {
    this.#clear(cue);
    cue.status = 'scheduled';
    this.#live.add(cue);
    const delay = Math.max(1, (due - this.#o.time()) * 1000);
    cue.timer = this.#o.timers.setTimeout(() => {
      cue.timer = null;
      if (cue.status === 'scheduled' && (!cue.reply.done || cue.reply.status === 'heard')) this.fire(cue);
    }, delay);
  }

  #waitFor(cue: HostedCue, asset: string): void {
    if (cue.status === 'waiting-asset') return;
    cue.status = 'waiting-asset';
    this.#live.add(cue);
    cue.timer = this.#o.timers.setTimeout(() => {
      cue.timer = null;
      if (cue.status === 'waiting-asset') this.drop(cue, `asset "${asset}" was not ready in time`);
    }, this.#o.holdTimeout * 1000);
    const list = this.#waiters.get(asset) ?? [];
    list.push(() => {
      if (cue.status !== 'waiting-asset') return;
      this.#clear(cue);
      cue.status = 'scheduled';
      this.fire(cue);
    });
    this.#waiters.set(asset, list);
  }

  #assetDone(id: string, entry: { state: 'ready' | 'failed'; ref: AssetRef }): void {
    this.#assets.set(id, entry);
    for (const wake of this.#waiters.get(id)?.splice(0) ?? []) wake();
  }

  /** A `~` span ends at the next cue: its heard time, else an estimate from the speaking rate. */
  #spanEnd(cue: HostedCue, time: number): number {
    if (!cue.span) return time;
    const reply = cue.reply;
    const next = reply.cues.find((c) => c.offset > cue.offset || (c.offset === cue.offset && c.index > cue.index));
    const until = next?.offset ?? reply.text.length;
    const target = next === undefined ? -1 : cueTarget(reply.align.spokenWords, next.offset, next.edge);
    const heard = target >= 0 ? reply.align.start(target) : null;
    if (heard !== null && heard > time) return heard;
    return time + Math.max(0.3, (until - cue.offset) * reply.align.rate);
  }

  #event(cue: HostedCue, at: number): Omit<CueEvent, 'status'> {
    const time = cue.time ?? at;
    const target = cueTarget(cue.reply.align.spokenWords, cue.offset, cue.edge);
    return {
      turn: cue.reply.turn.id,
      index: cue.turnIndex,
      verb: cue.verb,
      args: cue.args,
      time,
      at,
      error: at - time,
      word: cue.word ?? (target < 0 ? -1 : cue.reply.turn.firstWord(cue.reply) + target),
    };
  }

  #finish(cue: HostedCue): void {
    this.#clear(cue);
    cue.status = 'done';
    this.#live.delete(cue);
  }

  #clear(cue: HostedCue): void {
    if (cue.timer !== null) {
      this.#o.timers.clearTimeout(cue.timer);
      cue.timer = null;
    }
  }
}
