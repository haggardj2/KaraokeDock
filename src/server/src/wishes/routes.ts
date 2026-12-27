import express, { type RequestHandler, type Router } from 'express';
import { resolveQueueRequester } from '../authenticatedSinger.js';
import { query } from '../db.js';
import { logger } from '../logger.js';
import { searchSongs } from './clients.js';
import { getWishesConfig } from './config.js';
import { musicLibrary } from './library.js';
import { sameName } from './match.js';
import { addWish, checkWish, listWishes, ownedSong } from './service.js';

const MAX_LENGTH = 200;

const text = (value: unknown) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');

export function createWishesRoutes(deps: {
  adminGuard: RequestHandler;
  searchLimiter: RequestHandler;
  queueLimiter: RequestHandler;
  onChange: () => void;
}): Router {
  const router = express.Router();
  const config = getWishesConfig();

  router.get('/wishes', async (_req, res) => {
    res.json({ enabled: config !== null, wishes: config ? await listWishes() : [] });
  });
  if (!config) return router;

  router.get('/wishes/search', deps.searchLimiter, async (req, res) => {
    const q = text(req.query.q).slice(0, MAX_LENGTH);
    if (!q) return res.json([]);
    const titlesFirst = req.query.titles === '1';
    const library = musicLibrary(config.musicDir);
    const [owned, online] = await Promise.all([
      library?.search(q, titlesFirst) ?? [],
      searchSongs(q, titlesFirst).catch((error) => {
        logger.warn('[wishes] song search failed:', error);
        return null;
      }),
    ]);
    if (!online && !owned.length) return res.status(502).json({ error: 'Song search is not available right now' });
    // Songs with a `file` are in the music folder already and need no download.
    const others = await Promise.all((online ?? [])
      .filter((hit) => !owned.some((song) => sameName(song.artist, hit.artist) && sameName(song.title, hit.title)))
      .map(async (hit) => ({ ...hit, ...await library?.find(hit.artist, hit.title) })));
    res.json([...owned.map((song, index) => ({ id: -1 - index, ...song })), ...others]);
  });

  router.post('/wishes', deps.queueLimiter, async (req, res) => {
    const file = typeof req.body?.file === 'string' && req.body.file ? req.body.file : null;
    const owned = file ? await ownedSong(config, file) : null;
    if (file && !owned) return res.status(404).json({ error: 'This song is no longer in the music folder' });
    const artist = text(owned?.artist ?? req.body?.artist);
    const title = text(owned?.title ?? req.body?.title);
    if (!artist || !title || artist.length > MAX_LENGTH || title.length > MAX_LENGTH) {
      return res.status(400).json({ error: 'artist and title required' });
    }
    const singer = await resolveQueueRequester(req.headers['x-session-token'], req.body);
    if (!singer) return res.status(400).json({ error: 'Enter your name first' });
    const { status, body } = await addWish(config, artist, title, singer, file);
    if (status === 201) deps.onChange();
    res.status(status).json(body);
  });

  router.post('/wishes/:id/check', deps.queueLimiter, async (req, res) => {
    if (!/^\d{1,9}$/.test(String(req.params.id))) return res.status(400).json({ error: 'invalid id' });
    const { status, body } = await checkWish(config, Number(req.params.id));
    if (status === 200) deps.onChange();
    res.status(status).json(body);
  });

  // Only forgets the wish: a download or file that already exists stays.
  router.delete('/wishes/:id', deps.adminGuard, async (req, res) => {
    if (!/^\d{1,9}$/.test(String(req.params.id))) return res.status(400).json({ error: 'invalid id' });
    await query('DELETE FROM song_wishes WHERE id = $1', [Number(req.params.id)]);
    deps.onChange();
    res.status(204).end();
  });

  return router;
}
