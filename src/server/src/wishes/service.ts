import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { query } from '../db.js';
import { logger } from '../logger.js';
import { type FailedImport, findReleaseGroups, Lidarr, Nightingale } from './clients.js';
import { getWishesConfig, type WishesConfig } from './config.js';
import { musicLibrary, type OwnedSong } from './library.js';
import { normalize, safeSegment } from './match.js';
import { copyTagged, readTags } from './tags.js';

// new -> searching -> downloading -> preparing -> ready, or failed from any step
export type WishStatus = 'new' | 'searching' | 'downloading' | 'preparing' | 'ready' | 'failed';

export interface Wish {
  id: number;
  artist: string;
  title: string;
  requested_by: string | null;
  singer_id: string | null;
  status: WishStatus;
  detail: string | null;
  /** Release groups still to try when the current one cannot be found. */
  candidates: string[];
  album_id: number | null;
  command_id: number | null;
  song_path: string | null;
  song_hash: string | null;
  /** Downloads of the current album that Lidarr could not import. */
  bad_copies: number;
  /** Timed lyrics were tried; never more than once per wish. */
  lyrics_timed: boolean;
  /** Chosen from the music folder: its path in there. */
  source_file: string | null;
  created_at: Date;
  step_started_at: Date;
}

type Changes = Partial<Pick<Wish, 'status' | 'detail' | 'candidates' | 'album_id' | 'command_id' | 'song_path' | 'song_hash' | 'bad_copies' | 'lyrics_timed'>>;

const INTERVAL_MS = 15_000;
const MINUTE = 60_000;
// A finished search has this long to show up in the download queue before the next album is tried.
const GRAB_GRACE_MS = 2 * MINUTE;
const LIMITS_MS = { searching: 30 * MINUTE, downloading: 12 * 60 * MINUTE, preparing: 3 * 60 * MINUTE };
const MAX_BAD_COPIES = 3;
const NOT_FOUND = 'Could not find this song';

export class WishProcessor {
  constructor(
    private readonly config: WishesConfig,
    private readonly lidarr = new Lidarr(config),
    private readonly nightingale = new Nightingale(config),
    private readonly releaseGroups = findReleaseGroups,
    private readonly library = musicLibrary(config.musicDir),
  ) {}

  /** One step for one wish; returns what changed. */
  async step(wish: Wish, now = Date.now()): Promise<Changes> {
    const age = now - new Date(wish.step_started_at).getTime();
    switch (wish.status) {
      case 'new': {
        const chosen = wish.source_file && this.library ? this.library.absolute(wish.source_file) : null;
        if (chosen && await stat(chosen).catch(() => null)) return this.handOver(wish, chosen);
        // Trying again starts with a rescan of the artist's folder; the song may be there by now.
        if (wish.command_id && age < LIMITS_MS.searching && !(await this.lidarr.searchFinished(wish.command_id))) {
          return { detail: (await this.lidarr.scanStatus()) ?? 'Checking the music library' };
        }
        const owned = await this.lidarr.findOwned(wish.artist, wish.title);
        if (owned) return this.handOver(wish, owned);
        const unknown = await this.library?.find(wish.artist, wish.title);
        if (unknown) return this.handOver(wish, this.library!.absolute(unknown.file));
        return this.tryNext(wish, await this.releaseGroups(wish.artist, wish.title));
      }
      case 'searching':
      case 'downloading': {
        const albumId = wish.album_id!;
        const file = await this.lidarr.albumTrackPath(albumId, wish.title);
        if (file) {
          await this.lidarr.setMonitored(albumId, false);
          return this.handOver(wish, file);
        }
        const progress = await this.lidarr.progress(albumId);
        const failed = progress === 100 ? await this.lidarr.failedImport(albumId) : null;
        if (failed) return this.replaceBadCopy(wish, failed);
        if (progress !== null && age < LIMITS_MS.downloading) {
          const detail = progress < 100 ? `${progress}%` : (await this.lidarr.scanStatus()) ?? 'Downloaded, being added';
          return { status: 'downloading', detail };
        }
        // Gone from the queue: imported a moment ago, or failed and searched again. Give it the same
        // time as a new search before trying another album.
        if (progress === null && wish.status === 'downloading') return { status: 'searching', detail: null };
        if (progress === null && (age < GRAB_GRACE_MS
          || (age < LIMITS_MS.searching && !(await this.lidarr.searchFinished(wish.command_id!))))) return {};
        await this.lidarr.setMonitored(albumId, false);
        return this.tryNext(wish, wish.candidates);
      }
      case 'preparing':
        return this.prepare(wish, age);
      default:
        return {};
    }
  }

  /** The "check now" button: pushes the service this wish is waiting for. */
  async check(wish: Wish): Promise<string> {
    if (wish.status === 'preparing') {
      await this.nightingale.scan();
      return 'Asked Nightingale to look again';
    }
    const scan = await this.lidarr.scanStatus();
    if (wish.status === 'downloading' || wish.status === 'searching') {
      await this.lidarr.checkDownloads();
      return scan ? `${scan}. The song is added right after that` : 'Asked Lidarr to check the download now';
    }
    return scan ?? 'Checking now';
  }

  rescanArtist(artist: string): Promise<number | null> {
    return this.lidarr.rescanArtist(artist, async (folder) => (await stat(folder).catch(() => null)) !== null);
  }

  private async timeLyrics(wish: Wish, hash: string): Promise<boolean> {
    try {
      return await this.nightingale.timeLyrics(hash);
    } catch (error) {
      logger.warn(`[wishes] no timed lyrics for "${wish.artist} - ${wish.title}":`, error);
      return false; // the song is fine without
    }
  }

  private async replaceBadCopy(wish: Wish, failed: FailedImport): Promise<Changes> {
    const albumId = wish.album_id!;
    const badCopies = wish.bad_copies + 1;
    // Only a download this wish started is deleted, and never one that holds other albums too.
    if (!failed.shared && failed.added >= new Date(wish.created_at)) {
      const scan = await this.lidarr.scanStatus();
      if (scan) return { status: 'downloading', detail: scan };
      const result = await this.lidarr.importSong(albumId, wish.title, wish.artist, failed.downloadId);
      if (result === 'busy') return { status: 'downloading', detail: 'Downloaded, being added' };
      const file = result === 'done' ? await this.lidarr.albumTrackPath(albumId, wish.title) : null;
      if (file) {
        await this.lidarr.setMonitored(albumId, false);
        return this.handOver(wish, file);
      }
      const commandId = await this.lidarr.replaceDownload(albumId, failed.queueId);
      if (commandId !== null && badCopies < MAX_BAD_COPIES) {
        return {
          status: 'searching', detail: 'That copy did not work, looking for another one',
          command_id: commandId, bad_copies: badCopies,
        };
      }
    }
    await this.lidarr.setMonitored(albumId, false);
    return this.tryNext(wish, wish.candidates);
  }

  private async tryNext(wish: Wish, candidates: string[]): Promise<Changes> {
    const rest = [...candidates];
    while (rest.length) {
      const requested = await this.lidarr.requestAlbum(rest.shift()!, wish.title);
      if (requested) {
        return {
          status: 'searching', detail: null, candidates: rest,
          album_id: requested.albumId, command_id: requested.commandId, bad_copies: 0,
        };
      }
    }
    return { status: 'failed', detail: NOT_FOUND, candidates: [] };
  }

  private async handOver(wish: Wish, source: string): Promise<Changes> {
    const artist = safeSegment(wish.artist);
    const relative = path.join(artist, `${artist} - ${safeSegment(wish.title)}${path.extname(source).toLowerCase()}`);
    const target = path.join(this.config.songsDir, relative);
    if (!(await stat(target).catch(() => null))) {
      await mkdir(path.dirname(target), { recursive: true });
      const partial = path.join(this.config.songsDir, `.wish-${wish.id}.partial`);
      try {
        await copyTagged(source, partial, wish.artist, wish.title);
        await rename(partial, target);
      } finally {
        await rm(partial, { force: true });
      }
    }
    await this.nightingale.scan();
    return { status: 'preparing', detail: null, song_path: relative, song_hash: null };
  }

  private async prepare(wish: Wish, age: number): Promise<Changes> {
    if (age > LIMITS_MS.preparing) return { status: 'failed', detail: 'Preparing took too long' };
    const song = await this.nightingale.findSong(wish.song_path!);
    if (!song) {
      if (age > 10 * MINUTE) return { status: 'failed', detail: 'Nightingale does not see the song' };
      if (age > MINUTE) await this.nightingale.scan();
      return {};
    }
    if (song.ready) {
      if (!wish.lyrics_timed && await this.timeLyrics(wish, song.hash)) {
        return { detail: 'Timing the lyrics', song_hash: song.hash, lyrics_timed: true };
      }
      await this.nightingale.addToPlaybackQueue(song.hash, song.sourceId);
      return { status: 'ready', detail: null, song_hash: song.hash };
    }
    const state = await this.nightingale.analysis(song.hash);
    if (state && typeof state === 'object' && 'Failed' in state) {
      if (wish.lyrics_timed && await this.nightingale.hasTimedLyrics(song.hash)) {
        await this.nightingale.dropTimedLyrics(song.hash);
        return {};
      }
      // A failure from before this wish gets one new try.
      if (wish.song_hash) return { status: 'failed', detail: 'Preparing failed' };
      await this.nightingale.analyze(song.hash);
      return { song_hash: song.hash };
    }
    if (state === undefined) await this.nightingale.analyze(song.hash);
    const percent = state && typeof state === 'object' && 'Analyzing' in state ? `${state.Analyzing}%` : null;
    return { detail: percent, song_hash: song.hash };
  }
}

async function save(wish: Wish, changes: Changes): Promise<boolean> {
  const changed = Object.entries(changes)
    .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(wish[key as keyof Changes]));
  if (!changed.length) return false;
  const values = changed.map(([key, value]) => (key === 'candidates' ? JSON.stringify(value) : value));
  // Keys come from the Changes type, never from a request.
  const sets = changed.map(([key], index) => `${key} = $${index + 2}`);
  if (changed.some(([key]) => ['status', 'album_id', 'command_id'].includes(key))) sets.push('step_started_at = now()');
  await query(`UPDATE song_wishes SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, [wish.id, ...values]);
  return true;
}

export function startWishes(onChange: () => void): void {
  const config = getWishesConfig();
  if (!config) return;
  const processor = new WishProcessor(config);
  void musicLibrary(config.musicDir)?.refresh();
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    clearTimeout(timer);
    try {
      const open = await query<Wish>(
        `SELECT * FROM song_wishes WHERE status NOT IN ('ready', 'failed') ORDER BY id`,
      );
      for (const wish of open.rows) {
        try {
          if (await save(wish, await processor.step(wish))) onChange();
        } catch (error) {
          // Usually a service that is restarting: the next pass tries again, up to a day.
          logger.warn(`[wishes] "${wish.artist} - ${wish.title}" (${wish.status}):`, error);
          if (Date.now() - new Date(wish.step_started_at).getTime() > 24 * 60 * MINUTE) {
            await save(wish, { status: 'failed', detail: 'Something went wrong' });
            onChange();
          }
        }
      }
    } catch (error) {
      logger.warn('[wishes] could not read the wishes:', error);
    }
    running = false;
    timer = setTimeout(run, INTERVAL_MS);
    timer.unref();
  };
  logger.info('[wishes] song requests through Lidarr are on');
  runNow = () => void run();
  runNow();
}

let runNow = () => {};
const lastCheck = new Map<number, number>();
const CHECK_PAUSE_MS = 20_000;

/** Forces the next step of an open wish, or tries a failed one again. */
export async function checkWish(config: WishesConfig, id: number): Promise<{ status: number; body: unknown }> {
  const wish = (await query<Wish>('SELECT * FROM song_wishes WHERE id = $1', [id])).rows[0];
  if (!wish) return { status: 404, body: { error: 'This request is gone' } };
  if (wish.status === 'ready') return { status: 200, body: { message: 'This song is ready' } };
  const now = Date.now();
  if (now - (lastCheck.get(id) ?? 0) < CHECK_PAUSE_MS) {
    return { status: 429, body: { error: 'Checked a moment ago, wait a few seconds' } };
  }
  lastCheck.set(id, now);
  const processor = new WishProcessor(config);
  try {
    if (wish.status !== 'failed') {
      const message = await processor.check(wish);
      runNow();
      return { status: 200, body: { message } };
    }
    const commandId = await processor.rescanArtist(wish.artist);
    const reopened = await query(
      `UPDATE song_wishes SET status = 'new', detail = NULL, candidates = '[]', album_id = NULL, command_id = $2,
              song_path = NULL, song_hash = NULL, bad_copies = 0, lyrics_timed = FALSE, updated_at = now(), step_started_at = now()
        WHERE id = $1 AND status = 'failed'
          AND NOT EXISTS (SELECT 1 FROM song_wishes o WHERE o.song_key = song_wishes.song_key AND o.status NOT IN ('ready', 'failed'))
          AND (SELECT count(*) FROM song_wishes o WHERE o.status NOT IN ('ready', 'failed')) < $3
        RETURNING id`,
      [id, commandId, config.maxOpen],
    );
    if (!reopened.rows[0]) return { status: 409, body: { error: 'Already on its way, or too many songs at once' } };
    runNow();
    return { status: 200, body: { message: 'Trying again' } };
  } catch (error) {
    logger.warn(`[wishes] check of "${wish.artist} - ${wish.title}" failed:`, error);
    return { status: 502, body: { error: 'Lidarr or Nightingale does not answer right now' } };
  }
}

const LIST = `SELECT id, artist, title, requested_by, status, detail, created_at FROM song_wishes`;

export async function listWishes() {
  return (await query(
    `${LIST} WHERE status NOT IN ('ready', 'failed') OR updated_at > now() - interval '1 day' ORDER BY id DESC LIMIT 50`,
  )).rows;
}

/** The names to use for a file from the music folder: its tags, or else its path. */
export async function ownedSong(config: WishesConfig, file: string): Promise<OwnedSong | null> {
  const library = musicLibrary(config.musicDir);
  const song = await library?.get(file);
  if (!song) return null;
  const tags = await readTags(library!.absolute(file)).catch(() => ({ artist: '', title: '' }));
  return tags.artist && tags.title ? { ...song, artist: tags.artist, title: tags.title } : song;
}

export async function addWish(
  config: WishesConfig, artist: string, title: string, singer: { id: bigint; display_name: string }, sourceFile: string | null = null,
): Promise<{ status: number; body: unknown }> {
  const songKey = `${normalize(artist)}|${normalize(title)}`;
  const open = await query<{ total: number; own: number; same: number }>(
    `SELECT count(*)::int AS total,
            (count(*) FILTER (WHERE singer_id = $1))::int AS own,
            (count(*) FILTER (WHERE song_key = $2))::int AS same
       FROM song_wishes WHERE status NOT IN ('ready', 'failed')`,
    [String(singer.id), songKey],
  );
  const { total, own, same } = open.rows[0];
  if (same) return { status: 409, body: { error: 'This song is already requested' } };
  if (own >= config.maxOpenPerSinger) {
    return { status: 429, body: { error: `You can have ${config.maxOpenPerSinger} songs on the way at a time` } };
  }
  if (total >= config.maxOpen) return { status: 429, body: { error: 'Too many songs on the way, try again later' } };
  const added = await query(
    `INSERT INTO song_wishes (artist, title, song_key, requested_by, singer_id, source_file) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (song_key) WHERE status NOT IN ('ready', 'failed') DO NOTHING RETURNING id, artist, title, status`,
    [artist, title, songKey, singer.display_name, String(singer.id), sourceFile],
  );
  if (!added.rows[0]) return { status: 409, body: { error: 'This song is already requested' } };
  return { status: 201, body: added.rows[0] };
}
