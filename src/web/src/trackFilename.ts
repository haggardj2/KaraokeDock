// Mirrors the server's library filename formats so the rename dialog can preview the new name.
export type LibraryParseMode =
  | 'discid-artist-title' | 'discid-title-artist' | 'artist-title-discid' | 'title-artist-discid'
  | 'artist-title' | 'title-artist' | 'discid_title_artist'

export type TrackNameFields = { discId: string; artist: string; title: string }

export function modeUsesDiscId(mode: LibraryParseMode): boolean {
  return mode.includes('discid')
}

const ORDER: Record<LibraryParseMode, Array<keyof TrackNameFields>> = {
  'discid-artist-title': ['discId', 'artist', 'title'],
  'discid-title-artist': ['discId', 'title', 'artist'],
  'artist-title-discid': ['artist', 'title', 'discId'],
  'title-artist-discid': ['title', 'artist', 'discId'],
  'artist-title': ['artist', 'title'],
  'title-artist': ['title', 'artist'],
  'discid_title_artist': ['discId', 'title', 'artist'],
}

/** Human-readable format, e.g. "Disc ID - Artist - Title". */
export function describeLibraryFormat(mode: LibraryParseMode): string {
  const labels: Record<keyof TrackNameFields, string> = { discId: 'Disc ID', artist: 'Artist', title: 'Title' }
  return ORDER[mode].map((field) => labels[field]).join(mode === 'discid_title_artist' ? '_' : ' - ')
}

/** The new filename, keeping the current file's extension. */
export function previewTrackFilename(mode: LibraryParseMode, fields: TrackNameFields, currentFileName: string | null): string {
  const ext = currentFileName?.match(/\.[^.]+$/)?.[0] ?? ''
  const tidy = (value: string) => value.trim().replace(/\s+/g, ' ')
  return ORDER[mode].map((field) => tidy(fields[field]) || `[${field === 'discId' ? 'Disc ID' : field}]`)
    .join(mode === 'discid_title_artist' ? '_' : ' - ') + ext
}
