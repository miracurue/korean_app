import { Router, Request, Response } from 'express';
import { query } from '../db/connection.js';

const router = Router();

// ============================================================
// GET /api/poems — list of poems (metadata only)
//   ?tag=Классика
// ============================================================
router.get('/', async (req: Request, res: Response) => {
  try {
    const { tag } = req.query;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (tag && typeof tag === 'string') {
      params.push(JSON.stringify([tag]));
      conditions.push(`tags @> $${params.length}::jsonb`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT id, title, korean_title, author, tags, has_audio, image, artistic_translation
       FROM poems
       ${where}
       ORDER BY id`,
      params,
    );

    const items = result.rows.map((row) => ({
      id: row.id,
      title: row.title,
      koreanTitle: row.korean_title,
      author: row.author,
      tags: row.tags ?? [],
      hasAudio: row.has_audio,
      image: row.image,
      artisticTranslation: row.artistic_translation,
    }));

    res.json({ items, total: items.length });
  } catch (err) {
    console.error('GET /api/poems error:', err);
    res.status(500).json({ error: 'Failed to fetch poems' });
  }
});

// ============================================================
// GET /api/poems/:id — full poem with stanzas/lines/words
// 3-level nesting via correlated json_agg subqueries.
// ============================================================
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (Number.isNaN(id)) {
      res.status(400).json({ error: 'Invalid poem id' });
      return;
    }

    const result = await query(
      `SELECT
         p.id, p.title, p.korean_title, p.author, p.tags, p.has_audio, p.image,
         p.artistic_translation,
         COALESCE(
           (
             SELECT json_agg(
               json_build_object(
                 'id', s.id,
                 'lines', COALESCE((
                   SELECT json_agg(
                     json_build_object(
                       'id', l.id,
                       'translation', l.line_translation,
                       'words', COALESCE((
                         SELECT json_agg(
                           json_build_object(
                             'text', w.word_text,
                             'baseForm', w.base_form,
                             'particles', w.particles,
                             'translation', w.translation,
                             'grammar', w.grammar
                           ) ORDER BY w.word_order
                         ) FROM poem_words w WHERE w.line_id = l.id
                       ), '[]'::json)
                     ) ORDER BY l.line_order
                   ) FROM poem_lines l WHERE l.stanza_id = s.id
                 ), '[]'::json)
               ) ORDER BY s.stanza_order
             ) FROM poem_stanzas s WHERE s.poem_id = p.id
           ), '[]'::json
         ) AS stanzas
       FROM poems p
       WHERE p.id = $1`,
      [id],
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Poem not found' });
      return;
    }

    const row = result.rows[0];
    res.json({
      id: row.id,
      title: row.title,
      koreanTitle: row.korean_title,
      author: row.author,
      tags: row.tags ?? [],
      hasAudio: row.has_audio,
      image: row.image,
      artisticTranslation: row.artistic_translation,
      stanzas: row.stanzas ?? [],
    });
  } catch (err) {
    console.error(`GET /api/poems/${req.params.id} error:`, err);
    res.status(500).json({ error: 'Failed to fetch poem' });
  }
});

export default router;
