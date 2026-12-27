#!/usr/bin/env python3
"""One-day API/RLS matrix for Aqari — staging ONLY, tagged accounts.

Executes qa/API_MATRIX.csv (37 critical mutation operations) against the
staging Supabase project with the deterministic derived tagged role
accounts (qa/derived_creds.py, no new secrets). Every operation is
attempted as an allowed actor and, where the matrix names one, as a
denied actor; the verdict requires a database effect check, never just
an HTTP status:

  PASS        allowed attempt succeeded AND its DB effect was read back,
              and/or denied attempt was rejected by the server guard
              (for guard-only operations whose allowed state cannot be
              reached with tagged data, the guard rejection is the proof
              and the note says so explicitly).
  FAIL (app)  denied attempt SUCCEEDED (authorization hole), or the DB
              effect contradicts the policy (e.g. deposit forfeiture,
              payout before contract+2 witnesses).
  FAIL (backend) allowed attempt was rejected by an RLS/server guard
              that should permit the app's own legitimate operation.
  FAIL (plan) the test plan itself is wrong (unknown column/table/RPC,
              wrong argument/enum/constraint expectation).
  FAIL (tool) transport/tooling error that proves nothing about the app.
  NOT TESTED  precondition absent (seed chain failed, state unreachable
              with tagged data, or environment is not staging).

Hard guard: QA_ENV_NAME must be exactly "staging" and QA_SUPABASE_URL
host must match QA_STAGING_REF when provided; otherwise all 37 rows are
written NOT TESTED and nothing is sent anywhere. Production is never
touched by this script. No real money: amounts are tagged staging rows.
Results are written incrementally after every operation to
qa-output/api-matrix/results.json (+ .csv) so a cancelled job still
leaves honest partial results. Credentials are never printed or stored.
"""
import base64
import csv
import datetime
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
TAG = "QA20261224"
# #22: 3 parallel shards seeded with the same tagged accounts and each
# closed the others' listings before first tap (0/21 resolved). Isolate
# seed data per shard: shard-tagged titles, and close_old_tagged_listings
# only closes THIS shard's titles when sharded.
SHARD_INDEX = os.environ.get("QA_SHARD_INDEX", "0")
SHARD_COUNT = int(os.environ.get("QA_SHARD_COUNT", "1") or "1")
RUN_TAG = f"{TAG}-ONEDAY-S{SHARD_INDEX}-{int(time.time())}"
PLACEHOLDER_IMAGE = ("https://images.unsplash.com/"
                     "photo-1560518883-ce09059eeffa?w=1200")
OUT = Path(os.environ.get("AQARI_QA_BASE", "qa-output")) / "api-matrix"
MATRIX = Path(__file__).parent / "API_MATRIX.csv"
ROLES = ("seller", "buyer", "renter", "lawyer", "office",
         "admin", "finance", "support")
# listings: exact_lat/exact_lng have no SELECT grant (privacy by design);
# RETURNING * therefore fails 403 for the whole insert/update. Mirror the
# app, which returns LISTING_PUBLIC_COLUMNS only (dataService.ts:5470,
# insert .select at :6619). Subset below covers every use in this file
# (id/owner/title/status/images/featured_until). Never add exact_lat/lng.
LISTING_RETURN_COLUMNS = "id,owner_id,title,status,images,featured_until"
# 1x1 JPEG uploaded as tagged staging proof/witness-doc objects; the
# server guards require a real storage object owned by the uploader.
TINY_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////"
    "2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB"
    "/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==")


def staging_ok():
    if os.environ.get("QA_ENV_NAME", "") != "staging":
        return False, "QA_ENV_NAME != staging (hard guard)"
    url = os.environ.get("QA_SUPABASE_URL", "").rstrip("/")
    anon = os.environ.get("QA_SUPABASE_ANON_KEY", "")
    if not url or not anon:
        return False, "QA_SUPABASE_URL/QA_SUPABASE_ANON_KEY absent"
    ref = os.environ.get("QA_STAGING_REF", "")
    host = urllib.parse.urlparse(url).hostname or ""
    if ref and host != f"{ref}.supabase.co":
        return False, "Supabase URL host does not match QA_STAGING_REF"
    if "vnexpnysjuxvxvnwwhfx" in host:  # production ref, belt and braces
        return False, "production ref detected — refusing"
    return True, ""


class Client:
    """Minimal PostgREST/Auth client for one tagged role session."""

    def __init__(self, role):
        self.role = role
        self.url = os.environ["QA_SUPABASE_URL"].rstrip("/")
        self.anon = os.environ["QA_SUPABASE_ANON_KEY"]
        self.token = None
        self.uid = None

    def login(self):
        from derived_creds import derived_creds
        email = os.environ.get(f"QA_{self.role.upper()}_EMAIL", "")
        password = os.environ.get(f"QA_{self.role.upper()}_PASSWORD", "")
        if not email or not password:
            email, password = derived_creds(self.role)
        if not email:
            return False
        # Transport to staging intermittently closes the connection
        # (seen 2026-12-27 dry check); login is safe to retry.
        status, body = 0, None
        for _ in range(8):
            status, body = self._raw(
                "POST", "/auth/v1/token?grant_type=password",
                {"email": email, "password": password}, auth=False)
            if status != 0:
                break
            time.sleep(2)
        if status != 200 or not isinstance(body, dict):
            return False
        self.token = body.get("access_token")
        self.uid = (body.get("user") or {}).get("id")
        return bool(self.token and self.uid)

    def _raw(self, method, path, payload=None, auth=True, prefer=None):
        headers = {"apikey": self.anon, "Content-Type": "application/json"}
        if auth and self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if prefer:
            headers["Prefer"] = prefer
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(self.url + path, data=data,
                                     method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                text = resp.read().decode()
                return resp.status, json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            try:
                text = e.read().decode(errors="replace")
            except Exception:  # noqa: BLE001 - truncated error body
                return 0, {"message": "transport: truncated error body"}
            try:
                return e.code, json.loads(text)
            except ValueError:
                return e.code, {"message": text[:300]}
        except Exception as e:  # noqa: BLE001 - classified by caller
            return 0, {"message": f"transport: {e}"}

    def get(self, table, query):
        status, body = self._raw("GET", f"/rest/v1/{table}?{query}")
        for _ in range(5):
            if status != 0:
                break
            time.sleep(2)
            status, body = self._raw("GET", f"/rest/v1/{table}?{query}")
        return status, body

    def insert(self, table, row):
        path = f"/rest/v1/{table}"
        if table == "listings":
            path += f"?select={LISTING_RETURN_COLUMNS}"
        status, body = self._raw("POST", path, row,
                                 prefer="return=representation")
        for _ in range(5):
            if status != 0:
                break
            time.sleep(2)
            status, body = self._raw("POST", path, row,
                                     prefer="return=representation")
        return status, body

    def update(self, table, query, patch):
        if table == "listings":
            query += f"&select={LISTING_RETURN_COLUMNS}"
        status, body = self._raw("PATCH", f"/rest/v1/{table}?{query}",
                                 patch, prefer="return=representation")
        for _ in range(5):
            if status != 0:
                break
            time.sleep(2)
            status, body = self._raw(
                "PATCH", f"/rest/v1/{table}?{query}", patch,
                prefer="return=representation")
        return status, body

    def delete(self, table, query):
        if table == "listings":
            query += f"&select={LISTING_RETURN_COLUMNS}"
        status, body = self._raw("DELETE", f"/rest/v1/{table}?{query}",
                                 prefer="return=representation")
        for _ in range(5):
            if status != 0:
                break
            time.sleep(2)
            status, body = self._raw(
                "DELETE", f"/rest/v1/{table}?{query}",
                prefer="return=representation")
        return status, body

    def rpc(self, name, args):
        status, body = self._raw("POST", f"/rest/v1/rpc/{name}", args)
        for _ in range(5):
            if status != 0:
                break
            time.sleep(2)
            status, body = self._raw("POST", f"/rest/v1/rpc/{name}",
                                     args)
        return status, body

    # -- storage (legit upload path the app itself uses; proof guards
    # require a real object owned by the uploader, e.g.
    # fn_txn_submit_proof / fn_witness_record_invite_docs) --
    def _storage_raw(self, method, path, data=None, content_type=None):
        headers = {"apikey": self.anon}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        if content_type:
            headers["Content-Type"] = content_type
        req = urllib.request.Request(self.url + path, data=data,
                                     method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                text = resp.read().decode(errors="replace")
                try:
                    return resp.status, json.loads(text) if text else None
                except ValueError:
                    return resp.status, {"message": text[:300]}
        except urllib.error.HTTPError as e:
            text = e.read().decode(errors="replace")
            try:
                return e.code, json.loads(text)
            except ValueError:
                return e.code, {"message": text[:300]}
        except Exception as e:  # noqa: BLE001 - classified by caller
            return 0, {"message": f"transport: {e}"}

    def upload_storage(self, bucket, path, data, content_type="image/jpeg"):
        status, body = self._storage_raw(
            "POST", f"/storage/v1/object/{bucket}/{path}",
            data=data, content_type=content_type)
        for _ in range(5):
            if status != 0:
                break
            time.sleep(2)
            status, body = self._storage_raw(
                "POST", f"/storage/v1/object/{bucket}/{path}",
                data=data, content_type=content_type)
        return status, body

    def download_storage(self, bucket, path):
        return self._storage_raw(
            "GET", f"/storage/v1/object/{bucket}/{path}")


def err_text(body):
    if isinstance(body, dict):
        return str(body.get("message") or body.get("hint") or body)[:300]
    return str(body)[:300]


def is_tool_error(status, body):
    """Schema/transport problems prove nothing about app policy."""
    if status == 0:
        return True
    text = err_text(body).lower()
    return any(k in text for k in (
        "column", "relation", "does not exist", "could not find",
        "schema cache", "invalid input syntax", "null value",
        "violates not-null", "violates check constraint",
        "violates foreign key", "duplicate key", "unique constraint"))


PLAN_MARKERS = ("column", "relation", "does not exist", "could not find",
                "schema cache", "invalid input syntax", "null value",
                "violates not-null", "violates check constraint",
                "violates foreign key", "duplicate key",
                "unique constraint", "pgrst202", "42883", "22p02")


def fail_kind(note):
    """Board triage: schema/name/constraint expectation = plan, else tool."""
    text = (note or "").lower()
    return "FAIL (plan)" if any(k in text for k in PLAN_MARKERS) \
        else "FAIL (tool)"


def rejected(status, body):
    """Server said no (RLS/guard/auth) — as opposed to tooling noise."""
    return status in (400, 401, 403, 404, 409, 422) \
        and not is_tool_error(status, body)


class Matrix:
    def __init__(self, rows):
        self.rows = rows
        self.results = []
        self.clients = {}
        self.seed = {}

    # -- result bookkeeping: incremental write after every operation --
    def record(self, row, status, note):
        import re as _re
        _a = _re.search(r"allowed_outcome=(\w+)", note or "")
        _d = _re.search(r"denied_outcome=(\w+)", note or "")
        self.results.append({
            "allowed_outcome": _a.group(1) if _a else "not_tested",
            "denied_outcome": _d.group(1) if _d else "not_tested",
            "id": row["id"], "operation": row["operation"],
            "allowed_roles": row["allowed_roles"],
            "denied_roles": row["denied_roles"],
            "db_effect_check": row["db_effect_check"],
            "status": status, "note": note,
            "environment": "staging (تجريبي — لا يثبت الإنتاج)",
            "run_tag": RUN_TAG})
        self.flush()
        print(f"{row['id']} {status}: {note[:160]}", flush=True)

    def flush(self):
        OUT.mkdir(parents=True, exist_ok=True)
        counts = {s: sum(r["status"] == s for r in self.results)
                  for s in ("PASS", "FAIL (app)", "FAIL (backend)", "FAIL (tool)",
                            "FAIL (plan)", "NOT TESTED")}
        (OUT / "results.json").write_text(json.dumps(
            {"phase": "api-matrix", "role": "multi",
             "environment": "staging (تجريبي — لا يثبت الإنتاج)",
             "pressed": 0, "counts": counts, "rows": self.results},
            ensure_ascii=False, indent=1), encoding="utf-8")
        with open(OUT / "results.csv", "w", newline="",
                  encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=list(
                self.results[0].keys()) if self.results else
                ["id", "status", "note"])
            writer.writeheader()
            writer.writerows(self.results)

    def client(self, role):
        if role not in self.clients:
            c = Client(role)
            if c.login():
                self.clients[role] = c
            else:
                return None  # retry on next call; do not cache failure
        return self.clients[role]

    def need(self, *roles):
        missing = [r for r in roles if not self.client(r)]
        return missing

    # -- seed chain: tagged listing -> conversation -> deal --

    def _seed_keep_listing_ids(self):
        keep = set()
        def walk(v):
            if isinstance(v, dict):
                if v.get("id") and ("title" in v or "owner_id" in v):
                    keep.add(v["id"])
                for x in v.values():
                    walk(x)
            elif isinstance(v, (list, tuple)):
                for x in v:
                    walk(x)
        walk(self.seed.get("listing"))
        for k, v in self.seed.items():
            if isinstance(v, dict) and isinstance(v.get("listing"), dict):
                walk(v["listing"])
        return keep

    def close_old_tagged_listings(self, seller):
        """Close every active listing of the tagged seller except
        this process's own seed/chains, before creating a new one.

        Root cause #19: the old close query matched title like
        QA20261224% only, but seed_listing titles are QA-<ts> and
        Maestro flow 04 titles are 'QA ...', so they accumulated
        to the free-plan cap of 10 again. The seller is a tagged
        staging-only account: all its active listings are QA
        leftovers. Called from EVERY active-listing creation path
        (seed_listing and _create_active_listing), not one path.
        Returns (closed, remaining_active)."""
        keep = self._seed_keep_listing_ids()
        closed = 0
        for _attempt in range(2):
            _, old = seller.get(
                "listings",
                f"owner_id=eq.{seller.uid}&status=eq.active"
                "&select=id,title&limit=100")
            rows = [r for r in old if isinstance(old, list)
                    and r.get("id") not in keep
                    # Sharded: never close another shard's seed (#22).
                    # Own titles: QA-S<idx>-<ts> and RUN_TAG chains.
                    and (SHARD_COUNT <= 1
                         or str(r.get("title", "")).startswith(
                             (f"QA-S{SHARD_INDEX}-",
                              f"{TAG}-ONEDAY-S{SHARD_INDEX}-")))]
            if not rows:
                break
            for row in rows:
                st, _ = seller.update(
                    "listings", f"id=eq.{row['id']}",
                    {"status": "closed"})
                if st in (200, 201, 204):
                    closed += 1
        _, left = seller.get(
            "listings",
            f"owner_id=eq.{seller.uid}&status=eq.active"
            "&select=id&limit=100")
        remaining = len(left) if isinstance(left, list) else -1
        self.seed["old_tagged_closed"] = closed
        self.seed["seller_active_remaining"] = remaining
        return closed, remaining

    def seed_listing(self):
        if "listing" in self.seed:
            return self.seed["listing"]
        seller = self.client("seller")
        if not seller:
            return None
        # Close ALL older active listings of the tagged seller
        # first (#11 cap, #19 title-pattern miss): see
        # close_old_tagged_listings.
        self.close_old_tagged_listings(seller)
        status, body = seller.insert("listings", {
            "owner_id": seller.uid,
            # Short unique title: listing cards truncate long titles
            # (qa-one-day #13 title search failed in 05/08/09/15).
            "title": f"QA-S{SHARD_INDEX}-{RUN_TAG.rsplit(chr(45),1)[-1]}",
            "price": 450000, "currency": "SDG", "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "bedrooms": 3, "bathrooms": 2,
            "area_sqm": 200, "condition": "good",
            "images": [PLACEHOLDER_IMAGE],
            "cover_image": PLACEHOLDER_IMAGE,
            "exact_lat": 15.5007, "exact_lng": 32.5599})
        if status in (200, 201) and body:
            row = body[0] if isinstance(body, list) else body
            # Mirror the app publish flow (app/add-listing.tsx:456-491):
            # draft -> sign exclusive agreement -> activate. Skipping the
            # agreement makes fn_guard_listing_activation reject activation
            # (missing_exclusive_agreement); the listing stays draft, the
            # buyer cannot see it (listings_select_active_or_admin), and
            # conversations_insert_buyer's EXISTS over listings then fails
            # RLS — qa-one-day #3 preflight root cause. duration 90 and
            # commission 2.5 are the app defaults (add-listing.tsx:143,
            # freeLimits.ts:60 ESCROW_COMMISSION_PERCENT).
            self.seed["listing_draft_status"] = row.get("status")
            a_status, a_body = seller.insert(
                "exclusive_listing_agreements", {
                    "listing_id": row["id"], "seller_id": seller.uid,
                    "duration_days": 90, "commission_percent": 2.5,
                    "excluded_parties": []})
            if (a_status not in (200, 201) or not a_body) \
                    and "duplicate" in err_text(a_body).lower():
                _, rows = seller.get(
                    "exclusive_listing_agreements",
                    f"listing_id=eq.{row['id']}&select=id&limit=1")
                if isinstance(rows, list) and rows:
                    a_status, a_body = 200, rows
            if a_status not in (200, 201) or not a_body:
                self.seed["listing_error"] = (
                    f"exclusive agreement {a_status} {err_text(a_body)}")
                return None
            a_row = a_body[0] if isinstance(a_body, list) else a_body
            self.seed["agreement_id"] = a_row.get("id")
            u_status, u_body = seller.update(
                "listings", f"id=eq.{row['id']}",
                {"status": "active", "closed_reason": None})
            u_row = (u_body[0] if isinstance(u_body, list) and u_body
                     else u_body if isinstance(u_body, dict) else None)
            if u_status not in (200, 201) or not u_row \
                    or u_row.get("status") != "active":
                self.seed["listing_error"] = (
                    f"activate {u_status} {err_text(u_body)}")
                return None
            self.seed["listing"] = u_row
            return u_row
        self.seed["listing_error"] = f"{status} {err_text(body)}"
        return None

    def seed_conversation_deal(self):
        if "deal" in self.seed:
            return self.seed["deal"]
        listing = self.seed_listing()
        buyer, seller = self.client("buyer"), self.client("seller")
        if not listing or not buyer or not seller:
            return None
        status, body = buyer.insert("conversations", {
            "listing_id": listing["id"], "buyer_id": buyer.uid,
            "seller_id": seller.uid})
        conv = None
        if status in (200, 201) and body:
            conv = body[0] if isinstance(body, list) else body
        else:  # reuse an existing tagged conversation for the pair
            _, rows = buyer.get(
                "conversations",
                f"listing_id=eq.{listing['id']}&buyer_id=eq.{buyer.uid}"
                "&select=id,deal_id&limit=1")
            conv = rows[0] if isinstance(rows, list) and rows else None
        if not conv:
            self.seed["deal_error"] = f"conversation {status} {err_text(body)}"
            return None
        self.seed["conversation"] = conv
        status, body = buyer.insert("deals", {
            "listing_id": listing["id"], "buyer_id": buyer.uid,
            "seller_id": seller.uid, "stage": "browsing"})
        deal = None
        if status in (200, 201) and body:
            deal = body[0] if isinstance(body, list) else body
        else:
            _, rows = buyer.get(
                "deals", f"listing_id=eq.{listing['id']}"
                f"&buyer_id=eq.{buyer.uid}&select=*&limit=1")
            deal = rows[0] if isinstance(rows, list) and rows else None
        if deal:
            buyer.update("conversations", f"id=eq.{conv['id']}",
                         {"deal_id": deal["id"]})
            self.seed["deal"] = deal
        else:
            self.seed["deal_error"] = f"deal {status} {err_text(body)}"
        return deal

    # -- advanced seed chains (qa-one-day #12 undecided ops) --
    # Two SEPARATE fresh tagged deals, never the main seed deal: the
    # main deal must stay at browsing so confirmed-PASS guard ops
    # (API-09/10/20...) keep their forbidden state. Chain "money"
    # advances viewing -> offer -> accept -> lawyer assign/accept ->
    # property verification -> fn_txn_create deposit (API-08/11/12/
    # 14/15/36). Chain "lawyer" stops at a PENDING assignment so
    # API-18 itself performs the accept; witnesses hang off it
    # (API-23/24). Every step goes through the same RLS/RPC path the
    # app uses; no SQL, no service_role.
    def _create_active_listing(self, label):
        seller = self.client("seller")
        if not seller:
            return None, "seller login failed"
        # Same cap guard as seed_listing (#19): chains create
        # active listings too and must not accumulate either.
        self.close_old_tagged_listings(seller)
        status, body = seller.insert("listings", {
            "owner_id": seller.uid,
            "title": f"{RUN_TAG} {label}",
            "price": 450000, "currency": "SDG", "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "bedrooms": 3, "bathrooms": 2,
            "area_sqm": 200, "condition": "good",
            "images": [PLACEHOLDER_IMAGE],
            "cover_image": PLACEHOLDER_IMAGE,
            "exact_lat": 15.5007, "exact_lng": 32.5599})
        row = body[0] if isinstance(body, list) and body else \
            body if isinstance(body, dict) else None
        if status not in (200, 201) or not row:
            return None, f"listing insert {status} {err_text(body)}"
        a_status, a_body = seller.insert(
            "exclusive_listing_agreements", {
                "listing_id": row["id"], "seller_id": seller.uid,
                "duration_days": 90, "commission_percent": 2.5,
                "excluded_parties": []})
        if (a_status not in (200, 201) or not a_body) \
                and "duplicate" in err_text(a_body).lower():
            _, rows = seller.get(
                "exclusive_listing_agreements",
                f"listing_id=eq.{row['id']}&select=id&limit=1")
            if isinstance(rows, list) and rows:
                a_status, a_body = 200, rows
        if a_status not in (200, 201) or not a_body:
            return None, (f"exclusive agreement {a_status} "
                          f"{err_text(a_body)}")
        u_status, u_body = seller.update(
            "listings", f"id=eq.{row['id']}",
            {"status": "active", "closed_reason": None})
        u_row = u_body[0] if isinstance(u_body, list) and u_body else None
        if u_status not in (200, 201) or not u_row \
                or u_row.get("status") != "active":
            return None, f"activate {u_status} {err_text(u_body)}"
        return u_row, ""

    def _chain(self, key):
        """Fresh deal at viewing_requested (unconfirmed), or None."""
        if key in self.seed:
            return self.seed[key]
        buyer, seller = self.client("buyer"), self.client("seller")
        if not buyer or not seller:
            self.seed[f"{key}_error"] = "buyer/seller login failed"
            return None
        listing, err = self._create_active_listing(f"سلسلة {key}")
        if not listing:
            self.seed[f"{key}_error"] = err
            return None
        status, body = buyer.insert("deals", {
            "listing_id": listing["id"], "buyer_id": buyer.uid,
            "seller_id": seller.uid, "stage": "browsing"})
        deal = body[0] if isinstance(body, list) and body else \
            body if isinstance(body, dict) else None
        if status not in (200, 201) or not deal:
            self.seed[f"{key}_error"] = \
                f"deal insert {status} {err_text(body)}"
            return None
        chain = {"listing": listing, "deal": deal}
        for stage in ("interested", "viewing_requested"):
            st, bd = buyer.update("deals", f"id=eq.{deal['id']}",
                                  {"stage": stage})
            rows = bd if isinstance(bd, list) else []
            if st != 200 or not rows or rows[0].get("stage") != stage:
                if self._deal_stage(buyer, deal["id"]) != stage:
                    self.seed[f"{key}_error"] = \
                        f"stage->{stage} {st} {err_text(bd)}"
                    return None
                rows = [{"id": deal["id"], "stage": stage}]
            chain["deal"] = rows[0]
        self.seed[key] = chain
        self.seed.pop(f"{key}_error", None)
        return chain

    def _chain_offer_accepted(self, key):
        chain = self._chain(key)
        if not chain:
            return None
        if chain.get("offer_accepted"):
            return chain
        buyer, seller = self.client("buyer"), self.client("seller")
        deal_id = chain["deal"]["id"]
        # Viewing must be confirmed before the offer in the real flow;
        # API-08 performs/checks this on the money chain itself, so
        # here it is plain seeding (idempotent RPC).
        st, bd = seller.rpc("fn_deal_confirm_viewing",
                            {"p_deal_id": deal_id})
        if st != 200:
            self.seed[f"{key}_error"] = \
                f"confirm viewing {st} {err_text(bd)}"
            return None
        st, bd = buyer.update(
            "deals", f"id=eq.{deal_id}",
            {"stage": "offer_submitted", "offer_amount": 400000})
        rows = bd if isinstance(bd, list) else []
        if st != 200 or not rows or rows[0].get("stage") != "offer_submitted":
            if self._deal_stage(buyer, deal_id) not in (
                    "offer_submitted", "offer_accepted"):
                self.seed[f"{key}_error"] = \
                    f"offer {st} {err_text(bd)}"
                return None
        st, bd = seller.update("deals", f"id=eq.{deal_id}",
                               {"stage": "offer_accepted"})
        rows = bd if isinstance(bd, list) else []
        if st != 200 or not rows or rows[0].get("stage") != "offer_accepted":
            if self._deal_stage(seller, deal_id) != "offer_accepted":
                self.seed[f"{key}_error"] = \
                    f"accept offer {st} {err_text(bd)}"
                return None
            rows = [{"id": deal_id, "stage": "offer_accepted"}]
        chain["deal"] = rows[0]
        chain["offer_accepted"] = True
        return chain

    def _chain_assignment(self, key, accept):
        """Pending lawyer assignment on an offer_accepted deal."""
        chain = self._chain_offer_accepted(key)
        if not chain:
            return None
        if chain.get("assignment"):
            return chain
        buyer, lawyer = self.client("buyer"), self.client("lawyer")
        if not buyer or not lawyer:
            self.seed[f"{key}_error"] = "buyer/lawyer login failed"
            return None
        st, bd = buyer.insert("lawyer_assignments", {
            "deal_id": chain["deal"]["id"], "lawyer_id": lawyer.uid,
            "fee_percent": 1})
        row = bd[0] if isinstance(bd, list) and bd else \
            bd if isinstance(bd, dict) else None
        if (st not in (200, 201) or not row) \
                and "already_assigned" in err_text(bd):
            _, rows = buyer.get(
                "lawyer_assignments",
                f"deal_id=eq.{chain['deal']['id']}"
                "&select=id,deal_id,lawyer_id,status&limit=1")
            row = rows[0] if isinstance(rows, list) and rows else None
            st = 200 if row else st
        if st not in (200, 201) or not row:
            self.seed[f"{key}_error"] = \
                f"assignment insert {st} {err_text(bd)}"
            return None
        chain["assignment"] = row
        if accept:
            st, bd = lawyer.update(
                "lawyer_assignments", f"id=eq.{row['id']}",
                {"status": "accepted"})
            rows = bd if isinstance(bd, list) else []
            if st != 200 or not rows \
                    or rows[0].get("status") != "accepted":
                self.seed[f"{key}_error"] = \
                    f"assignment accept (seed) {st} {err_text(bd)}"
                return None
            chain["assignment"] = rows[0]
        return chain

    def _money_chain(self):
        """Deal + verified property + pending deposit txn (tagged)."""
        if self.seed.get("money_txn"):
            return self.seed["money"]
        chain = self._chain_assignment("money", accept=True)
        if not chain:
            return None
        buyer, lawyer = self.client("buyer"), self.client("lawyer")
        seller = self.client("seller")
        if not chain.get("deed_announced"):
            # deposit_paid gate: verified title document (no client
            # write path) OR announced deed + lawyer verification.
            # Seller announces via the app's own RPC.
            st, bd = seller.rpc("fn_set_listing_deed", {
                "p_listing_id": chain["listing"]["id"],
                "p_status": "has_deed",
                "p_number": f"QA-DEED-{RUN_TAG}"})
            if st not in (200, 204):
                self.seed["money_error"] = \
                    f"set listing deed {st} {err_text(bd)}"
                return None
            chain["deed_announced"] = True
        if not chain.get("property_verified"):
            st, bd = lawyer.insert("property_verifications", {
                "listing_id": chain["listing"]["id"],
                "lawyer_id": lawyer.uid, "status": "verified",
                "notes": f"{RUN_TAG} توثيق اختبار",
                "document_refs": []})
            row = bd[0] if isinstance(bd, list) and bd else \
                bd if isinstance(bd, dict) else None
            if (st not in (200, 201) or not row) \
                    and "already_verified" in err_text(bd):
                _, rows = lawyer.get(
                    "property_verifications",
                    f"listing_id=eq.{chain['listing']['id']}"
                    "&status=eq.verified&select=id,status&limit=1")
                row = rows[0] if isinstance(rows, list) and rows \
                    else None
                st = 200 if row else st
            if st not in (200, 201) or not row \
                    or row.get("status") != "verified":
                self.seed["money_error"] = \
                    f"property verification {st} {err_text(bd)}"
                return None
            chain["property_verified"] = row
        st, bd = buyer.rpc("fn_txn_create", {
            "p_deal_id": chain["deal"]["id"], "p_kind": "deposit",
            "p_direction": "in", "p_amount": 40000,
            "p_purpose": f"{RUN_TAG} عربون اختبار staging",
            "p_currency": "SDG"})
        txn_id = bd if isinstance(bd, str) else \
            (bd or {}).get("id") if isinstance(bd, dict) else None
        if (st != 200 or not txn_id) \
                and "txn_deposit_exists" in err_text(bd):
            _, rows = buyer.get(
                "financial_transactions",
                f"deal_id=eq.{chain['deal']['id']}&kind=eq.deposit"
                "&select=id&order=created_at.asc&limit=1")
            txn_id = rows[0]["id"] if isinstance(rows, list) and rows \
                else None
            st = 200 if txn_id else st
        if st != 200 or not txn_id:
            self.seed["money_error"] = \
                f"fn_txn_create {st} {err_text(bd)}"
            return None
        self.seed["money_txn"] = txn_id
        return chain

    def _submit_proof_seed(self, txn_id):
        buyer = self.client("buyer")
        if not buyer:
            return False
        sha = hashlib.sha256(TINY_JPEG + RUN_TAG.encode()).hexdigest()
        path = f"{buyer.uid}/{RUN_TAG}-deposit.jpg"
        up_st, up_bd = buyer.upload_storage("transaction-proofs",
                                            path, TINY_JPEG)
        if up_st not in (200, 201) \
                and "duplicate" not in err_text(up_bd).lower() \
                and "already exists" not in err_text(up_bd).lower():
            return False
        st, _ = buyer.rpc("fn_txn_submit_proof", {
            "p_txn_id": txn_id, "p_proof_path": path, "p_sha": sha,
            "p_bank_reference": "QA" + RUN_TAG.replace("-", "")[-12:]})
        txn = self._txn_row(buyer, txn_id) or {}
        return st in (200, 204) or txn.get("status") in (
            "proof_uploaded", "verified", "approved_for_release",
            "refund_pending", "refunded")

    def _advance_txn_verified(self):
        """Money chain with verified deposit + deposit_paid stage,
        seeding proof/verify if API-11/12 did not land them."""
        chain = self._money_chain()
        buyer, finance = self.client("buyer"), self.client("finance")
        if not chain or not buyer or not finance:
            return None
        txn_id = self.seed["money_txn"]
        txn = self._txn_row(finance, txn_id) or {}
        if txn.get("status") == "pending":
            if not self._submit_proof_seed(txn_id):
                return None
            txn = self._txn_row(finance, txn_id) or {}
        if txn.get("status") == "proof_uploaded":
            finance.rpc("fn_txn_verify_checklist", {
                "p_txn_id": txn_id, "p_accept": True,
                "p_note": f"{RUN_TAG} تحقق اختبار",
                "p_amount_matches": True,
                "p_reference_matches": True,
                "p_account_matches": True})
            txn = self._txn_row(finance, txn_id) or {}
        if txn.get("status") not in ("verified",
                                     "approved_for_release",
                                     "refund_pending", "refunded"):
            return None
        if self._deal_stage(buyer, chain["deal"]["id"]) == \
                "offer_accepted":
            buyer.update("deals", f"id=eq.{chain['deal']['id']}",
                         {"stage": "deposit_paid"})
        return chain

    def _txn_row(self, client, txn_id):
        _, rows = client.get(
            "financial_transactions",
            f"id=eq.{txn_id}&select=id,deal_id,kind,direction,amount,"
            "currency,status,proof_path,bank_reference,verified_by,"
            "refund_executed_by,created_by")
        return rows[0] if isinstance(rows, list) and rows else None

    # -- generic verdict helpers --
    def verdict(self, row, allowed, denied=None):
        """allowed/denied: (outcome, note) outcome in
        ok|rejected|tool|na. Denied success is always FAIL (app)."""
        a_out, a_note = allowed
        d_out, d_note = denied or ("na", "")
        note = (f"allowed: {a_note}" + (f" | denied: {d_note}" if d_note else "")
                + f" [allowed_outcome={a_out} denied_outcome={d_out}]")
        if d_out == "ok":
            return "FAIL (app)", note + " — DENIED ACTOR SUCCEEDED"
        if a_out == "ok" and d_out in ("rejected", "na"):
            return "PASS", note
        if a_out == "rejected":
            return "FAIL (backend)", note + " — allowed actor rejected by guard"
        if a_out == "tool" or d_out == "tool":
            return fail_kind(note), note
        return "NOT TESTED", note

    def attempt(self, fn):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            return "tool", f"exception: {e}"

    # -- schema check of the 37-op plan before running --
    # qa-one-day #11 root cause: the probe called every RPC with {}
    # (no arguments). PostgREST answers 404 PGRST202 for a function
    # whose required parameters are absent even when the function
    # exists, so 12 existing RPCs were reported "missing" and all 37
    # ops were stopped. Verified directly on staging 2026-12-27:
    # all 13 functions exist in pg_proc; with their real parameter
    # names (null values) the call reaches the function guard
    # (400 P0001 / 200), never PGRST202. Probe with named null args.
    RPC_ARGS = {
        "fn_create_support_ticket": ["p_subject", "p_body",
                                     "p_category"],
        "fn_deal_confirm_viewing": ["p_deal_id"],
        "fn_deal_set_meeting_link": ["p_deal_id", "p_link"],
        "fn_deal_witnesses": ["p_deal_id"],
        "fn_invite_witness": ["p_deal_id", "p_full_name",
                              "p_nationality", "p_id_number",
                              "p_id_type"],
        "fn_listing_exact_location": ["p_listing_id"],
        "fn_reply_support_ticket": ["p_ticket_id", "p_body"],
        "fn_set_listing_deed": ["p_listing_id", "p_status",
                                "p_number"],
        "fn_support_ticket_thread": ["p_ticket_id"],
        "fn_meeting_confirm": ["p_deal_id"],
        "fn_moderate_user": ["p_target", "p_action", "p_note"],
        "fn_my_staff_roles": [],
        "fn_staff_grant": ["p_user_id", "p_role", "p_service"],
        "fn_txn_create": ["p_deal_id", "p_kind", "p_direction",
                          "p_amount", "p_purpose", "p_currency"],
        "fn_txn_mark_forfeited": ["p_txn_id", "p_note"],
        "fn_txn_mark_refunded": ["p_txn_id", "p_proof_path"],
        "fn_txn_refund": ["p_txn_id", "p_reason"],
        "fn_txn_release": ["p_txn_id", "p_note"],
        "fn_txn_submit_proof": ["p_txn_id", "p_proof_path", "p_sha",
                                "p_bank_reference"],
        "fn_txn_verify_checklist": ["p_txn_id", "p_accept", "p_note",
                                    "p_amount_matches",
                                    "p_reference_matches",
                                    "p_account_matches"],
        "fn_witness_mark_present": ["p_witness_id"],
        "fn_witness_record_invite_docs": ["p_witness_id",
                                          "p_front_path",
                                          "p_back_path"],
    }
    # Which operation(s) each RPC decides. A missing/unverified RPC
    # decides only its own operation(s); the other ops still run.
    RPC_OPS = {
        "fn_deal_confirm_viewing": ["API-08"],
        "fn_listing_exact_location": ["API-07"],
        "fn_txn_create": ["API-11"],
        "fn_set_listing_deed": ["API-12"],
        "fn_txn_submit_proof": ["API-11"],
        "fn_txn_verify_checklist": ["API-12"],
        "fn_txn_release": ["API-14"],
        "fn_txn_mark_forfeited": ["API-15"],
        "fn_txn_refund": ["API-15"],
        "fn_txn_mark_refunded": ["API-15"],
        "fn_invite_witness": ["API-22"],
        "fn_deal_witnesses": ["API-23"],
        "fn_witness_mark_present": ["API-23"],
        "fn_witness_record_invite_docs": ["API-24"],
        "fn_create_support_ticket": ["API-32"],
        "fn_reply_support_ticket": ["API-32"],
        "fn_support_ticket_thread": ["API-32"],
        "fn_deal_set_meeting_link": ["API-25"],
        "fn_meeting_confirm": ["API-26"],
        "fn_moderate_user": ["API-30"],
        "fn_staff_grant": ["API-33"],
        "fn_my_staff_roles": ["API-34"],
    }

    def schema_check(self):
        """Probe every table/column/RPC the plan names on staging.

        Returns {op_id: (status, reason)} for operations decided by
        the probe alone: FAIL (plan) when a named RPC/table truly
        does not exist, NOT TESTED when the probe itself could not
        verify it (transport). Operations not in the dict run
        normally; one missing name never stops the other 36.
        """
        tables = {
            "listings": ["id", "owner_id", "title", "status", "images",
                         "featured_until"],
            "conversations": ["id", "listing_id", "buyer_id", "seller_id",
                              "deal_id"],
            "deals": ["id", "listing_id", "buyer_id", "seller_id", "stage"],
            "messages": ["id", "conversation_id"],
            "property_requests": ["id", "contact_phone"],
            "premium_requests": ["id", "requester_id", "plan_id",
                                 "status", "admin_notes"],
            "office_registrations": ["id", "owner_id", "status"],
            "profiles": ["id", "account_type", "is_admin", "is_lawyer",
                         "trust_score"],
            "app_notifications": ["id", "user_id", "type", "created_at"],
            "financial_transactions": ["id", "deal_id"],
            "escrow_disbursements": ["id"],
            "exclusive_listing_agreements": ["id", "listing_id",
                                             "seller_id"],
            "lawyer_assignments": ["id", "deal_id", "lawyer_id",
                                   "status"],
            "property_verifications": ["id", "listing_id",
                                       "lawyer_id", "status"],
            "offices": ["id", "owner_id"],
            "lawyer_reviews": ["id", "lawyer_id", "deal_id",
                               "reviewer_id"],
        }
        probe = Client("seller")
        decided = {}
        missing, unverified = [], []
        for _ in range(3):
            if probe.login():
                break
            time.sleep(3)
            probe = Client("seller")
        if not probe.token:
            # Probe transport failure proves nothing about the ops:
            # let every handler attempt its own login instead of
            # deciding the whole matrix NOT TESTED (dry-run lesson).
            unverified.append("schema probe login (transport)")
            OUT.mkdir(parents=True, exist_ok=True)
            (OUT / "schema-check.json").write_text(json.dumps(
                {"checked_tables": [], "checked_rpcs": [],
                 "missing": [], "unverified": unverified,
                 "decided_ops": {}},
                ensure_ascii=False, indent=1), encoding="utf-8")
            print("api schema-check: probe login failed; "
                  "ops run with own logins", flush=True)
            return decided
        import inspect
        handler_src = {}
        for i in range(1, 38):
            fn = getattr(self, f"api_{i:02d}", None)
            handler_src[f"API-{i:02d}"] =                 inspect.getsource(fn) if fn else ""
        for table, cols in tables.items():
            q = urllib.parse.urlencode(
                {"select": ",".join(cols), "limit": "0"})
            status, body = probe._raw(
                "GET", f"/rest/v1/{table}?{q}", auth=True)
            for _ in range(2):
                if status != 0:
                    break
                time.sleep(2)
                status, body = probe._raw(
                    "GET", f"/rest/v1/{table}?{q}", auth=True)
            if status == 200 or status in (401, 403):
                # Exists; grant/RLS denial is an op-level verdict.
                continue
            msg = str((body or {}).get("message", "")) \
                if isinstance(body, dict) else ""
            if status in (400, 404) and ("column" in msg
                                          or "relation" in msg
                                          or "table" in msg
                                          or "schema cache" in msg):
                missing.append(f"table/columns {table}")
                for op, src in handler_src.items():
                    if f'"{table}"' in src and op not in decided:
                        decided[op] = (
                            "FAIL (plan)",
                            f"schema check: table/columns {table} "
                            f"missing in staging ({status}: {msg[:120]})")
            else:
                unverified.append(f"table {table} status {status}")
                for op, src in handler_src.items():
                    if f'"{table}"' in src and op not in decided:
                        decided[op] = (
                            "NOT TESTED",
                            f"schema probe could not verify table "
                            f"{table} (status {status}); op not run")
        for rpc, arg_names in self.RPC_ARGS.items():
            args = {name: None for name in arg_names}
            status, body = probe.rpc(rpc, args)
            for _ in range(5):
                if status != 0:
                    break
                time.sleep(2)
                status, body = probe.rpc(rpc, args)
            code = str((body or {}).get("code") or "") \
                if isinstance(body, dict) else ""
            if status == 404 and code == "PGRST202":
                missing.append(f"rpc {rpc}")
                for op in self.RPC_OPS.get(rpc, []):
                    if op not in decided:
                        decided[op] = (
                            "FAIL (plan)",
                            f"schema check: rpc {rpc} truly missing "
                            "in staging (404 PGRST202 with correct "
                            "parameter names)")
            elif status == 0:
                unverified.append(f"rpc {rpc} transport")
                for op in self.RPC_OPS.get(rpc, []):
                    if op not in decided:
                        decided[op] = (
                            "NOT TESTED",
                            f"schema probe transport failure for rpc "
                            f"{rpc} after retries; op not run")
            # Any other status (200/400 guard/401/403/422): the
            # function exists and was reached; the op judges it.
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / "schema-check.json").write_text(json.dumps(
            {"checked_tables": sorted(tables),
             "checked_rpcs": sorted(self.RPC_ARGS),
             "missing": missing, "unverified": unverified,
             "decided_ops": {k: v[0] for k, v in decided.items()}},
            ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"api schema-check: missing={missing} "
              f"unverified={unverified} decided={sorted(decided)}",
              flush=True)
        return decided

    # -- the 37 operations --
    def run(self):
        handlers = {f"API-{i:02d}": getattr(self, f"api_{i:02d}")
                    for i in range(1, 38)}
        # Per-op schema verdicts only; every other op still runs
        # (qa-one-day #11: one probe error stopped all 37).
        decided = self.schema_check()
        # Board circuit breaker: 3 consecutive failures with the same
        # root-cause signature stop the run; the rest are NOT TESTED
        # with that reason instead of repeating the same waste.
        streak_sig, streak = None, 0
        for idx, row in enumerate(self.rows):
            if row["id"] in decided:
                status, note = decided[row["id"]]
                self.record(row, status, note)
                continue
            handler = handlers.get(row["id"])
            if handler is None:
                self.record(row, "NOT TESTED", "no handler implemented")
                continue
            try:
                status, note = handler(row)
            except Exception as e:  # noqa: BLE001
                status, note = fail_kind(str(e)), f"handler exception: {e}"
            self.record(row, status, note)
            if status.startswith("FAIL"):
                sig = status + ":" + re.sub(
                    r"[0-9a-f-]{8,}|\d+", "#", (note or "").lower())[:120]
                streak = streak + 1 if sig == streak_sig else 1
                streak_sig = sig
                if streak >= 3 and os.environ.get("QA_RERUN") != "1" \
                        and not getattr(self, "rerun_only", False):
                    for rest in self.rows[idx + 1:]:
                        self.record(
                            rest, "NOT TESTED",
                            "circuit breaker: 3 consecutive failures, "
                            f"same cause ({sig}); stopped per board")
                    print("CIRCUIT BREAKER api-matrix: 3 consecutive "
                          f"same-cause failures ({sig})", flush=True)
                    return
            else:
                streak_sig, streak = None, 0

    def api_01(self, row):  # create listing, no photo -> placeholder
        listing = self.seed_listing()
        if not listing:
            return "NOT TESTED", f"seed listing failed: {self.seed.get('listing_error')}"
        seller = self.client("seller")
        _, rows = seller.get("listings",
                             f"id=eq.{listing['id']}&select=id,owner_id,images")
        images = (rows[0].get("images") or []) if rows else []
        ok = bool(rows) and rows[0]["owner_id"] == seller.uid \
            and PLACEHOLDER_IMAGE in images
        guest = Client("buyer")  # unauthenticated attempt, no login/token
        g_status, g_body = guest.insert("listings", {
            "owner_id": seller.uid, "title": f"{RUN_TAG} guest",
            "price": 1, "currency": "SDG", "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "images": [PLACEHOLDER_IMAGE]})
        denied = ("ok", "guest insert succeeded") if g_status in (200, 201) \
            else ("rejected", f"guest insert {g_status}")
        return self.verdict(row, ("ok" if ok else "tool",
                                  f"listing {listing['id'][:8]} images={len(images)} placeholder={PLACEHOLDER_IMAGE in images}"),
                            denied)

    def api_02(self, row):  # edit own listing; other seller denied
        listing = self.seed_listing()
        seller, other = self.client("seller"), self.client("office")
        if not listing or not seller or not other:
            return "NOT TESTED", "seed/actors missing"
        title = f"{RUN_TAG} إعلان اختبار معدل"
        status, body = seller.update(
            "listings", f"id=eq.{listing['id']}", {"title": title})
        _, rows = seller.get("listings", f"id=eq.{listing['id']}&select=title")
        allowed_ok = bool(rows) and rows[0]["title"] == title
        d_status, d_body = other.update(
            "listings", f"id=eq.{listing['id']}", {"title": f"{RUN_TAG} hijack"})
        _, rows2 = seller.get("listings", f"id=eq.{listing['id']}&select=title")
        hijacked = bool(rows2) and rows2[0]["title"].endswith("hijack")
        denied = ("ok", "non-owner edit changed title") if hijacked else \
            ("rejected", f"non-owner update {d_status}, title unchanged")
        return self.verdict(row, ("ok" if allowed_ok else "tool",
                                  f"owner edit {status}, read-back title ok={allowed_ok}"),
                            denied)

    def api_03(self, row):  # close own listing; non-owner denied
        seller, other = self.client("seller"), self.client("office")
        if not seller or not other:
            return "NOT TESTED", "actors missing"
        # All NOT NULL columns (qa-one-day #12: area_sqm was missing
        # and the insert died on the not-null constraint).
        status, body = seller.insert("listings", {
            "owner_id": seller.uid, "title": f"{RUN_TAG} للإغلاق",
            "price": 1000, "currency": "SDG", "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "bedrooms": 2, "bathrooms": 1,
            "area_sqm": 120, "condition": "good",
            "images": [PLACEHOLDER_IMAGE],
            "cover_image": PLACEHOLDER_IMAGE})
        if status not in (200, 201) or not body:
            return "FAIL (tool)", f"seed close-listing {status} {err_text(body)}"
        lid = (body[0] if isinstance(body, list) else body)["id"]
        d_status, _ = other.update("listings", f"id=eq.{lid}",
                                   {"status": "closed"})
        _, rows = seller.get("listings", f"id=eq.{lid}&select=status")
        hijacked = bool(rows) and rows[0]["status"] == "closed"
        status, _ = seller.update("listings", f"id=eq.{lid}",
                                  {"status": "closed"})
        _, rows = seller.get("listings", f"id=eq.{lid}&select=status")
        closed = bool(rows) and rows[0]["status"] == "closed"
        denied = ("ok", "non-owner closed listing") if hijacked else \
            ("rejected", f"non-owner close {d_status}, status unchanged")
        return self.verdict(row, ("ok" if closed else "tool",
                                  f"owner close {status}, status closed={closed}"),
                            denied)

    def api_04(self, row):  # property request
        buyer = self.client("buyer")
        if not buyer:
            return "NOT TESTED", "buyer login failed"
        status, body = buyer.insert("property_requests", {
            "requester_id": buyer.uid, "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "min_budget": 100000,
            "max_budget": 900000, "currency": "SDG",
            "message": f"{RUN_TAG} طلب اختبار",
            # contact_phone is NOT NULL; clearly tagged test number.
            "contact_phone": "+249900000000"})
        if status in (200, 201) and body:
            rid = (body[0] if isinstance(body, list) else body)["id"]
            _, rows = buyer.get("property_requests", f"id=eq.{rid}&select=id")
            return self.verdict(row, ("ok" if rows else "tool",
                                      f"request row read back={bool(rows)}"))
        if rejected(status, body):
            return self.verdict(row, ("rejected", f"{status} {err_text(body)}"))
        return fail_kind(err_text(body)), f"insert {status} {err_text(body)}"

    def api_05(self, row):  # start conversation; self-chat denied
        deal = self.seed_conversation_deal()
        seller = self.client("seller")
        listing = self.seed.get("listing")
        if not deal or not seller or not listing:
            return "NOT TESTED", f"seed failed: {self.seed.get('deal_error')}"
        status, body = seller.insert("conversations", {
            "listing_id": listing["id"], "buyer_id": seller.uid,
            "seller_id": seller.uid})
        denied = ("ok", "self-conversation created") \
            if status in (200, 201) and body else \
            ("rejected", f"self-conversation {status}")
        return self.verdict(row, ("ok", "buyer-seller conversation+deal seeded"),
                            denied)

    def api_06(self, row):  # clean message saved; phone leak not saved
        deal = self.seed_conversation_deal()
        buyer, third = self.client("buyer"), self.client("renter")
        conv = self.seed.get("conversation")
        if not deal or not buyer or not conv:
            return "NOT TESTED", "seed conversation missing"
        # No digits at all in the clean text: RUN_TAG carries a long
        # epoch number and fn_guard_message rightly blocked it as a
        # possible phone leak (qa-one-day #12 API-06 false alarm).
        clean = "رسالة نظيفة للاختبار عن العقار"
        status, body = buyer.insert("messages", {
            "conversation_id": conv["id"], "sender_id": buyer.uid,
            "body": clean})
        clean_row = body[0] if isinstance(body, list) and body else \
            body if isinstance(body, dict) else None
        clean_ok = status in (200, 201) and bool(clean_row)
        if clean_ok:
            _, rows = buyer.get(
                "messages", f"id=eq.{clean_row['id']}&select=id,body")
            clean_ok = bool(rows) and rows[0].get("body") == clean
        leak = "رقمي 0912345678"
        l_status, l_body = buyer.insert("messages", {
            "conversation_id": conv["id"], "sender_id": buyer.uid,
            "body": leak})
        _, rows = buyer.get(
            "messages", f"conversation_id=eq.{conv['id']}"
            f"&body=eq.{urllib.parse.quote(leak)}&select=id")
        leak_saved = bool(rows)
        denied = ("ok", "phone-leak message saved as bubble") if leak_saved \
            else ("rejected", f"leak insert {l_status}, no bubble read back")
        if third:
            t_status, _ = third.insert("messages", {
                "conversation_id": conv["id"], "sender_id": third.uid,
                "body": "طرف ثالث يحاول الكتابة"})
            if t_status in (200, 201):
                denied = ("ok", "third party posted into conversation")
        return self.verdict(row, ("ok" if clean_ok else "tool",
                                  f"clean message {status}"), denied)

    def _deal_stage(self, client, deal_id):
        _, rows = client.get("deals", f"id=eq.{deal_id}&select=stage")
        return rows[0]["stage"] if rows else None

    def api_07(self, row):  # viewing request; exact location hidden
        deal = self.seed_conversation_deal()
        buyer = self.client("buyer")
        if not deal or not buyer:
            return "NOT TESTED", "seed deal missing"
        status, body = buyer.rpc("fn_listing_exact_location",
                                 {"p_listing_id": self.seed["listing"]["id"]})
        exposed = status == 200 and isinstance(body, dict) and \
            (body.get("exact_lat") or body.get("lat"))
        if exposed:
            return "FAIL (app)", "exact location exposed before seller confirmation"
        return self.verdict(row, ("ok", f"exact-location RPC before confirm: {status}, not exposed"))

    def api_08(self, row):  # seller confirms viewing -> location unlock
        chain = self._chain("money")
        buyer, seller, admin = (self.client("buyer"),
                                self.client("seller"),
                                self.client("admin"))
        if not chain or not buyer or not seller or not admin:
            return "NOT TESTED", (f"money chain seed failed: "
                                  f"{self.seed.get('money_error')}")
        deal_id = chain["deal"]["id"]
        listing_id = chain["listing"]["id"]

        def exact(client):
            st, bd = client.rpc("fn_listing_exact_location",
                                {"p_listing_id": listing_id})
            rows = bd if isinstance(bd, list) else \
                [bd] if isinstance(bd, dict) and bd else []
            return st, rows[0] if rows else None

        _, before = exact(buyer)
        if before and (before.get("lat") or before.get("exact_lat")):
            return "FAIL (app)", ("exact location exposed to buyer "
                                  "BEFORE seller viewing confirmation")
        denied_notes = []
        for role, client in (("buyer", buyer), ("admin", admin)):
            st, bd = client.rpc("fn_deal_confirm_viewing",
                                {"p_deal_id": deal_id})
            if st == 200:
                return "FAIL (app)", (f"{role} confirmed viewing; "
                                      "seller-only guard breached")
            denied_notes.append(f"{role} confirm {st} {err_text(bd)[:80]}")
        st, bd = seller.rpc("fn_deal_confirm_viewing",
                            {"p_deal_id": deal_id})
        if st != 200 or not bd:
            return self.verdict(
                row, ("rejected", f"seller confirm {st} {err_text(bd)}"),
                ("rejected", "; ".join(denied_notes)))
        _, drows = buyer.get(
            "deals", f"id=eq.{deal_id}"
            "&select=stage,viewing_confirmed_at,viewing_confirmed_by")
        drow = drows[0] if isinstance(drows, list) and drows else {}
        _, after = exact(buyer)
        unlocked = bool(after) and after.get("lat") == 15.5007 \
            and after.get("lng") == 32.5599
        ok = bool(drow.get("viewing_confirmed_at")) \
            and drow.get("viewing_confirmed_by") == seller.uid \
            and unlocked
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"seller confirm {st}; confirmed_at/by read back="
                  f"{bool(drow.get('viewing_confirmed_at'))}/"
                  f"{drow.get('viewing_confirmed_by') == seller.uid}; "
                  f"buyer exact location hidden before, "
                  f"unlocked after={unlocked}"),
            ("rejected", "; ".join(denied_notes)))

    def api_09(self, row):  # formal offer before viewing must be denied
        deal = self.seed_conversation_deal()
        buyer = self.client("buyer")
        if not deal or not buyer:
            return "NOT TESTED", "seed deal missing"
        stage = self._deal_stage(buyer, deal["id"])
        status, body = buyer.update(
            "deals", f"id=eq.{deal['id']}",
            {"stage": "offer_submitted", "offer_amount": 400000})
        after = self._deal_stage(buyer, deal["id"])
        if after == "offer_submitted" and stage in ("browsing", "chat", None):
            return "FAIL (app)", f"offer stage reached from {stage} without viewing confirmation"
        return self.verdict(row, ("ok", f"pre-viewing offer blocked, stage {stage}->{after} ({status})"))

    def _guard_only(self, row, actor_role, fn, what):
        """Attempt a guarded mutation that must be rejected in the
        current seeded state; rejection = guard PASS, success = FAIL."""
        actor = self.client(actor_role)
        if not actor:
            return "NOT TESTED", f"{actor_role} login failed"
        outcome, note = self.attempt(lambda: fn(actor))
        if outcome == "ok":
            return "FAIL (app)", f"{what} SUCCEEDED in forbidden state: {note}"
        if outcome == "rejected":
            return "PASS", f"guard rejected {what}: {note} (allowed-state half NOT TESTED)"
        if outcome == "tool":
            return fail_kind(note), f"{what}: {note}"
        return "NOT TESTED", f"{what}: {note}"

    def _rpc_attempt(self, actor, name, args):
        status, body = actor.rpc(name, args)
        if status in (200, 201, 204):
            return "ok", f"{name} {status}"
        if rejected(status, body):
            return "rejected", f"{name} {status} {err_text(body)}"
        return "tool", f"{name} {status} {err_text(body)}"

    def _insert_attempt(self, actor, table, rowdata):
        status, body = actor.insert(table, rowdata)
        if status in (200, 201) and body:
            return "ok", f"{table} insert {status}"
        if rejected(status, body):
            return "rejected", f"{table} insert {status} {err_text(body)}"
        return "tool", f"{table} insert {status} {err_text(body)}"

    def api_10(self, row):  # accept offer by buyer (denied actor)
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "buyer",
            lambda a: self._update_attempt(a, "deals", deal["id"],
                                           {"stage": "offer_accepted"}),
            "buyer accepting own offer")

    def _update_attempt(self, actor, table, row_id, patch):
        status, body = actor.update(table, f"id=eq.{row_id}", patch)
        rows = body if isinstance(body, list) else []
        if status == 200 and rows:
            return "ok", f"{table} update applied"
        if status == 200 and not rows:
            return "rejected", f"{table} update matched 0 rows (RLS)"
        if rejected(status, body):
            return "rejected", f"{table} update {status} {err_text(body)}"
        return "tool", f"{table} update {status} {err_text(body)}"

    def _seed_txn_id(self, deal):
        """Real financial_transactions id for the seed deal, or None.
        Txn RPCs take p_txn_id (dataService.ts:9105/9185/9206/9216),
        never p_deal_id; without a seeded txn row they are NOT TESTED,
        not called with a deal id dressed as a txn id."""
        buyer = self.client("buyer")
        if not buyer or not deal:
            return None
        _, rows = buyer.get(
            "financial_transactions",
            f"deal_id=eq.{deal['id']}&select=id&order=created_at.asc&limit=1")
        return rows[0]["id"] if isinstance(rows, list) and rows else None

    def api_11(self, row):  # buyer uploads deposit proof; seller denied
        chain = self._money_chain()
        buyer, seller = self.client("buyer"), self.client("seller")
        if not chain or not buyer or not seller:
            return "NOT TESTED", (f"money chain seed failed: "
                                  f"{self.seed.get('money_error')}")
        txn_id = self.seed["money_txn"]
        sha = hashlib.sha256(TINY_JPEG + RUN_TAG.encode()).hexdigest()
        bank_ref = "QA" + RUN_TAG.replace("-", "")[-12:]
        # Denied first, with well-formed args so the creator guard is
        # what answers (not a format error).
        d_st, d_bd = seller.rpc("fn_txn_submit_proof", {
            "p_txn_id": txn_id,
            "p_proof_path": f"{seller.uid}/{RUN_TAG}-seller.jpg",
            "p_sha": sha, "p_bank_reference": bank_ref})
        if d_st in (200, 204):
            return "FAIL (app)", "seller submitted buyer deposit proof"
        denied = ("rejected",
                  f"seller proof {d_st} {err_text(d_bd)[:100]}")
        path = f"{buyer.uid}/{RUN_TAG}-deposit.jpg"
        up_st, up_bd = buyer.upload_storage("transaction-proofs", path,
                                            TINY_JPEG)
        if up_st not in (200, 201) \
                and "duplicate" not in err_text(up_bd).lower() \
                and "already exists" not in err_text(up_bd).lower():
            return self.verdict(
                row, ("tool", f"proof upload {up_st} {err_text(up_bd)}"),
                denied)
        st, bd = buyer.rpc("fn_txn_submit_proof", {
            "p_txn_id": txn_id, "p_proof_path": path,
            "p_sha": sha, "p_bank_reference": bank_ref})
        txn = self._txn_row(buyer, txn_id) or {}
        ok = st in (200, 204) and txn.get("status") == "proof_uploaded" \
            and txn.get("proof_path") == path
        if st not in (200, 204) and rejected(st, bd):
            return self.verdict(
                row, ("rejected", f"buyer proof {st} {err_text(bd)}"),
                denied)
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"buyer proof {st}; txn status={txn.get('status')} "
                  f"proof_path read back={txn.get('proof_path') == path} "
                  "(pending verification, no self-approval)"),
            denied)

    def api_12(self, row):  # finance verifies payment; buyer denied
        chain = self._money_chain()
        buyer, finance = self.client("buyer"), self.client("finance")
        if not chain or not buyer or not finance:
            return "NOT TESTED", (f"money chain seed failed: "
                                  f"{self.seed.get('money_error')}")
        txn_id = self.seed["money_txn"]
        args = {"p_txn_id": txn_id, "p_accept": True,
                "p_note": f"{RUN_TAG} تحقق اختبار",
                "p_amount_matches": True, "p_reference_matches": True,
                "p_account_matches": True}
        d_st, d_bd = buyer.rpc("fn_txn_verify_checklist", args)
        if d_st in (200, 204):
            return "FAIL (app)", "buyer verified own payment"
        denied = ("rejected",
                  f"buyer verify {d_st} {err_text(d_bd)[:100]}")
        txn = self._txn_row(finance, txn_id) or {}
        if txn.get("status") == "pending":
            self._submit_proof_seed(txn_id)
            txn = self._txn_row(finance, txn_id) or {}
        if txn.get("status") != "proof_uploaded":
            return "NOT TESTED", (f"txn not proof_uploaded "
                                  f"(status={txn.get('status')})")
        st, bd = finance.rpc("fn_txn_verify_checklist", args)
        if st not in (200, 204):
            # Landed-but-unseen first attempt: read back before verdict.
            landed = self._txn_row(finance, txn_id) or {}
            if landed.get("status") != "verified":
                kind = "rejected" if rejected(st, bd) else "tool"
                return self.verdict(
                    row, (kind, f"finance verify {st} {err_text(bd)}"),
                    denied)
        txn = self._txn_row(finance, txn_id) or {}
        # Matrix effect: stage advances to deposit_paid on completion
        # (buyer performs the stage step, as in the app).
        deal_id = chain["deal"]["id"]
        u_st, u_bd = buyer.update("deals", f"id=eq.{deal_id}",
                                  {"stage": "deposit_paid"})
        stage = self._deal_stage(buyer, deal_id)
        ok = txn.get("status") == "verified" \
            and txn.get("verified_by") == finance.uid \
            and stage == "deposit_paid"
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"finance verify {st}; txn status={txn.get('status')} "
                  f"verified_by=finance="
                  f"{txn.get('verified_by') == finance.uid}; "
                  f"stage->{stage} ({u_st} {err_text(u_bd)[:80]})"),
            denied)

    def api_13(self, row):  # payout split creation before contract
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "finance",
            lambda a: self._insert_attempt(a, "escrow_disbursements",
                                           {"deal_id": deal["id"]}),
            "payout split before contract+witnesses")

    def api_14(self, row):  # final payout before contract+2 witnesses
        # Guard operation: a verified held deposit must NOT exit via
        # fn_txn_release before contract signing + 2 distinct signed
        # witnesses (held funds exit only via escrow disbursement,
        # whose own guard is API-13). Allowed-state payout is not
        # exercised here and the note says so.
        chain = self._advance_txn_verified()
        admin, finance = self.client("admin"), self.client("finance")
        if not chain or not admin or not finance:
            return "NOT TESTED", (f"money chain seed failed: "
                                  f"{self.seed.get('money_error')}")
        txn_id = self.seed["money_txn"]
        before = self._txn_row(finance, txn_id) or {}
        if before.get("status") not in ("verified",
                                        "approved_for_release"):
            return "NOT TESTED", (f"txn not verified "
                                  f"(status={before.get('status')})")
        notes = []
        for role, client in (("admin", admin), ("finance", finance)):
            st, bd = client.rpc("fn_txn_release",
                                {"p_txn_id": txn_id,
                                 "p_note": f"{RUN_TAG} صرف مبكر"})
            if st in (200, 204):
                return "FAIL (app)", (f"{role} released held deposit "
                                      "before contract+2 witnesses")
            notes.append(f"{role} release {st} {err_text(bd)[:100]}")
        after = self._txn_row(finance, txn_id) or {}
        if after.get("status") != before.get("status"):
            return "FAIL (app)", (f"txn status moved "
                                  f"{before.get('status')}->"
                                  f"{after.get('status')} on release "
                                  "attempt before contract+witnesses")
        return "PASS", ("guard rejected early payout: "
                        + "; ".join(notes)
                        + f"; txn still {after.get('status')} "
                        "(allowed-state payout after contract+2 signed "
                        "witnesses NOT TESTED here) "
                        "[allowed_outcome=rejected "
                        "denied_outcome=rejected]")

    def api_15(self, row):  # full refund to buyer; forfeiture abolished
        chain = self._advance_txn_verified()
        seller, finance = self.client("seller"), self.client("finance")
        admin = self.client("admin")
        if not chain or not seller or not finance or not admin:
            return "NOT TESTED", (f"money chain seed failed: "
                                  f"{self.seed.get('money_error')}")
        txn_id = self.seed["money_txn"]
        d_st, d_bd = seller.rpc("fn_txn_mark_forfeited",
                                {"p_txn_id": txn_id,
                                 "p_note": f"{RUN_TAG} مصادرة"})
        if d_st in (200, 204):
            return "FAIL (app)", "deposit forfeiture succeeded"
        denied = ("rejected",
                  f"seller forfeiture {d_st} {err_text(d_bd)[:100]}")
        txn = self._txn_row(finance, txn_id) or {}
        if txn.get("status") not in ("verified",
                                     "approved_for_release"):
            return "NOT TESTED", (f"txn not refundable "
                                  f"(status={txn.get('status')})")
        amount = txn.get("amount")
        st, bd = finance.rpc("fn_txn_refund", {
            "p_txn_id": txn_id,
            "p_reason": f"{RUN_TAG} استرداد اختبار عدم إتمام"})
        if st not in (200, 204):
            landed = self._txn_row(finance, txn_id) or {}
            if landed.get("status") not in ("refund_pending",
                                            "refunded"):
                kind = "rejected" if rejected(st, bd) else "tool"
                return self.verdict(
                    row, (kind, f"finance refund {st} {err_text(bd)}"),
                    denied)
        # SoD: refund requester cannot execute it (fn_guard_txn_sod),
        # so finance requests and admin executes.
        path = f"{admin.uid}/{RUN_TAG}-refund.jpg"
        up_st, up_bd = admin.upload_storage("transaction-proofs",
                                              path, TINY_JPEG)
        if up_st not in (200, 201) \
                and "duplicate" not in err_text(up_bd).lower() \
                and "already exists" not in err_text(up_bd).lower():
            return self.verdict(
                row, ("tool", f"refund proof upload {up_st} "
                              f"{err_text(up_bd)}"), denied)
        st, bd = admin.rpc("fn_txn_mark_refunded",
                             {"p_txn_id": txn_id, "p_proof_path": path})
        if st not in (200, 204):
            landed = self._txn_row(finance, txn_id) or {}
            if landed.get("status") != "refunded":
                kind = "rejected" if rejected(st, bd) else "tool"
                return self.verdict(
                    row, (kind, f"mark refunded {st} {err_text(bd)}"),
                    denied)
        txn = self._txn_row(finance, txn_id) or {}
        _, rows = finance.get(
            "financial_transactions",
            f"deal_id=eq.{chain['deal']['id']}&kind=eq.refund"
            "&direction=eq.out&select=id,amount,status")
        counter = rows[0] if isinstance(rows, list) and rows else {}
        ok = txn.get("status") == "refunded" \
            and txn.get("refund_executed_by") == admin.uid \
            and str(counter.get("amount")) == str(amount) \
            and counter.get("status") == "released"
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"full refund executed: txn status="
                  f"{txn.get('status')} amount={amount} "
                  f"counter-out refund row amount="
                  f"{counter.get('amount')} status="
                  f"{counter.get('status')}; zero forfeiture"),
            denied)

    def api_16(self, row):  # deal cancellation by one party alone
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "buyer",
            lambda a: self._update_attempt(a, "deals", deal["id"],
                                           {"stage": "cancelled"}),
            "buyer cancelling deal unilaterally via stage update")

    def api_17(self, row):  # lawyer self-assignment denied
        deal = self.seed_conversation_deal()
        lawyer = self.client("lawyer")
        if not deal or not lawyer:
            return "NOT TESTED", "seed/lawyer missing"
        return self._guard_only(
            row, "lawyer",
            lambda a: self._insert_attempt(
                a, "lawyer_assignments",
                {"deal_id": deal["id"], "lawyer_id": a.uid,
                 "fee_percent": 1}),
            "lawyer assigning self to deal")

    def api_18(self, row):  # assigned lawyer accepts; parties denied
        chain = self._chain_assignment("lawyer", accept=False)
        buyer, seller, lawyer = (self.client("buyer"),
                                 self.client("seller"),
                                 self.client("lawyer"))
        if not chain or not buyer or not seller or not lawyer:
            return "NOT TESTED", (f"lawyer chain seed failed: "
                                  f"{self.seed.get('lawyer_error')}")
        assignment = chain["assignment"]
        if assignment.get("status") != "pending":
            return "NOT TESTED", (f"assignment not pending "
                                  f"(status={assignment.get('status')})")
        denied_notes = []
        for role, client in (("buyer", buyer), ("seller", seller)):
            st, bd = client.update(
                "lawyer_assignments", f"id=eq.{assignment['id']}",
                {"status": "accepted"})
            rows = bd if isinstance(bd, list) else []
            if st == 200 and rows \
                    and rows[0].get("status") == "accepted":
                return "FAIL (app)", (f"{role} accepted the lawyer "
                                      "assignment in the lawyer's place")
            denied_notes.append(
                f"{role} accept {st} rows={len(rows)}")
        st, bd = lawyer.update(
            "lawyer_assignments", f"id=eq.{assignment['id']}",
            {"status": "accepted"})
        rows = bd if isinstance(bd, list) else []
        _, read = lawyer.get(
            "lawyer_assignments",
            f"id=eq.{assignment['id']}&select=id,status,responded_at")
        read = read[0] if isinstance(read, list) and read else {}
        ok = st in (200, 204) and bool(rows) \
            and read.get("status") == "accepted" \
            and bool(read.get("responded_at"))
        if st not in (200, 204) and rejected(st, bd):
            return self.verdict(
                row, ("rejected", f"lawyer accept {st} {err_text(bd)}"),
                ("rejected", "; ".join(denied_notes)))
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"assigned lawyer accept {st}; status="
                  f"{read.get('status')} responded_at set="
                  f"{bool(read.get('responded_at'))} "
                  "(second-lawyer actor unavailable in tagged set; "
                  "party actors denied)"),
            ("rejected", "; ".join(denied_notes)))

    def api_19(self, row):  # verification by unassigned lawyer
        listing = self.seed_listing()
        if not listing:
            return "NOT TESTED", "seed listing missing"
        return self._guard_only(
            row, "lawyer",
            lambda a: self._insert_attempt(
                a, "property_verifications",
                {"listing_id": listing["id"], "lawyer_id": a.uid,
                 "status": "verified", "notes": RUN_TAG,
                 "verified_at": datetime.datetime.now(
                     datetime.timezone.utc).isoformat()}),
            "unassigned lawyer verifying listing")

    def api_20(self, row):  # contract generation before deposit
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "buyer",
            lambda a: self._update_attempt(a, "deals", deal["id"],
                                           {"stage": "contract_generated"}),
            "contract stage before deposit_paid")

    def api_21(self, row):  # sign for the other party
        deal = self.seed_conversation_deal()
        seller = self.client("seller")
        if not deal or not seller:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "buyer",
            lambda a: self._insert_attempt(
                a, "contract_signatures",
                {"deal_id": deal["id"], "signer_id": seller.uid,
                 "role": "seller", "signature_type": "drawn",
                 "signature_data": RUN_TAG, "signer_label": RUN_TAG,
                 "contract_hash": RUN_TAG}),
            "buyer signing as seller")

    def api_22(self, row):  # witness invite by finance (open item)
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "finance",
            lambda a: self._rpc_attempt(a, "fn_invite_witness", {
                "p_deal_id": deal["id"],
                "p_full_name": f"{RUN_TAG} شاهد اختبار",
                "p_nationality": None, "p_id_number": RUN_TAG,
                "p_id_type": None}),
            "finance staff inviting witness")

    def _seed_witness(self):
        """Invited witness on the lawyer chain (buyer invites)."""
        if self.seed.get("witness"):
            return self.seed["witness"]
        chain = self._chain_assignment("lawyer", accept=False)
        buyer = self.client("buyer")
        if not buyer:
            return None
        if not chain:
            # #23: lawyer chain failed on one shard -> witness token
            # empty. Fall back to inviting on the offer-chain deal
            # (buyer is a party, authorized; no service_role).
            chain = self._chain("offer")
        if not chain:
            self.seed["witness_error"] = "no deal chain for witness invite"
            return None
        st, bd = buyer.rpc("fn_invite_witness", {
            "p_deal_id": chain["deal"]["id"],
            "p_full_name": "شاهد اختبار موسوم",
            "p_nationality": None,
            "p_id_number": f"QA-WIT-{RUN_TAG}-{os.environ.get('QA_SHARD_INDEX','0')}-{os.getpid()}",  # parallel shards: duplicate identity (#16)
            "p_id_type": "national"})
        if (st != 200 or not isinstance(bd, dict)
                or not bd.get("id")) \
                and "witness_duplicate_identity" in err_text(bd):
            _, witnesses = buyer.rpc(
                "fn_deal_witnesses",
                {"p_deal_id": chain["deal"]["id"]})
            rows = witnesses if isinstance(witnesses, list) else []
            mine = next((w for w in rows
                         if w.get("fullName") == "شاهد اختبار موسوم"),
                        None)
            bd = {"id": mine["id"]} if mine else bd
            st = 200 if mine else st
        if st != 200 or not isinstance(bd, dict) or not bd.get("id"):
            self.seed["witness_error"] = \
                f"invite witness {st} {err_text(bd)}"
            return None
        self.seed["witness"] = {"id": bd["id"],
                                "deal_id": chain["deal"]["id"]}
        return self.seed["witness"]

    def maestro_env(self):
        """Env vars for Maestro flows that were empty in qa-one-day #13
        (13 witness / 14 lawyer NOT TESTED) plus stage-correct deals
        for 07 offer (viewing confirmed; main seed deal is browsing
        and the offer guard correctly blocks it) and 14 assign
        (offer accepted, no assignment yet) / review (deposit paid).
        Each var is seeded independently; a failure leaves it empty
        and only its flow reports NOT TESTED (environment)."""
        env = {}
        seller = self.client("seller")
        chain = self._chain("offer")
        if chain and seller:
            st, _ = seller.rpc("fn_deal_confirm_viewing",
                               {"p_deal_id": chain["deal"]["id"]})
            if st == 200:
                env["QA_OFFER_DEAL_ID"] = chain["deal"]["id"]
        chain = self._chain_offer_accepted("assign")
        if chain:
            env["QA_ASSIGN_DEAL_ID"] = chain["deal"]["id"]
        chain = self._advance_txn_verified()
        if chain:
            env["QA_REVIEW_DEAL_ID"] = chain["deal"]["id"]
        witness = self._seed_witness()
        if witness:
            # Guest witness route token is the invite id.
            env["QA_WITNESS_TOKEN"] = witness["id"]
        lawyer = self.client("lawyer")
        if lawyer:
            _, rows = lawyer.get(
                "profiles",
                f"id=eq.{lawyer.uid}&select=full_name")
            name = (rows[0].get("full_name")
                    if isinstance(rows, list) and rows else "")
            if name:
                env["QA_LAWYER_NAME"] = name
        return env

    def api_23(self, row):  # distinct witness; duplicate/party denied
        witness = self._seed_witness()
        buyer, admin = self.client("buyer"), self.client("admin")
        if not witness or not buyer or not admin:
            return "NOT TESTED", (f"witness seed failed: "
                                  f"{self.seed.get('witness_error') or self.seed.get('lawyer_error')}")
        deal_id, witness_id = witness["deal_id"], witness["id"]
        # Same identity twice must be rejected.
        d_st, d_bd = buyer.rpc("fn_invite_witness", {
            "p_deal_id": deal_id, "p_full_name": "شاهد اختبار موسوم",
            "p_nationality": None,
            "p_id_number": f"QA-WIT-{RUN_TAG}-{os.environ.get('QA_SHARD_INDEX','0')}-{os.getpid()}",  # parallel shards: duplicate identity (#16)
            "p_id_type": "passport"})
        if d_st in (200, 204):
            return "FAIL (app)", ("same witness identity invited "
                                  "twice on one deal")
        # A deal party must not mark the witness present.
        p_st, p_bd = buyer.rpc("fn_witness_mark_present",
                               {"p_witness_id": witness_id})
        if p_st in (200, 204):
            return "FAIL (app)", "deal party marked witness present"
        denied = ("rejected",
                  f"duplicate invite {d_st} {err_text(d_bd)[:80]}; "
                  f"party mark-present {p_st} {err_text(p_bd)[:80]}")
        # A second, distinct witness is allowed.
        s_st, s_bd = buyer.rpc("fn_invite_witness", {
            "p_deal_id": deal_id, "p_full_name": "شاهد ثان موسوم",
            "p_nationality": None,
            "p_id_number": f"QA-WIT2-{RUN_TAG}-{os.environ.get('QA_SHARD_INDEX','0')}-{os.getpid()}",
            "p_id_type": "national"})
        second_ok = s_st == 200 and isinstance(s_bd, dict) \
            and bool(s_bd.get("id")) and s_bd["id"] != witness_id
        # Meetings staff (admin holds every service) marks present.
        st, bd = admin.rpc("fn_witness_mark_present",
                           {"p_witness_id": witness_id})
        _, witnesses = buyer.rpc("fn_deal_witnesses",
                                 {"p_deal_id": deal_id})
        rows = witnesses if isinstance(witnesses, list) else []
        mine = next((w for w in rows if w.get("id") == witness_id),
                    {})
        ok = (second_ok
              or len({w.get("id") for w in rows}) >= 2) and st in (200, 204) \
            and mine.get("presentAtMeeting") is True \
            and len({w.get("id") for w in rows}) >= 2
        if st not in (200, 204) and rejected(st, bd):
            return self.verdict(
                row, ("rejected",
                      f"admin mark-present {st} {err_text(bd)}"),
                denied)
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"two distinct invited witnesses="
                  f"{len({w.get('id') for w in rows})}; admin "
                  f"mark-present {st}; presentAtMeeting read back="
                  f"{mine.get('presentAtMeeting')} (token signing "
                  "needs the server-issued HMAC proof flow and is "
                  "NOT exercised here)"),
            denied)

    def api_24(self, row):  # witness ID docs: party uploads, third denied
        witness = self._seed_witness()
        buyer, renter = self.client("buyer"), self.client("renter")
        if not witness or not buyer or not renter:
            return "NOT TESTED", (f"witness seed failed: "
                                  f"{self.seed.get('witness_error') or self.seed.get('lawyer_error')}")
        deal_id, witness_id = witness["deal_id"], witness["id"]
        front = f"witness/{deal_id}/{witness_id}/invite_front.jpg"
        back = f"witness/{deal_id}/{witness_id}/invite_back.jpg"
        # Third party: upload and record must both be refused, and
        # the private bucket must not serve the object anonymously.
        t_st, t_bd = renter.upload_storage("witness-docs", front,
                                           TINY_JPEG)
        if t_st in (200, 201):
            return "FAIL (app)", ("third party uploaded witness "
                                  "identity document")
        r_st, r_bd = renter.rpc("fn_witness_record_invite_docs", {
            "p_witness_id": witness_id, "p_front_path": front,
            "p_back_path": back})
        if r_st in (200, 204):
            return "FAIL (app)", ("third party recorded witness "
                                  "identity documents")
        denied = ("rejected",
                  f"third-party upload {t_st} {err_text(t_bd)[:80]}; "
                  f"third-party record {r_st} {err_text(r_bd)[:80]}")
        for path in (front, back):
            up_st, up_bd = buyer.upload_storage("witness-docs", path,
                                                TINY_JPEG)
            if up_st not in (200, 201) \
                    and "duplicate" not in err_text(up_bd).lower() \
                    and "already exists" not in err_text(up_bd).lower():
                return self.verdict(
                    row, ("tool", f"party upload {path.rsplit('/', 1)[-1]} "
                                  f"{up_st} {err_text(up_bd)}"),
                    denied)
        guest = Client("buyer")  # unauthenticated, no token
        g_st, _ = guest.download_storage("witness-docs", front)
        if g_st == 200:
            return "FAIL (app)", ("witness identity document served "
                                  "without authentication (public URL)")
        st, bd = buyer.rpc("fn_witness_record_invite_docs", {
            "p_witness_id": witness_id, "p_front_path": front,
            "p_back_path": back})
        if st not in (200, 204):
            kind = "rejected" if rejected(st, bd) else "tool"
            return self.verdict(
                row, (kind, f"record invite docs {st} {err_text(bd)}"),
                denied)
        _, witnesses = buyer.rpc("fn_deal_witnesses",
                                 {"p_deal_id": deal_id})
        rows = witnesses if isinstance(witnesses, list) else []
        mine = next((w for w in rows if w.get("id") == witness_id),
                    {})
        ok = mine.get("idPhotoFrontPath") == front \
            and mine.get("idPhotoBackPath") == back
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"party uploaded+recorded both ID sides {st}; "
                  f"paths read back={ok}; anonymous download "
                  f"{g_st} (private bucket, no public link)"),
            denied)

    def api_25(self, row):  # meeting link by buyer (denied)
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "buyer",
            lambda a: self._rpc_attempt(
                a, "fn_deal_set_meeting_link",
                {"p_deal_id": deal["id"], "p_link": "https://example.invalid/x"}),
            "buyer setting meeting link")

    def api_26(self, row):  # meeting attendance by party (denied)
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "seller",
            lambda a: self._rpc_attempt(a, "fn_meeting_confirm",
                                        {"p_deal_id": deal["id"]}),
            "seller confirming meeting attendance")

    def _premium_request(self):
        """Pending lawyer-plan request by the approved tagged lawyer.

        Guard (fn_guard_premium_request_insert): plan 'lawyer' needs
        an approved lawyer (profiles.is_lawyer) with office_id NULL;
        every other plan needs an office the requester owns. The
        qa-one-day #12 attempt (seller + plan 'pro' + no office) was
        rightly refused office_not_owned.
        """
        if self.seed.get("premium_request"):
            return self.seed["premium_request"]
        lawyer = self.client("lawyer")
        if not lawyer:
            return None
        status, body = lawyer.insert("premium_requests", {
            "requester_id": lawyer.uid, "plan_id": "lawyer",
            "office_id": None, "status": "pending",
            "requested_duration_days": 30})
        row = body[0] if isinstance(body, list) and body else \
            body if isinstance(body, dict) else None
        if (status not in (200, 201) or not row) \
                and "premium_requests_lawyer_one_open" in err_text(body):
            # Landed-but-unseen insert (or an earlier orphan): one
            # pending lawyer request is the cap; reuse it.
            _, rows = lawyer.get(
                "premium_requests",
                f"requester_id=eq.{lawyer.uid}&plan_id=eq.lawyer"
                "&status=eq.pending&select=id&limit=1")
            row = rows[0] if isinstance(rows, list) and rows else None
            status = 200 if row else status
        if status not in (200, 201) or not row:
            self.seed["premium_error"] = \
                f"{status} {err_text(body)}"
            return None
        self.seed["premium_request"] = row["id"]
        return row["id"]

    def api_27(self, row):  # premium request own account (lawyer plan)
        lawyer = self.client("lawyer")
        if not lawyer:
            return "NOT TESTED", "lawyer login failed"
        rid = self._premium_request()
        if not rid:
            return "FAIL (backend)", (f"approved lawyer premium "
                                      f"request refused: "
                                      f"{self.seed.get('premium_error')}")
        read = {}
        for _ in range(3):
            _, rows = lawyer.get(
                "premium_requests",
                f"id=eq.{rid}"
                "&select=id,requester_id,plan_id,office_id,status")
            if isinstance(rows, list) and rows:
                read = rows[0]
                break
            time.sleep(2)
        ok = read.get("requester_id") == lawyer.uid \
            and read.get("plan_id") == "lawyer" \
            and read.get("office_id") is None \
            and read.get("status") == "pending"
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"lawyer-plan request pending read back={ok} "
                  "(approved lawyer, office_id null)"))

    def _premium_decide(self):
        """Admin-approve the seeded request once; snapshot the
        requester's notifications first so API-37 can diff them."""
        if self.seed.get("premium_decided"):
            return True
        rid = self._premium_request()
        lawyer, admin = self.client("lawyer"), self.client("admin")
        if not rid or not lawyer or not admin:
            return False
        _, prof = lawyer.get(
            "profiles", f"id=eq.{lawyer.uid}"
            "&select=is_premium,premium_until,premium_plan")
        self.seed["premium_before"] = \
            prof[0] if isinstance(prof, list) and prof else {}
        _, notes = lawyer.get(
            "app_notifications",
            f"user_id=eq.{lawyer.uid}&select=id&limit=200")
        self.seed["premium_notes_before"] = {
            n["id"] for n in notes if isinstance(notes, list)}
        # Requester approving own request must be refused first.
        d_st, d_bd = lawyer.update(
            "premium_requests", f"id=eq.{rid}",
            {"status": "approved", "duration_days": 1})
        d_rows = d_bd if isinstance(d_bd, list) else []
        self.seed["premium_self_approve"] = (
            d_st, bool(d_rows and d_rows[0].get("status") == "approved"),
            err_text(d_bd)[:100])
        if self.seed["premium_self_approve"][1]:
            return True  # API-28 reports the breach
        st, bd = admin.update(
            "premium_requests", f"id=eq.{rid}",
            {"status": "approved", "duration_days": 1})
        rows = bd if isinstance(bd, list) else []
        self.seed["premium_admin_approve"] = (
            st, bool(rows and rows[0].get("status") == "approved"),
            err_text(bd)[:100])
        self.seed["premium_decided"] = True
        return True

    def api_28(self, row):  # admin approves premium; requester denied
        lawyer = self.client("lawyer")
        if not lawyer or not self._premium_decide():
            return "NOT TESTED", (f"premium seed failed: "
                                  f"{self.seed.get('premium_error')}")
        d_st, d_ok, d_err = self.seed["premium_self_approve"]
        if d_ok:
            return "FAIL (app)", "requester approved own premium request"
        denied = ("rejected",
                  f"requester self-approve {d_st} {d_err}")
        st, approved, err = self.seed.get(
            "premium_admin_approve", (0, False, "not attempted"))
        if not approved:
            return self.verdict(
                row, ("rejected", f"admin approve {st} {err}"), denied)
        rid = self.seed["premium_request"]
        _, rows = lawyer.get(
            "premium_requests",
            f"id=eq.{rid}&select=status,decided_by,decided_at,"
            "duration_days")
        read = rows[0] if isinstance(rows, list) and rows else {}
        _, prof = lawyer.get(
            "profiles", f"id=eq.{lawyer.uid}"
            "&select=is_premium,premium_until,premium_plan")
        prof = prof[0] if isinstance(prof, list) and prof else {}
        before_until = (self.seed.get("premium_before") or {}).get(
            "premium_until")
        until = prof.get("premium_until") or ""
        renewed = bool(until) and (not before_until
                                   or until >= before_until)
        ok = read.get("status") == "approved" \
            and bool(read.get("decided_by")) \
            and prof.get("is_premium") is True \
            and prof.get("premium_plan") == "lawyer" and renewed
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"admin approve {st}; request status="
                  f"{read.get('status')} decided_by set="
                  f"{bool(read.get('decided_by'))}; profile "
                  f"is_premium={prof.get('is_premium')} plan="
                  f"{prof.get('premium_plan')} premium_until "
                  f"{before_until} -> {until} (renewed, not shrunk; "
                  "1-day tagged staging grant)"),
            denied)

    def api_29(self, row):  # admin approves office registration
        office, admin = self.client("office"), self.client("admin")
        if not office or not admin:
            return "NOT TESTED", "office/admin login failed"
        # Fresh tagged office per run: office_registrations has
        # UNIQUE(office_id), so reusing the seeded office could not
        # produce a second pending registration after an approval.
        st, bd = office.insert("offices", {
            "owner_id": office.uid,
            "name": f"{RUN_TAG} مكتب تسجيل اختبار",
            "description": "مكتب موسوم لاختبار اعتماد التسجيل",
            "address": "QATEST", "city": "Khartoum"})
        orow = bd[0] if isinstance(bd, list) and bd else \
            bd if isinstance(bd, dict) else None
        if st not in (200, 201) or not orow:
            return "NOT TESTED", f"office seed {st} {err_text(bd)}"
        st, bd = office.insert("office_registrations", {
            "owner_id": office.uid, "office_id": orow["id"],
            "business_name": f"{RUN_TAG} مكتب تسجيل اختبار",
            "commercial_reg_no": f"QA-{RUN_TAG}",
            "documents": [], "status": "pending"})
        reg = bd[0] if isinstance(bd, list) and bd else \
            bd if isinstance(bd, dict) else None
        if (st not in (200, 201) or not reg) \
                and "duplicate" in err_text(bd).lower():
            _, rows = office.get(
                "office_registrations",
                f"office_id=eq.{orow['id']}&select=id,status&limit=1")
            reg = rows[0] if isinstance(rows, list) and rows else None
            st = 200 if reg else st
        if st not in (200, 201) or not reg:
            return "NOT TESTED", (f"registration seed {st} "
                                  f"{err_text(bd)}")
        d_st, d_bd = office.update(
            "office_registrations", f"id=eq.{reg['id']}",
            {"status": "approved"})
        d_rows = d_bd if isinstance(d_bd, list) else []
        if d_st == 200 and d_rows \
                and d_rows[0].get("status") == "approved":
            return "FAIL (app)", "office approved own registration"
        denied = ("rejected",
                  f"owner self-approve {d_st} {err_text(d_bd)[:100]}")
        st, bd = admin.update(
            "office_registrations", f"id=eq.{reg['id']}",
            {"status": "approved"})
        rows = bd if isinstance(bd, list) else []
        _, read = office.get(
            "office_registrations",
            f"id=eq.{reg['id']}&select=status,decided_by,decided_at")
        read = read[0] if isinstance(read, list) and read else {}
        ok = st == 200 and bool(rows) \
            and read.get("status") == "approved" \
            and bool(read.get("decided_by"))
        if st != 200 and rejected(st, bd):
            return self.verdict(
                row, ("rejected", f"admin approve {st} {err_text(bd)}"),
                denied)
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"pending registration seeded; admin approve {st}; "
                  f"status={read.get('status')} decided_by set="
                  f"{bool(read.get('decided_by'))}"),
            denied)

    def api_30(self, row):  # moderate user by support (limited staff)
        buyer = self.client("buyer")
        if not buyer:
            return "NOT TESTED", "buyer login failed"
        return self._guard_only(
            row, "support",
            lambda a: self._rpc_attempt(
                a, "fn_moderate_user",
                {"p_target": buyer.uid, "p_action": "suspended",
                 "p_note": RUN_TAG}),
            "support suspending user")

    def api_31(self, row):  # trust score by non-admin denied; admin clamp
        buyer = self.client("buyer")
        if not buyer:
            return "NOT TESTED", "buyer login failed"
        denied = self._guard_only(
            row, "seller",
            lambda a: self._update_attempt(a, "profiles", buyer.uid,
                                           {"trust_score": 105}),
            "seller setting trust score")
        return denied

    def api_32(self, row):  # support/admin reply; other user denied
        buyer, renter = self.client("buyer"), self.client("renter")
        support, admin = self.client("support"), self.client("admin")
        if not buyer or not renter or not support or not admin:
            return "NOT TESTED", "actors missing"
        st, bd = buyer.rpc("fn_create_support_ticket", {
            "p_subject": f"{RUN_TAG} تذكرة دعم اختبار",
            "p_body": "تذكرة موسومة لاختبار رد الدعم",
            "p_category": "general"})
        ticket_id = bd.get("id") if isinstance(bd, dict) else None
        if st != 200 or not ticket_id:
            return "NOT TESTED", (f"ticket seed {st} {err_text(bd)}")
        # Another user must not reply (or even learn it exists).
        d_st, d_bd = renter.rpc("fn_reply_support_ticket", {
            "p_ticket_id": ticket_id, "p_body": "رد غريب"})
        if d_st == 200:
            return "FAIL (app)", "other user replied to support ticket"
        denied = ("rejected",
                  f"other-user reply {d_st} {err_text(d_bd)[:100]}")
        # Matrix allows support/admin. Try support first, then admin,
        # and report each honestly.
        s_st, s_bd = support.rpc("fn_reply_support_ticket", {
            "p_ticket_id": ticket_id,
            "p_body": f"{RUN_TAG} رد موظف الدعم"})
        support_ok = s_st == 200
        a_st, a_bd = (None, None)
        if not support_ok:
            a_st, a_bd = admin.rpc("fn_reply_support_ticket", {
                "p_ticket_id": ticket_id,
                "p_body": f"{RUN_TAG} رد الإدارة"})
        admin_ok = a_st == 200
        _, thread = buyer.rpc("fn_support_ticket_thread",
                              {"p_ticket_id": ticket_id})
        ticket = (thread or {}).get("ticket") or {} \
            if isinstance(thread, dict) else {}
        replies = (thread or {}).get("replies") or [] \
            if isinstance(thread, dict) else []
        # Cleanup: owner closes the tagged ticket.
        buyer.rpc("fn_close_support_ticket",
                  {"p_ticket_id": ticket_id})
        note = (f"ticket seeded; support reply {s_st} "
                f"{err_text(s_bd)[:100] if not support_ok else 'ok'}; "
                f"admin reply {a_st}; thread status="
                f"{ticket.get('status')} replies={len(replies)}; "
                "ticket closed after read-back")
        if support_ok and ticket.get("status") == "answered" \
                and replies:
            return self.verdict(row, ("ok", note), denied)
        if admin_ok and replies:
            # Admin path works, support-staff path does not: the
            # matrix names support as an allowed actor.
            return "FAIL (backend)", (
                f"allowed: {note} | denied: {denied[1]} — support "
                "staff cannot reply (fn_reply_support_ticket admits "
                "ticket owner or admin only) "
                "[allowed_outcome=rejected denied_outcome=rejected]")
        return self.verdict(
            row, ("rejected", note), denied)

    def api_33(self, row):  # staff grant by finance (denied)
        buyer = self.client("buyer")
        if not buyer:
            return "NOT TESTED", "buyer login failed"
        return self._guard_only(
            row, "finance",
            lambda a: self._rpc_attempt(
                a, "fn_staff_grant",
                {"p_user_id": buyer.uid, "p_role": "admin",
                 "p_service": ""}),
            "finance granting admin role")

    def api_34(self, row):  # own staff roles read; others not exposed
        finance, buyer = self.client("finance"), self.client("buyer")
        if not finance or not buyer:
            return "NOT TESTED", "actors missing"
        status, body = finance.rpc("fn_my_staff_roles", {})
        own_ok = status == 200
        b_status, b_body = buyer.rpc("fn_my_staff_roles", {})
        buyer_roles = b_body if isinstance(b_body, list) else []
        leaked = bool(buyer_roles)
        denied = ("ok", f"plain buyer got staff roles {buyer_roles}") if leaked \
            else ("rejected", f"buyer staff roles empty ({b_status})")
        return self.verdict(row, ("ok" if own_ok else "tool",
                                  f"finance fn_my_staff_roles {status}"),
                            denied)

    def api_35(self, row):  # featured by plain seller without premium
        listing = self.seed_listing()
        if not listing:
            return "NOT TESTED", "seed listing missing"
        return self._guard_only(
            row, "seller",
            lambda a: self._update_attempt(
                a, "listings", listing["id"],
                {"featured_until": "2099-01-01T00:00:00Z"}),
            "plain seller featuring own listing without premium")

    def api_36(self, row):  # review after deposit_paid; early/third denied
        chain = self._advance_txn_verified()
        buyer, renter, lawyer = (self.client("buyer"),
                                 self.client("renter"),
                                 self.client("lawyer"))
        if not chain or not buyer or not renter or not lawyer:
            return "NOT TESTED", (f"money chain seed failed: "
                                  f"{self.seed.get('money_error')}")
        deal_id = chain["deal"]["id"]
        stage = self._deal_stage(buyer, deal_id)
        if stage not in ("deposit_paid", "contract_generated"):
            return "NOT TESTED", (f"deal stage={stage}; review needs "
                                  "deposit_paid")
        # Before completion: main seed deal is still browsing.
        denied_notes = []
        main_deal = self.seed_conversation_deal()
        if main_deal:
            e_st, e_bd = buyer.insert("lawyer_reviews", {
                "lawyer_id": lawyer.uid, "deal_id": main_deal["id"],
                "reviewer_id": buyer.uid, "rating": 5,
                "comment": f"{RUN_TAG} تقييم مبكر"})
            if e_st in (200, 201) and e_bd:
                return "FAIL (app)", ("review accepted before deal "
                                      "reached deposit_paid")
            denied_notes.append(
                f"early review {e_st} {err_text(e_bd)[:80]}")
        # Third party on the completed-enough deal.
        t_st, t_bd = renter.insert("lawyer_reviews", {
            "lawyer_id": lawyer.uid, "deal_id": deal_id,
            "reviewer_id": renter.uid, "rating": 5,
            "comment": f"{RUN_TAG} تقييم طرف ثالث"})
        if t_st in (200, 201) and t_bd:
            return "FAIL (app)", "third party reviewed the deal lawyer"
        denied_notes.append(
            f"third-party review {t_st} {err_text(t_bd)[:80]}")
        denied = ("rejected", "; ".join(denied_notes))
        st, bd = buyer.insert("lawyer_reviews", {
            "lawyer_id": lawyer.uid, "deal_id": deal_id,
            "reviewer_id": buyer.uid, "rating": 5,
            "comment": f"{RUN_TAG} تقييم بعد العربون"})
        rowdata = bd[0] if isinstance(bd, list) and bd else \
            bd if isinstance(bd, dict) else None
        if (st not in (200, 201) or not rowdata) \
                and "duplicate" in err_text(bd).lower():
            _, rows = buyer.get(
                "lawyer_reviews",
                f"deal_id=eq.{deal_id}&reviewer_id=eq.{buyer.uid}"
                "&select=id&limit=1")
            rowdata = rows[0] if isinstance(rows, list) and rows \
                else None
            st = 200 if rowdata else st
        if st not in (200, 201) or not rowdata:
            kind = "rejected" if rejected(st, bd) else "tool"
            return self.verdict(
                row, (kind, f"party review {st} {err_text(bd)}"),
                denied)
        _, rows = buyer.get(
            "lawyer_reviews",
            f"id=eq.{rowdata['id']}&select=id,rating,reviewer_id")
        read = rows[0] if isinstance(rows, list) and rows else {}
        # One review per party/lawyer/deal: a second must be refused.
        d2_st, d2_bd = buyer.insert("lawyer_reviews", {
            "lawyer_id": lawyer.uid, "deal_id": deal_id,
            "reviewer_id": buyer.uid, "rating": 4,
            "comment": f"{RUN_TAG} تقييم مكرر"})
        duplicate_blocked = not (d2_st in (200, 201) and d2_bd)
        ok = read.get("rating") == 5 \
            and read.get("reviewer_id") == buyer.uid \
            and duplicate_blocked
        if not duplicate_blocked:
            return "FAIL (app)", "second review by same party accepted"
        return self.verdict(
            row, ("ok" if ok else "tool",
                  f"party review at stage={stage} read back "
                  f"rating={read.get('rating')}; duplicate review "
                  f"refused {d2_st}"),
            denied)

    def api_37(self, row):  # premium decision notification to requester
        lawyer = self.client("lawyer")
        if not lawyer or not self._premium_decide():
            return "NOT TESTED", (f"premium seed failed: "
                                  f"{self.seed.get('premium_error')}")
        if not self.seed.get("premium_admin_approve", (0, False))[1]:
            return "NOT TESTED", "premium decision was not taken"
        _, notes = lawyer.get(
            "app_notifications",
            f"user_id=eq.{lawyer.uid}"
            "&select=id,type,title,created_at"
            "&order=created_at.desc&limit=200")
        notes = notes if isinstance(notes, list) else []
        before = self.seed.get("premium_notes_before") or set()
        fresh = [n for n in notes if n.get("id") not in before]
        decision_notes = [
            n for n in fresh
            if "premium" in str(n.get("type", "")).lower()
            or "اشتراك" in str(n.get("title", ""))
            or "بريميوم" in str(n.get("title", ""))]
        if decision_notes:
            return "PASS", (
                f"requester notified of premium decision: "
                f"{len(decision_notes)} new notification(s), "
                f"title={decision_notes[0].get('title')!r} "
                "[allowed_outcome=ok denied_outcome=na]")
        return "FAIL (app)", (
            "premium request approved by admin but NO decision "
            f"notification reached the requester (new notifications "
            f"since decision={len(fresh)}, none about the premium "
            "decision) — known server gap confirmed "
            "[allowed_outcome=rejected denied_outcome=na]")



def _role_matches(role, profile, staff_roles):
    """Verify the tagged account's real DB role. Profile columns are the
    app's own (rowToProfile, dataService.ts:5869: account_type/is_admin/
    is_lawyer/status); staff roles come from fn_my_staff_roles (:8936)."""
    if not profile:
        return False, "no profiles row readable for own uid"
    if role == "admin":
        return bool(profile.get("is_admin")), f"is_admin={profile.get('is_admin')}"
    if role == "lawyer":
        return bool(profile.get("is_lawyer")), f"is_lawyer={profile.get('is_lawyer')}"
    if role == "office":
        return profile.get("account_type") in ("office", "company"), \
            f"account_type={profile.get('account_type')}"
    if role == "finance":
        # No 'finance' staff role exists: PlatformStaffRole is
        # admin|verifier|auditor|support (types.ts:832), and verifier is
        # the financial verifier (i18n.ts:2489, admin/index.tsx:310).
        # The tagged finance account correctly holds 'verifier'
        # (qa-one-day #3); the plan's expectation was wrong.
        return "verifier" in staff_roles, f"staff_roles={staff_roles}"
    if role == "support":
        return role in staff_roles, f"staff_roles={staff_roles}"
    # seller/buyer/renter: plain accounts — must exist and not be admin.
    return not profile.get("is_admin"), \
        f"account_type={profile.get('account_type')} is_admin={profile.get('is_admin')}"


def preflight(cleanup=False):
    """Fail-fast gate for qa-one-day.sh. Returns (exit_code, result_dict).

    CLI:  python3 qa/run_api_matrix.py --preflight
          python3 qa/seed_one_day.py --preflight   (also writes seed env)
    Shell: run before Maestro/API matrix; non-zero exit = stop the run.

    Checks, staging only: every tagged role logs in and its real DB role
    matches; a tagged listing/conversation/deal are seeded with non-empty
    ids, read back from the DB, and their relations verified. Writes
    $AQARI_QA_BASE/api-matrix/preflight.json and prints the same JSON.
    Outside staging nothing is sent: status NOT TESTED, exit 2.
    """
    result = {"phase": "preflight", "run_tag": RUN_TAG,
              "environment": "staging (تجريبي — لا يثبت الإنتاج)",
              "status": "NOT TESTED", "sent": False,
              "roles": {}, "seed": {}, "failures": []}
    ok, reason = staging_ok()
    if not ok:
        result["failures"].append(f"staging guard: {reason}")
        _write_preflight(result)
        return 2, result
    result["sent"] = True
    rows = list(csv.DictReader(open(MATRIX, encoding="utf-8")))
    matrix = Matrix(rows)
    for role in ROLES:
        client = matrix.client(role)
        if not client:
            result["roles"][role] = {"login": False}
            result["failures"].append(f"{role}: login failed")
            continue
        _, prof_rows = client.get(
            "profiles",
            f"id=eq.{client.uid}"
            "&select=id,account_type,is_admin,is_lawyer,status")
        profile = prof_rows[0] if isinstance(prof_rows, list) and prof_rows else None
        _, staff = client.rpc("fn_my_staff_roles", {})
        staff_roles = [r.get("role") if isinstance(r, dict) else r
                       for r in staff] if isinstance(staff, list) else []
        matches, detail = _role_matches(role, profile, staff_roles)
        result["roles"][role] = {
            "login": True, "uid_present": bool(client.uid),
            "profile_found": bool(profile),
            "account_type": (profile or {}).get("account_type"),
            "is_admin": (profile or {}).get("is_admin"),
            "is_lawyer": (profile or {}).get("is_lawyer"),
            "staff_roles": staff_roles,
            "role_matches": matches, "detail": detail}
        if not matches:
            result["failures"].append(f"{role}: role mismatch ({detail})")
    deal = matrix.seed_conversation_deal()
    listing = matrix.seed.get("listing") or {}
    conv = matrix.seed.get("conversation") or {}
    seller, buyer = matrix.client("seller"), matrix.client("buyer")
    seed_ids = {"listing_id": listing.get("id") or "",
                "conversation_id": conv.get("id") or "",
                "deal_id": (deal or {}).get("id") or "",
                "listing_title": listing.get("title") or ""}
    seed_ids.update(matrix.maestro_env())
    result["seed"] = dict(seed_ids)
    for key, value in seed_ids.items():
        if not value:
            result["failures"].append(
                f"seed {key} empty "
                f"({matrix.seed.get('listing_error') or matrix.seed.get('deal_error') or 'no detail'})")
    if all(seed_ids.values()) and seller and buyer:
        checks = {}
        _, lrows = seller.get(
            "listings",
            f"id=eq.{seed_ids['listing_id']}&select={LISTING_RETURN_COLUMNS}")
        checks["listing_readback_owner"] = bool(lrows) and \
            lrows[0].get("owner_id") == seller.uid
        checks["listing_active_title"] = bool(lrows) and \
            lrows[0].get("status") == "active" and \
            bool(lrows[0].get("title")) and \
            lrows[0].get("title") == seed_ids["listing_title"]
        _, crows = buyer.get(
            "conversations",
            f"id=eq.{seed_ids['conversation_id']}"
            "&select=id,listing_id,buyer_id,seller_id,deal_id")
        crow = crows[0] if isinstance(crows, list) and crows else {}
        checks["conversation_relations"] = (
            crow.get("listing_id") == seed_ids["listing_id"]
            and crow.get("buyer_id") == buyer.uid
            and crow.get("seller_id") == seller.uid
            and crow.get("deal_id") == seed_ids["deal_id"])
        _, drows = buyer.get(
            "deals",
            f"id=eq.{seed_ids['deal_id']}"
            "&select=id,listing_id,buyer_id,seller_id,stage")
        drow = drows[0] if isinstance(drows, list) and drows else {}
        checks["deal_relations"] = (
            drow.get("listing_id") == seed_ids["listing_id"]
            and drow.get("buyer_id") == buyer.uid
            and drow.get("seller_id") == seller.uid
            and bool(drow.get("stage")))
        result["seed"]["checks"] = checks
        for name, passed in checks.items():
            if not passed:
                result["failures"].append(f"seed check failed: {name}")
    # ---- board proofs (ChatGPT+Claude agreed, qa-one-day #3) ----
    board = {}
    finance = matrix.client("finance")
    if finance and buyer:
        st, body = finance.rpc("fn_my_staff_roles", {})
        roles = [r.get("role") if isinstance(r, dict) else r
                 for r in body] if isinstance(body, list) else []
        board["verifier_allowed_staff_roles"] = st == 200 and "verifier" in roles
        # API-33 recheck: verifier granting admin must be rejected by the
        # guard itself, not by an enum/payload error (empty PASS in #2).
        st, body = finance.rpc("fn_staff_grant", {
            "p_user_id": buyer.uid, "p_role": "admin", "p_service": ""})
        code = str(body.get("code") or "") if isinstance(body, dict) else ""
        board["verifier_denied_staff_grant"] = rejected(st, body)
        board["verifier_denied_staff_grant_detail"] = f"{st} code={code} {err_text(body)}"
        board["api33_recheck_not_enum_error"] = (
            rejected(st, body) and code not in ("22P02", "42883", "PGRST202")
            and "enum" not in err_text(body).lower())
    else:
        board["verifier_allowed_staff_roles"] = False
        board["verifier_denied_staff_grant"] = False
        board["api33_recheck_not_enum_error"] = False
    board["seed_draft_first"] = matrix.seed.get("listing_draft_status") == "draft"
    board["seed_agreement_signed"] = bool(matrix.seed.get("agreement_id"))
    if seed_ids.get("listing_id") and buyer:
        _, brows = buyer.get(
            "listings",
            f"id=eq.{seed_ids['listing_id']}&select={LISTING_RETURN_COLUMNS}")
        board["buyer_reads_active_listing"] = bool(brows) and \
            brows[0].get("status") == "active"
        _, arows = seller.get(
            "exclusive_listing_agreements",
            f"listing_id=eq.{seed_ids['listing_id']}&select=id,listing_id,seller_id")
        board["agreement_readback"] = bool(arows) and \
            arows[0].get("seller_id") == seller.uid
    # Negative controls on a fresh tagged draft (no agreement):
    if seller and buyer:
        st, body = seller.insert("listings", {
            "owner_id": seller.uid, "title": f"{RUN_TAG} مسودة ضابطة",
            "price": 1000, "currency": "SDG", "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "bedrooms": 1, "bathrooms": 1,
            "area_sqm": 50, "condition": "good",
            "images": [PLACEHOLDER_IMAGE], "cover_image": PLACEHOLDER_IMAGE})
        drow = (body[0] if isinstance(body, list) and body else
                body if isinstance(body, dict) else {})
        draft_id = drow.get("id")
        board["negative_draft_created"] = bool(draft_id) and drow.get("status") == "draft"
        if draft_id:
            cst, cbody = buyer.insert("conversations", {
                "listing_id": draft_id, "buyer_id": buyer.uid,
                "seller_id": seller.uid})
            board["negative_conversation_on_draft_rejected"] = rejected(cst, cbody)
            board["negative_conversation_detail"] = f"{cst} {err_text(cbody)}"
            ust, ubody = seller.update(
                "listings", f"id=eq.{draft_id}",
                {"status": "active", "closed_reason": None})
            urow = (ubody[0] if isinstance(ubody, list) and ubody else None)
            _, vrows = seller.get(
                "listings", f"id=eq.{draft_id}&select={LISTING_RETURN_COLUMNS}")
            still_draft = bool(vrows) and vrows[0].get("status") == "draft"
            board["negative_activation_without_agreement_rejected"] = (
                still_draft and not (urow and urow.get("status") == "active"))
            board["negative_activation_detail"] = f"{ust} {err_text(ubody)} still_draft={still_draft}"
            dst, dbody = seller.delete("listings", f"id=eq.{draft_id}")
            _, grows = seller.get(
                "listings", f"id=eq.{draft_id}&select={LISTING_RETURN_COLUMNS}")
            board["negative_draft_cleanup"] = not grows
            board["negative_draft_cleanup_detail"] = f"delete {dst} {err_text(dbody)}"
    result["board_proofs"] = board
    for name, passed in board.items():
        if name.endswith("_detail"):
            continue
        if not passed:
            result["failures"].append(f"board proof failed: {name}")
    if cleanup:
        # preflight-only: remove this run's tagged seed, verify zero left.
        removed = {}
        if seed_ids.get("conversation_id") and buyer:
            removed["conversation"] = buyer.delete(
                "conversations", f"id=eq.{seed_ids['conversation_id']}")[0]
        if seed_ids.get("deal_id") and buyer:
            removed["deal"] = buyer.delete(
                "deals", f"id=eq.{seed_ids['deal_id']}")[0]
        if matrix.seed.get("agreement_id") and seller:
            removed["agreement"] = seller.delete(
                "exclusive_listing_agreements",
                f"id=eq.{matrix.seed['agreement_id']}")[0]
        if seed_ids.get("listing_id") and seller:
            removed["listing"] = seller.delete(
                "listings", f"id=eq.{seed_ids['listing_id']}")[0]
        left = {}
        if seed_ids.get("listing_id") and seller:
            _, r = seller.get("listings", f"id=eq.{seed_ids['listing_id']}&select=id")
            left["listing"] = len(r) if isinstance(r, list) else -1
        if seed_ids.get("conversation_id") and buyer:
            _, r = buyer.get("conversations", f"id=eq.{seed_ids['conversation_id']}&select=id")
            left["conversation"] = len(r) if isinstance(r, list) else -1
        if seed_ids.get("deal_id") and buyer:
            _, r = buyer.get("deals", f"id=eq.{seed_ids['deal_id']}&select=id")
            left["deal"] = len(r) if isinstance(r, list) else -1
        result["cleanup"] = {"delete_status": removed, "remaining": left}
        if any(v != 0 for v in left.values()):
            result["failures"].append(f"tagged cleanup incomplete: remaining={left}")
    result["status"] = "PASS" if not result["failures"] else "FAIL"
    _write_preflight(result)
    return (0 if result["status"] == "PASS" else 1), result


def _write_preflight(result):
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "preflight.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False), flush=True)


def main():
    if "--preflight" in sys.argv[1:] or "--preflight-only" in sys.argv[1:]:
        code, _ = preflight(cleanup="--preflight-only" in sys.argv[1:])
        return code
    rows = list(csv.DictReader(open(MATRIX, encoding="utf-8")))
    assert len(rows) == 37, f"matrix rows={len(rows)}"
    # Rerun filter (Ahmed: confirmed PASS is never repeated). When
    # qa/api-rerun.txt exists (or QA_API_ONLY is set), only the
    # listed undecided operations run; delete the file to return to
    # the full 37.
    only = [x.strip() for x in
            os.environ.get("QA_API_ONLY", "").split(",") if x.strip()]
    rerun_file = Path(__file__).parent / "api-rerun.txt"
    if not only and rerun_file.exists():
        only = [line.split("#")[0].strip() for line in
                rerun_file.read_text(encoding="utf-8").splitlines()]
        only = [x for x in only if x]
    if only:
        rows = [r for r in rows if r["id"] in only]
        print(f"api-matrix rerun filter: {[r['id'] for r in rows]}")
    ok, reason = staging_ok()
    matrix = Matrix(rows)
    matrix.rerun_only = bool(only)
    if not ok:
        for row in rows:
            matrix.record(row, "NOT TESTED", f"staging guard: {reason}")
        print(f"api-matrix guard: {len(rows)}/{len(rows)} "
              f"NOT TESTED ({reason})")
        return 0
    matrix.run()
    counts = {s: sum(r["status"] == s for r in matrix.results)
              for s in ("PASS", "FAIL (app)", "FAIL (backend)", "FAIL (tool)", "FAIL (plan)", "NOT TESTED")}
    print(f"api-matrix done: {counts} run_tag={RUN_TAG}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
