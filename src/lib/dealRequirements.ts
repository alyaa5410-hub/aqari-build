import type {
  Deal,
  Listing,
  DealWitness,
  FinancialTransaction,
  PropertyVerification,
  DealCancellationRequest,
  LawyerAssignment,
  PlatformFees,
  PartyIdentitySlot,
} from "./types";

export type ReqStatus = "done" | "action" | "awaiting";

export type ReqDocState =
  | "none"
  | "stored"
  | "uploaded"
  | "needs_review"
  | "under_review"
  | "verified"
  | "rejected"
  | "pending";

export interface DealRequirement {
  key: string;
  labelKey: string;           // i18n
  owner: "buyer" | "seller" | "lawyer" | "staff" | "admin" | "any";
  /**
   * أطراف أخرى يسمح لها الخادم بإتمام نفس الخطوة بجانب `owner`.
   * مثال: توليد العقد النهائي يسمح به fn_guard_deal_stage للبائع أو
   * المحامي المعيَّن أو إدارة المنصة — وليس للبائع وحده كما كان معروضًا.
   */
  alsoOwners?: ("buyer" | "seller" | "lawyer" | "staff" | "admin")[];
  actionKey: string;          // i18n
  status: ReqStatus;
  docKind?: "title" | "authorization" | "contract" | "other" | "proof" | "receipt";
  docState?: ReqDocState;
  uploaderRole?: "owner" | "seller" | "lawyer" | "staff";
  reviewerRole?: "lawyer" | "verifier" | "staff";
  deadlineAt?: string | null;
  deadlineHoursRemaining?: number | null; // minutes approximation fine; hours is clearer
  overdue?: boolean;
  waitingOnKey?: string;      // i18n: ننتظر الطرف الآخر
  blocksNext?: boolean;
  nextActionHintKey?: string; // i18n
  meta?: Record<string, unknown>;
}

export interface DealRequirementContext {
  deal: Deal;
  listing?: Listing | null;
  assignment?: LawyerAssignment | null;
  fees?: PlatformFees | null;
  docs: any[];
  witnesses: DealWitness[];
  txns: FinancialTransaction[];
  verification?: PropertyVerification | null;
  cancelReq?: DealCancellationRequest | null;
  identitySlots: PartyIdentitySlot[];
  now: string;
}

const hoursDiff = (now: string, at: string): number => {
  const n = new Date(now).getTime();
  const a = new Date(at).getTime();
  if (Number.isNaN(n) || Number.isNaN(a)) return 0;
  return (a - n) / (1000 * 60 * 60);
};

export function resolveDealRequirements(ctx: DealRequirementContext): DealRequirement[] {
  const { deal, assignment, docs, witnesses, txns, verification, cancelReq, now } = ctx;
  const out: DealRequirement[] = [];
  const hasVerifiedTitle = verification?.status === "verified" || docs.some((d: any) => d.kind === "title" && d.status === "verified");
  const depositTxn = txns.find((t) => t.kind === "deposit" && t.direction === "in");
  const depositVerified = depositTxn && (depositTxn.status === "verified" || depositTxn.status === "approved_for_release");
  // شهادة الاستلام «جاهزة» فقط إذا اكتمل كله: صورة الإثبات + نص الإقرار +
  // **توقيع البائع** — مطابقًا لحارس contract_generated في الخادم.
  const sellerReceiptDone = Boolean(
    depositTxn &&
      depositTxn.sellerReceiptPath &&
      depositTxn.sellerAckAt &&
      (depositTxn.sellerAckSignature ?? "").trim()
  );

  if (cancelReq && cancelReq.status !== "executed") {
    const pending = cancelReq.status === "pending";
    // المعلّق: الطرف الآخر فقط يردّ (fn_deal_cancel_respond). المُتنازع عليه:
    // القرار للمنصة ولا إجراء مباشر لأي طرف (fn_deal_cancel_decide).
    const respondent: DealRequirement["owner"] =
      cancelReq.requestedBy === deal.buyerId
        ? "seller"
        : cancelReq.requestedBy === deal.sellerId
          ? "buyer"
          : "any";
    out.push({
      key: "cancel_request",
      labelKey: "dealreq.cancelBanner",
      owner: pending ? respondent : "admin",
      actionKey: "dealreq.cancelBannerAction",
      status: pending ? "action" : "awaiting",
      blocksNext: true,
      waitingOnKey: pending ? undefined : "dealreq.waitStaffDecision",
      meta: { status: cancelReq.status, requestedBy: cancelReq.requestedBy },
    });
  }

  switch (deal.stage) {
    case "browsing":
    case "interested":
      out.push({
        key: "request_viewing",
        labelKey: "dealreq.requestViewing",
        owner: "buyer",
        actionKey: "dealreq.requestViewingAction",
        status: deal.stage === "interested" ? "awaiting" : "action",
        blocksNext: true,
        waitingOnKey: deal.stage === "interested" ? "dealreq.waitSellerViewing" : undefined,
      });
      break;
    case "viewing_requested":
      out.push({
        key: "coordinate_viewing",
        labelKey: "dealreq.coordinateViewing",
        owner: "seller",
        actionKey: "dealreq.coordinateViewingAction",
        status: "action",
        blocksNext: true,
        waitingOnKey: "dealreq.waitViewingAgree",
      });
      break;
    case "offer_submitted":
      out.push({
        key: "respond_offer",
        labelKey: "dealreq.respondOffer",
        owner: "seller",
        actionKey: "dealreq.respondOfferAction",
        status: "action",
        blocksNext: true,
      });
      break;
    case "offer_rejected":
      out.push({
        key: "resubmit_offer",
        labelKey: "dealreq.resubmitOffer",
        owner: "buyer",
        actionKey: "dealreq.resubmitOfferAction",
        status: "action",
        blocksNext: true,
      });
      break;
    case "offer_accepted": {
      let deadlineAt: string | null = null;
      let hrem: number | null = null;
      let overdue = false;
      if (assignment?.status === "pending" && assignment.expiresAt) {
        deadlineAt = assignment.expiresAt;
        const hrs = hoursDiff(now, assignment.expiresAt);
        hrem = Math.max(0, hrs);
        overdue = hrs <= 0;
      } else if (assignment?.status === "accepted") {
        // المحامي مقبول — لا توجد مهلة حقيقية أخرى
      }
      out.push({
        key: "lawyer_assignment",
        labelKey: "dealreq.lawyerAssign",
        owner: assignment?.status === "pending" ? "lawyer" : "staff",
        // سياسة الإدخال الفعلية (lawyer_assignments_insert) تسمح للطرفين أو
        // الكادر بإنشاء التعيين؛ إخفاء الزر عن الطرفين كان يتركهم بلا مسار.
        alsoOwners: assignment?.status === "pending" ? undefined : ["buyer", "seller", "admin"],
        actionKey: assignment?.status === "pending" ? "dealreq.lawyerAssignAction" : "dealreq.lawyerAssignWait",
        status: assignment?.status === "accepted" ? "done" : "action",
        deadlineAt,
        deadlineHoursRemaining: hrem,
        overdue,
        blocksNext: true,
        waitingOnKey: assignment?.status === "pending" ? "dealreq.waitLawyerResp" : undefined,
      });
      if (!hasVerifiedTitle) {
        out.push({
          key: "title_verification",
          labelKey: "dealreq.titleVerify",
          owner: "lawyer",
          actionKey: "dealreq.titleVerifyAction",
          status: "action",
          docKind: "title",
          docState: verification?.status === "rejected" ? "rejected" : "pending",
          uploaderRole: "owner",
          reviewerRole: "lawyer",
          blocksNext: true,
          waitingOnKey: "dealreq.waitLawyerVerify",
        });
      } else {
        out.push({
          key: "title_verification",
          labelKey: "dealreq.titleVerify",
          owner: "lawyer",
          actionKey: "dealreq.titleVerified",
          status: "done",
          docKind: "title",
          docState: "verified",
          reviewerRole: "lawyer",
          blocksNext: false,
        });
      }
      if (!depositVerified) {
        // لا يُطالَب المشتري بالدفع قبل اعتماد توثيق العقار (يعكس حارس
        // fn_txn_create/fn_guard_deal_stage): يُعرض بند الدفع «بانتظار التوثيق»
        // بلا زر دفع، ويتحول إلى «مطلوب» بعد اعتماد المحامي.
        out.push({
          key: "pay_deposit",
          labelKey: "dealreq.payDeposit",
          owner: "buyer",
          actionKey: hasVerifiedTitle ? "dealreq.payDepositAction" : "dealreq.payDepositWaitDocs",
          status: hasVerifiedTitle ? "action" : "awaiting",
          blocksNext: true,
          waitingOnKey: hasVerifiedTitle ? "dealreq.waitBuyerDeposit" : "dealreq.waitDocsBeforeDeposit",
        });
      } else {
        out.push({
          key: "pay_deposit",
          labelKey: "dealreq.payDeposit",
          owner: "buyer",
          actionKey: "dealreq.depositPaid",
          status: "done",
          blocksNext: false,
        });
      }
      break;
    }
    case "deposit_paid": {
      if (!sellerReceiptDone) {
        out.push({
          key: "seller_receipt",
          labelKey: "dealreq.sellerReceipt",
          owner: "seller",
          actionKey: "dealreq.sellerReceiptAction",
          status: "action",
          docKind: "receipt",
          docState: "pending",
          uploaderRole: "seller",
          blocksNext: true,
        });
      } else {
        out.push({
          key: "seller_receipt",
          labelKey: "dealreq.sellerReceipt",
          owner: "seller",
          actionKey: "dealreq.sellerReceiptDone",
          status: "done",
          docKind: "receipt",
          docState: "verified",
          blocksNext: false,
        });
      }
      out.push({
        key: "generate_contract",
        labelKey: "dealreq.genContract",
        owner: "seller",
        // fn_guard_deal_stage يسمح بتوليد العقد النهائي للبائع أو المحامي
        // المعيَّن أو إدارة المنصة — إظهارها للبائع وحده جعل المحامي يراها
        // «في الانتظار» رغم أنه يستطيع تنفيذها فعليًا.
        alsoOwners: ["lawyer", "staff", "admin"],
        actionKey: "dealreq.genContractAction",
        status: sellerReceiptDone ? "action" : "awaiting",
        blocksNext: true,
        nextActionHintKey: "dealreq.nextAfterGen",
        waitingOnKey: sellerReceiptDone ? undefined : "dealreq.waitSellerReceipt",
      });
      break;
    }
    case "contract_generated": {
      const hasMeeting = deal.meetingHeld || Boolean(deal.meetingLink);
      const witnessOk = witnesses.filter((w) => w.presentAtMeeting).length >= 2;
      out.push({
        key: "meeting_prepare",
        labelKey: "dealreq.meeting",
        owner: "staff",
        actionKey: hasMeeting ? "dealreq.meetingDone" : "dealreq.meetingAction",
        status: hasMeeting ? "done" : "action",
        blocksNext: !hasMeeting,
      });
      const witnessInviteExpired = witnesses.some(
        (w) =>
          (w.status === "invited" || w.status === "identified") &&
          w.expiresAt !== undefined &&
          w.expiresAt !== null &&
          new Date(w.expiresAt).getTime() <= new Date(now).getTime()
      );
      out.push({
        key: "witness_invite",
        labelKey: "dealreq.witnessInvite",
        owner: "any",
        actionKey: witnesses.length >= 2 ? "dealreq.witnessInviteOk" : "dealreq.witnessInviteAction",
        status: witnesses.length >= 2 ? "done" : "action",
        overdue: witnesses.length >= 2 ? false : witnessInviteExpired,
        blocksNext: witnesses.length < 2,
        meta: { count: witnesses.length },
      });
      out.push({
        key: "witnesses_present",
        labelKey: "dealreq.witnesses",
        owner: "staff",
        actionKey: witnessOk ? "dealreq.witnessesOk" : "dealreq.witnessesAction",
        status: witnessOk ? "done" : "action",
        blocksNext: !witnessOk,
      });
      out.push({
        key: "sign_contract",
        labelKey: "dealreq.sign",
        owner: "any",
        actionKey: "dealreq.signAction",
        status: "action",
        blocksNext: true,
        nextActionHintKey: "dealreq.nextAfterSign",
      });
      break;
    }
    case "cancelled":
      out.push({
        key: "cancelled",
        labelKey: "dealreq.cancelled",
        owner: "any",
        actionKey: "dealreq.cancelledDone",
        status: "done",
        blocksNext: true,
        meta: { reason: deal.cancelReason },
      });
      break;
  }

  return out;
}