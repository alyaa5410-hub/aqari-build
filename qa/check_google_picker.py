#!/usr/bin/env python3
"""Google sign-in picker check — Ahmed's rule: any browser = FAIL.

Opens sign-in as guest, taps «المتابعة عبر جوجل», polls the foreground
package for 25s:
  PASS       a Google account picker surface (com.google.android.gms) or an
             in-app account chooser appeared; NO browser package foregrounded.
             (Completing sign-in needs a Google account on the emulator and
             is recorded NOT TESTED here — picker-only proof.)
  FAIL       any browser package foregrounded, app died, or the Google
             button is missing/unresponsive with an error dialog.
  NOT TESTED never used for the button itself; only the completed-login
             sub-step is NOT TESTED without QA_GOOGLE_ON_EMULATOR=1.
"""
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from qa_lib import (BASE, BROWSER_PKGS, GOOGLE_PKGS, PKG, Recorder, back,
                    clear_and_launch, deeplink, find, foreground_pkg,
                    tap_text, wait_for, dismiss_system_dialogs,
                    diagnostic_note, hierarchy, screen_texts)

OUT = BASE / "google-picker"


def main():
    rec = Recorder(phase="google-picker", role="guest", out_dir=OUT)
    clear_and_launch()
    dismiss_system_dialogs()
    # Onboarding gate: run #3 stayed on onboarding (deeplink before
    # dismissing it does not reach sign-in). Tap start/skip until the
    # sign-in screen or its Google button is actually visible.
    for _ in range(6):
        if find(r"المتابعة عبر جوجل|Continue with Google|تسجيل الدخول"):
            break
        if not (tap_text(r"^ابدأ الآن$", wait=3)
                or tap_text(r"^تخطي$", wait=3)):
            break
        dismiss_system_dialogs()
    deeplink("auth/sign-in", wait=10)
    dismiss_system_dialogs()
    if not wait_for(r"المتابعة عبر جوجل|Continue with Google", timeout=30,
                    scrolls=2):
        _nodes = hierarchy()
        _texts = " | ".join(screen_texts(_nodes))
        _on_signin = "تسجيل الدخول" in _texts or "Sign in" in _texts
        rec.record("auth/sign-in", "google button visible",
                   "FAIL (app)" if _on_signin else "FAIL (tool)",
                   "«المتابعة عبر جوجل» not found; "
                   + ("on sign-in screen" if _on_signin
                      else "sign-in screen not reached")
                   + "; " + diagnostic_note(_nodes))
        rec.write("google-picker-results")
        return 1
    rec.record("auth/sign-in", "google button visible", "PASS", shot=True)
    if not tap_text(r"المتابعة عبر جوجل", wait=2):
        rec.record("auth/sign-in", "tap google button", "FAIL (tool)",
                   "button visible but not tappable")
        rec.write("google-picker-results")
        return 1
    rec.pressed += 1
    seen, deadline = [], time.time() + 25
    verdict = None
    while time.time() < deadline:
        fg = foreground_pkg()
        if fg not in seen:
            seen.append(fg)
        if fg in BROWSER_PKGS:
            verdict = ("FAIL (app)", f"browser opened: foreground={fg} "
                               f"(Ahmed rule: any browser = FAIL)")
            break
        if fg in GOOGLE_PKGS:
            verdict = ("PASS", f"native Google picker foreground={fg}, "
                               "no browser")
            break
        if fg == PKG and find(r"اختر حساب|Choose an account|حساب Google"):
            verdict = ("PASS", "in-app/Google account chooser visible, "
                               "no browser")
            break
        time.sleep(2)
    if verdict is None:
        err = find(r"غير متاح|تعذّر|خطأ|unavailable|error")
        if err:
            verdict = ("FAIL (app)", "error dialog after tap, no picker: "
                               + (err["text"] or err["desc"]))
        elif seen == ["unknown"] or "unknown" in seen and PKG not in seen:
            verdict = ("FAIL (tool)", "foreground unobservable within 25s; "
                       f"picker verdict inconclusive, seen={seen}")
        else:
            verdict = ("FAIL (app)", "no picker and no browser within 25s; "
                       f"foregrounds seen={seen}")
    rec.record("auth/sign-in", "google picker (browser=FAIL)", verdict[0],
               verdict[1], shot=True)
    if os.environ.get("QA_GOOGLE_ON_EMULATOR") == "1":
        rec.record("auth/sign-in", "complete google sign-in", "NOT TESTED",
                   "account present flag set but automated completion is "
                   "not implemented; verify manually on device")
    else:
        rec.record("auth/sign-in", "complete google sign-in", "NOT TESTED",
                   "no Google account provisioned on emulator; picker "
                   "surface only. Device proof still required.")
    back(wait=3)
    back(wait=3)
    counts = rec.write("google-picker-results")
    return 1 if counts["FAIL (app)"] or counts["FAIL (tool)"] else 0


if __name__ == "__main__":
    sys.exit(main())
