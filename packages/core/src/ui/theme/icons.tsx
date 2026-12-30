// The panels' one set of line icons: 16-unit grid, 1.6 stroke, always white. Every icon sits beside words that say
// the same thing, so each is hidden from screen readers. No emoji and no icon font.
const WHITE = "#FFFFFF";

type Drawing = { d: string; filled?: boolean };

const DRAWINGS = {
  // Contexts.
  sparkle: { d: "M8 1.8l1.5 4.2 4.2 1.5-4.2 1.5L8 13.2 6.5 9 2.3 7.5 6.5 6z", filled: true },
  chat: { d: "M2.5 4.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2V9a2 2 0 0 1-2 2H7l-3 2.5V11a2 2 0 0 1-1.5-2z" },
  mail: { d: "M3.5 3.5h9a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11V5a1.5 1.5 0 0 1 1.5-1.5zM2.5 5l5.5 4 5.5-4" },
  cursor: { d: "M6 2.5h1.2a.8.8 0 0 1 .8.8v9.4a.8.8 0 0 1-.8.8H6M10 2.5H8.8a.8.8 0 0 0-.8.8M10 13.5H8.8a.8.8 0 0 1-.8-.8M6.5 8h3" },
  star: { d: "M8 1.9l1.8 3.8 4.1.5-3 2.9.8 4.1L8 11.2l-3.7 2 .8-4.1-3-2.9 4.1-.5z", filled: true },
  code: { d: "M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10" },
  doc: { d: "M4 1.8h5l3 3v8.4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1zM9 1.8v3h3M5.5 8.5h5M5.5 11h3.5" },
  globe: { d: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM2 8h12M8 2c1.7 1.7 2.5 3.7 2.5 6S9.7 12.3 8 14M8 2C6.3 3.7 5.5 5.7 5.5 8s.8 4.3 2.5 6" },
  // Actions.
  again: { d: "M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.8h-2.8" },
  undo: { d: "M3 8a5 5 0 1 0 1.6-3.7M3 2.5v2.8h2.8" },
  plus: { d: "M8 3.5v9M3.5 8h9" },
  edit: { d: "M3 13l.6-2.8L10.8 3a1.4 1.4 0 0 1 2 2L5.8 12.4z" },
  hand: { d: "M5.5 8V4a1 1 0 0 1 2 0v3.2V3a1 1 0 0 1 2 0v4.2V4a1 1 0 0 1 2 0v5.5c0 2.5-1.6 4-3.8 4-1.8 0-2.8-.8-3.6-2.2L2.8 9.2a1 1 0 0 1 1.7-1z" },
  eye: { d: "M1.5 8S3.9 3.5 8 3.5 14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" },
  chevron: { d: "M4.5 6.5L8 10l3.5-3.5" },
  play: { d: "M5 3.2v9.6L13 8z", filled: true },
  pause: { d: "M5 3.5h2v9H5zM9 3.5h2v9H9z", filled: true },
  type: { d: "M2.5 4.5h11a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zM4.5 9.5h7M4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01" },
  copy: { d: "M5.5 5.5h7a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1zM2.5 10.5v-7a1 1 0 0 1 1-1h7" },
  post: { d: "M9 2.5h4.5V7M13.5 2.5L7.5 8.5M11.5 9.5V12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12V6A1.5 1.5 0 0 1 4 4.5h2.5" },
  video: { d: "M4 4h4.5a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM10.5 7l3.5-2v6l-3.5-2z" },
  check: { d: "M3 8.5l3.2 3.2L13 4.8" },
  close: { d: "M4 4l8 8M12 4l-8 8" },
  info: { d: "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM8 7.2v3.6M8 5v.2" },
  alert: { d: "M8 2l6.2 11H1.8zM8 6.5v3M8 11.5v.2" },
  camera: { d: "M2.5 5h2l1.2-1.5h4.6L11.5 5h2a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 6.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z" },
  clock: { d: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 4.8V8l2.2 1.4" },
  // The settings window's sections, and its small actions.
  gear: { d: "M12.5 8a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0zM9.8 8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0zM12.5 8h1.9M3.5 8H1.6M8 12.5v1.9M8 3.5V1.6M11.2 11.2l1.3 1.3M4.8 4.8 3.5 3.5M4.8 11.2l-1.3 1.3M11.2 4.8l1.3-1.3" },
  layers: { d: "M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3" },
  tag: { d: "M2.5 2.5h5l6 6-5 5-6-6zM5.5 4.7a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6z" },
  ticket: { d: "M2 5.5A1.5 1.5 0 0 1 3.5 4h9A1.5 1.5 0 0 1 14 5.5v1a1.5 1.5 0 0 0 0 3v1a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 10.5v-1a1.5 1.5 0 0 0 0-3z" },
  key: { d: "M5 8.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM7 9l6-6M11 5l1.5 1.5M9.5 6.5L11 8" },
  shield: { d: "M8 1.8l5 2v4c0 3-2.1 5.3-5 6.4-2.9-1.1-5-3.4-5-6.4v-4z" },
  trash: { d: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.5" },
  next: { d: "M6 3.5L10.5 8 6 12.5" },
  back: { d: "M10 3.5L5.5 8 10 12.5" },
  // The link page's player.
  captions: { d: "M2.5 3.5h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM7.2 6.4a1.6 1.6 0 1 0 0 3.2M11.7 6.4a1.6 1.6 0 1 0 0 3.2" },
  expand: { d: "M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" },
  link: { d: "M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.9.9M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.9-.9" },
  upload: { d: "M8 10.5V2.5M4.8 5.7L8 2.5l3.2 3.2M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" },
  // A spoken version: a wave of bars, and saving its file.
  wave: { d: "M2.5 7v2M5 5v6M7.5 3v10M10 5.5v5M12.5 6.5v3" },
  save: { d: "M8 2.5v8M4.8 7.3L8 10.5l3.2-3.2M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" },
  /** The system's share menu (Message mix's Share audio file): an arrow up out of a box. */
  share: { d: "M8 9.5V2.5M5.2 5.3L8 2.5l2.8 2.8M5 7.5H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-4a1 1 0 0 0-1-1h-1" },
  // A voicemail: a phone's handset.
  phone: { d: "M4.6 2.5h1.9l1 2.9-1.4 1a7 7 0 0 0 3.5 3.5l1-1.4 2.9 1v1.9a1.5 1.5 0 0 1-1.6 1.5A10.6 10.6 0 0 1 3.1 4.1a1.5 1.5 0 0 1 1.5-1.6z" },
} satisfies Record<string, Drawing>;

export type IconName = keyof typeof DRAWINGS;
export const ICON_NAMES = Object.keys(DRAWINGS) as IconName[];

/** A white line icon. It takes a size and nothing else: no color. */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const { d, filled } = DRAWINGS[name] as Drawing;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className="shrink-0"
      fill={filled ? WHITE : "none"}
      stroke={filled ? "none" : WHITE}
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

