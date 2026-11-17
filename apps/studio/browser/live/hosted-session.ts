/**
 * A hosted lesson (design 15b): the studio creates the session (it mints the
 * call with the hosted platform and keeps every key), the session's WebSocket
 * carries the cue events, and the generic LiveKit client joins the call. This
 * module is loaded only when a person chooses the hosted engine, and it loads
 * the LiveKit client on its own, so nobody else downloads either.
 */
import {
  type HostedChannel,
  type HostedChannelEvent,
  type HostedLiveEngine,
  hostedEngine,
  type LiveScene,
} from '@omni/live/hosted';
import { ApiError, apiErrorFrom, studioFetch } from '../api.ts';

export type HostedLesson = {
  id: string;
  engine: HostedLiveEngine;
  /** Mute or unmute what the agent hears (push to talk). */
  setMicrophone(on: boolean): Promise<void>;
  close(): Promise<void>;
};

type Created = {
  id: string;
  websocket: string;
  connection?: { url: string; token: string; expiresAt: number };
  error?: { code?: string; message?: string };
};

/**
 * The session WebSocket as the engine's channel. Events arrive in order with a `seq`; after a drop it reconnects
 * with `?after=<seq>`, so nothing is missed, and `onConnection` says whether it is up. Messages sent while it is
 * down wait for the next open.
 */
export function socketChannel(
  url: string,
  onConnection: (up: boolean) => void = () => undefined,
): HostedChannel & { close(): void } {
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
      onConnection(true);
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
      onConnection(false);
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

/** Create a hosted session and join its call. Throws the studio's ApiError when the session cannot be made. */
export async function joinHosted(options: {
  title: string;
  language: string;
  instructions: string;
  scene: LiveScene;
  /** Session seconds: the page's clock. */
  clock: { now(): number };
  onConnection(up: boolean): void;
  /** Called with the engine before it starts, so listeners miss no event. */
  onEngine(engine: HostedLiveEngine): void;
}): Promise<HostedLesson> {
  const response = await studioFetch('/api/live/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      engine: 'hosted',
      title: options.title,
      language: options.language,
      instructions: options.instructions,
    }),
  }).catch((cause) => {
    throw new ApiError(
      0,
      { code: 'OMNI_STUDIO_OFFLINE', message: 'The studio could not be reached.' },
      undefined,
      cause,
    );
  });
  const created = (await response.json().catch(() => ({}))) as Created;
  if (!response.ok || created.connection === undefined) {
    throw apiErrorFrom(response.status || 502, created.error, response.headers.get('retry-after'));
  }
  const socketUrl = new URL(created.websocket, location.href);
  socketUrl.protocol = socketUrl.protocol === 'http:' ? 'ws:' : 'wss:';
  const channel = socketChannel(socketUrl.toString(), options.onConnection);
  // The LiveKit client is a chunk of its own; it downloads here, and only here.
  const { livekitRoom } = await import('@omni/live/livekit');
  const room = livekitRoom();
  const engine = hostedEngine({
    room,
    connection: created.connection,
    channel,
    scene: options.scene,
    clock: options.clock,
    lang: options.language,
    // Push to talk: the microphone stays muted until the button is held.
    microphone: false,
  });
  try {
    options.onEngine(engine);
    await engine.start();
  } catch (error) {
    channel.close();
    throw error;
  }
  return {
    id: created.id,
    engine,
    setMicrophone: async (on) => {
      await room.localParticipant.setMicrophoneEnabled(on);
    },
    async close() {
      await engine.dispose();
      channel.close();
    },
  };
}
