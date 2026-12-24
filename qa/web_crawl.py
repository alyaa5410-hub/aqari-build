#!/usr/bin/env python3
"""Fast web layer: press buttons on the Expo web export with Playwright.

Layer honesty: this proves web rendering/navigation/button response only.
It does NOT prove Android device behaviour, Google picker, PDF download,
Push, or offline -- those stay emulator/device NOT TESTED until run there.
Denylisted labels (pay/delete/sign/approve/...) are never pressed.
Output JSON matches make_report.py rows (phase crawler-web).
"""
import json
import os
import re
import sys
from pathlib import Path

BASE = Path(os.environ.get("AQARI_QA_BASE", "qa-output"))
URL = os.environ.get("QA_WEB_URL", "http://localhost:8081")
ROUTES = ["", "search", "favorites", "profile", "onboarding",
          "auth/sign-in", "auth/sign-up", "auth/forgot-password",
          "add-listing", "my-listings", "request-property", "browse-map",
          "offices", "lawyers", "deals", "notifications", "settings",
          "support", "premium", "deal-guide", "agreement", "report",
          "account-setup", "legal/terms", "legal/privacy", "admin",
          "office-tools", "lawyer/dashboard", "lawyer/apply"]
DENY = re.compile(
    r"دفع|عربون|حذف|توقيع|صرف|اعتماد|حظر|اشتراك|شراء|إلغاء الصفقة|"
    r"pay|delete|sign|approve|ban|subscribe|purchase", re.I)


def main() -> int:
    from playwright.sync_api import sync_playwright
    rows, pressed = [], 0
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 412, "height": 915})
        for route in ROUTES:
            screen = route or "(home)"
            try:
                page.goto(f"{URL}/{route}", wait_until="networkidle",
                          timeout=30000)
                page.wait_for_timeout(1500)
            except Exception as e:  # noqa: BLE001
                rows.append({"phase": "crawler-web", "role": "web",
                             "screen": screen, "step": "load route",
                             "status": "FAIL (tool)", "note": repr(e)[:200],
                             "screenshot": "",
                             "environment": os.environ.get(
                                 "AQARI_QA_ENV_LABEL", "")})
                continue
            buttons = page.locator(
                "button, [role='button'], a[href]").all()
            seen = set()
            for b in buttons[:80]:
                try:
                    label = (b.inner_text(timeout=500) or "").strip()[:60]
                except Exception:  # noqa: BLE001
                    continue
                if not label or label in seen or DENY.search(label):
                    continue
                seen.add(label)
                before = page.url
                try:
                    b.click(timeout=3000)
                    page.wait_for_timeout(800)
                    pressed += 1
                    status = "PASS"
                    note = f"url {before} -> {page.url}"
                except Exception as e:  # noqa: BLE001
                    status, note = "FAIL (tool)", repr(e)[:200]
                rows.append({"phase": "crawler-web", "role": "web",
                             "screen": screen, "step": label,
                             "status": status, "note": note,
                             "screenshot": "",
                             "environment": os.environ.get(
                                 "AQARI_QA_ENV_LABEL", "")})
                if page.url != f"{URL}/{route}":
                    try:
                        page.goto(f"{URL}/{route}",
                                  wait_until="networkidle", timeout=30000)
                        page.wait_for_timeout(1000)
                    except Exception:  # noqa: BLE001
                        break
        browser.close()
    counts = {s: sum(1 for r in rows if r["status"] == s)
              for s in ("PASS", "FAIL (app)", "FAIL (tool)", "NOT TESTED")}
    out = BASE / "web"
    out.mkdir(parents=True, exist_ok=True)
    (out / "crawler-results.json").write_text(json.dumps(
        {"phase": "crawler-web", "role": "web",
         "environment": os.environ.get("AQARI_QA_ENV_LABEL", ""),
         "pressed": pressed, "counts": counts, "rows": rows},
        ensure_ascii=False), encoding="utf-8")
    print(f"web layer: pressed={pressed} counts={counts}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
