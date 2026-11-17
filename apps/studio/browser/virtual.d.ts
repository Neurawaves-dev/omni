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
