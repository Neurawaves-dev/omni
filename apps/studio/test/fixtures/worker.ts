/**
 * The test entry: the real studio Worker with the fake Workers AI binding in
 * `env.AI`. Everything else (D1, R2, the Durable Object, fetch to the voice
 * API) is the local Workers runtime's own, with fetch routed to a Node fake.
 */

import type { Env } from '../../src/env.ts';
import studio, { LiveSession } from '../../src/index.ts';
import { fakeAi } from './fake-ai.ts';

export { LiveSession };

type TestEnv = Env & { FAKE_CONTROL: Fetcher };

export default {
  fetch(request: Request, env: TestEnv, exec: ExecutionContext): Promise<Response> {
    return studio.fetch(request, { ...env, AI: fakeAi(env.FAKE_CONTROL) }, exec);
  },
} satisfies ExportedHandler<TestEnv>;
