/**
 * propertyValuation.ts
 * ----------------------------------------------------------------------------
 * يحاول الإجابة على: "هل سعر هذا الإعلان معقول؟" — بدون اختراع بيانات سوق
 * سودانية لا أملك معرفة موثوقة بها. المقاربة الوحيدة الأمينة: **مقارنة
 * الإعلان بإعلانات مشابهة أخرى فعليًا نشطة على المنصة نفسها** (نفس المدينة
 * والحي ونوع العقار، وحالة المبنى إن توفرت مقارنات كافية بنفس الحالة) —
 * بيانات المنصة نفسها، لا افتراضات مسبقة. كلما كبرت المنصة زادت دقة هذا
 * الفحص تلقائيًا.
 *
 * هذا "تنبيه" لا "منع تقني قاطع" — لأن عقارًا فريدًا فعلاً قد يستحق سعرًا
 * خارج نطاق مثيلاته لأسباب مشروعة (موقع نادر، تشطيب استثنائي). المنع
 * الفعلي (Friction) يأتي من طبقة الواجهة: تنبيه واضح + تأكيد إضافي مطلوب
 * قبل النشر عند انحراف كبير — وليس رفضًا تلقائيًا قد يكون خاطئًا.
 * ----------------------------------------------------------------------------
 */

import type { PropertyType, PropertyCondition, Currency } from "./types";

export type { PropertyCondition };


export interface ValuationSubject {
  price: number;
  currency: Currency;
  areaSqm: number;
  city: string;
  district: string;
  propertyType: PropertyType;
  condition: PropertyCondition;
}

export interface ComparableListing {
  price: number;
  currency: Currency;
  areaSqm: number;
  city: string;
  district: string;
  propertyType: PropertyType;
  condition: PropertyCondition;
}

export type ValuationFlag = "normal" | "high" | "low" | "insufficient_data";

export interface ValuationResult {
  pricePerSqm: number;
  comparableCount: number;
  /** هل استُخدمت مقارنات بنفس حالة المبنى، أم تم التوسيع لكل الحالات لقلة المقارنات؟ */
  usedSameConditionOnly: boolean;
  medianComparablePricePerSqm: number | null;
  /** (سعر المتر للإعلان - الوسيط) / الوسيط × 100. موجب = أغلى من المثيلات. */
  deviationPercent: number | null;
  flag: ValuationFlag;
  message: string;
}

export interface ValuationOptions {
  /** أقل عدد مقارنات لازم قبل إعطاء رأي — أقل من هذا = بيانات غير كافية. */
  minComparables?: number;
  /** نسبة الانحراف التي تُعتبر "أعلى من المعقول". */
  highThresholdPercent?: number;
  /** نسبة الانحراف (بالسالب) التي تُعتبر "أقل من المعقول" (قد يشير لخطأ إدخال). */
  lowThresholdPercent?: number;
}

const DEFAULTS: Required<ValuationOptions> = {
  minComparables: 3,
  highThresholdPercent: 50,
  lowThresholdPercent: 50,
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function findComparables(
  subject: ValuationSubject,
  pool: ComparableListing[],
  sameConditionOnly: boolean
): ComparableListing[] {
  return pool.filter(
    (c) =>
      c.currency === subject.currency &&
      c.city === subject.city &&
      c.district === subject.district &&
      c.propertyType === subject.propertyType &&
      c.areaSqm > 0 &&
      (!sameConditionOnly || c.condition === subject.condition)
  );
}

export function evaluateListingPrice(
  subject: ValuationSubject,
  comparablePool: ComparableListing[],
  options: ValuationOptions = {}
): ValuationResult {
  if (subject.areaSqm <= 0) throw new Error("المساحة يجب أن تكون أكبر من صفر لتقييم السعر");
  if (subject.price <= 0) throw new Error("السعر يجب أن يكون أكبر من صفر");

  const { minComparables, highThresholdPercent, lowThresholdPercent } = { ...DEFAULTS, ...options };
  const pricePerSqm = subject.price / subject.areaSqm;

  let comparables = findComparables(subject, comparablePool, true);
  let usedSameConditionOnly = true;
  if (comparables.length < minComparables) {
    const widened = findComparables(subject, comparablePool, false);
    if (widened.length > comparables.length) {
      comparables = widened;
      usedSameConditionOnly = false;
    }
  }

  if (comparables.length < minComparables) {
    return {
      pricePerSqm,
      comparableCount: comparables.length,
      usedSameConditionOnly,
      medianComparablePricePerSqm: null,
      deviationPercent: null,
      flag: "insufficient_data",
      message: `لا توجد مقارنات كافية بعد (${comparables.length} فقط) في ${subject.district} لتقييم معقولية هذا السعر.`,
    };
  }

  const comparablePricesPerSqm = comparables.map((c) => c.price / c.areaSqm);
  const med = median(comparablePricesPerSqm);
  const deviationPercent = ((pricePerSqm - med) / med) * 100;

  let flag: ValuationFlag = "normal";
  let message = `السعر متوافق مع ${comparables.length} عقارًا مشابهًا في ${subject.district}.`;

  if (deviationPercent > highThresholdPercent) {
    flag = "high";
    message = `هذا السعر أعلى بنسبة ${deviationPercent.toFixed(0)}% من متوسط ${comparables.length} عقارًا مشابهًا في ${subject.district}. تأكد من صحة السعر قبل النشر.`;
  } else if (deviationPercent < -lowThresholdPercent) {
    flag = "low";
    message = `هذا السعر أقل بنسبة ${Math.abs(deviationPercent).toFixed(0)}% من متوسط ${comparables.length} عقارًا مشابهًا في ${subject.district}. تأكد أنه ليس خطأ إدخال.`;
  }

  return {
    pricePerSqm,
    comparableCount: comparables.length,
    usedSameConditionOnly,
    medianComparablePricePerSqm: med,
    deviationPercent,
    flag,
    message,
  };
}
