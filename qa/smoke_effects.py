#!/usr/bin/env python3
"""Board smoke-3 DB effect checks (staging only, tagged accounts).

buyer: a conversation row exists for tagged buyer + seeded listing.
seller: listing titled QA_NEW_LISTING_TITLE is active and its first
image is the original PLACEHOLDER_IMAGE unchanged.
Exit 0 proven, 1 not proven, 2 outside staging (nothing sent).
"""
import os
import sys
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from run_api_matrix import Client, PLACEHOLDER_IMAGE, staging_ok  # noqa: E402


def main():
    ok, reason = staging_ok()
    if not ok:
        print(f"smoke_effects NOT TESTED: {reason}")
        return 2
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "buyer":
        listing_id = os.environ.get("QA_LISTING_ID", "")
        if not listing_id:
            print("smoke_effects buyer NOT TESTED: QA_LISTING_ID empty")
            return 1
        c = Client("buyer")
        if not c.login():
            print("smoke_effects buyer FAIL: buyer login failed")
            return 1
        q = urllib.parse.urlencode({
            "select": "id,listing_id,buyer_id,seller_id",
            "listing_id": f"eq.{listing_id}",
            "buyer_id": f"eq.{c.uid}"})
        status, body = c.get("conversations", q)
        rows = body if isinstance(body, list) else []
        if status == 200 and rows:
            print(f"smoke_effects buyer PASS conversation row exists "
                  f"listing={listing_id[:8]} rows={len(rows)}")
            return 0
        print(f"smoke_effects buyer FAIL status={status} rows={len(rows)}")
        return 1
    if mode == "seller":
        title = os.environ.get("QA_NEW_LISTING_TITLE", "")
        if not title:
            print("smoke_effects seller NOT TESTED: title empty")
            return 1
        c = Client("seller")
        if not c.login():
            print("smoke_effects seller FAIL: seller login failed")
            return 1
        q = urllib.parse.urlencode({
            "select": "id,title,status,images,owner_id",
            "title": f"eq.{title}", "owner_id": f"eq.{c.uid}"})
        status, body = c.get("listings", q)
        rows = body if isinstance(body, list) else []
        for r in rows:
            images = r.get("images") or []
            if r.get("status") == "active" and images \
                    and images[0] == PLACEHOLDER_IMAGE:
                print("smoke_effects seller PASS active + placeholder "
                      f"listing={str(r.get('id'))[:8]}")
                return 0
        print(f"smoke_effects seller FAIL status={status} rows="
              f"{[(r.get('status'), len(r.get('images') or [])) for r in rows]}")
        return 1
    print("usage: smoke_effects.py buyer|seller")
    return 1


if __name__ == "__main__":
    sys.exit(main())
