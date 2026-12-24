#!/usr/bin/env python3
"""Route-seeded button crawler, expanded for all Aqari roles/screens.

Per role: open each seed route by deeplink, scroll-discover clickable
nodes (up to AQARI_QA_SCROLLS swipes), tap every visible enabled clickable
node once, screenshot on FAIL (+ one seed shot per route), then re-open the
seed route (Back is unreliable across tabs/drawers/modals).

  PASS       tapped inside com.aqari.app; app alive, foreground Aqari,
             screen responded
  FAIL (app) tapped; process dead / crash dialog / error screen / no
             observable response (screenshot kept)
  FAIL (tool) crawler left the app, foreground unknown, or element not
             re-locatable; app relaunched, nothing tapped outside.
             (Run #1 blamed all of these on the app: 454 false FAIL.)
  NOT TESTED denylisted label (qa_lib.DENY), per-route cap overflow, or a
             parameterized route whose tagged id was not provided

Parameterized routes take ids from env (tagged test data only):
  QA_LISTING_ID QA_DEAL_ID QA_CONVERSATION_ID QA_OFFICE_ID QA_LAWYER_ID
  QA_CONTRACT_DEAL_ID QA_DOC_ID QA_WITNESS_TOKEN
In the mock phase the built-in mock ids (l1/office_1/user_roya) are used.

Env: AQARI_QA_BASE, AQARI_QA_TAG (e.g. staging-buyer), AQARI_QA_ROLE,
AQARI_QA_ROUTES (comma override), AQARI_QA_MAX_TAPS_PER_ROUTE (80),
AQARI_QA_SCROLLS (3).
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from qa_lib import (BASE, DENY, PKG, Recorder, app_alive,
                    classify_outcome, deeplink, ensure_in_app,
                    foreground_pkg, hierarchy, label_of, launch,
                    node_identity, relocate, screen_signature, screen_texts,
                    screenshot, shell, swipe_up, tap_node, is_dev_node,
                    wait_signature_change, diagnostic_note)

TAG = os.environ.get("AQARI_QA_TAG", "mock")
ROLE = os.environ.get("AQARI_QA_ROLE", "buyer")
MAX_PER_ROUTE = int(os.environ.get("AQARI_QA_MAX_TAPS_PER_ROUTE", "80"))
SCROLLS = int(os.environ.get("AQARI_QA_SCROLLS", "3"))
OUT = BASE / TAG

# Screens every signed-in role can open (54-screen inventory, COVERAGE.md).
COMMON = [
    "", "search", "favorites", "profile", "add-listing", "my-listings",
    "deals", "notifications", "settings", "support", "premium",
    "request-property", "offices", "lawyers", "deal-guide", "browse-map",
    "legal/terms", "legal/privacy", "account-setup", "account-restricted",
    "agreement", "report", "location-picker",
]
ROLE_EXTRA = {
    "guest": ["auth/sign-in", "auth/sign-up", "auth/forgot-password",
              "onboarding"],
    "seller": [],
    "buyer": [],
    "renter": [],
    "lawyer": ["lawyer/dashboard", "lawyer/apply"],
    "office": ["office-tools"],
    "admin": ["admin", "staff/whatsapp", "office-tools",
              "lawyer/dashboard"],
    "finance": ["admin"],
    "support": ["admin", "staff/whatsapp"],
}
# route template -> env var holding the tagged id (mock default in mock tag)
PARAM = [
    ("listing/{id}", "QA_LISTING_ID", "l1"),
    ("edit-listing/{id}", "QA_LISTING_ID", "l1"),
    ("listing/documents/{id}", "QA_LISTING_ID", "l1"),
    ("office/{id}", "QA_OFFICE_ID", "office_1"),
    ("lawyer/{id}", "QA_LAWYER_ID", "user_roya"),
    ("chat/{id}", "QA_CONVERSATION_ID", None),
    ("deal/{id}", "QA_DEAL_ID", None),
    ("deal/meeting/{id}", "QA_DEAL_ID", None),
    ("deal/payments/{id}", "QA_DEAL_ID", None),
    ("deal/video/{id}", "QA_DEAL_ID", None),
    ("offer/{id}", "QA_DEAL_ID", None),
    ("contract/{id}", "QA_CONTRACT_DEAL_ID", None),
    ("lawyer-review/{id}", "QA_DEAL_ID", None),
    ("lawyer/assign/{id}", "QA_DEAL_ID", None),
    ("lawyer/verify/{id}", "QA_DEAL_ID", None),
    ("review/{id}", "QA_DEAL_ID", None),
    ("document/{id}", "QA_DOC_ID", None),
    ("witness/{id}", "QA_WITNESS_TOKEN", None),
    ("auth/verify-otp", None, ""),      # no-param auth screens
    ("auth/reset-password", None, ""),
    ("auth/confirm", None, ""),
    ("auth/callback", None, ""),
]


def resolve_tagged_ids(role):
    """Staging: find QA20261224 listing/deal/conversation/office/lawyer/
    document ids by tag via REST as the derived role account, so param
    routes are pressed instead of NOT TESTED for missing secret ids.
    Env-provided ids always win; failures leave routes NOT TESTED."""
    if os.environ.get("QA_ENV_NAME", "") != "staging":
        return
    url = os.environ.get("QA_SUPABASE_URL", "").rstrip("/")
    anon = os.environ.get("QA_SUPABASE_ANON_KEY", "")
    if not url or not anon:
        return
    import json as _json
    import urllib.parse
    import urllib.request
    sys.path.insert(0, str(Path(__file__).parent))
    from qa_lib import role_creds
    email, password = role_creds(role if role in (
        "seller", "buyer", "renter", "lawyer", "office", "admin",
        "finance", "support") else "buyer")
    if not email:
        return
    def req(method, path, body=None, token=None):
        r = urllib.request.Request(url + path, method=method,
            data=_json.dumps(body).encode() if body else None,
            headers={"apikey": anon, "Content-Type": "application/json",
                     **({"Authorization": f"Bearer {token}"} if token
                        else {})})
        last = None
        for _ in range(3):
            try:
                with urllib.request.urlopen(r, timeout=30) as resp:
                    return _json.loads(resp.read().decode() or "null")
            except Exception as e:  # transient network/proxy resets
                last = e
        raise last
    try:
        token = req("POST", "/auth/v1/token?grant_type=password",
                    {"email": email, "password": password})["access_token"]
        q = urllib.parse.urlencode({
            "select": "id,owner_id", "title": "like.*QA20261224*",
            "limit": "1"})
        listings = req("GET", f"/rest/v1/listings?{q}", token=token)
        if not listings:
            return
        lid = listings[0]["id"]
        os.environ.setdefault("QA_LISTING_ID", lid)
        q = urllib.parse.urlencode({
            "select": "id", "listing_id": f"eq.{lid}", "limit": "1"})
        deals = req("GET", f"/rest/v1/deals?{q}", token=token)
        if deals:
            os.environ.setdefault("QA_DEAL_ID", deals[0]["id"])
            os.environ.setdefault("QA_CONTRACT_DEAL_ID", deals[0]["id"])
        convs = req("GET", f"/rest/v1/conversations?{q}", token=token)
        if convs:
            os.environ.setdefault("QA_CONVERSATION_ID", convs[0]["id"])
        docs = req("GET", f"/rest/v1/property_documents?{q}",
                   token=token)
        if docs:
            os.environ.setdefault("QA_DOC_ID", docs[0]["id"])
        offices = req("GET", "/rest/v1/offices?select=id&limit=1",
                      token=token)
        if offices:
            os.environ.setdefault("QA_OFFICE_ID", offices[0]["id"])
        q = urllib.parse.urlencode({
            "select": "id", "is_lawyer": "eq.true", "limit": "1"})
        lawyers = req("GET", f"/rest/v1/profiles?{q}", token=token)
        if lawyers:
            os.environ.setdefault("QA_LAWYER_ID", lawyers[0]["id"])
        print("[qa] tagged ids resolved by tag (staging)")
    except Exception as e:  # noqa: BLE001
        print(f"[qa] tagged id resolution failed: {e}")


def routes_for(role):
    routes = list(COMMON) + ROLE_EXTRA.get(role, [])
    missing = []
    for template, env_name, mock_id in PARAM:
        if env_name is None:
            routes.append(template)
            continue
        value = os.environ.get(env_name, "") or (mock_id if TAG.startswith("mock")
                                                 else "")
        if value:
            routes.append(template.format(id=value))
        else:
            missing.append((template, env_name))
    return routes, missing


def clickable_nodes(nodes=None):
    out, seen = [], set()
    for n in (nodes if nodes is not None else hierarchy()):
        if n.get("package") != PKG:  # hard containment (run #1 fix)
            continue
        if is_dev_node(n): continue
        if not (n["clickable"] and n["enabled"]) or n["w"] < 8 or n["h"] < 8:
            continue
        key = node_identity(n)
        if key not in seen:
            seen.add(key)
            out.append(n)
    return out


def discover():
    """Collect clickable nodes across scroll positions (labels deduped)."""
    found, seen = [], set()
    for i in range(SCROLLS + 1):
        for n in clickable_nodes():
            key = node_identity(n)
            if key not in seen:
                seen.add(key)
                found.append(n)
        if i < SCROLLS:
            swipe_up()
    return found


def main():
    rec = Recorder(phase=f"crawler-{TAG}", role=ROLE, out_dir=OUT)
    resolve_tagged_ids(ROLE)
    if os.environ.get("AQARI_QA_ROUTES"):
        routes = [r for r in os.environ["AQARI_QA_ROUTES"].split(",")]
        missing = []
    else:
        routes, missing = routes_for(ROLE)
    part = os.environ.get("AQARI_QA_ROUTE_PART", "")
    # Partition forms: "a"/"b" (legacy halves) or "k/n" (60-shard split:
    # shard k of n takes routes[k-1::n]; union = all, intersection empty).
    idx = total = None
    if part in ("a", "b"):
        idx, total = (0 if part == "a" else 1), 2
    elif "/" in part:
        k, _, n = part.partition("/")
        if k.isdigit() and n.isdigit() and 1 <= int(k) <= int(n):
            idx, total = int(k) - 1, int(n)
    if idx is not None:
        routes = routes[idx::total]
        missing = missing[idx::total]
    for template, env_name in missing:
        rec.record(template, "open route", "NOT TESTED",
                   f"{env_name} not provided (tagged id required)")
    for route in routes:
        slug = route.replace("/", "-") or "home"
        deeplink(route)
        ok, fg = ensure_in_app(route=route)
        if not ok:
            rec.record(route or "(home)", "open route", "FAIL (tool)",
                       f"app not foreground after deeplink: {fg}")
            continue
        try: screenshot(OUT / "screenshots", f"{slug}-seed")
        except Exception: pass
        rec.write("crawler-results")  # incremental: phase file always exists
        try:
            nodes = discover()
        except Exception as e:
            rec.record(route or "(home)", "hierarchy", "FAIL (tool)", str(e))
            continue
        if not nodes:
            from qa_lib import dismiss_system_dialogs
            dismiss_system_dialogs()
            deeplink(route)
            ensure_in_app(route=route)
            try:
                nodes = discover()
            except Exception:
                nodes = []
        if not nodes:
            try: _diag = diagnostic_note(hierarchy())
            except Exception as _e: _diag = f"hierarchy error {_e!r}"
            rec.record(route or "(home)", "discover clickable nodes",
                       "FAIL (tool)",
                       "zero clickable Aqari nodes on route; " + _diag)
            rec.write("crawler-results")
            continue
        tapped = 0
        for node in nodes:
            label = label_of(node)
            if DENY.search(label):
                rec.record(route or "(home)", f"tap: {label}", "NOT TESTED",
                           "denylist (destructive/payment/signing/external)")
                continue
            if tapped >= MAX_PER_ROUTE:
                rec.record(route or "(home)", f"tap: {label}", "NOT TESTED",
                           f"per-route cap {MAX_PER_ROUTE} reached")
                continue
            # Reset to seed, then re-locate by stable identity in a fresh
            # hierarchy (scrolling if needed). Never tap stale coordinates,
            # never tap outside com.aqari.app.
            deeplink(route)
            ok, fg = ensure_in_app(route=route)
            if not ok:
                rec.record(route or "(home)", f"tap: {label}",
                           "FAIL (tool)",
                           f"could not return to app: foreground={fg}")
                continue
            target, before = None, None
            for attempt in range(SCROLLS + 1):
                try:
                    fresh = hierarchy()
                except Exception:
                    fresh = []
                target = relocate(node, fresh)
                if target is not None:
                    before = screen_signature(fresh)
                    break
                if attempt < SCROLLS:
                    swipe_up()
            if target is None:
                rec.record(route or "(home)", f"tap: {label}",
                           "FAIL (tool)",
                           "discovered element not re-locatable")
                continue
            tap_node(target, wait=2)
            tapped += 1
            rec.pressed += 1
            alive, fg = app_alive(), foreground_pkg()
            after_nodes = wait_signature_change(before, timeout=10) if fg == PKG else []
            status, note = classify_outcome(
                alive, fg, screen_texts(after_nodes),
                signature_changed=screen_signature(after_nodes) != before)
            rec.record(route or "(home)", f"tap: {label}", status, note)
            if status == "FAIL (tool)" or not alive:
                ensure_in_app(route=route)
            rec.write("crawler-results")
    counts = rec.write("crawler-results")
    return 1 if counts["FAIL (app)"] or counts["FAIL (tool)"] else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        import traceback; traceback.print_exc()
        try:
            r=Recorder(phase=f"crawler-{TAG}",role=ROLE,out_dir=OUT)
            r.record("(phase)","crawler crash","FAIL (tool)",repr(e))
            r.write("crawler-results")
        except Exception: pass
        sys.exit(1)
