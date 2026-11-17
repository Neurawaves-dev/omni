/**
 * MP4 export in the browser, saved to the library. The scene is rendered here with the CPU raster backend (frames equal
 * to Node's) and encoded through WebCodecs; nothing leaves the page until the file is whole, and then it goes to the
 * signed-in user's library. Progress shows frame by frame and Cancel stops the encode.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError } from '../api.ts';
import { DownloadIcon, FilmIcon } from '../components/icons.tsx';
import { Notice } from '../components/notice.tsx';
import { downloadHref, type RenderItem, saveRender } from '../library/api.ts';
import { onLinkClick } from '../router.ts';
import type { StudioSession, StudioState } from './session.ts';

type Phase =
  | { kind: 'idle'; note?: string }
  | { kind: 'rendering'; done: number; total: number }
  | { kind: 'saving' }
  | { kind: 'saved'; item: RenderItem }
  | { kind: 'unsaved'; file: Held; problem: string; href: string }
  | { kind: 'failed'; problem: string };

/** An exported file held in memory while it is saved (or, if saving failed, until the person gives up). */
type Held = { title: string; bytes: Uint8Array; width: number; height: number; fps: number; duration: number };

const toLibrary = onLinkClick('/library');

const SIZES = [
  { id: '1', label: 'Full size', scale: 1 },
  { id: '0.5', label: 'Half size', scale: 0.5 },
] as const;

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));

function problemText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 413) return 'The studio does not take a file this large. Try half size.';
    if (error.status === 0) return 'The studio could not be reached. Check your connection.';
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

export function ExportCard({ session, state }: { session: StudioSession; state: StudioState }) {
  const [size, setSize] = useState<(typeof SIZES)[number]['id']>('0.5');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const abort = useRef<AbortController | null>(null);
  const blobUrl = useRef<string | null>(null);
  const ready = state.phase === 'ready' && state.size !== null;
  const running = phase.kind === 'rendering' || phase.kind === 'saving';

  useEffect(
    () => () => {
      abort.current?.abort();
      if (blobUrl.current !== null) URL.revokeObjectURL(blobUrl.current);
    },
    [],
  );

  const save = async (file: Held) => {
    setPhase({ kind: 'saving' });
    try {
      setPhase({ kind: 'saved', item: await saveRender(file) });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      if (blobUrl.current !== null) URL.revokeObjectURL(blobUrl.current);
      blobUrl.current = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: 'video/mp4' }));
      setPhase({ kind: 'unsaved', file, problem: problemText(error), href: blobUrl.current });
    }
  };

  const start = async () => {
    const chosen = SIZES.find((s) => s.id === size) ?? SIZES[0];
    const controller = new AbortController();
    abort.current = controller;
    setPhase({ kind: 'rendering', done: 0, total: state.size?.frames ?? 1 });
    try {
      const result = await session.exportMp4({
        scale: chosen.scale,
        signal: controller.signal,
        onProgress: (done, total) => setPhase({ kind: 'rendering', done, total }),
      });
      const seconds = (result.frames * result.fps.den) / result.fps.num;
      await save({
        title: result.title,
        bytes: result.bytes,
        width: result.width,
        height: result.height,
        fps: result.fps.num / result.fps.den,
        duration: seconds,
      });
    } catch (error) {
      if (controller.signal.aborted) setPhase({ kind: 'idle', note: 'Export canceled. Nothing was saved.' });
      else setPhase({ kind: 'failed', problem: problemText(error) });
    } finally {
      abort.current = null;
    }
  };

  const dims = (scale: number) =>
    state.size === null ? '' : `${even(state.size.width * scale)} × ${even(state.size.height * scale)}`;

  return (
    <section class="card export" aria-labelledby="export-title">
      <div class="export-head">
        <h2 id="export-title" class="rail-title">
          Export
        </h2>
        <p class="hint">Renders this scene to an MP4 in your browser and saves it to your library.</p>
      </div>
      <div class="export-row">
        <fieldset class="field export-size" disabled={running || !ready}>
          <legend class="label">Size</legend>
          <div class="seg">
            {SIZES.map((s) => (
              <label key={s.id}>
                <input
                  type="radio"
                  name="export-size"
                  value={s.id}
                  checked={size === s.id}
                  onChange={() => setSize(s.id)}
                />
                <span>
                  {s.label} <span class="muted num">{dims(s.scale)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {phase.kind === 'rendering' ? (
          <button type="button" class="btn" onClick={() => abort.current?.abort()}>
            Cancel
          </button>
        ) : (
          <button
            type="button"
            class="btn btn-primary export-go"
            disabled={!ready || running}
            aria-busy={phase.kind === 'saving'}
            onClick={() => void start()}
          >
            {phase.kind === 'saving' ? <span class="spin" aria-hidden="true" /> : <FilmIcon />}
            {phase.kind === 'saving' ? 'Saving…' : 'Export MP4'}
          </button>
        )}
      </div>

      {phase.kind === 'rendering' && (
        <div class="export-progress">
          <span
            class="meter"
            role="progressbar"
            aria-label="Export progress"
            aria-valuemin={0}
            aria-valuemax={phase.total}
            aria-valuenow={phase.done}
            aria-valuetext={`Frame ${phase.done} of ${phase.total}`}
            style={{ '--fill': `${((phase.done / Math.max(1, phase.total)) * 100).toFixed(1)}%` }}
          >
            <i />
          </span>
          <p class="hint num">
            Frame {phase.done} of {phase.total}
          </p>
        </div>
      )}
      {phase.kind === 'idle' && phase.note !== undefined && (
        <p class="hint" role="status">
          {phase.note}
        </p>
      )}
      {phase.kind === 'saved' && (
        <Notice
          kind="info"
          title="Saved to your library"
          actions={
            <>
              <a class="btn btn-primary" href="/library" onClick={toLibrary}>
                Open library
              </a>
              <a class="btn" href={downloadHref(phase.item)} download>
                <DownloadIcon />
                Download MP4
              </a>
            </>
          }
        >
          {phase.item.title}, {(phase.item.bytes / 1024 ** 2 || 0).toFixed(1)} MB.
        </Notice>
      )}
      {phase.kind === 'unsaved' && (
        <Notice
          kind="error"
          title="The video was made, but not saved"
          actions={
            <>
              <button type="button" class="btn btn-primary" onClick={() => void save(phase.file)}>
                Try saving again
              </button>
              <a class="btn" href={phase.href} download={`${phase.file.title}.mp4`}>
                <DownloadIcon />
                Download MP4
              </a>
            </>
          }
        >
          {phase.problem}
        </Notice>
      )}
      {phase.kind === 'failed' && (
        <Notice kind="error" title="The export did not finish">
          {phase.problem}
        </Notice>
      )}
    </section>
  );
}
