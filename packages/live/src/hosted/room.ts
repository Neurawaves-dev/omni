/**
 * The part of livekit-client's Room that the hosted engine uses. A real
 * `new Room()` from livekit-client fits it (`livekitRoom()` from
 * `@omni/live/livekit` makes one, and the compiler checks the fit there), and
 * `fakeRoom()` implements it for tests. Event names are livekit-client's
 * RoomEvent values.
 */

export type RoomParticipant = { readonly identity: string; readonly attributes: Readonly<Record<string, string>> };

/** A text stream being received: its info and its text deltas. */
export type RoomTextReader = AsyncIterable<string> & {
  readonly info: { readonly id: string; readonly topic: string; readonly attributes?: Record<string, string> };
};

export type RoomAudioTrack = {
  readonly kind: string;
  attach(): HTMLMediaElement;
  detach(): HTMLMediaElement[];
};

export interface HostedRoom {
  connect(url: string, token: string): Promise<void>;
  disconnect(): Promise<void>;
  /** Unlocks audio playback after a user gesture. */
  startAudio(): Promise<void>;
  readonly localParticipant: {
    readonly identity: string;
    publishData(data: Uint8Array<ArrayBuffer>, options: { reliable?: boolean; topic?: string }): Promise<void>;
    setMicrophoneEnabled(enabled: boolean): Promise<unknown>;
  };
  readonly remoteParticipants: ReadonlyMap<string, RoomParticipant>;
  registerTextStreamHandler(
    topic: string,
    handler: (reader: RoomTextReader, participant: { identity: string }) => void,
  ): void;
  unregisterTextStreamHandler(topic: string): void;
  on(
    event: 'dataReceived',
    listener: (payload: Uint8Array, participant?: RoomParticipant, kind?: unknown, topic?: string) => void,
  ): unknown;
  on(
    event: 'participantAttributesChanged',
    listener: (changed: Record<string, string>, participant: RoomParticipant) => void,
  ): unknown;
  on(
    event: 'trackSubscribed',
    listener: (track: RoomAudioTrack, publication: unknown, participant: RoomParticipant) => void,
  ): unknown;
  on(event: 'disconnected', listener: (reason?: unknown) => void): unknown;
  off(event: string, listener: (...args: never[]) => void): unknown;
}
