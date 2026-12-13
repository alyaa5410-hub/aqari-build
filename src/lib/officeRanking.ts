import type { Office } from "./types";

/**
 * officeRanking.ts — ترتيب دليل المكاتب العام.
 * ----------------------------------------------------------------------------
 * قاعدة المنتج التي طلبها المالك (قسم "التوسّع كسوق" + قرار إضافي):
 *   1) المكاتب المميزة (حساب شركة/مكتب مميز) تتصدّر الدليل دائمًا — والمكتب
 *      الفردي المميز لا يُعامَل كشركة مميزة (التمييز هنا على مستوى المكتب).
 *   2) بين المميزين: كلما كان الاشتراك أكبر (تاريخ انتهاء أبعد؛ "مدى الحياة"
 *      لشركة رؤية أقصى قيمة) تصدَّر المكتب أكثر فوق غير المميز.
 *   3) ثم جودة الرأي العام: التقييم الأوسط نزولًا، ثم عدد الآراء نزولًا.
 *   4) استقرار الترتيب: الاسم في النهاية (مقارنة عربية).
 *
 * القيمة "truth" للتمييز تمر محلولة (isPremium لمكتب رؤية يُفرض خادميًا عبر
 * مشغّل institutional_premium أو بحساب الواجهة resolveEffectivePremium) — هذه
 * الدالة دورها الترتيب فقط، فتظل نقية وقابلة للاختبار بمعزل عن الشبكة.
 */

export interface OfficeDirectoryItem {
  office: Office;
  /** متوسط التقييم (0 إن لم توجد آراء). */
  rating: number;
  reviewCount: number;
}

function toEpoch(value: string | null): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export function rankOffices(items: OfficeDirectoryItem[]): OfficeDirectoryItem[] {
  return [...items].sort((a, b) => {
    const premiumA = a.office.isPremium ? 1 : 0;
    const premiumB = b.office.isPremium ? 1 : 0;
    if (premiumA !== premiumB) return premiumB - premiumA;

    if (premiumA === 1) {
      // بين المميزين: اشتراك أكبر = تاريخ انتهاء أبعد = تصدُّر أعلى.
      const untilA = toEpoch(a.office.premiumUntil);
      const untilB = toEpoch(b.office.premiumUntil);
      if (untilA !== untilB) return untilB - untilA;
    }

    if (a.rating !== b.rating) return b.rating - a.rating;
    if (a.reviewCount !== b.reviewCount) return b.reviewCount - a.reviewCount;
    return a.office.name.localeCompare(b.office.name, "ar");
  });
}