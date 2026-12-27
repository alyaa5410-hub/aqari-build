#!/usr/bin/env python3
"""Aggregate QA results under AQARI_QA_BASE into REPORT.md + summary.json
with SEPARATE, honest denominators (qa-one-day #2 reported one blended
total, 2 empty Maestro PASS, 0 pressed, and "screenshots attached" with
0 PNGs in the zip — none of that may recur):

  inventory      534 press sites / 506 functionally unique / 184 critical
                 (board inventory; context denominator, not a result)
  journeys       strict PASS / 25 Maestro critical flows
                 (+ wave 1 / wave 2 split only if rows carry `wave`)
  api allowed    PASS / 37 and api denied PASS / 37, separately
  pressed        real Maestro taps measured from flow rows/logs; if any
                 flow is unmeasured the total is a lower bound, and if
                 nothing was measured it says "غير مقاس", never 0 invented
  screenshots    count of non-empty PNG files actually under BASE
  classification PASS / FAIL (app) / FAIL (backend) / FAIL (tool) /
                 FAIL (plan) / NOT TESTED, each
                 with its reason; missing flows/operations are filled
                 in as NOT TESTED so denominators never shrink silently

Strict journey PASS: phase=maestro-critical row with status PASS AND
taps_executed > 0 AND asserts_executed > 0. A PASS row without that
evidence (empty flow, legacy row) is downgraded to NOT TESTED here too,
so the report cannot resurrect run #2's empty PASSes.

API halves: structured row fields are the assumed interface with
run_api_matrix.py (edited in parallel):
  "allowed_outcome": "ok|rejected|tool|na|not_tested"
  "denied_outcome":  "ok|rejected|tool|na|not_tested"
The same tokens embedded in the note ("allowed_outcome=ok
denied_outcome=rejected") are also parsed, as are the existing
guard-only note shapes. A half with no structured evidence is
NOT TESTED (unstructured), counted and disclosed — never guessed.
Allowed: ok=PASS, rejected=FAIL (app), tool=FAIL (tool).
Denied:  rejected=PASS, ok=FAIL (app), tool=FAIL (tool).

Env: AQARI_QA_BASE, AQARI_QA_ENV_LABEL, QA_ENV_NAME,
AQARI_QA_SOURCE_COMMIT (declared Aqari app commit),
AQARI_QA_APP_SHA (override), AQARI_QA_TOOLS_SHA (override),
GITHUB_SHA (actual run/tools commit), AQARI_QA_EXPECTED_PHASES.
"""
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

BASE = Path(os.environ.get("AQARI_QA_BASE", "qa-output"))
ENV_LABEL = os.environ.get("AQARI_QA_ENV_LABEL",
                           "staging (تجريبي — لا يثبت الإنتاج)")
ENV_NAME = os.environ.get("QA_ENV_NAME", "staging")

INVENTORY = {"press_sites": 534, "unique": 506, "critical": 184}
EXPECTED_FLOWS = [
    "01-auth-signin", "02-auth-signup-otp", "03-auth-password",
    "04-seller-add-listing", "05-seller-edit-my-listings",
    "06-buyer-request-property", "07-buyer-offer", "08-deal-parties",
    "09-deal-payments", "10-deal-meeting-video", "11-chat",
    "12-contract", "13-witness", "14-lawyer-assign-review",
    "15-lawyer-verify", "16-premium", "17-deals-review-guide",
    "18-admin-part1", "19-admin-part2", "20-admin-part3",
    "21-admin-part4", "22-admin-part5", "23-admin-part6",
    "24-admin-part7", "25-admin-part8",
]
EXPECTED_API = [f"API-{i:02d}" for i in range(1, 38)]
STATUSES = ("PASS", "FAIL (app)", "FAIL (backend)", "FAIL (tool)",
            "FAIL (plan)", "NOT TESTED")


def resolve_commit(env=None):
    """Actual run commit wins over the workflow input default."""
    env = os.environ if env is None else env
    return (env.get("GITHUB_SHA") or env.get("AQARI_QA_RUN_COMMIT")
            or env.get("AQARI_QA_SOURCE_COMMIT") or "unknown")


COMMIT = resolve_commit()
def _app_sha():
    # qa/app-sha.txt is updated with every app sync into aqari-build;
    # it wins over the workflow's declared default, which went stale
    # (608c608 declared while the build already carried guest browsing).
    for cand in (Path("qa/app-sha.txt"), BASE / "app-sha.txt"):
        try:
            m = re.search(r"[0-9a-f]{40}", cand.read_text(
                encoding="utf-8"))
            if m:
                return m.group(0)
        except Exception:
            pass
    return (os.environ.get("AQARI_QA_APP_SHA")
            or os.environ.get("AQARI_QA_SOURCE_COMMIT", "unknown"))


APP_SHA = _app_sha()
TOOLS_SHA = os.environ.get("AQARI_QA_TOOLS_SHA") or COMMIT

DENYLIST_NEVER = [
    "دفع / عربون / تأكيد دفع / رفع إيصال (مال حقيقي)",
    "حذف حساب / حذف إعلان / حذف طلب",
    "توقيع عقد / توقيع شاهد",
    "صرف / توزيع مستحقات / اعتماد نهائي (محامٍ/مكتب/بريميوم)",
    "حظر / إيقاف / استعادة حساب، منح/سحب صلاحية",
    "إلغاء صفقة، تأكيد استلام، رفض عرض/طلب من الزاحف",
    "اشتراك مدفوع / شراء (Play Billing)",
    "Push فعلي FCM/APNs وiOS (يحتاج جهازًا حقيقيًا)",
    "إكمال دخول Google بحساب فعلي (المنتقي فقط يُفحص آليًا)",
]

FOREIGN_EXIT_MARKERS = (
    "refusing tap outside", "crawler exited app", "foreground=com.",
    "foreground=org.", "media.module", "permissioncontroller",
)


def normalize_status(status, note=""):
    if status in ("FAIL (backend)", "FAIL (plan)"):
        return status
    if status in ("FAIL", "FAIL (app)") and any(
            m in (note or "") for m in FOREIGN_EXIT_MARKERS):
        return "FAIL (tool)"
    return "FAIL (app)" if status == "FAIL" else status


def normalize_counts(counts):
    out = {}
    for k, v in (counts or {}).items():
        out[normalize_status(k)] = out.get(normalize_status(k), 0) + v
    return out


def strict_journey(row):
    """Downgrade evidence-free Maestro PASS to NOT TESTED."""
    if row.get("phase") != "maestro-critical" or row["status"] != "PASS":
        return row
    taps, asserts = row.get("taps_executed"), row.get("asserts_executed")
    verified = row.get("taps_verified", taps)
    if isinstance(taps, int) and taps > 0 and isinstance(asserts, int) \
            and asserts > 0 and isinstance(verified, int) and verified > 0:
        return row
    row = dict(row)
    row["status"] = "NOT TESTED"
    row["note"] = (f"strict PASS refused: taps_executed={taps} "
                   f"asserts_executed={asserts} (flow without a proven "
                   f"tap+assert is not PASS) | {row.get('note', '')}")
    return row


def api_halves(row):
    """(allowed_status, denied_status, structured?) for one API row."""
    note = row.get("note", "") or ""
    allowed = row.get("allowed_outcome")
    denied = row.get("denied_outcome")
    if not allowed:
        m = re.search(r"allowed_outcome=(\w+)", note)
        allowed = m.group(1) if m else None
    if not denied:
        m = re.search(r"denied_outcome=(\w+)", note)
        denied = m.group(1) if m else None
    if allowed or denied:
        a_map = {"ok": "PASS", "rejected": "FAIL (backend)",
                 "tool": "FAIL (tool)"}
        d_map = {"rejected": "PASS", "ok": "FAIL (app)",
                 "tool": "FAIL (tool)"}
        return (a_map.get(allowed, "NOT TESTED"),
                d_map.get(denied, "NOT TESTED"), True)
    # Existing guard-only note shapes are explicit enough to classify:
    # the denied half was attempted, the allowed half was not.
    if note.startswith("guard rejected") \
            and "allowed-state half NOT TESTED" in note:
        return "NOT TESTED", "PASS", True
    if "SUCCEEDED in forbidden state" in note:
        return "NOT TESTED", "FAIL (app)", True
    return "NOT TESTED", "NOT TESTED", False


def count_screenshots():
    shots = []
    if BASE.exists():
        for p in sorted(BASE.rglob("*.png")):
            size = p.stat().st_size
            if size > 0:
                shots.append({"path": str(p.relative_to(BASE)),
                              "bytes": size})
    return shots


def main():
    files = sorted(BASE.rglob("*.json")) if BASE.exists() else []
    phases, rows = [], []
    legacy_pressed = 0
    for f in files:
        if f.name in ("summary.json", "preflight.json",
                      "preflight-api.json"):
            continue
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except Exception as e:
            phases.append({"phase": str(f), "error": repr(e)})
            continue
        if "rows" not in data:
            continue
        phases.append({"phase": data.get("phase"), "role": data.get("role"),
                       "pressed": data.get("pressed", 0),
                       "counts": normalize_counts(data.get("counts", {})),
                       "file": str(f)})
        if data.get("phase") != "maestro-critical":
            legacy_pressed += data.get("pressed", 0) or 0
        for r in data["rows"]:
            r = dict(r)
            r["status"] = normalize_status(r.get("status", "NOT TESTED"),
                                           r.get("note", ""))
            r.setdefault("phase", data.get("phase"))
            if not r.get("role"):
                r["role"] = (r.get("allowed_roles") or data.get("role")
                             or "multi")
            if not r.get("screen"):
                r["screen"] = r.get("operation") or r.get("id") \
                    or data.get("phase") or "(unknown)"
            if not r.get("step"):
                r["step"] = r.get("id") or r.get("operation") \
                    or r["screen"]
            r.setdefault("note", "")
            r.setdefault("screenshot", "")
            rows.append(strict_journey(r))

    # Fill denominators: missing journeys / API ops are NOT TESTED.
    journey_rows = {r["step"]: r for r in rows
                    if r.get("phase") == "maestro-critical"}
    for flow in EXPECTED_FLOWS:
        if flow not in journey_rows:
            r = {"phase": "maestro-critical", "role": "multi",
                 "screen": flow, "step": flow, "status": "NOT TESTED",
                 "note": "no result row produced (gate/stage stopped "
                         "before this flow, or phase file missing)",
                 "screenshot": "", "taps_executed": None,
                 "asserts_executed": None, "wave": None,
                 "critical_buttons_pressed": []}
            rows.append(r)
            journey_rows[flow] = r
    api_rows = {r.get("id") or r["step"]: r for r in rows
                if r.get("phase") == "api-matrix"}
    for op in EXPECTED_API:
        if op not in api_rows:
            r = {"phase": "api-matrix", "role": "multi", "screen": op,
                 "step": op, "id": op, "status": "NOT TESTED",
                 "note": "no result row produced (gate/stage stopped "
                         "before API matrix, or phase file missing)",
                 "screenshot": ""}
            rows.append(r)
            api_rows[op] = r

    expected = [p for p in os.environ.get(
        "AQARI_QA_EXPECTED_PHASES", "").split(",") if p]
    seen = {p["phase"] for p in phases}
    if (BASE / "preflight" / "preflight.json").exists():
        seen.add("preflight")
    missing = [p for p in expected if p not in seen]
    # Phase counts recomputed from final rows (strict downgrades and
    # filled NOT TESTED rows included), never stale file counters.
    for p in phases:
        if "error" not in p:
            p["counts"] = {s: sum(1 for r in rows
                                  if r.get("phase") == p["phase"]
                                  and r["status"] == s)
                           for s in STATUSES}

    # --- denominators -------------------------------------------------
    rerun_flows = []
    try:
        rerun_flows = [ln.strip() for ln in Path(
            "qa/rerun-flows.txt").read_text(encoding="utf-8").splitlines()
            if ln.strip() and not ln.strip().startswith("#")]
    except Exception:
        rerun_flows = []
    if rerun_flows:
        # Rerun denominator: only the undecided flows rerun; PASS flows
        # from #10 (gate, 01) are not repeated and not counted here.
        journeys = [journey_rows.get(f) or {
            "phase": "maestro-critical", "role": "multi", "screen": f,
            "step": f, "status": "NOT TESTED",
            "note": "rerun flow produced no result row",
            "screenshot": "", "taps_executed": None, "wave": None,
            "critical_buttons_pressed": []} for f in rerun_flows]
    else:
        journeys = [journey_rows[f] for f in EXPECTED_FLOWS]
    journey_counts = {s: sum(r["status"] == s for r in journeys)
                      for s in STATUSES}
    waves = {}
    for w in (1, 2):
        wr = [r for r in journeys if r.get("wave") == w]
        if wr:
            waves[str(w)] = {
                "flows": len(wr),
                "counts": {s: sum(r["status"] == s for r in wr)
                           for s in STATUSES}}
    unmarked_wave = sum(1 for r in journeys if r.get("wave") not in (1, 2))

    # API rerun denominator: only undecided ops in qa/api-rerun.txt;
    # PASS ops from #12 are not repeated and not counted here.
    api_rerun = []
    try:
        api_rerun = [ln.strip() for ln in Path(
            "qa/api-rerun.txt").read_text(encoding="utf-8").splitlines()
            if ln.strip() and not ln.strip().startswith("#")]
    except Exception:
        api_rerun = []
    api_ops = [op for op in api_rerun if op in EXPECTED_API] \
        or EXPECTED_API
    api_list = [api_rows[op] for op in api_ops]
    api_counts = {s: sum(r["status"] == s for r in api_list)
                  for s in STATUSES}
    halves = [api_halves(r) for r in api_list]
    allowed_counts = {s: sum(h[0] == s for h in halves) for s in STATUSES}
    denied_counts = {s: sum(h[1] == s for h in halves) for s in STATUSES}
    unstructured_halves = sum(1 for h in halves if not h[2])

    measured = [r["taps_executed"] for r in journeys
                if isinstance(r.get("taps_executed"), int)]
    unmeasured_flows = len(journeys) - len(measured)
    if measured or legacy_pressed:
        pressed_measured = sum(measured) + legacy_pressed
        pressed_complete = unmeasured_flows == 0
    else:
        pressed_measured = None
        pressed_complete = False
    critical_pressed = sorted({b for r in journeys
                               for b in (r.get(
                                   "critical_buttons_pressed") or [])})

    screenshots = count_screenshots()
    preflight = None
    pf_path = BASE / "preflight" / "preflight.json"
    if pf_path.exists():
        try:
            preflight = json.loads(pf_path.read_text(encoding="utf-8"))
        except Exception as e:
            preflight = {"status": "FAIL", "reason": f"unreadable: {e}"}

    by_role, by_screen = defaultdict(lambda: defaultdict(int)), \
        defaultdict(lambda: defaultdict(int))
    for r in rows:
        by_role[r["role"]][r["status"]] += 1
        by_screen[r["screen"]][r["status"]] += 1
    totals = {s: sum(1 for r in rows if r["status"] == s) for s in STATUSES}
    fails = [r for r in rows if r["status"].startswith("FAIL")]
    phase_notes = [r for r in rows if r["status"] == "NOT TESTED"
                   and r["screen"] == "(phase)"]
    not_tested = [r for r in rows if r["status"] == "NOT TESTED"]

    denominators = {
        "inventory": INVENTORY,
        "journeys": {"denominator": len(journeys),
                     "counts": journey_counts,
                     "strict_pass": journey_counts["PASS"],
                     "waves": waves, "wave_unmarked_flows": unmarked_wave},
        "api": {"denominator": len(api_ops), "counts": api_counts,
                "allowed": {"denominator": len(api_ops),
                            "counts": allowed_counts},
                "denied": {"denominator": len(api_ops),
                           "counts": denied_counts},
                "unstructured_half_rows": unstructured_halves},
        "pressed": {"measured_taps": pressed_measured,
                    "complete": pressed_complete,
                    "measured_flows": len(measured),
                    "unmeasured_flows": unmeasured_flows,
                    "critical_buttons_proven": critical_pressed,
                    "critical_denominator": INVENTORY["critical"]},
        "screenshots": {"count": len(screenshots), "files": screenshots},
    }
    summary = {
        "environment": ENV_LABEL, "environment_name": ENV_NAME,
        "app_sha": APP_SHA, "tools_sha": TOOLS_SHA,
        "source_commit": COMMIT, "run_commit": COMMIT,
        "aqari_main_commit_declared": APP_SHA,
        "buttons_actually_pressed": pressed_measured,
        "pressed_complete": pressed_complete,
        "preflight": preflight,
        "denominators": denominators,
        "totals": totals, "phases": phases, "missing_phases": missing,
        "by_role": {k: dict(v) for k, v in sorted(by_role.items())},
        "by_screen": {k: dict(v) for k, v in sorted(by_screen.items())},
        "fails": fails, "phase_not_tested": phase_notes,
        "denylist_never_pressed": DENYLIST_NEVER,
    }
    BASE.mkdir(parents=True, exist_ok=True)
    (BASE / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")

    if pressed_measured is None:
        pressed_line = ("**أزرار ضُغطت فعلًا: غير مقاس** (لا عدّ ضغطات "
                        "Maestro مقاس في النتائج — لا صفر مخترع)")
    elif pressed_complete:
        pressed_line = f"**أزرار ضُغطت فعلًا: {pressed_measured}** (مقاس كاملًا)"
    else:
        pressed_line = (f"**أزرار ضُغطت فعلًا: ≥{pressed_measured}** "
                        f"(قياس جزئي: {len(measured)}/{len(journeys)} مسارًا مقاسًا، "
                        f"{unmeasured_flows} غير مقاس)")
    lines = [
        "# عقاري — تقرير اختبار اليوم الواحد (مقامات منفصلة)",
        "",
        f"- البيئة: **{ENV_LABEL}** (`{ENV_NAME}`)",
        f"- SHA تطبيق عقاري المعلن: `{APP_SHA}`",
        f"- SHA أدوات/كود التشغيل الفعلي: `{TOOLS_SHA}`",
    ]
    if preflight:
        lines.append(f"- بوابة الفحص المسبق: **{preflight.get('status')}** "
                     f"— {preflight.get('reason', '')}")
        for c in preflight.get("checks", []):
            lines.append(f"  - {c.get('name')}: {c.get('status')} — "
                         f"{c.get('note')}")
    else:
        lines.append("- بوابة الفحص المسبق: **NOT TESTED** (لا ملف "
                     "preflight/preflight.json في النتائج)")
    lines += [
        "",
        "## المقامات (لا رقم واحد مضلل)",
        "",
        f"- الجرد المرجعي: **{INVENTORY['press_sites']} موقع ضغط / "
        f"{INVENTORY['unique']} فريد وظيفيًا / {INVENTORY['critical']} حرجًا**",
        f"- رحلات Maestro الحرجة (PASS صارم = ضغط+تحقق مثبتان): "
        f"**{journey_counts['PASS']}/{len(journeys)}** · FAIL (app) "
        f"{journey_counts['FAIL (app)']} · FAIL (backend) "
        f"{journey_counts['FAIL (backend)']} · FAIL (tool) "
        f"{journey_counts['FAIL (tool)']} · FAIL (plan) "
        f"{journey_counts['FAIL (plan)']} · NOT TESTED "
        f"{journey_counts['NOT TESTED']}",
    ]
    if waves:
        for w in sorted(waves):
            c = waves[w]["counts"]
            lines.append(f"  - موجة {w}: PASS صارم {c['PASS']}/"
                         f"{waves[w]['flows']} · FAIL (app) "
                         f"{c['FAIL (app)']} · FAIL (tool) "
                         f"{c['FAIL (tool)']} · NOT TESTED "
                         f"{c['NOT TESTED']}")
        if unmarked_wave:
            lines.append(f"  - مسارات بلا علامة موجة: {unmarked_wave} "
                         "(خارج تقسيم الموجات)")
    else:
        lines.append("  - الموجات: غير معلّمة في النتائج (`wave` غائب) — "
                     "لا تقسيم موجة1/موجة2 مخترع")
    lines += [
        f"- API/RLS الكلي: PASS {api_counts['PASS']}/37 · FAIL (app) "
        f"{api_counts['FAIL (app)']} · FAIL (backend) "
        f"{api_counts['FAIL (backend)']} · FAIL (tool) "
        f"{api_counts['FAIL (tool)']} · FAIL (plan) "
        f"{api_counts['FAIL (plan)']} · NOT TESTED "
        f"{api_counts['NOT TESTED']}",
        f"  - النصف المسموح: PASS **{allowed_counts['PASS']}/37** · "
        f"FAIL (app) {allowed_counts['FAIL (app)']} · FAIL (tool) "
        f"{allowed_counts['FAIL (tool)']} · NOT TESTED "
        f"{allowed_counts['NOT TESTED']}",
        f"  - النصف الممنوع: PASS **{denied_counts['PASS']}/37** · "
        f"FAIL (app) {denied_counts['FAIL (app)']} · FAIL (tool) "
        f"{denied_counts['FAIL (tool)']} · NOT TESTED "
        f"{denied_counts['NOT TESTED']}",
    ]
    if unstructured_halves:
        lines.append(f"  - تنبيه: {unstructured_halves}/37 عملية بلا "
                     "allowed_outcome/denied_outcome مهيكلة؛ نصفاها "
                     "NOT TESTED في التقسيم أعلاه لا تخمينًا")
    lines += [
        f"- {pressed_line}",
        f"- أزرار حرجة مثبت ضغطها بمعرّف BTN: "
        f"**{len(critical_pressed)}/{INVENTORY['critical']}**"
        + (f" ({', '.join(critical_pressed)})" if critical_pressed
           else " (لا معرّفات BTN مثبتة في النتائج)"),
        f"- لقطات شاشة محفوظة فعلًا (PNG غير فارغ): "
        f"**{len(screenshots)}**"
        + ("" if screenshots else
           " — **لا لقطات؛ الفرز البصري غير ممكن ولا يُدّعى عكسه**"),
        "",
        "- FAIL (app) = عطل تطبيق؛ FAIL (backend) = رفض خلفية لعملية مشروعة؛ "
        "FAIL (tool) = أداة/رصد؛ FAIL (plan) = توقع خطة خاطئ، "
        "لا يُحسب على التطبيق ولا يثبت سلامته.",
        "- قاعدة الحكم: مسار بلا ضغط أو بلا تحقق لا يُحسب PASS؛ "
        "الغائب/الممنوع = NOT TESTED بسبب.",
        "",
        "## المراحل",
        "",
        "| المرحلة | الدور | PASS | FAIL (app) | FAIL (tool) | NOT TESTED |",
        "|---|---|---:|---:|---:|---:|",
    ]
    for p in phases:
        c = p.get("counts", {})
        if "error" in p:
            lines.append(f"| {p.get('phase')} | — | 0 | 0 | 0 | "
                         f"NOT TESTED (ملف غير مقروء: {p['error']}) |")
            continue
        lines.append(f"| {p.get('phase')} | {p.get('role')} | "
                     f"{c.get('PASS', 0)} | {c.get('FAIL (app)', 0)} | "
                     f"{c.get('FAIL (tool)', 0)} | "
                     f"{c.get('NOT TESTED', 0)} |")
    for m in missing:
        lines.append(f"| {m} | — | 0 | 0 | 0 | NOT TESTED (لم تُنتج "
                     "ملف نتائج — بوابة/أسرار/مرحلة غائبة) |")
    lines += ["", "## لكل دور", "",
              "| الدور | PASS | FAIL (app) | FAIL (tool) | NOT TESTED |",
              "|---|---:|---:|---:|---:|"]
    for role, c in sorted(by_role.items()):
        lines.append(f"| {role} | {c['PASS']} | {c['FAIL (app)']} | "
                     f"{c['FAIL (tool)']} | {c['NOT TESTED']} |")
    lines += ["", f"## الفشل ({len(fails)})", ""]
    if not fails:
        lines.append("لا FAIL مسجل (لا يعني اكتمالًا: راجع NOT TESTED).")
    for i, r in enumerate(fails, 1):
        lines.append(f"{i}. [{r['status']}] [{r['role']}] {r['screen']} "
                     f":: {r['step']} — {r['note']} — لقطة: "
                     f"`{r['screenshot'] or 'لا لقطة'}`")
    lines += ["", f"## NOT TESTED بأسبابها ({len(not_tested)})", ""]
    for r in not_tested:
        lines.append(f"- [{r.get('phase')}] {r['step']}: {r['note']}")
    if screenshots:
        lines += ["", f"## اللقطات ({len(screenshots)})", ""]
        lines += [f"- `{s['path']}` ({s['bytes']} بايت)"
                  for s in screenshots]
    lines += ["", "## قائمة المنع — NOT TESTED بالتصميم (لم تُضغط أبدًا)", ""]
    lines += [f"- {item}" for item in DENYLIST_NEVER]
    lines += ["",
              "ملاحظة بيئة: نتيجة staging تُوسم دائمًا «تجريبي — لا يثبت "
              "الإنتاج»؛ لا تعميم على الإنتاج أو النسخة النهائية أو جهاز "
              "حقيقي."]
    (BASE / "REPORT.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"journeys strict PASS {journey_counts['PASS']}/{len(journeys)} "
          f"api allowed {allowed_counts['PASS']}/37 "
          f"denied {denied_counts['PASS']}/37 "
          f"pressed={pressed_measured} complete={pressed_complete} "
          f"screenshots={len(screenshots)} totals={totals} "
          f"missing_phases={missing}")
    print(BASE / "REPORT.md")
    return 1 if fails or missing else 0


if __name__ == "__main__":
    sys.exit(main())
