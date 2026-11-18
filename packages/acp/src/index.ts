/**
 * @omni/acp: coding agents as Omni's model, over the Agent Client Protocol.
 * An ACP client, an @omni/llm provider that keeps one primed session, an
 * OpenAI-compatible server on 127.0.0.1, and helpers for `kiro-cli acp`.
 * Node only.
 */
export {
  AcpClient,
  type AcpClientOptions,
  type AcpExtension,
  type AcpUpdate,
  allowOnce,
  allowTools,
  type McpServerConfig,
  type PermissionPolicy,
  type PermissionRequest,
} from './client.ts';
export { ACP_ERRORS, type AcpErrorCode, acpError } from './errors.ts';
export { type KiroAgentOptions, kiroCommand, writeKiroAgent } from './kiro.ts';
export {
  type AcpMetering,
  type AcpProvider,
  type AcpProviderOptions,
  acpProvider,
  meteringOf,
} from './provider.ts';
export { type Served, type ServeOptions, serveOpenAi } from './serve.ts';
