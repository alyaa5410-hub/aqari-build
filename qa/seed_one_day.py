#!/usr/bin/env python3
"""Seed tagged staging state for the one-day Maestro flows.

Reuses run_api_matrix.Matrix seed chain (tagged listing with the
placeholder image, buyer/seller conversation, browsing-stage deal) and
writes only non-secret ids to qa-output/one-day-seed.env for the shell
runner to pass as Maestro env vars. Staging guard identical to
run_api_matrix: outside staging it writes nothing and exits 0 with a
NOT TESTED note, so flows that need ids report honestly instead of
passing empty.
"""
import csv
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from run_api_matrix import MATRIX, Matrix, preflight, staging_ok  # noqa: E402


def main():
    out = Path(os.environ.get("AQARI_QA_BASE", "qa-output"))
    out.mkdir(parents=True, exist_ok=True)
    if "--preflight" in sys.argv[1:] or "--preflight-only" in sys.argv[1:]:
        # Fail-fast gate for qa-one-day.sh:
        #   python3 qa/seed_one_day.py --preflight || exit 1
        # Verifies every tagged role + seeds listing/conversation/deal
        # with DB read-back (run_api_matrix.preflight), writes
        # api-matrix/preflight.json, and on success the seed env below.
        # Non-zero exit on any failure; outside staging sends nothing,
        # reports NOT TESTED, exits 2.
        code, result = preflight(cleanup="--preflight-only" in sys.argv[1:])
        seed = result.get("seed") or {}
        if code == 0 and "--preflight-only" not in sys.argv[1:]:
            lines = [
                f"QA_LISTING_ID={seed.get('listing_id', '')}",
                f"QA_DEAL_ID={seed.get('deal_id', '')}",
                f"QA_CONVERSATION_ID={seed.get('conversation_id', '')}",
                f"QA_LISTING_TITLE={seed.get('listing_title', '')}",
            ]
            (out / "one-day-seed.env").write_text(
                "\n".join(lines) + "\n", encoding="utf-8")
        return code
    ok, reason = staging_ok()
    if not ok:
        print(f"seed_one_day NOT TESTED: {reason}")
        return 0
    rows = list(csv.DictReader(open(MATRIX, encoding="utf-8")))
    matrix = Matrix(rows)
    deal = matrix.seed_conversation_deal()
    listing = matrix.seed.get("listing") or {}
    conv = matrix.seed.get("conversation") or {}
    lines = [
        f"QA_LISTING_ID={listing.get('id', '')}",
        f"QA_DEAL_ID={(deal or {}).get('id', '')}",
        f"QA_CONVERSATION_ID={conv.get('id', '')}",
        f"QA_LISTING_TITLE={listing.get('title', '')}",
    ]
    (out / "one-day-seed.env").write_text("\n".join(lines) + "\n",
                                          encoding="utf-8")
    print(f"seed_one_day listing={bool(listing)} deal={bool(deal)} "
          f"conversation={bool(conv)}")
    return 0 if (listing.get("id") and deal and conv.get("id")) else 1


if __name__ == "__main__":
    sys.exit(main())
