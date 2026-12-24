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
                    screen_signature, screen_texts, tap_node)

TAG = os.environ.get("AQARI_QA_TAG", "guest")
OUT = BASE / TAG


def clickable_nodes(nodes=None):
    out, seen = [], set()
    for n in (nodes if nodes is not None else hierarchy()):
        if n.get("package") != PKG:  # hard containment
            continue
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
        tap_node(target, wait=6)
        rec.pressed += 1
        alive, fg = app_alive(), foreground_pkg()
        try:
            after_nodes = hierarchy() if fg == PKG else []
        except Exception:
            after_nodes = []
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
        back(wait=4)
        if foreground_pkg(retries=1) != PKG:
            # Back exited the app: tool event, relaunch, keep crawling.
            rec.record("guest", "back navigation", "FAIL (tool)",
                       "Back exited app; relaunched, nothing tapped outside")
            ensure_in_app()
    counts = rec.write("crawler-results")
    return 1 if counts["FAIL (app)"] or counts["FAIL (tool)"] else 0


if __name__ == "__main__":
    sys.exit(main(int(os.environ.get("AQARI_QA_MAX_TAPS", "120"))))
