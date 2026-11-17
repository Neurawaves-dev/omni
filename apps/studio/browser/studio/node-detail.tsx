/**
 * One node at the playhead, in words and numbers: whether it is drawn and why not, where it is, its opacity and time,
 * what layout did to it, and every prop with the value the engine resolved. All of it is `@omni/agent/inspect`'s
 * `whyReport`, the same report `omni why` prints.
 */
import { blocker, fmt, type SceneState, short, whyReport } from '@omni/agent/inspect';
import type { Composition } from '@omni/core';

/** Props listed first, in this order; the rest follow alphabetically. */
const FIRST = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'scale',
  'scaleX',
  'scaleY',
  'opacity',
  'fill',
  'stroke',
  'text',
];
const MAX_PROPS = 40;

const order = (a: string, b: string): number => {
  const ia = FIRST.indexOf(a);
  const ib = FIRST.indexOf(b);
  if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  return a.localeCompare(b);
};

type Props = { state: SceneState; ir: Composition; id: string };

export function NodeDetail({ state, ir, id }: Props) {
  const node = state.nodes[id];
  if (node === undefined) return null;
  const report = whyReport(state, id, ir);
  const names = Object.keys(node.props).sort(order);
  const verdict = report.shown
    ? report.drawn > 0
      ? `Drawn with ${report.drawn} draw op${report.drawn === 1 ? '' : 's'}${report.onCanvas === false ? ', but outside the canvas' : ''}.`
      : 'Shown, but it draws nothing itself (a group, or an empty node).'
    : `Not drawn: ${blocker(report)}.`;
  const box = report.position.box;
  return (
    <section class="detail" aria-label={`Node ${id}`}>
      <div class="detail-head">
        <h3 class="detail-id">{id}</h3>
        <span class="chip">{node.type}</span>
        <span class="chip" data-tone={report.shown ? 'good' : 'muted'}>
          {report.shown ? 'Shown' : 'Hidden'}
        </span>
      </div>
      <p class="detail-verdict">{verdict}</p>
      <dl class="facts num">
        <div>
          <dt>Origin on canvas</dt>
          <dd>
            {fmt(report.position.world[0])}, {fmt(report.position.world[1])}
          </dd>
        </div>
        {box !== null && (
          <div>
            <dt>Box</dt>
            <dd>
              {fmt(box.width)} × {fmt(box.height)} at {fmt(box.x)}, {fmt(box.y)}
            </dd>
          </div>
        )}
        <div>
          <dt>Opacity</dt>
          <dd>
            {fmt(report.opacity.own)}
            {report.opacity.own !== report.opacity.effective && ` · ${fmt(report.opacity.effective)} with its parents`}
          </dd>
        </div>
        <div>
          <dt>Local time</dt>
          <dd>
            {fmt(node.local)} s{node.window !== null && ` · window ${fmt(node.window[0])} to ${fmt(node.window[1])} s`}
          </dd>
        </div>
        {report.layout.facts.map((fact) => (
          <div key={fact}>
            <dt>Layout</dt>
            <dd>{fact}</dd>
          </div>
        ))}
      </dl>
      {Object.entries(node.errors).map(([name, message]) => (
        <p key={name} class="detail-error">
          <strong>{name}:</strong> {message}
        </p>
      ))}
      <h4 class="detail-sub" id="props-title">
        Resolved values
      </h4>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1) */}
      <section class="props-box" aria-labelledby="props-title" tabIndex={0}>
        <dl class="props num">
          {names.slice(0, MAX_PROPS).map((name) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{short(node.props[name])}</dd>
            </div>
          ))}
        </dl>
      </section>
      {names.length > MAX_PROPS && <p class="muted small">And {names.length - MAX_PROPS} more.</p>}
    </section>
  );
}
