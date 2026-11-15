/** Vitest global setup: build the Worker and the test entry once, before any test file starts a runtime. */
import { buildAll } from '../scripts/build.ts';

export default async function setup(): Promise<void> {
  await buildAll({ test: true });
}
