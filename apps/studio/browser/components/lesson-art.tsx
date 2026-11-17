/** A still of what a lesson looks like: a triangle, its base marked, its height dashed. Decorative. */
export function LessonArt() {
  return (
    <svg class="lesson-art" viewBox="0 0 480 300" aria-hidden="true" focusable="false">
      <rect width="480" height="300" rx="28" fill="var(--surface)" />
      <path d="M120 218 H340 L230 78 Z" fill="none" stroke="var(--ink)" stroke-width="4" stroke-linejoin="round" />
      <path d="M120 218 H340" stroke="var(--accent)" stroke-width="9" stroke-linecap="round" />
      <path d="M230 218 V78" stroke="var(--accent-2)" stroke-width="4" stroke-dasharray="3 10" stroke-linecap="round" />
      <path d="M230 218 h14 v-14" fill="none" stroke="var(--accent-2)" stroke-width="3" />
      <text x="240" y="268" text-anchor="middle" class="lesson-art-formula">
        A = ½ × base × height
      </text>
      <rect x="150" y="280" width="180" height="5" rx="2.5" fill="var(--hair)" />
      <rect x="150" y="280" width="104" height="5" rx="2.5" fill="var(--accent)" />
    </svg>
  );
}
