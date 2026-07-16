#!/usr/bin/env python3
"""
apply_krdict_ru.py — Применяет scripts/dictionary_krdict_ru_seed.sql к БД
через `docker exec ... psql`, не требуя psycopg2. Можно запускать повторно
по мере прогресса krdict_ru_import.py (idempotent UPDATE-ы).

Использование:
    python3 scripts/apply_krdict_ru.py
"""

import os
import subprocess
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SQL_FILE = os.path.join(SCRIPT_DIR, "dictionary_krdict_ru_seed.sql")

DB_CONTAINER = os.environ.get("KRDICT_DB_CONTAINER", "korean_app_db")
DB_USER = os.environ.get("DB_USER", "morrigue")
DB_NAME = os.environ.get("DB_NAME", "korean_learning")


def main():
    if not os.path.exists(SQL_FILE):
        print(f"ERROR: {SQL_FILE} not found. Run krdict_ru_import.py first.")
        sys.exit(1)

    with open(SQL_FILE, "rb") as f:
        sql_bytes = f.read()

    print(f"Applying {SQL_FILE} ({len(sql_bytes)} bytes) to {DB_NAME}@{DB_CONTAINER}...")
    result = subprocess.run(
        ["docker", "exec", "-i", DB_CONTAINER, "psql", "-U", DB_USER, "-d", DB_NAME,
         "-v", "ON_ERROR_STOP=1"],
        input=sql_bytes,
        capture_output=True,
    )
    print(result.stdout.decode("utf-8", errors="replace"))
    if result.returncode != 0:
        print(result.stderr.decode("utf-8", errors="replace"), file=sys.stderr)
        sys.exit(result.returncode)

    verify = subprocess.run(
        ["docker", "exec", DB_CONTAINER, "psql", "-U", DB_USER, "-d", DB_NAME, "-t", "-A", "-c",
         "SELECT ru_source, count(*) FROM dictionary GROUP BY ru_source ORDER BY ru_source NULLS LAST;"],
        capture_output=True,
    )
    print("\nru_source breakdown after apply:")
    print(verify.stdout.decode("utf-8", errors="replace"))


if __name__ == "__main__":
    main()
