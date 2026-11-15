/**
 * Provider modules that break the module contract in one way each, chosen by
 * the `mode` option: a createProvider that throws a coded error, one that
 * returns no provider, and a provider whose stream throws an uncoded error.
 */
type Options = { mode?: string; [key: string]: unknown };

export default async function createProvider(options: Options = {}) {
  if (options.mode === 'no-key') {
    throw Object.assign(new Error('No key for the broken provider.'), {
      code: 'OMNI_SPEECH_NO_KEY',
      hint: 'Set BROKEN_KEY.',
    });
  }
  if (options.mode === 'shape') return { id: '', capabilities: { directions: 'yes', maxTextBytes: 0 } };
  return {
    id: 'broken',
    capabilities: { directions: false, maxTextBytes: 100, speed: { min: 1, max: 1 } },
    // biome-ignore lint/correctness/useYield: the stream fails before its first event, on purpose.
    async *stream() {
      throw new TypeError('socket exploded');
    },
    async synthesize() {
      throw Object.assign(new Error('Upstream said no.'), { code: 'upstream_502', details: { status: 502 } });
    },
  };
}
