/** Line icons drawn for this project on a 16 × 16 grid. */
import type { ReactNode } from 'react';

const dot = (cx: number, cy: number, r: number) => <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />;

const ICONS = {
  chevronDown: <path d="M4.5 6.2 8 9.8l3.5-3.6" />,
  chevronRight: <path d="M6.2 4.5 9.8 8l-3.6 3.5" />,
  panelLeft: <path d="M4 3h8a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 3zM6.3 3v10" />,
  panelRight: <path d="M4 3h8a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 3zM9.7 3v10" />,
  clock: (
    <>
      <circle cx="8" cy="8.7" r="5" />
      <path d="M8 6v2.9l1.9 1.1M6.5 1.9h3" />
    </>
  ),
  snapshot: (
    <>
      <path d="M2.5 5.6h2.1l1-1.8h4.8l1 1.8h2.1v7h-11z" />
      <circle cx="8" cy="8.9" r="2.1" />
    </>
  ),
  ratio: <path d="M3.8 3.5h8.4a1.3 1.3 0 0 1 1.3 1.3v6.4a1.3 1.3 0 0 1-1.3 1.3H3.8a1.3 1.3 0 0 1-1.3-1.3V4.8a1.3 1.3 0 0 1 1.3-1.3zM5 8V6.2h1.9M11 8v1.8H9.1" />,
  undo: <path d="M5.6 3.4 2.9 6.1l2.7 2.7M3.1 6.1h6.1a3.6 3.6 0 0 1 0 7.2H6.4" />,
  redo: <path d="m10.4 3.4 2.7 2.7-2.7 2.7M12.9 6.1H6.8a3.6 3.6 0 0 0 0 7.2h2.8" />,
  share: (
    <>
      <circle cx="11.6" cy="3.9" r="1.6" />
      <circle cx="4.4" cy="8" r="1.6" />
      <circle cx="11.6" cy="12.1" r="1.6" />
      <path d="m5.9 7.2 4.2-2.4M5.9 8.8l4.2 2.4" />
    </>
  ),
  upload: <path d="M8 10.2V2.9M5.2 5.6 8 2.8l2.8 2.8M3 9.6v2.6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9.6" />,
  download: <path d="M8 2.8v7.3M5.2 7.4 8 10.2l2.8-2.8M3 9.6v2.6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9.6" />,
  stage: <path d="M8 2.6 4.3 10.4h7.4zM2.5 13.2h11" />,
  film: <path d="M3.8 3.5h8.4a1.3 1.3 0 0 1 1.3 1.3v6.4a1.3 1.3 0 0 1-1.3 1.3H3.8a1.3 1.3 0 0 1-1.3-1.3V4.8a1.3 1.3 0 0 1 1.3-1.3zM5.6 3.5v9M10.4 3.5v9M2.5 8h3.1M10.4 8h3.1" />,
  folder: <path d="M2.5 4.6a1 1 0 0 1 1-1h2.5l1.3 1.5h5.2a1 1 0 0 1 1 1v5.8a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" />,
  plus: <path d="M8 3v10M3 8h10" />,
  ease: <path d="M2.8 12.6C8.4 12.6 7.6 3.4 13.2 3.4" />,
  group: <path d="M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z" />,
  mesh: <path d="M8 2.2 13 5v6l-5 2.8L3 11V5zM3 5l5 2.8L13 5M8 7.8v6" />,
  camera: <path d="M3.4 4.5h5.2a1.4 1.4 0 0 1 1.4 1.4v4.2a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 10.1V5.9a1.4 1.4 0 0 1 1.4-1.4zM10 7.2l4-2v5.6l-4-2" />,
  light: (
    <>
      <circle cx="8" cy="8" r="2.6" />
      <path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1" />
    </>
  ),
  path: (
    <>
      <path d="M4 11.2c0-4.2 8-2.6 8-6.4" />
      <circle cx="4" cy="12.4" r="1.3" />
      <circle cx="12" cy="3.6" r="1.3" />
    </>
  ),
  marker: (
    <>
      <circle cx="8" cy="8" r="4.2" />
      <path d="M8 1.6v3M8 11.4v3M1.6 8h3M11.4 8h3" />
    </>
  ),
  waypoint: <path d="M8 2.6 12.8 8 8 13.4 3.2 8z" />,
  model: <path d="M8 2.2 13 5v6l-5 2.8L3 11V5zM5.5 6.4 8 7.8l2.5-1.4" />,
  pencil: <path d="m3 13 .6-2.8 7.1-7.1 2.2 2.2-7.1 7.1zM9.5 4.3l2.2 2.2" />,
  eye: (
    <>
      <path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4-6.2-4-6.2-4z" />
      <circle cx="8" cy="8" r="1.8" />
    </>
  ),
  eyeOff: <path d="M6.4 4.2A6.6 6.6 0 0 1 8 4c3.9 0 6.2 4 6.2 4a10.6 10.6 0 0 1-1.6 2M10.2 11.5A6 6 0 0 1 8 12c-3.9 0-6.2-4-6.2-4a10.4 10.4 0 0 1 2.6-2.8M2.8 2.8l10.4 10.4" />,
  trash: <path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.3 4.5l.5 8.2a.8.8 0 0 0 .8.8h4.8a.8.8 0 0 0 .8-.8l.5-8.2" />,
  focus: (
    <>
      <circle cx="8" cy="8" r="1.9" />
      <path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
    </>
  ),
  lock: <path d="M4.7 7h6.6a1.2 1.2 0 0 1 1.2 1.2v4.1a1.2 1.2 0 0 1-1.2 1.2H4.7a1.2 1.2 0 0 1-1.2-1.2V8.2A1.2 1.2 0 0 1 4.7 7zM5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" />,
  play: <path d="M5.2 3.4v9.2l7.6-4.6z" fill="currentColor" />,
  pause: <path d="M4.6 3.4h2.2v9.2H4.6zM9.2 3.4h2.2v9.2H9.2z" fill="currentColor" stroke="none" />,
  stop: <path d="M4.5 4.5h7v7h-7z" fill="currentColor" stroke="none" />,
  expand: <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.3 2.7 9.2 6.8M2.7 13.3l4.1-4.1" />,
  annotate: <path d="m10.7 2.9 2.4 2.4-6.5 6.5-3 .6.6-3zM2.5 14h11" />,
  send: <path d="M8 13V3.4M4 7.2l4-4 4 4" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  check: <path d="m3.2 8.4 3 3 6.6-6.8" />,
  cursor: <path d="m4 2.6 8.4 5-3.6 1-1.5 3.6z" />,
  arrow: <path d="M3.2 12.8 12.4 3.6M7.4 3.4h5.2v5.2" />,
  circle: <circle cx="8" cy="8" r="5.2" />,
  square: <path d="M4 3h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />,
  text: <path d="M3.5 4.2V3h9v1.2M8 3v10M6.2 13h3.6" />,
  eraser: <path d="m6.3 12.9-3.5-3.5 6.1-6.1 4.4 4.4-5.2 5.2zM5.5 12.9h8M6 6.2l4.4 4.4" />,
  pipette: <path d="m9 5.7-5.3 5.3-.7 2 2-.7 5.3-5.3M9.3 4.2l2.5 2.5M10.6 2.9a1.6 1.6 0 0 1 2.5 2.5l-1.8 1.8-2.5-2.5z" />,
  home: <path d="M2.5 7.6 8 2.8l5.5 4.8M4 6.6v6.4h8V6.6" />,
  save: <path d="M3 3h7.6L13 5.4V13H3zM5.4 3v3.3h4.2V3M5.4 13V9.6h5.2V13" />,
  reset: <path d="M3.2 8.2a4.9 4.9 0 1 0 1.5-3.7M3 2.8v3h3" />,
  link: <path d="M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.1 6.9a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.8-.8" />,
  enter: <path d="M6.5 3H12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6.5M2.5 8h7M7.2 5.6 9.6 8l-2.4 2.4" />,
  sphere: (
    <>
      <circle cx="8" cy="8" r="5.4" />
      <path d="M2.6 8c0 1.2 2.4 2.2 5.4 2.2s5.4-1 5.4-2.2" />
    </>
  ),
  pyramid: <path d="M8 2.5 13.4 11.4 8 13.5l-5.4-2.1zM8 2.5v11" />,
  spot: <path d="M6.4 2.5h3.2l3.4 8.4H3zM5.8 13.4h4.4" />,
  bulb: (
    <>
      <circle cx="8" cy="6.6" r="3.4" />
      <path d="M6.6 11.6h2.8M7 13.5h2" />
    </>
  ),
  image: (
    <>
      <path d="M3.8 3h8.4a1.3 1.3 0 0 1 1.3 1.3v7.4a1.3 1.3 0 0 1-1.3 1.3H3.8a1.3 1.3 0 0 1-1.3-1.3V4.3A1.3 1.3 0 0 1 3.8 3zM2.8 11l3-3 2.4 2.4 1.8-1.8 3.2 3.2" />
      {dot(10.4, 6, 0.9)}
    </>
  ),
  search: (
    <>
      <circle cx="7.2" cy="7.2" r="4.2" />
      <path d="m10.3 10.3 3.2 3.2" />
    </>
  ),
  person: (
    <>
      <circle cx="8" cy="3.4" r="1.7" />
      <path d="M8 5.4v4.4M4.9 7.3 8 6.2l3.1 1.1M6 14l2-4.2 2 4.2" />
    </>
  ),
  sliders: (
    <>
      <path d="M2.5 4.6h4.6M10.5 4.6h3M2.5 11.4h3M8.9 11.4h4.6" />
      <circle cx="8.8" cy="4.6" r="1.7" />
      <circle cx="7.2" cy="11.4" r="1.7" />
    </>
  ),
  toolbox: <path d="M3.3 5.6h9.4a1.1 1.1 0 0 1 1.1 1.1v5a1.1 1.1 0 0 1-1.1 1.1H3.3a1.1 1.1 0 0 1-1.1-1.1v-5a1.1 1.1 0 0 1 1.1-1.1zM5.8 5.6V4.4a1.1 1.1 0 0 1 1.1-1.1h2.2a1.1 1.1 0 0 1 1.1 1.1v1.2M2.2 9h11.6M8 8.2v1.6" />,
  stopBlock: <path d="M5.2 2.6h5.6a2.6 2.6 0 0 1 2.6 2.6v5.6a2.6 2.6 0 0 1-2.6 2.6H5.2a2.6 2.6 0 0 1-2.6-2.6V5.2a2.6 2.6 0 0 1 2.6-2.6z" fill="currentColor" stroke="none" />,
  sizeS: dot(8, 8, 1.6),
  sizeM: dot(8, 8, 2.8),
  sizeL: dot(8, 8, 4.2),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {ICONS[name]}
    </svg>
  );
}

/** The icon shown for each kind of thing in the scene. */
export const NODE_ICONS: Record<string, IconName> = {
  group: 'group',
  mesh: 'mesh',
  camera: 'camera',
  light: 'light',
  path: 'path',
  marker: 'marker',
  waypoint: 'waypoint',
  character: 'person',
};
