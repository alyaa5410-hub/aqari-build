#!/usr/bin/env bash
# Aqari full button QA inside the GitHub Android emulator step.
# Phases: guest+Google picker -> mock route crawl -> per-role sign-in +
# route crawl (9 roles) -> tagged journey scenarios -> aggregated report.
# Environment is chosen by the workflow inputs and labelled in every output:
#   staging    = تجريبي — لا يثبت الإنتاج
#   production = إنتاج، حسابات موسومة QA20261224، بلا مال حقيقي إطلاقًا
# Missing secrets => that role/phase writes NOT TESTED rows, never PASS.
set -u
PKG="com.aqari.app"
OUT="qa-output"
mkdir -p "$OUT"
export AQARI_QA_BASE="$PWD/$OUT"
export ADB="$(command -v adb)"
METRO_PID=""
ROLES="${QA_ROLES:-seller buyer renter lawyer office admin finance support}"

start_metro() { # $1=name, rest VAR=value
  local name="$1"; shift
  echo "== starting Metro ($name) =="
  env "$@" CI=1 EXPO_NO_TELEMETRY=1 \
    npx expo start --port 8081 --clear > "$OUT/metro-$name.log" 2>&1 &
  METRO_PID=$!
  for i in $(seq 1 90); do
    if curl -sf http://localhost:8081/status >/dev/null 2>&1; then
      echo "Metro up ($name)"; return 0
    fi
    sleep 2
  done
  echo "Metro did not come up ($name)"; tail -50 "$OUT/metro-$name.log" || true
  return 1
}
stop_metro() {
  [ -n "$METRO_PID" ] && { kill "$METRO_PID" 2>/dev/null || true; METRO_PID=""; }
  pkill -f "expo start" 2>/dev/null || true
  sleep 2
}
not_tested_json() { # $1=tag $2=role $3=reason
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
print(f"NOT TESTED phase {tag}: {reason}")
PY
}

adb wait-for-device
for s in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$s" 0 || true
done
echo "== installing APK =="
adb install -r aqari-emulator.apk
adb reverse tcp:8081 tcp:8081 || true
adb logcat -c || true
echo "== installing Maestro =="
curl -fsSL "https://get.maestro.mobile.dev" | bash || true
export PATH="$HOME/.maestro/bin:$PATH"
maestro --version || true

# ── Phase 1: guest auth + Google picker on the chosen backend ──────────
start_metro backend \
  EXPO_PUBLIC_SUPABASE_URL="$QA_SUPABASE_URL" \
  EXPO_PUBLIC_SUPABASE_ANON_KEY="$QA_SUPABASE_ANON_KEY" \
  EXPO_PUBLIC_ALLOW_MOCK_DATA=false
adb shell pm clear "$PKG" || true
adb reverse tcp:8081 tcp:8081 || true
python3 qa/qa_lib.py dismiss-dialogs || true
mkdir -p "$OUT/guest-maestro"
maestro test qa/maestro/01-guest-auth.yaml --format junit \
  --output "$OUT/guest-maestro/junit.xml" > "$OUT/guest-maestro.log" 2>&1
echo "guest maestro exit=$?" | tee "$OUT/guest-maestro-exit.txt"
python3 qa/qa_lib.py dismiss-dialogs || true
python3 qa/check_google_picker.py > "$OUT/google-picker.log" 2>&1
echo "google picker exit=$?" | tee "$OUT/google-picker-exit.txt"
python3 qa/qa_lib.py dismiss-dialogs || true
AQARI_QA_TAG=guest python3 qa/run_button_crawler.py \
  > "$OUT/guest-crawler.log" 2>&1
echo "guest crawler exit=$?" | tee "$OUT/guest-crawler-exit.txt"
stop_metro

# ── Phase 2: Mock route crawl (buyer, mock ids, no backend) ────────────
start_metro mock \
  EXPO_PUBLIC_SUPABASE_URL= EXPO_PUBLIC_SUPABASE_ANON_KEY= \
  EXPO_PUBLIC_ALLOW_MOCK_DATA=true
adb shell pm clear "$PKG" || true
adb reverse tcp:8081 tcp:8081 || true
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 || true
sleep 45
python3 qa/qa_lib.py dismiss-dialogs || true
maestro test qa/maestro/03-main-screens.yaml --format junit \
  --output "$OUT/maestro-mock-main-junit.xml" > "$OUT/maestro-mock-main.log" 2>&1
echo "mock main maestro exit=$?" | tee "$OUT/maestro-mock-main-exit.txt"
python3 qa/qa_lib.py dismiss-dialogs || true
AQARI_QA_TAG=mock AQARI_QA_ROLE=buyer python3 qa/run_route_crawler.py \
  > "$OUT/route-crawler-mock.log" 2>&1
echo "mock crawler exit=$?" | tee "$OUT/route-crawler-mock-exit.txt"
stop_metro

# ── Phase 3: per-role sign-in + route crawl on the chosen backend ──────
start_metro backend2 \
  EXPO_PUBLIC_SUPABASE_URL="$QA_SUPABASE_URL" \
  EXPO_PUBLIC_SUPABASE_ANON_KEY="$QA_SUPABASE_ANON_KEY" \
  EXPO_PUBLIC_ALLOW_MOCK_DATA=false
for ROLE in $ROLES; do
  UPPER=$(echo "$ROLE" | tr '[:lower:]' '[:upper:]')
  EMAIL_VAR="QA_${UPPER}_EMAIL"; PASS_VAR="QA_${UPPER}_PASSWORD"
  EMAIL="${!EMAIL_VAR:-}"; PASS="${!PASS_VAR:-}"
  TAG="${QA_ENV_NAME}-${ROLE}"
  if [ -z "$EMAIL" ] || [ -z "$PASS" ]; then
    not_tested_json "$TAG" "$ROLE" \
      "QA_${UPPER}_EMAIL/PASSWORD secrets not set"
    continue
  fi
  echo "== role: $ROLE ($QA_ENV_NAME) =="
  adb shell pm clear "$PKG" || true
  adb reverse tcp:8081 tcp:8081 || true
  maestro test -e QA_EMAIL="$EMAIL" -e QA_PASSWORD="$PASS" -e QA_ROLE="$ROLE" \
    qa/maestro/02-role-signin.yaml --format junit \
    --output "$OUT/maestro-$ROLE-junit.xml" > "$OUT/maestro-$ROLE.log" 2>&1
  MEXIT=$?
  echo "maestro $ROLE exit=$MEXIT" | tee "$OUT/maestro-$ROLE-exit.txt"
  if [ "$MEXIT" -ne 0 ]; then
    mkdir -p "$OUT/$TAG"
    not_tested_json "$TAG" "$ROLE" \
      "sign-in flow failed (see maestro-$ROLE.log); crawler not run"
    continue
  fi
  python3 qa/qa_lib.py dismiss-dialogs || true
  maestro test qa/maestro/03-main-screens.yaml --format junit \
    --output "$OUT/maestro-$ROLE-main-junit.xml" > "$OUT/maestro-$ROLE-main.log" 2>&1
  echo "main maestro $ROLE exit=$?" | tee "$OUT/maestro-$ROLE-main-exit.txt"
  AQARI_QA_TAG="$TAG" AQARI_QA_ROLE="$ROLE" \
    python3 qa/run_route_crawler.py > "$OUT/route-crawler-$ROLE.log" 2>&1
  echo "route crawler $ROLE exit=$?" | tee "$OUT/route-crawler-$ROLE-exit.txt"
done

# ── Phase 4: tagged journey scenarios (no real money) ──────────────────
if [ "${QA_RUN_SCENARIOS:-true}" = "true" ]; then
  python3 qa/run_scenarios.py > "$OUT/scenarios.log" 2>&1
  echo "scenarios exit=$?" | tee "$OUT/scenarios-exit.txt"
  tail -30 "$OUT/scenarios.log" || true
else
  mkdir -p "$OUT/scenarios"
  AQARI_QA_TAG=scenarios python3 - <<'PY'
import json, os
row = {"phase": "scenarios", "role": "multi", "screen": "(phase)",
       "step": "whole phase", "status": "NOT TESTED",
       "note": "scenarios disabled by workflow input", "screenshot": "",
       "environment": os.environ.get("AQARI_QA_ENV_LABEL", "")}
data = {"phase": "scenarios", "role": "multi",
        "environment": row["environment"], "pressed": 0,
        "counts": {"PASS": 0, "FAIL": 0, "NOT TESTED": 1}, "rows": [row]}
open(os.path.join(os.environ["AQARI_QA_BASE"], "scenarios",
                  "scenario-results.json"), "w", encoding="utf-8").write(
    json.dumps(data, ensure_ascii=False))
PY
fi
stop_metro

adb logcat -d > "$OUT/logcat.txt" || true
EXPECTED="google-picker,crawler-guest,crawler-mock,scenarios"
for ROLE in $ROLES; do EXPECTED="$EXPECTED,crawler-${QA_ENV_NAME}-${ROLE}"; done
AQARI_QA_EXPECTED_PHASES="$EXPECTED" python3 qa/make_report.py \
  > "$OUT/make-report.log" 2>&1
echo "make_report exit=$?" | tee "$OUT/make-report-exit.txt"
cat "$OUT/REPORT.md" || true
# Partial success is acceptable evidence; the report carries the verdict.
test -f "$OUT/REPORT.md"
