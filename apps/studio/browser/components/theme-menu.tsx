/** The theme switch: Match system (Clay by day, Clay Night after dark), then every theme, light ones first. */

import { useStore } from '../store.ts';
import { applyTheme, THEMES, type ThemeChoice, themeName, themeStore } from '../theme.ts';
import { CheckIcon, PaletteIcon } from './icons.tsx';
import { Popover } from './popover.tsx';

const light = THEMES.filter((t) => t.mode === 'light');
const dark = THEMES.filter((t) => t.mode === 'dark');

function Row({ id, name, note, swatch }: { id: ThemeChoice; name: string; note?: string; swatch: readonly string[] }) {
  const { choice } = useStore(themeStore);
  return (
    <label class="theme-row">
      <input type="radio" name="theme" value={id} checked={choice === id} onChange={() => applyTheme(id)} />
      <span class="swatch" style={{ '--sw-bg': swatch[0], '--sw-accent': swatch[2] }} aria-hidden="true">
        <i />
        <i />
      </span>
      <span class="theme-name">
        {name}
        {note !== undefined && <small>{note}</small>}
      </span>
      <span class="check">
        <CheckIcon size={18} />
      </span>
    </label>
  );
}

export function ThemeMenu() {
  const { choice } = useStore(themeStore);
  const system = THEMES.find((t) => t.id === 'clay');
  return (
    <Popover
      label="Theme"
      buttonLabel={`Theme: ${themeName(choice)}`}
      buttonClass="btn btn-ghost btn-icon"
      button={<PaletteIcon />}
    >
      {() => (
        <fieldset class="theme-list">
          <legend class="pop-title">Theme</legend>
          <Row id="auto" name="Match system" note="Clay by day, Clay Night after dark" swatch={system?.swatch ?? []} />
          <div class="pop-title" aria-hidden="true">
            Light
          </div>
          {light.map((t) => (
            <Row key={t.id} id={t.id} name={t.name} swatch={t.swatch} />
          ))}
          <div class="pop-title" aria-hidden="true">
            Dark
          </div>
          {dark.map((t) => (
            <Row key={t.id} id={t.id} name={t.name} swatch={t.swatch} />
          ))}
        </fieldset>
      )}
    </Popover>
  );
}
