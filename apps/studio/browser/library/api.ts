/**
 * The render library's routes: list, upload, delete. A render is made in two calls, as the Worker defines them: the
 * metadata first (the file's type and size, which the upload must match), then the bytes. Everything here is the
 * signed-in user's own: the studio answers 404 for anyone else's render, so there is nothing to check client-side.
 */
import { ApiError, api, apiErrorFrom, studioFetch } from '../api.ts';

export type RenderItem = {
  id: string;
  title: string;
  contentType: string;
  bytes: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  duration: number | null;
  status: 'pending' | 'ready';
  createdAt: number;
  uploadedAt: number | null;
  /** Where the file is served (supports byte ranges, so a video can seek). */
  content: string;
};

/** The user's saved renders, newest first. */
export async function listRenders(): Promise<RenderItem[]> {
  const { renders } = await api<{ renders: RenderItem[] }>('/api/renders?mine=1');
  return renders.filter((r) => r.status === 'ready');
}

export type NewRender = {
  title: string;
  bytes: Uint8Array;
  width: number;
  height: number;
  fps: number;
  duration: number;
};

/** Save an exported MP4 to the library. Throws the studio's ApiError (too large, signed out, offline). */
export async function saveRender(file: NewRender): Promise<RenderItem> {
  const created = await api<RenderItem & { upload: string }>('/api/renders', {
    method: 'POST',
    body: JSON.stringify({
      title: file.title,
      contentType: 'video/mp4',
      bytes: file.bytes.byteLength,
      width: file.width,
      height: file.height,
      fps: file.fps,
      duration: file.duration,
    }),
  });
  try {
    let response: Response;
    try {
      response = await studioFetch(created.upload, {
        method: 'PUT',
        headers: { 'content-type': 'video/mp4' },
        body: file.bytes as BodyInit,
      });
    } catch (cause) {
      throw new ApiError(
        0,
        { code: 'OMNI_STUDIO_OFFLINE', message: 'The studio could not be reached.' },
        undefined,
        cause,
      );
    }
    const body = (await response.json().catch(() => ({}))) as RenderItem & {
      error?: Parameters<typeof apiErrorFrom>[1];
    };
    if (!response.ok) throw apiErrorFrom(response.status, body.error, response.headers.get('retry-after'));
    return body;
  } catch (error) {
    // The metadata row would stay "pending" forever; best effort to remove it.
    await api(`/api/renders/${created.id}`, { method: 'DELETE' }).catch(() => undefined);
    throw error;
  }
}

export const deleteRender = (id: string): Promise<{ ok: true }> =>
  api<{ ok: true }>(`/api/renders/${id}`, { method: 'DELETE' });

/** A link that saves the file under its own name instead of playing it. */
export const downloadHref = (item: Pick<RenderItem, 'content'>): string => `${item.content}?download=1`;
