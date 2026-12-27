import type { WishesConfig } from './config.js';
import { fitTimedLyrics, guessLanguage } from './lyrics.js';
import { countWords, matchFiles, sameName, words } from './match.js';

const USER_AGENT = 'KaraokeDock (https://github.com/haggardj2/KaraokeDock)';

async function request(url: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<any> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  // The URL never holds a key: Lidarr gets it in a header.
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

export interface SongHit {
  id: number;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
}

export async function searchSongs(q: string, titlesFirst = false): Promise<SongHit[]> {
  const result = await request(`https://api.deezer.com/search?limit=${titlesFirst ? 50 : 15}&q=${encodeURIComponent(q)}`, {}, 10_000);
  if (result?.error) throw new Error(`Song search failed: ${result.error.message}`);
  const seen = new Set<string>();
  const hits: SongHit[] = (result?.data ?? [])
    .map((row: any) => ({
      id: Number(row.id),
      title: String(row.title ?? ''),
      artist: String(row.artist?.name ?? ''),
      album: String(row.album?.title ?? ''),
      durationSec: Number(row.duration) || 0,
    }))
    .filter((hit: SongHit) => {
      const key = `${hit.artist}|${hit.title}`.toLowerCase();
      if (!hit.title || !hit.artist || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  if (!titlesFirst) return hits;
  const wanted = words(q);
  return hits.sort((a, b) => countWords(wanted, b.title) - countWords(wanted, a.title)).slice(0, 15);
}

const quoted = (value: string) => `"${value.replace(/["\\]/g, ' ')}"`;

/** MusicBrainz release groups that hold the song: studio albums first (easiest to find), then singles and EPs. */
export async function findReleaseGroups(artist: string, title: string): Promise<string[]> {
  const query = `recording:${quoted(title)} AND artist:${quoted(artist)} AND status:official`;
  const result = await request(
    `https://musicbrainz.org/ws/2/recording?fmt=json&limit=100&query=${encodeURIComponent(query)}`,
    { headers: { 'User-Agent': USER_AGENT } },
    20_000,
  );
  const order = ['Album', 'Single', 'EP'];
  const groups = new Map<string, number>();
  for (const recording of result?.recordings ?? []) {
    if (!sameName(String(recording.title), title)) continue;
    if (!sameName(String(recording['artist-credit']?.[0]?.name ?? ''), artist)) continue;
    for (const release of recording.releases ?? []) {
      const group = release['release-group'];
      const rank = order.indexOf(group?.['primary-type']);
      const credit = release['artist-credit']?.[0]?.name;
      if (rank < 0 || group['secondary-types']?.length) continue;
      if (credit && !sameName(String(credit), artist)) continue;
      groups.set(group.id, rank);
    }
  }
  // At most two albums, so a hit on many reissues still leaves room for the single.
  const sorted = [...groups].sort((a, b) => a[1] - b[1]);
  return [...sorted.filter(([, rank]) => rank === 0).slice(0, 2), ...sorted.filter(([, rank]) => rank > 0).slice(0, 2)]
    .map(([id]) => id);
}

export interface FailedImport {
  queueId: number;
  downloadId: string;
  added: Date;
  /** The same download also holds other albums. */
  shared: boolean;
}

export class Lidarr {
  constructor(private readonly config: WishesConfig) {}

  private call(path: string, method = 'GET', body?: unknown): Promise<any> {
    return request(`${this.config.lidarrUrl}/api/v1/${path}`, {
      method,
      headers: { 'X-Api-Key': this.config.lidarrApiKey, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  /** Path of the song when the library already has it. */
  async findOwned(artist: string, title: string): Promise<string | null> {
    const artists = (await this.call('artist')).filter((row: any) => sameName(row.artistName, artist));
    for (const { id } of artists) {
      const path = await this.trackPath(await this.call(`track?artistId=${id}`), title);
      if (path) return path;
    }
    return null;
  }

  async albumTrackPath(albumId: number, title: string): Promise<string | null> {
    return this.trackPath(await this.call(`track?albumId=${albumId}`), title);
  }

  private async trackPath(tracks: any[], title: string): Promise<string | null> {
    const track = tracks.find((row) => row.hasFile && sameName(row.title, title));
    return track ? (await this.call(`trackfile/${track.trackFileId}`)).path : null;
  }

  /**
   * Makes sure Lidarr knows the album and starts a search. Returns null when part of the album is
   * already there: searching could then replace files that somebody owns, which must never happen.
   * Also null when no release of the album has the song itself, only a remix or live version of it.
   */
  async requestAlbum(releaseGroupId: string, title: string): Promise<{ albumId: number; commandId: number } | null> {
    let album = (await this.call(`album?foreignAlbumId=${releaseGroupId}`))[0];
    if (!album) {
      const found = (await this.call(`album/lookup?term=${encodeURIComponent(`lidarr:${releaseGroupId}`)}`))[0];
      if (!found) return null;
      const root = (await this.call('rootfolder'))[0];
      if (!root) throw new Error('Lidarr has no root folder');
      album = await this.call('album', 'POST', {
        ...found,
        monitored: true,
        addOptions: { addType: 'manual', searchForNewAlbum: false },
        artist: {
          ...found.artist,
          qualityProfileId: this.config.qualityProfileId ?? root.defaultQualityProfileId,
          metadataProfileId: root.defaultMetadataProfileId,
          rootFolderPath: root.path,
          monitored: true,
          monitorNewItems: 'none',
          addOptions: { monitor: 'none', searchForMissingAlbums: false },
        },
      });
      await this.waitForRefresh(album.artistId);
    } else {
      if ((album.statistics?.trackFileCount ?? 0) > 0) return null;
    }
    const holdsSong = await this.holdsSong(album.id, title);
    await this.setMonitored(album.id, holdsSong);
    if (!holdsSong) return null;
    const command = await this.call('command', 'POST', { name: 'AlbumSearch', albumIds: [album.id] });
    return { albumId: album.id, commandId: command.id };
  }

  private async holdsSong(albumId: number, title: string): Promise<boolean> {
    const { releases } = await this.call(`album/${albumId}`);
    // The selected release first: it nearly always settles it.
    for (const { id } of [...releases].sort((a: any, b: any) => Number(b.monitored) - Number(a.monitored))) {
      const tracks = await this.call(`track?albumReleaseId=${id}`);
      if (tracks.some((track: any) => sameName(track.title, title))) return true;
    }
    return false;
  }

  /** Lidarr loads a new artist's albums after adding it; a search before that rejects every release. */
  private async waitForRefresh(artistId: number): Promise<void> {
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const busy = (await this.call('command')).some((command: any) => command.name === 'RefreshArtist'
        && ['queued', 'started'].includes(command.status) && command.body?.artistIds?.includes(artistId));
      if (!busy) return;
    }
  }

  /** Unmonitored albums are never upgraded or replaced later. */
  async setMonitored(albumId: number, monitored: boolean): Promise<void> {
    await this.call('album/monitor', 'PUT', { albumIds: [albumId], monitored });
  }

  async searchFinished(commandId: number): Promise<boolean> {
    try {
      return !['queued', 'started'].includes((await this.call(`command/${commandId}`)).status);
    } catch {
      return true; // Lidarr forgets old commands
    }
  }

  /** Lidarr handles one disk job at a time; this is how far the scan is that imports wait for. */
  async scanStatus(): Promise<string | null> {
    const scan = (await this.call('command')).find((command: any) =>
      command.name === 'RescanFolders' && command.status === 'started');
    if (!scan) return null;
    const files = /(\d+)\/(\d+)/.exec(scan.message ?? '');
    return files && /reading/i.test(scan.message)
      ? `Lidarr is scanning, ${Math.floor((Number(files[1]) / Number(files[2])) * 100)}%`
      : 'Lidarr is finishing a scan';
  }

  /** Look at the download clients now, and import what is finished. */
  async checkDownloads(): Promise<void> {
    await this.call('command', 'POST', { name: 'RefreshMonitoredDownloads' });
  }

  /** Rescans only this artist's folders; null when Lidarr does not know the artist or the folder is missing. */
  async rescanArtist(artist: string, exists: (path: string) => Promise<boolean>): Promise<number | null> {
    const artists = (await this.call('artist')).filter((row: any) => sameName(row.artistName, artist));
    const known: any[] = [];
    for (const row of artists) if (row.path && await exists(row.path)) known.push(row);
    if (!known.length) return null;
    const command = await this.call('command', 'POST', {
      name: 'RescanFolders', folders: known.map((row) => row.path), artistIds: known.map((row) => row.id),
      filter: 'matched', addNewArtists: false,
    });
    return command.id;
  }

  /** Download progress in percent, or null when nothing is downloading for this album. */
  async progress(albumId: number): Promise<number | null> {
    const { records } = await this.call('queue?page=1&pageSize=500&includeAlbum=false');
    const rows = records.filter((row: any) => row.albumId === albumId);
    if (!rows.length) return null;
    const size = Math.max(...rows.map((row: any) => row.size || 0));
    const left = Math.max(...rows.map((row: any) => row.sizeleft || 0));
    return size ? Math.round((1 - left / size) * 100) : 0;
  }

  /** A finished download for this album that Lidarr could not import, such as a whole album in one file. */
  async failedImport(albumId: number): Promise<FailedImport | null> {
    const { records } = await this.call('queue?page=1&pageSize=500&includeAlbum=false');
    const row = records.find((item: any) => item.albumId === albumId
      && ['importFailed', 'importBlocked'].includes(item.trackedDownloadState));
    if (!row) return null;
    const shared = records.some((item: any) => item.downloadId === row.downloadId && item.albumId !== albumId);
    return { queueId: row.id, downloadId: row.downloadId, added: new Date(row.added), shared };
  }

  /**
   * Imports a download that Lidarr refused, usually over poor tags, when the song is in it: every file
   * whose name matches a missing track of the album. Existing files are never replaced.
   */
  async importSong(albumId: number, title: string, artist: string, downloadId: string): Promise<'absent' | 'busy' | 'done'> {
    const files: any[] = await this.call(
      `manualimport?downloadId=${encodeURIComponent(downloadId)}&filterExistingFiles=false&replaceExistingFiles=false`,
    );
    const tracks: any[] = (await this.call(`track?albumId=${albumId}`)).filter((track: any) => !track.hasFile);
    const matches = matchFiles(files, tracks, artist);
    if (!matches.some(({ track }) => sameName(track.title, title))) return 'absent';
    const album = await this.call(`album/${albumId}`);
    const release = album.releases.find((row: any) => row.monitored);
    if (!release) return 'absent';
    const command = await this.call('command', 'POST', {
      name: 'ManualImport',
      importMode: 'auto',
      replaceExistingFiles: false,
      files: matches.map(({ file, track }) => ({
        path: file.path, artistId: album.artistId, albumId, albumReleaseId: release.id, trackIds: [track.id],
        quality: file.quality, indexerFlags: file.indexerFlags ?? 0, downloadId, disableReleaseSwitching: false,
      })),
    });
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (await this.searchFinished(command.id)) return 'done';
    }
    return 'busy';
  }

  /**
   * Deletes a download that cannot be imported, blocks that release and searches again. Returns null
   * when part of the album was imported: another copy could then replace those files.
   */
  async replaceDownload(albumId: number, queueId: number): Promise<number | null> {
    await this.call(`queue/${queueId}?removeFromClient=true&blocklist=true&skipRedownload=true`, 'DELETE');
    if (((await this.call(`album/${albumId}`)).statistics?.trackFileCount ?? 0) > 0) return null;
    return (await this.call('command', 'POST', { name: 'AlbumSearch', albumIds: [albumId] })).id;
  }
}

export class Nightingale {
  constructor(private readonly config: WishesConfig) {}

  private call(command: string, body: unknown = {}): Promise<any> {
    return request(`${this.config.nightingaleUrl}/api/cmd/${command}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async scan(): Promise<void> {
    await this.call('trigger_scan');
  }

  /**
   * `relativePath` is the song's path inside the shared songs folder. Goes through the whole list, because
   * searching for a title misses files with other tags or without characters such as "?".
   */
  async findSong(relativePath: string): Promise<{ hash: string; sourceId: string | null; ready: boolean } | null> {
    const song = (await this.songs()).find((row) => String(row.path).endsWith(`/${relativePath}`));
    return song ? { hash: song.file_hash, sourceId: song.source_id ?? null, ready: song.is_analyzed === true } : null;
  }

  async songs(search = ''): Promise<any[]> {
    const take = 200;
    const songs: any[] = [];
    for (;;) {
      const { processed } = await this.call('load_songs', { params: { search, filters: {}, skip: songs.length, take } });
      songs.push(...processed);
      if (processed.length < take) return songs;
    }
  }

  /** Starts a new alignment on timed lyrics from LRCLIB. False when it has that already, or nothing fits. */
  async timeLyrics(fileHash: string): Promise<boolean> {
    if (await this.hasTimedLyrics(fileHash)) return false;
    const transcript = await this.call('load_transcript', { fileHash });
    if (transcript?.source !== 'lyrics') return false;
    const found: any[] = await this.call('search_lrclib_lyrics', { fileHash });
    const lrcText = fitTimedLyrics(transcript.segments, found.map((row) => row.synced_lyrics).filter(Boolean));
    if (!lrcText) return false;
    await this.call('align_lrc_lyrics', { fileHash, lrcText });
    return true;
  }

  async hasTimedLyrics(fileHash: string): Promise<boolean> {
    return Boolean((await this.call('load_lyrics', { fileHash }))?.windows);
  }

  /** Back to Nightingale's own timing. */
  async dropTimedLyrics(hash: string): Promise<void> {
    await this.call('reanalyze_transcript', { target: { kind: 'hashes', hashes: [hash] } });
  }

  /**
   * Nightingale loads its whole speech model only to hear which language a song is in, which takes minutes
   * without a GPU. When the published lyrics make that clear, it is told instead.
   */
  async analyze(hash: string): Promise<void> {
    const target = { kind: 'hashes', hashes: [hash] };
    const found: any[] = await this.call('search_lrclib_lyrics', { fileHash: hash }).catch(() => []);
    const language = guessLanguage((found[0]?.lines ?? []).join(' '));
    if (language) await this.call('reanalyze_transcript', { target, language });
    else await this.call('enqueue', { target });
  }

  /** The analysis queue entry: 'Queued', { Analyzing: percent }, { Failed: reason }, or undefined. */
  async analysis(hash: string): Promise<unknown> {
    return (await this.call('load_analysis_queue')).entries[hash];
  }

  async addToPlaybackQueue(hash: string, sourceId: string | null): Promise<void> {
    await this.call('add_playback_queue_entry', { fileHash: hash, sourceId, tempo: 1, keyOffset: 0 });
  }
}
