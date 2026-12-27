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
import shlex
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from run_api_matrix import (LISTING_RETURN_COLUMNS, MATRIX, Matrix,
                            preflight, staging_ok)  # noqa: E402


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
        # Write the seed env whenever the seed itself is complete and
        # read back, even if an unrelated role/board proof flaked:
        # the Maestro half needs verified ids, and each flow/API op
        # decides its own role. (Dry check 2026-12-27: seed checks
        # all true but env was withheld over transport-flaked logins.)
        seed_complete = all(seed.get(k) for k in
                            ("listing_id", "deal_id",
                             "conversation_id", "listing_title"))
        if seed_complete and "--preflight-only" not in sys.argv[1:]:
            lines = [
                f"QA_LISTING_ID={shlex.quote(seed.get('listing_id', ''))}",
                f"QA_DEAL_ID={shlex.quote(seed.get('deal_id', ''))}",
                "QA_CONVERSATION_ID="
                f"{shlex.quote(seed.get('conversation_id', ''))}",
                "QA_LISTING_TITLE="
                f"{shlex.quote(seed.get('listing_title', ''))}",
            ] + [f"{k}={shlex.quote(str(seed.get(k, '')))}"
                 for k in ("QA_OFFER_DEAL_ID", "QA_ASSIGN_DEAL_ID",
                           "QA_REVIEW_DEAL_ID", "QA_WITNESS_TOKEN",
                           "QA_LAWYER_NAME")]
            (out / "one-day-seed.env").write_text(
                "\n".join(lines) + "\n", encoding="utf-8")
        return code
    if "--verify-env" in sys.argv[1:]:
        # Board pre-check: QA_LISTING_TITLE in env must match the
        # active seeded listing title read from staging DB.
        ok, reason = staging_ok()
        if not ok:
            print(f"ENV_EMPTY: staging guard {reason}")
            return 2
        lid = os.environ.get("QA_LISTING_ID", "")
        title = os.environ.get("QA_LISTING_TITLE", "")
        if not lid or not title:
            print("ENV_EMPTY: QA_LISTING_ID/QA_LISTING_TITLE")
            return 1
        rows = list(csv.DictReader(open(MATRIX, encoding="utf-8")))
        seller = Matrix(rows).client("seller")
        if not seller:
            print("ENV_EMPTY: seller login for title verify failed")
            return 1
        _, db = seller.get(
            "listings", f"id=eq.{lid}&select={LISTING_RETURN_COLUMNS}")
        row = db[0] if isinstance(db, list) and db else {}
        if row.get("status") != "active" or row.get("title") != title:
            print("ENV_EMPTY: QA_LISTING_TITLE does not match active "
                  "seeded listing in DB")
            return 1
        print(f"QA_LISTING_TITLE verified active in DB: {title}")
        return 0
    ok, reason = staging_ok()
    if not ok:
        print(f"seed_one_day NOT TESTED: {reason}")
        return 0
    rows = list(csv.DictReader(open(MATRIX, encoding="utf-8")))
    matrix = Matrix(rows)
    deal = matrix.seed_conversation_deal()
    listing = matrix.seed.get("listing") or {}
    conv = matrix.seed.get("conversation") or {}
    # Board: title read back from DB after activation, must be active.
    seller = matrix.client("seller")
    title = ""
    if seller and listing.get("id"):
        _, rows = seller.get(
            "listings",
            f"id=eq.{listing['id']}&select={LISTING_RETURN_COLUMNS}")
        row = rows[0] if isinstance(rows, list) and rows else {}
        if row.get("status") == "active":
            title = row.get("title") or ""
    ok_seed = bool(listing.get("id") and deal and conv.get("id")
                   and title)
    # qa-one-day #11: a failed re-seed overwrote a good seed env with
    # empty ids and printed no reason. Never overwrite on failure;
    # always print the real error (e.g. free_listing_limit_reached).
    print(f"seed_one_day listing={bool(listing)} deal={bool(deal)} "
          f"conversation={bool(conv)} title={bool(title)} "
          f"old_tagged_closed={matrix.seed.get('old_tagged_closed')} "
          f"listing_error={matrix.seed.get('listing_error')} "
          f"deal_error={matrix.seed.get('deal_error')}")
    if not ok_seed:
        print("seed_one_day FAILED: existing one-day-seed.env kept")
        return 1
    lines = [
        f"QA_LISTING_ID={shlex.quote(listing.get('id', ''))}",
        f"QA_DEAL_ID={shlex.quote((deal or {}).get('id', ''))}",
        f"QA_CONVERSATION_ID={shlex.quote(conv.get('id', ''))}",
        f"QA_LISTING_TITLE={shlex.quote(title)}",
    ] + [f"{k}={shlex.quote(str(v))}"
         for k, v in matrix.maestro_env().items()]
    (out / "one-day-seed.env").write_text("\n".join(lines) + "\n",
                                          encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
