#!/usr/bin/env python3
"""Test KRDICT API for Russian translations. Writes results to /tmp."""
import urllib.request, urllib.parse, ssl, json, time, sys, os
import xml.etree.ElementTree as ET

KRDICT_KEY = os.environ.get("KRDICT_API_KEY")
if not KRDICT_KEY:
    print("ERROR: KRDICT_API_KEY not set (in environment or .env). "
          "Register a free key at https://krdict.korean.go.kr/openApi/openApiRegister")
    sys.exit(1)
KRDICT_BASE = "https://krdict.korean.go.kr/api"
OUTPUT = "/tmp/krdict_ru_results.json"

ctx = ssl.create_default_context()
ctx.check_hostname = False
ctx.verify_mode = ssl.CERT_NONE

def fetch(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except Exception as e:
        return f"FETCH_ERROR: {e}"

def main():
    w = urllib.parse.quote("사랑")
    tests = [
        ("1_search_basic", f"{KRDICT_BASE}/search?key={KRDICT_KEY}&q={w}&num=10&start=1&method=exact"),
        ("2_search_rus", f"{KRDICT_BASE}/search?key={KRDICT_KEY}&q={w}&trans_lang=rus&num=10&start=1&method=exact"),
        ("3_view_basic", f"{KRDICT_BASE}/view?key={KRDICT_KEY}&q={w}&target_code=66649"),
        ("4_view_rus", f"{KRDICT_BASE}/view?key={KRDICT_KEY}&q={w}&target_code=66649&trans_lang=rus"),
        ("5_view_rus_method", f"{KRDICT_BASE}/view?key={KRDICT_KEY}&method=exact&q={w}&target_code=66649&trans_lang=rus"),
        ("6_search_eng_ref", f"{KRDICT_BASE}/search?key={KRDICT_KEY}&q={w}&trans_lang=eng&num=10&start=1&method=exact"),
    ]
    
    results = {}
    for label, url in tests:
        print(f"[{label}] fetching...", flush=True)
        data = fetch(url)
        has_trans = "trans_word" in data or "trans_dfn" in data
        has_error = "<error>" in data
        print(f"  len={len(data)} trans={has_trans} err={has_error}", flush=True)
        
        if has_trans:
            print(f"  *** FOUND TRANSLATIONS ***", flush=True)
            print(f"  {data[:1500]}", flush=True)
        elif has_error:
            try:
                root = ET.fromstring(data.strip())
                err = root.find(".//error")
                if err is not None:
                    print(f"  Error {err.findtext('error_code','?')}: {err.findtext('message','?')}", flush=True)
            except:
                print(f"  {data[:200]}", flush=True)
        else:
            # Check if there's a translation section
            print(f"  {data[:600]}", flush=True)
        
        results[label] = {"len": len(data), "has_trans": has_trans, "has_error": has_error, "data": data[:2000]}
        time.sleep(0.5)
    
    found = any(r["has_trans"] for r in results.values())
    print(f"\n{'✅ FOUND' if found else '❌ NOT FOUND'} translations", flush=True)
    
    with open(OUTPUT, "w", encoding="utf-8") as f:
        json.dump({"found": found, "results": results}, f, ensure_ascii=False, indent=2)
    print(f"Saved to {OUTPUT}", flush=True)

if __name__ == "__main__":
    main()