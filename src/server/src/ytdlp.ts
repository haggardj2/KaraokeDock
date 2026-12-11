// server/src/ytdlp.ts
import { spawn } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs/promises';
import { getSetting } from './db';
import { logger } from './logger.js';
import { isHiddenMediaName } from './scanner.js';

// Video format preference: best quality MP4 with audio, max 1080p
// Format selection priority:
// 1. Best video (MP4, max 1080p) + best audio (m4a) - separate streams merged
// 2. Best combined MP4 (max 1080p) - single file with video+audio
// 3. Best available (max 1080p) - fallback for any format
// The [height<=1080] filter ensures we don't download 4K/8K videos
const DEFAULT_VIDEO_FORMAT = 'bestvideo[ext=mp4][height<=1080]+bestaudio[ext=m4a]/best[ext=mp4][height<=1080]/best[height<=1080]';
const DEFAULT_DOWNLOAD_LOCATION = process.env.YTDLP_DOWNLOAD_LOCATION || '/media/downloads';

// Characters that are invalid in filenames across operating systems
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]/g;

// Title parsing patterns. The dash must have spaces around it, so "Jay-Z" or "AC/DC - Back In
// Black" don't split inside a name.
// Format: "DISCID - Artist - Title" (e.g., "SC8123-05 - Taylor Swift - Shake It Off")
const TITLE_PATTERN_WITH_DISCID = /^([A-Z]{1,6}\d{1,6}(?:-\d{1,4})?)\s+-\s+(.+?)\s+-\s+(.+)$/i;

// Format: "Artist - Title" (e.g., "Taylor Swift - Shake It Off")
const TITLE_PATTERN_SIMPLE = /^(.+?)\s+[-–—]\s+(.+)$/;

// Karaoke channels, by how their YouTube channel names usually read, and the name used as the
// Disc ID in downloaded filenames ("Sing King - Adele - Hello.mp4").
const KARAOKE_BRANDS: Array<[RegExp, string]> = [
  [/sing\s*king/i, 'SingKing'],
  [/karafun/i, 'KaraFun'],
  [/karaoke\s*version/i, 'Karaoke Version'],
  [/^\s*cc\s*karaoke|cckaraoke/i, 'CC Karaoke'],
  [/punk\s*media/i, 'Punk Media Karaoke'],
  [/zoom\s*karaoke/i, 'Zoom Karaoke'],
  [/sunfly/i, 'Sunfly'],
  [/sound\s*choice/i, 'Sound Choice'],
  [/stingray/i, 'Stingray Karaoke'],
  [/global\s*karaoke/i, 'Global Karaoke'],
  [/party\s*tyme/i, 'Party Tyme'],
  [/musisi/i, 'Musisi Karaoke'],
  [/atomic\s*karaoke/i, 'Atomic Karaoke'],
];

/**
 * The Disc ID used for a download: a known karaoke brand under its usual name, otherwise the
 * channel or creator name as given. " - " is the filename separator, so it can't appear inside.
 */
export function karaokeBrandName(value: string | null | undefined): string | null {
  const raw = String(value ?? '').replace(/\s+-\s+Topic$/i, '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  for (const [pattern, name] of KARAOKE_BRANDS) {
    if (pattern.test(raw)) return name;
  }
  return raw.replace(/\s+[-–—]\s+/g, ' ').replace(INVALID_FILENAME_CHARS, '').trim() || null;
}

// Karaoke markers channels add to video titles: "(Karaoke Version)", "[Instrumental]",
// "| Sing King Karaoke", "- Karaoke With Lyrics".
export function cleanKaraokeVideoTitle(title: string): string {
  return title
    .replace(/\s*[([][^)\]]*\b(karaoke|instrumental|lyrics?|backing track|sing[- ]?along|no vocals?|in the style of)\b[^)\]]*[)\]]/gi, '')
    .replace(/\s*\|.*$/, '')
    .replace(/\s+[-–—]\s+(karaoke|instrumental)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class DownloadScanAlreadyInProgressError extends Error {
  constructor() {
    super('download scan already in progress');
    this.name = 'DownloadScanAlreadyInProgressError';
  }
}

let downloadScanInFlight: Promise<{
  success: boolean;
  added: number;
  removed: number;
  skipped: number;
  message?: string;
}> | null = null;

/**
 * Check if yt-dlp is installed and get version
 */
export async function getYtDlpVersion(): Promise<string | null> {
  return new Promise((resolve) => {
    const proc = spawn('yt-dlp', ['--version']);
    let output = '';
    
    proc.stdout.on('data', (data) => {
      output += data.toString();
    });
    
    proc.on('close', (code) => {
      if (code === 0 && output.trim()) {
        resolve(output.trim());
      } else {
        resolve(null);
      }
    });
    
    proc.on('error', () => {
      resolve(null);
    });
  });
}

/**
 * Update yt-dlp to the latest version
 */
export async function updateYtDlp(): Promise<{ success: boolean; message: string; version?: string }> {
  return new Promise((resolve) => {
    // Station ships the standalone yt-dlp binary, which updates itself; the Docker image installs it with pip.
    const proc = process.env.STATION_MODE === 'true'
      ? spawn('yt-dlp', ['-U'])
      : spawn('pip3', ['install', '--upgrade', '--break-system-packages', 'yt-dlp']);
    let output = '';
    let errorOutput = '';
    
    proc.stdout.on('data', (data) => {
      output += data.toString();
    });
    
    proc.stderr.on('data', (data) => {
      errorOutput += data.toString();
    });
    
    proc.on('close', async (code) => {
      if (code === 0) {
        const version = await getYtDlpVersion();
        resolve({ 
          success: true, 
          message: 'yt-dlp updated successfully', 
          version: version || undefined 
        });
      } else {
        resolve({ 
          success: false, 
          message: `Failed to update yt-dlp: ${errorOutput || output}` 
        });
      }
    });
    
    proc.on('error', (err) => {
      resolve({ 
        success: false, 
        message: `Error updating yt-dlp: ${err.message}` 
      });
    });
  });
}

/**
 * Extract video information using yt-dlp
 */
export async function getVideoInfo(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const proc = spawn('yt-dlp', [
      '--dump-json',
      '--no-playlist',
      url
    ]);
    
    let output = '';
    let errorOutput = '';
    
    proc.stdout.on('data', (data) => {
      output += data.toString();
    });
    
    proc.stderr.on('data', (data) => {
      errorOutput += data.toString();
    });
    
    proc.on('close', (code) => {
      if (code === 0 && output) {
        try {
          const info = JSON.parse(output);
          resolve(info);
        } catch (err) {
          reject(new Error('Failed to parse video info'));
        }
      } else {
        reject(new Error(errorOutput || 'Failed to get video info'));
      }
    });
    
    proc.on('error', (err) => {
      reject(err);
    });
  });
}

export type YouTubeProbeResult =
  | { status: 'ok'; durationMs: number }
  | { status: 'unavailable'; message: string }
  | { status: 'error'; message: string };

// yt-dlp messages that mean the video itself is gone or blocked, not that the lookup failed.
const YOUTUBE_GONE_RE =
  /video unavailable|has been removed|no longer available|this video is private|private video|account associated with this video has been terminated|copyright claim|video has been blocked/i;
const YOUTUBE_PROBE_TIMEOUT_MS = 60_000;

/**
 * Asks yt-dlp for a YouTube video's duration. `unavailable` is returned only when YouTube says
 * the video is gone; bot checks, network errors and timeouts are `error` and should be retried.
 */
export async function probeYouTubeVideo(url: string): Promise<YouTubeProbeResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result: YouTubeProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const proc = spawn('yt-dlp', ['--skip-download', '--no-playlist', '--no-warnings', '--print', '%(duration)s', url]);
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      finish({ status: 'error', message: `yt-dlp timed out after ${YOUTUBE_PROBE_TIMEOUT_MS}ms` });
    }, YOUTUBE_PROBE_TIMEOUT_MS);
    timer.unref?.();
    proc.stdout.on('data', (data) => { stdout += data.toString(); });
    proc.stderr.on('data', (data) => { stderr += data.toString(); });
    proc.on('error', (err) => finish({ status: 'error', message: err.message }));
    proc.on('close', (code) => {
      const seconds = Number(stdout.trim().split('\n').pop());
      if (code === 0 && Number.isFinite(seconds) && seconds > 0) {
        finish({ status: 'ok', durationMs: Math.round(seconds * 1000) });
        return;
      }
      const message = stderr.trim().split('\n').filter(Boolean).pop() || `yt-dlp exited with code ${code}`;
      finish({ status: YOUTUBE_GONE_RE.test(stderr) ? 'unavailable' : 'error', message });
    });
  });
}

/**
 * Parse video title into disc_id, artist, and title
 * Expected formats:
 * - "discID - Artist - Title"
 * - "Artist - Title"
 */
export function parseVideoTitle(rawTitle: string): { disc_id: string | null; artist: string; title: string } {
  const title = cleanKaraokeVideoTitle(rawTitle) || rawTitle.trim();
  // Try format: "discID - Artist - Title"
  const match1 = title.match(TITLE_PATTERN_WITH_DISCID);
  if (match1) {
    return {
      disc_id: match1[1].trim(),
      artist: match1[2].trim(),
      title: match1[3].trim()
    };
  }
  
  // Try format: "Artist - Title"
  const match2 = title.match(TITLE_PATTERN_SIMPLE);
  if (match2) {
    return {
      disc_id: null,
      artist: match2[1].trim(),
      title: match2[2].trim()
    };
  }
  
  // Default: use entire title
  return {
    disc_id: null,
    artist: 'Unknown Artist',
    title: title
  };
}

/**
 * Download video using yt-dlp
 * Returns the path to the downloaded file
 */
export async function downloadVideo(
  url: string, 
  options: {
    format?: string;
    outputTemplate?: string;
    title?: string;
    artist?: string;
    brand?: string;
    discId?: string;
  } = {}
): Promise<{ success: boolean; filePath?: string; message?: string; parsed?: any }> {
  try {
    // Get download location from settings
    const downloadLocationSetting = await getSetting('ytdlp.download_location');
    const downloadLocation = downloadLocationSetting || DEFAULT_DOWNLOAD_LOCATION;
    
    // Ensure download directory exists
    await fs.mkdir(downloadLocation, { recursive: true });
    
    // Get video info first to extract title if not provided
    const info = await getVideoInfo(url);
    const videoTitle = options.title || info.title || 'Unknown';
    
    // Parse the title or use provided metadata
    let parsed: { disc_id: string | null; artist: string; title: string };
    // The channel that published the video names the brand when nothing else does.
    const channelBrand = karaokeBrandName(info.channel || info.uploader || info.creator);
    if (options.title && options.artist) {
      // Use provided metadata (e.g., from Karaoke Nerds or manual URL entry)
      // Priority: discId > brand > channel
      parsed = {
        disc_id: options.discId?.trim() || karaokeBrandName(options.brand) || channelBrand,
        artist: options.artist,
        title: options.title
      };
    } else {
      // Parse from video title
      parsed = parseVideoTitle(videoTitle);
      parsed.disc_id ||= channelBrand;
    }
    
    // Build filename: "discid - artist - title.mp4" or "artist - title.mp4"
    let filename: string;
    if (parsed.disc_id) {
      filename = `${parsed.disc_id} - ${parsed.artist} - ${parsed.title}.mp4`;
    } else {
      filename = `${parsed.artist} - ${parsed.title}.mp4`;
    }
    
    // Sanitize filename (remove invalid characters)
    filename = filename.replace(INVALID_FILENAME_CHARS, '_');
    
    const outputPath = path.join(downloadLocation, filename);
    const outputTemplate = options.outputTemplate || outputPath;
    
    return new Promise((resolve) => {
      const args = [
        '--format', options.format || DEFAULT_VIDEO_FORMAT,
        '--merge-output-format', 'mp4',
        '--output', outputTemplate,
        '--no-playlist',
        url
      ];
      
      const proc = spawn('yt-dlp', args);
      let output = '';
      let errorOutput = '';
      
      proc.stdout.on('data', (data) => {
        output += data.toString();
        console.log('[yt-dlp]', data.toString().trim());
      });
      
      proc.stderr.on('data', (data) => {
        errorOutput += data.toString();
        console.error('[yt-dlp error]', data.toString().trim());
      });
      
      proc.on('close', (code) => {
        if (code === 0) {
          resolve({ 
            success: true, 
            filePath: outputPath,
            parsed: parsed,
            message: 'Video downloaded successfully' 
          });
        } else {
          resolve({ 
            success: false, 
            message: `Failed to download video: ${errorOutput || output}` 
          });
        }
      });
      
      proc.on('error', (err) => {
        resolve({ 
          success: false, 
          message: `Error downloading video: ${err.message}` 
        });
      });
    });
  } catch (err: any) {
    return { 
      success: false, 
      message: `Error: ${err.message}` 
    };
  }
}

/**
 * Add downloaded file to the database
 * Scans the file and adds it to the tracks table
 * Returns early if the file doesn't exist
 */
export async function addDownloadedFileToDatabase(filePath: string): Promise<{ success: boolean; trackId?: number; message?: string }> {
  try {
    // Check if file exists before proceeding
    try {
      await fs.access(filePath);
    } catch (err) {
      return {
        success: false,
        message: `File not found: ${filePath}`
      };
    }

    const { upsertArtist, upsertTrack } = await import('./db');
    const { getMediaDuration } = await import('./scanner');
    const { parseFromFilename } = await import('./parsing');
    
    // Get file info
    const basename = path.basename(filePath);
    const directory = path.dirname(filePath);
    
    // Parse filename to extract metadata using centralized parsing logic
    // Expected format: "discid - artist - title.mp4" or "artist - title.mp4"
    // parseFromFilename handles removing the extension internally
    const parsed = parseFromFilename(basename);
    
    // Get duration
    let duration_ms: number | null = null;
    try {
      const durationSeconds = await getMediaDuration(filePath);
      if (durationSeconds && durationSeconds > 0) {
        duration_ms = Math.round(durationSeconds * 1000);
      }
    } catch (err) {
      console.warn('Failed to get duration for downloaded file:', err);
    }
    
    // Upsert artist
    const artistId = await upsertArtist(parsed.artist || 'Unknown Artist');
    
    // Upsert track
    // Note: library_id is set to null for downloads as they are not associated with a specific library
    // The database schema allows null for library_id (nullable foreign key)
    const track = await upsertTrack({
      artist_id: artistId,
      disc_id: parsed.discId, // parseFromFilename returns discId (camelCase)
      title: parsed.title || 'Unknown Title',
      kind: 'mp4',
      duration_ms,
      file_mp4: filePath,
      file_cdg: null,
      file_mp3: null,
      path: directory,
      basename: basename,
      library_id: null
    });
    
    return {
      success: true,
      trackId: track.id,
      message: `Added "${parsed.artist || 'Unknown Artist'} - ${parsed.title || 'Unknown Title'}" to database`
    };
  } catch (err: any) {
    console.error('Error adding downloaded file to database:', err);
    return {
      success: false,
      message: `Error adding to database: ${err.message}`
    };
  }
}

/**
 * Scan download location folder and add all MP4 files to the database
 * Also removes tracks from database if their files no longer exist
 */
export async function scanDownloadLocation(): Promise<{ 
  success: boolean; 
  added: number; 
  removed: number; 
  skipped: number; 
  message?: string 
}> {
  if (downloadScanInFlight) {
    throw new DownloadScanAlreadyInProgressError();
  }

  downloadScanInFlight = (async () => {
    try {
      const { query } = await import('./db');
      
      const downloadLocationSetting = await getSetting('ytdlp.download_location');
      const downloadLocation = downloadLocationSetting || DEFAULT_DOWNLOAD_LOCATION;
      
      try {
        await fs.access(downloadLocation);
      } catch (err) {
        return {
          success: false,
          added: 0,
          removed: 0,
          skipped: 0,
          message: `Download location does not exist: ${downloadLocation}`
        };
      }
      
      let addedCount = 0;
      let skippedCount = 0;
      let removedCount = 0;
      
      const files = await fs.readdir(downloadLocation);
      const mp4Files = files.filter(f => !isHiddenMediaName(f) && f.toLowerCase().endsWith('.mp4'));
      
      logger.verbose(`[ytdlp] Scanning ${downloadLocation}: found ${mp4Files.length} MP4 files`);
      
      for (const file of mp4Files) {
        const filePath = path.join(downloadLocation, file);
        const existing = await query(
          `SELECT id
             FROM tracks
            WHERE library_id IS NULL
              AND kind = 'mp4'
              AND file_mp4 = $1
            LIMIT 1`,
          [filePath]
        );
        if (existing.rows.length > 0) {
          continue;
        }

        const result = await addDownloadedFileToDatabase(filePath);
        
        if (result.success) {
          addedCount++;
          logger.info(`[ytdlp] Added downloaded track: ${file}`);
        } else {
          skippedCount++;
          logger.info(`[ytdlp] Skipped downloaded track ${file}: ${result.message}`);
        }
      }
      
      const tracksResult = await query(
        `SELECT id, file_mp4, basename FROM tracks WHERE path = $1 AND library_id IS NULL AND file_mp4 IS NOT NULL`,
        [downloadLocation]
      );
      
      for (const track of tracksResult.rows) {
        const filePath = track.file_mp4;
        
        try {
          await fs.access(filePath);
        } catch (err) {
          logger.info(`[ytdlp] Removing missing downloaded track from DB: ${track.basename}`);
          await query(`DELETE FROM tracks WHERE id = $1`, [track.id]);
          removedCount++;
        }
      }
      
      return {
        success: true,
        added: addedCount,
        removed: removedCount,
        skipped: skippedCount,
        message: `Scan complete: ${addedCount} added, ${removedCount} removed, ${skippedCount} skipped`
      };
    } catch (err: any) {
      console.error('Error scanning download location:', err);
      return {
        success: false,
        added: 0,
        removed: 0,
        skipped: 0,
        message: `Error scanning: ${err.message}`
      };
    }
  })();

  try {
    return await downloadScanInFlight;
  } finally {
    downloadScanInFlight = null;
  }
}
