#!/usr/bin/env python3
"""Print one SHARD_SUMMARY line to the job log itself.

Ahmed's order (2026-12-25): every completed shard must be inspectable
immediately — did it achieve something or zero? Artifact downloads are
blocked for the reader, and qa-shard.sh redirects phase output into
qa-output/*.log files that only exist inside the artifact, so the job
log showed exit codes but no pressed/PASS/FAIL/NOT TESTED numbers.

qa-shard.sh runs this from an EXIT trap, so the line prints on every
path: normal finish, early NOT TESTED exit, Metro/build failure.
It aggregates every Recorder result JSON under the shard output dir
(same files make_report.py aggregates later; summary.json excluded),
normalizing a bare FAIL to FAIL (app) like everywhere else.

Honesty rules: no result files at all => pressed=0 and NOT TESTED=1
(the shard produced nothing; never a silent zero). A malformed result
file counts as NOT TESTED too, never dropped. Always exits 0 so it
can never mask the shard's real exit code.
"""
import json
import sys
from pathlib import Path

STATUSES = ("PASS", "FAIL (app)", "FAIL (tool)", "NOT TESTED")


def normalize_status(status):
    return "FAIL (app)" if status == "FAIL" else status


def aggregate(base):
    """Return (pressed, counts dict, result_files, bad_files)."""
    base = Path(base)
    pressed = 0
    counts = {s: 0 for s in STATUSES}
    files = bad = 0
    if base.is_dir():
        for f in sorted(base.rglob("*.json")):
            if f.name == "summary.json":
                continue
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
            except Exception:
                bad += 1
                counts["NOT TESTED"] += 1
                continue
            if not isinstance(data, dict) or "rows" not in data:
                continue
            files += 1
            pressed += data.get("pressed", 0) or 0
            file_counts = data.get("counts") or {}
            if file_counts:
                for k, v in file_counts.items():
                    key = normalize_status(k)
                    if key in counts:
                        counts[key] += v or 0
            else:
                for r in data["rows"]:
                    key = normalize_status(r.get("status", "NOT TESTED"))
                    if key in counts:
                        counts[key] += 1
    if files == 0 and bad == 0:
        counts["NOT TESTED"] += 1
    return pressed, counts, files, bad


def summary_line(shard, base):
    pressed, counts, files, bad = aggregate(base)
    fail = counts["FAIL (app)"] + counts["FAIL (tool)"]
    return (f"SHARD_SUMMARY shard={shard} pressed={pressed} "
            f"PASS={counts['PASS']} FAIL={fail} "
            f"FAIL_APP={counts['FAIL (app)']} "
            f"FAIL_TOOL={counts['FAIL (tool)']} "
            f"NOT_TESTED={counts['NOT TESTED']} "
            f"result_files={files} bad_files={bad}")


def main(argv):
    shard = argv[1] if len(argv) > 1 else "unknown"
    base = argv[2] if len(argv) > 2 else "qa-output"
    try:
        print(summary_line(shard, base), flush=True)
    except Exception as e:  # never mask the shard's exit code
        print(f"SHARD_SUMMARY shard={shard} pressed=0 PASS=0 FAIL=0 "
              f"FAIL_APP=0 FAIL_TOOL=0 NOT_TESTED=1 result_files=0 "
              f"bad_files=0 summary_error={e!r}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
