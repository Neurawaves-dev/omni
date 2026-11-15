/**
 * The room protocol of the hosted agent engine (design 15b,
 * docs/contracts/hosted-engine.md): which text-stream topic carries
 * transcripts, which participant attribute carries the agent's state, and the
 * JSON messages on the `agent-event` (agent to page) and `client-event` (page
 * to agent) data topics. Everything is data here, so a platform whose
 * documented shapes differ is served by an override (`hostedProtocol({...})`),
 * not by a vendor SDK. Browser-safe.
 */
import type { Json } from '@omni/core';
import type { LiveState } from '../engine/types.ts';

/** The data channel's limit for one client message, in bytes. */
export const MAX_CLIENT_MESSAGE_BYTES = 65_536;

/** What the agent asks of the page. */
export type AgentEvent =
  | { kind: 'tool_call'; id: string; name: string; arguments: Record<string, Json> }
  /** The platform stopped the agent's speech (barge-in). */
  | { kind: 'interrupted' }
  | { kind: 'other'; type: string };

/** What the page tells the agent. */
export type ClientEvent =
  | { kind: 'tool_result'; id: string; name: string; result: Json; error?: string }
  | { kind: 'user_text'; text: string }
  | { kind: 'interrupt' };

export type HostedProtocol = {
  /** Text-stream topic of transcripts, both the viewer's and the agent's. */
  transcriptionTopic: string;
  /** Stream attributes: the segment id, and whether the text is final. */
  segmentAttribute: string;
  finalAttribute: string;
  /** Participant attribute holding the agent's state. */
  stateAttribute: string;
  /** Data topics: agent to page, and page to agent. */
  agentTopic: string;
  clientTopic: string;
  /** An agent-event message to an AgentEvent, or null when it is not one Omni reads. */
  decodeAgentEvent(message: unknown): AgentEvent | null;
  /** A ClientEvent to the JSON message sent on the client topic. */
  encodeClientEvent(event: ClientEvent): Record<string, unknown>;
  /** The agent's state attribute to a LiveState, or null for a value Omni does not know. */
  agentState(value: string): LiveState | null;
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const str = (...values: unknown[]): string | undefined =>
  values.find((v): v is string => typeof v === 'string' && v !== '');

function toolArguments(raw: unknown): Record<string, Json> {
  if (isObject(raw)) return raw as Record<string, Json>;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed: unknown = JSON.parse(raw);
    if (isObject(parsed)) return parsed as Record<string, Json>;
  }
  return {};
}

const STATES: Record<string, LiveState> = {
  initializing: 'thinking',
  listening: 'idle',
  idle: 'idle',
  thinking: 'thinking',
  speaking: 'speaking',
};

/** Omni's default protocol, the one docs/contracts/hosted-engine.md describes. */
export const DEFAULT_PROTOCOL: HostedProtocol = {
  transcriptionTopic: 'lk.transcription',
  segmentAttribute: 'lk.segment_id',
  finalAttribute: 'lk.transcription_final',
  stateAttribute: 'lk.agent.state',
  agentTopic: 'agent-event',
  clientTopic: 'client-event',
  decodeAgentEvent(message) {
    if (!isObject(message)) return null;
    const type = str(message.type, message.event);
    if (type === undefined) return null;
    if (type === 'client_tool.call' || type === 'tool_call' || type === 'client_tool_call') {
      const fn = isObject(message.function) ? message.function : {};
      const id = str(message.callId, message.tool_call_id, message.id, message.call_id);
      const name = str(message.toolName, message.name, message.tool_name, fn.name);
      if (id === undefined || name === undefined) return null;
      const raw = message.params ?? message.arguments ?? message.parameters ?? fn.arguments;
      return { kind: 'tool_call', id, name, arguments: toolArguments(raw) };
    }
    if (type === 'interrupted' || type === 'interruption' || type === 'agent_interrupted')
      return { kind: 'interrupted' };
    return { kind: 'other', type };
  },
  encodeClientEvent(event) {
    switch (event.kind) {
      case 'tool_result':
        // The result travels as JSON, not as JSON text; an error is a failed result carrying its message.
        return event.error === undefined
          ? { type: 'client_tool.result', callId: event.id, result: event.result }
          : { type: 'client_tool.result', callId: event.id, result: { error: event.error }, isError: true };
      case 'user_text':
        return { type: 'user.message', text: event.text };
      default:
        return { type: 'user.interrupt' };
    }
  },
  agentState: (value) => STATES[value] ?? null,
};

/** The default protocol with some fields or codecs replaced. */
export function hostedProtocol(overrides: Partial<HostedProtocol> = {}): HostedProtocol {
  return { ...DEFAULT_PROTOCOL, ...overrides };
}

const encoder = new TextEncoder();

/** UTF-8 bytes of a JSON message. */
export function encodeMessage(message: Record<string, unknown>): Uint8Array {
  return encoder.encode(JSON.stringify(message));
}
