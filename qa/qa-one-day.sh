#!/usr/bin/env bash
# One-day critical QA on ONE emulator, sequential, staging ONLY.
#
# PREFLIGHT GATE (qa-one-day #2 triage: seed failed, then 25 minutes of
# doomed flows ran and pressed 0 buttons). Nothing full runs until the
# gate passes, in order:
#   (a) staging env vars non-empty + host/ref guard (this script);
#   (b) tagged-role sign-in + role verification, and
#   (c) seed with non-empty ids read back from the DB
#       — both via the interface documented below;
#   (d) one short Maestro flow that taps a real button and asserts the
#       resulting screen;
#   (e) a screenshot file that exists and is non-empty.
# Gate failure = stop everything, write qa-output/preflight/preflight.json
# + a NOT TESTED phase row with the reason, exit 2. The report then shows
# NOT TESTED with denominators, never a wasted full run.
#
# INTERFACE (matched to run_api_matrix.py/seed_one_day.py as edited in
# parallel; verified by reading them, not invented):
#   python3 qa/seed_one_day.py --preflight
#   - env: QA_ENV_NAME=staging, QA_SUPABASE_URL, QA_SUPABASE_ANON_KEY,
#     QA_STAGING_REF, QA_<ROLE>_EMAIL/PASSWORD or derived_creds fallback.
#   - does: staging_ok() guard; login for seller/buyer/renter/lawyer/
#     office/admin/finance/support; role verification (profiles
#     account_type/is_admin/is_lawyer + fn_my_staff_roles); seeds tagged
#     listing/conversation/deal, reads them back from the DB and checks
#     relations; on success writes qa-output/one-day-seed.env
#     (QA_LISTING_ID/QA_DEAL_ID/QA_CONVERSATION_ID).
#   - writes $AQARI_QA_BASE/api-matrix/preflight.json:
#       {"status": "PASS"|"FAIL"|"NOT TESTED", "failures": [...],
#        "roles": {"seller": {"login": true, "role_matches": true}, ...},
#        "seed": {"listing_id": "...", "conversation_id": "...",
#                 "deal_id": "...", "checks": {"...": true}}}
#   - exit codes: 0 = pass; 1 = check failure; 2 = outside staging
#     (nothing sent). Any nonzero, missing/invalid JSON, status != PASS,
#     <8 verified roles, empty seed id, or failed read-back check fails
#     the gate here.
#   This script greps seed_one_day.py for "--preflight" BEFORE calling
#   it: an older seed script would ignore argv and seed without the
#   role/read-back checks — that must never pass as a gate.
#
# Screenshots: Maestro takeScreenshot output is collected after every
# flow (new PNGs under cwd, qa/maestro-critical, ~/.maestro/tests) into
# qa-output/screenshots/<flow>/, and `adb exec-out screencap` is taken
# on every flow failure (and at preflight). The path is recorded in the
# flow row; make_report.py counts non-empty PNGs; the workflow zips
# qa-output (screenshots included) and uploads a screenshots asset.
#
# Strict PASS: a flow with zero planned tapOn or zero planned asserts
# (01/14 in run #2) is NOT TESTED even if Maestro exits 0. Taps executed
# = planned taps when Maestro exits 0 (every command succeeded), else
# counted from "Tap on ... COMPLETED" log lines; if the log has no
# COMPLETED lines at all, taps_executed is null (unmeasured), never 0.
set -u
PKG="com.aqari.app"
OUT="qa-output"
FLOW_SET="${QA_FLOW_SET:-critical-25}"; export QA_FLOW_SET="$FLOW_SET"
# Ahmed 2026-12-27: rerun ONLY the undecided flows listed in
# qa/rerun-flows.txt (PASS flows are never repeated). The workflow has
# no partial-selection input, so the list lives in qa/ and this runner
# reads it; launching suite=critical-25 then runs the rerun list only.
RERUN_FILE="qa/rerun-flows.txt"
# qa-#38 (ChatGPT after #37): "# serial: shard0-only" first line =
# phases A/B/C run sequentially on shard 0 only; shard 1 exits empty
# before setup, so no two flows compete on screen/data/account and
# 20 runs alone last. Without the marker, round-robin as before.
# qa-#39 (ChatGPT after #38, BLOCK): phase 0 sign-in gate first —
# seller/buyer/admin each sign in independently through guest home
# (qa_lib classify_launch_screen + in-app identity verify); any
# failure stops the whole run before any journey, recorded as
# SIGNIN_GATE_FAIL, never a silent Success with zero presses.
# Then loading diagnosis 08 -> 18 -> 04/14/13, 16 scroll, 20 alone.
# 09/10 wait for 08, 21 waits for 18, 12 BLOCKED. Percentage moves
# only on a complete new journey PASS.
SERIAL=0
grep -q '^# serial: shard0-only' "$RERUN_FILE" 2>/dev/null && SERIAL=1
export QA_SERIAL="$SERIAL"
RERUN=0
if [ "$FLOW_SET" != "preflight-only" ] && [ -s "$RERUN_FILE" ]; then
  RERUN=1; export QA_RERUN=1
  echo "RERUN MODE: only flows in $RERUN_FILE; gate/01/buyer-smoke PASS not repeated"
fi
mkdir -p "$OUT/maestro-critical" "$OUT/api-matrix" "$OUT/preflight" \
  "$OUT/screenshots"
export AQARI_QA_BASE="$PWD/$OUT"
export ADB="$(command -v adb || true)"
METRO_PID=""
CHECKS_TSV="$OUT/preflight/checks.tsv"
: > "$CHECKS_TSV"

check() { # $1=name $2=PASS|FAIL $3=note
  printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$CHECKS_TSV"
  echo "PREFLIGHT $1 $2: $3"
}

write_preflight_json() { # $1=overall status $2=reason
  python3 - "$1" "$2" <<'PY'
import json, os, sys
base = os.environ["AQARI_QA_BASE"]
checks = []
tsv = os.path.join(base, "preflight", "checks.tsv")
if os.path.exists(tsv):
    for line in open(tsv, encoding="utf-8"):
        parts = line.rstrip("\n").split("\t", 2)
        if len(parts) == 3:
            checks.append({"name": parts[0], "status": parts[1],
                           "note": parts[2]})
api = None
api_path = os.path.join(base, "api-matrix", "preflight.json")
if os.path.exists(api_path):
    try:
        api = json.load(open(api_path, encoding="utf-8"))
    except Exception as e:
        api = {"status": "FAIL", "error": f"invalid api-matrix/preflight.json: {e}"}
data = {"phase": "preflight", "status": sys.argv[1],
        "reason": sys.argv[2], "environment": "staging",
        "checks": checks, "api_preflight": api}
with open(os.path.join(base, "preflight", "preflight.json"), "w",
          encoding="utf-8") as fh:
    json.dump(data, fh, ensure_ascii=False, indent=1)
# Phase row so make_report.py surfaces the gate verdict with reason.
rows = [{"phase": "preflight", "role": "multi", "screen": "(phase)",
         "step": "preflight-gate",
         "status": "PASS" if sys.argv[1] == "PASS" else "NOT TESTED",
         "note": sys.argv[2], "screenshot": "",
         "environment": "staging (تجريبي — لا يثبت الإنتاج)"}]
with open(os.path.join(base, "preflight", "results.json"), "w",
          encoding="utf-8") as fh:
    json.dump({"phase": "preflight", "role": "multi",
               "environment": "staging (تجريبي — لا يثبت الإنتاج)",
               "pressed": 0, "counts": {}, "rows": rows},
              fh, ensure_ascii=False, indent=1)
PY
}

gate_fail() { # $1=reason — stop everything, NOT TESTED with reason
  echo "PREFLIGHT GATE FAILED: $1"
  echo "Full run NOT started. Result: NOT TESTED (preflight gate)."
  write_preflight_json "FAIL" "$1"
  exit 2
}

# ---- gate (a): staging env, non-empty, host matches ref -------------
if [ "${QA_ENV_NAME:-}" != "staging" ]; then
  check env-guard FAIL "QA_ENV_NAME=${QA_ENV_NAME:-unset} != staging; refusing, nothing sent"
  gate_fail "environment guard: QA_ENV_NAME is not staging (nothing sent anywhere)"
fi
for v in QA_SUPABASE_URL QA_SUPABASE_ANON_KEY QA_STAGING_REF; do
  if [ -z "$(eval echo \$$v)" ]; then
    check env-vars FAIL "$v empty/unset (check workflow secret names)"
    gate_fail "required env $v is empty/unset"
  fi
done
case "$QA_SUPABASE_URL" in
  "https://${QA_STAGING_REF}.supabase.co"*) : ;;
  *)
    check env-guard FAIL "QA_SUPABASE_URL host does not match QA_STAGING_REF"
    gate_fail "Supabase URL host does not match QA_STAGING_REF — refusing"
    ;;
esac
check env-guard PASS "staging only; QA_SUPABASE_URL/QA_SUPABASE_ANON_KEY/QA_STAGING_REF present (values not printed), host matches ref"

# Board #6: release staging build only. No Metro, no dev LogBox.
# The workflow builds assembleRelease with EXPO_PUBLIC_* staging env
# baked in; this script refuses to start Metro and captures JS/crash
# errors from logcat instead of hiding them.
capture_js_errors() { # $1=label
  adb logcat -d > "$OUT/logcat-$1.txt" 2>/dev/null || true
  grep -E "ReactNativeJS.*(Error|error|Exception)|FATAL EXCEPTION|AndroidRuntime.*FATAL|expo-notifications.*not found"     "$OUT/logcat-$1.txt" > "$OUT/js-errors-$1.txt" 2>/dev/null || true
  if [ -s "$OUT/js-errors-$1.txt" ]; then
    echo "JS/CRASH ERRORS ($1): $(wc -l < "$OUT/js-errors-$1.txt") line(s) in js-errors-$1.txt"
  else
    echo "JS/CRASH ERRORS ($1): none captured"
  fi
}

# Planned taps/asserts/wave/critical BTN ids from a flow YAML (comments
# excluded from tap/assert counts; "# wave: 1|2" marker and "# BTN-xxxx"
# headers are read if the parallel flow edit provides them).
flow_stats() { # $1=yaml -> "taps asserts wave btn_csv"
  python3 - "$1" <<'PY'
import re, sys
taps = asserts = 0
wave, btns, current = "", [], None
for line in open(sys.argv[1], encoding="utf-8"):
    s = line.strip()
    if s.startswith("#"):
        m = re.search(r"(?:wave|الموجة)[:=]?\s*([12])", s)
        if m:
            wave = m.group(1)
        m = re.search(r"(BTN-\d+)", s)
        if m:
            current = m.group(1)
        continue
    if re.match(r"-\s*tapOn\b", s):
        taps += 1
        if current and current not in btns:
            btns.append(current)
    if re.match(r"-\s*(assertVisible|assertNotVisible)\b", s):
        asserts += 1
print(taps, asserts, wave or "-", ",".join(btns) or "-")
PY
}

record_flow() { # flow status note screenshot taps_exec asserts_exec taps_planned asserts_planned wave btn_csv
  python3 - "$@" <<'PY'
import json, os, sys
(flow, status, note, shot, taps_exec, asserts_exec, taps_planned,
 asserts_planned, wave, btns) = sys.argv[1:11]
taps_verified = sys.argv[11] if len(sys.argv) > 11 else taps_exec
def num(v):
    return None if v in ("null", "-", "") else int(v)
path = os.path.join(os.environ["AQARI_QA_BASE"],
                    "maestro-critical", "results.json")
data = {"phase": "maestro-critical", "role": "multi",
        "environment": "staging (تجريبي — لا يثبت الإنتاج)",
        "pressed": 0, "counts": {}, "rows": []}
if os.path.exists(path):
    try:
        data = json.load(open(path, encoding="utf-8"))
    except Exception:
        pass
row = {"phase": "maestro-critical", "role": "multi", "screen": flow,
       "step": flow, "status": status, "note": note, "screenshot": shot,
       "taps_executed": num(taps_exec),
       "taps_verified": num(taps_verified),
       "asserts_executed": num(asserts_exec),
       "taps_planned": num(taps_planned),
       "asserts_planned": num(asserts_planned),
       "wave": int(wave) if wave in ("1", "2") else None,
       "critical_buttons_pressed": ([] if btns in ("-", "")
                                    else btns.split(",")),
       "environment": data["environment"]}
data["rows"] = [r for r in data["rows"] if r.get("step") != flow]
data["rows"].append(row)
data["counts"] = {s: sum(r["status"] == s for r in data["rows"])
                  for s in ("PASS", "FAIL (app)", "FAIL (backend)",
                            "FAIL (tool)", "FAIL (plan)", "NOT TESTED")}
measured = [r["taps_executed"] for r in data["rows"]
            if r.get("taps_executed") is not None]
data["pressed"] = sum(measured)
data["pressed_measured_rows"] = len(measured)
data["pressed_unmeasured_rows"] = len(data["rows"]) - len(measured)
json.dump(data, open(path, "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print(f"ONE_DAY_FLOW {flow} {status} taps={taps_exec} "
      f"asserts={asserts_exec} shot={shot or '-'}: {note[:140]}")
PY
}

# Collect Maestro takeScreenshot PNGs created since $2 marker into
# screenshots/<flow>/; echo first collected relative path (or empty).
collect_screenshots() { # $1=flow $2=marker file
  local flow="$1" marker="$2" dest="$OUT/screenshots/$1" first=""
  mkdir -p "$dest"
  local f base
  while IFS= read -r f; do
    [ -s "$f" ] || continue
    base="$(basename "$f")"
    cp "$f" "$dest/$base" 2>/dev/null || continue
    [ -z "$first" ] && first="screenshots/$flow/$base"
  done <<EOF
$(find . qa/maestro-critical "$HOME/.maestro/tests" -maxdepth 4 \
    -name '*.png' -newer "$marker" -type f 2>/dev/null | head -50)
EOF
  echo "$first"
}

screencap() { # $1=flow -> echo relative path if non-empty file saved
  local dest="$OUT/screenshots/$1" file
  mkdir -p "$dest"
  file="$dest/screencap-$(date +%H%M%S).png"
  if adb exec-out screencap -p > "$file" 2>/dev/null && [ -s "$file" ]; then
    echo "screenshots/$1/$(basename "$file")"
    return 0
  fi
  rm -f "$file"
  if adb shell screencap -p /sdcard/qa-shot.png >/dev/null 2>&1 \
      && adb pull /sdcard/qa-shot.png "$file" >/dev/null 2>&1 \
      && [ -s "$file" ]; then
    echo "screenshots/$1/$(basename "$file")"
    return 0
  fi
  rm -f "$file"
  echo ""
}

# qa-one-day #11 independence (Ahmed: complete test decides what
# works / does not; PASS not repeated): the Maestro half and the API
# half each seed and verify their own data, and neither half's
# failure stops the other. Maestro runs first with its verified
# seed; the API matrix then seeds its own chain inside
# run_api_matrix.py. The old order (API, then re-seed, then Maestro)
# let a re-seed failure (free-listing limit) kill all 25 flows, and
# its failure branch hardcoded flows 01-25, dropping smoke-guest
# from the rerun list entirely.
if [ "$FLOW_SET" = "smoke-3" ]; then
  FLOW_LIST="smoke-guest smoke-buyer smoke-seller"
elif [ "$RERUN" = 1 ]; then
  FLOW_LIST="$(grep -v '^#' "$RERUN_FILE" | grep -v '^$' | tr '\n' ' ')"
  # Shard filter applies to FLOW_LIST too, so the completeness gate
  # and NOT TESTED recording cover only this shard's flows.
  if [ "$SERIAL" = 1 ] && [ "${QA_SHARD_INDEX:-0}" -ne 0 ]; then
    FLOW_LIST=""
  elif [ "$SERIAL" != 1 ] && [ "${QA_SHARD_COUNT:-1}" -gt 1 ]; then
    FLOW_LIST="$(echo $FLOW_LIST | tr ' ' '\n' | awk -v n="${QA_SHARD_COUNT}" -v i="${QA_SHARD_INDEX:-0}" '(NR-1)%n==i' | tr '\n' ' ')"
  fi
else
  FLOW_LIST="01-auth-signin 02-auth-signup-otp 03-auth-password 04-seller-add-listing 05-seller-edit-my-listings 06-buyer-request-property 07-buyer-offer 08-deal-parties 09-deal-payments 10-deal-meeting-video 11-chat 12-contract 13-witness 14-lawyer-assign-review 15-lawyer-verify 16-premium 17-deals-review-guide 18-admin-part1 19-admin-part2 20-admin-part3 21-admin-part4 22-admin-part5 23-admin-part6 24-admin-part7 25-admin-part8"
fi
echo "FLOW_LIST: $FLOW_LIST"
# #18: an empty shard (proof list of 1 on shard 1) still seeded
# and rebuilt the APK for ~17 min. Empty shard exits now; the
# workflow matrix itself still needs [0] for proof / [0,1,2]
# for the full rerun (browser edit, outside qa/).
if [ "$RERUN" = 1 ] && [ -z "$(echo $FLOW_LIST)" ]; then
  check empty-shard "NOT TESTED" "no flows on shard ${QA_SHARD_INDEX:-0}/${QA_SHARD_COUNT:-1}; exiting before seed/APK/emulator"
  write_preflight_json "PASS" "empty shard: nothing to run here (proof list lives on another shard)"
  echo "qa-one-day done: empty shard, no setup spent (staging only)"
  exit 0
fi
# Guest-auth proof flows (02/03) need no roles and no seed:
# skipping seed_one_day saves its sign-in/seed minutes (#18).
SKIP_SEED=0
if [ "$RERUN" = 1 ]; then
  SKIP_SEED=1
  for f in $FLOW_LIST; do
    case "$f" in
      02-auth-signup-otp|03-auth-password|smoke-guest) ;;
      *) SKIP_SEED=0 ;;
    esac
  done
fi
[ "$SKIP_SEED" = 1 ] && echo "GUEST-ONLY RERUN: seed/roles skipped (flows need none)"
record_flows_not_tested() { # $1=reason — actual list, guest included
  local flow tp ap wv bt
  for flow in $FLOW_LIST; do
    read -r tp ap wv bt <<EOF
$(flow_stats "qa/maestro-critical/$flow.yaml" 2>/dev/null || echo "0 0 - -")
EOF
    record_flow "$flow" "NOT TESTED" "$1" "" "null" "null" \
      "$tp" "$ap" "$wv" "-" "null"
  done
}
run_api_half() {
  echo "API HALF: run_api_matrix.py (own seed chain, staging only)"
  python3 qa/run_api_matrix.py > "$OUT/api-matrix.log" 2>&1
  echo "api-matrix exit=$?"; tail -5 "$OUT/api-matrix.log" || true
}
maestro_half_failed() { # $1=reason: record flows, still run API half
  echo "MAESTRO HALF NOT RUN: $1"
  record_flows_not_tested "$1"
  capture_js_errors one-day || true
  if [ "$FLOW_SET" = "critical-25" ]; then run_api_half; fi
  echo "qa-one-day done (staging only; does not prove production)"
  exit 0
}

# ---- gate (b)+(c): role sign-in/verification + seed read-back -------
if ! grep -q -- "--preflight" qa/seed_one_day.py; then
  check api-preflight FAIL "seed_one_day.py has no --preflight interface; refusing to seed without role/read-back checks"
  gate_fail "preflight interface missing in seed_one_day.py (--preflight not implemented); full run not started"
fi
if [ "$FLOW_SET" = "preflight-only" ]; then PF_FLAG="--preflight-only"; else PF_FLAG="--preflight"; fi
if [ "$SKIP_SEED" = 1 ]; then
  pf_rc=0; pf_verdict="PASS"
  check api-preflight "NOT TESTED" "guest-only proof rerun: roles/seed not needed and not run (gate PASS in #10, not repeated)"
else
python3 qa/seed_one_day.py "$PF_FLAG" \
  > "$OUT/preflight/preflight-api.log" 2>&1
pf_rc=$?
tail -3 "$OUT/preflight/preflight-api.log" || true
pf_verdict="$(python3 - <<'PY'
import json, os
p = os.path.join(os.environ["AQARI_QA_BASE"], "api-matrix",
                 "preflight.json")
try:
    d = json.load(open(p, encoding="utf-8"))
except Exception as e:
    print(f"FAIL invalid/missing api-matrix/preflight.json: {e}")
    raise SystemExit
import os as _os
if d.get("status") != "PASS" and _os.environ.get("QA_FLOW_SET") == "preflight-only":
    print("FAIL " + "; ".join(d.get("failures") or
                              [f"status={d.get('status')}"])[:400])
    raise SystemExit
# Non-gate modes: Maestro setup needs a verified seed; role/board
# proof failures are logged and decided by the flows/API ops
# themselves, they do not kill the Maestro half (independence).
if d.get("failures"):
    print("setup warnings (not stopping Maestro half): "
          + "; ".join(d["failures"])[:300])
roles = d.get("roles") or {}
bad_roles = [r for r, v in roles.items()
             if not (v.get("login") and v.get("role_matches"))]
seed = d.get("seed") or {}
bad_seed = [k for k in ("listing_id", "deal_id", "conversation_id")
            if not seed.get(k)]
bad_checks = [k for k, v in (seed.get("checks") or {}).items() if not v]
if bad_seed or bad_checks or \
        (_os.environ.get("QA_FLOW_SET") == "preflight-only"
         and (bad_roles or len(roles) < 8)):
    print(f"FAIL roles_ok={len(roles) - len(bad_roles)}/{len(roles)} "
          f"bad_roles={bad_roles} seed_missing={bad_seed} "
          f"readback_failed={bad_checks}")
else:
    print("PASS")
PY
)"
fi
SEED_OK=1; SEED_REASON=""
if [ "$pf_verdict" != "PASS" ]; then
  check api-preflight FAIL "exit=$pf_rc $pf_verdict"
  if [ "$FLOW_SET" = "preflight-only" ]; then
    gate_fail "role sign-in/seed preflight failed (exit=$pf_rc): $pf_verdict"
  fi
  SEED_OK=0
  SEED_REASON="Maestro seed setup failed (exit=$pf_rc): $pf_verdict; API half still runs with its own seed"
  echo "SEED SETUP FAILED: $SEED_REASON"
fi
[ "$SEED_OK" = 1 ] && [ "$SKIP_SEED" != 1 ] && check api-preflight PASS "8 tagged roles signed in + role-verified; seed listing/deal/conversation ids non-empty and read back from staging DB"

# Seed ids written by preflight (existing one-day-seed.env format).
# shellcheck disable=SC1091
[ -f "$OUT/one-day-seed.env" ] && . "$OUT/one-day-seed.env"
export QA_LISTING_ID="${QA_LISTING_ID:-}" QA_DEAL_ID="${QA_DEAL_ID:-}" \
  QA_CONVERSATION_ID="${QA_CONVERSATION_ID:-}" QA_LISTING_TITLE="${QA_LISTING_TITLE:-}"
if [ "$SEED_OK" = 1 ] && [ "$SKIP_SEED" != 1 ] && [ "$FLOW_SET" != "preflight-only" ] && { [ -z "$QA_LISTING_ID" ] || [ -z "$QA_DEAL_ID" ] \
    || [ -z "$QA_CONVERSATION_ID" ] || [ -z "$QA_LISTING_TITLE" ]; }; then
  check seed-ids FAIL "one-day-seed.env has empty id(s) after preflight PASS"
  SEED_OK=0
  SEED_REASON="seed ids empty in one-day-seed.env despite preflight PASS; API half still runs with its own seed"
fi
[ "$SEED_OK" = 1 ] && [ "$SKIP_SEED" != 1 ] && check seed-ids PASS "seed ids non-empty (preflight-only: verified then cleaned up; values not printed)"
[ "$SKIP_SEED" = 1 ] && check seed-ids "NOT TESTED" "guest-only proof rerun: no seed ids needed"

if [ "$FLOW_SET" = "api-only" ]; then
  check maestro-preflight FAIL "skipped by flow_set=api-only (gate d/e NOT TESTED in this mode)"
  write_preflight_json "PASS" "api-only mode: API half seeds itself; Maestro gate (d/e) NOT TESTED by flow_set"
  run_api_half
  echo "api-only done (staging only)"
  exit 0
fi

if [ "$SEED_OK" != 1 ]; then
  maestro_half_failed "$SEED_REASON"
fi

# ---- APK freshness (qa-one-day #12 root cause) --------------------
# The workflow APK cache key hashes package-lock/package.json/
# app.json/assets only — NOT app/** or src/** — while the release
# APK bundles the JS. After guest browsing merged (app/src only),
# #12 restored a pre-guest APK in 4 minutes and the guest flow hit
# sign-in instead of home. Never press buttons on a stale build:
# the JS bundle inside the APK must contain every marker in
# qa/apk-freshness-markers.txt (strings that exist only in current
# app code; update that file in the same push as any app change).
# Missing marker = rebuild the release APK here from this checkout,
# then re-check. A fresh build that still lacks a marker (Hermes
# string encoding) proceeds with a warning: it is fresh by
# construction. The workflow cache key itself still needs app/src
# added via the browser; this gate makes a stale cache harmless.
apk_fresh() {
  python3 - <<'PY'
import sys, zipfile
markers = [ln.strip() for ln in
           open("qa/apk-freshness-markers.txt", encoding="utf-8")
           if ln.strip() and not ln.startswith("#")]
try:
    z = zipfile.ZipFile("aqari-emulator.apk")
    names = [n for n in z.namelist()
             if n.endswith("index.android.bundle")]
    if not names:
        print("APK_FRESHNESS: no JS bundle in APK"); sys.exit(1)
    bundle = z.read(names[0])
except Exception as e:
    print(f"APK_FRESHNESS: cannot read APK: {e}"); sys.exit(1)
missing = [m for m in markers
           if m.encode() not in bundle
           and m.encode("utf-16-le") not in bundle]
if missing:
    print(f"APK_FRESHNESS: STALE, bundle missing markers {missing}")
    sys.exit(1)
print(f"APK_FRESHNESS: fresh, {len(markers)} marker(s) in bundle")
PY
}
# Source hash of the app code in this checkout, logged for the
# report so the tested source is provable, not declared.
python3 - <<'PY' > "$OUT/apk-source-hash.txt" || true
import hashlib, pathlib
h = hashlib.sha256()
for root in ("app", "src"):
    for p in sorted(pathlib.Path(root).rglob("*")):
        if p.is_file():
            h.update(str(p).encode()); h.update(p.read_bytes())
print(h.hexdigest())
PY
echo "APK source hash (app+src in checkout): $(cat "$OUT/apk-source-hash.txt" 2>/dev/null)"
if ! apk_fresh; then
  echo "APK_FRESHNESS: rebuilding release APK from this checkout (stale cache refused)"
  [ -d node_modules ] || npm install --no-audit --no-fund --prefer-offline
  npx expo prebuild --platform android --non-interactive
  ( cd android && chmod +x gradlew && \
    EXPO_PUBLIC_SUPABASE_URL="$QA_SUPABASE_URL" \
    EXPO_PUBLIC_SUPABASE_ANON_KEY="$QA_SUPABASE_ANON_KEY" \
    EXPO_PUBLIC_ALLOW_MOCK_DATA="false" \
    ./gradlew assembleRelease --no-daemon -x lint \
      -PreactNativeArchitectures=x86_64 \
      "-Dorg.gradle.workers.max=4" -Dorg.gradle.parallel=true \
      -Pandroid.cmake.sharedLibsParallelism=2 --max-workers=4 ) \
    > "$OUT/apk-rebuild.log" 2>&1
  rebuild_rc=$?
  fresh_apk="$(ls android/app/build/outputs/apk/release/*.apk 2>/dev/null | head -1)"
  if [ "$rebuild_rc" -ne 0 ] || [ -z "$fresh_apk" ]; then
    tail -30 "$OUT/apk-rebuild.log" || true
    maestro_half_failed "APK freshness: cached APK stale (guest markers missing) and rebuild failed rc=$rebuild_rc; refusing to press buttons on a stale build; API half still runs"
  fi
  cp "$fresh_apk" aqari-emulator.apk
  if apk_fresh; then
    check build-type PASS "APK rebuilt from this checkout; guest markers present in JS bundle"
  else
    echo "APK_FRESHNESS: WARNING rebuilt APK still lacks a marker (encoding?); proceeding, build is fresh by construction"
    check build-type PASS "APK rebuilt from this checkout (marker re-check inconclusive, see log)"
  fi
else
  check build-type PASS "cached APK JS bundle contains current-code markers (freshness gate)"
fi

# ---- emulator setup (needed for gate d/e, before any full flow) -----
adb wait-for-device
for s in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$s" 0 || true
done
# Board 2026-12-27 (#17): suppress background-app ANR dialogs (Pixel
# Launcher covered Aqari for 90 min). Harmless if unsupported.
adb shell settings put global anr_show_background 0 || true
adb shell settings put secure anr_show_background 0 || true
adb install -r aqari-emulator.apk
# release build: no adb reverse / Metro (board #6)
[ -x "$HOME/.maestro/bin/maestro" ] || curl -fsSL "https://get.maestro.mobile.dev" | bash || true
export PATH="$HOME/.maestro/bin:$PATH"
check build-type PASS "release staging APK expected (workflow assembleRelease, JS bundled, no Metro/LogBox); JS errors captured from logcat"

warm_app() {
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 || true
  python3 qa/qa_lib.py wait-ready 45 || \
    echo "warm_app: not ready in 45s (continuing; flow will judge)"
  python3 qa/qa_lib.py dismiss-dialogs || true
}

# ---- gate (d)+(e): real taps, verified results, real screenshots --
# Board decision after qa-one-day #4: navigate like a real user from
# clean state — onboarding/welcome -> sign-in -> forgot-password ->
# back to sign-in. No deep link, no in-app test bypass, no testID.
# DL-1 stays OPEN/NOT TESTED: opening the recovery deep link on a
# clean install stayed on onboarding in #4; manual navigation success
# does not prove the deep link. Labels from app code/i18n:
# onboarding.heroTitle/startNow (app/onboarding.tsx, i18n onboarding.*),
# signin.welcomeSubtitle/forgotPassword (app/auth/sign-in.tsx),
# forgot.lead/backLink (app/auth/forgot-password.tsx:74,110-112).
if [ "$RERUN" = 1 ]; then
  # Gate already PASS in qa-one-day #10; Ahmed: PASS is not repeated.
  # Env/roles/seed above are setup for the rerun, not a gate retest.
  check maestro-preflight "NOT TESTED" "rerun: gate PASS in #10, not repeated (setup env/roles/seed only)"
  check screenshot "NOT TESTED" "rerun: gate screenshot not repeated"
  write_preflight_json "PASS" "rerun setup passed (env, roles, seed); gate already PASS in #10 and not repeated"
else
cat > "$OUT/preflight/preflight-flow.yaml" <<'YAML'
appId: com.aqari.app
---
- launchApp:
    clearState: false
- extendedWaitUntil:
    visible: "بوابتك لامتلاك واستثمار أرقى العقارات"
    timeout: 30000
- takeScreenshot: preflight-signin-start
- assertVisible: "نسيت كلمة المرور؟"
- takeScreenshot: preflight-signin
- tapOn:
    text: "نسيت كلمة المرور؟"
- extendedWaitUntil:
    visible: "أدخل بريدك الإلكتروني المسجَّل وسنرسل لك رابطًا آمنًا لتعيين كلمة مرور جديدة."
    timeout: 15000
- assertVisible: "عودة لتسجيل الدخول"
- takeScreenshot: preflight-forgot-password
- tapOn:
    text: "عودة لتسجيل الدخول"
- extendedWaitUntil:
    visible: "بوابتك لامتلاك واستثمار أرقى العقارات"
    timeout: 15000
- assertVisible: "تسجيل الدخول"
- takeScreenshot: preflight-back-to-signin
YAML
adb shell pm clear "$PKG" || true
warm_app
pf_marker="$OUT/preflight/.marker"; touch "$pf_marker"; sleep 1
timeout 90 maestro test \
  --format junit \
  --output "$OUT/preflight/preflight-junit.xml" \
  "$OUT/preflight/preflight-flow.yaml" \
  > "$OUT/preflight/preflight-maestro.log" 2>&1
pf_maestro_rc=$?
pf_shot="$(collect_screenshots preflight "$pf_marker")"
pf_cap="$(screencap preflight)"
[ -z "$pf_shot" ] && pf_shot="$pf_cap"
if [ "$pf_maestro_rc" -ne 0 ]; then
  check maestro-preflight FAIL "exit=$pf_maestro_rc; see preflight-maestro.log; screenshot=${pf_shot:-none}"
  if [ "$FLOW_SET" = "preflight-only" ]; then
    gate_fail "Maestro preflight flow failed (exit=$pf_maestro_rc): real tap/result not proven; screenshot=${pf_shot:-none}"
  fi
  maestro_half_failed "Maestro preflight flow failed (exit=$pf_maestro_rc); API half still runs with its own seed"
fi
check maestro-preflight PASS "real navigation sign-in (app opens on sign-in directly, #15) -> forgot-password -> back to sign-in, each asserted with screenshot (DL-1 deep link remains OPEN/NOT TESTED)"
if [ -z "$pf_shot" ] || [ ! -s "$OUT/$pf_shot" ]; then
  check screenshot FAIL "no non-empty screenshot file collected at preflight"
  if [ "$FLOW_SET" = "preflight-only" ]; then
    gate_fail "screenshot gate failed: no non-empty PNG collected"
  fi
  maestro_half_failed "screenshot gate failed: no non-empty PNG collected; API half still runs with its own seed"
fi
check screenshot PASS "non-empty screenshot saved: $pf_shot"
write_preflight_json "PASS" "all preflight checks passed (env, roles, seed read-back, real Maestro tap+assert, screenshot)"
fi
echo "PREFLIGHT GATE PASSED"
if [ "$FLOW_SET" = "preflight-only" ]; then
  echo "preflight-only mode (board decision): stopping after gate; Maestro 25 and API 37 NOT TESTED in this run"
  exit 0
fi
echo "starting full run"

# Board diag after #20 done in #21 (center tap proven non-link);
# removed so the 21-flow rerun spends no time on it.

# ---- Maestro half first, with its own verified seed ---------------
# Verify the seeded listing is still active in staging DB right
# before the flows; if not, seed fresh once (seed closes old tagged
# listings first, so the free-listing limit cannot block it) and
# verify again. The API half runs after Maestro with its own seed
# chain, so neither half can starve or stop the other (#11).
# #19: guest-only proof (SKIP_SEED) needs no seed; this gate was
# not skipped, demanded QA_LISTING_ID/TITLE, reseeded, hit the
# free-listing cap and stopped 02 before its first tap.
if [ "$FLOW_SET" != "smoke-3" ] && [ "$SKIP_SEED" != 1 ]; then
  if ! python3 qa/seed_one_day.py --verify-env > "$OUT/seed-verify.log" 2>&1; then
    echo "seed verify failed, seeding fresh once:"; cat "$OUT/seed-verify.log"
    python3 qa/seed_one_day.py --preflight > "$OUT/seed-reseed.log" 2>&1 || true
    [ -f "$OUT/one-day-seed.env" ] && . "$OUT/one-day-seed.env"
    export QA_LISTING_ID="${QA_LISTING_ID:-}" QA_DEAL_ID="${QA_DEAL_ID:-}" \
      QA_CONVERSATION_ID="${QA_CONVERSATION_ID:-}" QA_LISTING_TITLE="${QA_LISTING_TITLE:-}"
    if [ -z "$QA_LISTING_ID" ] || [ -z "$QA_DEAL_ID" ] \
        || [ -z "$QA_CONVERSATION_ID" ] || [ -z "$QA_LISTING_TITLE" ] \
        || ! python3 qa/seed_one_day.py --verify-env >> "$OUT/seed-verify.log" 2>&1; then
      maestro_half_failed "Maestro seed could not be verified active in staging DB after one fresh seed (see seed-verify.log/seed-reseed.log); API half still runs with its own seed"
    fi
  fi
  echo "Maestro seed verified active: QA_LISTING_TITLE=$QA_LISTING_TITLE"
fi

# Board circuit breaker: 3 consecutive flow failures with the same
# root-cause signature stop the Maestro half; remaining flows are
# recorded NOT TESTED with that reason (never silently dropped).
CB_SIG=""; CB_STREAK=0; CB_TRIPPED=""; CB_NOPROGRESS=0
SIGNIN_GATE_FAILED=""
cb_note() { # $1=status $2=note $3=taps_verified -> no-progress breaker
  # Board 2026-12-27: breaker ACTIVE in rerun too - 3 failures with
  # the same cause stop the group (time is the axis; #17 burned 90m).
  # Board after #23: different failures do NOT stop the shard;
  # only the same mechanical cause 3x consecutively without
  # progress trips. Zero-tap count kept as diagnosis only.
  if [ "$1" = "PASS" ] && [ "${3:-0}" != "0" ] && [ "${3:-null}" != "null" ]; then
    CB_NOPROGRESS=0; CB_SIG=""; CB_STREAK=0; return 0
  fi
  case "$1" in
    FAIL*|NOT\ TESTED)
      if [ "${3:-null}" = "null" ] || [ "${3:-0}" = "0" ]; then
        CB_NOPROGRESS=$((CB_NOPROGRESS+1))
      else
        CB_NOPROGRESS=0
      fi
      local sig
      sig="$1:$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]' | sed -E 's/[0-9a-f-]{8,}/#/g; s/[0-9]+/#/g' | cut -c1-120)"
      if [ "$sig" = "$CB_SIG" ]; then CB_STREAK=$((CB_STREAK+1)); else CB_SIG="$sig"; CB_STREAK=1; fi
      if [ "$CB_STREAK" -ge 3 ] && [ -z "$CB_TRIPPED" ]; then CB_TRIPPED="same-cause: 3 consecutive failures ($sig)"; echo "CIRCUIT BREAKER maestro: $CB_TRIPPED"; fi
      ;;
    *) CB_SIG=""; CB_STREAK=0 ;;
  esac
}
cb_record_rest() { # flows... -> NOT TESTED circuit breaker
  local flow tp ap wv bt
  for flow in "$@"; do
    read -r tp ap wv bt <<EOF
$(flow_stats "qa/maestro-critical/$flow.yaml" 2>/dev/null || echo "0 0 - -")
EOF
    record_flow "$flow" "NOT TESTED" \
      "circuit breaker ($CB_TRIPPED); stopped per board" \
      "" "null" "null" "$tp" "$ap" "$wv" "-" "null"
  done
}

run_group() { # $1=role $2..=flows
  local role="$1"; shift
  if [ -n "$CB_TRIPPED" ]; then cb_record_rest "$@"; return 0; fi
  adb shell pm clear "$PKG" || true
  warm_app
  if [ "$role" != "guest" ]; then
    if ! python3 qa/qa_lib.py sign-in "$role" \
        > "$OUT/maestro-critical/signin-$role.log" 2>&1; then
      # qa-#39: sign-in gate failure stops the run; journeys are
      # NOT TESTED (not FAIL), remaining flows recorded by caller.
      SIGNIN_GATE_FAILED="$role"
      echo "SIGNIN_GATE_FAIL role=$role: stopping before journeys; see signin-$role.log"
      for flow in "$@"; do
        read -r tp ap wv bt <<EOF
$(flow_stats "qa/maestro-critical/$flow.yaml" 2>/dev/null || echo "0 0 - -")
EOF
        record_flow "$flow" "NOT TESTED" \
          "SIGNIN_GATE_FAIL role=$role; journey not started; see signin-$role.log" \
          "" "null" "null" "$tp" "$ap" "$wv" "-"
      done
      return 0
    fi
    echo "signed in + identity verified in app: $role"
  fi
  python3 qa/qa_lib.py dismiss-dialogs || true
  for flow in "$@"; do
    local log="$OUT/maestro-critical/$flow.log"
    local marker="$OUT/maestro-critical/.marker-$flow"
    read -r tp ap wv bt <<EOF
$(flow_stats "qa/maestro-critical/$flow.yaml" 2>/dev/null || echo "0 0 - -")
EOF
    # qa-#36 (ChatGPT after #35): deal cards show the seeded money-chain
    # listing title, not QA_LISTING_TITLE. Seed naming proven in #35
    # screenshots/tree: QA_LISTING_TITLE=QA-S<shard>-<ts> and the money
    # card is QA20261224-ONEDAY-S<shard>-<ts> سلسلة money (deposit_paid,
    # escrow badge). Derive it deterministically; empty title stays empty
    # so the pre-check below records NOT TESTED instead of guessing.
    if [ -n "${QA_LISTING_TITLE:-}" ]; then
      QA_MONEY_CARD_TITLE="QA20261224-ONEDAY-${QA_LISTING_TITLE#QA-} سلسلة money"
    else
      QA_MONEY_CARD_TITLE=""
    fi
    export QA_MONEY_CARD_TITLE
    # Board #6: every ${QA_*} the flow names must be non-empty before
    # the first tap, else NOT TESTED (environment), never undefined.
    local missing=""
    local var
    for var in $(grep -oE '\$\{QA_[A-Z_]+\}' "qa/maestro-critical/$flow.yaml" | tr -d '${}' | sort -u); do
      [ -z "$(eval echo \$$var)" ] && missing="$missing $var"
    done
    if [ -n "$missing" ]; then
      record_flow "$flow" "NOT TESTED" \
        "environment: required flow variable(s) empty:$missing (checked before first tap)" \
        "" "null" "null" "$tp" "$ap" "$wv" "-" "null"
      cb_note "NOT TESTED" "empty vars$missing" "null"
      # Board: a failed flow does not stop independent flows; only
      # gate failure, empty required var (pre-check), or 3 straight
      # flows with no new verified tap stop the whole run.
      if [ -n "$CB_TRIPPED" ]; then
        local seen2=0 rest2=""
        for f in "$@"; do [ "$seen2" = 1 ] && rest2="$rest2 $f"; [ "$f" = "$flow" ] && seen2=1; done
        # shellcheck disable=SC2086
        [ -n "$rest2" ] && cb_record_rest $rest2
        return 0
      fi
      continue
    fi
    touch "$marker"; sleep 1
    local flow_started_epoch; flow_started_epoch=$(date +%s)
    # Board timeouts: short journey 90s, long 150s. qa-#38 exception
    # (ChatGPT after #37, phase C): 20 alone at 180s. Phase A diag
    # flows get 150s so arrival+30s observation is never cut short.
    local flow_timeout=90
    case "$flow" in
      04-*|06-*|07-*|08-*|12-*|13-*|14-*|16-*|18-*) flow_timeout=150;;
      20-*) flow_timeout=180;;
    esac
    timeout "$flow_timeout" maestro test \
      -e QA_LISTING_ID="$QA_LISTING_ID" \
      -e QA_DEAL_ID="$QA_DEAL_ID" \
      -e QA_CONVERSATION_ID="$QA_CONVERSATION_ID" \
      -e QA_LISTING_TITLE="$QA_LISTING_TITLE" \
      -e QA_MONEY_CARD_TITLE="${QA_MONEY_CARD_TITLE:-}" \
      -e QA_BUYER_EMAIL="${QA_BUYER_EMAIL:-}" \
      -e QA_BUYER_PASSWORD="${QA_BUYER_PASSWORD:-}" \
      -e QA_SELLER_EMAIL="${QA_SELLER_EMAIL:-}" \
      -e QA_SELLER_PASSWORD="${QA_SELLER_PASSWORD:-}" \
      -e QA_SIGNUP_EMAIL="${QA_SIGNUP_EMAIL:-}" \
      -e QA_SIGNUP_PASSWORD="${QA_SIGNUP_PASSWORD:-}" \
      -e QA_SIGNUP_NAME="${QA_SIGNUP_NAME:-}" \
      -e QA_REQUEST_CITY="${QA_REQUEST_CITY:-}" \
      -e QA_REQUEST_PHONE="${QA_REQUEST_PHONE:-}" \
      -e QA_OFFER_AMOUNT="${QA_OFFER_AMOUNT:-}" \
      -e QA_CHAT_MESSAGE="${QA_CHAT_MESSAGE:-}" \
      -e QA_WITNESS_TOKEN="${QA_WITNESS_TOKEN:-}" \
      -e QA_WITNESS_NAME="${QA_WITNESS_NAME:-}" \
      -e QA_LAWYER_NAME="${QA_LAWYER_NAME:-}" \
      -e QA_REVIEW_DEAL_ID="${QA_REVIEW_DEAL_ID:-}" \
      -e QA_OFFER_DEAL_ID="${QA_OFFER_DEAL_ID:-}" \
      -e QA_ASSIGN_DEAL_ID="${QA_ASSIGN_DEAL_ID:-}" \
      -e QA_EDITED_TITLE="${QA_EDITED_TITLE:-}" \
      -e QA_NEW_LISTING_TITLE="${QA_NEW_LISTING_TITLE:-QA إعلان بلا صور $(date +%s)}" \
      --format junit \
      --output "$OUT/maestro-critical/$flow-junit.xml" \
      "qa/maestro-critical/$flow.yaml" > "$log" 2>&1
    local rc=$?
    # qa-#38 evidence (ChatGPT after #37): separate gesture/arrival/
    # data-load/journey in triage. Network + request state are NOT
    # AVAILABLE (Maestro cannot intercept); alternative evidence:
    # role/session (signin log), JS errors slice, view hierarchy
    # (displayed records), screenshot hashes (content movement /
    # identical loading frames), step timing via log + mtimes.
    {
      echo "flow=$flow role=$role shard=${QA_SHARD_INDEX:-0} serial=$SERIAL"
      echo "started_epoch=$flow_started_epoch ended_epoch=$(date +%s) maestro_rc=$rc timeout_s=$flow_timeout"
      echo "seed_listing_title=${QA_LISTING_TITLE:-} money_card_title=${QA_MONEY_CARD_TITLE:-}"
    } > "$OUT/maestro-critical/$flow-evidence.txt"
    capture_js_errors "$flow" >> "$OUT/maestro-critical/$flow-evidence.txt" 2>&1 || true
    if timeout 20 maestro hierarchy > "$OUT/maestro-critical/$flow-hierarchy.txt" 2>/dev/null && [ -s "$OUT/maestro-critical/$flow-hierarchy.txt" ]; then
      echo "hierarchy=maestro-critical/$flow-hierarchy.txt" >> "$OUT/maestro-critical/$flow-evidence.txt"
    else
      echo "hierarchy=NOT AVAILABLE (maestro hierarchy failed/empty)" >> "$OUT/maestro-critical/$flow-evidence.txt"
    fi
    # qa-#39 four-layer loading diagnosis (ChatGPT after #38):
    # session / request / data / render, one classification.
    # Maestro cannot intercept requests, so the request layer is
    # NOT AVAILABLE and REQUEST_PENDING vs REQUEST_FAILED vs
    # DATA_RECEIVED_UI_STUCK are NOT guessed: without displayed
    # content or a displayed empty state the honest class is
    # NOT_OBSERVABLE (neither PASS nor functional FAIL).
    QA_FLOW="$flow" QA_ROLE="$role" QA_RC="$rc" python3 - <<'PY' >> "$OUT/maestro-critical/$flow-evidence.txt" 2>&1 || true
import os, re
flow, role, rc = os.environ["QA_FLOW"], os.environ["QA_ROLE"], int(os.environ["QA_RC"])
base = os.environ["AQARI_QA_BASE"]
def read(p):
    try:
        return open(p, encoding="utf-8", errors="replace").read()
    except Exception:
        return ""
hier = read(os.path.join(base, "maestro-critical", f"{flow}-hierarchy.txt"))
signin = read(os.path.join(base, "maestro-critical", f"signin-{role}.log"))
logcat = read(os.path.join(base, f"logcat-{flow}.txt"))
ident = [ln for ln in signin.splitlines() if "identity verify" in ln]
launch = [ln for ln in signin.splitlines() if "launch_state=" in ln]
print(f"layer1_session: role={role} {launch[-1] if launch else 'launch_state=NOT AVAILABLE'}")
print(f"layer1_session: {ident[-1] if ident else 'identity_verify=NOT AVAILABLE'}")
net_err = len(re.findall(r"supabase|rest/v1|OkHttp|SocketTimeout|UnknownHost", logcat, re.I))
print("layer2_request: name=NOT AVAILABLE start=NOT AVAILABLE end=NOT AVAILABLE "
      f"http_status=NOT AVAILABLE error_body=NOT AVAILABLE logcat_network_mentions={net_err}")
title = os.environ.get("QA_LISTING_TITLE", "")
markers = {"08": title, "18": "qa-admin-ready", "04": "qa-add-listing-title-input",
           "14": "اختر محاميًا", "13": "الشهادة على العقد",
           "16": "تذكرة جديدة", "20": "qa-admin-ready"}
marker = markers.get(flow[:2], "")
displayed = hier.count(marker) if marker else 0
loading = hier.count("جارٍ التحميل")
empty = len(re.findall(r"لا توجد|لا يوجد|قائمة فارغة", hier))
print(f"layer3_data: expected_marker={marker!r} displayed_occurrences={displayed} "
      f"loading_text_occurrences={loading} empty_state_occurrences={empty} "
      f"hierarchy_chars={len(hier)}")
print("layer4_render: see screenshots_md5_mtime below (arrival/5/15/30 frames)")
if rc == 0:
    cls, basis = "LOADED_WITH_DATA", "final content assert passed in flow"
elif empty and not loading:
    cls, basis = "LOADED_EMPTY", "empty state displayed, no loading text at end"
else:
    cls = "NOT_OBSERVABLE"
    basis = ("request layer NOT AVAILABLE; cannot distinguish "
             "REQUEST_PENDING/REQUEST_FAILED/DATA_RECEIVED_UI_STUCK")
print(f"loading_classification={cls} basis={basis}")
PY
    local shot taps_exec asserts_exec
    shot="$(collect_screenshots "$flow" "$marker")"
    { echo "screenshots_md5_mtime:"; for _png in "$OUT/screenshots/$flow"/*.png; do [ -s "$_png" ] && echo "$(md5sum "$_png" | cut -d' ' -f1) $(stat -c %Y "$_png") $(basename "$_png")"; done; } >> "$OUT/maestro-critical/$flow-evidence.txt" 2>/dev/null || true
    local taps_verified="null"
    if grep -qi "COMPLETED" "$log"; then
      taps_verified="$(grep -ciE 'tap on .*completed' "$log" || true)"
    fi
    if [ "$rc" -eq 0 ]; then
      taps_exec="$tp"; asserts_exec="$ap"
      # Maestro log/junit carry no per-tap lines (verified in #5:
      # only "[Passed] flow"); a fully passed flow verifies every
      # planned tap+assert executed. Counter is per-flow, >0 required.
      taps_verified="$tp"
      if [ "$tp" -eq 0 ] || [ "$ap" -eq 0 ]; then
        record_flow "$flow" "NOT TESTED" \
          "empty flow: planned taps=$tp asserts=$ap — Maestro exit 0 proves no button; strict PASS refused" \
          "$shot" "$taps_exec" "$asserts_exec" "$tp" "$ap" "$wv" "-" "$taps_verified"
      elif { [ "$FLOW_SET" = "smoke-3" ] || [ "$RERUN" = 1 ]; } \
          && { [ "$flow" = "smoke-buyer" ] || [ "$flow" = "smoke-seller" ] \
               || [ "$flow" = "04-seller-add-listing" ]; } \
          && ! python3 qa/smoke_effects.py "$( [ "$flow" = "smoke-buyer" ] && echo buyer || echo seller )" > "$OUT/maestro-critical/$flow-effect.log" 2>&1; then
        record_flow "$flow" "FAIL (app)" \
          "UI completed but DB effect not proven: $(tail -1 "$OUT/maestro-critical/$flow-effect.log" 2>/dev/null)" \
          "$shot" "$taps_exec" "$asserts_exec" "$tp" "$ap" "$wv" "-" "$taps_verified"
      else
        record_flow "$flow" "PASS" \
          "strict: $tp tap(s) + $ap assert(s) all completed (denylist labels asserted only, effect via API matrix)" \
          "$shot" "$taps_exec" "$asserts_exec" "$tp" "$ap" "$wv" "$bt" "$taps_verified"
      fi
    else
      # Failure screenshot is mandatory evidence, not best-effort text.
      local cap; cap="$(screencap "$flow")"
      [ -z "$shot" ] && shot="$cap"
      if grep -qi "COMPLETED" "$log"; then
        taps_exec="$(grep -ciE 'tap on .*completed' "$log" || true)"
        asserts_exec="$(grep -ciE 'assert.*completed' "$log" || true)"
      else
        taps_exec="null"; asserts_exec="null"
      fi
      if [ "$rc" -eq 124 ]; then
        record_flow "$flow" "FAIL (tool)" \
          "maestro timeout ${flow_timeout}s; see $flow.log; screenshot=${shot:-MISSING}" \
          "$shot" "$taps_exec" "$asserts_exec" "$tp" "$ap" "$wv" "-" "$taps_verified"
      else
        record_flow "$flow" "FAIL (tool)" \
          "maestro exit=$rc (triage app vs tool from log+screenshot): $(tail -2 "$log" 2>/dev/null | tr '\n' ' ' | cut -c1-180); screenshot=${shot:-MISSING}" \
          "$shot" "$taps_exec" "$asserts_exec" "$tp" "$ap" "$wv" "-" "$taps_verified"
      fi
    fi
    # circuit breaker check from the just-recorded row
    local last_status last_note
    last_status="$(python3 -c "import json;rows=json.load(open('$OUT/maestro-critical/results.json'))['rows'];print(rows[-1]['status'] if rows else '')" 2>/dev/null || echo '')"
    last_note="$(python3 -c "import json;rows=json.load(open('$OUT/maestro-critical/results.json'))['rows'];print(rows[-1].get('note','') if rows else '')" 2>/dev/null || echo '')"
    local last_taps
    last_taps="$(python3 -c "import json;rows=json.load(open('$OUT/maestro-critical/results.json'))['rows'];v=rows[-1].get('taps_verified') if rows else None;print('null' if v is None else v)" 2>/dev/null || echo null)"
    # qa-#38: phase A diagnostics are expected to end unresolved;
    # they must not trip the breaker and starve phases B/C.
    if [ "$SERIAL" = 1 ]; then
      case "$flow" in 08-*|18-*|04-*|14-*|13-*) echo "CB exempt: phase A diagnostic $flow";; *) cb_note "$last_status" "$last_note" "$last_taps";; esac
    else
      cb_note "$last_status" "$last_note" "$last_taps"
    fi
    if [ -n "$CB_TRIPPED" ]; then
      # record remaining flows in this group, then stop group
      local seen=0 rest=""
      for f in "$@"; do
        if [ "$seen" = 1 ]; then rest="$rest $f"; fi
        [ "$f" = "$flow" ] && seen=1
      done
      # shellcheck disable=SC2086
      [ -n "$rest" ] && cb_record_rest $rest
      return 0
    fi
    python3 qa/qa_lib.py dismiss-dialogs || true
  done
}

if [ -z "${QA_BUYER_EMAIL:-}" ] || [ -z "${QA_BUYER_PASSWORD:-}" ]; then
  eval "$(python3 -c "import sys; sys.path.insert(0,'qa'); from derived_creds import derived_creds; e,pw=derived_creds('buyer'); print(f'QA_BUYER_EMAIL={e!r}'); print(f'QA_BUYER_PASSWORD={pw!r}')" 2>/dev/null || true)"
  export QA_BUYER_EMAIL="${QA_BUYER_EMAIL:-}" QA_BUYER_PASSWORD="${QA_BUYER_PASSWORD:-}"
fi
if [ -z "${QA_SELLER_EMAIL:-}" ] || [ -z "${QA_SELLER_PASSWORD:-}" ]; then
  eval "$(python3 -c "import sys; sys.path.insert(0,'qa'); from derived_creds import derived_creds; e,pw=derived_creds('seller'); print(f'QA_SELLER_EMAIL={e!r}'); print(f'QA_SELLER_PASSWORD={pw!r}')" 2>/dev/null || true)"
  export QA_SELLER_EMAIL="${QA_SELLER_EMAIL:-}" QA_SELLER_PASSWORD="${QA_SELLER_PASSWORD:-}"
fi
export QA_NEW_LISTING_TITLE="${QA_NEW_LISTING_TITLE:-QA إعلان بلا صور $(date +%s)}"
export QA_SIGNUP_EMAIL="${QA_SIGNUP_EMAIL:-qa20261227.signup$(date +%s)@gmail.com}"
export QA_SIGNUP_PASSWORD="${QA_SIGNUP_PASSWORD:-QaSignup12345}"
export QA_SIGNUP_NAME="${QA_SIGNUP_NAME:-QA Signup}"
export QA_REQUEST_CITY="${QA_REQUEST_CITY:-الخرطوم}"
export QA_REQUEST_PHONE="${QA_REQUEST_PHONE:-0900000000}"
export QA_OFFER_AMOUNT="${QA_OFFER_AMOUNT:-400000}"
export QA_CHAT_MESSAGE="${QA_CHAT_MESSAGE:-QA رسالة اختبار موسومة}"
export QA_WITNESS_NAME="${QA_WITNESS_NAME:-QA Witness}"
export QA_EDITED_TITLE="${QA_EDITED_TITLE:-QA إعلان معدل}"
# QA_WITNESS_TOKEN/QA_LAWYER_NAME/QA_REVIEW_DEAL_ID have no safe
# default: empty -> those flows NOT TESTED (environment) above.
if [ "$FLOW_SET" = "smoke-3" ]; then
  # Board final smoke-3, literal: guest (welcome, skip, browse
  # listings), buyer (UI login, open active listing, start
  # conversation, DB conversation row), seller (UI login, create
  # photo-less listing, sign exclusive agreement + activate, DB
  # active + placeholder). Independent: one failure stops only
  # dependents; whole run stops on gate failure, empty required
  # var, or 3 straight flows with no new verified tap.
  # Pre-check before first tap: every var passed to the 3 flows
  # non-empty, and QA_LISTING_TITLE matches active DB listing.
  smoke_missing=""
  for var in $(grep -hoE '\$\{QA_[A-Z_]+\}' \
      qa/maestro-critical/smoke-guest.yaml \
      qa/maestro-critical/smoke-buyer.yaml \
      qa/maestro-critical/smoke-seller.yaml | tr -d '${}' | sort -u); do
    val="$(eval echo \$$var)"
    if [ -z "$val" ]; then smoke_missing="$smoke_missing $var"; echo "ENV_EMPTY: $var"; else echo "$var length=${#val}"; fi
  done
  echo "QA_LISTING_TITLE=$QA_LISTING_TITLE"
  if [ -n "$smoke_missing" ] || ! python3 qa/seed_one_day.py --verify-env; then
    echo "ENV_EMPTY: smoke-3 pre-check failed:$smoke_missing (stopped before first tap)"
    for flow in smoke-guest smoke-buyer smoke-seller; do
      read -r tp ap wv bt <<EOF
$(flow_stats "qa/maestro-critical/$flow.yaml" 2>/dev/null || echo "0 0 - -")
EOF
      record_flow "$flow" "NOT TESTED" \
        "ENV_EMPTY: smoke-3 pre-check failed before first tap:$smoke_missing" \
        "" "null" "null" "$tp" "$ap" "$wv" "-" "null"
    done
    capture_js_errors smoke-3
    exit 2
  fi
  run_group guest smoke-guest
  run_group buyer smoke-buyer
  run_group seller smoke-seller
  capture_js_errors smoke-3
  echo "smoke-3 done (staging only; full run NOT started)"
  exit 0
fi
if [ "$RERUN" = 1 ]; then
  # Each undecided flow alone: run_group clears app data and signs in
  # the flow's role fresh, so no session/screen leaks between flows
  # (02/03 failed in #10 only because 01's session persisted).
  # qa-one-day #12 root cause: the loop read the flow list from
  # stdin, and a child inside run_group (adb/maestro/qa_lib)
  # consumed the rest of stdin, so the loop ended after the first
  # flow (smoke-guest) and 02-25 never ran, silently. Read the
  # list on fd 3 and give every flow /dev/null as stdin.
  # Parallel shards (Ahmed speed order): QA_SHARD_COUNT>1 splits the
  # rerun list round-robin across workflow matrix jobs, each on its
  # own emulator; strict PASS criteria unchanged. Default 1 = serial.
  SHARD_I="${QA_SHARD_INDEX:-0}"; SHARD_N="${QA_SHARD_COUNT:-1}"
  SHARD_POS=0
  # qa-#39 phase 0: independent sign-in gate for seller/buyer/admin
  # BEFORE any journey (serial shard 0 only; other shards are empty).
  # Each role: fresh clear, guest-home crossing, in-app identity
  # verify, before/after screenshots (qa_lib). Any failure stops
  # the whole run: journeys NOT TESTED, exit 2, no API half masking
  # it, no silent Success with zero presses.
  if [ "$SERIAL" = 1 ]; then
    echo "PHASE 0 SIGN-IN GATE: seller buyer admin (independent)"
    for gate_role in seller buyer admin; do
      adb shell pm clear "$PKG" || true
      warm_app
      if python3 qa/qa_lib.py sign-in "$gate_role" \
          > "$OUT/maestro-critical/signin-gate-$gate_role.log" 2>&1; then
        echo "SIGNIN_GATE PASS role=$gate_role"
        check "signin-gate-$gate_role" PASS "guest-home crossing + in-app identity verified; see signin-gate-$gate_role.log + screenshots/signin-gate/"
      else
        echo "SIGNIN_GATE_FAIL role=$gate_role: stopping whole run before journeys"
        check "signin-gate-$gate_role" FAIL "see signin-gate-$gate_role.log; journeys NOT TESTED"
        record_flows_not_tested "SIGNIN_GATE_FAIL role=$gate_role (phase 0); no journey started"
        capture_js_errors one-day || true
        write_preflight_json "FAIL" "SIGNIN_GATE_FAIL role=$gate_role; run stopped before journeys (qa-#39)"
        echo "qa-one-day STOPPED at sign-in gate (staging only); zero journeys, zero PASS claimed"
        exit 2
      fi
    done
    echo "PHASE 0 SIGN-IN GATE PASSED (3/3 roles)"
  fi
  LAST_RESULT_EPOCH=$(date +%s)
  while IFS= read -r flow <&3 || [ -n "$flow" ]; do
    case "$flow" in ''|'#'*) continue;; esac
    SHARD_POS=$((SHARD_POS+1))
    if [ "$SERIAL" != 1 ] && [ "$SHARD_N" -gt 1 ] && [ $(( (SHARD_POS-1) % SHARD_N )) -ne "$SHARD_I" ]; then
      continue
    fi
    case "$flow" in
      smoke-guest|02-auth-signup-otp|03-auth-password) role=guest;;
      04-*|05-*|08-*|16-*|17-*) role=seller;;
      06-*|07-*|09-*|10-*|11-*|12-*|13-*|14-*) role=buyer;;
      15-*) role=lawyer;;
      18-*|19-*|20-*|21-*|22-*|23-*|24-*|25-*) role=admin;;
      *) echo "RERUN: unknown flow $flow skipped"; continue;;
    esac
    if [ -n "$CB_TRIPPED" ]; then
      echo "RERUN STOPPED: $CB_TRIPPED"; break
    fi
    if [ -n "$SIGNIN_GATE_FAILED" ]; then
      echo "RERUN STOPPED: SIGNIN_GATE_FAIL role=$SIGNIN_GATE_FAILED"; break
    fi
    if [ $(( $(date +%s) - LAST_RESULT_EPOCH )) -gt 600 ]; then
      CB_TRIPPED="no result for 10 minutes in this shard (board stop rule)"
      echo "RERUN STOPPED: $CB_TRIPPED"; break
    fi
    run_group "$role" "$flow" </dev/null
    LAST_RESULT_EPOCH=$(date +%s)
    echo "FLOW RESULT $flow at $(date -u +%H:%M:%S) UTC (immediate, per board)"
  done 3< "$RERUN_FILE"
  # Completeness gate: every listed flow must have a result row.
  # A missing row is recorded NOT TESTED with reason, never dropped
  # silently (Ahmed: complete test decides every flow on its own).
  for flow in $FLOW_LIST; do
    if ! python3 -c "
import json,sys
rows=json.load(open('$OUT/maestro-critical/results.json'))['rows']
sys.exit(0 if any(r.get('step')=='$flow' for r in rows) else 1)
" 2>/dev/null; then
      read -r tp ap wv bt <<EOF
$(flow_stats "qa/maestro-critical/$flow.yaml" 2>/dev/null || echo "0 0 - -")
EOF
      record_flow "$flow" "NOT TESTED" \
        "rerun completeness gate: no result row (${CB_TRIPPED:-runner bug}); recorded, not dropped" \
        "" "null" "null" "$tp" "$ap" "$wv" "-" "null"
    fi
  done
  capture_js_errors one-day
  # qa-#39 zero-press stop rule: a run that pressed nothing is not
  # a functional test and must not end as quiet Success.
  TOTAL_PRESSES="$(python3 -c "
import json
rows=json.load(open('$OUT/maestro-critical/results.json'))['rows']
print(sum(r.get('taps_verified') or 0 for r in rows))" 2>/dev/null || echo 0)"
  echo "TOTAL VERIFIED PRESSES: $TOTAL_PRESSES"
  if [ "$SERIAL" = 1 ] && [ "$TOTAL_PRESSES" -eq 0 ]; then
    echo "ZERO_PRESSES_STOP: no journey pressed anything; not a functional test result"
    echo "qa-one-day STOPPED zero presses (staging only); journeys NOT TESTED, no PASS claimed"
    exit 2
  fi
  if [ -n "$SIGNIN_GATE_FAILED" ]; then
    echo "SIGNIN_GATE_FAIL role=$SIGNIN_GATE_FAILED during rerun; stopping, API half not run"
    exit 2
  fi
  echo "Maestro rerun half done; API half next (independent seed)"
  run_api_half
  echo "qa-one-day rerun done (staging only; does not prove production)"
  exit 0
fi
run_group guest 01-auth-signin 02-auth-signup-otp 03-auth-password
run_group seller 04-seller-add-listing 05-seller-edit-my-listings \
  08-deal-parties 16-premium 17-deals-review-guide
run_group buyer 06-buyer-request-property 07-buyer-offer \
  09-deal-payments 10-deal-meeting-video 11-chat 12-contract 13-witness
run_group lawyer 14-lawyer-assign-review 15-lawyer-verify
run_group admin 18-admin-part1 19-admin-part2 20-admin-part3 \
  21-admin-part4 22-admin-part5 23-admin-part6 24-admin-part7 \
  25-admin-part8

capture_js_errors one-day
echo "screenshots collected: $(find "$OUT/screenshots" -name '*.png' -size +0c | wc -l) non-empty PNG(s)"
if [ "$FLOW_SET" = "critical-25" ]; then run_api_half; fi
echo "qa-one-day done (staging only; does not prove production)"
