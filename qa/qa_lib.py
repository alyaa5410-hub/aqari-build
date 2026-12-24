#!/usr/bin/env python3
"""Shared ADB/UIAutomator helpers for Aqari full button QA (GitHub emulator).

Honesty contract: a step is PASS only if it was actually executed and its
post-condition was observed on screen; FAIL if executed and the expected
result was not observed (screenshot attached); NOT TESTED if a precondition
(secret, tagged data id, selector) was absent. Nothing here fabricates a
press. Credentials are read from environment variables only and never
written to any output file.
"""
import csv
import json
import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PKG = "com.aqari.app"
ADB = os.environ.get("ADB", "adb")
BASE = Path(os.environ.get("AQARI_QA_BASE", "qa-output"))
ENV_LABEL = os.environ.get("AQARI_QA_ENV_LABEL", "staging (تجريبي — لا يثبت الإنتاج)")

# Crawler denylist: never pressed by the generic crawler. Some of these are
# pressed only inside explicit tagged scenarios (publish, chat send, accept
# offer, PDF share/download); the rest are never pressed anywhere and stay
# NOT TESTED (see COVERAGE.md §5).
DENY = re.compile(
    r"حذف|دفع|ادفع|عربون|شراء|اشترك|اشتراك|تأكيد الدفع|رفع إيصال|إيصال|"
    r"توقيع|وقّع|وقع العقد|صرف|توزيع|اعتماد|اعتمد|حظر|إيقاف الحساب|"
    r"استعادة الحساب|منح|سحب الصلاحية|إلغاء الصفقة|تأكيد الاستلام|"
    r"قبول العرض|رفض العرض|رفض الطلب|تسجيل الخروج|اتصال|واتساب|"
    r"نشر الإعلان|حفظ ومتابعة|إرسال الرسالة|إرسال التذكرة|إرسال الرد|"
    r"إرسال الطلب|إرسال العرض|مشاركة|تنزيل PDF|طباعة|جوجل|Google|"
    r"اختيار صور|الكاميرا|إغلاق الطلب|إغلاق التذكرة|تأكيد الإلغاء|"
    r"delete|pay|deposit|sign|payout|approve|block|logout|share|"
    r"subscribe|purchase|call",
    re.I,
)

BROWSER_PKGS = {
    "com.android.chrome", "com.chrome.beta", "org.mozilla.firefox",
    "com.microsoft.emmx", "com.opera.browser", "com.brave.browser",
    "com.android.browser", "com.sec.android.app.sbrowser",
}
GOOGLE_PKGS = {"com.google.android.gms", "com.google.android.gsf"}


def run(*args, timeout=90):
    return subprocess.run([ADB, *args], text=True, capture_output=True,
                          timeout=timeout)


def shell(*args, timeout=90):
    return run("shell", *args, timeout=timeout)


def app_alive():
    return bool(shell("pidof", PKG, timeout=30).stdout.strip())


def foreground_pkg():
    r = shell("dumpsys", "window", "windows", timeout=60)
    m = re.search(r"mCurrentFocus=Window\{[^ ]+ [^ ]+ ([^}/ ]+)", r.stdout)
    return m.group(1) if m else "unknown"


def launch(wait=20):
    shell("monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1",
          timeout=60)
    time.sleep(wait)


def clear_and_launch(wait=25):
    shell("pm", "clear", PKG, timeout=60)
    run("reverse", "tcp:8081", "tcp:8081", timeout=30)
    launch(wait)


def deeplink(route, wait=7):
    shell("am", "start", "-a", "android.intent.action.VIEW",
          "-d", f"aqari://{route}", PKG, timeout=60)
    time.sleep(wait)


def back(wait=3):
    shell("input", "keyevent", "4", timeout=30)
    time.sleep(wait)


def swipe_up(wait=2):
    shell("input", "swipe", "540", "1800", "540", "700", "400", timeout=30)
    time.sleep(wait)


def hierarchy():
    """Return list of node dicts from the current UIAutomator dump."""
    remote = "/sdcard/aqari-window.xml"
    shell("uiautomator", "dump", "--compressed", remote, timeout=120)
    local = BASE / "_window.xml"
    local.parent.mkdir(parents=True, exist_ok=True)
    run("pull", remote, str(local), timeout=60)
    root = ET.parse(local).getroot()
    out = []
    for n in root.iter("node"):
        bounds = n.attrib.get("bounds", "")
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", bounds)
        if not m:
            continue
        x1, y1, x2, y2 = map(int, m.groups())
        out.append({
            "text": (n.attrib.get("text") or "").strip(),
            "desc": (n.attrib.get("content-desc") or "").strip(),
            "class": n.attrib.get("class", ""),
            "clickable": n.attrib.get("clickable") == "true",
            "enabled": n.attrib.get("enabled") == "true",
            "x": (x1 + x2) // 2, "y": (y1 + y2) // 2,
            "bounds": bounds, "w": x2 - x1, "h": y2 - y1,
        })
    return out


def label_of(node):
    return node["desc"] or node["text"] or "(unlabeled)"


def find(pattern, nodes=None, clickable_only=False):
    rx = re.compile(pattern, re.I)
    for n in (nodes if nodes is not None else hierarchy()):
        if clickable_only and not (n["clickable"] and n["enabled"]):
            continue
        if rx.search(n["text"]) or rx.search(n["desc"]):
            return n
    return None


def screen_texts(nodes=None):
    return [label_of(n) for n in (nodes if nodes is not None else hierarchy())
            if label_of(n) != "(unlabeled)"]


def tap_node(node, wait=4):
    shell("input", "tap", str(node["x"]), str(node["y"]), timeout=30)
    time.sleep(wait)


def tap_text(pattern, wait=4, scrolls=0):
    """Tap first node matching pattern (clickable preferred). True if tapped."""
    for attempt in range(scrolls + 1):
        nodes = hierarchy()
        node = find(pattern, nodes, clickable_only=True) or find(pattern, nodes)
        if node:
            tap_node(node, wait)
            return True
        if attempt < scrolls:
            swipe_up()
    return False


def wait_for(pattern, timeout=30, scrolls=0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if find(pattern):
            return True
        if scrolls:
            swipe_up()
            scrolls -= 1
        else:
            time.sleep(3)
    return find(pattern) is not None


def type_text(text):
    """ASCII/digits only (adb input text limitation); spaces become %s."""
    safe = text.replace(" ", "%s").replace("@", "\\@")
    shell("input", "text", safe, timeout=30)
    time.sleep(1)


def fill_field(placeholder_pattern, value, scrolls=4):
    if not tap_text(placeholder_pattern, wait=2, scrolls=scrolls):
        return False
    type_text(value)
    return True


def screenshot(out_dir, name):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    remote = "/sdcard/aqari-shot.png"
    shell("screencap", "-p", remote, timeout=60)
    local = out_dir / f"{name}.png"
    run("pull", remote, str(local), timeout=60)
    return str(local) if local.exists() else ""


class Recorder:
    """Collects step rows; writes CSV + JSON. pressed = actual taps done."""

    def __init__(self, phase, role, out_dir):
        self.phase, self.role = phase, role
        self.out_dir = Path(out_dir)
        self.shots = self.out_dir / "screenshots"
        self.rows = []
        self.pressed = 0
        self._seq = 0

    def record(self, screen, step, status, note="", shot=False):
        self._seq += 1
        shot_path = ""
        if shot or status == "FAIL":
            slug = re.sub(r"[^A-Za-z0-9_-]+", "-", f"{self.role}-{screen}-{step}")
            shot_path = screenshot(self.shots, f"{self._seq:03d}-{slug}"[:90])
        self.rows.append({
            "phase": self.phase, "role": self.role, "screen": screen,
            "step": step, "status": status, "note": note,
            "screenshot": shot_path, "environment": ENV_LABEL,
        })
        print(f"[{self.role}] {screen} :: {step} -> {status} {note}")
        return status == "PASS"

    def tap(self, screen, step, pattern, wait=4, scrolls=0, shot=False):
        if tap_text(pattern, wait=wait, scrolls=scrolls):
            self.pressed += 1
            return self.record(screen, step, "PASS", f"tapped /{pattern}/",
                               shot=shot)
        return self.record(screen, step, "FAIL",
                           f"selector not found: /{pattern}/")

    def expect(self, screen, step, pattern, timeout=25, scrolls=0, shot=False):
        if wait_for(pattern, timeout=timeout, scrolls=scrolls):
            return self.record(screen, step, "PASS", f"visible /{pattern}/",
                               shot=shot)
        return self.record(screen, step, "FAIL",
                           f"expected text not visible: /{pattern}/")

    def write(self, stem):
        self.out_dir.mkdir(parents=True, exist_ok=True)
        csv_path = self.out_dir / f"{stem}.csv"
        fields = ["phase", "role", "screen", "step", "status", "note",
                  "screenshot", "environment"]
        with csv_path.open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=fields)
            w.writeheader()
            w.writerows(self.rows)
        json_path = self.out_dir / f"{stem}.json"
        counts = {s: sum(r["status"] == s for r in self.rows)
                  for s in ("PASS", "FAIL", "NOT TESTED")}
        json_path.write_text(json.dumps({
            "phase": self.phase, "role": self.role, "environment": ENV_LABEL,
            "pressed": self.pressed, "counts": counts, "rows": self.rows,
        }, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{stem}: pressed={self.pressed} {counts} -> {csv_path}")
        return counts


def sign_in(email, password, wait_home=35):
    """Fresh sign-in via UI. Returns True iff home tab label appears."""
    clear_and_launch()
    tap_text(r"^ابدأ الآن$", wait=6)  # onboarding, first launch only
    if not fill_field(r"رقم الجوال أو البريد الإلكتروني", email, scrolls=0):
        return False
    if not fill_field(r"^كلمة المرور$", password, scrolls=0):
        return False
    back(wait=2)  # hide keyboard
    if not tap_text(r"^تسجيل الدخول$", wait=8):
        return False
    return wait_for(r"^الرئيسية$", timeout=wait_home)


def role_creds(role):
    email = os.environ.get(f"QA_{role.upper()}_EMAIL", "")
    password = os.environ.get(f"QA_{role.upper()}_PASSWORD", "")
    return (email, password) if email and password else (None, None)
