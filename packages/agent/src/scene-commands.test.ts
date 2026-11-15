import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { type Io, main } from './index.ts';

const EXAMPLES = fileURLToPath(new URL('../../../examples/json/', import.meta.url));
const OUT = fileURLToPath(new URL('../../../out/test-agent-scene/', import.meta.url));
mkdirSync(OUT, { recursive: true });
afterAll(() => rmSync(OUT, { recursive: true, force: true }));

function memoryIo(): Io & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    cwd: OUT,
    isTTY: false,
    stdout: (text: string) => {
      io.out += text;
    },
    stderr: (text: string) => {
      io.err += text;
    },
  };
  return io;
}

describe('omni scene check', () => {
  it('prints ok with node and anchor counts', async () => {
    const io = memoryIo();
    expect(await main(['scene', 'check', `${EXAMPLES}layout.json`], io)).toBe(0);
    expect(io.out).toMatch(/^ok: \d+ nodes, 0 anchors\n$/);
  });

  it('prints every problem with its path, code and hint', async () => {
    const file = join(OUT, 'bad.json');
    writeFileSync(
      file,
      JSON.stringify({
        id: 'bad',
        width: 640,
        height: 360,
        fps: 30,
        duration: 2,
        children: [{ type: 'rect', fil: '#fff' }, { type: 'elipse' }],
      }),
    );
    const io = memoryIo();
    expect(await main(['scene', 'check', file], io)).toBe(1);
    expect(io.out).toContain('error OMNI_SCENE_UNKNOWN_PROP at children[0].fil');
    expect(io.out).toContain('Did you mean "fill"?');
    expect(io.out).toContain('error OMNI_SCENE_UNKNOWN_TYPE at children[1].type');
    expect(io.out).toContain('hint: ');
    expect(io.out).toContain('2 problems');
    const json = memoryIo();
    expect(await main(['scene', 'check', file, '--json'], json)).toBe(1);
    expect(JSON.parse(json.out).errors).toHaveLength(2);
    expect(await main(['scene', 'lint', file], memoryIo())).toBe(2);
  });

  it('renders a JSON scene, and refuses an invalid one with every problem', async () => {
    const io = memoryIo();
    const out = join(OUT, 'shapes-%05d.png');
    expect(await main(['render', `${EXAMPLES}shapes.json`, '-o', out, '--frames', '75-75', '--json'], io), io.err).toBe(
      0,
    );
    expect(readdirSync(OUT).filter((f) => f.startsWith('shapes-') && f.endsWith('.png'))).toHaveLength(1);
    const bad = memoryIo();
    const file = join(OUT, 'bad-render.json');
    writeFileSync(
      file,
      '{"id": "x", "width": 10, "height": 10, "fps": 30, "duration": 1, "children": [{"type": "box"}]}',
    );
    expect(await main(['render', file, '-o', join(OUT, 'x.mp4')], bad)).toBe(1);
    expect(bad.err).toContain('error OMNI_SCENE_UNKNOWN_TYPE at children[0].type');
  });
});
