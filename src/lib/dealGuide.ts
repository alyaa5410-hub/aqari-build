/**
 * dealGuide.ts — «دليل الصفقات».
 * مصدر الحقيقة للدليل: يُشتق من منطق التطبيق الفعلي الموجود في الكود
 * (gating.ts / fn_guard_deal_stage / مسارات الشاشات)، لا يُختلق أي مسار.
 *
 * يتكوّن من:
 *   1) GUIDE_ROADMAP — خطوات المسار الخطي الحقيقي الواحد تلو الآخر، لكل
 *      خطوة: عنوان، وصف بسيط للمستخدم العادي، أيقونة، والأطراف المتحركة.
 *   2) guideRoleForDeal — تحديد دور المستخدم الفعلي في صفقة (مشترٍ / بائع /
 *      محامٍ معيَّن / مدير / موظف / خارج الصفقة).
 *   3) nextGuideAction — النص الديناميكي «المطلوب منك الآن / بانتظار ...»
 *      لكل (حالة صفقة + دور)، من القواعد الفعلية في fn_guard_deal_stage
 *      وأزرار الواجهة.
 *
 * كل النصوص مفتاح i18n يُترجم في الواجهة (لا نصوص صلبة هنا).
 */

import type { Deal, DealStage } from "./types";
import type { Ionicons } from "@expo/vector-icons";

export type GuideRole = "buyer" | "seller" | "lawyer" | "admin" | "staff" | "other";

/**
 * شرح تفصيلي لخطوة: «ما هي؟» + خطوات مرقّمة (كيف تُنفَّذ فعليًا) + المطلوب +
 * من يقوم بها. كل النصوص مفاتيح i18n. تُعرض في لوحة قابلة للفتح تحت الخطوة.
 * الخطوات الحرجة (القبول/التوثيق/الدفع) تُقسَّم إلى عدة أقسام بدل دمجها في سطر.
 */
export interface GuideDetailSection {
  titleKey: string;
  whatKey: string;
  stepKeys: string[];
  requiredKeys: string[];
  whoKey: string;
}

export interface GuideRoadmapStep {
  stage: DealStage;
  icon: keyof typeof Ionicons.glyphMap;
  titleKey: string;
  descKey: string;
  /** الأطراف الفعلية التي تتحرك في هذه الخطوة (تُستخرج من حرّاس المنطق). */
  ownedBy: GuideRole[];
  /** تفاصيل قابلة للفتح (اختيارية). */
  detailSections?: GuideDetailSection[];
}

export interface GuideRoleContext {
  deal: Deal;
  currentUserId: string;
  isAdmin: boolean;
  staffRoles: string[];
  /** المحامي المعيَّن على هذه الصفقة (lawyer_id من lawyer_assignments). */
  assignedLawyerId?: string | null;
}

/** مسار الصفقة الحقيقي — خطي بلا تخطٍّ، مطابق لترتيب STAGE_ORDER في gating.ts. */
export const GUIDE_ROADMAP: GuideRoadmapStep[] = [
  {
    stage: "browsing",
    icon: "search-outline",
    titleKey: "dealguide.step.browsing.title",
    descKey: "dealguide.step.browsing.desc",
    ownedBy: [],
    detailSections: [
      {
        titleKey: "dealguide.detail.browsing.title",
        whatKey: "dealguide.detail.browsing.what",
        stepKeys: ["dealguide.detail.browsing.step1", "dealguide.detail.browsing.step2", "dealguide.detail.browsing.step3"],
        requiredKeys: ["dealguide.detail.browsing.req1"],
        whoKey: "dealguide.detail.browsing.who",
      },
    ],
  },
  {
    stage: "interested",
    icon: "chatbubbles-outline",
    titleKey: "dealguide.step.interested.title",
    descKey: "dealguide.step.interested.desc",
    ownedBy: ["buyer"],
    detailSections: [
      {
        titleKey: "dealguide.detail.interested.title",
        whatKey: "dealguide.detail.interested.what",
        stepKeys: ["dealguide.detail.interested.step1", "dealguide.detail.interested.step2", "dealguide.detail.interested.step3"],
        requiredKeys: [],
        whoKey: "dealguide.detail.interested.who",
      },
    ],
  },
  {
    stage: "viewing_requested",
    icon: "eye-outline",
    titleKey: "dealguide.step.viewing.title",
    descKey: "dealguide.step.viewing.desc",
    ownedBy: ["buyer", "seller"],
    detailSections: [
      {
        titleKey: "dealguide.detail.viewing.title",
        whatKey: "dealguide.detail.viewing.what",
        stepKeys: ["dealguide.detail.viewing.step1", "dealguide.detail.viewing.step2", "dealguide.detail.viewing.step3"],
        requiredKeys: ["dealguide.detail.viewing.req1"],
        whoKey: "dealguide.detail.viewing.who",
      },
    ],
  },
  {
    stage: "offer_submitted",
    icon: "document-text-outline",
    titleKey: "dealguide.step.offer.title",
    descKey: "dealguide.step.offer.desc",
    ownedBy: ["buyer", "seller"],
    detailSections: [
      {
        titleKey: "dealguide.detail.offer.title",
        whatKey: "dealguide.detail.offer.what",
        stepKeys: ["dealguide.detail.offer.step1", "dealguide.detail.offer.step2", "dealguide.detail.offer.step3"],
        requiredKeys: ["dealguide.detail.offer.req1"],
        whoKey: "dealguide.detail.offer.who",
      },
    ],
  },
  {
    stage: "offer_accepted",
    icon: "shield-checkmark-outline",
    titleKey: "dealguide.step.accepted.title",
    descKey: "dealguide.step.accepted.desc",
    ownedBy: ["buyer", "seller", "lawyer"],
    // ثلاث عمليات حقيقية منفصلة داخل هذه المرحلة: القبول ثم التوثيق ثم الدفع —
    // لكلٍّ شرحها وخطواتها بدل دمجها في جملة واحدة.
    detailSections: [
      {
        titleKey: "dealguide.detail.accepted.accept.title",
        whatKey: "dealguide.detail.accepted.accept.what",
        stepKeys: [
          "dealguide.detail.accepted.accept.step1",
          "dealguide.detail.accepted.accept.step2",
          "dealguide.detail.accepted.accept.step3",
          "dealguide.detail.accepted.accept.step4",
        ],
        requiredKeys: ["dealguide.detail.accepted.accept.req1", "dealguide.detail.accepted.accept.req2"],
        whoKey: "dealguide.detail.accepted.accept.who",
      },
      {
        titleKey: "dealguide.detail.accepted.verify.title",
        whatKey: "dealguide.detail.accepted.verify.what",
        stepKeys: [
          "dealguide.detail.accepted.verify.step1",
          "dealguide.detail.accepted.verify.step2",
          "dealguide.detail.accepted.verify.step3",
          "dealguide.detail.accepted.verify.step4",
        ],
        requiredKeys: ["dealguide.detail.accepted.verify.req1", "dealguide.detail.accepted.verify.req2"],
        whoKey: "dealguide.detail.accepted.verify.who",
      },
      {
        titleKey: "dealguide.detail.accepted.pay.title",
        whatKey: "dealguide.detail.accepted.pay.what",
        stepKeys: [
          "dealguide.detail.accepted.pay.step1",
          "dealguide.detail.accepted.pay.step2",
          "dealguide.detail.accepted.pay.step3",
          "dealguide.detail.accepted.pay.step4",
          "dealguide.detail.accepted.pay.step5",
          "dealguide.detail.accepted.pay.step6",
          "dealguide.detail.accepted.pay.step7",
        ],
        requiredKeys: [
          "dealguide.detail.accepted.pay.req1",
          "dealguide.detail.accepted.pay.req2",
          "dealguide.detail.accepted.pay.req3",
        ],
        whoKey: "dealguide.detail.accepted.pay.who",
      },
    ],
  },
  {
    stage: "deposit_paid",
    icon: "document-outline",
    titleKey: "dealguide.step.deposit.title",
    descKey: "dealguide.step.deposit.desc",
    ownedBy: ["seller", "lawyer"],
    detailSections: [
      {
        titleKey: "dealguide.detail.deposit.title",
        whatKey: "dealguide.detail.deposit.what",
        stepKeys: ["dealguide.detail.deposit.step1", "dealguide.detail.deposit.step2", "dealguide.detail.deposit.step3"],
        requiredKeys: ["dealguide.detail.deposit.req1", "dealguide.detail.deposit.req2"],
        whoKey: "dealguide.detail.deposit.who",
      },
    ],
  },
  {
    stage: "contract_generated",
    icon: "create-outline",
    titleKey: "dealguide.step.contract.title",
    descKey: "dealguide.step.contract.desc",
    ownedBy: ["buyer", "seller", "lawyer"],
    detailSections: [
      {
        titleKey: "dealguide.detail.contract.title",
        whatKey: "dealguide.detail.contract.what",
        stepKeys: [
          "dealguide.detail.contract.step1",
          "dealguide.detail.contract.step2",
          "dealguide.detail.contract.step3",
          "dealguide.detail.contract.step4",
        ],
        requiredKeys: [
          "dealguide.detail.contract.req1",
          "dealguide.detail.contract.req2",
          "dealguide.detail.contract.req3",
        ],
        whoKey: "dealguide.detail.contract.who",
      },
    ],
  },
];

/** وصف مختصر لدور المستخدم في الصفقة (شريط الدليل). */
export const GUIDE_ROLE_NOTES: Record<GuideRole, string> = {
  buyer: "dealguide.role.buyer",
  seller: "dealguide.role.seller",
  lawyer: "dealguide.role.lawyer",
  admin: "dealguide.role.admin",
  staff: "dealguide.role.staff",
  other: "dealguide.role.other",
};

/** تحديد الدور الفعلي — الأولوية للمشاركة المباشرة ثم الإشراف. */
export function guideRoleForDeal(ctx: GuideRoleContext): GuideRole {
  const { deal, currentUserId, isAdmin, staffRoles, assignedLawyerId } = ctx;
  if (deal.buyerId === currentUserId) return "buyer";
  if (deal.sellerId === currentUserId) return "seller";
  if (assignedLawyerId && assignedLawyerId === currentUserId) return "lawyer";
  if (isAdmin) return "admin";
  if (staffRoles.length > 0) return "staff";
  return "other";
}

export interface GuideAction {
  kind: "action" | "wait";
  /** مفتاح i18n لنص الديناميكي (بديل בשלب، أو بانتظار الطرف الآخر). */
  key: string;
}

/** سياق اختياري لتصحيح الرسالة الديناميكية حسب حالة حقيقية (توثيق العقار). */
export interface GuideActionContext {
  /** true = توثيق العقار معتمد، false = غير معتمد، undefined = غير معروف. */
  titleVerified?: boolean;
  /** true = يوجد عربون محفوظ (verified/approved_for_release) — ينتقل المشتري من
   *  «ادفع العربون» إلى «أكّد دفع العربون» بلا تغيّر المرحلة (fn_guard_deal_stage). */
  depositHeld?: boolean;
}

/**
 * النص الديناميكي «المطلوب منك / بانتظار...» لكل حالة + دور، مبنيّ على
 * القواعد الفعلية: fn_guard_deal_stage (مَن يسمح له بالانتقال) وأزرار
 * الشاشات (chat/deal/offer/payments/contract/lawyer-verify).
 */
export function nextGuideAction(deal: Deal, role: GuideRole, ctx: GuideActionContext = {}): GuideAction | null {
  switch (deal.stage) {
    case "browsing":
      return role === "buyer"
        ? { kind: "action", key: "dealguide.stage.browsing.buyer" }
        : { kind: "wait", key: "dealguide.stage.browsing.other" };
    case "interested":
      if (role === "buyer") return { kind: "action", key: "dealguide.stage.interested.buyer" };
      if (role === "seller") return { kind: "wait", key: "dealguide.stage.interested.seller" };
      return { kind: "wait", key: "dealguide.wait.general" };
    case "viewing_requested":
      if (role === "buyer") return { kind: "action", key: "dealguide.stage.viewing.buyer" };
      if (role === "seller") return { kind: "action", key: "dealguide.stage.viewing.seller" };
      return { kind: "wait", key: "dealguide.wait.general" };
    case "offer_submitted":
      if (role === "buyer") return { kind: "wait", key: "dealguide.stage.offerSubmitted.buyer" };
      if (role === "seller") return { kind: "action", key: "dealguide.stage.offerSubmitted.seller" };
      return { kind: "wait", key: "dealguide.wait.general" };
    case "offer_rejected":
      if (role === "buyer") return { kind: "action", key: "dealguide.stage.offerRejected.buyer" };
      if (role === "seller") return { kind: "wait", key: "dealguide.stage.offerRejected.seller" };
      return { kind: "wait", key: "dealguide.wait.general" };
    case "offer_accepted": {
      // الترتيب الخادمي: توثيق العقار (المحامي) يسبق دفع المشتري (fn_guard_deal_stage
      // + fn_txn_create الجديد). عند جهل الحالة (undefined) نُبقي الرسالة العامة.
      const tv = ctx.titleVerified;
      if (role === "lawyer") {
        if (tv === true) return { kind: "wait", key: "dealguide.stage.offerAccepted.lawyerDone" };
        return { kind: "action", key: "dealguide.stage.offerAccepted.lawyer" };
      }
      if (role === "buyer") {
        if (tv === false) return { kind: "wait", key: "dealguide.stage.offerAccepted.buyerWaitDocs" };
        if (ctx.depositHeld === true) return { kind: "action", key: "dealguide.stage.offerAccepted.buyerConfirmDeposit" };
        return { kind: "action", key: "dealguide.stage.offerAccepted.buyer" };
      }
      if (role === "seller") {
        if (tv === false) return { kind: "action", key: "dealguide.stage.offerAccepted.sellerDocs" };
        return { kind: "wait", key: "dealguide.stage.offerAccepted.seller" };
      }
      return { kind: "wait", key: "dealguide.wait.general" };
    }
    case "deposit_paid":
      if (role === "seller" || role === "lawyer") {
        return { kind: "action", key: "dealguide.stage.depositPaid.sellerLawyer" };
      }
      // الخادم يسمح للكادر/الإدارة أيضًا بتوليد العقد (fn_guard_deal_stage).
      if (role === "staff" || role === "admin") {
        return { kind: "action", key: "dealguide.stage.depositPaid.staff" };
      }
      if (role === "buyer") return { kind: "wait", key: "dealguide.stage.depositPaid.buyer" };
      return { kind: "wait", key: "dealguide.wait.general" };
    case "contract_generated":
      // الكادر/الإدارة يديرون الاجتماع والشهود والإفراج (fn_deal_ensure_meeting /
      // fn_witness_mark_present / fn_witness_verify) — لا ينتظرون.
      if (role === "staff" || role === "admin") {
        return { kind: "action", key: "dealguide.stage.contractGenerated.staff" };
      }
      if (role === "buyer" || role === "seller" || role === "lawyer") {
        return { kind: "action", key: "dealguide.stage.contractGenerated.party" };
      }
      return { kind: "wait", key: "dealguide.wait.general" };
    case "cancelled":
      return { kind: "wait", key: "dealguide.stage.cancelled" };
  }
}