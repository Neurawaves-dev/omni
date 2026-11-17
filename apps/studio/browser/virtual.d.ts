/** The theme menu's entries, generated at build time from @omni/themes (scripts/ui-themes.ts). */
declare module 'virtual:themes' {
  export const THEMES: readonly {
    id: string;
    name: string;
    mode: 'light' | 'dark';
    /** bg, surface, accent, ink as sRGB hex. */
    swatch: [string, string, string, string];
  }[];
}

/** What the theme gallery shows about each built-in theme, computed at build time (scripts/ui-themes.ts). */
declare module 'virtual:theme-report' {
  export const THEME_REPORTS: readonly {
    id: string;
    name: string;
    description: string;
    mode: 'light' | 'dark';
    fonts: string[];
    contrast: { use: string; pair: string; ratio: number; min: number; pass: boolean }[];
    swatch: { role: string; color: string }[];
  }[];
}
