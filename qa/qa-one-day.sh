#!/usr/bin/env bash
# One-day critical QA on ONE emulator, sequential, staging ONLY.
# Reuses proven qa-shard.sh steps (Metro warm-up, qa_lib sign-in with
# setup-card recovery, Maestro 300s cap). No shards, no parallelism,
# no production, no real money. Each flow result is written
# incrementally to qa-output/maestro-critical/results.json; a flow
# that cannot sign in / seed is NOT TESTED with reason, never PASS.
# Clear-label critical steps assert visibility (no optional pass);
# denylist labels are asserted only, their effect is proven by
# qa/run_api_matrix.py. Ambiguous TODO buttons stay NOT TESTED.
set -u
PKG="com.aqari.app"
OUT="qa-output"
FLOW_SET="${QA_FLOW_SET:-critical-25}"
mkdir -p "$OUT/maestro-critical" "$OUT/api-matrix"
export AQARI_QA_BASE="$PWD/$OUT"
export ADB="$(command -v adb)"
METRO_PID=""

if [ "${QA_ENV_NAME:-}" != "staging" ]; then
  echo "FAIL: qa-one-day is staging-only (QA_ENV_NAME=${QA_ENV_NAME:-unset})"
  exit 1
fi

# Fail fast (names only, never values): a missing/empty secret must
# stop the run loudly instead of silently yielding 37/37 NOT TESTED.
for v in QA_SUPABASE_URL QA_SUPABASE_ANON_KEY QA_STAGING_REF; do
  if [ -z "$(eval echo \$$v)" ]; then
    echo "FAIL: required env $v is empty/unset (check workflow secret names)"
    exit 1
  fi
done
echo "env presence ok: QA_SUPABASE_URL QA_SUPABASE_ANON_KEY QA_STAGING_REF (values not printed)"

start_metro() {
  env CI=1 EXPO_NO_TELEMETRY=1 \
    EXPO_PUBLIC_SUPABASE_URL="$QA_SUPABASE_URL" \
    EXPO_PUBLIC_SUPABASE_ANON_KEY="$QA_SUPABASE_ANON_KEY" \
    EXPO_PUBLIC_ALLOW_MOCK_DATA=false \
    npx expo start --port 8081 > "$OUT/metro-one-day.log" 2>&1 &
  METRO_PID=$!
  for i in $(seq 1 360); do
    curl -sf http://localhost:8081/status >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  echo "Metro did not come up"; tail -50 "$OUT/metro-one-day.log" || true
  return 1
}
stop_metro() {
  [ -n "$METRO_PID" ] && { kill "$METRO_PID" 2>/dev/null || true; METRO_PID=""; }
  pkill -f "expo start" 2>/dev/null || true
}
trap stop_metro EXIT

record_flow() { # $1=flow $2=status $3=note
  python3 - "$1" "$2" "$3" <<'PY'
import json, os, sys
flow, status, note = sys.argv[1:4]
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
data["rows"] = [r for r in data["rows"] if r.get("step") != flow]
data["rows"].append({"phase": "maestro-critical", "role": "multi",
                     "screen": flow, "step": flow, "status": status,
                     "note": note, "screenshot": "",
                     "environment": data["environment"]})
data["counts"] = {s: sum(r["status"] == s for r in data["rows"])
                  for s in ("PASS", "FAIL (app)", "FAIL (tool)",
                            "NOT TESTED")}
json.dump(data, open(path, "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print(f"ONE_DAY_FLOW {flow} {status}: {note[:160]}")
PY
}

# 1) API matrix first (no emulator): seeds tagged listing/deal and
#    proves allowed/denied effects in the database.
if [ "$FLOW_SET" != "maestro-only" ]; then
  python3 qa/run_api_matrix.py > "$OUT/api-matrix.log" 2>&1
  echo "api-matrix exit=$?"; tail -5 "$OUT/api-matrix.log" || true
fi
python3 qa/seed_one_day.py > "$OUT/seed-one-day.log" 2>&1 || true
cat "$OUT/seed-one-day.log" || true
# shellcheck disable=SC1091
[ -f "$OUT/one-day-seed.env" ] && . "$OUT/one-day-seed.env"
export QA_LISTING_ID="${QA_LISTING_ID:-}" QA_DEAL_ID="${QA_DEAL_ID:-}" \
  QA_CONVERSATION_ID="${QA_CONVERSATION_ID:-}"

if [ "$FLOW_SET" = "api-only" ]; then
  echo "api-only: maestro skipped by flow_set"
  exit 0
fi

# 2) One emulator, sequential role groups.
adb wait-for-device
for s in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$s" 0 || true
done
adb install -r aqari-emulator.apk
adb reverse tcp:8081 tcp:8081 || true
[ -x "$HOME/.maestro/bin/maestro" ] || curl -fsSL "https://get.maestro.mobile.dev" | bash || true
export PATH="$HOME/.maestro/bin:$PATH"
start_metro || exit 1

warm_app() {
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 || true
  python3 qa/qa_lib.py wait-ready 180 || \
    echo "warm_app: not ready in 180s (continuing; flow will judge)"
  python3 qa/qa_lib.py dismiss-dialogs || true
}

run_group() { # $1=role $2..=flows
  local role="$1"; shift
  adb shell pm clear "$PKG" || true
  adb reverse tcp:8081 tcp:8081 || true
  warm_app
  if [ "$role" != "guest" ]; then
    if ! python3 qa/qa_lib.py sign-in "$role" \
        > "$OUT/maestro-critical/signin-$role.log" 2>&1; then
      for flow in "$@"; do
        record_flow "$flow" "NOT TESTED" \
          "sign-in failed for tagged $role account; see signin-$role.log"
      done
      return 0
    fi
    echo "signed in: $role"
  fi
  python3 qa/qa_lib.py dismiss-dialogs || true
  for flow in "$@"; do
    local log="$OUT/maestro-critical/$flow.log"
    timeout 300 maestro test \
      -e QA_LISTING_ID="$QA_LISTING_ID" \
      -e QA_DEAL_ID="$QA_DEAL_ID" \
      -e QA_CONVERSATION_ID="$QA_CONVERSATION_ID" \
      --format junit \
      --output "$OUT/maestro-critical/$flow-junit.xml" \
      "qa/maestro-critical/$flow.yaml" > "$log" 2>&1
    local rc=$?
    if [ "$rc" -eq 0 ]; then
      record_flow "$flow" "PASS" \
        "all clear-label steps asserted visible/tapped (denylist asserted only)"
    elif [ "$rc" -eq 124 ]; then
      record_flow "$flow" "FAIL (tool)" "maestro timeout 300s; see $flow.log"
    else
      record_flow "$flow" "FAIL (tool)" \
        "maestro exit=$rc (assert/screenshot in log; triage app vs tool): $(tail -2 "$log" 2>/dev/null | tr '\n' ' ' | cut -c1-200)"
    fi
    python3 qa/qa_lib.py dismiss-dialogs || true
  done
}

run_group guest 01-auth-signin 02-auth-signup-otp 03-auth-password
run_group seller 04-seller-add-listing 05-seller-edit-my-listings \
  08-deal-parties 16-premium 17-deals-review-guide
run_group buyer 06-buyer-request-property 07-buyer-offer \
  09-deal-payments 10-deal-meeting-video 11-chat 12-contract 13-witness
run_group lawyer 14-lawyer-assign-review 15-lawyer-verify
run_group admin 18-admin-part1 19-admin-part2 20-admin-part3 \
  21-admin-part4 22-admin-part5 23-admin-part6 24-admin-part7 \
  25-admin-part8

adb logcat -d > "$OUT/logcat-one-day.txt" || true
echo "qa-one-day done (staging only; does not prove production)"
