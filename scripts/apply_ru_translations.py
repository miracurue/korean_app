#!/usr/bin/env python3
"""
apply_ru_translations.py — Применяет русские переводы из progress-файла в БД.

Может быть запущен в любой момент, пока build_russian_dictionary.py работает в фоне.
Читает _ru_dict_progress.json и обновляет колонку translations_ru в таблице dictionary.

Использование:
    python3 scripts/apply_ru_translations.py
"""

import json
import os
import subprocess
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
PROGRESS_FILE = os.path.join(SCRIPT_DIR, "_ru_dict_progress.json")
OUTPUT_SQL = os.path.join(SCRIPT_DIR, "dictionary_ru_seed.sql")


def load_env():
    """Load .env for DB credentials."""
    env_path = os.path.join(PROJECT_ROOT, ".env")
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


def generate_sql(translations_map):
    """Generate SQL UPDATE statements from translations."""
    lines = [
        "-- ============================================================",
        "-- dictionary_ru_seed.sql — Russian translations (auto-generated)",
        "-- ============================================================",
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

    lines.extend(["", "COMMIT;", "", f"-- Total: {count} words"])

    sql_content = "\n".join(lines) + "\n"

    with open(OUTPUT_SQL, "w", encoding="utf-8") as f:
        f.write(sql_content)

    return count


def main():
    load_env()

    if not os.path.exists(PROGRESS_FILE):
        print("❌ No progress file found. Run build_russian_dictionary.py first.")
        sys.exit(1)

    with open(PROGRESS_FILE, "r", encoding="utf-8") as f:
        progress = json.load(f)

    translated = progress.get("translated", {})
    failed = progress.get("failed", [])

    print(f"Translated: {len(translated)} words")
    print(f"Failed: {len(failed)} words")

    if not translated:
        print("Nothing to apply yet.")
        return

    # Generate SQL
    count = generate_sql(translated)
    print(f"Generated SQL with {count} UPDATE statements → {OUTPUT_SQL}")

    # Apply to DB
    db_user = os.environ.get("DB_USER", "morrigue")
    db_name = os.environ.get("DB_NAME", "korean_learning")

    cmd = [
        "docker", "compose", "exec", "-T", "db",
        "psql", "-U", db_user, "-d", db_name,
        "-f", "/dev/stdin"
    ]

    print(f"Applying to DB (user={db_user}, db={db_name})...")

    with open(OUTPUT_SQL, "r", encoding="utf-8") as f:
        result = subprocess.run(
            cmd, stdin=f, capture_output=True, text=True,
            cwd=PROJECT_ROOT
        )

    if result.returncode == 0:
        # Count successful UPDATEs from output
        update_count = result.stdout.count("UPDATE")
        print(f"✅ Applied {update_count} updates to database")
    else:
        print(f"❌ DB error: {result.stderr}")
        sys.exit(1)


if __name__ == "__main__":
    main()