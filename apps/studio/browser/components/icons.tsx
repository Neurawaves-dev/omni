/** Small line icons, 20 px, drawn with currentColor. Always decorative: the control carries the label. */
import type { ComponentChildren } from 'preact';

type IconProps = { size?: number };

const icon =
  (paths: ComponentChildren) =>
  ({ size = 20 }: IconProps) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths}
    </svg>
  );

export const PaletteIcon = icon(
  <>
    <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4-4-7.4-9-7.4Z" />
    <circle cx="7.5" cy="11" r="1" fill="currentColor" stroke="none" />
    <circle cx="10" cy="7" r="1" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="7" r="1" fill="currentColor" stroke="none" />
  </>,
);

export const UserIcon = icon(
  <>
    <circle cx="12" cy="8" r="3.6" />
    <path d="M4.5 20c.6-3.6 3.5-5.6 7.5-5.6s6.9 2 7.5 5.6" />
  </>,
);

export const CheckIcon = icon(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const MicIcon = icon(
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
  </>,
);
export const MicOffIcon = icon(
  <path d="M9 9v2a3 3 0 0 0 4.6 2.5M15 10V6a3 3 0 0 0-5.8-1M5.5 11.5a6.5 6.5 0 0 0 10.4 5.2M18.5 11.5c0 .9-.2 1.7-.5 2.4M12 18v3M4 4l16 16" />,
);
export const HandIcon = icon(<rect x="6" y="6" width="12" height="12" rx="2.5" />);
export const SendIcon = icon(<path d="M4 12 20 4l-5 16-3.2-6.6L4 12Zm7.8 1.4L20 4" />);
export const AlertIcon = icon(
  <>
    <path d="M12 4 3 19.5h18L12 4Z" />
    <path d="M12 10v4.5M12 17v.2" />
  </>,
);
export const InfoIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8v.2" />
  </>,
);
export const WalletIcon = icon(
  <>
    <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3" />
    <path d="M4 7.5V17a2 2 0 0 0 2 2h12a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 1 4 7.5Z" />
    <circle cx="15.5" cy="13.5" r="1" fill="currentColor" stroke="none" />
  </>,
);
export const SignOutIcon = icon(<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h10" />);

export const PlayIcon = icon(<path d="M8 5.5v13l11-6.5-11-6.5Z" fill="currentColor" />);
export const PauseIcon = icon(
  <>
    <rect x="7" y="5" width="3.6" height="14" rx="1" fill="currentColor" stroke="none" />
    <rect x="13.4" y="5" width="3.6" height="14" rx="1" fill="currentColor" stroke="none" />
  </>,
);
export const StepBackIcon = icon(<path d="M7 5v14M18 6.5v11L10 12l8-5.5Z" />);
export const StepForwardIcon = icon(<path d="M17 5v14M6 6.5v11L14 12 6 6.5Z" />);
export const RepeatIcon = icon(
  <path d="M4 11V9.5A2.5 2.5 0 0 1 6.5 7H19m0 0-3-3m3 3-3 3M20 13v1.5a2.5 2.5 0 0 1-2.5 2.5H5m0 0 3 3m-3-3 3-3" />,
);
export const DownloadIcon = icon(<path d="M12 4v11m0 0 4-4m-4 4-4-4M5 19h14" />);
export const TrashIcon = icon(<path d="M5 7h14M10 7V5h4v2m-8 0 .8 12h8.4L18 7M10 11v5m4-5v5" />);
export const FilmIcon = icon(
  <>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M10.2 9.4v5.2l4.3-2.6-4.3-2.6Z" fill="currentColor" />
  </>,
);
export const UploadIcon = icon(<path d="M12 16V5m0 0-4 4m4-4 4 4M5 19h14" />);
export const CloseIcon = icon(<path d="M6 6l12 12M18 6 6 18" />);

/** The product mark: a ring with a bright spot, in the accent. */
export function Mark({ size = 28 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="9" fill="var(--accent)" />
      <circle cx="16" cy="16" r="8" fill="none" stroke="var(--on-accent)" stroke-width="3" />
      <circle cx="20.5" cy="11.5" r="2.6" fill="var(--on-accent)" />
    </svg>
  );
}
