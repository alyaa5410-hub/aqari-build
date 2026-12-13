/**
 * freeLimits.ts — حدود الخطط المجانية/المميزة. سقف مجاني واحد مركزي هنا يقرأه
 * التطبيق لعرض رسالة واضحة، والتفعيل الفعلي المُلزم على الخادم في
 * fn_guard_free_listing_limit (listing_guard.sql) — هذه القيم يجب أن تطابق
 * الخادم ولا تحل محله.
 */

/** الحد الأقصى لعدد الإعلانات النشطة في الحساب المجاني (بدون مكتب مميز). */
export const FREE_ACTIVE_LISTING_LIMIT = 10;

/** مدة "مدى الحياة" بالأيام (= 100 سنة) — تطابق مفهوم LIFETIME_PREMIUM_UNTIL.
 *  تُمنح يدويًا من لوحة الإدارة للحسابات التي يختارها المدير فقط؛ لا تظهر
 *  في شاشة الاشتراك. */
export const LIFETIME_DURATION_DAYS = 36500;

/** باقة المحامي: 49$ لكل 6 أشهر (السعر المعلن في شاشة الترقية). */
export const LAWYER_PLAN_PRICE_USD = 49;

/** مدة باقة المحامي بالأيام (= 6 أشهر) — أحد خيارات المدة الموحّدة. */
export const LAWYER_PLAN_DURATION_DAYS = 180;

export type PremiumPlanId = "pro" | "office" | "lawyer";

/**
 * خيارات مدة الاشتراك المتاحة لكل الفئات في شاشة الترقية:
 * شهر واحد / 6 أشهر / سنة واحدة (بالأيام). "مدى الحياة" إدارة حصرية.
 */
export const PLAN_DURATION_OPTIONS_DAYS: number[] = [30, 180, 365];

/**
 * أسعار كل (فئة × مدة) بالدولار الأمريكي — مصدر الحقيقة الوحيد لشاشة
 * الترقية ولوحة الإدارة معًا. المرجعيات الفعلية: pro 29$/شهر، office 79$/شهر،
 * محامي 8$/شهر و49$/6 أشهر؛ الأطول بخصم (6 أشهر ≈ 5 أشهر، سنة ≈ 9 أشهر).
 */
export const PLAN_PRICE_USD: Record<PremiumPlanId, Record<number, number>> = {
  pro: { 30: 29, 180: 145, 365: 265 },
  office: { 30: 79, 180: 395, 365: 719 },
  lawyer: { 30: 8, 180: 49, 365: 88 },
};

/**
 * المقابل المالي للخطط (بالدولار/شهر) — يساوي سعر مدة الشهر الواحد، ويُستخدم
 * في "نظرة المقابل المالي" بلوحة الإدارة لاحتساب القيمة الشهرية للاشتراكات
 * المعتمدة. المُحصَّل الفعلي عبر بوابة دفع خارجية (غير مربوطة بعد).
 */
export const PLAN_MONTHLY_PRICE_USD: Record<PremiumPlanId, number> = {
  pro: PLAN_PRICE_USD.pro[30],
  office: PLAN_PRICE_USD.office[30],
  lawyer: PLAN_PRICE_USD.lawyer[30],
};

/** مدة الاشتراك الافتراضية (شهر واحد) لكل الفئات — تُختار أولًا في الشاشة. */
export const PLAN_DEFAULT_DURATION_DAYS: Record<PremiumPlanId, number> = {
  pro: 30,
  office: 30,
  lawyer: 30,
};

/** عمولة المنصة من صفقات الضمان (نسبة مئوية) — تظهر في النظرة المالية. */
export const ESCROW_COMMISSION_PERCENT = 2.5;

/**
 * قيم احتياطية لجدول platform_fee_config، تُستخدم في وضع المحاكاة فقط.
 * المرجع في القاعدة؛ والتطبيق يقرأ القيم الحقيقية عبر getPlatformFees().
 * (migration 20261016)
 */
export const PLATFORM_FEES_FALLBACK = {
  commissionPercent: ESCROW_COMMISSION_PERCENT,
  lawyerFeeCapPercent: 10,
  lawyerServicePriceCap: 100000,
  assignmentExpiryHours: 72,
} as const;
