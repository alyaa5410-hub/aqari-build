#!/usr/bin/env python3
"""Local unit tests for the fixed crawler logic (no device needed).

Simulates Android 15 / debug-build dumpsys shapes that made run #1 return
foreground "unknown" after every tap, plus re-location, containment and
app-vs-tool classification. Run: python3 qa/test_qa_lib.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from qa_lib import (APP_READY_RE, PKG, PROFILE_OBSERVATION_SECONDS,
                    adb_text_arg, classify_exception,
                    classify_identity, classify_identity_state,
                    classify_launch_screen,
                    classify_outcome, classify_post_signin,
                    diagnostic_note, is_dev_node, node_on_screen,
                    normalize_status, sent_text_visible, value_matches,
                    find_anr_dialog, node_identity, parse_foreground,
                    relocate, signature_similarity, tap_node)

FAILURES = []


def check(name, got, want):
    ok = got == want
    print(f"{'PASS' if ok else 'FAIL'} {name}: got={got!r} want={want!r}")
    if not ok:
        FAILURES.append(name)


# --- foreground parsing: shapes seen across Android versions/builds ---
check("activity topResumedActivity",
      parse_foreground("    topResumedActivity=ActivityRecord{9f3a u0 "
                       "com.aqari.app/.MainActivity t12}"), PKG)
check("activity mResumedActivity colon",
      parse_foreground("  mResumedActivity: ActivityRecord{abc u0 "
                       "com.aqari.app/com.aqari.app.MainActivity}"), PKG)
check("window mCurrentFocus with activity",
      parse_foreground("mCurrentFocus=Window{dead u0 "
                       "com.aqari.app/com.aqari.app.MainActivity}"), PKG)
check("window mCurrentFocus package only",
      parse_foreground("mCurrentFocus=Window{dead u0 com.aqari.app}"), PKG)
check("window mCurrentFocus extra tokens",
      parse_foreground("mCurrentFocus=Window{dead u0 x1 "
                       "com.aqari.app/.MainActivity}"), PKG)
check("mFocusedApp",
      parse_foreground("mFocusedApp=ActivityRecord{abc u0 "
                       "com.aqari.app/.MainActivity}"), PKG)
check("activity top ACTIVITY line",
      parse_foreground("  ACTIVITY com.aqari.app/.MainActivity abc pid=1"),
      PKG)
check("launcher detected (not unknown)",
      parse_foreground("topResumedActivity=ActivityRecord{a u0 "
                       "com.google.android.apps.nexuslauncher/.NexusLauncher}"),
      "com.google.android.apps.nexuslauncher")
check("chrome detected",
      parse_foreground("mCurrentFocus=Window{a u0 com.android.chrome/"
                       "com.google.android.apps.chrome.Main}"),
      "com.android.chrome")
check("null focus is unknown",
      parse_foreground("mCurrentFocus=null"), "unknown")
check("empty is unknown", parse_foreground("", None), "unknown")
check("activity wins over stale window",
      parse_foreground(
          "topResumedActivity=ActivityRecord{a u0 com.aqari.app/.Main}",
          "mCurrentFocus=Window{b u0 com.android.chrome/.Main}"), PKG)

# --- node identity / re-location / containment ---
def node(text="", desc="", pkg=PKG, rid="", cls="android.widget.Button",
         x=100, y=200):
    return {"text": text, "desc": desc, "package": pkg, "resource_id": rid,
            "class": cls, "clickable": True, "enabled": True,
            "x": x, "y": y, "bounds": "", "w": 80, "h": 40}


target = node(text="بحث", rid="search-btn")
check("relocate exact identity",
      relocate(target, [node(text="بحث", rid="search-btn")])["text"], "بحث")
check("relocate by resource-id after move",
      relocate(target, [node(text="بحث", rid="search-btn", x=500, y=900)])
      ["x"], 500)
check("relocate by label nearest",
      relocate(node(text="التالي"),
               [node(text="التالي", y=300), node(text="التالي", y=900)])
      ["y"], 300)
check("relocate unlabeled by class+bounds",
      relocate(node(), [node(x=110, y=210)])["x"], 110)
check("foreign package never relocated",
      relocate(target, [node(text="بحث", rid="search-btn",
                             pkg="com.google.android.apps.nexuslauncher")]),
      None)
check("missing label is None (tool fail, not stale tap)",
      relocate(node(text="غير موجود"), [node(text="بحث")]), None)
check("identity differs by package",
      node_identity(node(pkg=PKG)) == node_identity(node(pkg="x.y")), False)
try:
    tap_node(node(pkg="com.android.chrome"))
    check("tap_node refuses foreign package", "tapped", "refused")
except ValueError:
    check("tap_node refuses foreign package", "refused", "refused")

# --- app vs tool classification ---
check("crash = FAIL (app)",
      classify_outcome(False, "unknown")[0], "FAIL (app)")
check("crash dialog = FAIL (app)",
      classify_outcome(True, PKG, ["Aqari has stopped"])[0], "FAIL (app)")
check("error screen = FAIL (app)",
      classify_outcome(True, PKG, ["حدث خطأ غير متوقع"])[0], "FAIL (app)")
check("no response = FAIL (app)",
      classify_outcome(True, PKG, [], signature_changed=False)[0],
      "FAIL (tool)")
check("unknown foreground = FAIL (tool)",
      classify_outcome(True, "unknown")[0], "FAIL (tool)")
check("launcher exit = FAIL (tool)",
      classify_outcome(True, "com.google.android.apps.nexuslauncher")[0],
      "FAIL (tool)")
check("healthy tap = PASS",
      classify_outcome(True, PKG, ["الرئيسية"])[0], "PASS")

# --- ANR system dialog (run #3 root cause) ---
LAUNCHER = "com.google.android.apps.nexuslauncher"
anr_nodes = [node(text="Pixel Launcher isn't responding", pkg=LAUNCHER),
             node(text="Close app", pkg=LAUNCHER, y=1200),
             node(text="Wait", pkg=LAUNCHER, y=1400)]
title, btn = find_anr_dialog(anr_nodes)
check("ANR dialog detected", title, "Pixel Launcher isn't responding")
check("ANR prefers Close app button (#17 board fix)", btn["text"], "Close app")
check("no ANR on normal Aqari screen",
      find_anr_dialog([node(text="الرئيسية"), node(text="بحث")]),
      (None, None))
check("Aqari crash text is not system ANR",
      find_anr_dialog([node(text="Aqari isn't responding", pkg=PKG)]),
      (None, None))
check("diagnostic note lists packages",
      LAUNCHER in diagnostic_note(anr_nodes), True)

# --- app readiness (qa-parallel #4 splash/bundle root cause) ---
check("ready regex matches onboarding", bool(APP_READY_RE.search("ابدأ الآن")), True)
check("ready regex matches sign-in field",
      bool(APP_READY_RE.search("رقم الجوال أو البريد الإلكتروني")), True)
check("ready regex rejects splash (no text)", bool(APP_READY_RE.search("")), False)



# --- adb text argument (qa-parallel #6 root cause) ---
# Backslash-escaping typed a literal "\" into the sign-in fields
# (seller\@aqari-qa..., 33-char password), so all role sign-ins failed
# and the run pressed 0 buttons. @ and ! must pass through unescaped.
check("email @ unescaped",
      adb_text_arg("qa20261224.seller@aqari-qa.example.com"),
      "qa20261224.seller@aqari-qa.example.com")
check("password ! unescaped", adb_text_arg("Qa1!abc"), "Qa1!abc")
check("spaces become %s", adb_text_arg("a b"), "a%sb")

# --- canonical FAIL classification (REPORT.md == summary.json) ---
check("bare FAIL is FAIL (app)", normalize_status("FAIL"), "FAIL (app)")
check("FAIL (tool) stays tool", normalize_status("FAIL (tool)"),
      "FAIL (tool)")
check("FAIL (app) stays app", normalize_status("FAIL (app)"), "FAIL (app)")
check("PASS unchanged", normalize_status("PASS"), "PASS")

# --- post-sign-in landing (qa-parallel #7 setup-gate race) ---
check("home landing", classify_post_signin(["الرئيسية", "بحث"]), "home")
check("setup card landing",
      classify_post_signin(["بطاقة بيانات المكتب / المالك", "+99900000001"]),
      "setup-card")
check("sign-in error is other",
      classify_post_signin(["البريد الإلكتروني أو كلمة المرور غير صحيحة"]),
      "other")
check("empty is other", classify_post_signin([]), "other")
check("ready regex matches setup card",
      bool(APP_READY_RE.search("بطاقة بيانات المكتب / المالك")), True)

# --- shard summary line in the job log (2026-12-25) ---
# Artifact reading is blocked, so each shard prints pressed/PASS/FAIL/
# NOT TESTED into its own job log via qa/shard_summary.py (EXIT trap).
import json as _json
import tempfile as _tempfile
from shard_summary import aggregate as _agg, summary_line as _line

with _tempfile.TemporaryDirectory() as _d:
    _p = Path(_d)
    (_p / "sub").mkdir()
    (_p / "sub" / "crawler-results.json").write_text(_json.dumps({
        "phase": "crawler-x", "role": "seller", "pressed": 7,
        "counts": {"PASS": 5, "FAIL": 1, "FAIL (tool)": 1,
                   "NOT TESTED": 2}, "rows": []}), encoding="utf-8")
    (_p / "scenario-results.json").write_text(_json.dumps({
        "phase": "scenarios-e", "role": "multi", "pressed": 3,
        "counts": {"PASS": 3, "FAIL (app)": 0, "FAIL (tool)": 0,
                   "NOT TESTED": 1}, "rows": []}), encoding="utf-8")
    (_p / "summary.json").write_text(_json.dumps({
        "pressed": 999, "rows": []}), encoding="utf-8")
    check("shard summary aggregates phases, bare FAIL=app, "
          "summary.json excluded",
          _agg(_d),
          (10, {"PASS": 8, "FAIL (app)": 1, "FAIL (tool)": 1,
                "NOT TESTED": 3}, 2, 0))
    check("shard summary line shape",
          _line("scenarios-e", _d),
          "SHARD_SUMMARY shard=scenarios-e pressed=10 PASS=8 FAIL=2 "
          "FAIL_APP=1 FAIL_TOOL=1 NOT_TESTED=3 result_files=2 bad_files=0")
with _tempfile.TemporaryDirectory() as _d:
    check("shard summary empty output is honest NOT TESTED, not silent",
          _agg(_d),
          (0, {"PASS": 0, "FAIL (app)": 0, "FAIL (tool)": 0,
               "NOT TESTED": 1}, 0, 0))
    Path(_d, "broken.json").write_text("{not json", encoding="utf-8")
    check("shard summary malformed file counts NOT TESTED",
          _agg(_d),
          (0, {"PASS": 0, "FAIL (app)": 0, "FAIL (tool)": 0,
               "NOT TESTED": 1}, 0, 1))
check("shard summary missing dir is honest NOT TESTED",
      _agg("/nonexistent-qa-output-dir"),
      (0, {"PASS": 0, "FAIL (app)": 0, "FAIL (tool)": 0,
           "NOT TESTED": 1}, 0, 0))

# --- qa-parallel #10 tool fixes ---
check("media picker exit is FAIL (tool), not app",
      normalize_status("FAIL", "ValueError('refusing tap outside "
                       "com.aqari.app: package="
                       "com.google.android.providers.media.module')"),
      "FAIL (tool)")
check("permission controller exit is FAIL (tool)",
      normalize_status("FAIL", "crawler exited app: "
                       "foreground=com.google.android.permissioncontroller"),
      "FAIL (tool)")
check("plain journey FAIL stays app",
      normalize_status("FAIL", "expected text not visible"), "FAIL (app)")
check("classify_exception foreign refusal is tool",
      classify_exception(ValueError("refusing tap outside com.aqari.app")),
      "FAIL (tool)")
check("signature similarity identical", signature_similarity({1,2},{1,2}), 1.0)
check("signature similarity disjoint", signature_similarity({1},{2}), 0.0)
check("signature similarity empty", signature_similarity(set(),set()), 1.0)
check("signature similarity finance-3-like >=0.85",
      signature_similarity(set(range(26)), set(range(25)) | {99}) >= 0.85,
      True)
from make_report import resolve_commit as _rc
check("report commit prefers actual run SHA over stale input",
      _rc({"GITHUB_SHA": "abc123",
           "AQARI_QA_SOURCE_COMMIT": "194f2823b52968ed66c7241d9dc6d7f0f489d5db"}),
      "abc123")
check("report commit falls back to input",
      _rc({"AQARI_QA_SOURCE_COMMIT": "def456"}), "def456")
check("report commit unknown when absent", _rc({}), "unknown")

# --- qa-parallel #11 tool fixes ---
check("on-screen node", node_on_screen(node(y=1200)), True)
check("below-fold node is off screen (signup/add-listing fills)",
      node_on_screen(node(y=3200)), False)
check("above-fold node is off screen", node_on_screen(node(y=-200)), False)
check("LogBox frame is dev node, never tapped",
      is_dev_node(node(text="dataService.ts (7977:20)")), True)
check("LogBoxData is dev node",
      is_dev_node(node(text="addLog, LogBoxData.js:235:39")), True)
check("normal Arabic button is not dev node",
      is_dev_node(node(text="تسجيل الخروج")), False)
check("price text is not dev node",
      is_dev_node(node(text="شقة للبيع 100,000 $")), False)

# --- qa-parallel #12 tool fixes ---
# Chat leak: blocked draft stays in composer EditText; only a sent
# bubble (non-EditText node) proves a leak.
_composer = node(text="0912345678", cls="android.widget.EditText", y=2100)
_banner = node(text="لا يمكن مشاركة أرقام الهاتف داخل المحادثة", y=1900)
_bubble = node(text="0912345678", cls="android.widget.TextView", y=800)
check("leak text in composer only is not a sent message",
      sent_text_visible("0912345678", [_composer, _banner]), None)
check("leak text in sent bubble is detected",
      sent_text_visible("0912345678", [_composer, _bubble])["y"], 800)
check("foreign bubble never counts",
      sent_text_visible("0912345678",
                        [node(text="0912345678", pkg="com.android.chrome")]),
      None)
# Fill verification: exact value only (#12 '...example.com to to to'
# passed the old substring check and reached submit polluted).
check("exact fill value matches",
      value_matches("qa20261224.signup1@gmail.com",
                    "qa20261224.signup1@gmail.com"), True)
check("appended autocomplete pollution rejected",
      value_matches("qa20261224.seller@aqari-qa.example.com to to to",
                    "qa20261224.seller@aqari-qa.example.com"), False)
check("password bullets same length match",
      value_matches("••••••••", "Qa1!abcd"), True)
check("password bullets longer than value rejected",
      value_matches("••••••••••", "Qa1!abcd"), False)
check("empty field does not match", value_matches("", "x"), False)

# --- qa-#39 launch classification (kept) ---
check("guest home launch (#38 log texts)",
      classify_launch_screen(["القائمة", "سوق العقار الموحد (عقاري)",
                              "الإشعارات", "profile",
                              "اكتشف عقارك القادم", "دليل الصفقات"]),
      "guest-home")
check("sign-in launch",
      classify_launch_screen(["أهلاً بك", "رقم الجوال أو البريد الإلكتروني",
                              "كلمة المرور", "تسجيل الدخول"]),
      "sign-in")
check("onboarding launch", classify_launch_screen(["ابدأ الآن", "تخطي"]),
      "onboarding")
check("unknown launch is other", classify_launch_screen([]), "other")

# --- qa-#40 identity states (ChatGPT after #39) ---
# Expected name is seed-proven and passed in; never assumed, and the
# fallback name is never an expected name.
_SEED_NAME = "QA seed seller"
check("observation marks are 5/15/30",
      PROFILE_OBSERVATION_SECONDS, (5, 15, 30))
check("identity loaded: seed name displayed, loading done = PASS",
      classify_identity_state(
          ["حسابي", _SEED_NAME, "نوع الحساب", "تغيير صورة البروفايل"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5)[0], "PASS")
check("identity admin loaded with panel row = PASS",
      classify_identity_state(
          ["حسابي", "QA seed admin", "لوحة إدارة المنصة"],
          "admin", expected_name="QA seed admin", elapsed_s=15)[0],
      "PASS")
check("fallback + loading at 5s = PENDING, signed-in independent",
      classify_identity_state(
          ["حسابي", "جارٍ التحميل…", "مستخدم عقاري",
           "تغيير صورة البروفايل", "فرد"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5)[:2],
      ("PROFILE_LOAD_PENDING", True))
check("fallback + loading at 15s = PENDING",
      classify_identity_state(
          ["حسابي", "جارٍ التحميل…", "مستخدم عقاري", "فرد"],
          "seller", expected_name=_SEED_NAME, elapsed_s=15)[0],
      "PROFILE_LOAD_PENDING")
check("fallback + loading at 30s = PROFILE_LOAD_UNRESOLVED",
      classify_identity_state(
          ["حسابي", "جارٍ التحميل…", "مستخدم عقاري", "فرد"],
          "seller", expected_name=_SEED_NAME, elapsed_s=30)[0],
      "PROFILE_LOAD_UNRESOLVED")
check("fallback is never proof of failure before load ends",
      classify_identity_state(
          ["حسابي", "مستخدم عقاري", "جارٍ التحميل…"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5)[0],
      "PROFILE_LOAD_PENDING")
check("different name after loading done = IDENTITY_FAIL",
      classify_identity_state(
          ["حسابي", "شخص آخر", "نوع الحساب"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5)[0],
      "SIGNIN_IDENTITY_FAIL")
check("fallback after loading done = IDENTITY_FAIL",
      classify_identity_state(
          ["حسابي", "مستخدم عقاري", "نوع الحساب"],
          "seller", expected_name=_SEED_NAME, elapsed_s=15)[0],
      "SIGNIN_IDENTITY_FAIL")
check("admin name loaded but panel row absent, load done = FAIL",
      classify_identity_state(
          ["حسابي", "QA seed admin", "نوع الحساب"],
          "admin", expected_name="QA seed admin", elapsed_s=30)[0],
      "SIGNIN_IDENTITY_FAIL")
check("seller with panel row, load done = IDENTITY_FAIL",
      classify_identity_state(
          ["حسابي", _SEED_NAME, "لوحة إدارة المنصة"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5)[0],
      "SIGNIN_IDENTITY_FAIL")
check("admin row absent while still loading = PENDING not FAIL",
      classify_identity_state(
          ["حسابي", "QA seed admin", "جارٍ التحميل…"],
          "admin", expected_name="QA seed admin", elapsed_s=5)[0],
      "PROFILE_LOAD_PENDING")
check("guest state = IDENTITY_FAIL, never PASS",
      classify_identity_state(
          ["رقم الجوال أو البريد الإلكتروني"], "seller",
          expected_name=_SEED_NAME, elapsed_s=5)[0],
      "SIGNIN_IDENTITY_FAIL")
check("profile request failed with evidence = IDENTITY_FAIL",
      classify_identity_state(
          ["حسابي", "مستخدم عقاري", "جارٍ التحميل…"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5,
          request_state="failed")[0], "SIGNIN_IDENTITY_FAIL")
check("id mismatch with evidence = IDENTITY_FAIL",
      classify_identity_state(
          ["حسابي", _SEED_NAME, "نوع الحساب"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5,
          expected_id_match=False)[0], "SIGNIN_IDENTITY_FAIL")
check("proven session id match = PASS even with fallback name",
      classify_identity_state(
          ["حسابي", "مستخدم عقاري", "نوع الحساب"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5,
          expected_id_match=True)[0], "PASS")
check("no seed-proven expected name = UNRESOLVED at 30, not PASS",
      classify_identity_state(
          ["حسابي", "اسم ما", "نوع الحساب"],
          "seller", expected_name="", elapsed_s=30)[0],
      "PROFILE_LOAD_UNRESOLVED")
check("request layer defaults NOT_AVAILABLE, no inference",
      "request_state=NOT_AVAILABLE" in classify_identity_state(
          ["حسابي", "مستخدم عقاري", "جارٍ التحميل…"],
          "seller", expected_name=_SEED_NAME, elapsed_s=5)[2], True)
check("wrapper: seed name ok",
      classify_identity(["حسابي", _SEED_NAME, "نوع الحساب"],
                        "seller", expected_name=_SEED_NAME)[0], True)
check("wrapper: no expected name never ok",
      classify_identity(["حسابي", _SEED_NAME, "نوع الحساب"],
                        "seller")[0], False)
check("wrapper: guest never passes",
      classify_identity(["رقم الجوال أو البريد الإلكتروني"], "seller",
                        expected_name=_SEED_NAME)[0], False)

print(f"\n{len(FAILURES)} failures" if FAILURES else "\nALL PASS")
sys.exit(1 if FAILURES else 0)
