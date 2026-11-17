/**
 * A button that opens a panel under it (a disclosure, not a menu): focus moves
 * into the panel, Escape or a click outside closes it and returns focus to the
 * button, and tabbing out of the panel closes it. The panel scales in from its
 * button; leaving is instant.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

type PopoverProps = {
  /** Names the panel for screen readers. */
  label: string;
  /** The button's content. */
  button: ComponentChildren;
  /** The button's accessible name, when its content is only an icon or short. */
  buttonLabel?: string;
  buttonClass?: string;
  align?: 'start' | 'end';
  /** Open under the button (default) or over it, for a button near the bottom of the screen. */
  placement?: 'below' | 'above';
  children: (close: () => void) => ComponentChildren;
};

export function Popover({
  label,
  button,
  buttonLabel,
  buttonClass = 'btn btn-ghost',
  align = 'end',
  placement = 'below',
  children,
}: PopoverProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const panel = wrap.current?.querySelector<HTMLElement>('.pop');
    panel?.querySelector<HTMLElement>('input:checked, input, button, a[href]')?.focus();
    const down = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    const focus = (event: FocusEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    document.addEventListener('focusin', focus);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
      document.removeEventListener('focusin', focus);
    };
  }, [open]);

  return (
    <div class="pop-wrap" ref={wrap}>
      <button
        ref={trigger}
        type="button"
        class={buttonClass}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={buttonLabel}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && (
        <dialog
          open
          id={id}
          class="pop"
          aria-label={label}
          data-align={align === 'start' ? 'start' : undefined}
          data-placement={placement === 'above' ? 'above' : undefined}
        >
          {children(close)}
        </dialog>
      )}
    </div>
  );
}
