// A scripted ACP agent for tests: answers initialize and session/new, streams
// a reply to each prompt in three chunks, asks for permission when the prompt
// says "tool", reports Kiro-style metering, and honours session/cancel.
import { createInterface } from 'node:readline';

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
let sessions = 0;
const prompts = [];
const running = new Map();
const cancelled = new Set();
let nextRequest = 1000;
const waiting = new Map();

createInterface({ input: process.stdin }).on('line', async (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && msg.method === undefined) {
    waiting.get(msg.id)?.(msg.result);
    return;
  }
  if (msg.method === 'initialize')
    return out({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  if (msg.method === 'session/new') {
    sessions++;
    return out({ jsonrpc: '2.0', id: msg.id, result: { sessionId: `s${sessions}` } });
  }
  if (msg.method === 'session/cancel') {
    for (const id of running.get(msg.params.sessionId) ?? []) cancelled.add(id);
    return;
  }
  if (msg.method === 'session/prompt') {
    const { sessionId } = msg.params;
    const text = msg.params.prompt.map((p) => p.text).join('');
    prompts.push(text);
    if (!running.has(sessionId)) running.set(sessionId, new Set());
    running.get(sessionId).add(msg.id);
    const update = (u) => out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } });
    if (text.includes('tool')) {
      const id = nextRequest++;
      const answer = new Promise((r) => waiting.set(id, r));
      out({
        jsonrpc: '2.0',
        id,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: { toolCallId: 't1', title: 'omni-live speak' },
          options: [
            { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
            { optionId: 'no', name: 'Reject', kind: 'reject_once' },
          ],
        },
      });
      const result = await answer;
      update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'speak', status: 'pending' });
      update({
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: result.outcome.optionId === 'yes' ? 'completed' : 'failed',
      });
    }
    const reply = text.includes('ready')
      ? ['re', 'ad', 'y']
      : [`heard ${prompts.length}: `, text.split('\n').at(-1).slice(0, 40), '.'];
    for (const chunk of reply) {
      if (cancelled.has(msg.id)) break;
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } });
      await new Promise((r) => setTimeout(r, text.includes('slow') ? 200 : 5));
    }
    out({
      jsonrpc: '2.0',
      method: '_kiro.dev/metadata',
      params: { sessionId, meteringUsage: [{ value: 0.25, unit: 'credit' }] },
    });
    const stop = cancelled.has(msg.id) ? 'cancelled' : 'end_turn';
    cancelled.delete(msg.id);
    running.get(sessionId).delete(msg.id);
    out({ jsonrpc: '2.0', id: msg.id, result: { stopReason: stop } });
    return;
  }
  if (msg.method === 'test/prompts') return out({ jsonrpc: '2.0', id: msg.id, result: prompts });
  if (msg.id !== undefined) out({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'unknown' } });
});
