#!/usr/bin/env python3
"""
build_russian_dictionary.py — Создание корейско-русского словаря.

Источники:
1. Существующая таблица dictionary в БД (32K слов, EN translations)
2. z.ai API для перевода английских значений на русский

Стратегия:
- Читает существующие слова из БД (или из dictionary_seed.sql fallback)
- Пакетно переводит английские translations на русский через z.ai
- Сохраняет в translations_ru JSONB колонку
- Генерирует SQL обновления для Batch применения

Использование:
    python3 scripts/build_russian_dictionary.py

Требует:
    ZAI_API_KEY в переменной окружения (или .env файл)
"""

import json
import os
import re
import sys
import time
import threading
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed

# ============================================================
# Configuration
# ============================================================
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUTPUT_SQL = os.path.join(SCRIPT_DIR, "dictionary_ru_seed.sql")
PROGRESS_FILE = os.path.join(SCRIPT_DIR, "_ru_dict_progress.json")

# Batch size for z.ai API
BATCH_SIZE = 50  # words per API call (reduced for reliability)
MAX_RETRIES = 5
RETRY_DELAY = 10  # base seconds, with exponential backoff

# z.ai API config
ZAI_API_URL = "https://api.z.ai/api/paas/v4/chat/completions"
ZAI_MODEL = os.environ.get("ZAI_MODEL", "glm-4.6")


def load_env():
    """Load .env file if it exists."""
    env_paths = [
        os.path.join(PROJECT_ROOT, ".env"),
        os.path.join(PROJECT_ROOT, "backend", ".env"),
    ]
    for env_path in env_paths:
        if os.path.exists(env_path):
            with open(env_path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith("#"):
                        continue
                    if "=" in line:
                        key, _, value = line.partition("=")
                        key = key.strip()
                        value = value.strip().strip('"').strip("'")
                        if key and key not in os.environ:
                            os.environ[key] = value
            print(f"Loaded .env from {env_path}")


def extract_words_from_seed_sql():
    """Extract words from existing dictionary_seed.sql as fallback."""
    seed_path = os.path.join(SCRIPT_DIR, "dictionary_seed.sql")
    if not os.path.exists(seed_path):
        print(f"No seed file found at {seed_path}")
        return []

    words = []
    pattern = re.compile(
        r"INSERT INTO dictionary \(id, base_word, translations, part_of_speech, topik_level, frequency_rank, source\) "
        r"VALUES \('([^']+)', '([^']+)', '(\[.*?\])'::JSONB, '([^']*)', (\d+), (\d+), '([^']+)'\)"
    )

    with open(seed_path, "r", encoding="utf-8") as f:
        for line in f:
            match = pattern.search(line)
            if match:
                word_id, base_word, translations_json, pos, topik, rank, source = match.groups()
                try:
                    translations = json.loads(translations_json)
                except json.JSONDecodeError:
                    translations = []
                words.append({
                    "id": word_id,
                    "base_word": base_word,
                    "translations": translations,
                    "part_of_speech": pos if pos != "unknown" else None,
                    "topik_level": int(topik),
                    "frequency_rank": int(rank),
                    "source": source,
                })

    print(f"Extracted {len(words)} words from seed SQL")
    return words


def load_progress():
    """Load translation progress from file."""
    if os.path.exists(PROGRESS_FILE):
        with open(PROGRESS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"translated": {}, "failed": []}


def save_progress(progress):
    """Save translation progress to file."""
    with open(PROGRESS_FILE, "w", encoding="utf-8") as f:
        json.dump(progress, f, ensure_ascii=False)


def translate_batch_zai(words_batch, api_key):
    """
    Translate a batch of Korean words to Russian using z.ai API.
    
    Args:
        words_batch: List of dicts with 'base_word' and 'translations' (EN)
        api_key: ZAI_API_KEY
    
    Returns:
        Dict mapping base_word -> list of Russian translations
    """
    # Build input: Korean word + English translations
    word_list = []
    for i, w in enumerate(words_batch):
        en_str = "; ".join(w["translations"][:3]) if w["translations"] else ""
        word_list.append(f"{i + 1}. {w['base_word']} — {en_str}")

    input_text = "\n".join(word_list)

    system_prompt = """Ты — профессиональный переводчик корейского языка на русский. 
Твоя задача — перевести корейские слова на русский язык.

Формат ответа — строго JSON, без markdown, без пояснений:
{
  "translations": [
    {"word": "корейское слово", "ru": ["русский перевод 1", "перевод 2"]}
  ]
}

Правила:
1. Для каждого слова давай 1-3 наиболее точных русских перевода
2. Переводы должны быть краткими (1-3 слова каждый)
3. Если английский перевод неоднозначен, выбери наиболее подходящий для корейского слова
4. Не выдумывай переводы — если не уверен, дай хотя бы один базовый"""

    user_message = f"Переведи эти корейские слова на русский язык:\n\n{input_text}"

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    payload = {
        "model": ZAI_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_message},
        ],
        "temperature": 0.3,
        "max_tokens": 8192,
    }

    # Use urllib instead of requests for fewer dependencies
    import urllib.request
    import urllib.error

    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(ZAI_API_URL, data=data, headers=headers, method="POST")

    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            response_data = json.loads(resp.read().decode("utf-8"))
            content = response_data.get("choices", [{}])[0].get("message", {}).get("content", "")

        if not content:
            return {}

        # Clean markdown wrappers
        content = re.sub(r'^```json?\s*', '', content, flags=re.IGNORECASE)
        content = re.sub(r'\s*```$', '', content, flags=re.IGNORECASE)
        content = content.strip()

        parsed = json.loads(content)
        results = {}

        for item in parsed.get("translations", []):
            word = item.get("word", "").strip()
            ru_translations = item.get("ru", [])
            if word and isinstance(ru_translations, list):
                # Clean translations
                clean_ru = [t.strip() for t in ru_translations if t and t.strip()]
                if clean_ru:
                    results[word] = clean_ru[:3]  # Max 3 translations

        return results

    except urllib.error.HTTPError as e:
        error_body = e.read().decode("utf-8", errors="replace")
        print(f"  z.ai HTTP {e.code}: {error_body[:200]}")
        return None  # None = error, {} = empty but OK
    except Exception as e:
        print(f"  z.ai error: {e}")
        return None


def generate_sql_update(translations_map):
    """Generate SQL UPDATE statements for translations_ru."""
    lines = [
        "-- ============================================================",
        "-- dictionary_ru_seed.sql — Russian translations for Korean dictionary",
        "-- Auto-generated by scripts/build_russian_dictionary.py",
        "-- DO NOT EDIT MANUALLY",
        "-- ============================================================",
        "",
        "-- Ensure columns exist (migration 008)",
        "ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS translations_ru JSONB DEFAULT '[]'::JSONB;",
        "ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS pronunciation VARCHAR(255);",
        "ALTER TABLE dictionary ADD COLUMN IF NOT EXISTS definition_ko TEXT;",
        "",
        "BEGIN;",
        "",
    ]

    count = 0
    for base_word, ru_list in sorted(translations_map.items()):
        if not ru_list:
            continue
        ru_json = json.dumps(ru_list, ensure_ascii=False)
        safe_word = base_word.replace("'", "''")
        safe_json = ru_json.replace("'", "''")

        lines.append(
            f"UPDATE dictionary SET translations_ru = '{safe_json}'::JSONB "
            f"WHERE base_word = '{safe_word}';"
        )
        count += 1

    lines.extend([
        "",
        "COMMIT;",
        "",
        f"-- Total words updated with Russian translations: {count}",
    ])

    sql_content = "\n".join(lines) + "\n"

    with open(OUTPUT_SQL, "w", encoding="utf-8") as f:
        f.write(sql_content)

    print(f"\nSQL written to {OUTPUT_SQL}")
    print(f"Total words with Russian translations: {count}")


# Number of parallel workers for z.ai API calls
MAX_WORKERS = int(os.environ.get("RU_DICT_WORKERS", "3"))

# Thread-safe progress lock
progress_lock = threading.Lock()


def process_batch(batch_idx, total_batches, batch, api_key):
    """Process a single batch with retries and exponential backoff.
    Returns (batch_idx, result_or_None, batch_words)."""
    for attempt in range(1, MAX_RETRIES + 1):
        result = translate_batch_zai(batch, api_key)
        if result is not None:
            return (batch_idx, result, batch)
        delay = RETRY_DELAY * (2 ** (attempt - 1))  # 10, 20, 40, 80, 160s
        print(f"  [Batch {batch_idx+1}/{total_batches}] Retry {attempt}/{MAX_RETRIES} "
              f"(waiting {delay}s)...")
        time.sleep(delay)
    return (batch_idx, None, batch)


def main():
    print("=" * 60)
    print("Korean-Russian Dictionary Builder")
    print("Strategy: z.ai batch translation of EN→RU (parallel)")
    print("=" * 60)

    # Load .env
    load_env()

    api_key = os.environ.get("ZAI_API_KEY")
    if not api_key:
        print("ERROR: ZAI_API_KEY not found in environment or .env file")
        sys.exit(1)

    print(f"ZAI_MODEL: {ZAI_MODEL}")
    print(f"MAX_WORKERS: {MAX_WORKERS}")

    # Step 1: Load words from seed SQL
    words = extract_words_from_seed_sql()
    if not words:
        print("No words found. Run build_dictionary.py first.")
        sys.exit(1)

    # Step 2: Load progress
    progress = load_progress()
    translated_map = progress.get("translated", {})
    failed = set(progress.get("failed", []))

    # Filter out already translated words
    todo = [w for w in words if w["base_word"] not in translated_map and w["base_word"] not in failed]
    print(f"Total words: {len(words)}")
    print(f"Already translated: {len(translated_map)}")
    print(f"Failed: {len(failed)}")
    print(f"To translate: {len(todo)}")

    if not todo:
        print("\nAll words already processed! Generating SQL...")
        generate_sql_update(translated_map)
        return

    # Step 3: Batch translate in parallel
    batches = []
    for i in range(0, len(todo), BATCH_SIZE):
        batches.append(todo[i:i + BATCH_SIZE])

    total_batches = len(batches)
    print(f"\nTranslating {total_batches} batches × {BATCH_SIZE} words "
          f"with {MAX_WORKERS} parallel workers...")
    print(f"Estimated time: ~{total_batches // MAX_WORKERS} min\n")

    completed = 0
    start_time = time.time()

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {
            executor.submit(process_batch, idx, total_batches, batch, api_key): idx
            for idx, batch in enumerate(batches)
        }

        for future in as_completed(futures):
            batch_idx, result, batch = future.result()
            completed += 1

            with progress_lock:
                if result is None:
                    print(f"  [{completed}/{total_batches}] Batch {batch_idx+1} FAILED "
                          f"({len(batch)} words)")
                    for w in batch:
                        failed.add(w["base_word"])
                else:
                    matched = 0
                    for w in batch:
                        ru = result.get(w["base_word"])
                        if ru:
                            translated_map[w["base_word"]] = ru
                            matched += 1
                    elapsed = time.time() - start_time
                    rate = completed / elapsed * 60 if elapsed > 0 else 0
                    remaining = (total_batches - completed) / rate if rate > 0 else 0
                    print(f"  [{completed}/{total_batches}] Batch {batch_idx+1}: "
                          f"{matched}/{len(batch)} translated "
                          f"| Total: {len(translated_map)} "
                          f"| ~{remaining:.0f} min remaining")

                # Save progress every 5 completed batches
                if completed % 5 == 0:
                    progress["translated"] = translated_map
                    progress["failed"] = list(failed)
                    save_progress(progress)

    # Final progress save
    progress["translated"] = translated_map
    progress["failed"] = list(failed)
    save_progress(progress)
    elapsed = time.time() - start_time
    print(f"\nDone in {elapsed/60:.1f} min — "
          f"{len(translated_map)} translated, {len(failed)} failed")

    # Step 4: Generate SQL
    generate_sql_update(translated_map)

    print("\n✅ Done!")
    print(f"   Apply to DB: python3 scripts/apply_ru_translations.py")
    print(f"   Or manually: psql -f scripts/dictionary_ru_seed.sql")


if __name__ == "__main__":
    main()