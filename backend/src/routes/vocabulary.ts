import { Router, Request, Response } from 'express';
import { query } from '../db/connection.js';
import { authMiddleware } from '../middleware/auth.js';

const router = Router();

// All vocabulary routes require authentication
router.use(authMiddleware);

const VALID_STATUSES = new Set(['learning', 'known', 'ignored']);

// Postgres positional placeholder builder: ph(1) -> "$1".
// Uses fromCharCode(36) so the source contains no bare dollar sign.
function ph(n: number): string {
  return String.fromCharCode(36) + String(n);
}

// GET /api/vocabulary — current user's words (joined with dictionary)
router.get('/', async (req: Request, res: Response) => {
  try {
    const userId = req.userId as string;
    const result = await query(
      `SELECT uv.id, uv.dictionary_id, d.base_word, d.translations, d.translations_ru,
              d.part_of_speech, d.topik_level, d.frequency_rank,
              uv.status, uv.next_review_date, uv.updated_at
       FROM user_vocabulary uv
       JOIN dictionary d ON d.id = uv.dictionary_id
       WHERE uv.user_id = $1
       ORDER BY uv.updated_at DESC`,
      [userId],
    );
    res.json({ items: result.rows });
  } catch (err) {
    console.error('GET /api/vocabulary error:', err);
    res.status(500).json({ error: 'Failed to fetch vocabulary' });
  }
});

// POST /api/vocabulary/:dictionaryId — add/upsert a word. Body: { status? }
router.post('/:dictionaryId', async (req: Request, res: Response) => {
  try {
    const userId = req.userId as string;
    const { dictionaryId } = req.params;
    const { status } = req.body as { status?: unknown };

    if (!dictionaryId) {
      res.status(400).json({ error: 'dictionaryId is required' });
      return;
    }
    const finalStatus =
      typeof status === 'string' && VALID_STATUSES.has(status) ? status : 'learning';

    const dictCheck = await query('SELECT id FROM dictionary WHERE id = $1', [dictionaryId]);
    if (dictCheck.rows.length === 0) {
      res.status(404).json({ error: 'Dictionary entry not found' });
      return;
    }

    const result = await query(
      `INSERT INTO user_vocabulary (user_id, dictionary_id, status)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, dictionary_id)
       DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
       RETURNING id, user_id, dictionary_id, status, next_review_date, updated_at`,
      [userId, dictionaryId, finalStatus],
    );
    res.status(201).json({ item: result.rows[0] });
  } catch (err) {
    console.error('POST /api/vocabulary/:dictionaryId error:', err);
    res.status(500).json({ error: 'Failed to add word to vocabulary' });
  }
});

// PATCH /api/vocabulary/:id — update status and/or next_review_date.
// Body: { status?, next_review_date? (ISO string | null) }. Scoped to user.
router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const userId = req.userId as string;
    const id = parseInt(req.params.id, 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid vocabulary id' });
      return;
    }

    const { status, next_review_date } = req.body as {
      status?: unknown;
      next_review_date?: unknown;
    };
    const sets: string[] = [];
    const params: unknown[] = [];

    if (status !== undefined) {
      if (typeof status !== 'string' || !VALID_STATUSES.has(status)) {
        res.status(400).json({ error: 'Invalid status. Must be one of: learning, known, ignored' });
        return;
      }
      params.push(status);
      sets.push('status = ' + ph(params.length));
    }
    if (next_review_date !== undefined) {
      params.push(next_review_date === null ? null : String(next_review_date));
      sets.push('next_review_date = ' + ph(params.length));
    }

    if (sets.length === 0) {
      res.status(400).json({ error: 'Nothing to update. Provide status and/or next_review_date.' });
      return;
    }

    sets.push('updated_at = NOW()');
    params.push(userId);
    const userIdIdx = params.length;
    params.push(id);
    const idIdx = params.length;

    const result = await query(
      'UPDATE user_vocabulary SET ' +
        sets.join(', ') +
        ' WHERE id = ' +
        ph(idIdx) +
        ' AND user_id = ' +
        ph(userIdIdx) +
        ' RETURNING id, user_id, dictionary_id, status, next_review_date, updated_at',
      params,
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Vocabulary entry not found for this user' });
      return;
    }
    res.json({ item: result.rows[0] });
  } catch (err) {
    console.error('PATCH /api/vocabulary/:id error:', err);
    res.status(500).json({ error: 'Failed to update vocabulary entry' });
  }
});

// DELETE /api/vocabulary/:id — remove word. Scoped to user.
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const userId = req.userId as string;
    const id = parseInt(req.params.id, 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid vocabulary id' });
      return;
    }

    const result = await query(
      'DELETE FROM user_vocabulary WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Vocabulary entry not found for this user' });
      return;
    }
    res.json({ success: true, id });
  } catch (err) {
    console.error('DELETE /api/vocabulary/:id error:', err);
    res.status(500).json({ error: 'Failed to delete vocabulary entry' });
  }
});

export default router;
