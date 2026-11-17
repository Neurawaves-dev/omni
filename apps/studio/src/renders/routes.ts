/**
 * /api/renders: render metadata in D1 and files in R2. A render is created
 * with its metadata (pending), its file is uploaded with PUT .../content
 * (ready), read back with GET .../content (single byte ranges for video
 * seeking; ?download=1 saves it under its title) and removed with DELETE.
 * Users see their own renders and the owner sees all, except in the list when
 * it asks for ?mine=1 (the library page). Only the user who made a render can
 * replace or delete it: anyone else gets 404, as for a render that is not there.
 */
import { authed } from '../auth/routes.ts';
import type { Session } from '../auth/session.ts';
import { randomId } from '../db.ts';
import { studioError } from '../errors.ts';
import { json, readJson, tooLarge } from '../http.ts';
import type { Context } from '../router.ts';

export const RENDER_TYPES = [
  'video/mp4',
  'video/webm',
  'audio/wav',
  'audio/mpeg',
  'image/png',
  'image/jpeg',
  'application/json',
] as const;

type RenderRow = {
  id: string;
  user_id: string;
  title: string;
  content_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  duration: number | null;
  r2_key: string;
  etag: string | null;
  status: 'pending' | 'ready';
  created_at: number;
  uploaded_at: number | null;
};

const view = (r: RenderRow) => ({
  id: r.id,
  title: r.title,
  contentType: r.content_type,
  bytes: r.bytes,
  width: r.width,
  height: r.height,
  fps: r.fps,
  duration: r.duration,
  status: r.status,
  createdAt: r.created_at,
  uploadedAt: r.uploaded_at,
  content: `/api/renders/${r.id}/content`,
});

const optionalNumber = (body: Record<string, unknown>, name: string, issues: string[]): number | null => {
  const v = body[name];
  if (v === undefined || v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) issues.push(`${name} must be a positive number`);
  return typeof v === 'number' ? v : null;
};

async function renderOf(ctx: Context, session: Session): Promise<RenderRow> {
  const id = ctx.params.id ?? '';
  if (!/^[0-9a-f]{32}$/.test(id)) throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such render.');
  const row = await ctx.env.DB.prepare('SELECT * FROM renders WHERE id = ?1').bind(id).first<RenderRow>();
  if (row === null || (row.user_id !== session.user.id && session.user.role !== 'owner')) {
    throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such render.');
  }
  return row;
}

export async function createRender(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const body = await readJson(ctx.request, 8192);
  const issues: string[] = [];
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
  if (title === '') issues.push('title must be a non-empty string');
  const type = body.contentType;
  if (typeof type !== 'string' || !(RENDER_TYPES as readonly string[]).includes(type)) {
    issues.push(`contentType must be one of ${RENDER_TYPES.join(', ')}`);
  }
  const bytes = body.bytes;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0)
    issues.push('bytes must be a positive integer');
  const width = optionalNumber(body, 'width', issues);
  const height = optionalNumber(body, 'height', issues);
  const fps = optionalNumber(body, 'fps', issues);
  const duration = optionalNumber(body, 'duration', issues);
  if (issues.length > 0) throw studioError('OMNI_STUDIO_BAD_REQUEST', issues[0] as string, { details: { issues } });
  if ((bytes as number) > ctx.config.renderMaxBytes) throw tooLarge(ctx.config.renderMaxBytes, bytes as number);
  const id = randomId();
  const key = `renders/${session.user.id}/${id}`;
  await ctx.env.DB.prepare(
    `INSERT INTO renders (id, user_id, title, content_type, bytes, width, height, fps, duration, r2_key, status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?11)`,
  )
    .bind(id, session.user.id, title, type, bytes, width, height, fps, duration, key, ctx.now)
    .run();
  const row = await ctx.env.DB.prepare('SELECT * FROM renders WHERE id = ?1').bind(id).first<RenderRow>();
  return json({ ...view(row as RenderRow), upload: `/api/renders/${id}/content` }, 201);
}

export async function uploadRender(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const row = await renderOf(ctx, session);
  if (row.user_id !== session.user.id) throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such render.');
  const { request } = ctx;
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim();
  if (type !== row.content_type) {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', `Upload this render as ${row.content_type}.`, {
      details: { issues: [`content-type is ${type || 'missing'}`] },
    });
  }
  const length = Number(request.headers.get('content-length') ?? Number.NaN);
  if (!Number.isSafeInteger(length) || length !== row.bytes) {
    throw studioError('OMNI_STUDIO_BAD_REQUEST', `Send exactly ${row.bytes} bytes with a Content-Length header.`, {
      details: { issues: ['content-length does not match bytes'] },
    });
  }
  if (request.body === null) throw studioError('OMNI_STUDIO_BAD_REQUEST', 'The upload has no body.');
  const object = await ctx.env.RENDERS.put(row.r2_key, request.body, {
    httpMetadata: { contentType: row.content_type },
  });
  await ctx.env.DB.prepare("UPDATE renders SET status = 'ready', etag = ?2, uploaded_at = ?3 WHERE id = ?1")
    .bind(row.id, object?.etag ?? null, ctx.now)
    .run();
  return json(view({ ...row, status: 'ready', etag: object?.etag ?? null, uploaded_at: ctx.now }));
}

export async function listRenders(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const mine = ctx.url.searchParams.get('mine') === '1';
  const sql =
    session.user.role === 'owner' && !mine
      ? ctx.env.DB.prepare('SELECT * FROM renders ORDER BY created_at DESC LIMIT 200')
      : ctx.env.DB.prepare('SELECT * FROM renders WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 200').bind(
          session.user.id,
        );
  const { results } = await sql.all<RenderRow>();
  return json({ renders: results.map(view) });
}

export async function readRender(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  return json(view(await renderOf(ctx, session)));
}

/** A file name for a render: its title in lowercase letters, digits and hyphens, and the extension of its type. */
export function downloadName(title: string, contentType: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const ext: Record<string, string> = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'audio/wav': 'wav',
    'audio/mpeg': 'mp3',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'application/json': 'json',
  };
  return `${slug === '' ? 'render' : slug}.${ext[contentType] ?? 'bin'}`;
}

/** A single `bytes=a-b`, `bytes=a-` or `bytes=-n` range inside `size`, or null for none or an unusable one. */
export function parseRange(header: string | null, size: number): { offset: number; length: number } | null | 'invalid' {
  if (header === null) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (m === null || (m[1] === '' && m[2] === '')) return 'invalid';
  if (m[1] === '') {
    const n = Math.min(Number(m[2]), size);
    return n <= 0 ? 'invalid' : { offset: size - n, length: n };
  }
  const start = Number(m[1]);
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (start >= size || end < start) return 'invalid';
  return { offset: start, length: end - start + 1 };
}

export async function downloadRender(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const row = await renderOf(ctx, session);
  if (row.status !== 'ready') throw studioError('OMNI_STUDIO_NOT_FOUND', 'This render has not been uploaded yet.');
  const range = parseRange(ctx.request.headers.get('range'), row.bytes);
  if (range === 'invalid') {
    return new Response(null, { status: 416, headers: { 'content-range': `bytes */${row.bytes}` } });
  }
  const object = await ctx.env.RENDERS.get(row.r2_key, range === null ? {} : { range });
  if (object === null) throw studioError('OMNI_STUDIO_NOT_FOUND', 'The render file is missing.');
  const headers: Record<string, string> = {
    'content-type': row.content_type,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600',
    'content-disposition': `${ctx.url.searchParams.get('download') === '1' ? 'attachment' : 'inline'}; filename="${downloadName(row.title, row.content_type)}"`,
    ...(row.etag === null ? {} : { etag: `"${row.etag}"` }),
  };
  if (range === null) {
    headers['content-length'] = String(row.bytes);
    return new Response(object.body, { status: 200, headers });
  }
  headers['content-length'] = String(range.length);
  headers['content-range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${row.bytes}`;
  return new Response(object.body, { status: 206, headers });
}

/**
 * Delete the signed-in user's own render: its file in R2 first, then its row, so a failure in between leaves a row that
 * can be deleted again and never a file nobody can reach. Another user's render, the owner's included, is 404.
 */
export async function deleteRender(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const row = await renderOf(ctx, session);
  if (row.user_id !== session.user.id) throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such render.');
  await ctx.env.RENDERS.delete(row.r2_key);
  await ctx.env.DB.prepare('DELETE FROM renders WHERE id = ?1 AND user_id = ?2').bind(row.id, session.user.id).run();
  return json({ ok: true, id: row.id });
}
