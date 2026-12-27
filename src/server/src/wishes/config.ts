// Song wishes are off unless Lidarr and Nightingale are both configured through the environment.
export interface WishesConfig {
  lidarrUrl: string;
  lidarrApiKey: string;
  /** For artists Lidarr does not know yet; null uses the root folder's default. */
  qualityProfileId: number | null;
  nightingaleUrl: string;
  /** Folder Nightingale reads its songs from, writable here. */
  songsDir: string;
  /** The music library, readable here, to offer songs that are already there; null without it. */
  musicDir: string | null;
  maxOpenPerSinger: number;
  maxOpen: number;
}

const url = (value: string | undefined) => (value ?? '').trim().replace(/\/+$/, '');
const positive = (value: string | undefined) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

export function getWishesConfig(env: NodeJS.ProcessEnv = process.env): WishesConfig | null {
  const lidarrUrl = url(env.LIDARR_URL);
  const lidarrApiKey = (env.LIDARR_API_KEY ?? '').trim();
  const nightingaleUrl = url(env.NIGHTINGALE_URL);
  const songsDir = (env.NIGHTINGALE_SONGS_DIR ?? '').trim();
  if (!lidarrUrl || !lidarrApiKey || !nightingaleUrl || !songsDir) return null;
  return {
    lidarrUrl,
    lidarrApiKey,
    qualityProfileId: positive(env.LIDARR_QUALITY_PROFILE_ID),
    nightingaleUrl,
    songsDir,
    musicDir: (env.MUSIC_DIR ?? '').trim() || null,
    maxOpenPerSinger: positive(env.WISHES_MAX_OPEN_PER_SINGER) ?? 3,
    maxOpen: positive(env.WISHES_MAX_OPEN) ?? 20,
  };
}
