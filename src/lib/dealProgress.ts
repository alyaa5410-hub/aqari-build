/**
 * dealProgress.ts — تقدّم الصفقة الفعلي (AQ-028).
 *
 * مصدر حقيقة واحد لشريط التقدّم في «متابعة الصفقة» وشاشة الصفقة. لا يخترع هذا
 * الملف مراحل ولا نسبًا: كل معلم (milestone) يُشتق من إشارة حقيقية موجودة في
 * قاعدة البيانات أو في سجل الصفقة:
 *   • مراحل الصفقة المعتمدة (deals.stage) عبر stageIndex في gating.ts.
 *   • تعيين المحامي (lawyer_assignments.status).
 *   • توثيق الصك (property_verifications / مستند title).
 *   • العربون وإقرار استلام البائع (financial_transactions).
 *   • العقد (deals.contract_document_ref / stage).
 *   • الاجتماع والشهود (deals.meeting_* / deal_witnesses).
 *   • التواقيع (contract_signatures).
 *   • تحرير المبلغ (deals.escrow_status === "disbursed").
 *
 * قاعدة «لا تراجع»: إذا بلغت الصفقة مرحلةً فإن كل ما يسبقها من معالم يُعدّ
 * مكتملًا ولو لم تُقرأ بياناته الفرعية (RLS/سجل قديم/تعيين منتهٍ). المرحلة
 * انتقال معتمد على الخادم (fn_guard_deal_stage)، فهي دليل أقوى من غياب صف فرعي.
 *
 * الحالات غير الطبيعية لا تُعرض كصفقة جارية عادية:
 *   cancelled / disputed / blocked (طلب إلغاء، عرض مرفوض، وثيقة أو إثبات مرفوض،
 *   شاهد مرفوض) — وتُعرض النسبة كما هي مع شارة الحالة وسبب التوقف.
 * الصفقة المكتملة ماليًا (disbursed) = 100% بغضّ النظر عن أي بيانات قديمة متبقية.
 */

import { rentSecurityAmount } from "./rentTerms";
import { stageIndex } from "./gating";
import type {
  ContractSignature,
  Deal,
  DealCancellationRequest,
  DealWitness,
  FinancialTransaction,
  LawyerAssignment,
  PropertyVerification,
} from "./types";

/** معالم المسار الحقيقية بترتيبها الزمني. */
export const PROGRESS_MILESTONE_KEYS = [
  "contact",
  "viewing",
  "offer",
  "acceptance",
  "lawyer",
  "title",
  "deposit",
  "contract",
  "meeting",
  "witnesses",
  "signatures",
  "disbursement",
] as const;

export type ProgressMilestoneKey = (typeof PROGRESS_MILESTONE_KEYS)[number];

export type DealProgressStatus = "in_progress" | "completed" | "cancelled" | "disputed" | "blocked";

export interface DealProgressMilestone {
  key: ProgressMilestoneKey;
  /** مفتاح i18n لاسم المعلم. */
  labelKey: string;
  /** هل المعلم مطلوب في هذه الصفقة؟ (اجتماع غير مطلوب = غير قابل للتطبيق). */
  applicable: boolean;
  done: boolean;
  /** أول معلم مطلوب غير مكتمل. */
  current: boolean;
}

export interface DealProgress {
  dealId: string;
  status: DealProgressStatus;
  milestones: DealProgressMilestone[];
  /** عدد المعالم المطلوبة المكتملة. */
  doneCount: number;
  /** عدد المعالم المطلوبة المتبقية. */
  remainingCount: number;
  /** إجمالي المعالم المطلوبة (بعد استبعاد غير القابل للتطبيق). */
  totalCount: number;
  /** نسبة مئوية صحيحة 0..100 مشتقة من المعالم. */
  percent: number;
  /** الخطوة القادمة الفعلية (أول معلم غير مكتمل) أو null عند الاكتمال/الإلغاء. */
  current: DealProgressMilestone | null;
  /** مفاتيح i18n لأسباب التوقف الحقيقية (قد تكون فارغة). */
  blockReasonKeys: string[];
  /** هل الصفقة مكتملة ماليًا؟ (إشارة الإكمال الرسمية = disbursed). */
  complete: boolean;
}

export interface DealProgressInput {
  deal: Deal;
  assignment?: LawyerAssignment | null;
  verification?: PropertyVerification | null;
  /** مستندات الإعلان المرئية للمستخدم (نفس مدخلات resolveDealRequirements). */
  docs?: any[];
  txns?: FinancialTransaction[];
  witnesses?: DealWitness[];
  signatures?: ContractSignature[];
  cancelReq?: DealCancellationRequest | null;
}

const MILESTONE_LABELS: Record<ProgressMilestoneKey, string> = {
  contact: "progress.m.contact",
  viewing: "progress.m.viewing",
  offer: "progress.m.offer",
  acceptance: "progress.m.acceptance",
  lawyer: "progress.m.lawyer",
  title: "progress.m.title",
  deposit: "progress.m.deposit",
  contract: "progress.m.contract",
  meeting: "progress.m.meeting",
  witnesses: "progress.m.witnesses",
  signatures: "progress.m.signatures",
  disbursement: "progress.m.disbursement",
};

function depositTxnOf(txns: FinancialTransaction[]): FinancialTransaction | undefined {
  return txns.find((t) => t.kind === "deposit" && t.direction === "in" && !(t as any).isVoid);
}

export function computeDealProgress(input: DealProgressInput): DealProgress {
  const { deal } = input;
  const assignment = input.assignment ?? null;
  const verification = input.verification ?? null;
  const docs = input.docs ?? [];
  const txns = input.txns ?? [];
  const witnesses = input.witnesses ?? [];
  const signatures = input.signatures ?? [];
  const cancelReq = input.cancelReq ?? null;

  const cancelled = deal.stage === "cancelled";
  const disputed = Boolean(deal.disputeReason && !deal.disputeResolvedAt);
  const complete = deal.escrowStatus === "disbursed";

  // بلوغ مرحلة يعني أن كل ما قبلها انتقال معتمد على الخادم.
  // «cancelled» خارج الترتيب الخطي فلا يعني بلوغ أي مرحلة.
  const atLeast = (stage: Deal["stage"]) =>
    !cancelled && stageIndex(deal.stage) >= stageIndex(stage);

  const depositTxn = depositTxnOf(txns);
  const verifiedSum = (kind: string) =>
    txns
      .filter((t) => t.kind === kind && t.direction === "in" && !(t as any).isVoid && (t.status === "verified" || t.status === "approved_for_release" || t.status === "released"))
      .reduce((sum, t) => sum + (t.amount ?? 0), 0);
  const depositVerified =
    deal.dealType === "rent"
      ? (deal.depositMonths ?? 0) > 0
        ? verifiedSum("rent_security_deposit") >= rentSecurityAmount(deal.offerAmount ?? 0, deal.depositMonths)
        : verifiedSum("rent_advance") >= (deal.offerAmount ?? 0) && (deal.offerAmount ?? 0) > 0
      : Boolean(
          depositTxn &&
            (depositTxn.status === "verified" ||
              depositTxn.status === "approved_for_release" ||
              depositTxn.status === "released")
        );
  const titleVerified =
    verification?.status === "verified" ||
    docs.some((d: any) => d?.kind === "title" && d?.status === "verified");
  const meetingRequired = deal.meetingRequired !== false;
  const meetingHeld = Boolean(deal.meetingHeld) || Boolean(deal.meetingLink);
  const witnessesPresent = witnesses.filter((w) => w.presentAtMeeting).length >= 2;

  // التوقيعات المطلوبة: المشتري + البائع، ويُضاف المحامي عندما يكون التعيين
  // مقبولًا (أو تجاوزت الصفقة مرحلة تشترط تعيينًا مقبولًا).
  const requiredSignRoles = new Set<ContractSignature["role"]>(["buyer", "seller"]);
  if (assignment?.status === "accepted" || atLeast("deposit_paid")) {
    requiredSignRoles.add("lawyer");
  }
  const signaturesDone = [...requiredSignRoles].every((role) =>
    signatures.some((s) => s.role === role && Boolean(s.signatureData))
  );

  const flags: Record<ProgressMilestoneKey, { applicable: boolean; done: boolean }> = {
    // وجود صفقة أصلًا يعني أن التواصل بدأ.
    contact: { applicable: true, done: true },
    viewing: { applicable: true, done: atLeast("viewing_requested") },
    // العرض المرفوض ليس عرضًا مكتملًا — يعود للمعلم نفسه بانتظار عرض جديد.
    offer: {
      applicable: true,
      done: atLeast("offer_submitted") && deal.stage !== "offer_rejected",
    },
    acceptance: { applicable: true, done: atLeast("offer_accepted") },
    // تعيين مقبول، أو تجاوزت الصفقة مرحلة كان التعيين المقبول شرطًا لها.
    lawyer: {
      applicable: true,
      done: assignment?.status === "accepted" || atLeast("deposit_paid"),
    },
    // الصك شرط لفتح الدفع (fn_guard_deal_deed)، فبلوغ deposit_paid دليل اعتماده.
    title: { applicable: true, done: titleVerified || atLeast("deposit_paid") },
    deposit: { applicable: true, done: depositVerified || atLeast("deposit_paid") },
    contract: { applicable: true, done: atLeast("contract_generated") || Boolean(deal.contractDocumentRef) },
    meeting: { applicable: meetingRequired, done: !meetingRequired || meetingHeld },
    witnesses: { applicable: true, done: witnessesPresent },
    signatures: { applicable: true, done: signaturesDone },
    disbursement: { applicable: true, done: complete },
  };

  // اكتمال مالي رسمي ⇒ كل المعالم المطلوبة مكتملة فعلًا.
  if (complete) {
    for (const key of PROGRESS_MILESTONE_KEYS) flags[key].done = true;
  }

  // أول معلم مطلوب غير مكتمل — لا معنى له في صفقة ملغاة/مكتملة.
  let currentKey: ProgressMilestoneKey | null = null;
  if (!cancelled && !complete) {
    currentKey =
      PROGRESS_MILESTONE_KEYS.find((key) => flags[key].applicable && !flags[key].done) ?? null;
  }

  const milestones: DealProgressMilestone[] = PROGRESS_MILESTONE_KEYS.map((key) => ({
    key,
    labelKey: MILESTONE_LABELS[key],
    applicable: flags[key].applicable,
    done: flags[key].done,
    current: key === currentKey,
  }));

  const applicable = milestones.filter((m) => m.applicable);
  const doneCount = applicable.filter((m) => m.done).length;
  const totalCount = applicable.length;
  const remainingCount = Math.max(0, totalCount - doneCount);
  const percent = complete
    ? 100
    : totalCount === 0
      ? 0
      : Math.min(100, Math.max(0, Math.round((doneCount / totalCount) * 100)));

  const blockReasons = new Set<string>();
  if (cancelReq && cancelReq.status !== "executed") blockReasons.add("progress.block.cancelPending");
  if (deal.stage === "offer_rejected") blockReasons.add("progress.block.offerRejected");
  if (verification?.status === "rejected") blockReasons.add("progress.block.titleRejected");
  if (docs.some((d: any) => d?.status === "rejected")) blockReasons.add("progress.block.docRejected");
  if (depositTxn?.status === "rejected") blockReasons.add("progress.block.depositRejected");
  if (witnesses.some((w) => w.status === "rejected")) blockReasons.add("progress.block.witnessRejected");
  const blockReasonKeys = [...blockReasons];

  let status: DealProgressStatus;
  if (cancelled) status = "cancelled";
  else if (disputed) status = "disputed";
  else if (complete) status = "completed";
  else if (blockReasonKeys.length > 0) status = "blocked";
  else status = "in_progress";

  return {
    dealId: deal.id,
    status,
    milestones,
    doneCount,
    remainingCount,
    totalCount,
    percent,
    current: milestones.find((m) => m.current) ?? null,
    blockReasonKeys,
    complete,
  };
}
