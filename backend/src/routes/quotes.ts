import { Router, Request, Response } from 'express';
import { query } from '../db/connection.js';

const router = Router();

// Map a DB quote row to the camelCase shape expected by the frontend.
function mapQuote(row: Record<string, unknown>) {
  return {
    id: row.id,
    originalCreatorId: row.original_creator_id,
    currentOwnerId: row.current_owner_id,
    isPublic: row.is_public,
    textKor: row.text_kor,
    textRus: row.text_rus,
    audioUrl: row.audio_url ?? undefined,
    bgImage: row.bg_image ?? undefined,
    source: row.source,
    likesCount: row.likes_count,
    clonesCount: row.clones_count,
    tags: row.tags ?? [],
    // frontend expects unix ms; DB stores TIMESTAMPTZ
    createdAt: row.created_at ? new Date(row.created_at as string).getTime() : Date.now(),
  };
}

// ============================================================
// GET /api/quotes — list of quotes
//   ?tag=дорамы&sort=new|popular
// ============================================================
router.get('/', async (req: Request, res: Response) => {
  try {
    const { tag } = req.query;
    const sort = String(req.query.sort ?? 'new');

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (tag && typeof tag === 'string') {
      params.push(JSON.stringify([tag]));
      conditions.push(`tags @> $${params.length}::jsonb`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderBy =
      sort === 'popular'
        ? 'ORDER BY (likes_count + clones_count) DESC, created_at DESC'
        : 'ORDER BY created_at DESC';

    const result = await query(
      `SELECT id, original_creator_id, current_owner_id, is_public, text_kor, text_rus,
              audio_url, bg_image, source, likes_count, clones_count, tags, created_at
       FROM quotes
       ${where}
       ${orderBy}`,
      params,
    );

    const items = result.rows.map(mapQuote);
    res.json({ items, total: items.length });
  } catch (err) {
    console.error('GET /api/quotes error:', err);
    res.status(500).json({ error: 'Failed to fetch quotes' });
  }
});

// ============================================================
// GET /api/quotes/:id — single quote
// ============================================================
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const result = await query(
      `SELECT id, original_creator_id, current_owner_id, is_public, text_kor, text_rus,
              audio_url, bg_image, source, likes_count, clones_count, tags, created_at
       FROM quotes WHERE id = $1`,
      [id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Quote not found' });
      return;
    }

    res.json(mapQuote(result.rows[0]));
  } catch (err) {
    console.error(`GET /api/quotes/${req.params.id} error:`, err);
    res.status(500).json({ error: 'Failed to fetch quote' });
  }
});

// ============================================================
// GET /api/quotes/:id/likes — likes count
// ============================================================
router.get('/:id/likes', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const result = await query(
      `SELECT q.likes_count,
              (SELECT COUNT(*)::int FROM quote_likes WHERE quote_id = q.id) AS explicit_likes
       FROM quotes q WHERE q.id = $1`,
      [id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Quote not found' });
      return;
    }

    const row = result.rows[0];
    res.json({ likesCount: row.likes_count, explicitLikes: row.explicit_likes });
  } catch (err) {
    console.error(`GET /api/quotes/${req.params.id}/likes error:`, err);
    res.status(500).json({ error: 'Failed to fetch likes' });
  }
});

// ============================================================
// POST /api/quotes/:id/like — toggle/record a like (stub: no auth required in Phase 1)
//   Body: { userId?: string }  — optional. Uses a random UUID if absent so the PK is satisfied.
//   Idempotent: a second like by the same user removes it (toggle).
// ============================================================
router.post('/:id/like', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    // Verify the quote exists
    const exists = await query('SELECT id FROM quotes WHERE id = $1', [id]);
    if (exists.rows.length === 0) {
      res.status(404).json({ error: 'Quote not found' });
      return;
    }

    // Phase 1: no real auth. Allow an optional userId, else use a generated UUID.
    const rawUserId = typeof req.body?.userId === 'string' ? req.body.userId : null;
    const userId = rawUserId || (await query('SELECT gen_random_uuid() AS uuid')).rows[0].uuid;

    // Toggle the like within a transaction
    const existing = await query('SELECT 1 FROM quote_likes WHERE quote_id = $1 AND user_id = $2', [
      id,
      userId,
    ]);

    if (existing.rows.length > 0) {
      await query('DELETE FROM quote_likes WHERE quote_id = $1 AND user_id = $2', [id, userId]);
      await query('UPDATE quotes SET likes_count = GREATEST(likes_count - 1, 0) WHERE id = $1', [
        id,
      ]);
      res.json({ liked: false, likesCount: await getLikesCount(id) });
    } else {
      await query(
        'INSERT INTO quote_likes (quote_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [id, userId],
      );
      await query('UPDATE quotes SET likes_count = likes_count + 1 WHERE id = $1', [id]);
      res.json({ liked: true, likesCount: await getLikesCount(id) });
    }
  } catch (err) {
    console.error(`POST /api/quotes/${req.params.id}/like error:`, err);
    res.status(500).json({ error: 'Failed to toggle like' });
  }
});

async function getLikesCount(id: string): Promise<number> {
  const result = await query('SELECT likes_count::int AS c FROM quotes WHERE id = $1', [id]);
  return result.rows[0]?.c ?? 0;
}

export default router;
