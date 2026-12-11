import type { CSSProperties } from 'react'

// Icons for where a song comes from: the host's own library, or Karaoke Nerds online videos.
// (KaraFun has its own wordmark in KarafunLogo.)

const inline: CSSProperties = { display: 'inline-block', flexShrink: 0, verticalAlign: 'middle' }

/** Karaoke Nerds' mascot, cropped round from their logo. */
export function KaraokeNerdsIcon({ size = 16, style }: { size?: number; style?: CSSProperties }) {
  return (
    <img
      src="/karaoke-nerds.png"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      style={{ ...inline, borderRadius: '50%', ...style }}
    />
  )
}

/** A folder with a music note, drawn in the text colour so it suits every theme. */
export function LocalLibraryIcon({ size = 16, style }: { size?: number; style?: CSSProperties }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ ...inline, ...style }}
    >
      <path d="M3 7a2 2 0 0 1 2-2h3.6l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M13.5 15.4V10l3 .9" />
      <circle cx="11.9" cy="15.4" r="1.6" />
    </svg>
  )
}
