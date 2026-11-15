import { describe, expect, it } from 'vitest';
import { callerModule } from './caller.ts';
import { createRegistry } from './registry.ts';

describe('registration origins', () => {
  it('records the module that registered a node type or installed the layout pass', () => {
    const registry = createRegistry();
    registry.register({ type: 'origin-probe', props: {} });
    expect(registry.get('origin-probe')?.origin).toBe(import.meta.url);
    expect(registry.get('rect')?.origin ?? '').not.toMatch(/registry\.ts$/);
    expect(registry.layoutPassOrigin).toBeUndefined();
    registry.setLayoutPass({ prepare: () => null });
    expect(registry.layoutPassOrigin).toBe(import.meta.url);
  });

  it('returns the first frame outside caller.ts and the skipped file', () => {
    expect(callerModule('file:///nowhere.ts')).toBe(import.meta.url);
    expect(callerModule(import.meta.url)).not.toBe(import.meta.url);
  });
});
