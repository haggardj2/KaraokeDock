import express, { type RequestHandler, type Router } from 'express';
import { resolveQueueRequester } from '../authenticatedSinger.js';
import { query } from '../db.js';
import { logger } from '../logger.js';
import { searchSongs } from './clients.js';
import { getWishesConfig } from './config.js';
import { addWish, checkWish, listWishes } from './service.js';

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
    try {
      res.json(await searchSongs(q));
    } catch (error) {
      logger.warn('[wishes] song search failed:', error);
      res.status(502).json({ error: 'Song search is not available right now' });
    }
  });

  router.post('/wishes', deps.queueLimiter, async (req, res) => {
    const artist = text(req.body?.artist);
    const title = text(req.body?.title);
    if (!artist || !title || artist.length > MAX_LENGTH || title.length > MAX_LENGTH) {
      return res.status(400).json({ error: 'artist and title required' });
    }
    const singer = await resolveQueueRequester(req.headers['x-session-token'], req.body);
    if (!singer) return res.status(400).json({ error: 'Enter your name first' });
    const { status, body } = await addWish(config, artist, title, singer);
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
