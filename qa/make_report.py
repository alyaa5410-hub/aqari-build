#!/usr/bin/env python3
"""Aggregate all QA result JSONs under AQARI_QA_BASE into REPORT.md +
summary.json: buttons actually pressed, PASS/FAIL/NOT TESTED per role and
per screen, FAIL list with screenshot paths, denylist NOT TESTED section.

A press counts only from crawler/scenario `pressed` counters (actual taps).
Missing phase files are reported NOT TESTED, never silently omitted.
Env: AQARI_QA_BASE, AQARI_QA_ENV_LABEL, AQARI_QA_SOURCE_COMMIT,
AQARI_QA_EXPECTED_PHASES (comma list of phase tags to account for).
"""
import json
import os
import sys
from collections import defaultdict
from pathlib import Path

BASE = Path(os.environ.get("AQARI_QA_BASE", "qa-output"))
ENV_LABEL = os.environ.get("AQARI_QA_ENV_LABEL",
                           "staging (تجريبي — لا يثبت الإنتاج)")
def resolve_commit(env=None):
    """Actual run commit wins over the workflow input default.
    qa-parallel #10 reported source 194f282 (stale workflow default)
    while the run tree was far newer. GITHUB_SHA is the commit the
    workflow actually checked out and tested; the input is kept only
    as the declared Aqari main commit, never as the tested tree."""
    env = os.environ if env is None else env
    return (env.get("GITHUB_SHA") or env.get("AQARI_QA_RUN_COMMIT")
            or env.get("AQARI_QA_SOURCE_COMMIT") or "unknown")


COMMIT = resolve_commit()
MAIN_COMMIT = os.environ.get("AQARI_QA_SOURCE_COMMIT", "unknown")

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
    """Same canonical rule as qa_lib.normalize_status: bare FAIL from a
    legacy phase file is FAIL (app) everywhere — summary.json and
    REPORT.md must never classify the same row differently. Leaving
    com.aqari.app (picker/permission/browser) is FAIL (tool)."""
    if status in ("FAIL", "FAIL (app)") and any(m in (note or "")
                                 for m in FOREIGN_EXIT_MARKERS):
        return "FAIL (tool)"
    return "FAIL (app)" if status == "FAIL" else status


def normalize_counts(counts):
    out = {}
    for k, v in (counts or {}).items():
        out[normalize_status(k)] = out.get(normalize_status(k), 0) + v
    return out


def main():
    files = sorted(BASE.rglob("*.json"))
    phases, rows = [], []
    pressed_total = 0
    for f in files:
        if f.name == "summary.json":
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
        pressed_total += data.get("pressed", 0) or 0
        for r in data["rows"]:
            # qa-parallel rows carry role/screen/step/screenshot;
            # qa-one-day api-matrix rows carry id/operation/
            # allowed_roles instead. Normalize both shapes so the
            # aggregate never dies on a missing key (qa-one-day #1
            # KeyError 'role' produced no REPORT.md/summary.json).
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
            rows.append(r)
    expected = [p for p in os.environ.get(
        "AQARI_QA_EXPECTED_PHASES", "").split(",") if p]
    seen = {p["phase"] for p in phases}
    missing = [p for p in expected if p not in seen]

    by_role, by_screen = defaultdict(lambda: defaultdict(int)), \
        defaultdict(lambda: defaultdict(int))
    for r in rows:
        by_role[r["role"]][r["status"]] += 1
        by_screen[r["screen"]][r["status"]] += 1
    totals = {s: sum(1 for r in rows if r["status"] == s)
              for s in ("PASS", "FAIL (app)", "FAIL (tool)",
                        "NOT TESTED")}
    fails = [r for r in rows if r["status"].startswith("FAIL")]
    # qa-parallel #11: 14 zero shards were a bare NOT TESTED 1 with
    # the reason buried in the phase file; surface phase-level
    # NOT TESTED reasons in summary+report, never silent.
    phase_notes = [r for r in rows if r["status"] == "NOT TESTED"
                   and r["screen"] == "(phase)"]

    summary = {
        "environment": ENV_LABEL, "source_commit": COMMIT,
        "run_commit": COMMIT, "aqari_main_commit_declared": MAIN_COMMIT,
        "buttons_actually_pressed": pressed_total,
        "totals": totals, "phases": phases, "missing_phases": missing,
        "by_role": {k: dict(v) for k, v in sorted(by_role.items())},
        "by_screen": {k: dict(v) for k, v in sorted(by_screen.items())},
        "fails": fails, "phase_not_tested": phase_notes,
        "denylist_never_pressed": DENYLIST_NEVER,
    }
    BASE.mkdir(parents=True, exist_ok=True)
    (BASE / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")

    lines = [
        "# عقاري — تقرير اختبار الأزرار الشامل (محاكي أندرويد)",
        "",
        f"- البيئة: **{ENV_LABEL}**",
        f"- كود التشغيل الفعلي (aqari-build): `{COMMIT}`",
        f"- كود عقاري الرئيسي المعلن عند الإطلاق: `{MAIN_COMMIT}`",
        f"- **أزرار ضُغطت فعلًا: {pressed_total}**",
        f"- المجموع: PASS ‏{totals['PASS']} · FAIL (app) "
        f"‏{totals['FAIL (app)']} · FAIL (tool) "
        f"‏{totals['FAIL (tool)']} · NOT TESTED ‏{totals['NOT TESTED']}",
        "- FAIL (app) = عطل تطبيق حقيقي؛ FAIL (tool) = خروج الزاحف من "
        "التطبيق/تعذر الرصد، لا يُحسب على التطبيق.",
        "- قاعدة الحكم: لا PASS لما لم يُضغط؛ الغائب/الممنوع = NOT TESTED.",
        "",
        "## المراحل",
        "",
        "| المرحلة | الدور | مضغوط فعلًا | PASS | FAIL (app) | FAIL (tool) | NOT TESTED |",
        "|---|---|---:|---:|---:|---:|---:|",
    ]
    for p in phases:
        c = p.get("counts", {})
        lines.append(f"| {p.get('phase')} | {p.get('role')} | "
                     f"{p.get('pressed', 0)} | {c.get('PASS', 0)} | "
                     f"{c.get('FAIL (app)', 0)} | "
                     f"{c.get('FAIL (tool)', 0)} | "
                     f"{c.get('NOT TESTED', 0)} |")
    for m in missing:
        lines.append(f"| {m} | — | 0 | 0 | 0 | 0 | NOT TESTED (لم تُنتج "
                     "ملف نتائج — أسرار/مرحلة غائبة) |")
    lines += ["", "## لكل دور", "",
              "| الدور | PASS | FAIL (app) | FAIL (tool) | NOT TESTED |", "|---|---:|---:|---:|---:|"]
    for role, c in sorted(by_role.items()):
        lines.append(f"| {role} | {c['PASS']} | "
                     f"{c['FAIL (app)']} | {c['FAIL (tool)']} | "
                     f"{c['NOT TESTED']} |")
    lines += ["", "## لكل شاشة", "",
              "| الشاشة/المسار | PASS | FAIL (app) | FAIL (tool) | NOT TESTED |",
              "|---|---:|---:|---:|---:|"]
    for screen, c in sorted(by_screen.items()):
        lines.append(f"| {screen} | {c['PASS']} | "
                     f"{c['FAIL (app)']} | {c['FAIL (tool)']} | "
                     f"{c['NOT TESTED']} |")
    lines += ["", f"## الفشل ({len(fails)}) — لقطات مرفقة في artifacts", ""]
    if not fails:
        lines.append("لا FAIL مسجل في هذه الجولة (لا يعني اكتمالًا: راجع "
                     "NOT TESTED).")
    for i, r in enumerate(fails, 1):
        lines.append(f"{i}. [{r['role']}] {r['screen']} :: {r['step']} — "
                     f"{r['note']} — لقطة: `{r['screenshot'] or 'لا لقطة'}`")
    if phase_notes:
        lines += ["", f"## مراحل NOT TESTED بأسبابها ({len(phase_notes)})", ""]
        for r in phase_notes:
            lines.append(f"- [{r['phase']}] {r['role']}: {r['note']}")
    lines += ["", "## قائمة المنع — NOT TESTED بالتصميم (لم تُضغط أبدًا)", ""]
    lines += [f"- {item}" for item in DENYLIST_NEVER]
    lines += ["",
              "ملاحظة بيئة: نتيجة staging تُوسم دائمًا «تجريبي — لا يثبت "
              "الإنتاج»؛ نتيجة الإنتاج بحسابات موسومة وبلا مال حقيقي ولا "
              "تغني عن اختبار جهاز احمد والبناء النهائي الموقّع."]
    (BASE / "REPORT.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"pressed={pressed_total} totals={totals} "
          f"missing_phases={missing}")
    print(BASE / "REPORT.md")
    return 1 if fails or missing else 0


if __name__ == "__main__":
    sys.exit(main())
