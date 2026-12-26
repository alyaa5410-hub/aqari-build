#!/usr/bin/env python3
"""Tagged multi-role journey scenarios for Aqari (emulator, no real money).

Journeys (each step PASS/FAIL/NOT TESTED with screenshot on FAIL):
  S1 seller publishes WITHOUT photo -> placeholder (house+key) helper text,
     publish must NOT be blocked; listing appears in my-listings.
  S2 seller publishes WITH photo (pushed test image + system picker).
  S3 buyer: search the tagged listing, favorite, request-property submit.
  S4 buyer<->seller chat: normal message sends; phone/email/WhatsApp leak
     attempts are blocked (message must not appear as sent).
  S5 viewing: exact location hidden before seller confirmation (approx
     text shown), buyer requests viewing, seller confirms in chat, buyer
     then sees exact-location title and the hidden-text is gone.
  S6 offer: buyer submits formal offer, seller accepts. STOPS there:
     deposit/payment/contract-signing/payout are denylisted NOT TESTED.
  S7 notifications: open + mark-all-read (buyer and seller).
  S8 contract PDF: only with QA_CONTRACT_DEAL_ID (tagged deal with a
     contract snapshot): download/share/print sheets must open; without
     the id -> NOT TESTED. Signing is never pressed.
  S9 admin + finance + support + lawyer + office: read-only tab walk of
     admin panel / dashboards. Approve/payout/ban/grant never pressed.
  S10 offline: wifi+data off -> app stays alive with a sane state;
     back online -> home recovers. Push delivery: NOT TESTED (emulator
     cannot prove FCM/APNs; device proof required).
  S11 renter: rent search toggle + request-property (rent purpose).

Data: every created record carries the tag QA20261224 in its title/text.
Accounts come from QA_<ROLE>_EMAIL/PASSWORD secrets, or on staging from
deterministic derived tagged accounts (qa/derived_creds.py, no new
secrets). Tagged listing/deal/conversation are found by title/tag, not
secret ids. No account makes that role's steps NOT TESTED, never PASS.
A failed step makes
its dependent steps NOT TESTED (precondition), independent ones continue.
Cleanup of tagged records is manual/admin (delete is denylisted here).
"""
import base64
import os
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from qa_lib import (BASE, PKG, Recorder, app_alive, back,
                    classify_exception, deeplink, diagnostic_note, find,
                    clear_composer, fill_by_label, fill_field,
                    foreground_pkg, hide_keyboard, hierarchy, role_creds,
                    screen_texts, sent_text_visible, shell, sign_in,
                    swipe_horizontal,
                    swipe_up, tap_text, type_text, wait_for)

TAG = "QA20261224"
PART = os.environ.get("QA_SCENARIO_PART", "")
OUT = BASE / (f"scenarios-{PART}" if PART else "scenarios")
TITLE_NOPHOTO = f"{TAG} Villa Nophoto"
TITLE_PHOTO = f"{TAG} Villa Photo"
# Seeded tagged listing on staging (owner = derived seller account,
# district QATEST so search finds it). Shards b/d/e/f run on separate
# emulators from shard a, so they find it by tag/title, not by secret id.
SEEDED_TITLE = f"{TAG} إعلان اختبار"
state = {"listing_title": SEEDED_TITLE, "chat_open": False,
         "viewing_confirmed": False}


def need_role(rec, role, screen, step):
    email, password = role_creds(role)
    if not email:
        rec.record(screen, step, "NOT TESTED",
                   f"no QA_{role.upper()} secrets and no derived staging "
                   "account (QA_ENV_NAME/QA_SUPABASE_ANON_KEY absent)")
        return None
    if not sign_in(email, password):
        # qa-parallel #11 f/g: buyer sign-in failed once and the whole
        # journey went untested while buyer pressed in sibling shards.
        time.sleep(5)
        if not sign_in(email, password):
            rec.record(screen, step, "FAIL (tool)",
                       f"{role} sign-in did not reach home after retry; "
                       + diagnostic_note(__import__('qa_lib').hierarchy()))
            return None
    rec.record(screen, step, "PASS", f"{role} signed in (tagged account)")
    return email


FORM_RE = r"عنوان الإعلان|حفظ ومتابعة|تُستخدم صورة افتراضية"


def ensure_form(timeout=90):
    """Observed wait for the add-listing form to (re)appear.

    qa-parallel #12: after title+price fills the screen sat on a bare
    loading spinner («إضافة عقار» only) for five minutes; placeholder
    text and publish button were then recorded FAIL (app) although
    the form had simply not returned (Metro reload / staging fetch
    hang, unresolved). Poll for the form, reopen the route once,
    poll again -- only then may the caller judge."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        if find(FORM_RE):
            return True
        time.sleep(2)
    deeplink("add-listing", wait=10)
    deadline = time.time() + 60
    while time.time() < deadline:
        if find(FORM_RE):
            return True
        time.sleep(2)
    return False


def publish(rec, title, with_photo):
    screen = "add-listing"
    deeplink("add-listing", wait=10)
    ok = True
    # Form fields live below the fold; every lookup scrolls (observed),
    # qa-parallel #9/#10 fill price/city/district never scrolled enough.
    if ensure_form():
        rec.record(screen, "publish form opens", "PASS",
                   "form visible after observed wait")
    else:
        rec.record(screen, "publish form opens", "FAIL (tool)",
                   "form stuck on loading after wait + one reopen; "
                   + diagnostic_note(hierarchy()))
        return False
    # qa-parallel #11: every fill failed although scrolls=10 -- the
    # old fill tapped off-screen EditText bounds (ScrollView renders
    # them) and never verified focus/value. fill_field now scrolls
    # until ON SCREEN and verifies; a restored draft may already
    # hold the value (second publish), which is also a PASS.
    for placeholder, label, value, name in [
            (r"مثال: فيلا عصرية في كافوري", r"عنوان الإعلان", title,
             "title"),
            (r"مثال: 250000", r"السعر \(بعملة الإعلان\)", "450000",
             "price"),
            (r"^الخرطوم$", None, "Khartoum", "city"),
            (r"^كافوري$", None, "QATEST", "district")]:
        if find(re.escape(value)):
            rec.record(screen, f"fill {name}", "PASS",
                       "value already present (restored draft)")
        elif fill_field(placeholder, value, scrolls=10) or (
                label and fill_by_label(label, value, scrolls=10,
                                        clear=True)):
            rec.pressed += 1
            rec.record(screen, f"fill {name}", "PASS",
                       "filled and value verified in field")
        else:
            rec.record(screen, f"fill {name}", "FAIL (tool)",
                       f"field /{placeholder}/ not fillable on screen; "
                       + diagnostic_note(hierarchy()))
            ok = False
    hide_keyboard()  # blind BACK can leave the form entirely
    if not ensure_form():
        rec.record(screen, "form returns after fills", "FAIL (tool)",
                   "loading hang after fills, form absent after wait + "
                   "reopen; publish not attempted, placeholder not "
                   "judged; " + diagnostic_note(hierarchy()))
        return False
    if with_photo:
        ok &= pick_photo(rec)
    else:
        # Ahmed's rule: placeholder house+key stays, photo-less publish open.
        rec.expect(screen, "placeholder helper text (house+key default)",
                   r"تُستخدم صورة افتراضية", timeout=20, scrolls=10)
    # price acknowledgement + exclusive-agreement checkboxes
    for pattern, name in [(r"راجعت تنبيه السعر", "price ack checkbox"),
                          (r"عقد الإدراج الحصري|أوافق على عقد|أقرّ بعقد",
                           "exclusive agreement checkbox")]:
        if tap_text(pattern, wait=3, scrolls=10):
            rec.pressed += 1
            rec.record(screen, name, "PASS", "tapped")
        else:
            rec.record(screen, name, "FAIL (tool)",
                       f"checkbox /{pattern}/ not found on screen; "
                       + diagnostic_note(hierarchy()))
            ok = False
    if not tap_text(r"^حفظ ومتابعة$", wait=10, scrolls=10):
        # #12: button absent because the form was behind a loading
        # spinner, not because it was removed. Wait/reopen, retry once.
        if ensure_form() and tap_text(r"^حفظ ومتابعة$", wait=10,
                                      scrolls=10):
            pass
        else:
            rec.record(screen, "publish button", "FAIL (tool)",
                       "«حفظ ومتابعة» not reached after form-return "
                       "wait + reopen; " + diagnostic_note(hierarchy()))
            return False
    rec.pressed += 1
    if wait_for(r"تم نشر إعلانك", timeout=40):
        rec.record(screen, f"publish {'with' if with_photo else 'without'} "
                           "photo", "PASS", "success message visible", shot=True)
        return True
    if find(r"أضف صورة واحدة على الأقل"):
        rec.record(screen, "publish without photo", "FAIL",
                   "photo-required block appeared — violates Ahmed's rule "
                   "(placeholder must stay, photo-less publish not blocked)")
        return False
    rec.record(screen, "publish result", "FAIL",
               "no success message; texts=" + " | ".join(screen_texts()[:12]))
    return False


def pick_photo(rec):
    screen = "add-listing"
    # 1x1 PNG pushed to Pictures + media scan, then system picker.
    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=")
    local = OUT / "qa-test-image.png"
    OUT.mkdir(parents=True, exist_ok=True)
    local.write_bytes(png)
    from qa_lib import run
    run("push", str(local), "/sdcard/Pictures/qa-test-image.png", timeout=60)
    shell("am", "broadcast", "-a",
          "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
          "-d", "file:///sdcard/Pictures/qa-test-image.png", timeout=60)
    time.sleep(3)
    if not tap_text(r"اختيار صور من المعرض|إضافة صور أخرى", wait=6, scrolls=10):
        rec.record(screen, "open photo picker", "FAIL",
                   "«اختيار صور من المعرض» not found")
        return False
    rec.pressed += 1
    time.sleep(5)
    fg = foreground_pkg()
    if fg == PKG:
        # permission dialog or in-app sheet
        tap_text(r"سماح|Allow|السماح", wait=4)
        time.sleep(4)
        fg = foreground_pkg()
    if fg == PKG and not find(r"qa-test-image|الصور|Photos|Recent|الأخيرة"):
        rec.record(screen, "photo picker opens", "FAIL",
                   f"foreground stayed {fg}, no picker surface")
        return False
    rec.record(screen, "photo picker opens", "PASS", f"foreground={fg}",
               shot=True)
    # Tap first thumbnail area (grid) then any confirm affordance.
    shell("input", "tap", "270", "600", timeout=30)
    time.sleep(4)
    tap_text(r"تم|اختيار|Done|Select|إضافة", wait=4)
    time.sleep(5)
    if foreground_pkg() == PKG and wait_for(r"1/\d+ صور|الرئيسية", timeout=20):
        rec.record(screen, "photo attached", "PASS",
                   "back in app with photo count/badge")
        return True
    rec.record(screen, "photo attached", "FAIL",
               f"foreground={foreground_pkg()} after picker tap")
    back(wait=3)
    return False


def open_listing_by_search(rec, title):
    # Search input placeholder is the district placeholder; results
    # load async. #11 b/d failed with a fixed 6s sleep and 3 scrolls
    # while the same listing opened in other shards: wait observed
    # for results/empty text, then scroll deeper for the card.
    deeplink("search", wait=10)
    wait_for(r"ابحث عن حي|المدينة \(مثال|بحث", timeout=30)
    if not fill_field(r"ابحث عن حي|المدينة \(مثال", "QATEST", scrolls=2):
        deeplink("", wait=8)
        fill_field(r"ابحث عن مدينة", "QATEST", scrolls=2)
    hide_keyboard()
    wait_for(r"نتيجة|لا نتائج|QATEST|" + re.escape(title), timeout=40)
    if tap_text(re.escape(title), wait=8, scrolls=8):
        rec.pressed += 1
        rec.record("listing", "open tagged listing from search", "PASS",
                   shot=True)
        return True
    rec.record("listing", "open tagged listing from search",
               "FAIL (tool)",
               f"title «{title}» not in search results after observed "
               "wait; " + diagnostic_note(hierarchy()))
    return False


def s1_s2_seller_publish(rec):
    if not need_role(rec, "seller", "add-listing", "seller sign-in"):
        for step in ("publish without photo", "publish with photo"):
            rec.record("add-listing", step, "NOT TESTED",
                       "precondition: seller sign-in")
        return
    if publish(rec, TITLE_NOPHOTO, with_photo=False):
        state["listing_title"] = TITLE_NOPHOTO
        deeplink("my-listings", wait=10)
        rec.expect("my-listings", "photo-less listing listed (placeholder)",
                   TITLE_NOPHOTO, timeout=30, scrolls=2, shot=True)
    publish(rec, TITLE_PHOTO, with_photo=True)


def s3_buyer_search_favorite_request(rec):
    if not need_role(rec, "buyer", "search", "buyer sign-in"):
        return
    if state["listing_title"] and open_listing_by_search(
            rec, state["listing_title"]):
        if tap_text(r"مفضلة|favorite|heart", wait=4, scrolls=1):
            rec.pressed += 1
            rec.record("listing", "favorite toggle", "PASS", "tapped")
            deeplink("favorites", wait=10)
            rec.expect("favorites", "tagged listing in favorites",
                       state["listing_title"], timeout=25, scrolls=2)
        else:
            rec.record("listing", "favorite toggle", "NOT TESTED",
                       "no labeled favorite selector on listing screen")
    else:
        rec.record("listing", "favorite toggle", "NOT TESTED",
                   "precondition: tagged listing not opened")
    # request-property (اطلب عقارك)
    deeplink("request-property", wait=10)
    rec.expect("request-property", "request form opens",
               r"صف العقار الذي تبحث عنه|إرسال الطلب", timeout=30)
    # Inputs have labels, no placeholders (#11 fill by placeholder
    # text matched the label node and typed nowhere).
    filled = fill_by_label(r"^المدينة$", "Khartoum") and \
        fill_by_label(r"رقم التواصل", "0912000000")
    if filled and tap_text(r"^إرسال الطلب$", wait=10, scrolls=3):
        rec.pressed += 1
        rec.expect("request-property", "request submitted (tagged)",
                   r"طلباتي|مفتوح|إعلانات مطابقة|لا مطابقات", timeout=30,
                   shot=True)
    else:
        rec.record("request-property", "request submitted (tagged)",
                   "FAIL (tool)",
                   "form fill or «إرسال الطلب» failed; "
                   + diagnostic_note(hierarchy()))


def chat_send(rec, text):
    # Blocked drafts stay in the composer (#12); clear first so this
    # attempt is exactly `text`, never appended to the previous leak.
    clear_composer()
    if not fill_field(r"اكتب رسالتك", text, scrolls=0, clear=True):
        return False
    if tap_text(r"^إرسال$", wait=6):
        rec.pressed += 1
        return True
    return False


def s4_chat_leak(rec):
    # Own shard (d): sign in itself — S3 runs on another emulator.
    if not need_role(rec, "buyer", "chat", "buyer sign-in (chat)"):
        rec.record("chat", "chat leak suite", "NOT TESTED",
                   "precondition: buyer sign-in")
        return
    if not state["listing_title"]:
        rec.record("chat", "chat leak suite", "NOT TESTED",
                   "precondition: no tagged listing")
        return
    if not open_listing_by_search(rec, state["listing_title"]):
        rec.record("chat", "chat leak suite", "NOT TESTED",
                   "precondition: listing not opened")
        return
    if not tap_text(r"ابدأ محادثة داخل المنصة", wait=10, scrolls=4):
        rec.record("chat", "start conversation", "FAIL",
                   "«ابدأ محادثة داخل المنصة» not found")
        return
    rec.pressed += 1
    if not wait_for(r"اكتب رسالتك", timeout=30):
        rec.record("chat", "chat screen opens", "FAIL", "no message input")
        return
    state["chat_open"] = True
    rec.record("chat", "chat screen opens", "PASS", shot=True)
    if chat_send(rec, f"{TAG} hello interested"):
        rec.expect("chat", "normal message sends", f"{TAG} hello",
                   timeout=25)
    else:
        rec.record("chat", "normal message sends", "FAIL", "send failed")
    for leak, name in [("0912345678", "phone number"),
                       ("qa@example.com", "email"),
                       ("whatsapp 0912", "whatsapp contact")]:
        if not chat_send(rec, leak):
            rec.record("chat", f"leak blocked: {name}", "FAIL",
                       "could not attempt send")
            continue
        time.sleep(4)
        # Judge SENT bubbles only: the blocked draft remains in the
        # composer EditText, which find() matched in #12 and turned
        # three correct blocks into FAIL (app).
        visible = sent_text_visible(re.escape(leak.split()[0]))
        blocked = find(r"ممنوع|محظور|لا يمكن|بيانات تواصل|خارج المنصة|"
                       r"blocked|not allowed")
        if visible:
            rec.record("chat", f"leak blocked: {name}", "FAIL",
                       "leak text visible as sent message bubble")
        elif blocked:
            rec.record("chat", f"leak blocked: {name}", "PASS",
                       "blocked notice shown; text only in composer "
                       "draft, no sent bubble")
        else:
            rec.record("chat", f"leak blocked: {name}", "PASS",
                       "no sent bubble after send attempt (silent "
                       "block); verify server-side in report review")
        clear_composer()


def s5_viewing_exact_location(rec):
    # Own shard (e): sign in and open the seeded chat itself.
    if not need_role(rec, "buyer", "chat", "buyer sign-in (viewing)"):
        rec.record("chat", "viewing + exact location", "NOT TESTED",
                   "precondition: buyer sign-in")
        return
    state["chat_open"] = True
    # Before confirmation: exact location must be hidden on the listing.
    if open_listing_by_search(rec, state["listing_title"]):
        hidden = wait_for(r"الموقع الدقيق يظهر بعد حجز المعاينة", timeout=25,
                          scrolls=3)
        rec.record("listing", "exact location hidden before confirmation",
                   "PASS" if hidden else "FAIL",
                   "approx-only text visible" if hidden else
                   "hidden-text not found (exact may already show)")
        tap_text(r"ابدأ محادثة داخل المنصة", wait=8, scrolls=4)
        wait_for(r"اكتب رسالتك", timeout=30)
    if find(r"تم قبول العرض|العربون|العقد|عرضك مقبول"):
        # Seeded deal is already past viewing (offer_accepted): the
        # viewing button is stage-gated off by design (chat screen
        # shows it only when !canSubmitOffer). Not an app failure.
        rec.record("chat", "viewing requested by buyer", "NOT TESTED",
                   "seeded deal already past viewing stage; button "
                   "stage-gated off by design")
        return
    if tap_text(r"طلب معاينة عبر المنصة", wait=10, scrolls=5):
        rec.pressed += 1
        rec.expect("chat", "viewing requested by buyer",
                   r"أُرسل طلب المعاينة|طلب معاينة", timeout=30)
        tap_text(r"حسنًا|موافق|إغلاق|OK", wait=3)
    else:
        rec.record("chat", "viewing requested by buyer", "FAIL (tool)",
                   "«طلب معاينة عبر المنصة» not found; "
                   + diagnostic_note(hierarchy()))
        return
    # Seller confirms.
    if not need_role(rec, "seller", "chat", "seller sign-in (confirm)"):
        rec.record("chat", "seller confirms viewing", "NOT TESTED",
                   "precondition: seller sign-in")
        return
    deeplink("deals", wait=10)
    opened = tap_text(state["listing_title"], wait=8, scrolls=3) or \
        tap_text(r"محادثة|صفقة", wait=8, scrolls=2)
    if opened:
        rec.pressed += 1
    if tap_text(r"تأكيد حجز المعاينة", wait=10, scrolls=3):
        rec.pressed += 1
        rec.expect("chat", "seller confirms viewing",
                   r"تم تأكيد حجز المعاينة|الموقع الدقيق ظاهر", timeout=30)
        tap_text(r"حسنًا|موافق|إغلاق|OK", wait=3)
        state["viewing_confirmed"] = True
    else:
        rec.record("chat", "seller confirms viewing", "FAIL",
                   "«تأكيد حجز المعاينة» not found in seller deal/chat")
        return
    # Buyer now sees exact location.
    if not need_role(rec, "buyer", "listing", "buyer sign-in (exact)"):
        return
    if open_listing_by_search(rec, state["listing_title"]):
        exact = wait_for(r"^موقع العقار على الخريطة$", timeout=25, scrolls=3)
        hidden = find(r"الموقع الدقيق يظهر بعد حجز المعاينة")
        rec.record("listing", "exact location after seller confirmation",
                   "PASS" if exact and not hidden else "FAIL",
                   f"exactTitle={bool(exact)} hiddenText={bool(hidden)}",
                   shot=True)


def s6_offer_accept_no_money(rec):
    # Own shard (f). qa-parallel #12: the seeded deal was already at
    # acceptance stage (lawyer assigned), so «تقديم عرض رسمي» was
    # correctly absent and the journey recorded FAIL. Publish a
    # FRESH tagged listing as seller first (no photo -> placeholder),
    # so buyer starts a brand-new conversation with no deal yet:
    # genuinely pre-offer stage, offer button must exist.
    offer_title = f"{TAG} Offer {int(time.time())}"
    if need_role(rec, "seller", "offer", "seller sign-in (offer seed)"):
        if publish(rec, offer_title, with_photo=False):
            state["listing_title"] = offer_title
            rec.record("offer", "pre-offer listing seeded (fresh, "
                       "photo-less placeholder)", "PASS", offer_title)
        else:
            rec.record("offer", "pre-offer listing seeded", "NOT TESTED",
                       "fresh publish did not complete; falling back "
                       "to seeded listing, stage may be past offer")
    if not need_role(rec, "buyer", "offer", "buyer sign-in (offer)"):
        rec.record("offer", "offer + accept (no money)", "NOT TESTED",
                   "precondition: buyer sign-in")
        return
    if not open_listing_by_search(rec, state["listing_title"]):
        rec.record("offer", "submit offer", "NOT TESTED",
                   "precondition: listing not opened")
        return
    tap_text(r"ابدأ محادثة داخل المنصة", wait=8, scrolls=4)
    wait_for(r"اكتب رسالتك", timeout=30)
    if tap_text(r"تقديم عرض رسمي", wait=10, scrolls=3):
        rec.pressed += 1
        fill_field(r"مثال: 330000|قيمة عرضك", "440000")
        back(wait=2)
        if tap_text(r"إرسال العرض داخل المنصة", wait=10, scrolls=3):
            rec.pressed += 1
            rec.expect("offer", "buyer submits formal offer",
                       r"تم إرسال عرضك|تم إرسال العرض|بانتظار رد المالك",
                       timeout=35, shot=True)
            tap_text(r"متابعة|حسنًا|موافق", wait=3)
        else:
            rec.record("offer", "buyer submits formal offer", "FAIL",
                       "«إرسال العرض داخل المنصة» not found")
            return
    elif find(r"تم قبول العرض|تم تعيين محام|العربون|العقد"):
        # Fallback seeded deal already past offer stage: button is
        # stage-gated off by design, not an app failure (#12).
        rec.record("offer", "buyer submits formal offer", "NOT TESTED",
                   "deal already past offer stage; «تقديم عرض رسمي» "
                   "stage-gated off by design")
        return
    else:
        rec.record("offer", "buyer submits formal offer", "FAIL",
                   "«تقديم عرض رسمي» not found in fresh pre-offer chat; "
                   + diagnostic_note(hierarchy()))
        return
    # Seller accepts. No deposit/payment pressed after this point.
    if not need_role(rec, "seller", "offer", "seller sign-in (accept)"):
        rec.record("offer", "seller accepts offer", "NOT TESTED",
                   "precondition: seller sign-in")
        return
    deeplink("deals", wait=10)
    tap_text(state["listing_title"], wait=8, scrolls=3)
    if tap_text(r"^قبول العرض$", wait=10, scrolls=3):
        rec.pressed += 1
        tap_text(r"تأكيد|موافق|نعم", wait=5)  # confirm dialog if present
        rec.expect("offer", "seller accepts offer (no money)",
                   r"تم قبول العرض|قُبل عرضك|قبول العرض بنجاح", timeout=35,
                   shot=True)
    else:
        rec.record("offer", "seller accepts offer (no money)", "FAIL",
                   "«قبول العرض» not found in seller deal/chat")
    rec.record("deal/payments", "deposit / payment / signing / payout",
               "NOT TESTED",
               "denylist: real-money and signing steps are never pressed "
               "by automation")


def s7_notifications(rec):
    for role in ("buyer", "seller"):
        if not need_role(rec, role, "notifications", f"{role} sign-in"):
            rec.record("notifications", f"{role} notifications",
                       "NOT TESTED", "precondition: sign-in")
            continue
        deeplink("notifications", wait=10)
        rec.expect("notifications", f"{role} notifications open",
                   r"الإشعارات|لا توجد إشعارات", timeout=30, shot=True)
        if tap_text(r"تحديد الكل كمقروء", wait=6):
            rec.pressed += 1
            rec.record("notifications", f"{role} mark all read", "PASS",
                       "tapped, app alive=" + str(app_alive()))
        else:
            rec.record("notifications", f"{role} mark all read",
                       "NOT TESTED", "button absent (no notifications?)")


def find_tagged_contract_deal():
    """Find the tagged deal by listing title via REST as derived buyer.

    Returns (deal_id, has_snapshot) or (None, False). No secret ids."""
    import json as _json
    import urllib.parse
    import urllib.request
    url = os.environ.get("QA_SUPABASE_URL", "").rstrip("/")
    anon = os.environ.get("QA_SUPABASE_ANON_KEY", "")
    email, password = role_creds("buyer")
    if not (url and anon and email):
        return None, False
    try:
        req = urllib.request.Request(
            f"{url}/auth/v1/token?grant_type=password",
            data=_json.dumps({"email": email,
                              "password": password}).encode(),
            method="POST",
            headers={"apikey": anon, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            token = _json.loads(resp.read().decode()).get("access_token")
        q = urllib.parse.urlencode({
            "select": "id,contract_snapshot_at,listings!inner(title)",
            "listings.title": f"like.*{TAG}*", "limit": "5"})
        req = urllib.request.Request(
            f"{url}/rest/v1/deals?{q}",
            headers={"apikey": anon, "Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            rows = _json.loads(resp.read().decode())
    except Exception:
        return None, False
    for row in rows:
        if row.get("contract_snapshot_at"):
            return row["id"], True
    return (rows[0]["id"], False) if rows else (None, False)


def s8_contract_pdf(rec):
    deal_id = os.environ.get("QA_CONTRACT_DEAL_ID", "")
    if not deal_id:
        deal_id, has_snapshot = find_tagged_contract_deal()
        if not deal_id or not has_snapshot:
            rec.record("contract", "contract PDF download/share/print",
                       "NOT TESTED",
                       "tagged deal found by title has no contract "
                       "snapshot yet" if deal_id else
                       "no tagged deal found by title; signing never "
                       "pressed")
            return
    if not need_role(rec, "buyer", "contract", "buyer sign-in (contract)"):
        return
    deeplink(f"contract/{deal_id}", wait=12)
    rec.expect("contract", "contract screen opens",
               r"العقد النهائي|تنزيل PDF|مشاركة PDF", timeout=35, scrolls=2,
               shot=True)
    for label, name in [(r"^تنزيل PDF$", "download PDF"),
                        (r"^مشاركة PDF$", "share PDF"),
                        (r"^طباعة$", "print")]:
        if tap_text(label, wait=8, scrolls=4):
            rec.pressed += 1
            time.sleep(5)
            fg = foreground_pkg()
            opened = fg != PKG or find(r"حُفظت نسخة PDF|اختر|Select|Save")
            rec.record("contract", name, "PASS" if opened else "FAIL",
                       f"foreground after tap={fg}", shot=True)
            back(wait=3)
            back(wait=3)
            deeplink(f"contract/{deal_id}", wait=10)
        else:
            rec.record("contract", name, "FAIL", f"button /{label}/ not found")
    rec.record("contract", "sign contract", "NOT TESTED",
               "denylist: signing is never pressed by automation")


def s9_staff_panels(rec):
    admin_tabs = [r"^المستخدمون$", r"^الإعلانات$", r"^المكاتب$",
                  r"اعتماد المحامين", r"طلبات المميز", r"المقابل المالي",
                  r"^الصرف$", r"^الدعم$", r"الاجتماعات", r"الموظفون"]
    for role, route, tabs in [
            ("admin", "admin", admin_tabs),
            ("finance", "admin", [r"المقابل المالي", r"^الصرف$"]),
            ("support", "admin", [r"^الدعم$"]),
            ("lawyer", "lawyer/dashboard", []),
            ("office", "office-tools", [])]:
        if not need_role(rec, role, route, f"{role} sign-in"):
            rec.record(route, f"{role} panel walk", "NOT TESTED",
                       "precondition: sign-in")
            continue
        deeplink(route, wait=12)
        rec.record(route, f"{role} panel opens",
                   "PASS" if app_alive() and foreground_pkg() == PKG
                   else "FAIL", f"foreground={foreground_pkg()}", shot=True)
        wait_for(r"لوحة الإدارة|المستخدمون|الإعلانات", timeout=30)
        for tab in tabs:
            # Tab bar is a horizontal ScrollView (admin/index.tsx): try
            # in place, then swipe the strip both ways (RTL order), with
            # an observed re-check after every swipe. Vertical scrolls
            # (the old scrolls=2) never reveal off-strip tabs.
            found = tap_text(tab, wait=2, scrolls=0)
            for to_left in (True, False):
                rounds = 0
                while not found and rounds < 5:
                    swipe_horizontal(y=320, to_left=to_left)
                    found = tap_text(tab, wait=2, scrolls=0)
                    rounds += 1
            if found:
                rec.pressed += 1
                rec.record(route, f"{role} tab {tab}", "PASS",
                           "read-only open; approve/payout/ban not pressed")
            elif role in ("finance", "support") and find(
                    r"مخصصة لمديري المنصة|غير مصرح|لا تملك صلاحية|"
                    r"للمديرين فقط"):
                rec.record(route, f"{role} tab {tab}", "NOT TESTED",
                           "role restriction screen shown by design "
                           "(admin panel is managers-only)")
            else:
                rec.record(route, f"{role} tab {tab}", "FAIL (tool)",
                           "tab not found after horizontal strip scroll "
                           "both directions (selector/loading, not proven "
                           "app defect)")
    rec.record("admin", "approve / payout / ban / grant role", "NOT TESTED",
               "denylist: final-approval actions never pressed")


def s10_offline(rec):
    if not need_role(rec, "buyer", "offline", "buyer sign-in (offline)"):
        rec.record("offline", "offline behaviour", "NOT TESTED",
                   "precondition: sign-in")
        return
    deeplink("", wait=10)
    try:
        shell("svc", "wifi", "disable", timeout=30)
        shell("svc", "data", "disable", timeout=30)
        time.sleep(5)
        deeplink("search", wait=12)
        alive = app_alive()
        rec.record("offline", "app alive offline (search)", 
                   "PASS" if alive else "FAIL",
                   "texts=" + " | ".join(screen_texts()[:8]), shot=True)
        deeplink("", wait=10)
        rec.record("offline", "home renders offline (cached/empty state)",
                   "PASS" if app_alive() else "FAIL",
                   "texts=" + " | ".join(screen_texts()[:8]), shot=True)
    finally:
        shell("svc", "wifi", "enable", timeout=30)
        shell("svc", "data", "enable", timeout=30)
        time.sleep(10)
    deeplink("", wait=12)
    rec.expect("offline", "recovery after reconnect", r"الرئيسية|اكتشف عقارك",
               timeout=40)
    rec.record("notifications", "push delivery (FCM/APNs)", "NOT TESTED",
               "emulator cannot prove push; real-device proof required")


def s11_renter(rec):
    if not need_role(rec, "renter", "search", "renter sign-in"):
        rec.record("search", "renter rent search", "NOT TESTED",
                   "precondition: sign-in")
        return
    deeplink("search", wait=10)
    wait_for(r"بحث|الفلاتر", timeout=30)
    # Rent chip lives inside the collapsed filters panel
    # (search.tsx showFilters) -- #11 tapped for it on the bare
    # search screen. Open الفلاتر first, then the chip.
    tap_text(r"^الفلاتر$", wait=4)
    if tap_text(r"^إيجار$", wait=6, scrolls=3):
        rec.pressed += 1
        rec.record("search", "renter rent toggle", "PASS", "tapped إيجار",
                   shot=True)
    else:
        rec.record("search", "renter rent toggle", "FAIL (tool)",
                   "«إيجار» toggle not found after opening filters; "
                   + diagnostic_note(hierarchy()))
    deeplink("request-property", wait=10)
    rec.expect("request-property", "renter request form",
               r"صف العقار الذي تبحث عنه|إرسال الطلب", timeout=30)


PARTS = {
    # 60-shard split: one journey per shard (i carries the two staff ones).
    "a": (s1_s2_seller_publish,),
    "b": (s3_buyer_search_favorite_request,),
    "c": (s11_renter,),
    "d": (s4_chat_leak,),
    "e": (s5_viewing_exact_location,),
    "f": (s6_offer_accept_no_money,),
    "g": (s7_notifications,),
    "h": (s8_contract_pdf,),
    "i": (s9_staff_panels, s10_offline),
}


def main():
    phase = f"scenarios-{PART}" if PART else "scenarios"
    rec = Recorder(phase=phase, role="multi", out_dir=OUT)
    for fn in PARTS.get(PART, tuple(
            f for group in PARTS.values() for f in group)):
        try:
            fn(rec)
        except Exception as e:  # one journey must not kill the rest
            # Foreign surface (media picker/permission) = FAIL (tool).
            rec.record(fn.__name__, "journey crashed",
                       classify_exception(e), repr(e))
        # Incremental: qa-parallel #11 scenarios-i was cancelled at
        # 45m and produced NO result file (missing phase). Write
        # after every journey so a cancelled shard still reports
        # everything it completed.
        rec.write("scenario-results")
    counts = rec.write("scenario-results")
    return 1 if counts["FAIL (app)"] else 0


if __name__ == "__main__":
    sys.exit(main())
