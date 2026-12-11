import fs from 'fs/promises';
import path from 'path';
import type { PoolClient } from 'pg';
import { query, withTransaction } from './db.js';
import { logger } from './logger.js';

export type BreakMusicTrackRow = {
  id: number;
  title: string;
  artist: string | null;
  genre: string | null;
  duration_ms: number | null;
  file_path: string;
};

export function rotateBreakPlaylistToFront<T>(tracks: T[], index: number): T[] {
  if (index <= 0 || index >= tracks.length) return tracks;
  return [...tracks.slice(index), ...tracks.slice(0, index)];
}

export function isPositiveTrackId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function validateBreakTrackIds(value: unknown, allowEmpty = false): number[] {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0) || !value.every(isPositiveTrackId)) {
    throw Object.assign(new Error('trackIds must be an array of positive safe integers' + (allowEmpty ? '' : ' with at least one track')), { status: 400 });
  }
  return value;
}

export async function getOrderedBreakTracks(trackIds: number[], client?: PoolClient): Promise<BreakMusicTrackRow[]> {
  if (!trackIds.length) return [];
  const sql = `SELECT t.id, t.title, t.artist, t.genre, t.duration_ms, t.file_path
       FROM unnest($1::bigint[]) WITH ORDINALITY AS requested(id, position)
       JOIN break_music_tracks t ON t.id = requested.id
      ORDER BY requested.position
      ${client ? 'FOR KEY SHARE OF t' : ''}`;
  const result = client
    ? await client.query<BreakMusicTrackRow>(sql, [trackIds])
    : await query<BreakMusicTrackRow>(sql, [trackIds]);
  return result.rows;
}

export async function saveBreakMusicPlaylist(name: string, trackIds: number[]) {
  validateBreakTrackIds(trackIds);
  return withTransaction(async (client) => {
    const tracks = await getOrderedBreakTracks(trackIds, client);
    if (tracks.length !== trackIds.length) {
      throw Object.assign(new Error('One or more tracks no longer exist. Refresh the break music library and retry.'), { status: 400 });
    }
    const playlist = await client.query<{ id: number }>(
      `INSERT INTO break_music_playlists(name) VALUES($1)
       ON CONFLICT (name) DO UPDATE SET updated_at = now()
       RETURNING id`,
      [name]
    );
    const playlistId = playlist.rows[0].id;
    await client.query('DELETE FROM break_music_playlist_tracks WHERE playlist_id = $1', [playlistId]);
    await client.query(
      `INSERT INTO break_music_playlist_tracks(playlist_id, track_id, file_path, position)
       SELECT $1, requested.id, t.file_path, requested.position - 1
         FROM unnest($2::int[]) WITH ORDINALITY AS requested(id, position)
         JOIN break_music_tracks t ON t.id = requested.id`,
      [playlistId, trackIds]
    );
    return { playlistId, tracks };
  });
}

// ---- Relinking saved playlists after files move ----

// Path segments, lower-cased, with either slash style, so a Docker path (/media/break/Pop/a.mp3)
// can be compared with a Station path (D:\Music\Break\Pop\a.mp3).
function pathSegments(filePath: string): string[] {
  return filePath.split(/[\\/]+/).filter(Boolean).map((segment) => segment.toLowerCase());
}

function sharedTrailingSegments(a: string[], b: string[]): number {
  let count = 0;
  while (count < a.length && count < b.length && a[a.length - 1 - count] === b[b.length - 1 - count]) count++;
  return count;
}

// Picks the library track whose path ends the same way as the old path: same file name, then as
// many matching parent folders as possible. A tie for the best match is ambiguous, so no match.
export function findMovedBreakTrack(oldPath: string, tracks: { id: number; file_path: string }[]): number | null {
  const wanted = pathSegments(oldPath);
  if (!wanted.length) return null;
  let bestId: number | null = null;
  let bestScore = 0;
  let tie = false;
  for (const track of tracks) {
    const score = sharedTrailingSegments(wanted, pathSegments(track.file_path));
    if (score === 0) continue;
    if (score > bestScore) {
      bestScore = score;
      bestId = track.id;
      tie = false;
    } else if (score === bestScore && track.id !== bestId) {
      tie = true;
    }
  }
  return tie ? null : bestId;
}

// Lines of an M3U playlist that name files (comments and directives start with #).
export function parseM3uPaths(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

// Saved playlists that lost every entry before entries kept their paths (or after the folder was
// removed) are refilled from the M3U file exported next to them, when one exists.
async function restoreEmptyPlaylistsFromM3u(playlistsFolder: string, fileNameFor: (name: string) => string) {
  const empty = await query<{ id: number; name: string }>(
    `SELECT p.id, p.name FROM break_music_playlists p
      WHERE NOT EXISTS (SELECT 1 FROM break_music_playlist_tracks pt WHERE pt.playlist_id = p.id)`
  );
  let restored = 0;
  for (const playlist of empty.rows) {
    let text: string;
    try {
      text = await fs.readFile(path.join(playlistsFolder, `${fileNameFor(playlist.name)}.m3u`), 'utf8');
    } catch {
      continue;
    }
    const paths = parseM3uPaths(text);
    if (!paths.length) continue;
    await query(
      `INSERT INTO break_music_playlist_tracks(playlist_id, track_id, file_path, position)
       SELECT $1, NULL, requested.file_path, requested.position - 1
         FROM unnest($2::text[]) WITH ORDINALITY AS requested(file_path, position)
       ON CONFLICT DO NOTHING`,
      [playlist.id, paths]
    );
    restored++;
  }
  return restored;
}

// Points saved playlist entries whose track row is gone back at the library track for the same
// file in its new location. Returns how many entries were relinked.
export async function relinkBreakPlaylists(options: { playlistsFolder?: string; fileNameFor?: (name: string) => string } = {}) {
  if (options.playlistsFolder && options.fileNameFor) {
    try {
      await restoreEmptyPlaylistsFromM3u(options.playlistsFolder, options.fileNameFor);
    } catch (error) {
      logger.warn('[break-music] Could not restore playlists from M3U files:', error);
    }
  }
  const unlinked = await query<{ playlist_id: number; position: number; file_path: string }>(
    `SELECT playlist_id, position, file_path FROM break_music_playlist_tracks
      WHERE track_id IS NULL AND file_path IS NOT NULL`
  );
  if (!unlinked.rows.length) return 0;
  const library = await query<{ id: number; file_path: string }>(`SELECT id, file_path FROM break_music_tracks`);
  const byFileName = new Map<string, { id: number; file_path: string }[]>();
  for (const track of library.rows) {
    const name = pathSegments(track.file_path).at(-1);
    if (!name) continue;
    const list = byFileName.get(name);
    if (list) list.push(track);
    else byFileName.set(name, [track]);
  }
  let relinked = 0;
  for (const entry of unlinked.rows) {
    const candidates = byFileName.get(pathSegments(entry.file_path).at(-1) ?? '') ?? [];
    const trackId = findMovedBreakTrack(entry.file_path, candidates);
    if (trackId == null) continue;
    await query(
      `UPDATE break_music_playlist_tracks SET track_id = $3
        WHERE playlist_id = $1 AND position = $2 AND track_id IS NULL`,
      [entry.playlist_id, entry.position, trackId]
    );
    relinked++;
  }
  if (relinked) logger.info(`[break-music] Relinked ${relinked} saved playlist entr${relinked === 1 ? 'y' : 'ies'} to moved files`);
  return relinked;
}
