#!/usr/bin/env python3
"""Account-creation test (staging only, tagged accounts, no real money).

Ahmed asked where signup testing was: it existed only as guest-1
Maestro 01 (type selection + empty validation), which the
roles-scenarios shard set excludes entirely. This script is the
missing piece and runs inside scenarios-a (present in every set):
data signup, field errors, weak password, existing account, OTP
wrong/resend/change-email, Google picker from signup, setup card
visibility per role, logout + account switch. Correct-OTP completion
and Google completion stay NOT TESTED (no mailbox / no Google account
on the emulator; staging email rate limit). Refuses outside staging.
"""
import os
import secrets
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from qa_lib import (BASE, BROWSER_PKGS, GOOGLE_PKGS, PKG, Recorder, back,
                    clear_and_launch, deeplink, diagnostic_note,
                    dismiss_system_dialogs, fill_by_label, find,
                    foreground_pkg, hierarchy, hide_keyboard, role_creds,
                    screen_texts, shell, sign_in, swipe_up, tap_node,
                    tap_text, type_text, wait_for)

OUT = BASE / "signup"
ROLES = ("seller", "buyer", "renter", "lawyer", "office",
         "admin", "finance", "support")
CASES = [
    "empty-fields validation", "invalid-email validation",
    "weak-password validation", "data signup reaches OTP",
    "OTP wrong code rejected", "OTP resend countdown",
    "OTP change-email returns to signup",
    "OTP correct code completes signup",
    "existing-account rejected", "Google picker from signup",
    "Google signup completion",
] + [f"confirmed account lands home, no setup card: {r}" for r in ROLES] + [
    "logout from profile", "switch account sign-in"]


def edits():
    return [n for n in hierarchy()
            if "EditText" in n["class"] and n["package"] == PKG]


LABELS = {0: r"الاسم الكامل", 1: r"البريد الإلكتروني",
          2: r"^كلمة المرور$"}


def fill_nth(index, value, clear=False):
    """Fill by field LABEL with on-screen+focus+value verification.
    qa-parallel #11: index-based taps hit off-screen EditTexts (RN
    ScrollView renders them with bounds below the fold), typing went
    nowhere, and weak-password/OTP/existing-account all failed as if
    the app had not validated. Labels are the stable anchor."""
    return fill_by_label(LABELS[index], value, scrolls=10, clear=clear)


LAST_GOTO_REASON = ""


def goto_signup():
    """Reach sign-up from sign-in by observed waits (no fixed sleeps).

    qa-parallel #10: 21/21 FAIL (tool), stuck on sign-in. Root cause in
    the app source: the footer is one Text node «ليس لديك حساب؟ إنشاء
    حساب» with a nested link, so the anchored pattern ^إنشاء حساب$
    never matched, and the link sits below the fold. Fix: unanchored
    pattern, scroll until visible, observed wait for the account-type
    cards, then a deeplink fallback; every failure records its reason.
    """
    global LAST_GOTO_REASON
    clear_and_launch()
    dismiss_system_dialogs()
    deadline = time.time() + 90
    while time.time() < deadline:
        if find(r"رقم الجوال أو البريد الإلكتروني"):
            break
        if find(r"مالك عقار|باحث عن عقار"):
            LAST_GOTO_REASON = "already on signup"
            return True
        if not (tap_text(r"^ابدأ الآن$", wait=3)
                or tap_text(r"^تخطي$", wait=3)):
            time.sleep(2)
        dismiss_system_dialogs()
    if not wait_for(r"رقم الجوال أو البريد الإلكتروني", timeout=60):
        LAST_GOTO_REASON = ("sign-in field never appeared; "
                            + diagnostic_note(hierarchy(), limit=30))
        return False
    hide_keyboard()
    for attempt in (1, 2):
        if tap_text(r"إنشاء حساب|Create one", wait=5, scrolls=6):
            if wait_for(r"مالك عقار|باحث عن عقار|Property Owner|"
                        r"Property Seeker", timeout=45, scrolls=2):
                LAST_GOTO_REASON = f"footer link tapped (attempt {attempt})"
                return True
            LAST_GOTO_REASON = ("footer link tapped but signup cards "
                                "never appeared; "
                                + diagnostic_note(hierarchy(), limit=30))
        else:
            LAST_GOTO_REASON = ("«إنشاء حساب» footer link not found after "
                                "scrolling sign-in; "
                                + diagnostic_note(hierarchy(), limit=30))
        swipe_up()
    # Fallback: direct route, still observed; reason keeps the UI failure.
    deeplink("auth/sign-up", wait=8)
    if wait_for(r"مالك عقار|باحث عن عقار", timeout=45, scrolls=2):
        LAST_GOTO_REASON += " | reached via deeplink fallback"
        return True
    LAST_GOTO_REASON += " | deeplink fallback also failed"
    return False


def submit():
    hide_keyboard()
    return tap_text(r"^متابعة$", wait=6, scrolls=3)


def main():
    rec = Recorder(phase="signup", role="guest", out_dir=OUT)
    if os.environ.get("QA_ENV_NAME", "") != "staging":
        for case in CASES:
            rec.record("auth/sign-up", case, "NOT TESTED",
                       "signup test is staging-only (tagged accounts)")
        rec.write("signup-results")
        return 0
    stamp = f"{int(time.time())}{secrets.randbelow(1000):03d}"
    # qa-parallel #12: Supabase Auth rejects example.com domains
    # (email_address_invalid -> «بعض البيانات المدخلة غير صحيحة
    # الصيغة»), so data signup never reached OTP. Use a unique
    # tagged address on a real-mail domain Auth accepts; the mailbox
    # is unreadable to us, so correct-OTP completion stays
    # NOT TESTED, but the OTP screen itself must now be reached.
    # Staging only (guard above); no secret in the address.
    email = f"qa20261224.signup{stamp}@gmail.com"
    password = "Qa1!" + secrets.token_hex(10)

    if not goto_signup():
        for case in CASES:
            rec.record("auth/sign-up", case, "FAIL (tool)",
                       f"signup screen not reached: {LAST_GOTO_REASON}")
        rec.write("signup-results")
        return 0
    rec.pressed += 1

    # 1) empty fields
    submit(); rec.pressed += 1
    ok = bool(find(r"اختر نوع الحساب|أدخل الاسم|بيانات ناقصة"))
    rec.record("auth/sign-up", CASES[0], "PASS" if ok else "FAIL",
               "empty submit shows validation" if ok
               else f"no validation text; {diagnostic_note(hierarchy())}",
               shot=True)

    # select seeker, invalid email + weak password
    tap_text(r"باحث عن عقار", wait=3, scrolls=2); rec.pressed += 1
    fill_nth(0, "QA Signup Tester")
    fill_nth(1, "not-an-email")
    fill_nth(2, "short")
    submit(); rec.pressed += 1
    ok = bool(find(r"صيغة البريد الإلكتروني غير صحيحة"))
    rec.record("auth/sign-up", CASES[1], "PASS" if ok else "FAIL",
               "invalid email rejected" if ok
               else f"expected email-format error; "
                    f"{diagnostic_note(hierarchy())}", shot=True)

    # fix email only -> weak password must surface
    fill_nth(1, email, clear=True)
    submit(); rec.pressed += 1
    ok = bool(find(r"كلمة المرور يجب أن تكون 8 أحرف"))
    rec.record("auth/sign-up", CASES[2], "PASS" if ok else "FAIL",
               "weak password rejected" if ok
               else f"expected password-length error; "
                    f"{diagnostic_note(hierarchy())}", shot=True)

    # strong password -> OTP screen (or home/setup if confirmation off)
    fill_nth(2, password, clear=True)
    submit(); rec.pressed += 1
    on_otp = wait_for(r"تأكيد بريدك الإلكتروني|تأكيد الحساب", timeout=45)
    landed_home = bool(find(r"^الرئيسية$|بطاقة بيانات المكتب"))
    rec.record("auth/sign-up", CASES[3],
               "PASS" if (on_otp or landed_home) else "FAIL",
               "reached OTP screen" if on_otp else
               "signed in directly (email confirmation off)"
               if landed_home else
               f"neither OTP nor home; {diagnostic_note(hierarchy())}",
               shot=True)

    if on_otp:
        nodes = edits()
        if nodes:
            tap_node(nodes[0], wait=2)
        type_text("000000"); rec.pressed += 1
        tap_text(r"^تأكيد الحساب$", wait=6); rec.pressed += 1
        ok = bool(find(r"الرمز غير صحيح|غير صحيح|منتهي"))
        rec.record("auth/verify-otp", CASES[4],
                   "PASS" if ok else "FAIL",
                   "wrong OTP rejected with clear error" if ok
                   else f"no invalid-code error; "
                        f"{diagnostic_note(hierarchy())}", shot=True)
        ok = bool(find(r"إعادة الإرسال خلال|إعادة إرسال الرمز"))
        rec.record("auth/verify-otp", CASES[5],
                   "PASS" if ok else "FAIL",
                   "resend control/countdown visible" if ok
                   else "resend control missing", shot=True)
        tap_text(r"استخدام بريد آخر", wait=5, scrolls=2)
        rec.pressed += 1
        ok = wait_for(r"مالك عقار|باحث عن عقار", timeout=30)
        rec.record("auth/verify-otp", CASES[6],
                   "PASS" if ok else "FAIL",
                   "change-email returned to signup" if ok
                   else "did not return to signup", shot=True)
    else:
        for i in (4, 5, 6):
            rec.record("auth/verify-otp", CASES[i], "NOT TESTED",
                       "OTP screen not reached in this run")
        goto_signup()
    rec.record("auth/verify-otp", CASES[7], "NOT TESTED",
               "tagged mailbox unreadable to the test; staging email "
               "rate limit; needs a readable test mailbox")

    # Existing account: reuse the address just signed up above.
    # The derived seller address is on example.com, which Auth
    # rejects on format before any exists check (#12), and #12's
    # attempt was also polluted by appended autocomplete text
    # ('...example.com to to to') -- fills now verify exact value
    # with a clean retry (qa_lib.value_matches).
    existing_email = email
    if existing_email and (find(r"باحث عن عقار") or goto_signup()):
        tap_text(r"باحث عن عقار", wait=3, scrolls=2); rec.pressed += 1
        fill_nth(0, "QA Existing Tester", clear=True)
        fill_nth(1, existing_email, clear=True)
        fill_nth(2, password, clear=True)
        submit(); rec.pressed += 1
        ok = wait_for(r"هذا البريد مسجّل بالفعل", timeout=30)
        rec.record("auth/sign-up", CASES[8],
                   "PASS" if ok else "FAIL",
                   "existing email rejected clearly" if ok
                   else f"no email-exists error; "
                        f"{diagnostic_note(hierarchy())}", shot=True)
    else:
        rec.record("auth/sign-up", CASES[8], "NOT TESTED",
                   "signup screen not reached for existing-account case")

    # Google from signup: native picker, any browser = FAIL
    if find(r"المتابعة عبر جوجل") or goto_signup():
        tap_text(r"المتابعة عبر جوجل", wait=3, scrolls=2)
        rec.pressed += 1
        verdict, note = "FAIL", "picker did not appear"
        for _ in range(10):
            time.sleep(2)
            fg = foreground_pkg()
            if fg in BROWSER_PKGS:
                verdict, note = "FAIL", f"browser opened ({fg})"
                break
            if fg in GOOGLE_PKGS or find(r"اختر حساب|Choose an account"):
                verdict, note = "PASS", "native Google picker, no browser"
                break
        rec.record("auth/sign-up", CASES[9], verdict, note, shot=True)
        back(wait=3)
    else:
        rec.record("auth/sign-up", CASES[9], "NOT TESTED",
                   "Google button not reached")
    rec.record("auth/sign-up", CASES[10], "NOT TESTED",
               "no Google account on emulator; device proof required")

    # Confirmed-account landing per role. qa-parallel #11: the old
    # expectation (setup card visible) predates the PR #42 gate fix;
    # derived profiles are confirmed+complete, so the CORRECT outcome
    # is home with NO card. A card here would be the gate regression.
    for role in ROLES:
        em, pw = role_creds(role)
        case = f"confirmed account lands home, no setup card: {role}"
        if not em or not sign_in(em, pw):
            rec.record("account-setup", case, "NOT TESTED",
                       "role sign-in did not reach home")
            continue
        on_home = bool(find(r"^الرئيسية$"))
        card = bool(find(r"بطاقة بيانات المكتب / المالك"))
        rec.record("account-setup", case,
                   "PASS" if (on_home and not card) else "FAIL",
                   "confirmed account on home, setup card absent "
                   "(PR #42 gate behaviour)"
                   if on_home and not card else
                   f"on_home={on_home} card_visible={card}; "
                   + diagnostic_note(hierarchy()),
                   shot=True)

    # logout (seller) then switch account (buyer). #11 recorded a
    # listing page: deeplink (tabs)/profile did not land on profile.
    # Go via the حسابي tab, verify profile markers, then scroll to
    # sign-out and confirm the dialog (هل تريد تسجيل الخروج...؟).
    em, pw = role_creds("seller")
    logged_out = False
    if em and sign_in(em, pw):
        deeplink("", wait=8)
        tap_text(r"^حسابي$", wait=4)
        if wait_for(r"تسجيل الخروج|الملف الشخصي|حسابي", timeout=30,
                    scrolls=2):
            if tap_text(r"^تسجيل الخروج$", wait=4, scrolls=16):
                rec.pressed += 1
                if wait_for(r"هل تريد تسجيل الخروج", timeout=15):
                    tap_text(r"^تسجيل الخروج$", wait=5)
                    rec.pressed += 1
                logged_out = wait_for(
                    r"رقم الجوال أو البريد الإلكتروني|ابدأ الآن",
                    timeout=45)
    rec.record("profile", CASES[-2],
               "PASS" if logged_out else "FAIL",
               "logout returned to sign-in/onboarding" if logged_out
               else f"logout not confirmed; {diagnostic_note(hierarchy())}",
               shot=True)
    em, pw = role_creds("buyer")
    switched = bool(em and sign_in(em, pw))
    rec.record("auth/sign-in", CASES[-1],
               "PASS" if switched else "FAIL",
               "buyer signed in after seller logout" if switched
               else "switch-account sign-in failed", shot=True)

    counts = rec.write("signup-results")
    print(f"signup done: pressed={rec.pressed} counts={counts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
