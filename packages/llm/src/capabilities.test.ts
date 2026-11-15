import { describe, expect, it } from 'vitest';
import { resolveCapabilities, TEXT_ONLY } from './capabilities.ts';
import { EFFORTS } from './types.ts';

const caps = (model: string) => resolveCapabilities(model, TEXT_ONLY);

describe('capability table', () => {
  it('knows Muse Ember takes image, audio and video, with every effort from minimal to max', () => {
    for (const id of ['muse-ember-1.0', 'meta/muse-ember-1.0', 'meta/muse-ember']) {
      expect(caps(id)).toMatchObject({
        vision: true,
        audio: true,
        video: true,
        tools: true,
        jsonSchema: true,
        efforts: EFFORTS,
      });
    }
  });

  it('stops Muse Spark below max except 1.3, and the contributor variant of 1.3 too', () => {
    expect(caps('muse-spark-1.3').efforts).toContain('max');
    expect(caps('muse-spark-1.3-contributor').efforts).not.toContain('max');
    expect(caps('muse-spark-1.2').efforts).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh']);
    expect(caps('muse-wonder-1.0').efforts).toContain('max');
  });

  it('knows Claude 5.5 takes images but not audio or video, and has no minimal effort', () => {
    for (const id of ['claude-opus-5-5', 'claude-sonnet-5-5-20261101', 'anthropic/claude-haiku-5.5']) {
      expect(caps(id)).toMatchObject({ vision: true, audio: false, video: false });
      expect(caps(id).efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    }
  });

  it('gives a model it does not know the conservative default, which overrides can change', () => {
    expect(caps('some-local-model')).toEqual(TEXT_ONLY);
    expect(resolveCapabilities('some-local-model', TEXT_ONLY, { vision: true })).toMatchObject({
      vision: true,
      audio: false,
    });
    expect(
      resolveCapabilities('x', TEXT_ONLY, (m) => (m === 'x' ? { video: true, efforts: ['low'] } : undefined)),
    ).toMatchObject({ video: true, efforts: ['low'] });
    expect(resolveCapabilities('muse-ember-1.0', TEXT_ONLY, { audio: false }).audio).toBe(false);
  });
});
