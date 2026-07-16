#!/usr/bin/env python3
"""Apply z.ai translations + search GitHub for KR-RU datasets."""
import json, os, sys, subprocess, time, urllib.request

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROGRESS_FILE = os.path.join(SCRIPT_DIR, "_ru_dict_progress.json")

def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)

def step1():
    log("STEP 1: Apply Russian translations to DB")
    if not os.path.exists(PROGRESS_FILE):
        log(f"ERROR: {PROGRESS_FILE} not found")
        return False
    with open(PROGRESS_FILE, "r", encoding="utf-8") as f:
        progress = json.load(f)
    translated = progress.get("translated", {})
    log(f"Loaded {len(translated)} translated words")
    if not translated:
        log("No translations found")
        return False
    
    sql_lines = ["BEGIN;", ""]
    count = 0
    for word, ru_list in sorted(translated.items()):
        if not ru_list:
            continue
        ru_json = json.dumps(ru_list, ensure_ascii=False)
        safe_word = word.replace("'", "''")
        safe_json = ru_json.replace("'", "''")
        sql_lines.append(f"UPDATE dictionary SET translations_ru = '{safe_json}'::JSONB WHERE base_word = '{safe_word}';")
        count += 1
    sql_lines.extend(["", "COMMIT;"])
    
    sql_path = os.path.join(SCRIPT_DIR, "dictionary_ru_seed.sql")
    with open(sql_path, "w", encoding="utf-8") as f:
        f.write("\n".join(sql_lines))
    log(f"Generated SQL with {count} UPDATEs")
    
    log("Applying to DB...")
    for container in ["korean_app-db-1", "korean_app_db_1"]:
        r = subprocess.run(
            ["docker", "exec", "-i", container, "psql", "-U", "morrigue", "-d", "korean_app"],
            input="\n".join(sql_lines), capture_output=True, text=True, timeout=60,
        )
        if r.returncode == 0:
            log(f"✅ Applied via {container}")
            v = subprocess.run(
                ["docker", "exec", container, "psql", "-U", "morrigue", "-d", "korean_app", "-t", "-c",
                 "SELECT COUNT(*) FROM dictionary WHERE translations_ru IS NOT NULL AND translations_ru != '[]'::JSONB;"],
                capture_output=True, text=True, timeout=30,
            )
            log(f"Words with RU translations: {v.stdout.strip()}")
            return True
        else:
            log(f"Container {container} failed: {r.stderr[:200]}")
    return False

def step2():
    log("\nSTEP 2: Search GitHub for KR-RU dictionary datasets")
    queries = ["korean russian dictionary", "korean-russian translation", "한국어 러시아어 사전"]
    found = []
    for q in queries:
        log(f"\nSearch: {q}")
        url = f"https://api.github.com/search/repositories?q={q.replace(' ', '+')}&sort=stars&per_page=5"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/vnd.github.v3+json"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                items = data.get("items", [])
                log(f"  Total: {data.get('total_count', 0)}, top {len(items)}:")
                for item in items:
                    name = item.get("full_name", "?")
                    stars = item.get("stargazers_count", 0)
                    desc = (item.get("description") or "")[:100]
                    log(f"    ⭐{stars:>5} {name} | {desc}")
                    found.append({"name": name, "stars": stars, "url": item.get("html_url", "")})
            time.sleep(2)
        except Exception as e:
            log(f"  Error: {e}")
    
    with open("/tmp/github_kr_ru_repos.json", "w") as f:
        json.dump(found, f, ensure_ascii=False, indent=2)
    log(f"\nSaved {len(found)} repos to /tmp/github_kr_ru_repos.json")
    return found

if __name__ == "__main__":
    ok = step1()
    repos = step2()
    log(f"\n=== SUMMARY ===")
    log(f"Translations applied: {'YES' if ok else 'NO'}")
    log(f"GitHub repos found: {len(repos)}")
    log("DONE!")
