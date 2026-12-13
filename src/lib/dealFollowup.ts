/**
 * dealFollowup.ts — عقل «متابعة الصفقة» (AQ-028).
 *
 * مصدر حقيقة واحد يُشتق منه كل ما تعرضه الواجهة عن الخطوة القادمة:
 *   • الزر الرئيسي في الرئيسية (صفقة واحدة ⇒ مبني على هذه الصفقة).
 *   • الدليل التنفيذي (الخطوة الحالية/التالية، المسؤول، المستندات، التوقيعات، العائق).
 *   • زر الإجراء المباشر (وجهة الانتقال الفعلية لإتمام الخطوة).
 *   • زر «تذكير الطرف الآخر» (مَن يُذكَّر ولا يُذكَّر نفسه).
 *
 * لا يُنشئ هذا الملف حالة مالية أو توقيعًا ولا يختلق مراحل: كل القرارات مبنية
 * على `resolveDealRequirements` (نفس مصدر الحقيقة للخادم والواجهة) ومفاتيح i18n
 * من `dealRequirements`. الهدف: زر/دليل/إشعار/سجل يقولون الشيء نفسه دائمًا.
 */

import { resolveDealRequirements, type DealRequirement, type DealRequirementContext } from "./dealRequirements";
import type { GuideRole } from "./dealGuide";

/** دور «المالك» للمتطلب — نفس قيم DealRequirement.owner (بلا "any"). */
export type OwnerRole = "buyer" | "seller" | "lawyer" | "staff" | "admin";

/**
 * هل هذه الصفقة «جارية» (تستحق المتابعة)؟ غير الجارية: الملغاة والمكتملة ماليًا
 * (escrowStatus === "disbursed"). الإكمال الرسمي إشارة مالية لا مجرد بلوغ مرحلة
 * contract_generated — وإلا بقيت الصفقات المنتهية ظاهرة مبتورة في الرئيسية.
 */
export function isActiveDeal(deal: { stage: string; escrowStatus?: string | null }): boolean {
  return deal.stage !== "cancelled" && deal.escrowStatus !== "disbursed";
}

/** هل يستطيع هذا الدور إتمام المتطلب فعلًا (owner أو alsoOwners أو any)؟ */
export function roleCanDoRequirement(r: DealRequirement, role: GuideRole): boolean {
  const owners = [r.owner, ...(r.alsoOwners ?? [])];
  return owners.some((o) => {
    if (o === "any") return true;
    if (o === role) return true;
    // الكادر يغطّي مسؤوليات «staff»؛ المدير يغطّي staff أيضًا (fn_user_is_staff).
    if (o === "staff" && (role === "staff" || role === "admin")) return true;
    if (o === "lawyer" && role === "lawyer") return true;
    if (o === "admin" && role === "admin") return true;
    return false;
  });
}

/** سياق التنفيذ الفعلي: مَن المستخدم وأي خدمات كادر يملك وحالة تعيين المحامي. */
export interface PerformerContext {
  currentUserId?: string | null;
  /** خدمات كادر المنصة (meetings/financial/...). undefined = غير معروفة ⇒ لا نحجب. */
  staffServices?: string[];
  assignmentStatus?: ActionTargetIds["assignmentStatus"];
}

/**
 * هل يملك هذا المستخدم فعلًا تنفيذ المتطلب — لا الدور وحده؟
 *
 * `roleCanDoRequirement` يجيب «هل الدور يسمح؟»، وهذا الجواب لا يكفي:
 *   • طلب الإلغاء المعلّق: الطرف الآخر فقط يردّ (fn_deal_cancel_respond)،
 *     لا الطرف الذي رفعه ولا المحامي.
 *   • دعوة الشهود: الطرفان أو أي كادر (fn_may_manage_witnesses)، وليس المحامي.
 *   • توقيع العقد: الأطراف أو المحامي المعيَّن فقط (contract_signature_guard).
 *   • الاجتماع/الحضور: كادر يملك خدمة 'meetings' فقط (fn_meeting_confirm).
 *   • توثيق الصك: المحامي المعيَّن المقبول فقط (app/lawyer/verify).
 * عند غياب معلومة سياقية (undefined) لا نحجب، حتى لا تختفي أزرار صحيحة
 * في استدعاءات لا تمرّر السياق.
 */
export function canRolePerformRequirement(
  r: DealRequirement,
  role: GuideRole,
  opts: PerformerContext = {}
): boolean {
  if (!roleCanDoRequirement(r, role)) return false;
  const services = opts.staffServices;
  const hasService = (service: string) => (services == null ? true : services.includes(service));
  const acceptedOrUnknown = opts.assignmentStatus == null || opts.assignmentStatus === "accepted";

  switch (r.key) {
    case "cancel_request": {
      // contested = بانتظار قرار المنصة ولا يملك أحد زرًا مباشرًا الآن؛
      // pending = الطرف الآخر (لا رافع الطلب) هو من يردّ.
      if (String(r.meta?.status ?? "") !== "pending") return false;
      if (role !== "buyer" && role !== "seller") return false;
      const requestedBy = r.meta?.requestedBy;
      if (opts.currentUserId && typeof requestedBy === "string" && requestedBy === opts.currentUserId) {
        return false;
      }
      return true;
    }
    case "witness_invite":
      return role === "buyer" || role === "seller" || role === "staff" || role === "admin";
    case "sign_contract":
      if (role === "buyer" || role === "seller") return true;
      if (role === "lawyer") return acceptedOrUnknown;
      return false;
    case "meeting_prepare":
    case "witnesses_present":
      if (role === "admin") return true;
      return role === "staff" && hasService("meetings");
    case "title_verification":
      return role === "lawyer" && acceptedOrUnknown;
    case "lawyer_assignment":
      // تعيين معلّق = القرار عند المحامي المعيَّن فقط؛ وإلا الأطراف/الكادر.
      return opts.assignmentStatus === "pending" ? role === "lawyer" : true;
    default:
      return true;
  }
}

/** نص زر الإجراء الخاص بكل خطوة — بدل «نفّذ الخطوة الآن» العام. */
export function requirementActionCtaKey(
  key: string,
  opts: { assignmentStatus?: ActionTargetIds["assignmentStatus"]; cancelStatus?: string | null } = {}
): string {
  switch (key) {
    case "request_viewing":
      return "followup.ctaRequestViewing";
    case "coordinate_viewing":
      return "followup.ctaCoordinateViewing";
    case "respond_offer":
      return "followup.ctaRespondOffer";
    case "cancel_request":
      return opts.cancelStatus === "pending" ? "followup.ctaCancelRespond" : "followup.ctaCancelDecide";
    case "resubmit_offer":
      return "followup.ctaResubmitOffer";
    case "lawyer_assignment":
      return opts.assignmentStatus === "pending" ? "followup.ctaLawyerAccept" : "followup.ctaLawyerAssign";
    case "title_verification":
      return "followup.ctaVerifyTitle";
    case "pay_deposit":
      return "followup.ctaPayDeposit";
    case "pay_balance":
      return "followup.ctaPayBalance";
    case "payout":
      return "followup.ctaPayout";
    case "payout_receipt_ack":
      return "followup.ctaPayoutAck";
    case "generate_contract":
      return "followup.ctaGenerateContract";
    case "meeting_prepare":
      return "followup.ctaMeeting";
    case "witness_invite":
      return "followup.ctaWitnessInvite";
    case "witnesses_present":
      return "followup.ctaWitnessesPresent";
    case "sign_contract":
      return "followup.ctaSign";
    default:
      return "followup.goAction";
  }
}

/** الخطوة النشطة: أعلى أولوية أولًا = ما يمنع الخطوة التالية ثم ما هو مطلوب الآن. */
export function pickActiveRequirement(reqs: DealRequirement[]): DealRequirement | null {
  const open = reqs.filter((r) => r.status !== "done" && r.key !== "cancelled");
  if (open.length === 0) return null;
  const blocking = open.filter((r) => r.blocksNext);
  const pool = blocking.length > 0 ? blocking : open;
  const action = pool.find((r) => r.status === "action");
  return action ?? pool[0];
}

/** وجهات الإجراء المباشر لكل متطلب — مسارات موجودة فعلًا في التطبيق (لا مسار مخترع). */
export interface ActionTargetIds {
  dealId: string;
  listingId?: string | null;
  /** أول وثيقة صك (title) للانتقال إليها مباشرة عند وجودها. */
  titleDocId?: string | null;
  /** محادثة الصفقة — بعض الخطوات الحقيقية تُنفَّذ من الشات فقط. */
  conversationId?: string | null;
  /** دور المستخدم في الصفقة — يغيّر الوجهة (المحامي ≠ الكادر ≠ الطرف). */
  role?: GuideRole;
  /** حالة تعيين المحامي: pending تعني أن القبول عند المحامي لا في شاشة التعيين. */
  assignmentStatus?: "pending" | "accepted" | "rejected" | "expired" | null;
  /** المستخدم الحالي — يميّز رافع طلب الإلغاء عن الطرف الذي يردّ. */
  currentUserId?: string | null;
}

/**
 * وجهة الانتقال الفعلية للخطوة. تُراعي:
 *   • مكان الزر الحقيقي (بعض الخطوات في الشات لا في شاشة الصفقة).
 *   • حالة الصفقة (قبول تعيين المحامي vs إنشاء التعيين).
 *   • صلاحيات الدور (المحامي يوثّق من شاشته، الكادر يدير الاجتماع من الإدارة).
 * عند تعذّر وجهة صحيحة تُعيد null — والواجهة تشرح السبب بدل فتح شاشة فارغة.
 */
export function requirementActionTarget(key: string, ids: ActionTargetIds): string | null {
  const { dealId, listingId, titleDocId, conversationId, role, assignmentStatus } = ids;
  const chat = conversationId ? `/chat/${conversationId}` : null;

  switch (key) {
    // طلب المعاينة يبدأ من محادثة الإعلان؛ فإن لم توجد محادثة نعود لصفحة الإعلان
    // حيث زر التواصل الحقيقي (بدل شاشة صفقة لا تحتوي زر طلب معاينة).
    case "request_viewing":
      return chat ?? (listingId ? `/listing/${listingId}` : null);
    // تنسيق موعد المعاينة يتم في الشات بين الطرفين.
    case "coordinate_viewing":
      return chat;
    // قبول/رفض العرض متاح داخل شاشة الصفقة (أزرار حقيقية).
    case "respond_offer":
    case "cancel_request":
      return `/deal/${dealId}`;
    // إعادة تقديم العرض للبائع لها شاشة مستقلة.
    case "resubmit_offer":
      return `/offer/${dealId}`;
    // تعيين محامٍ: بانتظار ردّ المحامي ⇒ لوحة المحامي (زر القبول هناك)؛
    // وإلا شاشة التعيين (يسمح بها الخادم للأطراف والكادر).
    case "lawyer_assignment":
      if (assignmentStatus === "pending") {
        return role === "lawyer" ? "/lawyer/dashboard" : null;
      }
      return `/lawyer/assign/${dealId}`;
    // توثيق الصك: المحامي المعيَّن يراجعه من شاشته؛ غيره لا يملك إجراءً هنا.
    case "title_verification":
      if (role === "lawyer") return `/lawyer/verify/${dealId}`;
      if (role == null) {
        // توافق خلفي للاختبارات/الاستدعاءات القديمة غير المقيَّدة بدور.
        if (titleDocId) return `/document/${titleDocId}`;
        if (listingId) return `/listing/documents/${listingId}`;
        return `/lawyer/verify/${dealId}`;
      }
      return null;
    // دفع العربون/باقي الثمن وإقرار استلام الصرف — شاشة المدفوعات.
    case "pay_deposit":
    case "pay_balance":
    case "payout_receipt_ack":
      return `/deal/payments/${dealId}`;
    // صرف المنصة — قسم المالية في الإدارة.
    case "payout":
      return role === "staff" || role === "admin" ? "/admin?section=financial" : `/deal/payments/${dealId}`;
    // توليد العقد النهائي: الزر الحقيقي في الشات (لا توجد شاشة توليد مستقلة).
    case "generate_contract":
      return chat;
    // الاجتماع والشهود: الكادر/الإدارة يديرها من قسم الاجتماعات في الإدارة؛
    // المشاركون من شاشة الاجتماع/الصفقة.
    case "meeting_prepare":
    case "witnesses_present":
      return role === "staff" || role === "admin" ? "/admin?section=meetings" : `/deal/meeting/${dealId}`;
    // دعوة الشهود: النموذج الحقيقي في شاشة الصفقة لكل من يسمح له الخادم
    // (الطرفان أو الكادر). قسم الاجتماعات في الإدارة لا يحتوي نموذج دعوة.
    case "witness_invite":
      return `/deal/${dealId}`;
    // التوقيع على العقد — شاشة العقد.
    case "sign_contract":
      return `/contract/${dealId}`;
    default:
      return null;
  }
}

export interface RequirementActionPlan {
  target: string | null;
  /** مفتاح i18n لسبب تعذّر الإجراء — يُعرض بدل فتح شاشة فارغة. */
  reasonKey?: string;
}

/** وجهة الإجراء + سبب التعذّر (إن وُجد) في قرار واحد للواجهة. */
export function requirementActionPlan(key: string, ids: ActionTargetIds): RequirementActionPlan {
  const target = requirementActionTarget(key, ids);
  if (target) return { target };
  switch (key) {
    case "request_viewing":
    case "coordinate_viewing":
    case "generate_contract":
      return { target: null, reasonKey: "followup.actionNoChat" };
    case "title_verification":
      return {
        target: null,
        reasonKey: ids.role && ids.role !== "lawyer" ? "followup.actionNotAllowed" : "followup.actionUnavailable",
      };
    case "lawyer_assignment":
      return { target: null, reasonKey: "followup.actionNotAllowed" };
    default:
      return { target: null, reasonKey: "followup.actionUnavailable" };
  }
}

/** ملخّص متابعة صفقة واحدة. */
export interface DealFollowup {
  dealId: string;
  /** المتطلب النشط (أعلى أولوية) أو null إن اكتمل كل شيء/أُلغيت الصفقة. */
  active: DealRequirement | null;
  /** دور المالك المتوقّع للخطوة النشطة (null إن كانت "any" أو لا خطوة). */
  ownerRole: OwnerRole | null;
  /** هل الخطوة النشطة على عاتق المستخدم (حسب دوره)؟ */
  mine: boolean;
  /** المتطلبات المانعة غير المكتملة (العوائق). */
  blockers: DealRequirement[];
  /** أنواع المستندات المطلوبة للخطوة النشطة (للعرض). */
  requiredDocKinds: string[];
  /** هل تتطلّب الخطوة النشطة توقيعًا؟ (توقيع العقد) */
  needsSignature: boolean;
  /** مفتاح حالة العرض: action = دورك، waiting = بانتظار الطرف الآخر، done = لا شيء. */
  phase: "action" | "waiting" | "done";
  /** وجهة الإجراء المباشر (أو null إن لا زر). */
  target: string | null;
  /** سبب تعذّر الإجراء (i18n) عندما يكون target = null. */
  targetReasonKey?: string | null;
}

/**
 * يحسب ملخص المتابعة لصفقة واحدة من نفس سياق المتطلبات المستخدم في الواجهة.
 */
export function followupForDeal(
  ctx: DealRequirementContext,
  role: GuideRole,
  ids: ActionTargetIds,
  opts: {
    titleDocId?: string | null;
    currentUserId?: string | null;
    staffServices?: string[];
  } = {}
): DealFollowup {
  const reqs = resolveDealRequirements(ctx);
  const active = pickActiveRequirement(reqs);

  if (active == null) {
    return {
      dealId: ctx.deal.id,
      active: null,
      ownerRole: null,
      mine: false,
      blockers: [],
      requiredDocKinds: [],
      needsSignature: false,
      phase: ctx.deal.stage === "cancelled" ? "done" : "done",
      target: null,
      targetReasonKey: null,
    };
  }

  const mine = canRolePerformRequirement(active, role, {
    currentUserId: opts.currentUserId ?? ids.currentUserId,
    staffServices: opts.staffServices,
    assignmentStatus: ids.assignmentStatus,
  });
  const ownerRole: OwnerRole | null = active.owner === "any" ? null : active.owner;
  const blockers = reqs.filter((r) => r.status !== "done" && r.blocksNext);
  const requiredDocKinds = active.docKind ? [active.docKind] : [];
  const needsSignature = active.key === "sign_contract";
  const plan = requirementActionPlan(active.key, { ...ids, titleDocId: opts.titleDocId ?? ids.titleDocId });

  return {
    dealId: ctx.deal.id,
    active,
    ownerRole,
    mine,
    blockers,
    requiredDocKinds,
    needsSignature,
    phase: mine && active.status === "action" ? "action" : "waiting",
    target: plan.target,
    targetReasonKey: plan.reasonKey ?? null,
  };
}

/** نتيجة قرار «تذكير الطرف الآخر». */
export interface RemindDecision {
  /** هل يُسمح بإظهار زر التذكير؟ */
  canRemind: boolean;
  /** معرّف الطرف المستهدَف (الطرف الآخر/المسؤول). */
  targetUserId: string | null;
  /** مفتاح سبب المنع (للعرض) عند التعذّر. */
  reasonKey?: string;
}

/**
 * يحدّد مَن «الطرف الآخر» المستحق للتذكير:
 *   • مشترٍ/بائع → الطرف المقابل في الصفقة (الطرفان فقط).
 *   • محامٍ/كادر/مدير → المالك المتوقّع للخطوة النشطة إن كان طرفًا أو محاميًا.
 * لا يُذكَّر المستخدم نفسه أبدًا، ولا يُذكَّر أحد بلا صفقة نشطة على عاتقه.
 */
export function remindTarget(
  params: {
    deal: { buyerId: string; sellerId: string; stage: string };
    role: GuideRole;
    currentUserId: string;
    active: DealRequirement | null;
    assignedLawyerId?: string | null;
  }
): RemindDecision {
  const { deal, role, currentUserId, active, assignedLawyerId } = params;
  if (deal.stage === "cancelled") return { canRemind: false, targetUserId: null, reasonKey: "followup.remindNoDeal" };
  if (active == null) return { canRemind: false, targetUserId: null, reasonKey: "followup.remindNothing" };

  // الطرفان: كلٌّ يذكّر الآخر.
  if (role === "buyer" || role === "seller") {
    const other = role === "buyer" ? deal.sellerId : deal.buyerId;
    if (!other || other === currentUserId) {
      return { canRemind: false, targetUserId: null, reasonKey: "followup.remindNothing" };
    }
    return { canRemind: true, targetUserId: other };
  }

  // المحامي/الكادر/المدير: يذكّرون المالك المتوقّع للخطوة النشطة.
  const owner = active.owner;
  let target: string | null = null;
  if (owner === "buyer") target = deal.buyerId;
  else if (owner === "seller") target = deal.sellerId;
  else if (owner === "lawyer") target = assignedLawyerId ?? null;

  if (!target || target === currentUserId) {
    // لا نذكّر «any» أو أنفسنا — لا مستهدف واضح.
    return { canRemind: false, targetUserId: null, reasonKey: "followup.remindNothing" };
  }
  return { canRemind: true, targetUserId: target };
}

/**
 * وصف موحّد للخطوة النشطة (يُستخدم في الرئيسية والدليل والبطاقة).
 * كل القيم مفاتيح i18n من dealRequirements/dealguide — لا نصوص صلبة.
 */
export interface FollowupStepView {
  stageKey: string;
  labelKey: string;
  actionKey: string;
  ownerRole: OwnerRole | null;
  mine: boolean;
  blocksNext: boolean;
  waitingOnKey?: string;
  nextActionHintKey?: string;
  docKind?: string;
}

export function activeStepView(fu: DealFollowup, stageKey: string): FollowupStepView | null {
  if (fu.active == null) return null;
  return {
    stageKey,
    labelKey: fu.active.labelKey,
    actionKey: fu.active.actionKey,
    ownerRole: fu.ownerRole,
    mine: fu.mine,
    blocksNext: Boolean(fu.active.blocksNext),
    waitingOnKey: fu.active.waitingOnKey,
    nextActionHintKey: fu.active.nextActionHintKey,
    docKind: fu.active.docKind,
  };
}
