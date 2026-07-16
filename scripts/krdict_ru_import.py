#!/usr/bin/env python3
"""
krdict_ru_import.py — Импорт официальных русских переводов из КРДИКТ.

Источник: krdict.korean.go.kr Open API (한국어기초사전 / Корейский словарь для
изучающих, Национальный институт корейского языка). Переводы выполнены
профессиональными переводчиками NIKL, а не нейросетью — то, чего не хватало
предыдущему проходу через z.ai (translations_ru, source='ai', см. миграцию 009).

Для каждого уникального base_word из таблицы dictionary делает точный поиск
по КРДИКТ (метод 'exact' в этом API на практике работает как префиксный
поиск — поэтому дополнительно фильтруем на стороне клиента по точному
совпадению <word>). Собирает переводы, русское определение, произношение,
часть речи и уровень (초급/중급/고급) из всех найденных омонимов/значений.

Результат пишется в progress-файл (для возобновления) и в SQL-файл
UPDATE-ов (ru_source='krdict'), который применяется отдельно через
apply_krdict_ru.py — сами AI-переводы (ru_source='ai') не трогаются,
только дополняются/улучшаются там, где КРДИКТ дал реальное совпадение.

Использование:
    python3 scripts/krdict_ru_import.py
"""

import json
import os
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
PROGRESS_FILE = os.path.join(SCRIPT_DIR, "_krdict_ru_progress.json")
WORDLIST_FILE = os.path.join(SCRIPT_DIR, "_krdict_ru_wordlist.json")
OUTPUT_SQL = os.path.join(SCRIPT_DIR, "dictionary_krdict_ru_seed.sql")

KRDICT_BASE = "https://krdict.korean.go.kr/api/search"


def load_env():
    """Load .env for KRDICT_API_KEY (free key: https://krdict.korean.go.kr/openApi/openApiRegister)."""
    env_path = os.path.join(PROJECT_ROOT, ".env")
    if os.path.exists(env_path):
        with open(env_path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, value = line.partition("=")
                key = key.strip()
                value = value.strip().strip('"').strip("'")
                if key and key not in os.environ:
                    os.environ[key] = value


load_env()
KRDICT_KEY = os.environ.get("KRDICT_API_KEY")
if not KRDICT_KEY:
    print("ERROR: KRDICT_API_KEY not set (in environment or .env). "
          "Register a free key at https://krdict.korean.go.kr/openApi/openApiRegister")
    sys.exit(1)

MAX_WORKERS = int(os.environ.get("KRDICT_WORKERS", "6"))
MAX_RETRIES = 4
RETRY_DELAY = 5
DAILY_CALL_CAP = 45000  # safety margin under documented 50,000/day limit

POS_MAP = {
    "명사": "noun",
    "의존 명사": "noun",
    "동사": "verb",
    "형용사": "adjective",
    "부사": "adverb",
    "관형사": "determiner",
    "대명사": "pronoun",
    "수사": "number",
    "조사": "particle",
    "감탄사": "interjection",
    "접사": "suffix",
    "어미": "suffix",
}
GRADE_MAP = {"초급": 2, "중급": 4, "고급": 6}

ctx = ssl.create_default_context()
ctx.check_hostname = False
ctx.verify_mode = ssl.CERT_NONE

progress_lock = threading.Lock()
call_count = 0
call_count_lock = threading.Lock()
quota_exceeded = threading.Event()


def load_progress():
    if os.path.exists(PROGRESS_FILE):
        with open(PROGRESS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"done": {}, "not_found": [], "failed": []}


def save_progress(progress):
    tmp = PROGRESS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(progress, f, ensure_ascii=False)
    os.replace(tmp, PROGRESS_FILE)


def fetch(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return resp.read().decode("utf-8", errors="replace")


def lookup_word(word):
    """Query KRDICT for `word`, return enriched dict or None if no exact match."""
    q = urllib.parse.quote(word)
    url = (
        f"{KRDICT_BASE}?key={KRDICT_KEY}&q={q}&method=exact"
        f"&translated=y&trans_lang=10&num=100"
    )

    data = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            data = fetch(url)
            break
        except Exception:
            if attempt == MAX_RETRIES:
                return "ERROR"
            time.sleep(RETRY_DELAY * attempt)

    with call_count_lock:
        global call_count
        call_count += 1

    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        return "ERROR"

    if root.tag == "error":
        msg = (root.findtext("message") or "").strip()
        if "Daily API Limit" in msg or "일일" in msg:
            quota_exceeded.set()
            return "ERROR"
        return None  # e.g. no results / benign error for this query

    ru_words = []
    ru_defs = []
    ko_def = None
    pos = None
    pronunciation = None
    grade = None
    target_code = None

    for item in root.findall("item"):
        w = (item.findtext("word") or "").strip()
        if w != word:
            # API's 'exact' behaves like a prefix search; enforce real equality here
            continue
        if target_code is None:
            tc = item.findtext("target_code")
            if tc and tc.isdigit():
                target_code = int(tc)
        if pos is None:
            p = (item.findtext("pos") or "").strip()
            if p:
                pos = p
        if pronunciation is None:
            pr = (item.findtext("pronunciation") or "").strip()
            if pr:
                pronunciation = pr
        if grade is None:
            g = (item.findtext("word_grade") or "").strip()
            if g:
                grade = g

        for sense in item.findall("sense"):
            if ko_def is None:
                d = (sense.findtext("definition") or "").strip()
                if d:
                    ko_def = d
            for trans in sense.findall("translation"):
                tw = (trans.findtext("trans_word") or "").strip()
                td = (trans.findtext("trans_dfn") or "").strip()
                if tw:
                    for part in tw.split(";"):
                        part = part.strip()
                        if part and part not in ru_words:
                            ru_words.append(part)
                if td and td not in ru_defs:
                    ru_defs.append(td)

    if not ru_words:
        return None

    return {
        "translations_ru": ru_words[:8],
        "definition_ru": ru_defs[0] if ru_defs else None,
        "definition_ko": ko_def,
        "pos": POS_MAP.get(pos) if pos else None,
        "pronunciation": pronunciation,
        "topik_level": GRADE_MAP.get(grade),
        "target_code": target_code,
    }


def process_word(word):
    if quota_exceeded.is_set():
        return (word, "SKIP")
    result = lookup_word(word)
    if result in (None, "ERROR") and result != "ERROR" and word.strip("-") != word:
        # Wiktionary marks bound morphemes with a leading/trailing hyphen
        # ("-까지"); KRDICT lists the same headword without it ("까지").
        stripped = word.strip("-")
        if stripped:
            result = lookup_word(stripped)
    return (word, result)


def generate_sql(done_map):
    lines = [
        "-- ============================================================",
        "-- dictionary_krdict_ru_seed.sql — Official KRDICT Russian data",
        "-- Auto-generated by scripts/krdict_ru_import.py — DO NOT EDIT",
        "-- Source: krdict.korean.go.kr (NIKL, human-translated, CC BY-SA 2.0 KR)",
        "-- ============================================================",
        "",
        "BEGIN;",
        "",
    ]
    count = 0
    for base_word, info in sorted(done_map.items()):
        if not info or not info.get("translations_ru"):
            continue
        ru_json = json.dumps(info["translations_ru"], ensure_ascii=False)
        safe_word = base_word.replace("'", "''")
        safe_ru_json = ru_json.replace("'", "''")

        def sql_str_or_null(v):
            if v is None:
                return "NULL"
            return "'" + str(v).replace("'", "''") + "'"

        def_ru = sql_str_or_null(info.get("definition_ru"))
        def_ko = sql_str_or_null(info.get("definition_ko"))
        pos = sql_str_or_null(info.get("pos"))
        pron = sql_str_or_null(info.get("pronunciation"))
        topik = info.get("topik_level")
        topik_sql = str(topik) if topik is not None else "NULL"
        tc = info.get("target_code")
        tc_sql = str(tc) if tc is not None else "NULL"

        lines.append(
            "UPDATE dictionary SET "
            f"translations_ru = '{safe_ru_json}'::JSONB, "
            f"definition_ru = {def_ru}, "
            f"definition_ko = COALESCE(definition_ko, {def_ko}), "
            f"part_of_speech = COALESCE(part_of_speech, {pos}), "
            f"pronunciation = COALESCE(pronunciation, {pron}), "
            f"topik_level = COALESCE(topik_level, {topik_sql}), "
            f"krdict_target_code = {tc_sql}, "
            "ru_source = 'krdict' "
            f"WHERE base_word = '{safe_word}';"
        )
        count += 1

    lines.extend(["", "COMMIT;", "", f"-- Total words updated from KRDICT: {count}"])
    with open(OUTPUT_SQL, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nSQL written to {OUTPUT_SQL} ({count} words)")


def main():
    if not os.path.exists(WORDLIST_FILE):
        print(f"ERROR: word list not found at {WORDLIST_FILE}. "
              f"Generate it first (see scripts/krdict_ru_export_wordlist.sh).")
        sys.exit(1)

    with open(WORDLIST_FILE, "r", encoding="utf-8") as f:
        all_words = json.load(f)

    progress = load_progress()
    done = progress["done"]
    not_found = set(progress["not_found"])
    failed = set(progress["failed"])

    todo = [w for w in all_words if w not in done and w not in not_found and w not in failed]
    print(f"Total distinct words: {len(all_words)}")
    print(f"Already done: {len(done)} | not_found: {len(not_found)} | failed: {len(failed)}")
    print(f"To process: {len(todo)}")

    if not todo:
        print("Nothing to do. Regenerating SQL from existing progress...")
        generate_sql(done)
        return

    start_time = time.time()
    completed = 0

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {executor.submit(process_word, w): w for w in todo}
        for future in as_completed(futures):
            word, result = future.result()
            completed += 1

            with progress_lock:
                if result == "SKIP":
                    pass
                elif result == "ERROR":
                    failed.add(word)
                elif result is None:
                    not_found.add(word)
                else:
                    done[word] = result

                if completed % 200 == 0 or completed == len(todo):
                    progress["done"] = done
                    progress["not_found"] = list(not_found)
                    progress["failed"] = list(failed)
                    save_progress(progress)
                    elapsed = time.time() - start_time
                    rate = completed / elapsed * 60 if elapsed > 0 else 0
                    remaining = (len(todo) - completed) / rate if rate > 0 else 0
                    print(
                        f"[{completed}/{len(todo)}] done={len(done)} "
                        f"not_found={len(not_found)} failed={len(failed)} "
                        f"calls={call_count} | ~{remaining:.0f} min remaining",
                        flush=True,
                    )

            if quota_exceeded.is_set():
                print("\n*** Daily KRDICT API quota exceeded — stopping early. ***")
                print("Progress saved. Re-run tomorrow to resume.")
                break
            if call_count >= DAILY_CALL_CAP:
                print(f"\n*** Reached safety cap of {DAILY_CALL_CAP} calls — stopping. ***")
                break

    progress["done"] = done
    progress["not_found"] = list(not_found)
    progress["failed"] = list(failed)
    save_progress(progress)

    elapsed = time.time() - start_time
    print(f"\nDone in {elapsed/60:.1f} min — {len(done)} matched, "
          f"{len(not_found)} not in KRDICT, {len(failed)} failed, "
          f"{call_count} API calls this run")

    generate_sql(done)
    print("\nNext: review scripts/dictionary_krdict_ru_seed.sql, then:")
    print("   python3 scripts/apply_krdict_ru.py")


if __name__ == "__main__":
    main()
