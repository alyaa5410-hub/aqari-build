#!/usr/bin/env python3
"""Conservative guest-screen button crawler (pre-login).

Dumps hierarchy, taps visible clickable nodes one at a time, returns with
Back, screenshots on FAIL. Denylisted labels (qa_lib.DENY) are skipped and
reported NOT TESTED. Never enters credentials, never submits forms.
Env: AQARI_QA_BASE, AQARI_QA_TAG (default guest), AQARI_QA_MAX_TAPS (120).
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from qa_lib import (BASE, DENY, PKG, Recorder, app_alive, back,
                    foreground_pkg, hierarchy, label_of, launch, tap_node)

TAG = os.environ.get("AQARI_QA_TAG", "guest")
OUT = BASE / TAG


def clickable_nodes():
    out, seen = [], set()
    for n in hierarchy():
        if not (n["clickable"] and n["enabled"]) or n["w"] < 8 or n["h"] < 8:
            continue
        key = (label_of(n), n["x"] // 20, n["y"] // 20)
        if key not in seen:
            seen.add(key)
            out.append(n)
    return out


def main(max_taps=120):
    rec = Recorder(phase=f"crawler-{TAG}", role="guest", out_dir=OUT)
    launch(wait=30)
    queue, visited = clickable_nodes(), set()
    while queue and rec.pressed < max_taps:
        node = queue.pop(0)
        key = (label_of(node), node["x"] // 20, node["y"] // 20)
        if key in visited:
            continue
        visited.add(key)
        label = label_of(node)
        if DENY.search(label):
            rec.record("guest", f"tap: {label}", "NOT TESTED",
                       "denylist (destructive/payment/signing/external)")
            continue
        tap_node(node, wait=6)
        rec.pressed += 1
        alive, fg = app_alive(), foreground_pkg()
        if alive and fg == PKG:
            rec.record("guest", f"tap: {label}", "PASS",
                       "alive, foreground=com.aqari.app")
        elif alive:
            rec.record("guest", f"tap: {label}", "FAIL",
                       f"external foreground={fg} after tap")
        else:
            rec.record("guest", f"tap: {label}", "FAIL",
                       f"app process dead after tap, foreground={fg}")
            launch()
            continue
        try:
            for n in clickable_nodes():
                if (label_of(n), n["x"] // 20, n["y"] // 20) not in visited:
                    queue.append(n)
        except Exception as e:
            rec.record("guest", "hierarchy after tap", "FAIL", str(e))
        back(wait=4)
    counts = rec.write("crawler-results")
    return 1 if counts["FAIL"] else 0


if __name__ == "__main__":
    sys.exit(main(int(os.environ.get("AQARI_QA_MAX_TAPS", "120"))))
