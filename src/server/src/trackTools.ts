import fs from 'node:fs/promises';
import path from 'node:path';
import { query, upsertArtist, upsertExternalTrack, withTransaction } from './db.js';
import { extractYouTubeVideoId } from './youtubeId.js';
import {
  DEFAULT_LIBRARY_PARSE_MODE, isLibraryParseMode, parseFromFilename, type LibraryParseMode,
} from './parsing.js';
import { resolveExistingMediaPath } from './routes/media.js';
import { parseZipMediaRef } from './zipMediaRef.js';

// Host tools for fixing the library during a show: rename a local track's file(s) to the
// library's filename format, or mark a track bad so it is hidden from search. Admin then
// restores bad tracks or deletes their files.

const requestError = (message: string, status: number) => Object.assign(new Error(message), { status });

const READ_ONLY_MESSAGE =
  'KaraokeDock cannot change files in this library folder. Map the folder read/write in Docker to rename or delete files.';
const MAX_REASON_LENGTH = 300;
const MAX_FIELD_LENGTH = 200;
// Characters Windows, macOS and Linux shares cannot all store in a filename.
const UNSAFE_FILENAME_CHARS = /[/\\:*?"<>|\u0000-\u001f]/;

type TrackRow = {
  id: number;
  source: string | null;
  kind: 'mp4' | 'cdgmp3';
  title: string | null;
  artist: string | null;
  disc_id: string | null;
  basename: string | null;
  path: string | null;
  file_mp4: string | null;
  file_cdg: string | null;
  file_mp3: string | null;
  external_url: string | null;
  library_id: number | null;
  parse_mode: string | null;
  bad_marked_at: Date | null;
  bad_reason: string | null;
  bad_marked_by: string | null;
  files_deleted_at: Date | null;
};

async function loadTrack(id: number, client?: { query: typeof query }): Promise<TrackRow> {
  const run = client ? client.query.bind(client) : query;
  const result = await run<TrackRow>(
    `SELECT t.id, t.source, t.kind, t.title, a.name AS artist, t.disc_id, t.basename, t.path,
            t.file_mp4, t.file_cdg, t.file_mp3, t.external_url, t.library_id, l.parse_mode,
            t.bad_marked_at, t.bad_reason, t.bad_marked_by, t.files_deleted_at
       FROM tracks t
       LEFT JOIN artists a ON a.id = t.artist_id
       LEFT JOIN libraries l ON l.id = t.library_id
      WHERE t.id = $1`,
    [id],
  );
  if (!result.rows[0]) throw requestError('Track not found', 404);
  return result.rows[0];
}

const isLocal = (track: Pick<TrackRow, 'source' | 'external_url'>) =>
  !track.external_url && (track.source == null || track.source === 'local');

function parseModeOf(track: Pick<TrackRow, 'parse_mode'>): LibraryParseMode {
  return isLibraryParseMode(track.parse_mode) ? track.parse_mode : DEFAULT_LIBRARY_PARSE_MODE;
}

export type TrackNameFields = { discId: string | null; artist: string | null; title: string | null };

export function modeUsesDiscId(mode: LibraryParseMode): boolean {
  return mode.includes('discid');
}

/** The filename (without extension) a track gets in a library using `mode`. */
export function buildLibraryFilename(mode: LibraryParseMode, fields: TrackNameFields): string {
  const clean = (label: string, value: string | null) => {
    const text = (value ?? '').trim().replace(/\s+/g, ' ');
    if (!text) throw requestError(`${label} is required`, 400);
    if (text.length > MAX_FIELD_LENGTH) throw requestError(`${label} must be ${MAX_FIELD_LENGTH} characters or fewer`, 400);
    if (UNSAFE_FILENAME_CHARS.test(text)) throw requestError(`${label} cannot contain / \\ : * ? " < > |`, 400);
    return text;
  };
  const artist = clean('Artist', fields.artist);
  const title = clean('Title', fields.title);
  const disc = modeUsesDiscId(mode) ? clean('Disc ID', fields.discId) : null;
  const parts: Record<LibraryParseMode, string[]> = {
    'discid-artist-title': [disc!, artist, title],
    'discid-title-artist': [disc!, title, artist],
    'artist-title-discid': [artist, title, disc!],
    'title-artist-discid': [title, artist, disc!],
    'artist-title': [artist, title],
    'title-artist': [title, artist],
    'discid_title_artist': [disc!, title, artist],
  };
  const name = parts[mode].join(mode === 'discid_title_artist' ? '_' : ' - ');
  if (name.startsWith('.')) throw requestError('The filename cannot start with a dot', 400);

  // The next library scan reads the name back; it must give the same disc ID, artist and title.
  const parsed = parseFromFilename(`${name}.x`, mode);
  const same = (a: string | null, b: string | null) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
  if (!same(parsed.artist, artist) || !same(parsed.title, title) || (disc != null && !same(parsed.discId, disc))) {
    const separator = mode === 'discid_title_artist' ? 'an underscore (_)' : '" - "';
    throw requestError(`The fields cannot contain ${separator}, which this library uses to separate them`, 400);
  }
  return name;
}

/** Existing on-disk files of a local track, as stored in the database and as found on disk. */
function trackFiles(track: TrackRow): Array<{ stored: string; role: 'mp4' | 'zip' | 'cdg' | 'mp3' }> {
  if (track.kind === 'mp4' && track.file_mp4) return [{ stored: track.file_mp4, role: 'mp4' }];
  const zip = track.file_cdg ? parseZipMediaRef(track.file_cdg) : null;
  if (zip) return [{ stored: zip.zipPath, role: 'zip' }];
  if (track.file_cdg && track.file_mp3) {
    return [{ stored: track.file_cdg, role: 'cdg' }, { stored: track.file_mp3, role: 'mp3' }];
  }
  return [];
}

function fsError(error: unknown): Error {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') return requestError(READ_ONLY_MESSAGE, 409);
  if (code === 'ENOENT') return requestError('The track file is missing on disk. Rescan the library.', 409);
  return error instanceof Error ? error : new Error(String(error));
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.lstat(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export type TrackToolsInfo = {
  id: number;
  source: string;
  kind: string;
  title: string | null;
  artist: string | null;
  discId: string | null;
  fileName: string | null;
  externalUrl: string | null;
  parseMode: LibraryParseMode | null;
  usesDiscId: boolean;
  canRename: boolean;
  canMarkBad: boolean;
  bad: { reason: string | null; markedAt: string; markedBy: string | null } | null;
};

export async function getTrackToolsInfo(id: number): Promise<TrackToolsInfo> {
  const track = await loadTrack(id);
  const local = isLocal(track);
  const mode = local ? parseModeOf(track) : null;
  return {
    id: track.id,
    source: local ? 'local' : track.source ?? 'external',
    kind: track.kind,
    title: track.title,
    artist: track.artist,
    discId: track.disc_id,
    fileName: local ? track.basename : null,
    externalUrl: local ? null : track.external_url,
    parseMode: mode,
    usesDiscId: mode ? modeUsesDiscId(mode) : false,
    canRename: local && !track.files_deleted_at && trackFiles(track).length > 0,
    // KaraFun songs come from a subscription catalog; there is nothing to fix or hide there.
    canMarkBad: track.source !== 'karafun',
    bad: track.bad_marked_at
      ? { reason: track.bad_reason, markedAt: track.bad_marked_at.toISOString(), markedBy: track.bad_marked_by }
      : null,
  };
}

/**
 * Renames a local track's file(s) to the library's filename format and updates its row, so the
 * next scan finds the same track (and its queue history) under the new name.
 */
export async function renameTrackFiles(id: number, fields: TrackNameFields) {
  const track = await loadTrack(id);
  if (!isLocal(track)) throw requestError('Only local library tracks can be renamed', 400);
  if (track.files_deleted_at) throw requestError('This track\'s files were deleted', 409);
  const files = trackFiles(track);
  if (!files.length || !track.basename) throw requestError('This track has no file to rename', 409);

  const mode = parseModeOf(track);
  const stem = buildLibraryFilename(mode, fields);
  const parsed = parseFromFilename(`${stem}.x`, mode);

  const moves = files.map((file) => {
    const actual = resolveExistingMediaPath(file.stored);
    if (!actual) throw requestError('The track file is missing on disk. Rescan the library.', 409);
    const ext = path.extname(file.stored);
    return {
      ...file,
      from: actual,
      to: path.join(path.dirname(actual), `${stem}${ext}`),
      storedTo: path.join(path.dirname(file.stored), `${stem}${ext}`),
    };
  });
  const newBasename = path.basename(moves[0].storedTo);
  if (Buffer.byteLength(newBasename) > 250) throw requestError('The new filename is too long', 400);
  if (moves.every((move) => move.from === move.to)) {
    return { ok: true, unchanged: true, fileName: track.basename };
  }

  // Refuse to overwrite another file; a change of letter case alone is allowed.
  for (const move of moves) {
    if (move.from !== move.to && move.from.toLowerCase() !== move.to.toLowerCase() && await exists(move.to)) {
      throw requestError(`A file named "${path.basename(move.to)}" already exists in that folder`, 409);
    }
  }
  const taken = await query<{ id: number }>(
    `SELECT id FROM tracks WHERE kind = $1 AND path = $2 AND basename = $3 AND id <> $4 AND external_url IS NULL LIMIT 1`,
    [track.kind, track.path, newBasename, id],
  );
  if (taken.rows.length) throw requestError(`Another track already uses the name "${newBasename}"`, 409);

  const done: typeof moves = [];
  try {
    for (const move of moves) {
      await fs.rename(move.from, move.to);
      done.push(move);
    }
  } catch (error) {
    await undoMoves(done);
    throw fsError(error);
  }

  const stored = (role: string) => moves.find((move) => move.role === role)?.storedTo;
  const zip = stored('zip');
  try {
    await withTransaction(async (client) => {
      const artistId = parsed.artist ? await upsertArtist(parsed.artist) : null;
      await client.query(
        `UPDATE tracks SET basename = $2, title = $3, disc_id = $4, artist_id = COALESCE($5, artist_id),
                file_mp4 = $6, file_cdg = $7, file_mp3 = $8
          WHERE id = $1`,
        [
          id, newBasename, parsed.title, parsed.discId, artistId,
          track.kind === 'mp4' ? stored('mp4') : null,
          zip ? track.file_cdg!.replace(parseZipMediaRef(track.file_cdg!)!.zipPath, zip) : stored('cdg') ?? null,
          zip ? track.file_mp3!.replace(parseZipMediaRef(track.file_mp3!)?.zipPath ?? '', zip) : stored('mp3') ?? null,
        ],
      );
    });
  } catch (error) {
    await undoMoves(done);
    throw error;
  }
  return {
    ok: true, unchanged: false, fileName: newBasename,
    title: parsed.title, artist: parsed.artist, discId: parsed.discId,
  };
}

async function undoMoves(moves: Array<{ from: string; to: string }>) {
  for (const move of [...moves].reverse()) {
    await fs.rename(move.to, move.from).catch((error) => {
      console.error(`Could not undo rename of ${move.from}:`, error);
    });
  }
}

function cleanReason(reason: unknown): string | null {
  if (reason != null && typeof reason !== 'string') throw requestError('reason must be text', 400);
  const text = (reason ?? '').trim().replace(/\s+/g, ' ');
  if (text.length > MAX_REASON_LENGTH) throw requestError(`reason must be ${MAX_REASON_LENGTH} characters or fewer`, 400);
  return text || null;
}

/** Hides a track from search and requests until an admin restores it or deletes its files. */
export async function markTrackBad(id: number, reason: unknown, markedBy: string | null) {
  const text = cleanReason(reason);
  const track = await loadTrack(id);
  if (track.source === 'karafun') throw requestError('KaraFun songs cannot be marked bad', 400);
  await query(
    `UPDATE tracks SET bad_marked_at = COALESCE(bad_marked_at, NOW()), bad_reason = $2, bad_marked_by = $3
      WHERE id = $1`,
    [id, text, markedBy],
  );
  return { ok: true, trackId: id };
}

/** Marks a Karaoke Nerds result bad before it was ever queued, so it stops appearing in search. */
export async function markExternalTrackBad(
  body: { url?: unknown; title?: unknown; artist?: unknown; brand?: unknown; reason?: unknown },
  markedBy: string | null,
) {
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!url || !title) throw requestError('url and title are required', 400);
  if (!extractYouTubeVideoId(url)) throw requestError('Only YouTube videos can be marked bad', 400);
  const artist = typeof body.artist === 'string' ? body.artist.trim() : '';
  const brand = typeof body.brand === 'string' ? body.brand.trim() : '';
  const track = await upsertExternalTrack({
    artist_id: artist ? await upsertArtist(artist) : null,
    disc_id: brand || null,
    title,
    external_url: url,
    source: 'karaoke-nerds',
    duration_ms: null,
  });
  return markTrackBad(Number(track.id), body.reason, markedBy);
}

/** YouTube video IDs of external tracks marked bad. */
export async function getBadVideoIds(): Promise<Set<string>> {
  const result = await query<{ external_url: string }>(
    `SELECT external_url FROM tracks
      WHERE bad_marked_at IS NOT NULL AND external_url IS NOT NULL AND source IS DISTINCT FROM 'karafun'`,
  );
  return new Set(result.rows.map((row) => extractYouTubeVideoId(row.external_url)).filter((id): id is string => !!id));
}

export async function withoutBadVideos<T extends { url?: string | null }>(results: T[]): Promise<T[]> {
  if (!results.length) return results;
  const bad = await getBadVideoIds();
  if (!bad.size) return results;
  return results.filter((result) => {
    const videoId = result.url ? extractYouTubeVideoId(result.url) : null;
    return !videoId || !bad.has(videoId);
  });
}

/** Throws when a track, or the video behind a URL, was marked bad. */
export async function assertTrackRequestable(trackId: number | null, url?: string | null) {
  if (trackId != null) {
    const result = await query<{ bad_marked_at: Date | null }>('SELECT bad_marked_at FROM tracks WHERE id = $1', [trackId]);
    if (result.rows[0]?.bad_marked_at) throw requestError('This song was marked as not working and cannot be requested', 409);
  }
  const videoId = url ? extractYouTubeVideoId(url) : null;
  if (videoId && (await getBadVideoIds()).has(videoId)) {
    throw requestError('This video was marked as not working and cannot be requested', 409);
  }
}

export type BadTrack = {
  id: number;
  source: string;
  kind: string;
  title: string | null;
  artist: string | null;
  discId: string | null;
  fileName: string | null;
  folder: string | null;
  externalUrl: string | null;
  reason: string | null;
  markedAt: string;
  markedBy: string | null;
  filesDeleted: boolean;
  queued: boolean;
};

export async function listBadTracks(): Promise<BadTrack[]> {
  const result = await query<TrackRow & { queued: boolean }>(
    `SELECT t.id, t.source, t.kind, t.title, a.name AS artist, t.disc_id, t.basename, t.path, t.external_url,
            t.bad_marked_at, t.bad_reason, t.bad_marked_by, t.files_deleted_at,
            EXISTS (SELECT 1 FROM queue q WHERE q.track_id = t.id AND q.status IN ('queued', 'playing')) AS queued
       FROM tracks t
       LEFT JOIN artists a ON a.id = t.artist_id
      WHERE t.bad_marked_at IS NOT NULL
      ORDER BY t.bad_marked_at DESC, t.id DESC`,
  );
  return result.rows.map((track) => ({
    id: track.id,
    source: isLocal(track) ? 'local' : track.source ?? 'external',
    kind: track.kind,
    title: track.title,
    artist: track.artist,
    discId: track.disc_id,
    fileName: isLocal(track) ? track.basename : null,
    folder: isLocal(track) ? track.path : null,
    externalUrl: isLocal(track) ? null : track.external_url,
    reason: track.bad_reason,
    markedAt: track.bad_marked_at!.toISOString(),
    markedBy: track.bad_marked_by,
    filesDeleted: !!track.files_deleted_at,
    queued: track.queued,
  }));
}

export async function restoreBadTrack(id: number) {
  const track = await loadTrack(id);
  if (!track.bad_marked_at) return { ok: true, trackId: id };
  if (track.files_deleted_at) throw requestError('This track\'s files were deleted, so it cannot be restored', 409);
  await query(
    'UPDATE tracks SET bad_marked_at = NULL, bad_reason = NULL, bad_marked_by = NULL WHERE id = $1',
    [id],
  );
  return { ok: true, trackId: id };
}

/**
 * Deletes a bad local track's file(s). The row is removed too unless queue history refers to it;
 * then it stays, hidden, so past performances keep their song details.
 */
export async function deleteBadTrackFiles(id: number) {
  const track = await loadTrack(id);
  if (!track.bad_marked_at) throw requestError('Only tracks marked bad can be deleted', 409);
  if (!isLocal(track)) throw requestError('Only local library files can be deleted', 400);
  const active = await query('SELECT 1 FROM queue WHERE track_id = $1 AND status IN (\'queued\', \'playing\') LIMIT 1', [id]);
  if (active.rows.length) throw requestError('This track is in the queue. Remove or replace it there first.', 409);

  if (!track.files_deleted_at) {
    for (const file of trackFiles(track)) {
      const actual = resolveExistingMediaPath(file.stored);
      if (!actual) continue;
      try {
        await fs.unlink(actual);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw fsError(error);
      }
    }
  }
  const referenced = await query('SELECT 1 FROM queue WHERE track_id = $1 LIMIT 1', [id]);
  if (referenced.rows.length) {
    await query('UPDATE tracks SET files_deleted_at = COALESCE(files_deleted_at, NOW()) WHERE id = $1', [id]);
    return { ok: true, trackId: id, removed: false };
  }
  await query('DELETE FROM tracks WHERE id = $1', [id]);
  return { ok: true, trackId: id, removed: true };
}
