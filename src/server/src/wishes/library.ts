import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../logger.js';
import { OTHER_WORDS, sameName, words } from './match.js';

export interface OwnedSong {
  /** Path inside the music folder. */
  file: string;
  artist: string;
  album: string;
  title: string;
}

interface Entry extends OwnedSong {
  songWords: string[];
  albumWords: string[];
}

const AUDIO = /\.(mp3|flac|m4a|aac|ogg|opus|wma|wav|aiff?)$/i;
const MAX_AGE_MS = 60 * 60_000;
const MAX_HITS = 5;

const readable = (name: string) => name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

/** Artist, album and title from "Artist/Album (2001)/03 - Title.flac"; null for a file without an artist folder. */
export function songFromPath(file: string): OwnedSong | null {
  const parts = file.split('/');
  if (parts.length < 2) return null;
  const artist = readable(parts[0]);
  const album = parts.length > 2 ? readable(parts[1]) : '';
  let title = readable(parts[parts.length - 1].replace(/\.[^.]+$/, ''));
  title = title.replace(/^\d+(-\d+)?\s*(-|\.)\s*/, '') || title;
  const split = title.indexOf(' - ');
  if (split > 0 && sameName(title.slice(0, split), artist)) title = title.slice(split + 3).trim() || title;
  return { file, artist, album, title };
}

const isLive = (song: OwnedSong) => OTHER_WORDS.test(`${song.album} ${song.title}`.toLowerCase());

/** Searches a music folder by the names of its folders and files, so also what Lidarr does not recognise. */
export class MusicLibrary {
  private entries: Entry[] = [];
  private readAt = 0;
  private reading: Promise<void> | null = null;

  constructor(private readonly dir: string) {}

  /** Reads the folder when the list is old. Only the first time, callers wait for it. */
  async refresh(): Promise<void> {
    if (!this.reading && Date.now() - this.readAt > MAX_AGE_MS) {
      this.reading = this.read()
        .catch((error) => logger.warn('[wishes] could not read the music folder:', error))
        .finally(() => { this.reading = null; });
    }
    if (!this.readAt && this.reading) await this.reading;
  }

  private async read(): Promise<void> {
    const entries: Entry[] = [];
    const folders = [''];
    while (folders.length) {
      const folder = folders.pop()!;
      let items;
      try {
        items = await readdir(path.join(this.dir, folder), { withFileTypes: true });
      } catch (error) {
        if (!folder) throw error;
        continue; // removed or renamed since its parent was read
      }
      for (const item of items) {
        if (item.name.startsWith('.')) continue;
        const file = folder ? `${folder}/${item.name}` : item.name;
        if (item.isDirectory()) folders.push(file);
        const song = item.isFile() && AUDIO.test(item.name) ? songFromPath(file) : null;
        if (song) entries.push({ ...song, songWords: words(`${song.artist} ${song.title}`), albumWords: words(song.album) });
      }
    }
    // Studio versions first: the first of several copies of a song is the one that is offered.
    this.entries = entries.sort((a, b) => Number(isLive(a)) - Number(isLive(b)) || a.file.localeCompare(b.file));
    this.readAt = Date.now();
    logger.info(`[wishes] ${entries.length} songs in the music folder`);
  }

  async search(q: string): Promise<OwnedSong[]> {
    const wanted = words(q);
    if (!wanted.length) return [];
    await this.refresh();
    const hits: { song: Entry; rank: number }[] = [];
    for (const song of this.entries) {
      const inSong = wanted.filter((word) => song.songWords.some((own) => own.startsWith(word)));
      if (!inSong.length) continue;
      if (inSong.length < wanted.length
        && !wanted.every((word) => inSong.includes(word) || song.albumWords.some((own) => own.startsWith(word)))) continue;
      const title = words(song.title);
      const inTitle = wanted.filter((word) => title.some((own) => own.startsWith(word))).length;
      // Words found outside the title count against a song, words of the title nobody typed a little.
      // Somebody who types only an artist wants that artist's songs.
      const rank = (wanted.length - inSong.length) * 100 + (inTitle ? 0 : 50) + Math.max(0, title.length - inTitle);
      hits.push({ song, rank: sameName(song.artist, q) ? rank - 100 : rank });
    }
    hits.sort((a, b) => a.rank - b.rank);
    const found: OwnedSong[] = [];
    for (const { song } of hits) {
      if (found.some((other) => sameName(other.title, song.title) && sameName(other.artist, song.artist))) continue;
      found.push({ file: song.file, artist: song.artist, album: song.album, title: song.title });
      if (found.length === MAX_HITS) break;
    }
    return found;
  }

  /** A file the list holds, so a request can never name anything else on the disk. */
  async get(file: string): Promise<OwnedSong | null> {
    await this.refresh();
    return this.entries.find((song) => song.file === file) ?? null;
  }

  /** The song itself, not a live or karaoke version. */
  async find(artist: string, title: string): Promise<OwnedSong | null> {
    await this.refresh();
    return this.entries.find((song) => sameName(song.artist, artist) && sameName(song.title, title) && !isLive(song)) ?? null;
  }

  absolute(file: string): string {
    return path.join(this.dir, file);
  }
}

const libraries = new Map<string, MusicLibrary>();

/** One list per folder for the whole server. */
export function musicLibrary(dir: string | null): MusicLibrary | null {
  if (!dir) return null;
  if (!libraries.has(dir)) libraries.set(dir, new MusicLibrary(dir));
  return libraries.get(dir)!;
}
