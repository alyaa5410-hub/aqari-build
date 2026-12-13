/**
 * featured.ts
 * "إعلان مميز" و"مكتب مميز" ينتهيان تلقائيًا بتاريخ (featuredUntil/premiumUntil)
 * بدل علامة ثابتة تحتاج إلغاءً يدويًا — انظر القسم الثاني (التوسّع كسوق) في
 * وثيقة منطق المنصة.
 */

export function isCurrentlyFeatured(featuredUntil: string | null, atISO: string = new Date().toISOString()): boolean {
  if (!featuredUntil) return false;
  const until = new Date(featuredUntil).getTime();
  const at = new Date(atISO).getTime();
  if (Number.isNaN(until) || Number.isNaN(at)) return false;
  return at <= until;
}

/**
 * "مميز مدى الحياة": مجرد حقل premium_until بتاريخ بعيد جدًا (9999-12-31)
 * بدل إضافة عمود/علَم جديد — يعمل دون أي تغيير في المخطط (offices.premium_until
 * timestamptz يكفي)، وتبقى شارة "مميز" نشطة عبر isCurrentlyFeatured بنفسها.
 * الإلغاء هو مجرد setOfficePremium(officeId, false, null) — نفس مسار "إلغاء
 * التمييز" العادي.
 */
export const LIFETIME_PREMIUM_UNTIL = "9999-12-31T23:59:59.999Z";

/** true إذا كانت premium_until تشير إلى وضع "مدى الحياة" (التاريخ البعيد جدًا). */
export function isLifetimePremium(premiumUntil: string | null): boolean {
  if (!premiumUntil) return false;
  const until = new Date(premiumUntil).getTime();
  if (Number.isNaN(until)) return false;
  return until >= new Date(LIFETIME_PREMIUM_UNTIL).getTime();
}

/**
 * القسم الثاني: التمييز المؤسسي التلقائي (حساب "شركة رؤية").
 * ----------------------------------------------------------------------------
 * قرار منتج: حساب شركة رؤية للتطوير العقاري والمقاولات (بريده المحدد أدناه)
 * يُعامل تلقائيًا كمكتب مميز مدى الحياة — دون اشتراك أو فعل إداري — ويمكن
 * تعطيل هذا التمييز التلقائي من لوحة الإدارة (Admin) عبر
 * DataService.setRoyaPremiumEnabled(false). القاعدة هنا نقية واختبارية ليُعاد
 * استخدامها من الواجهة والخادم معًا.
 */
export const ROYA_OFFICE_EMAIL = "aboomoosaab567@gmail.com";

/** الاسم الرسمي المختار لمكتب/حساب شركة رؤية — يُستخدم في الإنشاء التلقائي
 *  عند أول دخول لصاحب الشركة (claimRoyaOffice في authService). */
export const ROYA_OFFICE_NAME = "شركة رؤية للتطوير العقاري والمقاولات";

/** تطبيع بريد (trim + أحرف صغيرة) للمقارنة الآمنة. */
export function normalizeEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const normalized = email.trim().toLowerCase();
  return normalized || null;
}

/** هل بريد المالك هو بريد حساب شركة رؤية؟ */
export function isRoyaOfficeOwner(ownerEmail: string | null | undefined): boolean {
  return normalizeEmail(ownerEmail) === ROYA_OFFICE_EMAIL;
}

export interface EffectivePremiumState {
  isPremium: boolean;
  isLifetime: boolean;
  premiumUntil: string | null;
}

/**
 * الحالة الفعلية لتمييز مكتب ما — تحسب القواعد فوق حقلَي office المخزَّنين:
 * - مالك البريد المطابق لشركة رؤية + التمييز التلقائي مفعَّل → مميز دائم.
 * - مستخدم is_admin (مدير المنصة) → مميز تلقائيًا يحمل كل مزايا الحساب
 *   المميز بلا اشتراك (قرار منتج: الإدارة جزء من المنصة كمالكها).
 * - أي مكتب آخر → القواعد العادية من premiumUntil المخزن.
 */
export function resolveEffectivePremium(
  office: { isPremium: boolean; premiumUntil: string | null },
  ownerEmail: string | null | undefined,
  royaEnabled: boolean,
  isAdmin = false
): EffectivePremiumState {
  if (isAdmin) {
    return { isPremium: true, isLifetime: true, premiumUntil: LIFETIME_PREMIUM_UNTIL };
  }
  if (royaEnabled && isRoyaOfficeOwner(ownerEmail)) {
    return { isPremium: true, isLifetime: true, premiumUntil: LIFETIME_PREMIUM_UNTIL };
  }
  return {
    isPremium: office.isPremium && isCurrentlyFeatured(office.premiumUntil),
    isLifetime: isLifetimePremium(office.premiumUntil),
    premiumUntil: office.premiumUntil,
  };
}
