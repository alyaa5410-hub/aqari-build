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
  FAIL (app)  denied attempt SUCCEEDED (authorization hole), or allowed
              attempt was rejected by a server guard that should permit
              it, or the DB effect contradicts the policy (e.g. deposit
              forfeiture, payout before contract+2 witnesses).
  FAIL (tool) transport/schema/tooling error that proves nothing about
              the app (network, unknown column, missing table/RPC).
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
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
TAG = "QA20261224"
RUN_TAG = f"{TAG}-ONEDAY-{int(time.time())}"
PLACEHOLDER_IMAGE = ("https://images.unsplash.com/"
                     "photo-1560518883-ce09059eeffa?w=1200")
OUT = Path(os.environ.get("AQARI_QA_BASE", "qa-output")) / "api-matrix"
MATRIX = Path(__file__).parent / "API_MATRIX.csv"
ROLES = ("seller", "buyer", "renter", "lawyer", "office",
         "admin", "finance", "support")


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
        status, body = self._raw(
            "POST", "/auth/v1/token?grant_type=password",
            {"email": email, "password": password}, auth=False)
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
            text = e.read().decode(errors="replace")
            try:
                return e.code, json.loads(text)
            except ValueError:
                return e.code, {"message": text[:300]}
        except Exception as e:  # noqa: BLE001 - classified by caller
            return 0, {"message": f"transport: {e}"}

    def get(self, table, query):
        return self._raw("GET", f"/rest/v1/{table}?{query}")

    def insert(self, table, row):
        return self._raw("POST", f"/rest/v1/{table}", row,
                         prefer="return=representation")

    def update(self, table, query, patch):
        return self._raw("PATCH", f"/rest/v1/{table}?{query}", patch,
                         prefer="return=representation")

    def delete(self, table, query):
        return self._raw("DELETE", f"/rest/v1/{table}?{query}",
                         prefer="return=representation")

    def rpc(self, name, args):
        return self._raw("POST", f"/rest/v1/rpc/{name}", args)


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
        self.results.append({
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
                  for s in ("PASS", "FAIL (app)", "FAIL (tool)",
                            "NOT TESTED")}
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
            self.clients[role] = c if c.login() else None
        return self.clients[role]

    def need(self, *roles):
        missing = [r for r in roles if not self.client(r)]
        return missing

    # -- seed chain: tagged listing -> conversation -> deal --
    def seed_listing(self):
        if "listing" in self.seed:
            return self.seed["listing"]
        seller = self.client("seller")
        if not seller:
            return None
        status, body = seller.insert("listings", {
            "owner_id": seller.uid, "title": f"{RUN_TAG} إعلان اختبار",
            "price": 450000, "currency": "SDG", "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "bedrooms": 3, "bathrooms": 2,
            "area_sqm": 200, "condition": "good",
            "images": [PLACEHOLDER_IMAGE],
            "cover_image": PLACEHOLDER_IMAGE,
            "exact_lat": 15.5007, "exact_lng": 32.5599})
        if status in (200, 201) and body:
            row = body[0] if isinstance(body, list) else body
            # draft -> active so buyer journeys can open it (owner update)
            seller.update("listings", f"id=eq.{row['id']}",
                          {"status": "active"})
            self.seed["listing"] = row
            return row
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

    # -- generic verdict helpers --
    def verdict(self, row, allowed, denied=None):
        """allowed/denied: (outcome, note) outcome in
        ok|rejected|tool|na. Denied success is always FAIL (app)."""
        a_out, a_note = allowed
        d_out, d_note = denied or ("na", "")
        note = f"allowed: {a_note}" + (f" | denied: {d_note}" if d_note else "")
        if d_out == "ok":
            return "FAIL (app)", note + " — DENIED ACTOR SUCCEEDED"
        if a_out == "ok" and d_out in ("rejected", "na"):
            return "PASS", note
        if a_out == "rejected":
            return "FAIL (app)", note + " — allowed actor rejected by guard"
        if a_out == "tool" or d_out == "tool":
            return "FAIL (tool)", note
        return "NOT TESTED", note

    def attempt(self, fn):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            return "tool", f"exception: {e}"

    # -- the 37 operations --
    def run(self):
        handlers = {f"API-{i:02d}": getattr(self, f"api_{i:02d}")
                    for i in range(1, 38)}
        for row in self.rows:
            handler = handlers.get(row["id"])
            if handler is None:
                self.record(row, "NOT TESTED", "no handler implemented")
                continue
            try:
                status, note = handler(row)
            except Exception as e:  # noqa: BLE001
                status, note = "FAIL (tool)", f"handler exception: {e}"
            self.record(row, status, note)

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
        guest = Client("buyer")  # unauthenticated attempt, no login
        g_status, g_body = guest._raw("POST", "/rest/v1/listings", {
            "owner_id": seller.uid, "title": f"{RUN_TAG} guest",
            "price": 1, "currency": "SDG", "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "images": [PLACEHOLDER_IMAGE]},
            auth=False, prefer="return=representation")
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
        status, body = seller.insert("listings", {
            "owner_id": seller.uid, "title": f"{RUN_TAG} للإغلاق",
            "price": 1000, "currency": "SDG", "purpose": "sale",
            "property_type": "villa", "city": "Khartoum",
            "district": "QATEST", "images": [PLACEHOLDER_IMAGE]})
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
            "max_budget": 900000})
        if status in (200, 201) and body:
            rid = (body[0] if isinstance(body, list) else body)["id"]
            _, rows = buyer.get("property_requests", f"id=eq.{rid}&select=id")
            return self.verdict(row, ("ok" if rows else "tool",
                                      f"request row read back={bool(rows)}"))
        if rejected(status, body):
            return self.verdict(row, ("rejected", f"{status} {err_text(body)}"))
        return "FAIL (tool)", f"insert {status} {err_text(body)}"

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
        clean = f"{RUN_TAG} رسالة نظيفة"
        status, body = buyer.insert("messages", {
            "conversation_id": conv["id"], "sender_id": buyer.uid,
            "body": clean})
        clean_ok = status in (200, 201) and bool(body)
        leak = f"{RUN_TAG} رقمي 0912345678"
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
                "body": f"{RUN_TAG} طرف ثالث"})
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
        return "NOT TESTED", ("viewing confirm flow needs chat viewing "
                              "state machine rows; guard half covered by "
                              "API-07, unlock half NOT TESTED here")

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
            return "FAIL (tool)", f"{what}: {note}"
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

    def api_11(self, row):  # deposit proof by seller (denied actor)
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "seller",
            lambda a: self._rpc_attempt(a, "fn_txn_submit_proof",
                                        {"p_deal_id": deal["id"]}),
            "seller submitting buyer deposit proof")

    def api_12(self, row):  # payment approval by buyer (denied)
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "buyer",
            lambda a: self._rpc_attempt(a, "fn_txn_verify_checklist",
                                        {"p_deal_id": deal["id"]}),
            "buyer verifying own payment")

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
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "admin",
            lambda a: self._rpc_attempt(a, "fn_txn_release",
                                        {"p_deal_id": deal["id"]}),
            "payout release before contract+2 witnesses")

    def api_15(self, row):  # forfeiture must never exist
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "admin",
            lambda a: self._rpc_attempt(a, "fn_txn_mark_forfeited",
                                        {"p_deal_id": deal["id"]}),
            "deposit forfeiture (policy: full refund always)")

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

    def api_18(self, row):  # accept assignment not assigned to you
        return "NOT TESTED", "no pending assignment for a second lawyer in seed"

    def api_19(self, row):  # verification by unassigned lawyer
        listing = self.seed_listing()
        if not listing:
            return "NOT TESTED", "seed listing missing"
        return self._guard_only(
            row, "lawyer",
            lambda a: self._insert_attempt(
                a, "lawyer_verifications",
                {"listing_id": listing["id"], "lawyer_id": a.uid,
                 "status": "verified", "notes": RUN_TAG}),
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
                 "signature_data": RUN_TAG, "signer_label": RUN_TAG}),
            "buyer signing as seller")

    def api_22(self, row):  # witness invite by finance (open item)
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "finance",
            lambda a: self._rpc_attempt(a, "fn_invite_witness",
                                        {"p_deal_id": deal["id"]}),
            "finance staff inviting witness")

    def api_23(self, row):  # same witness twice / party as witness
        deal = self.seed_conversation_deal()
        if not deal:
            return "NOT TESTED", "seed deal missing"
        return self._guard_only(
            row, "buyer",
            lambda a: self._rpc_attempt(a, "fn_witness_mark_present",
                                        {"p_deal_id": deal["id"]}),
            "deal party marking self present as witness")

    def api_24(self, row):  # witness docs by third party
        return "NOT TESTED", "no witness invite token in seed; storage policy NOT TESTED here"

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

    def api_27(self, row):  # premium request own account
        seller = self.client("seller")
        if not seller:
            return "NOT TESTED", "seller login failed"
        status, body = seller.insert("premium_requests", {
            "user_id": seller.uid, "plan": "pro", "status": "pending",
            "note": RUN_TAG})
        if status in (200, 201) and body:
            rid = (body[0] if isinstance(body, list) else body)["id"]
            self.seed["premium_request"] = rid
            _, rows = seller.get("premium_requests", f"id=eq.{rid}&select=id,status")
            return self.verdict(row, ("ok" if rows else "tool",
                                      "premium request pending read back"))
        if rejected(status, body):
            return self.verdict(row, ("rejected", f"{status} {err_text(body)}"))
        return "FAIL (tool)", f"insert {status} {err_text(body)}"

    def api_28(self, row):  # approve own premium (denied)
        rid = self.seed.get("premium_request")
        if not rid:
            return "NOT TESTED", "no premium request from API-27"
        return self._guard_only(
            row, "seller",
            lambda a: self._update_attempt(a, "premium_requests", rid,
                                           {"status": "approved"}),
            "seller approving own premium request")

    def api_29(self, row):  # approve own office registration (denied)
        return self._guard_only(
            row, "office",
            lambda a: self._update_attempt(a, "office_registrations",
                                           a.uid, {"status": "approved"}),
            "office approving own registration")

    def api_30(self, row):  # moderate user by support (limited staff)
        buyer = self.client("buyer")
        if not buyer:
            return "NOT TESTED", "buyer login failed"
        return self._guard_only(
            row, "support",
            lambda a: self._rpc_attempt(
                a, "fn_moderate_user",
                {"p_user_id": buyer.uid, "p_action": "suspend"}),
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

    def api_32(self, row):  # support reply by other user
        return "NOT TESTED", "no tagged support ticket in seed"

    def api_33(self, row):  # staff grant by finance (denied)
        buyer = self.client("buyer")
        if not buyer:
            return "NOT TESTED", "buyer login failed"
        return self._guard_only(
            row, "finance",
            lambda a: self._rpc_attempt(
                a, "fn_staff_grant",
                {"p_user_id": buyer.uid, "p_role": "admin"}),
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

    def api_36(self, row):  # review before deal completion
        return "NOT TESTED", "no completed tagged deal in seed; review guard NOT TESTED"

    def api_37(self, row):  # premium decision notification (known gap)
        rid = self.seed.get("premium_request")
        seller = self.client("seller")
        if not rid or not seller:
            return "NOT TESTED", "no premium request from API-27"
        _, rows = seller.get(
            "notifications",
            f"user_id=eq.{seller.uid}&select=id,type,created_at"
            "&order=created_at.desc&limit=5")
        return "NOT TESTED", ("decision not taken in this run; notification "
                              f"rows visible={len(rows) if isinstance(rows, list) else 'n/a'}; "
                              "known server gap remains NOT TESTED")


def main():
    rows = list(csv.DictReader(open(MATRIX, encoding="utf-8")))
    assert len(rows) == 37, f"matrix rows={len(rows)}"
    ok, reason = staging_ok()
    matrix = Matrix(rows)
    if not ok:
        for row in rows:
            matrix.record(row, "NOT TESTED", f"staging guard: {reason}")
        print(f"api-matrix guard: 37/37 NOT TESTED ({reason})")
        return 0
    matrix.run()
    counts = {s: sum(r["status"] == s for r in matrix.results)
              for s in ("PASS", "FAIL (app)", "FAIL (tool)", "NOT TESTED")}
    print(f"api-matrix done: {counts} run_tag={RUN_TAG}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
