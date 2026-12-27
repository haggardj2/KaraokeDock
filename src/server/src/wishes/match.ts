// "(Radio Edit)" or "(2011 Remaster)" is the same recording to sing along with; "(piano version)" is not.
const SAME_WORDS = /^(the|album|single|original|radio|main|lp|us|uk|full|length|digital|digitally|remaster(ed)?|mono|stereo|mix|version|edit|\d+)$/;
export const OTHER_WORDS = /\b(live|piano|acoustic|remix|demo|karaoke|instrumental|orchestral)\b/;

function sameRecording(addition: string): boolean {
  const words = addition.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.some((word) => /^(remaster(ed)?|version|edit|mono|stereo)$/.test(word))) return false;
  return /\bremaster(ed)?\b/.test(addition) ? !OTHER_WORDS.test(addition) : words.every((word) => SAME_WORDS.test(word));
}

/** Comparable form of an artist or title: no accents, punctuation, "feat." or remaster and edit suffixes. */
export function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\s[([]?(feat|ft|featuring)\.?\s.*$/, '')
    .replace(/\s*[([]([^)\]]*)[)\]]/g, (all, addition) => (sameRecording(addition) ? '' : all))
    .replace(/\s-\s([^-]*)$/, (all, addition) => (sameRecording(addition) ? '' : all))
    .replace(/['’`´.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/^the /, '')
    .trim();
}

/** The words of a lyric line, without case, accents and punctuation. */
export function words(value: string): string[] {
  return value.normalize('NFKD').replace(/[\p{M}'’`´]/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** How many of the wanted words, or beginnings of words, a name has. */
export function countWords(wanted: string[], name: string): number {
  const own = words(name);
  return wanted.filter((word) => own.some((value) => value.startsWith(word))).length;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function sameName(a: string, b: string): boolean {
  const left = normalize(a);
  return left !== '' && left === normalize(b);
}

/** The title without additions that lyrics sites do not use, such as "(2016 Remaster)" or "(feat. X)". */
export function songTitle(title: string): string {
  return title
    .replace(/\s*[([](feat|ft|featuring)\b[^)\]]*[)\]]/gi, '')
    .replace(/\s*[([][^)\]]*\bremaster(ed)?\b[^)\]]*[)\]]/gi, '')
    .replace(/\s-\s[^-]*\bremaster(ed)?\b.*$/i, '')
    .trim() || title;
}

/** Pairs downloaded files with album tracks by title tag or file name ("03 - Artist - Title.flac"). */
export function matchFiles<
  F extends { path: string; audioTags?: { title?: string | null } | null }, T extends { title: string },
>(files: F[], tracks: T[], artist: string): { file: F; track: T }[] {
  const free = new Set(tracks);
  const matches: { file: F; track: T }[] = [];
  for (const file of files) {
    const name = file.path.split('/').pop()!.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
    const bare = name.replace(/^\d+[\s.-]+/, '');
    const parts = bare.split(/\s+-\s+/);
    const names = [file.audioTags?.title ?? '', name, bare];
    if (parts.length > 1 && sameName(parts[0], artist)) names.push(parts.slice(1).join(' - '));
    const track = [...free].find((row) => names.some((value) => sameName(value, row.title)));
    if (!track) continue;
    free.delete(track);
    matches.push({ file, track });
  }
  return matches;
}

/** One path segment that is safe on Linux and over SMB. */
export function safeSegment(value: string): string {
  const cleaned = value
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 100)
    .replace(/^[. ]+|[. ]+$/g, '');
  return cleaned || 'Unknown';
}
