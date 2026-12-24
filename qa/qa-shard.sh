#!/usr/bin/env bash
# One parallel QA shard on one emulator (qa-parallel workflow matrix).
# Usage: qa-shard.sh <24 shards: guest-auth|guest-screens|google|
#   mock-a|mock-b|<role>-a|<role>-b for 8 roles|scenarios-a|b|c>
# Each shard is independent: own emulator, own Metro, own output dir.
# Role credentials: GitHub secrets if set, else runtime self-seeding
# (qa/seed_self.py) for non-staff roles; staff roles without secrets
# record NOT TESTED, never PASS. No real money; denylist unchanged.
set -u
SHARD="${1:?shard required}"
PKG="com.aqari.app"
OUT="qa-output"
mkdir -p "$OUT"
export AQARI_QA_BASE="$PWD/$OUT"
export ADB="$(command -v adb)"
METRO_PID=""

start_metro() { # $1=name, rest VAR=value
  local name="$1"; shift
  env "$@" CI=1 EXPO_NO_TELEMETRY=1 \
    npx expo start --port 8081 --clear > "$OUT/metro-$name.log" 2>&1 &
  METRO_PID=$!
  for i in $(seq 1 90); do
    curl -sf http://localhost:8081/status >/dev/null 2>&1 && return 0
    sleep 2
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

adb wait-for-device
for s in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$s" 0 || true
done
adb install -r aqari-emulator.apk
adb reverse tcp:8081 tcp:8081 || true
curl -fsSL "https://get.maestro.mobile.dev" | bash || true
export PATH="$HOME/.maestro/bin:$PATH"

case "$SHARD" in
  guest-auth|guest-screens)
    backend_metro || exit 1; fresh_app
    if [ "$SHARD" = "guest-auth" ]; then
      mkdir -p "$OUT/guest-maestro"
      maestro test qa/maestro/01-guest-auth.yaml --format junit \
        --output "$OUT/guest-maestro/junit.xml" > "$OUT/guest-maestro.log" 2>&1
      echo "guest maestro exit=$?" | tee "$OUT/guest-maestro-exit.txt"
      python3 qa/qa_lib.py dismiss-dialogs || true
      AQARI_QA_TAG=guest python3 qa/run_button_crawler.py \
        > "$OUT/guest-crawler.log" 2>&1
      echo "guest crawler exit=$?" | tee "$OUT/guest-crawler-exit.txt"
    else
      maestro test qa/maestro/04-guest-screens.yaml --format junit \
        --output "$OUT/guest-screens-junit.xml" > "$OUT/guest-screens.log" 2>&1
      echo "guest screens exit=$?" | tee "$OUT/guest-screens-exit.txt"
    fi
    ;;
  google)
    backend_metro || exit 1; fresh_app
    python3 qa/check_google_picker.py > "$OUT/google-picker.log" 2>&1
    echo "google picker exit=$?" | tee "$OUT/google-picker-exit.txt"
    ;;
  mock-a|mock-b)
    start_metro mock EXPO_PUBLIC_SUPABASE_URL= \
      EXPO_PUBLIC_SUPABASE_ANON_KEY= EXPO_PUBLIC_ALLOW_MOCK_DATA=true || exit 1
    fresh_app
    adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 || true
    sleep 45
    python3 qa/qa_lib.py dismiss-dialogs || true
    maestro test qa/maestro/03-main-screens.yaml --format junit \
      --output "$OUT/maestro-mock-main-junit.xml" \
      > "$OUT/maestro-mock-main.log" 2>&1
    echo "mock main maestro exit=$?" | tee "$OUT/maestro-mock-main-exit.txt"
    python3 qa/qa_lib.py dismiss-dialogs || true
    AQARI_QA_TAG="$SHARD" AQARI_QA_ROLE=buyer AQARI_QA_ROUTE_PART="${SHARD##*-}" python3 qa/run_route_crawler.py \
      > "$OUT/route-crawler-mock.log" 2>&1
    echo "mock crawler exit=$?" | tee "$OUT/route-crawler-mock-exit.txt"
    ;;
  scenarios-a|scenarios-b|scenarios-c)
    backend_metro || exit 1; fresh_app
    if [ "${QA_RUN_SCENARIOS:-true}" = "true" ]; then
      QA_SCENARIO_PART="${SHARD##*-}" python3 qa/run_scenarios.py > "$OUT/scenarios-$SHARD.log" 2>&1
      echo "scenarios exit=$?" | tee "$OUT/scenarios-exit.txt"
      tail -30 "$OUT/scenarios.log" || true
    else
      not_tested "$SHARD" multi "scenarios disabled by workflow input"
    fi
    ;;
  seller-a|seller-b|buyer-a|buyer-b|renter-a|renter-b|lawyer-a|lawyer-b|office-a|office-b|admin-a|admin-b|finance-a|finance-b|support-a|support-b)
    ROLE="${SHARD%-*}"; PART="${SHARD##*-}"
    UPPER=$(echo "$ROLE" | tr '[:lower:]' '[:upper:]')
    EMAIL_VAR="QA_${UPPER}_EMAIL"; PASS_VAR="QA_${UPPER}_PASSWORD"
    EMAIL="${!EMAIL_VAR:-}"; PASS="${!PASS_VAR:-}"
    TAG="${QA_ENV_NAME}-${ROLE}-${PART}"
    backend_metro || exit 1
    if [ -z "$EMAIL" ] || [ -z "$PASS" ]; then
      # Runtime self-seeding: account born and dies inside this job.
      export QA_CREDS_FILE="$PWD/$OUT/.creds-$ROLE.env"
      if python3 qa/seed_self.py "$ROLE"; then
        # shellcheck disable=SC1090
        . "$QA_CREDS_FILE"; EMAIL="$QA_EMAIL"; PASS="$QA_PASSWORD"
        rm -f "$QA_CREDS_FILE"
        echo "role $ROLE: using runtime self-seeded tagged account"
      else
        not_tested "$TAG" "$ROLE" \
          "no QA_${UPPER} secrets and self-seeding unavailable (staff role or email confirmation)"
        stop_metro; exit 0
      fi
    fi
    fresh_app
    maestro test -e QA_EMAIL="$EMAIL" -e QA_PASSWORD="$PASS" \
      -e QA_ROLE="$ROLE" qa/maestro/02-role-signin.yaml --format junit \
      --output "$OUT/maestro-$ROLE-junit.xml" > "$OUT/maestro-$ROLE.log" 2>&1
    MEXIT=$?
    echo "maestro $ROLE exit=$MEXIT" | tee "$OUT/maestro-$ROLE-exit.txt"
    if [ "$MEXIT" -ne 0 ]; then
      not_tested "$TAG" "$ROLE" \
        "sign-in flow failed (see maestro-$ROLE.log); crawler not run"
      stop_metro; exit 0
    fi
    python3 qa/qa_lib.py dismiss-dialogs || true
    maestro test qa/maestro/03-main-screens.yaml --format junit \
      --output "$OUT/maestro-$ROLE-main-junit.xml" \
      > "$OUT/maestro-$ROLE-main.log" 2>&1
    echo "main maestro $ROLE exit=$?" | tee "$OUT/maestro-$ROLE-main-exit.txt"
    AQARI_QA_TAG="$TAG" AQARI_QA_ROLE="$ROLE" AQARI_QA_ROUTE_PART="$PART" \
      python3 qa/run_route_crawler.py > "$OUT/route-crawler-$ROLE.log" 2>&1
    echo "route crawler $ROLE exit=$?" | tee "$OUT/route-crawler-$ROLE-exit.txt"
    ;;
  *)
    echo "unknown shard: $SHARD" >&2; exit 2 ;;
esac
stop_metro
adb logcat -d > "$OUT/logcat-$SHARD.txt" || true
echo "shard $SHARD done"
