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
from run_api_matrix import MATRIX, Matrix, staging_ok  # noqa: E402


def main():
    out = Path(os.environ.get("AQARI_QA_BASE", "qa-output"))
    out.mkdir(parents=True, exist_ok=True)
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
    ]
    (out / "one-day-seed.env").write_text("\n".join(lines) + "\n",
                                          encoding="utf-8")
    print(f"seed_one_day listing={bool(listing)} deal={bool(deal)} "
          f"conversation={bool(conv)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
