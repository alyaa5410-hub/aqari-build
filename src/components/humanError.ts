/**
 * humanError.ts — تحويل أي خطأ خام إلى رسالة بشرية مع إجراء (مرحلة 10 UX).
 *
 * قبل هذا: عشرات الشاشات تعرض `e.message` كما هو، فيصل المستخدمَ رمزٌ مثل
 * `payout_disputed: outgoing transfers are frozen…` أو خطأ Postgres/RLS
 * بالإنجليزية. القاعدة هنا:
 *  1) رسالة عربية مفهومة من منطق التطبيق تُعرض كما هي (بعد نزع بادئة الرمز).
 *  2) أكواد/أنماط معروفة (شبكة، جلسة، صلاحية، تكرار، غير موجود، مرحلة
 *     غير جاهزة، تجميد نزاع…) تُترجم لرسالة عربية/إنجليزية مع خطوة تالية.
 *  3) أي شيء آخر (إنجليزي خام/SQL/رمز مجهول) لا يُعرض أبدًا؛ تُعرض رسالة
 *     الشاشة الاحتياطية أو رسالة عامة تطلب إعادة المحاولة.
 * منطق نقي بلا React Native — قابل للاختبار في jest.
 */

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

const ARABIC = /[؀-ۿ]/;

/** بادئة رمز آلي مثل `listing_closed: ` أو `missing_property_verification`. */
const CODE_PREFIX = /^([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?::\s*(.*))?$/s;

/** أنماط معروفة → مفتاح i18n لرسالة بشرية مع إجراء. */
const PATTERNS: { test: RegExp; key: string }[] = [
  // شبكة / انقطاع
  { test: /network|fetch failed|failed to fetch|timeout|timed out|econn|socket|offline|انقطع|الاتصال/i, key: "uxerr.network" },
  // جلسة منتهية / تسجيل دخول
  { test: /jwt|session.*(expired|missing)|not authenticated|invalid.*(token|credentials)|refresh token|auth session/i, key: "uxerr.session" },
  // صلاحية / RLS
  { test: /row-level security|rls|permission denied|not authorized|unauthorized|forbidden|insufficient_privilege|42501/i, key: "uxerr.permission" },
  // تكرار
  { test: /duplicate key|already exists|unique constraint|23505|already registered/i, key: "uxerr.duplicate" },
  // غير موجود
  { test: /_not_found|not found|no rows|pgrst116/i, key: "uxerr.notFound" },
  // نزاع يجمّد المال
  { test: /disputed|frozen while|متنازع|مجمّد|مجمد/i, key: "uxerr.disputed" },
  // مرحلة/بوابة غير جاهزة بعد
  { test: /missing_|_required|not_ready|stage|قبل|يشترط|لا يمكن.*قبل/i, key: "uxerr.notReady" },
  // حدّ استخدام / كثير من المحاولات
  { test: /rate limit|too many|429|quota/i, key: "uxerr.rateLimit" },
  // ملف مستند مرفوض (نوع/بصمة/حجم — المرحلة 14)
  { test: /doc_file_|doc_already_uploaded/i, key: "listingdoc.fileRejected" },
  // ملف/صورة
  { test: /payload too large|file too large|mime|invalid file|413/i, key: "uxerr.file" },
  // تحقق من مدخلات الخادم (بريد/هاتف/صيغة) — لا تُعرض صياغته الإنجليزية.
  { test: /invalid (email|phone|input|format)|validation|check constraint|23514|22p02/i, key: "uxerr.invalidInput" },
];

function rawMessage(error: unknown): string {
  if (error instanceof Error) return error.message ?? "";
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const m = (error as { message?: unknown }).message;
    if (typeof m === "string") return m;
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "";
}

/**
 * رسالة بشرية جاهزة للعرض. `fallback` رسالة الشاشة الخاصة (مترجمة مسبقًا)
 * وتُستخدم عندما لا نعرف الخطأ ولا يحمل رسالة عربية مفهومة.
 */
export function humanErrorMessage(error: unknown, t: Translate, fallback?: string): string {
  const raw = rawMessage(error).trim();
  const generic = fallback && fallback.trim() ? fallback : t("uxerr.generic");
  if (!raw) return generic;

  const codeMatch = raw.match(CODE_PREFIX);
  const body = codeMatch ? (codeMatch[2] ?? "").trim() : raw;

  // رسالة عربية من منطق التطبيق: مفهومة أصلًا — اعرضها بلا بادئة الرمز.
  // (تُفحص قبل الأنماط حتى لا تُستبدل رسالة دقيقة برسالة عامة.)
  // لكن عربية مخلوطة برمز آلي/SQL (snake_case أو PGRST…) لا تُعرض خامًا.
  const looksTechnical = /[a-z]+_[a-z_]+|pgrst\d+|sql|postgres|rls/i.test(body);
  if (ARABIC.test(body) && body.length >= 8 && !looksTechnical) return body;

  for (const { test, key } of PATTERNS) {
    if (test.test(raw)) return t(key);
  }

  // إنجليزي خام أو رمز مجهول أو SQL: لا يصل للمستخدم.
  return generic;
}
