/**
 * gating.ts
 * ----------------------------------------------------------------------------
 * "الطبقة 1" من منطق المنصة: البوابات المرحلية. هذا الملف هو مصدر الحقيقة
 * الوحيد لسؤالين:
 *   1) هل الانتقال من مرحلة إلى أخرى مسموح به؟ (isValidTransition)
 *   2) بناءً على المرحلة الحالية، ما الذي يُسمح للمستخدم برؤيته/فعله؟
 *      (getDisclosurePolicy)
 *
 * القاعدة الذهبية: المراحل لا يمكن تخطّيها، ولا الرجوع للخلف إلا عبر إلغاء
 * صريح للصفقة (cancelled يُدار خارج هذا المخطط الخطي عمدًا لإبقائه بسيطًا
 * ويُعاد عندها الطرفان إلى "interested" وليس "browsing"، لأن سجل التعارف
 * بينهما يبقى قائمًا لأغراض البند التعاقدي حتى لو أُلغيت الصفقة).
 *
 * استثناء خطّي واحد مقصود: "offer_rejected" فرع غير خطّي — البائع يرفض
 * عرضًا قائمًا (offer_submitted → offer_rejected)، ثم يقدم المشتري عرضًا
 * جديدًا (offer_rejected → offer_submitted). لا يُسمح بأي تمثيل آخر لهذا
 * الفرع (لا بلوغ acceptance أو deposit منه). من حيث سياسة الإفصاح يُعامَل
 * المرفوض كأن الملف ما زال عند "offer_submitted" (نفس الصلاحيات)، لأن
 * محاولة البيع لم تنتهِ — العرض الجديد قادم.
 *
 * هذا المنطق يجب أن يُطبَّق أيضًا على الخادم (Supabase RLS / triggers) وليس
 * فقط في التطبيق، وإلا يمكن لعميل مُعدَّل تجاوزه بسهولة. راجع supabase/schema.sql.
 * ----------------------------------------------------------------------------
 */

import type { DealStage } from "./types";

/** الترتيب الخطي الرسمي للمراحل. */
export const STAGE_ORDER: DealStage[] = [
  "browsing",
  "interested",
  "viewing_requested",
  "offer_submitted",
  "offer_accepted",
  "deposit_paid",
  "contract_generated",
];

export function stageIndex(stage: DealStage): number {
  // "offer_rejected" خارج الترتيب الخطي عمدًا؛ لترتيب/سياسة الإفصاص يُعامَل
  // كأن الملف عاد إلى "offer_submitted" (نفس الصلاحيات تمامًا).
  // "cancelled" أيضًا خارج الترتيب: يُعامل كنهاية الترتيب (يُصوَّر مكتملًا ولا
  // يفتح أي مرحلة إضافية).
  if (stage === "cancelled") return STAGE_ORDER.length;
  const i = STAGE_ORDER.indexOf(stage === "offer_rejected" ? "offer_submitted" : stage);
  if (i === -1) throw new Error(`مرحلة غير معروفة: ${stage}`);
  return i;
}

/**
 * الانتقال صالح فقط إذا كان للمرحلة التالية مباشرة في الترتيب (بدون تخطٍّ)،
 * أو "بقاء" في نفس المرحلة (no-op)، أبدًا للخلف — باستثناء فرع رفض العرض:
 * البائع يرفض عرضًا قائمًا، والمشتري يعيد تقديمه بعد الرفض.
 */
export function isValidTransition(from: DealStage, to: DealStage): boolean {
  if (from === "offer_submitted" && to === "offer_rejected") return true;
  if (from === "offer_rejected" && to === "offer_submitted") return true;
  const a = STAGE_ORDER.indexOf(from);
  const b = STAGE_ORDER.indexOf(to);
  if (a === -1 || b === -1) return false;
  return b === a || b === a + 1;
}

/** عرض رسمي يُرسل فعلًا من viewing_requested/offer_rejected فقط؛ browsing/
 * interested لم تصل المعاينة فكان الإرسال يفشل حتمًا بخطأ عام (#13). */
export function canSubmitOfferFromStage(stage: DealStage): boolean {
  return stage === "viewing_requested" || stage === "offer_rejected";
}

export interface DisclosurePolicy {
  /** هل تُعرض بيانات تواصل صاحب الإعلان (لا تُستخدم فعليًا؛ التواصل يبقى عبر
   *  الشات المقنّع دومًا — هذا العلم يتحكم فقط بعرض اسم كامل بدل اسم مستعار). */
  canSeeFullOwnerName: boolean;
  /** هل يُعرض الموقع الدقيق (إحداثيات) على الخريطة؟ — دائمًا true حاليًا (قرار
   *  صاحب المنتج: لا يُربط بدفع العربون). */
  canSeeExactLocation: boolean;
  /** هل يمكن فتح شات داخلي مع الطرف الآخر؟ */
  canOpenChat: boolean;
  /** هل يمكن تقديم عرض رسمي؟ */
  canSubmitOffer: boolean;
  /** هل يمكن المتابعة لدفع العربون عبر ضمان الدفع (Escrow)؟ */
  canPayDeposit: boolean;
  /** هل يمكن توليد حزمة العقد الرسمي؟ */
  canGenerateContract: boolean;
}

export function getDisclosurePolicy(stage: DealStage, viewingConfirmed = false): DisclosurePolicy {
  const idx = stageIndex(stage);
  const atLeast = (s: DealStage) => idx >= stageIndex(s);

  return {
    canSeeFullOwnerName: atLeast("offer_accepted"),
    // الموقع الدقيق بعد تأكيد البائع حجز المعاينة فقط (قرار احمد 2026-12-13)؛
    // viewing_requested طلب من المشتري وحده فلا يفتحه، وقبول العرض أو دفع
    // العربون أو العقد بلا ختم تأكيد بائع لا يفتحه أبدًا — الختم وحده يفتحه
    // للمشتري، والملغاة لا تفتحه — يطابق fn_listing_exact_location.
    canSeeExactLocation:
      stage !== "cancelled" && viewingConfirmed && atLeast("viewing_requested"),
    canOpenChat: atLeast("interested"),
    canSubmitOffer: atLeast("viewing_requested"),
    canPayDeposit: atLeast("offer_accepted"),
    canGenerateContract: atLeast("deposit_paid"),
  };
}

/**
 * هل يمكن أن توجد معاملة مالية (دفعة) على صفقة في هذه المرحلة؟
 * الدفعات الواردة تُسجَّل من "قبول العرض" (offer_accepted) وقبل بلوغ
 * deposit_paid — الذي لا يتحقق إلا باعتماد المشغّل. لذلك يجب ألّا تستبعد قوائم
 * المشغّل المالي صفقات offer_accepted، وإلا تعذّر اعتماد الدفعة (جمود: لا ظهور
 * بلا اعتماد، ولا deposit_paid بلا اعتماد). الصفقات الملغاة تُدرَج لمعالجة
 * الاسترداد/الإبطال، و"عرض مرفوض" فرع خارج الترتيب الخطّي بلا معاملات عليه.
 */
export function canHaveTransactions(stage: DealStage): boolean {
  if (stage === "cancelled") return true;
  return STAGE_ORDER.indexOf(stage) >= STAGE_ORDER.indexOf("offer_accepted");
}

/** نص عربي قصير يوضّح للمستخدم سبب قفل ميزة معيّنة، لعرضه في الواجهة. */
export function lockedReasonMessage(missingStage: DealStage): string {
  const labels: Record<DealStage, string> = {
    browsing: "التصفح",
    interested: "بدء محادثة داخل التطبيق",
    viewing_requested: "طلب معاينة عبر التطبيق",
    offer_submitted: "تقديم عرض رسمي",
    offer_rejected: "تقديم عرض جديد بعد رفض السابق",
    offer_accepted: "قبول العرض من المالك",
    deposit_paid: "دفع العربون عبر ضمان الدفع",
    contract_generated: "توليد العقد الرسمي",
    cancelled: "إلغاء الصفقة",
  };
  return `هذه الميزة تُفتح بعد: ${labels[missingStage]}.`;
}
