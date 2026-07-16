-- ============================================================
-- 009_dictionary_ru_source.sql
-- Track provenance of Russian translation data.
--
-- The dictionary was originally seeded with English glosses from
-- Wiktionary. A prior pass filled translations_ru via an LLM (z.ai)
-- translating the English gloss — unverified machine-translation
-- quality, only partially completed (~2450 of 32540 words).
--
-- This migration adds columns to distinguish authoritative,
-- human-translated entries sourced from KRDICT (한국어기초사전 /
-- Korean Learners' Dictionary, National Institute of Korean
-- Language — professionally translated, CC BY-SA 2.0 KR) from the
-- older unverified machine-translated ones.
-- ============================================================

ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS ru_source VARCHAR(20) DEFAULT NULL;
ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS definition_ru TEXT;
ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS krdict_target_code INTEGER;

COMMENT ON COLUMN dictionary.ru_source IS 'Provenance of translations_ru: krdict (NIKL, human-translated) | ai (z.ai LLM, unverified) | NULL (untranslated)';
COMMENT ON COLUMN dictionary.definition_ru IS 'Russian-language definition/gloss from KRDICT (trans_dfn), when ru_source = krdict';
COMMENT ON COLUMN dictionary.krdict_target_code IS 'KRDICT target_code of the matched headword, for traceability/re-sync';

-- Existing translations_ru values all came from the z.ai pass (migration 008 + build_russian_dictionary.py)
UPDATE dictionary SET ru_source = 'ai' WHERE translations_ru IS NOT NULL AND translations_ru != '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_dictionary_ru_source ON dictionary(ru_source);
