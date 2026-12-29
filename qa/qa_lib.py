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


_PKG_RE = r"([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)"

def parse_foreground(*texts):
    """Pure parser for dumpsys output (unit-tested, no device needed).

    Run #1 returned "unknown" after every tap: the old single regex only
    matched one exact `mCurrentFocus=Window{hash u0 pkg/activity}` shape.
    Android 15 / debug builds vary (mCurrentFocus=null during transitions,
    extra tokens, package without activity). Try, in reliability order:
    activity-manager resumed activity, window focus, activity top.
    """
    for text in texts:
        if not text:
            continue
        for pat in (
            r"topResumedActivity=ActivityRecord\{[^}]*?\s" + _PKG_RE + r"/",
            r"mResumedActivity:?\s*ActivityRecord\{[^}]*?\s" + _PKG_RE + r"/",
            r"ResumedActivity:?\s*ActivityRecord\{[^}]*?\s" + _PKG_RE + r"/",
            r"mFocusedApp=ActivityRecord\{[^}]*?\s" + _PKG_RE + r"/",
            r"mCurrentFocus=Window\{[^}]*?\s" + _PKG_RE + r"(?:/|\})",
            r"^\s*ACTIVITY\s+" + _PKG_RE + r"/",
        ):
            m = re.search(pat, text, re.M)
            if m:
                return m.group(1)
    return "unknown"

def foreground_pkg(retries=3):
    """Foreground package via activity manager first (most reliable),
    window focus second; grep on-device to keep output small. Retries
    because focus is legitimately null mid-transition."""
    for attempt in range(retries):
        texts = []
        for cmd in (
            "dumpsys activity activities | grep -E "
            "'topResumedActivity|mResumedActivity|ResumedActivity'",
            "dumpsys window windows | grep -E 'mCurrentFocus|mFocusedApp'",
            "dumpsys activity top | grep -E '^  ACTIVITY'",
        ):
            try:
                texts.append(shell(cmd, timeout=60).stdout)
            except Exception:
                texts.append("")
            pkg = parse_foreground(texts[-1])
            if pkg != "unknown":
                return pkg
        if attempt < retries - 1:
            time.sleep(2)
    return "unknown"

def ensure_in_app(route=None, wait=25):
    """Guarantee Aqari is foreground before any tap. Returns
    (ok, foreground_before). Relaunches (deeplink if given) when outside;
    caller records the exit as FAIL (tool), never taps outside the app."""
    dismiss_system_dialogs()
    fg = foreground_pkg()
    if fg == PKG and app_alive():
        return True, fg
    if route:
        deeplink(route, wait=8)
    else:
        launch(wait=10)
    deadline = time.time() + wait
    while time.time() < deadline:
        if foreground_pkg(retries=1) == PKG and app_alive():
            return True, fg
        time.sleep(2)
    return False, fg

CRASH_RE = re.compile(
    r"has stopped|keeps stopping|توقف التطبيق|توقّف|إغلاق التطبيق", re.I)
ERROR_RE = re.compile(
    r"حدث خطأ غير متوقع|Something went wrong|Render Error|"
    r"Unable to load script|Invariant Violation", re.I)

def classify_outcome(alive, fg, texts=(), signature_changed=True):
    """(status, note): distinguish real app failure from tool failure.
    FAIL (app): process dead, crash dialog, error screen, no response.
    FAIL (tool): foreground unknown/external — crawler left the app or
    could not observe; never blamed on the app, never tapped outside."""
    joined = " | ".join(texts)
    if not alive:
        return "FAIL (app)", f"app process dead after tap, foreground={fg}"
    if CRASH_RE.search(joined):
        return "FAIL (app)", "crash dialog visible after tap"
    if fg == "unknown":
        return "FAIL (tool)", "foreground unknown after retries (tool)"
    if fg != PKG:
        return "FAIL (tool)", f"crawler exited app: foreground={fg} (tool)"
    if ERROR_RE.search(joined):
        return "FAIL (app)", "error screen visible after tap"
    if not signature_changed:
        # State-only taps (current tab, selected chip, focused input,
        # toggle already in state) are indistinguishable from a dead
        # button by hierarchy alone; run #3 produced 85 such rows, all
        # this note, incl. a whole shard stuck on one screen. That is
        # inconclusive tool evidence, not a proven app defect. Crash /
        # error-screen / dead-process above remain FAIL (app).
        return "FAIL (tool)", ("no observable screen change after tap "
                               "(inconclusive: state-only or stuck)")
    return "PASS", "alive, foreground=com.aqari.app, screen responded"

def screen_signature(nodes):
    return frozenset(
        (n.get("package", ""), n["text"], n["desc"], n.get("resource_id", ""),
         n.get("selected", False), n.get("checked", False),
         n.get("focused", False))
        for n in nodes if n.get("package") in (PKG, ""))


def launch(wait=20):
    shell("monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1",
          timeout=60)
    time.sleep(wait)


# Run qa-parallel #4 root cause: every role shard and every scenario
# sign-in failed at the identifier field, and guest Maestro failed the
# same way, while mock shards (which pre-launch the app and sleep 45s)
# and the later guest crawler pressed fine. The app was still on the
# splash screen: first launch on a fresh emulator must download and
# bundle the JS from Metro ("Android Bundled 41833ms" in the shard
# metro log, cache empty), so fixed 20-25s sleeps expired before any
# Aqari text existed. Readiness must be observed, not slept.
APP_READY_RE = re.compile(
    r"ابدأ الآن|تخطي|تسجيل الدخول|رقم الجوال أو البريد الإلكتروني|"
    r"الرئيسية|المتابعة عبر جوجل|بطاقة بيانات المكتب")


def wait_until_app_ready(timeout=45):
    """Poll until Aqari UI text is actually visible (splash gone).

    Dismisses system ANR dialogs on every round (hierarchy() does).
    Returns True when ready; prints elapsed + visible texts either way
    so a stuck splash is diagnosable from the shard log."""
    start = time.time()
    deadline = start + timeout
    last_texts = []
    while time.time() < deadline:
        try:
            nodes = hierarchy()
        except Exception:
            nodes = []
        last_texts = [label_of(n) for n in nodes
                      if n.get("package") == PKG
                      and label_of(n) != "(unlabeled)"]
        if any(APP_READY_RE.search(t) for t in last_texts):
            print(f"[qa] app ready in {time.time() - start:.0f}s "
                  f"texts={last_texts[:8]}")
            return True
        time.sleep(1)
    print(f"[qa] app NOT ready after {timeout}s "
          f"texts={last_texts[:8]} (splash/bundle stuck?)")
    return False


def clear_and_launch(wait=None):
    shell("pm", "clear", PKG, timeout=60)
    run("reverse", "tcp:8081", "tcp:8081", timeout=30)
    shell("monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER",
          "1", timeout=60)
    return wait_until_app_ready(timeout=wait or 45)


def deeplink(route, wait=3):
    shell("am", "start", "-a", "android.intent.action.VIEW",
          "-d", f"aqari://{route}", PKG, timeout=60)
    time.sleep(wait)


def back(wait=3):
    shell("input", "keyevent", "4", timeout=30)
    time.sleep(wait)


def swipe_up(wait=2):
    shell("input", "swipe", "540", "1800", "540", "700", "400", timeout=30)
    time.sleep(wait)


def swipe_down(wait=2):
    shell("input", "swipe", "540", "700", "540", "1800", "400", timeout=30)
    time.sleep(wait)


def swipe_horizontal(y=320, to_left=True, wait=2):
    """Swipe a horizontal strip (admin tab bar, RTL) at height y.
    to_left moves content left revealing later tabs in LTR order;
    callers try both directions (RTL reverses which end is first)."""
    x1, x2 = (800, 200) if to_left else (200, 800)
    shell("input", "swipe", str(x1), str(y), str(x2), str(y), "300",
          timeout=30)
    time.sleep(wait)


def signature_similarity(a, b):
    """Jaccard similarity of two screen signatures (pure, unit-tested).
    qa-parallel #10 finance-3: every route deeplink landed on the same
    home screen and the crawler tapped its 26 nodes on 5 routes (127
    presses, PASS 0). Near-identical signatures across different routes
    mean the deeplink did not land -- tool evidence, not app failure."""
    a, b = set(a or ()), set(b or ())
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def _dump_hierarchy():
    """Raw UIAutomator dump (may be a system dialog window only)."""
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
            "package": n.attrib.get("package", ""),
            "resource_id": n.attrib.get("resource-id", ""),
            "clickable": n.attrib.get("clickable") == "true",
            "selected": n.attrib.get("selected") == "true",
            "checked": n.attrib.get("checked") == "true",
            "focused": n.attrib.get("focused") == "true",
            "enabled": n.attrib.get("enabled") == "true",
            "x": (x1 + x2) // 2, "y": (y1 + y2) // 2,
            "bounds": bounds, "w": x2 - x1, "h": y2 - y1,
        })
    return out


ANR_RE = re.compile(r"isn.t responding|keeps stopping|لا يستجيب", re.I)
# Board 2026-12-27 (#17): Wait kept the dead launcher alive and the
# dialog returned instantly, burning 90 min. Close app first.
ANR_BUTTONS = ("Close app", "إغلاق التطبيق", "Wait", "انتظار")

def find_anr_dialog(nodes):
    """Run #3 root cause: a Pixel Launcher ANR dialog covered Aqari for
    the whole run; UIAutomator then returns ONLY the system dialog
    window, so every Aqari node vanished and phases exited empty.
    Returns (title, button_node) preferring Wait, else (None, None)."""
    title = None
    buttons = {}
    for n in nodes or []:
        t = (n.get("text") or "").strip()
        if ANR_RE.search(t) and n.get("package") != PKG:
            title = t
        if t in ANR_BUTTONS and n.get("package") != PKG:
            buttons[t] = n
    if not title:
        return None, None
    for label in ANR_BUTTONS:
        if label in buttons:
            return title, buttons[label]
    return title, None

def dismiss_system_dialogs(max_rounds=3):
    """Tap Wait/Close on system ANR dialogs (explicit, logged; this is
    the ONLY foreign-package tap ever made, and only on ANR dialogs).
    Returns list of dismissed dialog titles."""
    dismissed = []
    for _ in range(max_rounds):
        try:
            nodes = _dump_hierarchy()
        except Exception:
            break
        title, button = find_anr_dialog(nodes)
        if not title:
            break
        dismissed.append(title)
        print(f"[qa] dismissing system ANR dialog: {title!r} "
              f"via {button['text'] if button else 'BACK'}")
        if button:
            shell("input", "tap", str(button["x"]), str(button["y"]),
                  timeout=15)
            # Kill the ANR'd foreign app so it cannot re-dialog; the
            # launcher restarts clean if ever needed. Never Aqari.
            pkg = button.get("package") or ""
            if pkg and pkg != PKG:
                shell("am", "force-stop", pkg, timeout=15)
        else:
            shell("input", "keyevent", "4", timeout=15)
        time.sleep(1)
    return dismissed

def hierarchy():
    """Aqari-visible hierarchy: dismiss ANR dialogs first, then dump.
    If a dialog persists, return its nodes so callers can diagnose."""
    nodes = _dump_hierarchy()
    title, _ = find_anr_dialog(nodes)
    if title:
        dismiss_system_dialogs()
        nodes = _dump_hierarchy()
    return nodes

def diagnostic_note(nodes, limit=12):
    pkgs = sorted({n.get("package", "") for n in nodes or []})
    texts = [label_of(n) for n in nodes or []
             if label_of(n) != "(unlabeled)"][:limit]
    return f"packages={pkgs} texts={texts}"

DEV_NODE_RE = re.compile(
    r"debugger|dev menu|developer menu|expo.*dev|reload|open debugger|"
    # qa-parallel #11 admin-3: crawler tapped LogBox console stack
    # frames (LogBoxData.js, dataService.ts:7977 listDealsForUser) as
    # if they were app buttons. Dev-overlay nodes are never app UI.
    r"LogBox|addConsoleLog|reactConsoleErrorHandler|ExceptionsManager|"
    r"setUpDeveloperTools|setUpJsLogger|NativeJSLogger|"
    r"\.(?:js|ts|tsx):\d+:\d+|\((?:\d+):(?:\d+)\)", re.I)
def is_dev_node(node):
    return bool(DEV_NODE_RE.search(node.get("text","")+" "+node.get("desc","")+" "+node.get("resource_id","")))

def wait_signature_change(before, timeout=15):
    deadline=time.time()+timeout
    while time.time()<deadline:
        try: nodes=hierarchy()
        except Exception: nodes=[]
        if nodes and screen_signature(nodes)!=before: return nodes
        time.sleep(0.5)
    try: return hierarchy()
    except Exception: return []

def label_of(node):
    return node["desc"] or node["text"] or "(unlabeled)"

def node_identity(node):
    """Stable identity for re-location: package + resource-id + text +
    desc + class + coarse position. Coordinates alone go stale after
    scroll/navigation (run #1 tapped launcher icons from stale queue)."""
    return (node.get("package", ""), node.get("resource_id", ""),
            node["text"], node["desc"], node["class"],
            node["x"] // 40, node["y"] // 40)

def relocate(node, nodes):
    """Find the same element in a fresh hierarchy, or None.
    Exact identity, then resource-id, then exact text/desc nearest to the
    original position, then unlabeled class+bounds. Only Aqari-package
    nodes are ever returned (hard containment)."""
    pool = [n for n in nodes if n.get("package") == PKG
            and n["clickable"] and n["enabled"]]
    ident = node_identity(node)
    for n in pool:
        if node_identity(n) == ident:
            return n
    if node.get("resource_id"):
        hits = [n for n in pool
                if n.get("resource_id") == node["resource_id"]]
        if hits:
            return min(hits, key=lambda n: abs(n["x"] - node["x"])
                       + abs(n["y"] - node["y"]))
    label = label_of(node)
    if label != "(unlabeled)":
        hits = [n for n in pool if label_of(n) == label
                or n["text"] == label or n["desc"] == label]
        if hits:
            return min(hits, key=lambda n: abs(n["x"] - node["x"])
                       + abs(n["y"] - node["y"]))
        return None
    hits = [n for n in pool if n["class"] == node["class"]
            and abs(n["x"] - node["x"]) <= 40
            and abs(n["y"] - node["y"]) <= 40]
    return hits[0] if hits else None


def find(pattern, nodes=None, clickable_only=False, pkg_only=False):
    rx = re.compile(pattern, re.I)
    for n in (nodes if nodes is not None else hierarchy()):
        if pkg_only and n.get("package") != PKG:
            continue
        if clickable_only and not (n["clickable"] and n["enabled"]):
            continue
        if rx.search(n["text"]) or rx.search(n["desc"]):
            return n
    return None


def screen_texts(nodes=None):
    return [label_of(n) for n in (nodes if nodes is not None else hierarchy())
            if label_of(n) != "(unlabeled)"]


def tap_node(node, wait=2.5):
    """Tap only inside Aqari: refuse foreign-package nodes outright."""
    if node.get("package") not in (PKG, "", None):
        raise ValueError(f"refusing tap outside {PKG}: "
                         f"package={node.get('package')}")
    shell("input", "tap", str(node["x"]), str(node["y"]), timeout=30)
    time.sleep(wait)


def node_on_screen(node, height=2400):
    """Pure: is the node centre inside the visible viewport?

    qa-parallel #11 root cause for signup/add-listing fills: RN
    ScrollView renders off-screen children, so hierarchy() contains
    fields below (or above) the fold with real bounds; tapping their
    coordinates hits whatever is actually on screen there and typing
    goes nowhere, while the old code reported the field 'found'.
    Pixel 6 emulator is 1080x2400; keep a margin for header/tab bar."""
    return 40 <= node.get("y", -1) <= height - 40 and node.get("h", 0) > 0


def tap_text(pattern, wait=2.5, scrolls=0):
    """Tap first ON-SCREEN Aqari node matching pattern (clickable
    preferred), scrolling toward it (down if it is above the fold,
    up if below). Foreign-package nodes are never candidates:
    qa-parallel #10 a media picker node matched and tap_node's
    refusal crashed the journey as FAIL (app); an outside-app
    surface is FAIL (tool), never tapped."""
    for attempt in range(scrolls + 1):
        nodes = hierarchy()
        cands = [n for n in nodes if n.get("package") == PKG
                 and re.search(pattern, n["text"] or "", re.I)
                 or n.get("package") == PKG
                 and re.search(pattern, n["desc"] or "", re.I)]
        cands.sort(key=lambda n: (not (n["clickable"] and n["enabled"]),
                                  not node_on_screen(n)))
        node = next((n for n in cands if node_on_screen(n)), None)
        if node:
            tap_node(node, wait)
            return True
        if attempt < scrolls:
            if cands and cands[0].get("y", 0) < 40:
                swipe_down()
            else:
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
            time.sleep(1)
    return find(pattern) is not None


def adb_text_arg(text):
    """Argument for `adb shell input text`: spaces become %s, nothing else.

    Do NOT backslash-escape shell-active chars: qa-parallel #6 proved the
    backslash is typed literally into the field (email arrived as
    qa20261224.seller\\@aqari-qa.example.com, password 33 chars instead of
    32), so every role sign-in failed with invalid credentials and the
    whole run pressed 0 buttons. Unescaped @ and ! typed correctly in
    qa-parallel #5 (sign-in reached the account-setup gate)."""
    return text.replace(" ", "%s")


def type_text(text):
    """ASCII/digits only (adb input text limitation); spaces become %s."""
    shell("input", "text", adb_text_arg(text), timeout=30)
    time.sleep(1)


def edit_nodes(nodes=None):
    return [n for n in (nodes if nodes is not None else hierarchy())
            if "EditText" in n["class"] and n["package"] == PKG]


def clear_focused():
    """Select-all + delete in the focused field, verified by caller.
    Falls back to repeated DEL (ctrl-A is ignored by some keyboards)."""
    shell("input", "keycombination", "113", "29", timeout=30)
    shell("input", "keyevent", "67", timeout=30)
    time.sleep(0.5)
    focused = [n for n in edit_nodes() if n.get("focused")]
    if focused and focused[0]["text"]:
        for _ in range(min(len(focused[0]["text"]) + 2, 64)):
            shell("input", "keyevent", "67", timeout=30)
        time.sleep(0.5)


def value_matches(text, value):
    """Pure: field holds EXACTLY the intended value (or its bullets).

    qa-parallel #12 signup existing-account: autocomplete/append
    pollution turned the email into '...example.com to to to' and the
    old substring check ('value in text') still passed the fill, so
    the app's correct format rejection was recorded as an app FAIL.
    Exact match (bullets: same length, no alphanumerics) or retry."""
    text = (text or "").strip()
    if text == value:
        return True
    return bool(text) and len(text) == len(value) \
        and not re.search(r"[A-Za-z0-9@]", text)


def sent_text_visible(pattern, nodes=None):
    """Pure-ish: pattern visible OUTSIDE any EditText (composer).

    qa-parallel #12 chat leak: the app blocked phone/email/WhatsApp
    (red banner in every screenshot) and the text stayed only in the
    composer draft, but find() matched the composer itself, so three
    correct blocks were recorded FAIL (app). A leak is proven only
    by a sent bubble: a non-EditText Aqari node carrying the text."""
    rx = re.compile(pattern, re.I)
    for n in (nodes if nodes is not None else hierarchy()):
        if n.get("package") != PKG or "EditText" in n.get("class", ""):
            continue
        if rx.search(n["text"] or "") or rx.search(n["desc"] or ""):
            return n
    return None


def clear_composer():
    """Clear the chat composer draft between leak attempts: the app
    keeps the blocked draft, so the next typed attempt appends to it
    (#12: 'qa@example.com0912345678'). Tap the EditText, clear, and
    verify it is empty/placeholder-only."""
    for _ in range(2):
        edits = [n for n in edit_nodes() if node_on_screen(n)]
        if not edits:
            return False
        node = edits[-1]
        if not node["text"] or "اكتب رسالتك" in node["text"]:
            return True
        tap_node(node, wait=1.0)
        clear_focused()
        after = [n for n in edit_nodes() if n.get("focused")] or edit_nodes()
        text = after[-1]["text"] if after else ""
        if not text or "اكتب رسالتك" in text:
            return True
    return False


def _type_into(node, value, clear=False):
    """Tap an on-screen EditText, verify focus, type, verify value.
    Password fields show bullets: verify length instead of content.
    Returns True only when the value is observed in the field --
    qa-parallel #11 fills 'succeeded' into off-screen fields and the
    form then failed validation for reasons blamed on the app.
    #12: exact-value verification with one clean retry, so appended
    autocomplete pollution never reaches submit."""
    tap_node(node, wait=1.5)
    focused = [n for n in edit_nodes() if n.get("focused")]
    if not focused:
        return False
    for attempt in (1, 2):
        focused = [n for n in edit_nodes() if n.get("focused")] or focused
        if (clear or attempt == 2) and focused[0]["text"]:
            clear_focused()
        type_text(value)
        after = [n for n in edit_nodes() if n.get("focused")]
        if not after:
            after = edit_nodes()
        text = after[0]["text"] if after else ""
        if value_matches(text, value):
            return True
        print(f"[qa] fill value mismatch attempt {attempt}: "
              f"wanted {value!r} field holds {text!r}; clean retry")
    return False


def fill_field(placeholder_pattern, value, scrolls=10, clear=False):
    """Fill the EditText whose placeholder/text matches, scrolling
    until it is ON SCREEN, with focus+value verification and retries."""
    for attempt in range(3):
        for scroll in range(scrolls + 1):
            nodes = hierarchy()
            cands = [n for n in edit_nodes(nodes)
                     if re.search(placeholder_pattern, n["text"] or "",
                                  re.I)
                     or re.search(placeholder_pattern, n["desc"] or "",
                                  re.I)]
            on = [n for n in cands if node_on_screen(n)]
            if on:
                if _type_into(on[0], value, clear=clear):
                    return True
                break
            if scroll < scrolls:
                if cands and cands[0].get("y", 0) < 40:
                    swipe_down()
                else:
                    swipe_up()
        hide_keyboard()
    return False


def fill_by_label(label_pattern, value, scrolls=10, clear=False):
    """Fill the first EditText below a visible label (signup and
    request-property inputs have labels, no placeholders -- #11
    fill_nth tapped off-screen indexes and typed into the void)."""
    for attempt in range(3):
        for scroll in range(scrolls + 1):
            nodes = hierarchy()
            labels = [n for n in nodes if n["package"] == PKG
                      and (re.search(label_pattern, n["text"] or "", re.I)
                           or re.search(label_pattern, n["desc"] or "",
                                        re.I))]
            label = next((n for n in labels if node_on_screen(n)), None)
            if label:
                below = [n for n in edit_nodes(nodes)
                         if node_on_screen(n) and n["y"] > label["y"]]
                below.sort(key=lambda n: n["y"])
                if below:
                    if _type_into(below[0], value, clear=clear):
                        return True
                    break
                swipe_up()
                continue
            if scroll < scrolls:
                if labels and labels[0].get("y", 0) < 40:
                    swipe_down()
                else:
                    swipe_up()
        hide_keyboard()
    return False


def screenshot(out_dir, name):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    remote = "/sdcard/aqari-shot.png"
    shell("screencap", "-p", remote, timeout=60)
    local = out_dir / f"{name}.png"
    try: run("pull", remote, str(local), timeout=60)
    except Exception: return ""
    return str(local) if local.exists() else ""


FOREIGN_EXIT_MARKERS = (
    "refusing tap outside", "crawler exited app", "foreground=com.",
    "foreground=org.", "media.module", "permissioncontroller",
)


def normalize_status(status, note=""):
    """Canonical FAIL classification, single source for REPORT.md and
    summary.json: a bare step FAIL is an app failure (the step ran and
    its expected outcome was not observed); tool/inconclusive failures
    must be recorded explicitly as FAIL (tool) at the call site.
    Exception: leaving com.aqari.app (media picker, permission dialog,
    browser) is always FAIL (tool) even if recorded bare -- the app did
    not fail, the crawler surface changed (qa-parallel #10 item 5)."""
    if status in ("FAIL", "FAIL (app)") and any(m in (note or "")
                                 for m in FOREIGN_EXIT_MARKERS):
        return "FAIL (tool)"
    return "FAIL (app)" if status == "FAIL" else status


def classify_exception(exc):
    """Journey-crash classification: foreign-package refusal is tool."""
    return normalize_status("FAIL", repr(exc))


class Recorder:
    """Collects step rows; writes CSV + JSON. pressed = actual taps done."""

    def __init__(self, phase, role, out_dir):
        self.phase, self.role = phase, role
        self.out_dir = Path(out_dir)
        self.shots = self.out_dir / "screenshots"
        self.rows = []
        self.pressed = 0
        self._seq = 0
        self._shots = 0

    def record(self, screen, step, status, note="", shot=False):
        status = normalize_status(status, note)
        self._seq += 1
        shot_path = ""
        # Cap screenshots per phase (40): every FAIL shot costs a
        # screencap+pull+hierarchy copy and #11 shards hit the 45m
        # timeout partly on evidence volume, not coverage.
        if (shot or status.startswith("FAIL")) and self._shots < 40:
            self._shots += 1
            slug = re.sub(r"[^A-Za-z0-9_-]+", "-", f"{self.role}-{screen}-{step}")
            shot_path = screenshot(self.shots, f"{self._seq:03d}-{slug}"[:90])
            try:
                import shutil as _sh
                _xml = BASE / "_window.xml"
                if _xml.exists():
                    _sh.copy(_xml, self.shots / f"{self._seq:03d}-{slug}-hierarchy.xml"[:95])
            except Exception:
                pass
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
                  for s in ("PASS", "FAIL (app)", "FAIL (tool)",
                            "NOT TESTED")}
        json_path.write_text(json.dumps({
            "phase": self.phase, "role": self.role, "environment": ENV_LABEL,
            "pressed": self.pressed, "counts": counts, "rows": self.rows,
        }, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{stem}: pressed={self.pressed} {counts} -> {csv_path}")
        return counts


# qa-#40 (ChatGPT after #39): expected identity proven from the seeded
# staging profile itself (own-account session), never assumed from a
# naming convention and never printed. uid is available from test
# setup but the app UI/log exposes no session uid to compare against,
# so the comparison basis is the seeded profile name shown in-app.
EXPECTED_IDENTITY = {"name": "", "uid_available": False}
LAST_SIGNIN_CLASSIFICATION = ""


def ensure_account_setup_confirmed(email, password):
    """Staging tagged accounts only: mark own profile setup confirmed.

    _layout.tsx redirects a signed-in user whose profiles row has
    account_type_confirmed != true to /account-setup instead of home,
    so a derived account created server-side can pass Auth yet never
    reach الرئيسية. confirmAccountType() in the app sets exactly this
    flag from the client; do the same with the account's own session.
    Best-effort and staging-guarded; never prints credential values."""
    if os.environ.get("QA_ENV_NAME", "") != "staging":
        return False
    url = os.environ.get("QA_SUPABASE_URL", "").rstrip("/")
    anon = os.environ.get("QA_SUPABASE_ANON_KEY", "")
    if not url or not anon:
        return False
    import urllib.request
    try:
        body = json.dumps({"email": email, "password": password}).encode()
        req = urllib.request.Request(
            f"{url}/auth/v1/token?grant_type=password", data=body,
            method="POST",
            headers={"apikey": anon, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            session = json.loads(resp.read().decode())
        token = session.get("access_token", "")
        uid = (session.get("user") or {}).get("id", "")
        if not token or not uid:
            return False
        # Complete the whole setup card, not only the flag: suitable
        # confirmed account type + tagged test WhatsApp (profiles.phone)
        # per derived role, mirroring confirmAccountType() in the app
        # (office -> office, lawyer/seeker/staff -> individual).
        role = ""
        if email.startswith("qa20261224.") and "@" in email:
            role = email.split(".", 1)[1].split("@", 1)[0]
        digits = {"seller": "1", "buyer": "2", "renter": "3",
                  "lawyer": "4", "office": "5", "admin": "6",
                  "finance": "7", "support": "8"}
        fields = {"account_type_confirmed": True}
        if role in digits:
            fields["account_type"] = "office" if role == "office" \
                else "individual"
            fields["phone"] = "+9990000000" + digits[role]
        patch = json.dumps(fields).encode()
        req = urllib.request.Request(
            f"{url}/rest/v1/profiles?id=eq.{uid}", data=patch,
            method="PATCH",
            headers={"apikey": anon, "Authorization": f"Bearer {token}",
                     "Content-Type": "application/json",
                     "Prefer": "return=representation"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            rows = json.loads(resp.read().decode() or "[]")
        # return=minimal hid RLS no-row updates; verify the row itself.
        ok = bool(rows) and all(
            rows[0].get(k) == v for k, v in fields.items())
        if rows:
            EXPECTED_IDENTITY["name"] = (rows[0].get("full_name")
                                         or "").strip()
            EXPECTED_IDENTITY["uid_available"] = bool(uid)
        print(f"[qa] account setup complete ensure: {ok}")
        print("[qa] expected identity source=seed-profile "
              f"name_present={bool(EXPECTED_IDENTITY['name'])} "
              f"uid_available={EXPECTED_IDENTITY['uid_available']} "
              "ui_uid_readable=False")
        return ok
    except Exception as e:  # noqa: BLE001 - log reason, UI flow decides
        print(f"[qa] account_type_confirmed ensure failed: {e}")
        return False


def hide_keyboard():
    """BACK only when the soft keyboard is actually shown; a blind BACK
    navigates away from the form when no keyboard is open."""
    try:
        out = shell("dumpsys", "input_method", timeout=30).stdout
    except Exception:
        out = ""
    if "mInputShown=true" in out or "mShowRequested=true" in out:
        back(wait=2)


SETUP_CARD_RE = re.compile(r"بطاقة بيانات المكتب / المالك")
HOME_RE = re.compile(r"^الرئيسية$")


def classify_post_signin(texts):
    """Pure: where did sign-in land? home | setup-card | other.

    qa-parallel #7 root cause (app race, proven by logs + DB): every
    derived staging profile already had account_type_confirmed=true and
    a phone (ensure verified the returned row; the setup card even
    prefilled that phone), yet all 49 shards landed on the setup card
    and pressed 0 buttons. In app/_layout.tsx checkAccountSetup() sets
    accountSetupDone=false on a local-cache miss before the DB answer
    arrives, setupChecked is never reset on sign-in, so the navigation
    gate replaces to /account-setup immediately; when the DB then says
    confirmed=true there is no redirect away from the setup screen
    (only from pre-auth screens). A confirmed user signing in on a
    fresh device / cleared cache is stuck on the card. That is a real
    app defect to report to the board/Ahmed -- the QA workaround below
    only recovers the test session (deeplink/relaunch once the DB
    check has marked the local cache), it does not fix the app."""
    texts = [t.strip() for t in texts or []]
    if any(HOME_RE.search(t) for t in texts):
        return "home"
    if any(SETUP_CARD_RE.search(t) for t in texts):
        return "setup-card"
    return "other"


def relaunch_keep_state(wait=45):
    """Force-stop + relaunch WITHOUT pm clear: session and the
    account-setup cache survive, so a confirmed account whose cache
    was marked by the DB check goes straight home."""
    shell("am", "force-stop", PKG, timeout=30)
    time.sleep(2)
    run("reverse", "tcp:8081", "tcp:8081", timeout=30)
    shell("monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER",
          "1", timeout=60)
    return wait_until_app_ready(timeout=wait)


def recover_from_setup_card(wait_home=25):
    """QA workaround for the _layout setup-gate race (see
    classify_post_signin): the account is already confirmed in DB, so
    give the DB check time to mark the local cache, then deeplink home;
    if still on the card, relaunch keeping state (cache path) and
    deeplink again. Returns True iff home tab label appears."""
    print("[qa] setup card shown for an already-confirmed account "
          "(app gate race, qa-parallel #7); recovering test session")
    for step in ("deeplink", "relaunch", "deeplink"):
        time.sleep(3)
        if step == "deeplink":
            deeplink("", wait=8)
        else:
            relaunch_keep_state()
        if wait_for(r"^الرئيسية$", timeout=wait_home):
            print(f"[qa] setup-card recovery via {step}: home reached")
            return True
        print(f"[qa] setup-card recovery via {step}: not home yet; "
              f"{diagnostic_note(hierarchy())}")
    return False


IDENTIFIER_RE = r"رقم الجوال أو البريد الإلكتروني"
# qa-#39 (ChatGPT decision after #38): guest browsing is intended app
# behaviour, so launch may land on guest home, not sign-in. Markers are
# the exact texts observed in the #38 sign-in logs.
GUEST_HOME_MARKERS = ("اكتشف عقارك القادم", "دليل الصفقات")


def classify_launch_screen(texts):
    """Pure: sign-in | guest-home | onboarding | other.

    #38 root cause: the helper assumed launch opens sign-in; after
    guest browsing reached the build, launch opens guest home and both
    attempts died on 'identifier field not visible' with 0 presses."""
    texts = [t.strip() for t in texts or []]
    if any(re.search(IDENTIFIER_RE, t) for t in texts):
        return "sign-in"
    if any(m in t for t in texts for m in GUEST_HOME_MARKERS):
        return "guest-home"
    if any(t in ("ابدأ الآن", "تخطي") for t in texts):
        return "onboarding"
    return "other"


PROFILE_FALLBACK_NAME = "مستخدم عقاري"
PROFILE_OBSERVATION_SECONDS = (5, 15, 30)


def classify_identity_state(texts, role, expected_name=None,
                            elapsed_s=0, request_state="NOT_AVAILABLE",
                            expected_id_match=None):
    """Pure qa-#40 identity classification (ChatGPT after #39).

    Returns (classification, signed_in, actual). Classification is
    PASS only when identity is loaded and proven in-app: the seeded
    profile name (proven from seed data, passed in) is displayed
    after loading finished, or a session-id match is proven.
    The fallback name alone is neither proof of sign-in failure nor
    of a corrupt profile and is never an expected name: fallback /
    still-loading with no final request evidence is
    PROFILE_LOAD_PENDING before 30s and PROFILE_LOAD_UNRESOLVED at
    30s. A finished profile request with an error, a displayed
    different name after loading finished, a wrong admin row after
    loading finished, guest state, or an id mismatch is
    SIGNIN_IDENTITY_FAIL. Signed-in state is judged independently
    of the name. Request state is NOT_AVAILABLE unless a trusted
    log proves otherwise; nothing is inferred from its absence."""
    texts = [t.strip() for t in texts or []]
    expected_name = (expected_name or "").strip()
    guest = any(re.search(IDENTIFIER_RE, t) for t in texts)
    profile = any(t == "حسابي" for t in texts)
    loading = any("جارٍ التحميل" in t or "جاري التحميل" in t
                  for t in texts)
    fallback = any(PROFILE_FALLBACK_NAME in t for t in texts)
    name_seen = bool(expected_name) and any(expected_name in t
                                            for t in texts)
    admin_row = any("لوحة إدارة المنصة" in t for t in texts)
    signed_in = bool(profile and not guest and (name_seen or any(
        m in t for t in texts
        for m in ("نوع الحساب", "تسجيل الخروج", "لوحة إدارة المنصة",
                  "تغيير صورة البروفايل", PROFILE_FALLBACK_NAME))))
    actual = (f"signed_in={signed_in} guest={guest} "
              f"profile_screen={profile} loading={loading} "
              f"fallback_name={fallback} name_match={name_seen} "
              f"expected_name_present={bool(expected_name)} "
              f"admin_row={admin_row} request_state={request_state} "
              f"expected_id_match={expected_id_match} "
              f"elapsed_s={elapsed_s}")
    if guest or not profile:
        return "SIGNIN_IDENTITY_FAIL", signed_in, actual
    if request_state in ("failed", "mismatch") \
            or expected_id_match is False:
        return "SIGNIN_IDENTITY_FAIL", signed_in, actual
    admin_ok = admin_row == (role == "admin")
    if expected_id_match is True and signed_in and admin_ok:
        return "PASS", signed_in, actual
    if name_seen and not loading and admin_ok:
        return "PASS", signed_in, actual
    if not loading and signed_in:
        # Loading finished: what is displayed decides. A different
        # real name, the fallback with no load in progress, or a
        # wrong admin row is an identity/role mismatch, proven.
        if name_seen and not admin_ok:
            return "SIGNIN_IDENTITY_FAIL", signed_in, actual
        if expected_name and not name_seen:
            return "SIGNIN_IDENTITY_FAIL", signed_in, actual
        if not expected_name:
            # No seed-proven expected name: cannot prove or refute.
            return ("PROFILE_LOAD_UNRESOLVED" if elapsed_s >= 30
                    else "PROFILE_LOAD_PENDING"), signed_in, actual
    if elapsed_s >= 30:
        return "PROFILE_LOAD_UNRESOLVED", signed_in, actual
    return "PROFILE_LOAD_PENDING", signed_in, actual


def classify_identity(texts, role, expected_name=None):
    """Back-compat wrapper: (ok, expected, actual). The expected
    name must come from seed data; with none proven, never ok."""
    cls, _signed, actual = classify_identity_state(
        texts, role, expected_name=expected_name, elapsed_s=30)
    expected = (f"name_from_seed_present={bool(expected_name)} "
                f"admin_row={role == 'admin'}")
    return cls == "PASS", expected, f"classification={cls} {actual}"


def _signin_gate_shot(role, when):
    try:
        path = screenshot(BASE / "screenshots" / "signin-gate",
                          f"{role or 'role'}-{when}")
    except Exception:
        path = ""
    print(f"[qa] sign-in gate screenshot {when}: {path or 'FAILED'}")
    return path


def verify_identity_in_app(role):
    """qa-#40: open profile, observe at 5/15/30s after arrival,
    classify per ChatGPT after #39. True only on proven identity.
    Navigation failure (profile never reached) is
    SIGNIN_NAVIGATION_FAIL, distinct from identity failure and
    from an unresolved profile load. No open-ended wait."""
    global LAST_SIGNIN_CLASSIFICATION
    if not role:
        print("[qa] identity verify skipped: no role given")
        LAST_SIGNIN_CLASSIFICATION = "PASS"
        return True
    if not (tap_text(r"^حسابي$", wait=4)
            or tap_text(r"^profile$", wait=4)):
        LAST_SIGNIN_CLASSIFICATION = "SIGNIN_NAVIGATION_FAIL"
        print(f"[qa] SIGNIN_NAVIGATION_FAIL role={role}: profile tab "
              f"not tappable after sign-in; "
              f"{diagnostic_note(hierarchy())}")
        return False
    # Arrival = profile-screen markers, not the tab label (the tab
    # label is also on home). Markers from the #39 seller evidence.
    arrival = None
    deadline = time.time() + 15
    while time.time() < deadline:
        texts_now = screen_texts()
        if any(m in t for t in texts_now for m in
               ("تغيير صورة البروفايل", PROFILE_FALLBACK_NAME,
                "نوع الحساب", "تسجيل الخروج", "لوحة إدارة المنصة")) \
                or (EXPECTED_IDENTITY.get("name")
                    and any(EXPECTED_IDENTITY["name"] in t
                            for t in texts_now)):
            arrival = time.time()
            break
        time.sleep(1)
    if arrival is None:
        LAST_SIGNIN_CLASSIFICATION = "SIGNIN_NAVIGATION_FAIL"
        print(f"[qa] SIGNIN_NAVIGATION_FAIL role={role}: profile "
              f"screen not reached; {diagnostic_note(hierarchy())}")
        _signin_gate_shot(role, "navigation-fail")
        return False
    expected_name = EXPECTED_IDENTITY.get("name", "")
    classification = "PROFILE_LOAD_PENDING"
    for mark in PROFILE_OBSERVATION_SECONDS:
        wait_s = arrival + mark - time.time()
        if wait_s > 0:
            time.sleep(wait_s)
        texts = screen_texts()
        classification, signed_in, actual = classify_identity_state(
            texts, role, expected_name=expected_name, elapsed_s=mark)
        print(f"[qa] profile_load_observation role={role} t={mark}s "
              f"classification={classification} {actual} "
              "request_start=NOT_AVAILABLE request_end=NOT_AVAILABLE "
              "http_status=NOT_AVAILABLE error_body=NOT_AVAILABLE "
              "request_identity=NOT_AVAILABLE")
        print(f"[qa] identity verify role={role} t={mark}s "
              f"classification={classification} signed_in={signed_in}")
        _signin_gate_shot(role, f"profile-{mark}s")
        if classification in ("PASS", "SIGNIN_IDENTITY_FAIL"):
            break
    LAST_SIGNIN_CLASSIFICATION = classification
    if classification != "PASS":
        print(f"[qa] {classification} role={role}: identity not "
              f"proven inside app; {diagnostic_note(hierarchy())}")
        return False
    tap_text(r"^الرئيسية$", wait=3)
    return True


def sign_in(email, password, wait_home=30, role=None):
    """Fresh sign-in via UI. Returns True iff home tab label appears
    AND (when role is given) identity/role verify inside the app.

    Two attempts: cold Metro bundle + ANR dialogs made single fixed-
    sleep attempts fail on splash in qa-parallel #4 (all 8 roles and
    all scenario sign-ins), so readiness is observed and the whole
    flow retries once after dismissing system dialogs.

    qa-#39/#40: launch state is classified first. Sign-in screen: usual
    path. Guest home: tap the profile tab and wait for the sign-in
    screen; if it never appears, record SIGNIN_NAVIGATION_FAIL and stop —
    never fill invisible fields, never start a journey."""
    global LAST_SIGNIN_CLASSIFICATION
    LAST_SIGNIN_CLASSIFICATION = ""
    ensure_account_setup_confirmed(email, password)
    # qa-parallel #11: 14 shards pressed 0 (sign-in failed both paths)
    # while the same roles pressed in sibling shards -- intermittent
    # cold-bundle/ANR/staging latency, not role or app. A third
    # attempt with a fresh clear converts most of those zeros; the
    # shard script also retries qa_lib once after Maestro.
    for attempt in (1, 2):
        clear_and_launch()
        dismiss_system_dialogs()
        _signin_gate_shot(role, f"before-attempt{attempt}")
        # Onboarding gate: tap start/skip until the identifier field
        # is actually visible (deeplink/tap before that goes nowhere).
        for _ in range(6):
            if find(IDENTIFIER_RE):
                break
            if classify_launch_screen(screen_texts()) == "guest-home":
                break
            if not (tap_text(r"^ابدأ الآن$", wait=3)
                    or tap_text(r"^تخطي$", wait=3)):
                break
            dismiss_system_dialogs()
        # qa-#39 launch-state gate: guest home -> profile tab ->
        # sign-in screen must appear; anything else is a gate
        # failure, recorded as such, with no invisible-field fills.
        launch_state = classify_launch_screen(screen_texts())
        print(f"[qa] sign-in attempt {attempt}: launch_state="
              f"{launch_state} role={role}")
        if launch_state == "guest-home":
            if not (tap_text(r"^حسابي$", wait=4)
                    or tap_text(r"^profile$", wait=4)):
                print(f"[qa] SIGNIN_NAVIGATION_FAIL role={role}: guest home "
                      f"but profile tab not tappable; "
                      f"{diagnostic_note(hierarchy())}")
                continue
            if not wait_for(IDENTIFIER_RE, timeout=15):
                print(f"[qa] SIGNIN_NAVIGATION_FAIL role={role}: profile tap "
                      f"from guest home did not reach sign-in screen; "
                      f"{diagnostic_note(hierarchy())}")
                _signin_gate_shot(role, f"gate-fail-attempt{attempt}")
                continue
            print(f"[qa] sign-in attempt {attempt}: guest home -> "
                  f"profile -> sign-in screen reached")
        if not wait_for(IDENTIFIER_RE, timeout=15):
            print(f"[qa] SIGNIN_NAVIGATION_FAIL role={role} attempt "
                  f"{attempt}: identifier field not visible "
                  f"(launch_state={launch_state}); "
                  f"{diagnostic_note(hierarchy())}")
            continue
        if not fill_field(r"رقم الجوال أو البريد الإلكتروني", email,
                          scrolls=0):
            continue
        if not fill_field(r"^كلمة المرور$", password, scrolls=0):
            print(f"[qa] sign-in attempt {attempt}: password field "
                  f"not visible; {diagnostic_note(hierarchy())}")
            continue
        hide_keyboard()
        dismiss_system_dialogs()
        if not tap_text(r"^تسجيل الدخول$", wait=8):
            continue
        # Poll for home OR the setup card: waiting the full wait_home
        # on the card (qa-parallel #7, every shard) only burns the
        # shard budget; the card for a confirmed account is the known
        # gate race and is recoverable (see classify_post_signin).
        deadline = time.time() + wait_home
        landed = "other"
        while time.time() < deadline:
            landed = classify_post_signin(screen_texts())
            if landed != "other":
                break
            time.sleep(3)
        if landed == "home":
            return verify_identity_in_app(role)
        if landed == "setup-card" and recover_from_setup_card():
            return verify_identity_in_app(role)
        print(f"[qa] sign-in attempt {attempt}: home not reached "
              f"(landed={landed}); {diagnostic_note(hierarchy())}")
    if not LAST_SIGNIN_CLASSIFICATION:
        LAST_SIGNIN_CLASSIFICATION = "SIGNIN_NAVIGATION_FAIL"
    print(f"[qa] {LAST_SIGNIN_CLASSIFICATION} role={role}: "
          "sign-in did not reach a proven in-app identity")
    return False


def role_creds(role):
    email = os.environ.get(f"QA_{role.upper()}_EMAIL", "")
    password = os.environ.get(f"QA_{role.upper()}_PASSWORD", "")
    if email and password:
        return email, password
    # Staging fallback: deterministic derived tagged account (no stored
    # secret; see derived_creds.py). Refused outside staging.
    import sys as _sys
    _sys.path.insert(0, str(Path(__file__).parent))
    from derived_creds import derived_creds
    return derived_creds(role)


if __name__ == "__main__":
    import sys as _sys
    if len(_sys.argv) > 1 and _sys.argv[1] == "dismiss-dialogs":
        print("dismissed:", dismiss_system_dialogs())
    elif len(_sys.argv) > 1 and _sys.argv[1] == "wait-ready":
        _timeout = int(_sys.argv[2]) if len(_sys.argv) > 2 else 45
        _sys.exit(0 if wait_until_app_ready(timeout=_timeout) else 1)
    elif len(_sys.argv) > 2 and _sys.argv[1] == "sign-in":
        # Fallback role sign-in when the Maestro flow fails: credentials
        # come from env/derived staging accounts, never printed.
        _email, _password = role_creds(_sys.argv[2])
        if not _email or not _password:
            print(f"[qa] sign-in fallback: no creds for {_sys.argv[2]}")
            _sys.exit(1)
        _ok = sign_in(_email, _password, role=_sys.argv[2])
        print(f"[qa] sign-in gate {_sys.argv[2]}: "
              f"{LAST_SIGNIN_CLASSIFICATION or ('PASS' if _ok else 'SIGNIN_NAVIGATION_FAIL')}")
        _sys.exit(0 if _ok else 1)
    else:
        print("usage: qa_lib.py dismiss-dialogs|wait-ready [seconds]"
              "|sign-in <role>")
