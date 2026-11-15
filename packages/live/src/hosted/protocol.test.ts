/** The default room protocol: the documented message shapes, and the older ones still read. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PROTOCOL } from './protocol.ts';

describe('default room protocol', () => {
  it('decodes a client tool call in the documented shape', () => {
    expect(
      DEFAULT_PROTOCOL.decodeAgentEvent({
        type: 'client_tool.call',
        callId: 'c1',
        toolName: 'goto_step',
        params: { step: 2 },
        expectsResponse: true,
      }),
    ).toEqual({ kind: 'tool_call', id: 'c1', name: 'goto_step', arguments: { step: 2 } });
  });

  it('still decodes the older tool call shape, with arguments as JSON text', () => {
    expect(
      DEFAULT_PROTOCOL.decodeAgentEvent({
        type: 'client_tool_call',
        tool_call_id: 'c2',
        name: 'scene_state',
        arguments: '{"full":true}',
      }),
    ).toEqual({ kind: 'tool_call', id: 'c2', name: 'scene_state', arguments: { full: true } });
  });

  it('ignores other agent events', () => {
    expect(DEFAULT_PROTOCOL.decodeAgentEvent({ type: 'session.ended', reason: 'user_hangup' })).toEqual({
      kind: 'other',
      type: 'session.ended',
    });
  });

  it('encodes results, typed input and the interrupt in the documented shapes', () => {
    expect(
      DEFAULT_PROTOCOL.encodeClientEvent({ kind: 'tool_result', id: 'c1', name: 'goto_step', result: { step: 2 } }),
    ).toEqual({
      type: 'client_tool.result',
      callId: 'c1',
      result: { step: 2 },
    });
    expect(
      DEFAULT_PROTOCOL.encodeClientEvent({
        kind: 'tool_result',
        id: 'c3',
        name: 'nope',
        result: null,
        error: 'no such tool',
      }),
    ).toEqual({ type: 'client_tool.result', callId: 'c3', result: { error: 'no such tool' }, isError: true });
    expect(DEFAULT_PROTOCOL.encodeClientEvent({ kind: 'user_text', text: 'hello' })).toEqual({
      type: 'user.message',
      text: 'hello',
    });
    expect(DEFAULT_PROTOCOL.encodeClientEvent({ kind: 'interrupt' })).toEqual({ type: 'user.interrupt' });
  });
});
