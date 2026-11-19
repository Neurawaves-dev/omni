/**
 * The submission texts follow the repo's naming rules: no voice vendor, no third-party trademark beyond the few
 * the task allows, no em-dash habit and none of the stock phrases that read as machine-written. The write-up is in
 * the repository. The owner's drafts (the Devpost form, the posts and the blog) are kept outside it (owner,
 * 2026-11-19); set OMNI_SUBMISSION_DIR to their folder to check them too, including the posts' lengths.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const writeup = readFileSync(fileURLToPath(new URL('../../docs/submission/writeup.md', import.meta.url)), 'utf8');
const draftsDir = process.env.OMNI_SUBMISSION_DIR;
const draft = (file: string): string | null => {
  if (draftsDir === undefined || draftsDir === '') return null;
  const path = join(draftsDir, file);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
};
const posts = draft('posts.md');
const blog = draft('blog.md');

/** Every fenced block under a heading that starts with `title`. */
function blocksUnder(text: string, title: string): string[] {
  const section = text.split(/^## /m).find((s) => s.startsWith(title)) ?? '';
  return [...section.matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1] as string);
}

describe.skipIf(posts === null)('posts (owner drafts, OMNI_SUBMISSION_DIR)', () => {
  const text = posts ?? '';
  it('stay within each platform: X 280 (a link counts 23), Bluesky 300, LinkedIn under 1,300', () => {
    const x = blocksUnder(text, 'X');
    expect(x.length).toBeGreaterThanOrEqual(1);
    for (const post of x) expect([...post].length + 24, post).toBeLessThanOrEqual(280);
    const bluesky = blocksUnder(text, 'Bluesky');
    expect(bluesky).toHaveLength(1);
    expect([...(bluesky[0] as string)].length + 24).toBeLessThanOrEqual(300);
    const linkedin = blocksUnder(text, 'LinkedIn');
    expect(linkedin).toHaveLength(1);
    expect([...(linkedin[0] as string)].length).toBeLessThan(1300);
  });

  it('start the Social Blitz posts with the hashtag, as the rules require, and fit X and LinkedIn', () => {
    const blitz = blocksUnder(text, 'Social Blitz');
    expect(blitz).toHaveLength(2);
    for (const post of blitz) expect(post.startsWith('#KiroweenHackathon26'), post).toBe(true);
    expect([...(blitz[0] as string)].length + 24).toBeLessThanOrEqual(280);
    expect([...(blitz[1] as string)].length).toBeLessThan(3000);
  });
});

describe.skipIf(blog === null)('the blog draft (OMNI_SUBMISSION_DIR)', () => {
  it('says it is written for the Kiroween 2026 hackathon', () => {
    expect(blog).toMatch(/written as part of the Kiroween 2026 hackathon/);
  });
});

describe('the submission texts', () => {
  const texts: Record<string, string> = { 'writeup.md': writeup };
  if (posts !== null) texts['posts.md'] = posts;
  if (blog !== null) texts['blog.md'] = blog;

  it('name no voice vendor and no unlisted third-party product', () => {
    for (const [name, text] of Object.entries(texts)) {
      expect(text, name).not.toMatch(/fish ?audio|api\.fish|fish\.audio/i);
      // Allowed since T37 (owner, 2026-11-18): the models the benchmark and the live episode report, the ACP
      // harnesses Omni runs, and "OpenAI-compatible" as the name of an endpoint format. Nothing else.
      const rest = text
        .replace(/\bclaude (haiku|sonnet|opus) [\d.]+|\bclaude code\b/gi, '')
        .replace(/\bgpt[- ][\d.]+( \w+)?/gi, '')
        .replace(/\bopenai-compatible\b/gi, '');
      expect(rest, name).not.toMatch(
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
