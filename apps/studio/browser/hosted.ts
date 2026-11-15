/**
 * A hosted live lesson from the page (design 15b): create the session (the
 * Worker mints it with the platform and keeps every key), open the session
 * WebSocket as the cue channel, and join the call with the generic LiveKit
 * client and Omni's own protocol code. The studio UI (T23) builds on this;
 * the sign-in page uses it for a plain smoke run that logs the transcript and
 * the cues.
 */
import { composition, rect } from '@omni/core';
import {
  type HostedChannel,
  type HostedChannelEvent,
  type HostedLiveEngine,
  hostedEngine,
  liveScene,
} from '@omni/live/hosted';
import { livekitRoom } from '@omni/live/livekit';

export type HostedLesson = { id: string; engine: HostedLiveEngine; close(): Promise<void> };

type Created = {
  id: string;
  websocket: string;
  connection?: { url: string; token: string; expiresAt: number };
  error?: { message?: string };
};

/**
 * The session WebSocket as the engine's channel. Events arrive in order with
 * a `seq`; after a drop it reconnects with `?after=<seq>`, so nothing is
 * missed. Messages sent while it is down wait for the next open.
 */
export function socketChannel(url: string): HostedChannel & { close(): void } {
  const listeners = new Set<(event: HostedChannelEvent) => void>();
  const queue: string[] = [];
  let seq = 0;
  let socket: WebSocket | null = null;
  let closed = false;
  let retry = 0;
  const open = () => {
    const target = new URL(url);
    if (seq > 0) target.searchParams.set('after', String(seq));
    const ws = new WebSocket(target);
    socket = ws;
    ws.addEventListener('open', () => {
      retry = 0;
      for (const m of queue.splice(0)) ws.send(m);
    });
    ws.addEventListener('message', (e) => {
      let event: HostedChannelEvent;
      try {
        event = JSON.parse(String(e.data)) as HostedChannelEvent;
      } catch {
        return;
      }
      if (typeof event.seq === 'number') {
        if (event.seq <= seq) return;
        seq = event.seq;
      }
      for (const l of [...listeners]) l(event);
    });
    ws.addEventListener('close', () => {
      socket = null;
      if (closed) return;
      retry = Math.min(retry + 1, 6);
      setTimeout(open, 250 * 2 ** retry);
    });
  };
  open();
  return {
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(message) {
      const text = JSON.stringify(message);
      if (socket?.readyState === WebSocket.OPEN) socket.send(text);
      else queue.push(text);
    },
    close() {
      closed = true;
      socket?.close(1000, 'lesson ended');
    },
  };
}

/** Create a hosted session and join it. `log` receives one line per transcript change, cue and error. */
export async function startHostedLesson(options: {
  csrf: string;
  title?: string;
  language?: string;
  instructions?: string;
  log?: (line: string) => void;
}): Promise<HostedLesson> {
  const language = options.language ?? 'en';
  const response = await fetch('/api/live/sessions', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-csrf-token': options.csrf },
    body: JSON.stringify({
      engine: 'hosted',
      title: options.title ?? 'Hosted lesson',
      language,
      instructions: options.instructions ?? 'Teach the area of a triangle, drawing as you speak.',
    }),
  });
  const created = (await response.json().catch(() => ({}))) as Created;
  if (!response.ok || created.connection === undefined) {
    throw new Error(created.error?.message ?? `HTTP ${response.status}`);
  }
  const socketUrl = new URL(created.websocket, location.href);
  socketUrl.protocol = socketUrl.protocol === 'http:' ? 'ws:' : 'wss:';
  const channel = socketChannel(socketUrl.toString());
  const scene = liveScene({
    base: composition({
      id: 'board',
      width: 1280,
      height: 720,
      fps: 30,
      duration: 1,
      children: [rect({ id: 'bg', x: 640, y: 360, width: 1280, height: 720, fill: '#0b1026' })],
    }),
  });
  const engine = hostedEngine({
    room: livekitRoom(),
    connection: created.connection,
    channel,
    scene,
    clock: { now: () => performance.now() / 1000 },
    lang: language,
  });
  const log = options.log ?? (() => undefined);
  engine.on('transcript', (t) => log(`${t.role}${t.final ? '' : ' …'}: ${t.text}`));
  engine.on('cue', (c) => log(`cue {${c.verb} ${c.args.join(' ')}} ${c.status} at ${c.at.toFixed(2)} s`));
  engine.on('error', (e) => log(`${e.error.code}: ${e.error.message}`));
  await engine.start();
  return {
    id: created.id,
    engine,
    async close() {
      await engine.dispose();
      channel.close();
    },
  };
}
