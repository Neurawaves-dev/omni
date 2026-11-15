# Hosted agent engine contract

The hosted agent engine (R15.7 to R15.9, design 15b) lets a hosted voice-agent platform run a live lesson's call: speech recognition, turn-taking, barge-in, speech and tool execution. Omni supplies the model through its own chat-completions endpoint and fires the visual cues from the platform's playback-paced transcript.

This page is the generic contract. The platform is never named in this repository: a private adapter (T21c, outside the repo) implements section 1 against the platform's own API, and the platform reaches sections 2 and 4 directly. Code: `apps/studio/src/engine/` (minting, the chat route), `packages/live/src/hosted/` (the browser engine). Topic docs: [live.md](../agents/live.md#hosted-engine-r157-to-r159), [studio.md](../agents/studio.md#hosted-engine-design-15b).

```text
page ──POST /api/live/sessions {engine:"hosted"}──▶ studio ──POST /v1/sessions──▶ adapter ──▶ platform
page ◀──{connection:{url,token}}──────────────────── studio ◀──{id,url,token,expiresAt}──
page ══ LiveKit room (audio, transcripts, agent-event, client-event) ══ platform
platform ──POST {baseUrl}/chat/completions (bearer: per-session key)──▶ studio ──▶ Muse Ember
studio ──say / cue / reply-end──▶ session Durable Object ──WebSocket──▶ page
```

## 1. Minting a session

The studio sends, with a 10 s timeout and redirects refused:

```http
POST {AGENT_ENGINE_URL}/v1/sessions
Authorization: Bearer {AGENT_ENGINE_KEY}
Content-Type: application/json

{
  "llm": {
    "baseUrl": "https://<studio origin>/api/engine/<session id>",
    "apiKey": "<random per-session key, 43 base64url characters>",
    "extraBody": { "omni_session": "<session id>", "omni_effort": "minimal", "omni_lang": "en" }
  },
  "tools": [{ "type": "function", "function": { "name": "scene_state", "description": "…", "parameters": { "type": "object", … } } }, …],
  "language": "en",
  "voice": "<optional voice id of the platform>",
  "instructions": "<the lesson's instructions, at most 4,000 characters>"
}
```

The adapter answers `200` or `201` with:

```json
{ "id": "<the platform's session id>", "url": "wss://<room server>", "token": "<join token for the page>", "expiresAt": 1763224800000 }
```

- `id`: 1 to 200 characters of letters, digits, `_ . : -`. `url`: `wss://` or `https://`. `token`: non-empty, no whitespace, at most 8 KB. `expiresAt`: milliseconds or seconds since the epoch, or an ISO 8601 string.
- Any other status is a refusal: the studio answers the page `502 OMNI_STUDIO_ENGINE` with `details.status`, and `details.code` when the body is `{ "error": { "code": "…" } }`. The body itself is never forwarded. A broken answer is `502` with `details.field`. Nothing is stored.
- The adapter must: register `llm.baseUrl` as the agent's custom model endpoint with `llm.apiKey` as its key and `llm.extraBody` sent with every request; register `tools` as client tools that the page executes; speak `language` with `voice`; use `instructions` as the system prompt; create the call room and a token for one page participant; turn on transcript pacing to playback; and publish the agent's state attribute (section 4).

## 2. The chat-completions route

The platform calls, for every reply:

```http
POST {llm.baseUrl}/chat/completions
Authorization: Bearer {llm.apiKey}
Content-Type: application/json

{ "model": "…", "stream": true, "messages": [ …system, user, assistant (with tool_calls), tool… ], "tools": [ …function format… ], "extra_body": { …llm.extraBody… } }
```

- OpenAI Chat Completions, streamed as server-sent events. `extra_body` may arrive nested or merged into the top level (as OpenAI SDKs send it); both are read. A present `omni_session` must match the path.
- The studio ignores the platform's `model`, `stop` and `seed`: it runs its default model (`STUDIO_MODELS`, Muse Ember) at `omni_effort` (`STUDIO_ENGINE_EFFORT`, default `minimal`).
- The answer is `chat.completion.chunk` frames: a role chunk, `content` deltas with speakable text only (cue tokens, directions, pauses and speaker tags removed), `tool_calls` deltas, a `finish_reason` chunk, a usage chunk with `stream_options.include_usage`, then `data: [DONE]`.
- Statuses: `401` missing or wrong key (`OMNI_STUDIO_UNAUTHENTICATED`), `404` unknown or not a hosted session, `410` expired, `402` the studio, user or session budget is spent (`OMNI_STUDIO_BUDGET`, the model is not called), `400` malformed, `503` not configured, `502` model failure. Errors use OpenAI's `{ "error": { "message", "type", "code" } }` shape.
- Limits the platform sets: 10 s per request with one retry, and a time to first token under 800 ms recommended. The route streams each word as soon as the content guard has seen it. The body is at most 1 MB.
- A `snapshot` tool result (the last message is a `tool` message whose content names `"snapshot": "snap-<n>"`) makes the route attach that canvas image to the model's request.

## 3. The session channel

The chat route publishes to the session's Durable Object while it streams, and the page receives the events in order on the session WebSocket (`/api/live/sessions/<id>/ws`, replay with `?after=<seq>`):

| event | fields | meaning |
|---|---|---|
| `say` | `reply`, `offset`, `text` | spoken text of reply `reply`, starting at UTF-16 offset `offset` |
| `cue` | `reply`, `index`, `offset`, `verb`, `args`, `edge`, `delay`, `span` | a cue cut out at `offset` in the spoken text |
| `blocked` | `reply`, `offset`, `categories` | the content guard cut the rest of a sentence (with its cues) |
| `reply-end` | `reply`, `length` | the reply's spoken text is complete |

A cue with `edge: "start"` belongs to the first word whose letters end after `offset` (a cue inside a word counts as before it, one before trailing punctuation as after the word); with `edge: "end"` (`@end`) to the end of the last word whose letters end at or before `offset`. `delay` is the cue's `+0.2s` offset in seconds; `span` is `~`. The page sends `summary` `{ summary }` (the scene summary, at most 64 KB, read by the route before each model call) and `snapshot` `{ id, mime, data }` (base64 PNG, JPEG or WebP, at most 120 KB; the last four are kept).

## 4. The room protocol

The page joins with the generic LiveKit client (`livekit-client`, Apache-2.0): `room.connect(url, token)`, the microphone published, the agent's audio track played.

| channel | direction | content |
|---|---|---|
| participant attribute `lk.agent.state` | agent to page | `initializing`, `idle`, `listening`, `thinking` or `speaking` (Omni's `thinking`, `idle`, `idle`, `thinking`, `speaking`) |
| text streams on topic `lk.transcription` | agent to page | the agent's transcript, paced to playback: one stream per segment (attribute `lk.segment_id`), each chunk a delta. An interrupted segment closes with only the words spoken. The viewer's transcript uses the same topic with the viewer's identity; `lk.transcription_final: "false"` marks an interim stream. |
| data topic `agent-event`, JSON | agent to page | `{ "type": "client_tool.call", "callId", "toolName", "params", "expectsResponse" }` (the older `client_tool_call` with `tool_call_id`, `name` and `arguments` as an object or JSON text is read too); other types (`tool.*`, `error`, `session.ended`) are ignored |
| data topic `client-event`, JSON | page to agent | `{ "type": "client_tool.result", "callId", "result": <JSON> }`, or `{ ..., "result": { "error" }, "isError": true }`; `{ "type": "user.message", "text" }` for typed input; `{ "type": "user.interrupt" }` |

- A client-event message is at most 64 KB: a result with a `nodes` list is cut (with `truncated: true` and `totalNodes`), anything else too large becomes an error result.
- Status: the `lk.*` names are LiveKit's own agent conventions. The `agent-event` and `client-event` shapes above were checked against the platform's documentation in T21c (2026-11-15) and are now the defaults. A platform with other shapes passes `protocol` overrides (`hostedProtocol({ decodeAgentEvent, encodeClientEvent, ... })`), and nothing else changes.
- The model request may carry the session's extra body as `extra_body` or as a platform-named `<name>_extra_body` field; the chat route reads either.

## 5. Client tools

| tool | arguments | result |
|---|---|---|
| `scene_state` | `values?: boolean` | the scene summary: `{ width, height, time, nodes: [{ id, type, bounds, visible, text?, bound? }] }` |
| `snapshot` | `source?: "canvas" \| "camera"` | `{ snapshot: "snap-<n>", source, mime, width?, height? }`; the image goes to the session and is attached to the next model request |
| `goto_step` | `step: string \| integer` | what the page's `gotoStep` returns |
| `reset_board` | none | `{ cleared: <nodes faded out> }` |

Word-timed visuals stay inline cues: a tool call ends the spoken segment.

## 6. Keys and what the page sees

- `AGENT_ENGINE_URL` and `AGENT_ENGINE_KEY` are Worker secrets. They never reach the page or a log.
- The per-session key is 32 random bytes in base64url. It is sent only in the minting request; D1 keeps its SHA-256, and the route compares digests in constant time.
- The page receives only `connection: { url, token, expiresAt }`. Whether the room URL names the platform in network traffic is measured with the owner's key (design 15b).
