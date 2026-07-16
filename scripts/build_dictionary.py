#!/usr/bin/env python3
"""
build_dictionary.py — Скачать и обработать корейский словарь из Kaikki.org (Wiktionary)
и сгенерировать SQL-миграцию для таблицы dictionary.

Источники:
1. Kaikki.org enwiktionary Korean — английские переводы
2. Kaikki.org ruwiktionary Korean — русские переводы (если доступны)

Выход: scripts/dictionary_seed.sql
"""

import json
import os
import re
import sys
import subprocess
from collections import defaultdict

# ============================================================
# Configuration
# ============================================================
KAIKKI_EN_URL = "https://kaikki.org/dictionary/Korean/kaikki.org-dictionary-Korean.jsonl"
KAIKKI_RU_URL = "https://kaikki.org/ruwiktionary/Korean/kaikki.org-ruwiktionary-Korean.jsonl"

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUTPUT_SQL = os.path.join(SCRIPT_DIR, "dictionary_seed.sql")
TEMP_EN = os.path.join(SCRIPT_DIR, "_kaikki_korean_en.jsonl")
TEMP_RU = os.path.join(SCRIPT_DIR, "_kaikki_korean_ru.jsonl")

# Part-of-speech mapping
POS_MAP = {
    "noun": "noun",
    "verb": "verb",
    "adj": "adjective",
    "adv": "adverb",
    "adjective": "adjective",
    "adverb": "adverb",
    "pron": "pronoun",
    "pronoun": "pronoun",
    "num": "numeral",
    "numeral": "numeral",
    "part": "particle",
    "particle": "particle",
    "det": "determiner",
    "determiner": "determiner",
    "conj": "conjunction",
    "conjunction": "conjunction",
    "prep": "preposition",
    "postp": "postposition",
    "suffix": "suffix",
    "prefix": "prefix",
    "interj": "interjection",
    "interjection": "interjection",
    "phrase": "phrase",
    "proverb": "proverb",
    "propn": "proper_noun",
    "name": "proper_noun",
    "symbol": "symbol",
    "punct": "punctuation",
    "root": "root",
    "character": "character",
    "syllable": "syllable",
}

# Skip these POS types — not useful for learning
SKIP_POS = {"character", "syllable", "punct", "symbol", "root"}

# Korean hangul range
HANGUL_RE = re.compile(r'^[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uD7B0-\uD7FF]+$')


def is_hangul(word):
    """Check if word consists primarily of hangul characters."""
    if not word:
        return False
    # Allow some Latin/numbers in romanization but word itself should be mostly hangul
    hangul_chars = sum(1 for c in word if '\uAC00' <= c <= '\uD7AF' or '\u1100' <= c <= '\u11FF' or '\u3130' <= c <= '\u318F')
    return hangul_chars > 0 and hangul_chars >= len(word) * 0.5


def download_file(url, dest_path, label=""):
    """Download a file using curl with retry logic."""
    print(f"[{label}] Downloading {url}...")
    print(f"[{label}] Saving to {dest_path}")

    max_retries = 3
    for attempt in range(1, max_retries + 1):
        try:
            result = subprocess.run(
                [
                    "curl", "-L",          # follow redirects
                    "--connect-timeout", "30",
                    "--max-time", "1200",   # 20 min max
                    "--retry", "3",
                    "--retry-delay", "5",
                    "--progress-bar",       # show progress
                    "-o", dest_path,
                    url
                ],
                capture_output=True,
                text=True,
                timeout=1500  # 25 min hard timeout for subprocess
            )

            if result.returncode == 0:
                file_size = os.path.getsize(dest_path) if os.path.exists(dest_path) else 0
                print(f"[{label}] Download complete: {file_size / 1024 / 1024:.1f} MB")
                return True
            else:
                print(f"[{label}] curl error (attempt {attempt}/{max_retries}): {result.stderr.strip()}")
                if attempt < max_retries:
                    print(f"[{label}] Retrying...")
                    import time
                    time.sleep(3)

        except subprocess.TimeoutExpired:
            print(f"[{label}] Timeout (attempt {attempt}/{max_retries})")
            if attempt < max_retries:
                print(f"[{label}] Retrying...")
            else:
                print(f"[{label}] All retries exhausted.")
                return False
        except FileNotFoundError:
            print(f"[{label}] curl not found! Trying with powershell Invoke-WebRequest...")
            # Fallback to powershell
            try:
                ps_cmd = f'Invoke-WebRequest -Uri "{url}" -OutFile "{dest_path}" -TimeoutSec 1200'
                result = subprocess.run(
                    ["powershell", "-Command", ps_cmd],
                    capture_output=True, text=True, timeout=1500
                )
                if result.returncode == 0 and os.path.exists(dest_path):
                    file_size = os.path.getsize(dest_path)
                    print(f"[{label}] Download complete: {file_size / 1024 / 1024:.1f} MB")
                    return True
                else:
                    print(f"[{label}] PowerShell error: {result.stderr.strip()}")
                    return False
            except Exception as e2:
                print(f"[{label}] PowerShell fallback also failed: {e2}")
                return False
        except Exception as e:
            print(f"[{label}] Error (attempt {attempt}/{max_retries}): {e}")
            if attempt < max_retries:
                import time
                time.sleep(3)

    return False


def extract_translations_from_senses(senses):
    """Extract English translations from senses."""
    translations = []
    for sense in senses:
        glosses = sense.get("glosses", [])
        for gloss in glosses:
            # Clean up gloss — remove wiki markup
            clean = re.sub(r'\{[^}]+\}', '', gloss)  # remove {templates}
            clean = re.sub(r'\[\[([^|\]]+\|)?([^\]]+)\]\]', r'\2', clean)  # [[link|text]] -> text
            clean = clean.strip()
            if clean and len(clean) > 1:
                translations.append(clean)
    return translations


def parse_kaikki_file(filepath, label=""):
    """Parse Kaikki JSONL file and extract word data."""
    words = {}  # word -> {pos, translations[]}

    print(f"[{label}] Parsing {filepath}...")
    line_count = 0
    error_count = 0

    with open(filepath, "r", encoding="utf-8") as f:
        for line in f:
            line_count += 1
            if line_count % 10000 == 0:
                print(f"  [{label}] Processed {line_count} lines, {len(words)} unique words...")

            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                error_count += 1
                continue

            word = entry.get("word", "").strip()
            pos = entry.get("pos", "")
            senses = entry.get("senses", [])

            # Skip non-hangul words, empty words, and unwanted POS
            if not word or not is_hangul(word):
                continue
            if pos in SKIP_POS:
                continue

            # Extract translations
            translations = extract_translations_from_senses(senses)
            if not translations:
                continue

            # Normalize POS
            normalized_pos = POS_MAP.get(pos, pos)

            # Key = word (lowercased for dedup)
            key = word
            if key in words:
                # Merge translations
                existing = words[key]
                for t in translations:
                    if t not in existing["translations"]:
                        existing["translations"].append(t)
                # Keep the most common POS (first seen)
                if existing.get("pos") in (None, "", "root") and normalized_pos:
                    existing["pos"] = normalized_pos
            else:
                words[key] = {
                    "word": word,
                    "pos": normalized_pos,
                    "translations": translations[:5],  # Max 5 translations per word
                }

    print(f"  [{label}] Done: {line_count} lines, {len(words)} unique words ({error_count} parse errors)")
    return words


def assign_topik_level(word, pos, rank, total):
    """Assign TOPIK level based on frequency rank and POS."""
    # Very common function words and basic vocabulary
    basic_indicators = {
        # Pronouns
        "나", "저", "너", "그", "이", "저것", "이것", "그것",
        # Basic verbs
        "이다", "있다", "없다", "하다", "가다", "오다", "보다", "먹다", "마시다", "자다",
        "일어나다", "앉다", "서다", "걷다", "달리다", "읽다", "쓰다", "말하다", "듣다",
        "알다", "모르다", "생각하다", "좋아하다", "싫어하다", "사랑하다", "배우다", "가르치다",
        "살다", "죽다", "만나다", "사다", "팔다", "주다", "받다", "찾다", "기다리다",
        # Basic adjectives
        "크다", "작다", "많다", "적다", "좋다", "나쁘다", "새롭다", "오래되다",
        "높다", "낮다", "길다", "짧다", "넓다", "좁다", "맛있다", "맛없다",
        "예쁘다", "아름답다", "어렵다", "쉽다", "빠르다", "느리다",
        # Basic nouns
        "사람", "집", "학교", "회사", "나라", "시간", "돈", "물", "밥", "책",
        "차", "길", "이름", "날씨", "음식", "가족", "친구", "선생님", "학생",
        "아버지", "어머니", "형", "누나", "언니", "동생", "남편", "아내", "아이",
        "개", "고양이", "새", "꽃", "나무", "해", "달", "별",
        # Numbers
        "하나", "둘", "셋", "넷", "다섯", "여섯", "일곱", "여덟", "아홉", "열",
        "백", "천", "만",
        # Time
        "오늘", "내일", "어제", "지금", "아침", "점심", "저녁", "밤",
        "월", "화", "수", "목", "금", "토", "일",
        # Particles are always basic
    }

    particles = {"은", "는", "이", "가", "을", "를", "에", "에서", "으로", "로",
                 "와", "과", "하고", "도", "만", "부터", "까지", "마저", "조차",
                 "의", "보다", "처럼", "같이", "마다", "뿐", "야", "이여"}

    if word in particles:
        return 1
    if word in basic_indicators:
        return 1

    # Rank-based assignment (percentile)
    percentile = rank / total * 100 if total > 0 else 100

    if percentile <= 5:  # Top 5%
        return 1
    elif percentile <= 15:  # 5-15%
        return 2
    elif percentile <= 35:  # 15-35%
        return 3
    elif percentile <= 60:  # 35-60%
        return 4
    elif percentile <= 80:  # 60-80%
        return 5
    else:
        return 6


def generate_sql(words_en, words_ru=None):
    """Generate SQL INSERT statements for dictionary table."""
    if words_ru is None:
        words_ru = {}

    # Merge English and Russian translations
    merged = {}
    for word, data in words_en.items():
        ru_translations = []
        if word in words_ru:
            ru_translations = words_ru[word].get("translations", [])

        all_translations = []
        # Add Russian translations first (preferred)
        for t in ru_translations[:3]:
            if t not in all_translations:
                all_translations.append(t)
        # Then English
        for t in data["translations"][:5]:
            if t not in all_translations:
                all_translations.append(t)

        merged[word] = {
            "word": data["word"],
            "pos": data["pos"],
            "translations": all_translations[:8],  # Max 8 total
            "has_russian": bool(ru_translations),
        }

    # Add words that exist only in Russian
    for word, data in words_ru.items():
        if word not in merged:
            merged[word] = {
                "word": data["word"],
                "pos": data.get("pos", ""),
                "translations": data["translations"][:5],
                "has_russian": True,
            }

    # Sort by frequency (basic words first, then alphabetical)
    sorted_words = sorted(merged.items(), key=lambda x: (
        0 if x[1]["has_russian"] else 1,
        0 if x[1].get("pos") in ("particle", "pronoun", "numeral") else 1,
        x[0]
    ))

    total = len(sorted_words)
    print(f"\nGenerating SQL for {total} words...")

    lines = [
        "-- ============================================================",
        "-- dictionary_seed.sql — Korean dictionary from Kaikki.org",
        "-- Auto-generated by scripts/build_dictionary.py",
        "-- DO NOT EDIT MANUALLY",
        "-- ============================================================",
        "",
        "-- Add new columns to dictionary table",
        "ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS part_of_speech VARCHAR(30);",
        "ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS topik_level SMALLINT;",
        "ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS frequency_rank INTEGER;",
        "ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS source VARCHAR(20) DEFAULT 'wiktionary';",
        "",
        "-- Create index for fast lookup by base_word",
        "CREATE INDEX IF NOT EXISTS idx_dictionary_pos ON dictionary(part_of_speech);",
        "CREATE INDEX IF NOT EXISTS idx_dictionary_topik ON dictionary(topik_level);",
        "",
        "-- Seed data",
        "BEGIN;",
    ]

    for rank, (word, data) in enumerate(sorted_words, 1):
        topik = assign_topik_level(word, data.get("pos", ""), rank, total)
        pos = data.get("pos", "") or "unknown"
        translations_json = json.dumps(data["translations"], ensure_ascii=False)

        # Escape single quotes in word and JSON
        safe_word = word.replace("'", "''")
        safe_json = translations_json.replace("'", "''")
        safe_pos = pos.replace("'", "''")

        dict_id = f"W{rank:05d}"

        lines.append(
            f"INSERT INTO dictionary (id, base_word, translations, part_of_speech, topik_level, frequency_rank, source) "
            f"VALUES ('{dict_id}', '{safe_word}', '{safe_json}'::JSONB, '{safe_pos}', {topik}, {rank}, 'wiktionary') "
            f"ON CONFLICT (id) DO NOTHING;"
        )

    lines.extend([
        "COMMIT;",
        "",
        f"-- Total words: {total}",
        f"-- Words with Russian translation: {sum(1 for _, d in sorted_words if d.get('has_russian'))}",
        "",
        "-- Statistics by TOPIK level:",
    ])

    for level in range(1, 7):
        count = sum(1 for _, d in sorted_words if assign_topik_level(_, d.get("pos", ""), 0, 1) == level)
        # Actually recalculate properly
        pass

    # Recalculate stats
    topik_counts = defaultdict(int)
    pos_counts = defaultdict(int)
    for word, data in sorted_words:
        rank_idx = sorted_words.index((word, data)) + 1
        topik = assign_topik_level(word, data.get("pos", ""), rank_idx, total)
        topik_counts[topik] += 1
        pos_counts[data.get("pos", "unknown")] += 1

    for level in range(1, 7):
        lines.append(f"--   TOPIK {level}: {topik_counts.get(level, 0)} words")

    lines.append("-- ")
    lines.append("-- By part of speech:")
    for pos, count in sorted(pos_counts.items(), key=lambda x: -x[1])[:15]:
        lines.append(f"--   {pos}: {count}")

    sql_content = "\n".join(lines) + "\n"

    with open(OUTPUT_SQL, "w", encoding="utf-8") as f:
        f.write(sql_content)

    print(f"SQL written to {OUTPUT_SQL}")
    print(f"Total words: {total}")
    print(f"Words with Russian translation: {sum(1 for _, d in sorted_words if d.get('has_russian'))}")
    for level in range(1, 7):
        print(f"  TOPIK {level}: {topik_counts.get(level, 0)} words")


def main():
    print("=" * 60)
    print("Korean Dictionary Builder from Kaikki.org")
    print("=" * 60)

    # Step 1: Download English Wiktionary Korean data
    if not os.path.exists(TEMP_EN):
        success = download_file(KAIKKI_EN_URL, TEMP_EN, "EN")
        if not success:
            print("Failed to download English Wiktionary data. Aborting.")
            sys.exit(1)
    else:
        print(f"[EN] Using cached file: {TEMP_EN}")

    # Step 2: Parse English data
    words_en = parse_kaikki_file(TEMP_EN, "EN")
    print(f"English dictionary: {len(words_en)} words")

    # Step 3: Try to download Russian Wiktionary Korean data
    words_ru = {}
    try:
        if not os.path.exists(TEMP_RU):
            success = download_file(KAIKKI_RU_URL, TEMP_RU, "RU")
            if success:
                words_ru = parse_kaikki_file(TEMP_RU, "RU")
            else:
                print("[RU] Russian Wiktionary data not available, proceeding with English only")
        else:
            words_ru = parse_kaikki_file(TEMP_RU, "RU")
    except Exception as e:
        print(f"[RU] Error with Russian data: {e}, proceeding with English only")

    print(f"Russian dictionary: {len(words_ru)} words")

    # Step 4: Generate SQL
    generate_sql(words_en, words_ru)

    # Cleanup temp files
    print("\nDone! Temp files kept for reuse. Delete manually if needed:")
    print(f"  {TEMP_EN}")
    if os.path.exists(TEMP_RU):
        print(f"  {TEMP_RU}")


if __name__ == "__main__":
    main()