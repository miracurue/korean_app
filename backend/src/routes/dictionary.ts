import { Router, Request, Response } from 'express';
import { query } from '../db/connection.js';

const router = Router();

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

// ============================================================
// GET /api/dictionary — public search with pagination + filters
// Query: q=<substring> (base_word ILIKE), page=<int>, limit=<int>,
//        topik=<1-6>, pos=<part_of_speech>
// ============================================================
router.get('/', async (req: Request, res: Response) => {
  try {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const requestedLimit =
      parseInt(String(req.query.limit ?? String(DEFAULT_LIMIT)), 10) || DEFAULT_LIMIT;
    const limit = Math.min(Math.max(1, requestedLimit), MAX_LIMIT);
    const topik = typeof req.query.topik === 'string' ? req.query.topik.trim() : '';
    const pos = typeof req.query.pos === 'string' ? req.query.pos.trim() : '';

    // Build WHERE conditions (these params are reused for count + data queries)
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (rawQ) {
      params.push(`%${rawQ}%`);
      conditions.push(`base_word ILIKE $${params.length}`);
    }
    if (topik) {
      const topikNum = parseInt(topik, 10);
      if (!Number.isNaN(topikNum) && topikNum >= 1 && topikNum <= 6) {
        params.push(topikNum);
        conditions.push(`topik_level = $${params.length}`);
      }
    }
    if (pos) {
      params.push(pos);
      conditions.push(`part_of_speech = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * limit;

    // Total count (uses only the condition params)
    const countResult = await query(
      `SELECT COUNT(*)::int AS total FROM dictionary ${whereClause}`,
      params,
    );
    const total = countResult.rows[0]?.total ?? 0;

    // Build ORDER BY. Prefix matches (base_word ILIKE 'q%') sort first,
    // then by frequency_rank (NULLS LAST), then alphabetically.
    const orderParams: unknown[] = [];
    let orderClause = 'ORDER BY frequency_rank ASC NULLS LAST, base_word ASC';
    if (rawQ) {
      orderParams.push(`${rawQ}%`);
      orderClause = `ORDER BY (base_word ILIKE $${params.length + 1}) DESC, frequency_rank ASC NULLS LAST, base_word ASC`;
    }

    const limitIdx = params.length + orderParams.length + 1;
    const offsetIdx = limitIdx + 1;
    const queryParams = [...params, ...orderParams, limit, offset];

    const dataResult = await query(
      `SELECT id, base_word, translations, translations_ru, pronunciation, definition_ko, definition_ru, ru_source, part_of_speech, topik_level, frequency_rank, source
       FROM dictionary
       ${whereClause}
       ${orderClause}
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      queryParams,
    );

    res.json({
      items: dataResult.rows,
      total,
      page,
      limit,
    });
  } catch (err) {
    console.error('GET /api/dictionary error:', err);
    res.status(500).json({ error: 'Failed to fetch dictionary' });
  }
});

export default router;
