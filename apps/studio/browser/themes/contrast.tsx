/** A theme's contrast results: a one-line verdict, and the whole table behind a disclosure. */
import type { THEME_REPORTS } from 'virtual:theme-report';
import { CheckIcon, CloseIcon } from '../components/icons.tsx';

export type Report = (typeof THEME_REPORTS)[number];

/** The fewest and the lowest of a theme's results, for the verdict. */
export function verdict(report: Report): {
  all: boolean;
  passed: number;
  total: number;
  lowest: Report['contrast'][number];
} {
  const total = report.contrast.length;
  const passed = report.contrast.filter((r) => r.pass).length;
  // The pair that comes closest to its limit, as a ratio of what it needs.
  const lowest = report.contrast.reduce((a, b) => (b.ratio / b.min < a.ratio / a.min ? b : a));
  return { all: passed === total, passed, total, lowest };
}

export function Contrast({ report }: { report: Report }) {
  const v = verdict(report);
  return (
    <div class="contrast">
      <p class="contrast-verdict" data-pass={v.all}>
        {v.all ? <CheckIcon size={18} /> : <CloseIcon size={18} />}
        <span>
          {v.all ? `All ${v.total} text pairs pass WCAG AA` : `${v.passed} of ${v.total} text pairs pass WCAG AA`}
          <span class="muted num">
            {' '}
            · closest: {v.lowest.pair} at {v.lowest.ratio}:1
          </span>
        </span>
      </p>
      <details class="contrast-details">
        <summary>Contrast results</summary>
        <table class="contrast-table num">
          <caption class="sr-only">Contrast of each text color on its ground in {report.name}</caption>
          <thead>
            <tr>
              <th scope="col">Text on ground</th>
              <th scope="col">Ratio</th>
              <th scope="col">Needs</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {report.contrast.map((r) => (
              <tr key={r.pair}>
                <th scope="row">
                  {r.pair}
                  <span class="muted"> {r.use}</span>
                </th>
                <td>{r.ratio}:1</td>
                <td>{r.min}:1</td>
                <td data-pass={r.pass}>{r.pass ? 'Pass' : 'Fail'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
