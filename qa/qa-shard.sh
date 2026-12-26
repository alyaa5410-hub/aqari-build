#!/usr/bin/env bash
# One parallel QA shard on one emulator (qa-parallel workflow matrix).
# Usage: qa-shard.sh <60 shards: guest-1..4|google|mock-1..6|
#   <role>-1..5 for 8 roles (40)|scenarios-a..i (9)> = 60 emulators
# Each shard is independent: own emulator, own Metro, own output dir.
# Role credentials: GitHub secrets if set, else on staging deterministic
# derived tagged accounts for all 8 roles incl. staff (qa/seed_self.py +
# qa/derived_creds.py, from existing QA_STAGING_ANON_KEY, login-verified);
# elsewhere runtime self-seeding for non-staff only, staff NOT TESTED.
# No real money; denylist unchanged.
set -u
SHARD="${1:?shard required}"
PKG="com.aqari.app"
OUT="qa-output"
mkdir -p "$OUT"
export AQARI_QA_BASE="$PWD/$OUT"
export ADB="$(command -v adb)"
METRO_PID=""
# Ahmed (2026-12-25): each completed shard is inspected immediately —
# did it achieve something or zero? Artifact reading is blocked and
# phase output is redirected into qa-output/*.log, so print one
# SHARD_SUMMARY line (pressed/PASS/FAIL/NOT TESTED) into the job log
# itself. EXIT trap covers normal finish, early NOT TESTED exits and
# Metro/build failures alike; the guard keeps it to exactly one line
# and shard_summary.py always exits 0, preserving the real exit code.
SHARD_SUMMARY_PRINTED=""
print_shard_summary() {
  [ -n "$SHARD_SUMMARY_PRINTED" ] && return 0
  SHARD_SUMMARY_PRINTED=1
  python3 qa/shard_summary.py "$SHARD" "$OUT" || \
    echo "SHARD_SUMMARY shard=$SHARD pressed=0 PASS=0 FAIL=0 FAIL_APP=0 FAIL_TOOL=0 NOT_TESTED=1 result_files=0 bad_files=0 summary_error=unavailable"
}
trap print_shard_summary EXIT

start_metro() { # $1=name, rest VAR=value
  local name="$1"; shift
  env "$@" CI=1 EXPO_NO_TELEMETRY=1 \
    npx expo start --port 8081 > "$OUT/metro-$name.log" 2>&1 &
  METRO_PID=$!
  for i in $(seq 1 360); do
    curl -sf http://localhost:8081/status >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  echo "Metro did not come up ($name)"; tail -50 "$OUT/metro-$name.log" || true
  return 1
}
stop_metro() {
  [ -n "$METRO_PID" ] && { kill "$METRO_PID" 2>/dev/null || true; METRO_PID=""; }
  pkill -f "expo start" 2>/dev/null || true
}
not_tested() { # $1=tag $2=role $3=reason
  mkdir -p "$OUT/$1"
  python3 - "$1" "$2" "$3" <<'PY'
import json, os, sys
tag, role, reason = sys.argv[1:4]
row = {"phase": f"crawler-{tag}", "role": role, "screen": "(phase)",
       "step": "whole phase", "status": "NOT TESTED", "note": reason,
       "screenshot": "", "environment": os.environ.get("AQARI_QA_ENV_LABEL", "")}
data = {"phase": f"crawler-{tag}", "role": role,
        "environment": row["environment"], "pressed": 0,
        "counts": {"PASS": 0, "FAIL": 0, "NOT TESTED": 1}, "rows": [row]}
open(os.path.join(os.environ["AQARI_QA_BASE"], tag, "crawler-results.json"),
     "w", encoding="utf-8").write(json.dumps(data, ensure_ascii=False))
print(f"NOT TESTED shard {tag}: {reason}")
PY
}
backend_metro() {
  start_metro backend \
    EXPO_PUBLIC_SUPABASE_URL="$QA_SUPABASE_URL" \
    EXPO_PUBLIC_SUPABASE_ANON_KEY="$QA_SUPABASE_ANON_KEY" \
    EXPO_PUBLIC_ALLOW_MOCK_DATA=false
}
fresh_app() {
  adb shell pm clear "$PKG" || true
  adb reverse tcp:8081 tcp:8081 || true
  python3 qa/qa_lib.py dismiss-dialogs || true
}
warm_app() {
  # qa-parallel #4: role/scenario/guest Maestro all died on splash —
  # first launch must bundle JS from Metro (~42s, cache empty) and
  # fixed sleeps expired before any Aqari text existed. Mock shards
  # survived only because they pre-launch + sleep 45s. Pre-launch
  # every shard and OBSERVE readiness (dismissing ANR dialogs while
  # polling) so Metro cache is warm before Maestro clearState.
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 || true
  python3 qa/qa_lib.py wait-ready 180 || \
    echo "warm_app: app not ready in 180s (continuing; flow will judge)"
  python3 qa/qa_lib.py dismiss-dialogs || true
}
run_maestro() { # $1=logfile, rest: maestro args; retry once on failure
  # Hard cap per flow: qa-parallel #11 cancelled 13 shards at 45m;
  # a hung Maestro flow (plus its retry + warm_app) ate the budget
  # before the crawler even started. 300s per attempt is generous
  # for these flows and bounds the worst case.
  local log="$1"; shift
  timeout 300 maestro "$@" > "$log" 2>&1
  local rc=$?
  if [ "$rc" -ne 0 ] && [ "${MAESTRO_NO_RETRY:-0}" != "1" ]; then
    echo "maestro failed rc=$rc; dismissing ANR dialogs and retrying once" \
      | tee -a "$log"
    python3 qa/qa_lib.py dismiss-dialogs || true
    warm_app
    timeout 300 maestro "$@" >> "$log" 2>&1
    rc=$?
  fi
  return "$rc"
}

adb wait-for-device
for s in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$s" 0 || true
done
adb install -r aqari-emulator.apk
adb reverse tcp:8081 tcp:8081 || true
[ -x "$HOME/.maestro/bin/maestro" ] || curl -fsSL "https://get.maestro.mobile.dev" | bash || true
export PATH="$HOME/.maestro/bin:$PATH"

case "$SHARD" in
  guest-1|guest-2|guest-3|guest-4)
    backend_metro || exit 1; fresh_app; warm_app
    PART="${SHARD##*-}"
    if [ "$SHARD" = "guest-1" ]; then
      mkdir -p "$OUT/guest-maestro"
      run_maestro "$OUT/guest-maestro.log" test qa/maestro/01-guest-auth.yaml \
        --format junit --output "$OUT/guest-maestro/junit.xml"
      echo "guest maestro exit=$?" | tee "$OUT/guest-maestro-exit.txt"
    elif [ "$SHARD" = "guest-2" ]; then
      run_maestro "$OUT/guest-screens.log" test qa/maestro/04-guest-screens.yaml \
        --format junit --output "$OUT/guest-screens-junit.xml"
      echo "guest screens exit=$?" | tee "$OUT/guest-screens-exit.txt"
    fi
    python3 qa/qa_lib.py dismiss-dialogs || true
    AQARI_QA_TAG="$SHARD" AQARI_QA_ROLE=guest \
      AQARI_QA_ROUTE_PART="$PART/4" python3 qa/run_route_crawler.py \
      > "$OUT/guest-crawler-$SHARD.log" 2>&1
    echo "guest crawler $SHARD exit=$?" | tee "$OUT/guest-crawler-exit.txt"
    ;;
  google)
    backend_metro || exit 1; fresh_app; warm_app
    python3 qa/check_google_picker.py > "$OUT/google-picker.log" 2>&1
    echo "google picker exit=$?" | tee "$OUT/google-picker-exit.txt"
    ;;
  mock-1|mock-2|mock-3|mock-4|mock-5|mock-6)
    start_metro mock EXPO_PUBLIC_SUPABASE_URL= \
      EXPO_PUBLIC_SUPABASE_ANON_KEY= EXPO_PUBLIC_ALLOW_MOCK_DATA=true || exit 1
    fresh_app; warm_app
    run_maestro "$OUT/maestro-mock-main.log" test \
      qa/maestro/03-main-screens.yaml --format junit \
      --output "$OUT/maestro-mock-main-junit.xml"
    echo "mock main maestro exit=$?" | tee "$OUT/maestro-mock-main-exit.txt"
    python3 qa/qa_lib.py dismiss-dialogs || true
    AQARI_QA_TAG="$SHARD" AQARI_QA_ROLE=buyer AQARI_QA_ROUTE_PART="${SHARD##*-}/6" python3 qa/run_route_crawler.py \
      > "$OUT/route-crawler-mock.log" 2>&1
    echo "mock crawler exit=$?" | tee "$OUT/route-crawler-mock-exit.txt"
    ;;
  scenarios-a|scenarios-b|scenarios-c|scenarios-d|scenarios-e|scenarios-f|scenarios-g|scenarios-h|scenarios-i)
    backend_metro || exit 1; fresh_app; warm_app
    if [ "$SHARD" = "scenarios-a" ]; then
      # Account creation (Ahmed: where is signup testing?) — it lived
      # only in guest-1 Maestro 01, excluded from roles-scenarios.
      # run_signup.py covers data signup/errors/OTP/Google/setup-card
      # per role/logout/switch on staging tagged accounts.
      python3 qa/run_signup.py > "$OUT/signup.log" 2>&1
      echo "signup exit=$?" | tee "$OUT/signup-exit.txt"
      fresh_app; warm_app
    fi
    if [ "${QA_RUN_SCENARIOS:-true}" = "true" ]; then
      QA_SCENARIO_PART="${SHARD##*-}" python3 qa/run_scenarios.py > "$OUT/scenarios-$SHARD.log" 2>&1
      echo "scenarios exit=$?" | tee "$OUT/scenarios-exit.txt"
      tail -30 "$OUT/scenarios-$SHARD.log" || true
    else
      not_tested "$SHARD" multi "scenarios disabled by workflow input"
    fi
    ;;
  seller-[1-5]|buyer-[1-5]|renter-[1-5]|lawyer-[1-5]|office-[1-5]|admin-[1-5]|finance-[1-5]|support-[1-5])
    ROLE="${SHARD%-*}"; PART="${SHARD##*-}"
    UPPER=$(echo "$ROLE" | tr '[:lower:]' '[:upper:]')
    EMAIL_VAR="QA_${UPPER}_EMAIL"; PASS_VAR="QA_${UPPER}_PASSWORD"
    EMAIL="${!EMAIL_VAR:-}"; PASS="${!PASS_VAR:-}"
    TAG="${QA_ENV_NAME}-${ROLE}-${PART}"
    # qa-parallel #12: buyer-5/renter-5 hit the 45m cancel during
    # Maestro/sign-in, before the crawler ever wrote a result file,
    # and vanished from summary with no result and no reason. Write
    # an honest NOT TESTED placeholder up front; the crawler's
    # incremental writes overwrite it as soon as it starts.
    not_tested "$TAG" "$ROLE" \
      "shard cancelled/interrupted before crawler produced results (placeholder written at shard start)"
    backend_metro || exit 1
    if [ -z "$EMAIL" ] || [ -z "$PASS" ]; then
      # Runtime self-seeding: account born and dies inside this job.
      export QA_CREDS_FILE="$PWD/$OUT/.creds-$ROLE.env"
      export QA_SHARD_PART="$PART"
      SEED_LOG="$OUT/seed-$ROLE-$PART.log"
      if python3 qa/seed_self.py "$ROLE" > "$SEED_LOG" 2>&1; then
        cat "$SEED_LOG"
        # shellcheck disable=SC1090
        . "$QA_CREDS_FILE"; EMAIL="$QA_EMAIL"; PASS="$QA_PASSWORD"
        rm -f "$QA_CREDS_FILE"
        echo "role $ROLE: using runtime self-seeded tagged account"
      else
        cat "$SEED_LOG" || true
        not_tested "$TAG" "$ROLE" \
          "no QA_${UPPER} secrets; self-seeding failed: $(tail -1 "$SEED_LOG" 2>/dev/null)"
        stop_metro; exit 0
      fi
    fi
    fresh_app; warm_app
    # qa-parallel #7: Maestro sign-in (clearState) deterministically
    # lands on the account-setup card for already-confirmed accounts
    # (app gate race; see qa_lib.classify_post_signin) and burns
    # ~4 min retrying before the qa_lib fallback even starts. Run the
    # qa_lib sign-in first (it recovers from the card); Maestro stays
    # as the fallback path, never the only path (#6 lesson).
    if QA_ENV_NAME="$QA_ENV_NAME" python3 qa/qa_lib.py sign-in "$ROLE" \
        > "$OUT/maestro-$ROLE.log" 2>&1; then
      echo "qa_lib sign-in succeeded for $ROLE" \
        | tee "$OUT/maestro-$ROLE-exit.txt"
    else
      echo "qa_lib sign-in failed; trying Maestro sign-in" \
        | tee "$OUT/maestro-$ROLE-exit.txt"
      run_maestro "$OUT/maestro-$ROLE.log" test -e QA_EMAIL="$EMAIL" \
        -e QA_PASSWORD="$PASS" -e QA_ROLE="$ROLE" \
        qa/maestro/02-role-signin.yaml --format junit \
        --output "$OUT/maestro-$ROLE-junit.xml"
      MEXIT=$?
      echo "maestro $ROLE exit=$MEXIT" | tee -a "$OUT/maestro-$ROLE-exit.txt"
      if [ "$MEXIT" -ne 0 ]; then
        # qa-parallel #11: 14 zero shards died exactly here while
        # sibling shards of the same role pressed fine. One more
        # qa_lib attempt (fresh clear) before declaring NOT TESTED,
        # and the reason carries the log tail -- never silent.
        if QA_ENV_NAME="$QA_ENV_NAME" python3 qa/qa_lib.py sign-in "$ROLE" \
            >> "$OUT/maestro-$ROLE.log" 2>&1; then
          echo "qa_lib sign-in retry succeeded for $ROLE" \
            | tee -a "$OUT/maestro-$ROLE-exit.txt"
        else
          not_tested "$TAG" "$ROLE" \
            "sign-in failed qa_lib+maestro+qa_lib-retry; log tail: $(tail -3 "$OUT/maestro-$ROLE.log" 2>/dev/null | tr '\n' ' ' | cut -c1-300)"
          stop_metro; exit 0
        fi
      fi
    fi
    python3 qa/qa_lib.py dismiss-dialogs || true
    MAESTRO_NO_RETRY=1 run_maestro "$OUT/maestro-$ROLE-main.log" test \
      qa/maestro/03-main-screens.yaml --format junit \
      --output "$OUT/maestro-$ROLE-main-junit.xml"
    echo "main maestro $ROLE exit=$?" | tee "$OUT/maestro-$ROLE-main-exit.txt"
    # Maestro-first role screens (matrix coverage); Appium fallback only
    # when APPIUM_FALLBACK=1 and a local/CI Appium server is running.
    MAESTRO_NO_RETRY=1 run_maestro "$OUT/maestro-$ROLE-screens.log" test \
      qa/maestro/05-role-screens.yaml --format junit \
      --output "$OUT/maestro-$ROLE-screens-junit.xml"
    echo "role screens maestro $ROLE exit=$?" | tee "$OUT/maestro-$ROLE-screens-exit.txt"
    case "$ROLE" in admin|finance|support)
      MAESTRO_NO_RETRY=1 run_maestro "$OUT/maestro-$ROLE-staff.log" test \
        qa/maestro/06-staff-admin-readonly.yaml --format junit \
        --output "$OUT/maestro-$ROLE-staff-junit.xml"
      echo "staff maestro $ROLE exit=$?" | tee "$OUT/maestro-$ROLE-staff-exit.txt" ;;
    esac
    if [ "${APPIUM_FALLBACK:-0}" = "1" ]; then
      QA_ENV=staging python3 qa/appium/appium_fallback.py \
        --labels "الرئيسية,بحث,المفضلة,حسابي" --out "$OUT/appium-$ROLE" \
        > "$OUT/appium-$ROLE.log" 2>&1
      echo "appium fallback $ROLE exit=$?" | tee "$OUT/appium-$ROLE-exit.txt"
    fi
    AQARI_QA_TAG="$TAG" AQARI_QA_ROLE="$ROLE" AQARI_QA_ROUTE_PART="$PART/5" \
      python3 qa/run_route_crawler.py > "$OUT/route-crawler-$ROLE.log" 2>&1
    echo "route crawler $ROLE exit=$?" | tee "$OUT/route-crawler-$ROLE-exit.txt"
    ;;
  *)
    echo "unknown shard: $SHARD" >&2; exit 2 ;;
esac
stop_metro
adb logcat -d > "$OUT/logcat-$SHARD.txt" || true
echo "shard $SHARD done"
