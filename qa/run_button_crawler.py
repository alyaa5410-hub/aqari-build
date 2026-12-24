#!/usr/bin/env python3
"""Conservative guest-screen button crawler (pre-login), fixed after run #1.

Run #1 failure modes fixed here: foreground detection returned "unknown"
after every tap, stale queued coordinates were tapped in the Android
launcher/other apps, and every outcome was blamed on the app. Now:
  * taps are hard-contained to package com.aqari.app nodes only;
  * the hierarchy is re-dumped and the element re-located by stable
    identity before every tap (no stale coordinate queue);
  * leaving the app relaunches it immediately and is recorded
    FAIL (tool), never FAIL (app), and nothing is tapped outside;
  * crash/error/no-response inside the app is FAIL (app).
Denylisted labels are NOT TESTED. No credentials, no form submits.
Env: AQARI_QA_BASE, AQARI_QA_TAG (default guest), AQARI_QA_MAX_TAPS (120).
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from qa_lib import (BASE, DENY, PKG, Recorder, app_alive, back,
                    classify_outcome, ensure_in_app, foreground_pkg,
                    hierarchy, label_of, launch, node_identity, relocate,
                    screen_signature, screen_texts, tap_node, is_dev_node,
                    wait_signature_change, deeplink, diagnostic_note,
                    dismiss_system_dialogs)

TAG = os.environ.get("AQARI_QA_TAG", "guest")
OUT = BASE / TAG


def clickable_nodes(nodes=None):
    out, seen = [], set()
    for n in (nodes if nodes is not None else hierarchy()):
        if n.get("package") != PKG:  # hard containment
            continue
        if is_dev_node(n): continue
        if not (n["clickable"] and n["enabled"]) or n["w"] < 8 or n["h"] < 8:
            continue
        key = node_identity(n)
        if key not in seen:
            seen.add(key)
            out.append(n)
    return out


def main(max_taps=120):
    rec = Recorder(phase=f"crawler-{TAG}", role="guest", out_dir=OUT)
    launch(wait=30)
    ok, fg = ensure_in_app()
    if not ok:
        rec.record("guest", "launch", "FAIL (tool)",
                   f"app not foreground after launch: {fg}")
        rec.write("crawler-results")
        return 1
    # Directed onboarding: splash is pointerEvents=none but hierarchy shows
    # buttons under it; wait for Start, tap, poll for sign-in marker.
    import time as _t
    _nodes, _start = [], []
    for _ in range(10):
        try: _nodes = hierarchy()
        except Exception: _nodes = []
        _start = [n for n in clickable_nodes(_nodes)
                  if label_of(n).strip() in ("ابدأ الآن", "Start Now",
                                             "تخطي", "Skip")]
        if _start:
            break
        _t.sleep(2)
    if not _start:
        _texts = " | ".join(screen_texts(_nodes))
        if "تسجيل الدخول" not in _texts and "Sign in" not in _texts:
            rec.record("onboarding", "directed onboarding", "FAIL (tool)",
                       "no Start/Skip and no sign-in marker; "
                       + diagnostic_note(_nodes))
            rec.write("crawler-results")
    if _start:
        _node=sorted(_start,key=lambda n:-n["y"])[0]
        _before=screen_signature(_nodes); tap_node(_node,wait=2); rec.pressed+=1
        _after=wait_signature_change(_before,timeout=15)
        _texts=" | ".join(screen_texts(_after))
        _ok=("تسجيل الدخول" in _texts) or ("Sign in" in _texts)
        rec.record("onboarding",f"tap: {label_of(_node)} (directed)",
                   "PASS" if _ok else "FAIL (tool)",
                   "sign-in reached" if _ok else "no sign-in marker after poll; overlay/timing (tool), Maestro flow reached sign-in in run #2")
        rec.write("crawler-results")
    visited = set()
    while rec.pressed < max_taps:
        ok, fg = ensure_in_app()
        if not ok:
            rec.record("guest", "ensure in app", "FAIL (tool)",
                       f"could not return to {PKG}, foreground={fg}")
            break
        try:
            nodes = hierarchy()
        except Exception as e:
            rec.record("guest", "hierarchy", "FAIL (tool)", str(e))
            break
        fresh = [n for n in clickable_nodes(nodes)
                 if node_identity(n) not in visited]
        if not fresh:
            if rec.pressed == 0:
                rec.record("guest", "discover clickable nodes",
                           "FAIL (tool)",
                           "zero clickable Aqari nodes discovered; "
                           + diagnostic_note(nodes))
            else:
                rec.record("guest", "crawl exhausted", "PASS",
                           f"all discovered nodes visited, "
                           f"pressed={rec.pressed}")
            break
        node = fresh[0]
        visited.add(node_identity(node))
        label = label_of(node)
        if DENY.search(label):
            rec.record("guest", f"tap: {label}", "NOT TESTED",
                       "denylist (destructive/payment/signing/external)")
            continue
        target = relocate(node, nodes)
        if target is None:
            rec.record("guest", f"tap: {label}", "FAIL (tool)",
                       "element not re-locatable in fresh hierarchy")
            continue
        before = screen_signature(nodes)
        tap_node(target, wait=2)
        rec.pressed += 1
        alive, fg = app_alive(), foreground_pkg()
        after_nodes = wait_signature_change(before, timeout=10) if fg == PKG else []
        status, note = classify_outcome(
            alive, fg, screen_texts(after_nodes),
            signature_changed=screen_signature(after_nodes) != before)
        rec.record("guest", f"tap: {label}", status, note)
        if status == "FAIL (tool)":
            ensure_in_app()  # relaunch immediately, tap nothing outside
            continue
        if not alive:
            launch()
            continue
        # No Back from root/pre-auth screens (replace() stack: Back exits).
        # Reset via deeplink to sign-in for next discovery round.
        deeplink("auth/sign-in", wait=5)
        ensure_in_app(route="auth/sign-in")
        rec.write("crawler-results")
    counts = rec.write("crawler-results")
    return 1 if counts["FAIL (app)"] or counts["FAIL (tool)"] else 0


if __name__ == "__main__":
    try:
        sys.exit(main(int(os.environ.get("AQARI_QA_MAX_TAPS", "120"))))
    except Exception as e:
        import traceback; traceback.print_exc()
        try:
            r = Recorder(phase=f"crawler-{TAG}", role="guest", out_dir=OUT)
            r.record("(phase)", "crawler crash", "FAIL (tool)", repr(e))
            r.write("crawler-results")
        except Exception:
            pass
        sys.exit(1)
