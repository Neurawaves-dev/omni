/**
 * @omni/live/livekit: the generic LiveKit client (livekit-client,
 * Apache-2.0) as the hosted engine's room. Kept out of the main entry so that
 * pages and servers that do not use the hosted engine never load it. No
 * vendor SDK is involved: the platform is reached through the plain LiveKit
 * protocol and Omni's own message code (hosted/protocol.ts).
 */
import { Room, type RoomOptions } from 'livekit-client';
import type { HostedRoom } from './hosted/room.ts';

/** A livekit-client Room for `hostedEngine({ room })`. */
export function livekitRoom(options: RoomOptions = {}): HostedRoom {
  // The assignment is the check that livekit-client's Room fits the engine's HostedRoom.
  const room: HostedRoom = new Room({ adaptiveStream: false, dynacast: false, ...options });
  return room;
}
