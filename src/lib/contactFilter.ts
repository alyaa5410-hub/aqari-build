/**
 * contactFilter.ts
 * ----------------------------------------------------------------------------
 * محرك كشف محاولات تسريب بيانات التواصل / الانتقال خارج المنصة.
 *
 * هذا الملف هو "الطبقة 2" من وثيقة منطق المنصة (منع تقني داخل القنوات الداخلية).
 * تصميمه يقوم على مبدأين مهمّين لتفادي الأخطاء:
 *
 * 1) لا نثق بالمدخل كما هو: نطبّع النص أولاً (normalize) لإزالة حيل التمويه
 *    الشائعة (أرقام هندية، مسافات/رموز بين الحروف، محارف خفية، تطويل الحروف).
 *
 * 2) طبقتان من الحكم، لتقليل الإيجابيات الخاطئة (false positives):
 *    - HARD  = تطابق شبه مؤكد (رقم جوال سوداني حقيقي، رابط، بريد إلكتروني،
 *              اسم تطبيق تواصل صريح) → يُحجب تلقائيًا.
 *    - SOFT  = اشتباه (أرقام منطوقة بالكلمات، كلمة مفتاحية بعد إزالة المسافات
 *              بين الحروف) → لا يُحجب تلقائيًا، بل يُرفع لمراجعة بشرية/تشديد
 *              مراقبة الحساب، حتى لا نمنع محادثة طبيعية عن طريق الخطأ.
 *
 * هذا الملف "بيور" (pure) بلا أي اعتماد على React Native، لذا يمكن اختباره
 * ونشره أيضًا كدالة قاعدة بيانات (Edge Function) على الخادم — لأن الاعتماد
 * على الفلترة في العميل فقط غير كافٍ أمنيًا (انظر ملاحظة "دفاع بعمق" أسفل الملف
 * وملف supabase/functions/message_guard.sql للتطبيق المطابق على مستوى القاعدة).
 * ----------------------------------------------------------------------------
 */

export type ViolationSeverity = "hard" | "soft";

export type ViolationReason =
  | "phone_number"
  | "email_address"
  | "external_url"
  | "messaging_app_mention"
  | "contact_request_phrase"
  | "spelled_out_digits"
  | "obfuscated_keyword";

export interface ContactFilterMatch {
  reason: ViolationReason;
  severity: ViolationSeverity;
  /** الجزء من النص (بعد التطبيع) الذي تسبب في المطابقة، لأغراض المراجعة اليدوية فقط. */
  snippet: string;
}

export interface ContactFilterResult {
  /** هل يوجد تطابق "hard" واحد على الأقل؟ إن كانت true يجب حجب الرسالة فورًا. */
  shouldBlock: boolean;
  /** هل يوجد تطابق "soft" واحد على الأقل (حتى لو لم يوجد hard)؟ يُرفع للمراجعة دون حجب. */
  shouldFlagForReview: boolean;
  matches: ContactFilterMatch[];
  /** نص جاهز للعرض للمرسل موضّحًا سبب الحجب (أول سبب hard فقط، لتبسيط الرسالة). */
  userFacingMessage: string | null;
}

// ----------------------------------------------------------------------------
// 1) التطبيع (Normalization)
// ----------------------------------------------------------------------------

const ARABIC_INDIC_DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  // Extended (Persian) variants sometimes typed by mistake:
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

const ZERO_WIDTH_OR_INVISIBLE = /[\u200B\u200C\u200D\uFEFF\u00AD]/g;
const ARABIC_DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g; // حركات + تطويل
const SEPARATOR_CHARS = /[\s\-_.•·,،/\\|()\[\]{}]+/g;

/**
 * يحوّل الأرقام العربية/الهندية إلى أرقام لاتينية.
 */
function digitsToWestern(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_INDIC_DIGITS[d] ?? d);
}

/**
 * تطبيع عام: إزالة المحارف الخفية والحركات والتطويل، توحيد الأرقام،
 * توحيد صيغ الألف/الياء/التاء المربوطة لأغراض مطابقة الكلمات المفتاحية فقط
 * (لا تُستخدم هذه النسخة الموحّدة للعرض على المستخدم، فقط للفحص الداخلي).
 */
function baseNormalize(input: string): string {
  let s = input;
  s = s.replace(ZERO_WIDTH_OR_INVISIBLE, "");
  s = s.replace(ARABIC_DIACRITICS, "");
  s = digitsToWestern(s);
  s = s.toLowerCase();
  return s;
}

/** نسخة تُبقي الفواصل (للكشف عن رقم الجوال حيث المسافات/الرموز بين الأرقام مهمة). */
function normalizeKeepingSeparators(input: string): string {
  return baseNormalize(input);
}

/** نسخة "مضغوطة" تُزيل كل الفواصل، لكشف التمويه بين حروف الكلمة (و ا ت س ا ب). */
function normalizeCompact(input: string): string {
  const s = baseNormalize(input);
  return s.replace(SEPARATOR_CHARS, "");
}

/** توحيد صيغ الحروف العربية المتشابهة بصريًا لأغراض مطابقة الكلمات المفتاحية. */
function normalizeArabicLetters(input: string): string {
  return input
    .replace(/[أإآا]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىي]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
}

// ----------------------------------------------------------------------------
// 2) كشف أرقام الجوال السودانية (والدولية الشائعة) — HARD
// ----------------------------------------------------------------------------

/**
 * بدل الاعتماد على تعبير نمطي واحد معقّد (عرضة للأخطاء مع فواصل غير متوقعة بين
 * كل رقمين)، نستخرج أولاً "نوافذ مرشّحة": أطول سلسلة متتالية من أرقام وفواصل
 * شائعة (مسافة / شرطة / نقطة)، ثم نُجرّد كل نافذة من الفواصل ونتحقق من الرقم
 * الناتج مقابل صيغ الجوال المعروفة (السودانية/السعودية) ثم أي سلسلة رقمية طويلة
 * (10 خانات فأكثر) لتغطية بقية الدول. هذا يكشف بشكل صحيح محاولات
 * تمويه مثل "0 9 1 1 2 3 4 5 6 7" أو "091-123-4567" دون أن يتأثر بفواصل مختلفة
 * (كالفاصلة "،" التي تُستخدم عادة فقط في الأسعار وليست من فواصل هذه النافذة).
 */
const DIGIT_WINDOW_REGEX = /[0-9\s\-.]+/g;

/**
 * يتحقق مما إذا كانت سلسلة أرقام (بلا فواصل) تطابق رقم جوال سوداني صالح، بعد
 * تجريدها من بادئة الدولة (+249) أو الصفر إن وُجدت. الصيغة النهائية المطلوبة
 * دائمًا: 9 متبوعة برقم ثانٍ ضمن {0,1,2,3,5,6,9} (بادئات زين 90/91/96، MTN
 * 92/93/99، NOW 95 — راجع خطة الترقيم الوطنية لهيئة الاتصالات السودانية)
 * ثم 7 أرقام أخرى (9 خانات إجمالاً).
 *
 * ⚠️ خلل جوهري كان هنا قبل هذا الإصلاح: الدالة كانت تتحقق من صيغة **الجوال
 * السعودي** (5xxxxxxxx / 966) رغم أن هذا التطبيق بالكامل مخصص لسوق **السودان**
 * (الجنيه السوداني، أحياء الخرطوم، القيود المصرفية السودانية إلخ حسب وثيقة
 * منطق المنصة). كانت النتيجة أن أي رقم سوداني حقيقي (مثل 0912345678) يمر من
 * هذا الفلتر بلا أي حجب إطلاقًا — أي تعطّل فعلي للحماية الأساسية من تسريب
 * أرقام التواصل لجمهور المنصة المستهدف بالكامل. تم إصلاحه هنا وفي الدالة
 * المطابقة على الخادم (supabase/functions/message_guard.sql).
 */
function isSudaneseMobileDigitString(digits: string): boolean {
  let d = digits;
  if (d.startsWith("00249")) d = d.slice(5);
  else if (d.startsWith("249")) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  return /^9[0-35-69]\d{7}$/.test(d);
}

/**
 * أرقام الجوال السعودية الشائعة (05xxxxxxxx أو 9665xxxxxxxx أو +9665...): بعد
 * تجريد بادئة الدولة/الصفر يبقى 5 متبوعة بـ8 أرقام. أُضيفت بعد اختبار حقيقي
 * أرسل فيه المستخدم رقمًا سعوديًا (0567881889) فمرّ من الفلتر القديم (السوداني
 * فقط) بلا حجب — الفلتر يجب أن يحجب أرقام التواصل أيًّا كانت دولتها.
 */
function isSaudiMobileDigitString(digits: string): boolean {
  let d = digits;
  if (d.startsWith("00966")) d = d.slice(5);
  else if (d.startsWith("966")) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  return /^5\d{8}$/.test(d);
}

function detectPhoneNumbers(rawText: string): ContactFilterMatch[] {
  const normalized = normalizeKeepingSeparators(rawText);
  const matches: ContactFilterMatch[] = [];
  const seen = new Set<string>();

  for (const m of normalized.matchAll(DIGIT_WINDOW_REGEX)) {
    const window = m[0];
    const digitsOnly = window.replace(/[^0-9]/g, "");
    if (digitsOnly.length < 9 || digitsOnly.length > 15) continue;

    // نحجب أي سلسلة أرقام متّصلة من 9 إلى 15 خانة — أي رقم جوال من أي دولة في
    // العالم (أرقام الجوال الوطنية في كل الدول تقع ضمن هذا النطاق)، إضافةً إلى
    // الصيغ السودانية/السعودية المعروفة صراحةً (للتوثيق ووضوح النية). الأسعار
    // المكتوبة بفواصل آلاف تبقى آمنة لأن الفاصلة "," خارج نافذة الأرقام
    // (DIGIT_WINDOW_REGEX)، والأرقام القصيرة (مساحة/غرف/طوابق) أقل من 9 فلا تُحجب.
    const looksLikePhone =
      isSudaneseMobileDigitString(digitsOnly) ||
      isSaudiMobileDigitString(digitsOnly) ||
      digitsOnly.length >= 9;
    if (!looksLikePhone) continue;
    if (seen.has(digitsOnly)) continue;
    seen.add(digitsOnly);
    matches.push({
      reason: "phone_number",
      severity: "hard",
      snippet: window.trim(),
    });
  }
  return matches;
}

// ----------------------------------------------------------------------------
// 3) البريد الإلكتروني والروابط — HARD
// ----------------------------------------------------------------------------

const EMAIL_REGEX = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const URL_REGEX = /(https?:\/\/[^\s]+)|(\bwww\.[^\s]+)|(\b[a-z0-9-]+\.(com|net|sa|org|io|co)\b)/gi;

/**
 * بريد مموَّه لفظيًا: «ahmed at gmail dot com» / «ahmed (at) gmail [dot] com» /
 * «ahmed آت جيميل دوت كوم». كان يمرّ من العميل والخادم معًا (اختبار staging
 * 2026-12-14). نشترط نطاقًا معروفًا أو «dot com/net/org» حتى لا نُسقط جملًا
 * عادية فيها كلمة at.
 */
const OBFUSCATED_EMAIL_REGEX =
  /[a-z0-9._%+-]+\s*(?:\(at\)|\[at\]|\bat\b|آت|ات)\s*(?:gmail|yahoo|hotmail|outlook|icloud|جيميل|ياهو|هوتميل)\b|[a-z0-9._%+-]+\s*(?:\(at\)|\[at\]|\bat\b)\s*[a-z0-9-]+\s*(?:\(dot\)|\[dot\]|\bdot\b)\s*(?:com|net|org|sa|io)\b/gi;

function detectEmails(rawText: string): ContactFilterMatch[] {
  const normalized = baseNormalize(rawText);
  const direct = [...normalized.matchAll(EMAIL_REGEX)].map((m) => ({
    reason: "email_address" as const,
    severity: "hard" as const,
    snippet: m[0],
  }));
  const obfuscated = [...normalized.matchAll(OBFUSCATED_EMAIL_REGEX)].map((m) => ({
    reason: "email_address" as const,
    severity: "hard" as const,
    snippet: m[0],
  }));
  return [...direct, ...obfuscated];
}

function detectUrls(rawText: string): ContactFilterMatch[] {
  const normalized = baseNormalize(rawText);
  return [...normalized.matchAll(URL_REGEX)].map((m) => ({
    reason: "external_url" as const,
    severity: "hard" as const,
    snippet: m[0],
  }));
}

// ----------------------------------------------------------------------------
// 4) ذكر تطبيقات/منصات تواصل خارجية — HARD (تطابق صريح) / SOFT (بعد ضغط المسافات)
// ----------------------------------------------------------------------------

/** كلمات مفتاحية صريحة (بعد normalizeArabicLetters + baseNormalize) بحدود كلمة واضحة. */
const MESSAGING_KEYWORDS_EXPLICIT = [
  "whatsapp", "واتساب", "واتس اب", "واتس", "wa.me",
  "telegram", "تيليجرام", "تليجرام", "t.me",
  "snapchat", "سناب شات", "سناب",
  "instagram", "انستقرام", "انستجرام", "انستا",
  "twitter", "تويتر", "x.com",
  "tiktok", "تيك توك", "تيكتوك",
  "facebook", "فيسبوك",
  "imo", "ايمو",
  "signal", "سيجنال",
];

/** نفس القائمة لكن بلا فواصل إطلاقًا، لمطابقتها ضد نص "مضغوط" (كشف التمويه). */
const MESSAGING_KEYWORDS_COMPACT = MESSAGING_KEYWORDS_EXPLICIT.map((k) =>
  normalizeArabicLetters(k).replace(SEPARATOR_CHARS, "")
);

function detectMessagingAppMentions(rawText: string): ContactFilterMatch[] {
  const matches: ContactFilterMatch[] = [];

  // (أ) تطابق صريح على النص بعد تطبيع الحروف والفواصل الطبيعية فقط — HARD
  const normalSpacing = normalizeArabicLetters(baseNormalize(rawText));
  for (const kw of MESSAGING_KEYWORDS_EXPLICIT) {
    const kwNorm = normalizeArabicLetters(kw);
    if (normalSpacing.includes(kwNorm)) {
      matches.push({ reason: "messaging_app_mention", severity: "hard", snippet: kw });
    }
  }

  // (ب) تطابق بعد ضغط كل الفواصل — يكتشف "و ا ت س ا ب". كلمة طويلة (6+)
  //     مفصولة الحروف لا تفسير بريئًا لها → HARD؛ القصيرة (واتس/سناب/ايمو)
  //     قد تتكوّن عبر حدود كلمات عادية → SOFT للمراجعة.
  //     (نتجاهل أي كلمة سبق اكتشافها بالفعل كـ hard لتفادي ازدواج نفس السبب)
  const compact = normalizeArabicLetters(normalizeCompact(rawText));
  const alreadyHard = new Set(matches.map((m) => normalizeArabicLetters(m.snippet)));
  for (let i = 0; i < MESSAGING_KEYWORDS_EXPLICIT.length; i++) {
    const compactKw = MESSAGING_KEYWORDS_COMPACT[i];
    const original = MESSAGING_KEYWORDS_EXPLICIT[i];
    if (alreadyHard.has(normalizeArabicLetters(original))) continue;
    if (compactKw.length >= 4 && compact.includes(compactKw)) {
      matches.push({
        reason: "obfuscated_keyword",
        severity: compactKw.length >= 6 ? "hard" : "soft",
        snippet: original,
      });
    }
  }

  return matches;
}

// ----------------------------------------------------------------------------
// 4.5) عبارات طلب التواصل المباشر — HARD
// ----------------------------------------------------------------------------
//
// طلب المستخدم صراحةً من الطرف الآخر التواصل خارج المنصة ("اتصل لي"، "كلمني"،
// "تواصل معاي"، "اضرب لي"…) لا يقل خطورةً عن كتابة الرقم نفسه: يفتح باب
// الالتفاف على المنصة حتى لو لم يُكتب الرقم في نفس الرسالة. لذلك نُطبّع النص
// (توحيد الهمزات/التاء المربوطة/الياء) ثم نطابق قائمة عبارات صريحة موجّهة
// للشخص. تجنّبنا عمدًا الكلمات المفردة الفضفاضة مثل "تواصل"/"اتصل" وحدها لأنها
// ترد في جمل مشروعة (مثل "التواصل عبر المنصة")، واعتمدنا الصيغ الموجّهة فقط.
const CONTACT_REQUEST_PHRASES_RAW = [
  // طلب الاتصال
  "اتصل بي", "اتصل لي", "اتصل علي", "اتصل على", "اتصلي", "اتصلو", "اتصل معي",
  "كلمني", "كلميني", "كلموني", "كلمه لي", "كلم لي",
  "اتواصل معي", "اتواصل معاي", "تواصل معي", "تواصل معاي", "تواصل وياي",
  "تواصل علي", "تواصل بي", "نتواصل", "خلنا نتكلم", "نتكلم", "اتكلم معك", "اكلمك",
  "راسلني", "راسليني", "رسلني", "ارسل لي", "ارسلي", "ابعتلي", "بعتلي",
  "ابعث لي", "ابعثلي",
  "اضرب لي", "اضربلي", "اضربني", "دق لي", "دقلي", "دق علي", "ارن علي", "ارن لي",
  // طلب/عرض بيانات التواصل
  "عطني رقمك", "اعطني رقمك", "هات رقمك", "عطني جوالك", "هات جوالك",
  "رقمك", "جوالك", "واتسك", "ايميلك", "بريدك",
  "جوالي", "رقمي", "رقم جوالي", "رقم تلفوني", "رقم هاتفي", "رقم موبايلي",
  "رقم الواتس",
  // التصريح بإكمال الصفقة خارج المنصة
  "خارج المنصه", "برا المنصه", "غير المنصه", "نكمل برا",
  "برا التطبيق", "خارج التطبيق", "نطلع برا", "نخرج برا", "نكمل خارج", "بره التطبيق",
  // مقابلات إنجليزية
  "call me", "text me", "contact me", "reach me", "dm me", "message me",
  "whatsapp me", "hit me up",
];

const CONTACT_REQUEST_PHRASES = CONTACT_REQUEST_PHRASES_RAW.map((p) =>
  normalizeArabicLetters(p)
);

function detectContactRequestPhrases(rawText: string): ContactFilterMatch[] {
  const normalized = normalizeArabicLetters(baseNormalize(rawText));
  const matches: ContactFilterMatch[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < CONTACT_REQUEST_PHRASES.length; i++) {
    if (!normalized.includes(CONTACT_REQUEST_PHRASES[i])) continue;
    const original = CONTACT_REQUEST_PHRASES_RAW[i];
    if (seen.has(original)) continue;
    seen.add(original);
    matches.push({ reason: "contact_request_phrase", severity: "hard", snippet: original });
  }
  return matches;
}

// ----------------------------------------------------------------------------
// 5) أرقام منطوقة بالكلمات العربية — SOFT فقط (استدلال احتمالي، ليس حجبًا مؤكدًا)
// ----------------------------------------------------------------------------

const ARABIC_DIGIT_WORDS_RAW = [
  "صفر", "واحد", "احد", "اثنين", "اثنان", "ثلاثة", "ثلاث",
  "اربعة", "اربع", "خمسة", "خمس", "ستة", "ست",
  "سبعة", "سبع", "ثمانية", "ثمان", "تسعة", "تسع",
];

/**
 * نطبّع قائمة كلمات الأرقام بنفس دالة normalizeArabicLetters المستخدمة على
 * النص المفحوص (تحويل ة→ه، إلخ) وإلا فلن تتطابق الكلمتان أبدًا رغم تساويهما
 * معنويًا — هذا خطأ شائع يجب الانتباه له عند إضافة أي قائمة كلمات مفتاحية جديدة.
 */
const ARABIC_DIGIT_WORDS = ARABIC_DIGIT_WORDS_RAW.map((w) => normalizeArabicLetters(w));

/**
 * إن ظهرت 5 كلمات أرقام عربية متتالية فهذا اشتباه قوي بإملاء رقم جوال
 * بالكلمات: 5–6 كلمات تُرفع SOFT للمراجعة (قد تصف غرفًا/طوابق)، أما 7 فأكثر
 * فلا تفسير بريئًا لها عمليًا — رقم جوال منطوق شبه كامل — فتُحجب HARD
 * (اختبار staging 2026-12-14: رقم كامل بالكلمات كان يمرّ ويرفع فقط،
 * والخادم لا يرفعه أصلًا عند الإرسال المباشر عبر API).
 */
function detectSpelledOutDigitSequences(rawText: string): ContactFilterMatch[] {
  const words = normalizeArabicLetters(baseNormalize(rawText))
    .split(/[^a-z\u0600-\u06FF]+/)
    .filter(Boolean);

  let consecutive = 0;
  let start = -1;
  let best = 0;
  let bestStart = -1;
  for (let i = 0; i <= words.length; i++) {
    if (i < words.length && ARABIC_DIGIT_WORDS.includes(words[i])) {
      if (consecutive === 0) start = i;
      consecutive++;
    } else {
      if (consecutive > best) {
        best = consecutive;
        bestStart = start;
      }
      consecutive = 0;
    }
  }
  if (best < 5) return [];
  return [{
    reason: "spelled_out_digits",
    severity: best >= 7 ? "hard" : "soft",
    snippet: words.slice(bestStart, bestStart + best).join(" "),
  }];
}

// ----------------------------------------------------------------------------
// نقطة الدخول الرئيسية
// ----------------------------------------------------------------------------

const USER_FACING_MESSAGES: Record<ViolationReason, string> = {
  phone_number: "لا يمكن مشاركة أرقام الهاتف داخل المحادثة. جميع التواصلات تتم عبر المنصة لحمايتك وضمان حقوقك.",
  email_address: "لا يمكن مشاركة البريد الإلكتروني داخل المحادثة. تواصل عبر المنصة فقط.",
  external_url: "لا يمكن مشاركة روابط خارجية داخل المحادثة.",
  messaging_app_mention: "لا يمكن اقتراح الانتقال إلى تطبيق تواصل آخر. أكمل الصفقة داخل المنصة لضمان حمايتك القانونية والمالية.",
  contact_request_phrase: "لا يمكن طلب التواصل المباشر خارج المنصة (اتصال/رسائل/رقم/وسيلة تواصل). جميع التواصلات تتم عبر المنصة لحمايتك وضمان حقوقك.",
  spelled_out_digits: "تم رصد اشتباه بمشاركة رقم تواصل. راجع سياسة المنصة بخصوص التواصل المباشر.",
  obfuscated_keyword: "تم رصد اشتباه بمحاولة الإشارة إلى تطبيق تواصل خارجي.",
};

/**
 * الدالة الرئيسية: تُشغَّل على كل رسالة قبل إرسالها (وأيضًا على الخادم، انظر
 * supabase/functions/message_guard.sql — لا يُعتمد على تشغيلها في العميل وحده).
 */
export function scanMessageForCircumvention(rawText: string): ContactFilterResult {
  if (!rawText || !rawText.trim()) {
    return { shouldBlock: false, shouldFlagForReview: false, matches: [], userFacingMessage: null };
  }

  const matches: ContactFilterMatch[] = [
    ...detectPhoneNumbers(rawText),
    ...detectEmails(rawText),
    ...detectUrls(rawText),
    ...detectMessagingAppMentions(rawText),
    ...detectContactRequestPhrases(rawText),
    ...detectSpelledOutDigitSequences(rawText),
  ];

  const hardMatches = matches.filter((m) => m.severity === "hard");
  const softMatches = matches.filter((m) => m.severity === "soft");

  return {
    shouldBlock: hardMatches.length > 0,
    shouldFlagForReview: hardMatches.length > 0 || softMatches.length > 0,
    matches,
    userFacingMessage: hardMatches.length > 0 ? USER_FACING_MESSAGES[hardMatches[0].reason] : null,
  };
}

/**
 * ملاحظة "دفاع بعمق" (Defense in Depth):
 * هذه الدالة تُستخدم في تطبيق العميل (Expo) لإعطاء المستخدم تغذية راجعة فورية
 * (منع الإرسال قبل حتى الوصول للخادم). لكن لأن أي عميل يمكن التلاعب به
 * (Man-in-the-app, رسائل API مباشرة)، يجب تكرار نفس الفحص (أو نسخة مكافئة منه)
 * على مستوى قاعدة البيانات/الخادم قبل قبول أي رسالة فعليًا — راجع:
 *   supabase/functions/message_guard.sql
 * التي تطبّق نفس منطق أرقام الجوال والكلمات المفتاحية كدالة PL/pgSQL + Trigger
 * على جدول الرسائل، بحيث لا يمكن تجاوز الفلترة حتى عبر استدعاء API مباشر.
 */
