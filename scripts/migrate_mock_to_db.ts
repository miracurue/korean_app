/**
 * Migrate mock data (frontend/src/data/{music,poems,quotes}.ts) into the DB.
 *
 * Prerequisites:
 *   1. PostgreSQL running (docker compose up db -d)
 *   2. Migration 003 applied:
 *        docker cp backend/src/db/migrations/003_content_tables.sql korean_app_db:/tmp/mig.sql
 *        docker exec -i korean_app_db psql -U <DB_USER> -d <DB_NAME> -f /tmp/mig.sql
 *
 * Run:
 *   npx tsx scripts/migrate_mock_to_db.ts
 *
 * Idempotent: uses ON CONFLICT (id) DO NOTHING, so re-running is safe.
 */
import { pool } from '../backend/src/db/connection.js';
import { MUSIC } from '../frontend/src/data/music.js';
import { POEMS } from '../frontend/src/data/poems.js';
import { MOCK_QUOTES } from '../frontend/src/data/quotes.js';

// ─── Tracks ────────────────────────────────────────────────────────────────────
async function migrateTracks(): Promise<number> {
  let inserted = 0;
  for (const t of MUSIC) {
    const res = await pool.query(
      `INSERT INTO tracks (id, title, artist, year, tags, image, audio_url, lrc_url)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        t.id,
        t.title,
        t.artist ?? null,
        t.year ?? null,
        JSON.stringify(t.tags ?? []),
        t.image ?? null,
        t.audioUrl,
        t.lrcUrl ?? null,
      ]
    );
    inserted += res.rowCount ?? 0;
  }
  // Keep the SERIAL sequence in sync with explicit ids we inserted
  await pool.query(
    `SELECT setval('tracks_id_seq', GREATEST((SELECT COALESCE(MAX(id), 1) FROM tracks), 1), true)`
  );
  return inserted;
}

// ─── Poems (+ stanzas/lines/words) ─────────────────────────────────────────────
async function migratePoems(): Promise<number> {
  let inserted = 0;
  for (const poem of POEMS) {
    const res = await pool.query(
      `INSERT INTO poems (id, title, korean_title, author, tags, has_audio, image, artistic_translation)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [
        poem.id,
        poem.title,
        poem.koreanTitle,
        poem.author,
        JSON.stringify(poem.tags ?? []),
        poem.hasAudio,
        poem.image,
        poem.artisticTranslation,
      ]
    );

    // If the poem already existed, skip inserting its children (idempotent)
    if ((res.rowCount ?? 0) === 0) continue;
    inserted++;

    for (const stanza of poem.stanzas) {
      const st = await pool.query(
        `INSERT INTO poem_stanzas (poem_id, stanza_order)
         VALUES ($1, $2) RETURNING id`,
        [poem.id, stanza.id]
      );
      const stanzaId = st.rows[0].id;

      for (const line of stanza.lines) {
        const ln = await pool.query(
          `INSERT INTO poem_lines (stanza_id, line_translation, line_order)
           VALUES ($1, $2, $3) RETURNING id`,
          [stanzaId, line.translation ?? null, line.id]
        );
        const lineId = ln.rows[0].id;

        let order = 0;
        for (const w of line.words) {
          await pool.query(
            `INSERT INTO poem_words (line_id, word_text, base_form, particles, translation, grammar, word_order)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              lineId,
              w.text,
              w.baseForm ?? null,
              w.particles ?? null,
              w.translation ?? null,
              w.grammar ?? null,
              order++,
            ]
          );
        }
      }
    }
  }
  await pool.query(
    `SELECT setval('poems_id_seq', GREATEST((SELECT COALESCE(MAX(id), 1) FROM poems), 1), true)`
  );
  return inserted;
}

// ─── Quotes ────────────────────────────────────────────────────────────────────
async function migrateQuotes(): Promise<number> {
  let inserted = 0;
  for (const q of MOCK_QUOTES) {
    const res = await pool.query(
      `INSERT INTO quotes (id, original_creator_id, current_owner_id, is_public, text_kor, text_rus,
                           audio_url, bg_image, source, likes_count, clones_count, tags, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, to_timestamp($13))
       ON CONFLICT (id) DO NOTHING`,
      [
        q.id,
        q.originalCreatorId ?? null,
        q.currentOwnerId ?? null,
        q.isPublic,
        q.textKor,
        q.textRus ?? null,
        q.audioUrl ?? null,
        q.bgImage ?? null,
        q.source ?? null,
        q.likesCount ?? 0,
        q.clonesCount ?? 0,
        JSON.stringify(q.tags ?? []),
        Math.floor((q.createdAt ?? Date.now()) / 1000),
      ]
    );
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}

// ─── Main ──────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  console.log('→ Migrating mock data to DB...\n');
  try {
    const tracks = await migrateTracks();
    console.log(`  ✓ tracks: ${tracks} row(s)`);
    const poems = await migratePoems();
    console.log(`  ✓ poems: ${poems} row(s) (with stanzas/lines/words)`);
    const quotes = await migrateQuotes();
    console.log(`  ✓ quotes: ${quotes} row(s)`);
    console.log('\n✅ Migration complete.');
  } catch (err) {
    console.error('\n❌ Migration failed:', err);
    console.error('   Make sure migration 003 is applied and the DB is reachable.');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
