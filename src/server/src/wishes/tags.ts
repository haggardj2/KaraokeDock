import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { logger } from '../logger.js';
import { sameName, songTitle } from './match.js';

const run = promisify(execFile);
const OPTIONS = { timeout: 120_000 };

export async function readTags(file: string): Promise<{ artist: string; title: string }> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format_tags:stream_tags', '-of', 'json', file], OPTIONS);
  const data = JSON.parse(stdout);
  // Ogg files keep their tags on the stream.
  const tags: Record<string, string> = {};
  for (const part of [...(data.streams ?? []), data.format ?? {}]) {
    for (const [key, value] of Object.entries(part.tags ?? {})) tags[key.toLowerCase()] = String(value);
  }
  return { artist: tags.artist ?? '', title: tags.title ?? '' };
}

/**
 * Copies a song and makes sure the copy has the right artist and title: Nightingale needs them to look up
 * the lyrics, and otherwise writes them down by ear with many mistakes. The audio and the source stay as they are.
 */
export async function copyTagged(source: string, target: string, artist: string, title: string): Promise<void> {
  let dir: string | undefined;
  try {
    const tags = await readTags(source);
    if (!sameName(tags.artist, artist) || !sameName(tags.title, title)) {
      dir = await mkdtemp(path.join(tmpdir(), 'wish-'));
      const tagged = path.join(dir, `song${path.extname(source).toLowerCase()}`);
      await run('ffmpeg', [
        '-v', 'error', '-nostdin', '-i', source, '-map', '0', '-c', 'copy',
        '-metadata', `artist=${artist}`, '-metadata', `title=${songTitle(title)}`, tagged,
      ], OPTIONS);
      await copyFile(tagged, target);
      return;
    }
  } catch (error) {
    logger.warn(`[wishes] could not tag "${artist} - ${title}", copying it as it is:`, error);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
  await copyFile(source, target);
}
