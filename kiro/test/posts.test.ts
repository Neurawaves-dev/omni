/**
 * The launch posts (docs/submission/posts.md) fit their platforms, and the submission texts follow the repo's
 * naming rules: no voice vendor, no third-party trademark beyond the few the task allows, no em-dash habit
 * and none of the stock phrases that read as machine-written.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (file: string): string =>
  readFileSync(fileURLToPath(new URL(`../../docs/submission/${file}`, import.meta.url)), 'utf8');
const posts = read('posts.md');
const writeup = read('writeup.md');

/** Every fenced block under a heading that starts with `title`. */
function blocksUnder(title: string): string[] {
  const section = posts.split(/^## /m).find((s) => s.startsWith(title)) ?? '';
  return [...section.matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1] as string);
}

describe('posts', () => {
  it('stay within each platform: X 280 (a link counts 23), Bluesky 300, LinkedIn under 1,300', () => {
    const x = blocksUnder('X');
    expect(x.length).toBeGreaterThanOrEqual(1);
    for (const post of x) expect([...post].length + 24, post).toBeLessThanOrEqual(280);
    const bluesky = blocksUnder('Bluesky');
    expect(bluesky).toHaveLength(1);
    expect([...(bluesky[0] as string)].length + 24).toBeLessThanOrEqual(300);
    const linkedin = blocksUnder('LinkedIn');
    expect(linkedin).toHaveLength(1);
    expect([...(linkedin[0] as string)].length).toBeLessThan(1300);
  });
});

describe('the submission texts', () => {
  const texts = { 'posts.md': posts, 'writeup.md': writeup };

  it('name no voice vendor and no unlisted third-party product', () => {
    for (const [name, text] of Object.entries(texts)) {
      expect(text, name).not.toMatch(/fish ?audio|api\.fish|fish\.audio/i);
      expect(text, name).not.toMatch(
        /canvaskit|mathjax|typescript|chromium|livekit|preact|prores|openai|anthropic|claude|gpt/i,
      );
    }
  });

  it('say that Neurawaves came first and that the voices come through its API', () => {
    for (const [name, text] of Object.entries(texts)) {
      expect(text, name).toMatch(/Neurawaves[^.]*existed before the hackathon/);
      expect(text, name).toMatch(/Neurawaves API/);
    }
  });

  it('avoid em dashes and stock phrases', () => {
    for (const [name, text] of Object.entries(texts)) {
      expect(text, name).not.toContain('\u2014');
      expect(text, name).not.toMatch(
        /\b(delve|leverage|robust|seamless|game-changer|game changer|revolutioniz|cutting-edge|unleash)/i,
      );
      expect(text, name).not.toMatch(/not just|more than just|it'?s not [^.]{1,60}, it'?s/i);
    }
  });
});
