/**
 * Test doubles for the hosted engine: a LiveKit room you drive by hand (the
 * agent's state attribute, transcript text streams, agent events) that
 * records what the page publishes, and a session channel you push cue events
 * into. With fakeTime() a hosted lesson runs offline and deterministically.
 */
import type { HostedChannel, HostedChannelEvent } from './hosted-engine.ts';
import { DEFAULT_PROTOCOL } from './protocol.ts';
import type { HostedRoom, RoomAudioTrack, RoomParticipant, RoomTextReader } from './room.ts';

export type FakeTranscript = { write(delta: string): void; close(): void };

export type FakeRoom = HostedRoom & {
  readonly agent: RoomParticipant & { attributes: Record<string, string> };
  /** Messages the page published, parsed, with their topic and size. */
  readonly published: { topic: string | undefined; message: Record<string, unknown>; bytes: number }[];
  readonly connected: boolean;
  readonly microphone: boolean;
  setAgentState(value: string): void;
  /** Open a transcript stream from the agent (or `identity`); write deltas, then close it. */
  openTranscript(options?: { identity?: string; segment?: string; final?: boolean }): FakeTranscript;
  /** Send a JSON message from the agent on a data topic (default `agent-event`). */
  sendAgentEvent(message: unknown, topic?: string): void;
  /** Subscribe an audio track from the agent. */
  publishAudio(track: RoomAudioTrack): void;
};

type Listener = (...args: never[]) => void;

export function fakeRoom(options: { identity?: string; agent?: string } = {}): FakeRoom {
  const identity = options.identity ?? 'viewer';
  const agent = { identity: options.agent ?? 'agent', attributes: {} as Record<string, string> };
  const listeners = new Map<string, Set<Listener>>();
  const handlers = new Map<string, (reader: RoomTextReader, participant: { identity: string }) => void>();
  const published: FakeRoom['published'] = [];
  let connected = false;
  let microphone = false;
  let streams = 0;
  const emit = (event: string, ...args: unknown[]) => {
    for (const l of [...(listeners.get(event) ?? [])]) (l as (...a: unknown[]) => void)(...args);
  };
  const room: FakeRoom = {
    agent,
    published,
    get connected() {
      return connected;
    },
    get microphone() {
      return microphone;
    },
    async connect() {
      connected = true;
    },
    async disconnect() {
      if (!connected) return;
      connected = false;
      emit('disconnected');
    },
    async startAudio() {},
    localParticipant: {
      identity,
      async publishData(data, opts) {
        const text = new TextDecoder().decode(data);
        published.push({
          topic: opts.topic,
          message: JSON.parse(text) as Record<string, unknown>,
          bytes: data.byteLength,
        });
      },
      async setMicrophoneEnabled(enabled) {
        microphone = enabled;
      },
    },
    remoteParticipants: new Map([[agent.identity, agent]]),
    registerTextStreamHandler(topic, handler) {
      handlers.set(topic, handler);
    },
    unregisterTextStreamHandler(topic) {
      handlers.delete(topic);
    },
    on(event: string, listener: Listener) {
      let set = listeners.get(event);
      if (set === undefined) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
      return room;
    },
    off(event: string, listener: Listener) {
      listeners.get(event)?.delete(listener);
      return room;
    },
    setAgentState(value) {
      agent.attributes[DEFAULT_PROTOCOL.stateAttribute] = value;
      emit('participantAttributesChanged', { [DEFAULT_PROTOCOL.stateAttribute]: value }, agent);
    },
    openTranscript(o = {}) {
      const queue: string[] = [];
      let closed = false;
      let wake: (() => void) | null = null;
      const id = `stream-${++streams}`;
      const attributes: Record<string, string> = {
        [DEFAULT_PROTOCOL.segmentAttribute]: o.segment ?? `seg-${streams}`,
        ...(o.final === undefined ? {} : { [DEFAULT_PROTOCOL.finalAttribute]: String(o.final) }),
      };
      const reader: RoomTextReader = {
        info: { id, topic: DEFAULT_PROTOCOL.transcriptionTopic, attributes },
        [Symbol.asyncIterator]() {
          return {
            async next(): Promise<IteratorResult<string>> {
              for (;;) {
                const value = queue.shift();
                if (value !== undefined) return { value, done: false };
                if (closed) return { value: undefined, done: true };
                await new Promise<void>((resolve) => {
                  wake = resolve;
                });
              }
            },
          };
        },
      };
      const handler = handlers.get(DEFAULT_PROTOCOL.transcriptionTopic);
      handler?.(reader, { identity: o.identity ?? agent.identity });
      const poke = () => {
        const w = wake;
        wake = null;
        w?.();
      };
      return {
        write(delta) {
          queue.push(delta);
          poke();
        },
        close() {
          closed = true;
          poke();
        },
      };
    },
    sendAgentEvent(message, topic = DEFAULT_PROTOCOL.agentTopic) {
      emit('dataReceived', new TextEncoder().encode(JSON.stringify(message)), agent, undefined, topic);
    },
    publishAudio(track) {
      emit('trackSubscribed', track, {}, agent);
    },
  };
  return room;
}

export type FakeChannel = HostedChannel & {
  /** Messages the page sent (summaries, snapshots). */
  readonly sent: Record<string, unknown>[];
  push(event: HostedChannelEvent): void;
};

/** A session channel you push events into. */
export function fakeChannel(): FakeChannel {
  const listeners = new Set<(event: HostedChannelEvent) => void>();
  const sent: Record<string, unknown>[] = [];
  return {
    sent,
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(message) {
      sent.push(message);
    },
    push(event) {
      for (const l of [...listeners]) l(event);
    },
  };
}
