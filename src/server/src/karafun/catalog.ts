// KaraFun catalog download. KaraFun search stops after 1000 results, so the catalog is read by
// song ID instead: /song/info takes 1000 IDs per call and skips IDs with no song. IDs are
// numbers, mostly filled in from about 5,000 up (about 90k songs in late 2026), so a full pass
// is roughly 150–200 calls. Station keeps the result in karafun_catalog and pushes it to the
// Remote Requests Gateway, which searches it without needing the KaraFun account.
import { getSetting, query, setSetting } from '../db.js';
import { logger } from '../logger.js';
import { getKarafunConfig } from './config.js';
import { karafunService } from './service.js';
import type { KarafunSongDetail } from './types.js';

const BLOCK_SIZE = 1000;
// Always look at least this far, then keep going until this many empty blocks in a row, so
// songs KaraFun adds above the highest known ID are found.
const MIN_SCAN_END_ID = 150_000;
const EMPTY_BLOCKS_TO_STOP = 20;
const CALL_DELAY_MS = 750;
const BLOCK_ATTEMPTS = 3;
const REFRESH_AFTER_MS = 7 * 24 * 60 * 60_000;
const STATUS_KEY = 'karafun.catalog_status';

export type KarafunCatalogStatus = {
  songCount: number;
  updatedAt: string | null;
  // Changes whenever a download finishes; the Gateway push compares it.
  version: string | null;
  lastError: { at: string; message: string } | null;
  running: boolean;
  progress: { scannedThroughId: number; found: number } | null;
};

type StoredStatus = Pick<KarafunCatalogStatus, 'songCount' | 'updatedAt' | 'version' | 'lastError'>;

let inFlight: Promise<StoredStatus> | null = null;
let progress: KarafunCatalogStatus['progress'] = null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readStoredStatus(): Promise<StoredStatus> {
  const value = (await getSetting(STATUS_KEY)) as Partial<StoredStatus> | null;
  return {
    songCount: Number(value?.songCount) || 0,
    updatedAt: typeof value?.updatedAt === 'string' ? value.updatedAt : null,
    version: typeof value?.version === 'string' ? value.version : null,
    lastError: value?.lastError && typeof value.lastError === 'object' ? value.lastError : null,
  };
}

export async function getKarafunCatalogStatus(): Promise<KarafunCatalogStatus> {
  return { ...(await readStoredStatus()), running: inFlight !== null, progress };
}

// Keeps what the Gateway shows: songs with a title, trimmed.
export function catalogRow(song: KarafunSongDetail) {
  const title = String(song.title ?? '').trim();
  if (!Number.isSafeInteger(song.id) || song.id <= 0 || !title) return null;
  const artist = String(song.artist ?? '').trim() || null;
  const year = Number(song.year);
  const duration = Number(song.durationSec);
  return {
    id: song.id,
    title,
    artist,
    year: Number.isInteger(year) && year > 0 ? year : null,
    durationSec: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null,
    explicit: song.explicit === true,
  };
}

async function fetchBlock(start: number): Promise<KarafunSongDetail[]> {
  const ids = Array.from({ length: BLOCK_SIZE }, (_, index) => start + index);
  for (let attempt = 1; ; attempt++) {
    try {
      return await karafunService.songInfoBatch(ids);
    } catch (error) {
      if (attempt >= BLOCK_ATTEMPTS) throw error;
      await sleep(2_000 * attempt);
    }
  }
}

async function storeBlock(songs: KarafunSongDetail[]) {
  const rows = songs.map(catalogRow).filter((row): row is NonNullable<ReturnType<typeof catalogRow>> => row !== null);
  if (!rows.length) return 0;
  await query(
    `INSERT INTO karafun_catalog(song_id, title, artist, year, duration_sec, explicit, updated_at)
     SELECT * , now() FROM unnest($1::int[], $2::text[], $3::text[], $4::int[], $5::int[], $6::boolean[])
     ON CONFLICT (song_id) DO UPDATE
       SET title = EXCLUDED.title, artist = EXCLUDED.artist, year = EXCLUDED.year,
           duration_sec = EXCLUDED.duration_sec, explicit = EXCLUDED.explicit, updated_at = now()`,
    [
      rows.map((row) => row.id),
      rows.map((row) => row.title),
      rows.map((row) => row.artist),
      rows.map((row) => row.year),
      rows.map((row) => row.durationSec),
      rows.map((row) => row.explicit),
    ],
  );
  return rows.length;
}

async function runDownload(): Promise<StoredStatus> {
  const previous = await readStoredStatus();
  const startedAt = new Date();
  const maxKnown = await query<{ max: number | null }>('SELECT MAX(song_id) AS max FROM karafun_catalog');
  const scanEnd = Math.max(MIN_SCAN_END_ID, Number(maxKnown.rows[0]?.max ?? 0) + EMPTY_BLOCKS_TO_STOP * BLOCK_SIZE);
  let found = 0;
  let emptyInRow = 0;
  progress = { scannedThroughId: 0, found: 0 };
  logger.info('[karafun] Downloading the KaraFun catalog for the Remote Requests Gateway');
  try {
    for (let start = 1; start <= scanEnd || emptyInRow < EMPTY_BLOCKS_TO_STOP; start += BLOCK_SIZE) {
      const stored = await storeBlock(await fetchBlock(start));
      found += stored;
      emptyInRow = stored === 0 ? emptyInRow + 1 : 0;
      progress = { scannedThroughId: start + BLOCK_SIZE - 1, found };
      await sleep(CALL_DELAY_MS);
    }
    if (found === 0) throw new Error('KaraFun returned no songs. Check the KaraFun account in Admin › KaraFun.');
    // Songs KaraFun no longer lists were not touched by this pass.
    await query('DELETE FROM karafun_catalog WHERE updated_at < $1', [startedAt]);
    const finishedAt = new Date().toISOString();
    const status: StoredStatus = { songCount: found, updatedAt: finishedAt, version: `${finishedAt}:${found}`, lastError: null };
    await setSetting(STATUS_KEY, status);
    logger.info(`[karafun] KaraFun catalog downloaded: ${found.toLocaleString()} songs`);
    return status;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(`[karafun] KaraFun catalog download stopped: ${message}`);
    // Keep the last complete catalog; record why this pass failed.
    const status: StoredStatus = { ...previous, lastError: { at: new Date().toISOString(), message } };
    await setSetting(STATUS_KEY, status);
    throw error;
  } finally {
    progress = null;
  }
}

// One download at a time; a second request joins the running one.
export function downloadKarafunCatalog(): Promise<StoredStatus> {
  inFlight ??= runDownload().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function catalogWanted(): Promise<boolean> {
  const config = await getKarafunConfig();
  return config.enabled && Boolean(config.username && config.passwordHash) && (await getSetting('remote_gateway.enabled')) === true;
}

// Downloads when KaraFun and the Gateway are both on and the copy is missing or a week old.
// Called from the Gateway sync loop; returns at once, the download runs in the background.
export async function refreshKarafunCatalogIfStale() {
  if (inFlight || !(await catalogWanted())) return;
  const status = await readStoredStatus();
  const age = status.updatedAt ? Date.now() - Date.parse(status.updatedAt) : Infinity;
  if (age < REFRESH_AFTER_MS) return;
  // After a failure, wait a day before trying again on schedule.
  if (status.lastError && Date.now() - Date.parse(status.lastError.at) < 24 * 60 * 60_000) return;
  void downloadKarafunCatalog().catch(() => {});
}

// Rows for the Gateway push, in ID order.
export async function getKarafunCatalogRows() {
  const result = await query<{ song_id: number; title: string; artist: string | null; year: number | null; duration_sec: number | null; explicit: boolean }>(
    'SELECT song_id, title, artist, year, duration_sec, explicit FROM karafun_catalog ORDER BY song_id',
  );
  return result.rows;
}
