#!/usr/bin/env python3
"""
test_krdict_view.py — Тестирует KRDICT /api/view endpoint на наличие русских переводов.
Пишет результат в /tmp/krdict_view_result.txt
"""
import urllib.request
import urllib.parse
import ssl
import sys
import time
import os

KRDICT_KEY = os.environ.get("KRDICT_API_KEY")
if not KRDICT_KEY:
    print("ERROR: KRDICT_API_KEY not set (in environment or .env). "
          "Register a free key at https://krdict.korean.go.kr/openApi/openApiRegister")
    sys.exit(1)
OUTPUT = "/tmp/krdict_view_result.txt"

def main():
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    results = []

    # Test multiple words with view endpoint
    test_words = [
        ("사랑", "66649"),    # love
        ("안녕하세요", None),   # hello
        ("친구", None),       # friend
    ]

    for word, code in test_words:
        # If we have target_code, use it; otherwise search first
        if code:
            # Test view with trans_lang=rus
            url = f"https://krdict.korean.go.kr/api/view?key={KRDICT_KEY}&q={urllib.parse.quote(word)}&target_code={code}&trans_lang=rus&translated=y"
            results.append(f"\n{'='*60}")
            results.append(f"Word: {word} (code={code})")
            results.append(f"URL: {url}")

            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            try:
                with urllib.request.urlopen(req, timeout=20, context=ctx) as resp:
                    data = resp.read().decode("utf-8", errors="replace")
                    has_trans = "translation" in data.lower() or "trans_word" in data.lower()
                    results.append(f"Status: {resp.status}, Length: {len(data)}")
                    results.append(f"Has translations: {has_trans}")
                    if has_trans:
                        results.append("*** RUSSIAN TRANSLATIONS FOUND! ***")
                    results.append(f"Full response:\n{data[:3000]}")
            except Exception as e:
                results.append(f"Error: {e}")

        # Also try search with trans_lang=rus and check if translation tags appear
        url2 = f"https://krdict.korean.go.kr/api/search?key={KRDICT_KEY}&q={urllib.parse.quote(word)}&trans_lang=rus&num=10&start=1&method=exact&translated=y"
        results.append(f"\n--- Search with translated=y ---")
        req2 = urllib.request.Request(url2, headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urllib.request.urlopen(req2, timeout=20, context=ctx) as resp:
                data2 = resp.read().decode("utf-8", errors="replace")
                has_trans2 = "translation" in data2.lower() or "trans_word" in data2.lower()
                results.append(f"Status: {resp.status}, Length: {len(data2)}")
                results.append(f"Has translations: {has_trans2}")
                results.append(f"Response (first 1500):\n{data2[:1500]}")
        except Exception as e:
            results.append(f"Error: {e}")

        time.sleep(1)

    # Also test the /api/search with just English to see format
    url3 = f"https://krdict.korean.go.kr/api/search?key={KRDICT_KEY}&q={urllib.parse.quote('사랑')}&trans_lang=eng&num=3&start=1&method=exact&translated=y"
    results.append(f"\n{'='*60}")
    results.append(f"English reference (trans_lang=eng):")
    req3 = urllib.request.Request(url3, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req3, timeout=20, context=ctx) as resp:
            data3 = resp.read().decode("utf-8", errors="replace")
            has_trans3 = "translation" in data3.lower()
            results.append(f"Status: {resp.status}, Length: {len(data3)}")
            results.append(f"Has translations: {has_trans3}")
            if has_trans3:
                results.append("*** EN translations found - checking format ***")
            results.append(f"Response:\n{data3[:2000]}")
    except Exception as e:
        results.append(f"Error: {e}")

    output = "\n".join(results)
    with open(OUTPUT, "w", encoding="utf-8") as f:
        f.write(output)

    print(f"Done! Results written to {OUTPUT}")
    print(f"Total length: {len(output)} chars")

if __name__ == "__main__":
    main()