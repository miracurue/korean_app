import { Router, Request, Response } from 'express';
import { query } from '../db/connection.js';

const router = Router();

// ============================================================
// GET /api/music — paginated list of tracks
//   ?page=1&limit=24&artist=BTS&tag=K-Pop
// ============================================================
router.get('/', async (req: Request, res: Response) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '24'), 10) || 24));
    const offset = (page - 1) * limit;

    const { artist, tag } = req.query;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (artist && typeof artist === 'string') {
      params.push(`%${artist}%`);
      conditions.push(`artist ILIKE $${params.length}`);
    }
    if (tag && typeof tag === 'string') {
      params.push(JSON.stringify([tag]));
      conditions.push(`tags @> $${params.length}::jsonb`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countResult = await query(`SELECT COUNT(*)::int AS total FROM tracks ${where}`, params);
    const total = countResult.rows[0]?.total ?? 0;

    const dataResult = await query(
      `SELECT id, title, artist, year, tags, image, audio_url, lrc_url, created_at
       FROM tracks
       ${where}
       ORDER BY id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    const items = dataResult.rows.map((row) => ({
      id: row.id,
      title: row.title,
      artist: row.artist,
      year: row.year,
      tags: row.tags ?? [],
      image: row.image,
      audioUrl: row.audio_url,
      lrcUrl: row.lrc_url,
    }));

    res.json({ items, total, page, limit });
  } catch (err) {
    console.error('GET /api/music error:', err);
    res.status(500).json({ error: 'Failed to fetch tracks' });
  }
});

// ============================================================
// GET /api/music/:id — single track
// ============================================================
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid track id' });
      return;
    }

    const result = await query(
      `SELECT id, title, artist, year, tags, image, audio_url, lrc_url, created_at
       FROM tracks WHERE id = $1`,
      [id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Track not found' });
      return;
    }

    const row = result.rows[0];
    res.json({
      id: row.id,
      title: row.title,
      artist: row.artist,
      year: row.year,
      tags: row.tags ?? [],
      image: row.image,
      audioUrl: row.audio_url,
      lrcUrl: row.lrc_url,
    });
  } catch (err) {
    console.error(`GET /api/music/${req.params.id} error:`, err);
    res.status(500).json({ error: 'Failed to fetch track' });
  }
});

export default router;
