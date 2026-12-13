/**
 * dealTimeline.ts — السجل الزمني للصفقة.
 *
 * مصدر الحقيقة: جدول deal_events (append-only، يكتبه الخادم فقط) عند توفّره،
 * ويُستكمل بالحقائق المحفوظة فعلًا في الجداول القائمة (تعيين المحامي، عوامل
 * مالية، توثيق عقار، شهود، توقيعات، طلب إلغاء، اجتماع). لا يُخترع أي حدث
 * ولا أي زمن — الحقول بلا طابع زمني (رابط العقد، حضور الشاهد) لا تدخل السطر
 * الزمني إطلاقًا.
 *
 * لا علاقة له بانتقالات الحالة: آلة الحالات لا تُمسّ، والسجل قراءة فقط.
 */

import type {
  AuditEvent,
  ContractSignature,
  Deal,
  DealCancellationRequest,
  DealWitness,
  FinancialTransaction,
  LawyerAssignment,
  PropertyVerification,
} from "./types";

export interface DealTimelineItem {
  id: string;
  at: string;
  type: string;
  actorId: string | null;
  titleKey: string;
  bodyKey: string;
  meta?: Record<string, unknown>;
  /** مَن عليه التأخير إن كان العنصر مرتبطًا بمهلة منتهية (دور). */
  lateOwner?: "lawyer" | "seller" | "buyer" | "staff";
}

const TYPE_KEY: Record<string, { title: string; body: string }> = {
  stage_enter: { title: "timeline.stageEnter", body: "timeline.stageEnterBody" },
  stage_leave: { title: "timeline.stageLeave", body: "timeline.stageLeaveBody" },
  offer_submitted: { title: "timeline.offerSubmitted", body: "timeline.offerSubmittedBody" },
  offer_accepted: { title: "timeline.offerAccepted", body: "timeline.offerAcceptedBody" },
  offer_rejected: { title: "timeline.offerRejected", body: "timeline.offerRejectedBody" },
  deposit_paid: { title: "timeline.depositPaid", body: "timeline.depositPaidBody" },
  contract_generated: { title: "timeline.contractGenerated", body: "timeline.contractGeneratedBody" },
  cancelled: { title: "timeline.cancelled", body: "timeline.cancelledBody" },
  lawyer_assigned: { title: "timeline.lawyerAssigned", body: "timeline.lawyerAssignedBody" },
  lawyer_accepted: { title: "timeline.lawyerAccepted", body: "timeline.lawyerAcceptedBody" },
  lawyer_rejected: { title: "timeline.lawyerRejected", body: "timeline.lawyerRejectedBody" },
  lawyer_expired: { title: "timeline.lawyerExpired", body: "timeline.lawyerExpiredBody" },
  meeting_link_set: { title: "timeline.meetingLinkSet", body: "timeline.meetingLinkSetBody" },
  meeting_confirmed: { title: "timeline.meeting", body: "timeline.meetingBody" },
  witness_invited: { title: "timeline.witInvited", body: "timeline.witInvitedBody" },
  witness_present: { title: "timeline.witPresent", body: "timeline.witPresentBody" },
  contract_document_ref_set: { title: "timeline.docRefSet", body: "timeline.docRefSetBody" },
  dispute_opened: { title: "timeline.disputeOpened", body: "timeline.disputeOpenedBody" },
  dispute_resolved: { title: "timeline.disputeResolved", body: "timeline.disputeResolvedBody" },
  cancellation_requested: { title: "timeline.cancelReq", body: "timeline.cancelReqBody" },
  cancellation_responded: { title: "timeline.cancelResp", body: "timeline.cancelRespBody" },
  cancellation_decided: { title: "timeline.cancelDec", body: "timeline.cancelDecBody" },
  verification_submitted: { title: "timeline.verif", body: "timeline.verifBody" },
  transaction_proof_uploaded: { title: "timeline.txnProof", body: "timeline.txnProofBody" },
  seller_receipt_uploaded: { title: "timeline.sellerReceipt", body: "timeline.sellerReceiptBody" },
  transaction_verified: { title: "timeline.txnVerified", body: "timeline.txnVerifiedBody" },
  transaction_approved_release: { title: "timeline.txnApprovedRelease", body: "timeline.txnApprovedReleaseBody" },
  escrow_disbursed: { title: "timeline.escrow", body: "timeline.escrowBody" },
  note: { title: "timeline.note", body: "timeline.noteBody" },
};

/** مفاتيح خاصة تُشتق من حقائق الجداول لا من نوع في deal_events. */
const DERIVED_KEY: Record<string, { title: string; body: string }> = {
  deal_created: { title: "timeline.dealCreated", body: "timeline.dealCreatedBody" },
  verification_decided: { title: "timeline.verifDecided", body: "timeline.verifDecidedBody" },
  contract_signed: { title: "timeline.signature", body: "timeline.signatureBody" },
  late_reminder_lawyer: { title: "timeline.lateLawyer", body: "timeline.lateLawyerBody" },
  late_reminder_witness: { title: "timeline.lateWitness", body: "timeline.lateWitnessBody" },
};

export function mapDealEventsToTimeline(ev: AuditEvent[]): DealTimelineItem[] {
  return ev
    .slice()
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .map((e) => {
      const kind = typeof e.metadata?.kind === "string" ? (e.metadata.kind as string) : "";
      const sub = typeof e.metadata?.subtype === "string" ? (e.metadata.subtype as string) : "";
      // تذكيرات fn_deal_send_late_reminders تصل نوعها note مع subtype/kind خاص.
      const special = DERIVED_KEY[sub] ?? DERIVED_KEY[kind] ?? null;
      const k = special ?? TYPE_KEY[e.type] ?? { title: "timeline.generic", body: "timeline.genericBody" };
      const lateOwner =
        sub === "late_reminder_lawyer" || kind === "lawyer_assignment_overdue"
          ? "lawyer"
          : sub === "late_reminder_witness" || kind === "witness_invite_overdue"
            ? "staff"
            : undefined;
      return {
        id: e.id,
        at: e.createdAt,
        type: e.type,
        actorId: e.actorId,
        titleKey: k.title,
        bodyKey: k.body,
        meta: e.metadata,
        ...(lateOwner ? { lateOwner } : {}),
      };
    });
}

export interface DealTimelineContext {
  deal: Deal;
  assignment?: LawyerAssignment | null;
  txns?: FinancialTransaction[];
  verification?: PropertyVerification | null;
  witnesses?: DealWitness[];
  signatures?: ContractSignature[];
  cancelReq?: DealCancellationRequest | null;
  /** أحداث deal_events القادمة من الخادم (قد تكون [] — صفقات بلا تاريخ مسجَّل). */
  events?: AuditEvent[];
}

let seq = 0;
const derivedId = (prefix: string, at: string, extra: string): string =>
  `derived:${prefix}:${at}:${extra}:${(seq = (seq + 1) % 1_000_000)}`;

function derived(
  prefix: string,
  at: string | null | undefined,
  key: string,
  actorId: string | null,
  meta?: Record<string, unknown>,
  lateOwner?: DealTimelineItem["lateOwner"]
): DealTimelineItem | null {
  if (at == null || Number.isNaN(new Date(at).getTime())) return null;
  const k = DERIVED_KEY[key] ?? TYPE_KEY[key] ?? { title: "timeline.generic", body: "timeline.genericBody" };
  return {
    id: derivedId(prefix, at, JSON.stringify(meta ?? {})),
    at,
    type: key,
    actorId,
    titleKey: k.title,
    bodyKey: k.body,
    ...(meta ? { meta } : {}),
    ...(lateOwner ? { lateOwner } : {}),
  };
}

/**
 * السجل الزمني كاملًا: أحداث الخادم (إن وُجدت) + الحقائق المشتقّة من الجداول،
 * مرتّبة زمنيًا من الأقدم للأحدث مع منع التكرار.
 */
export function deriveDealTimeline(ctx: DealTimelineContext): DealTimelineItem[] {
  const { deal, assignment, txns = [], verification, witnesses = [], signatures = [], cancelReq, events = [] } = ctx;
  const items: DealTimelineItem[] = [];

  const push = (it: DealTimelineItem | null) => {
    if (it) items.push(it);
  };

  push(derived("created", deal.createdAt, "deal_created", null, { stage: deal.stage }));

  if (assignment) {
    push(derived("assign", assignment.assignedAt, "lawyer_assigned", assignment.lawyerId, { assignmentId: assignment.id }));
    if (assignment.status === "expired") {
      push(derived("expired", assignment.expiresAt, "lawyer_expired", assignment.lawyerId, { assignmentId: assignment.id }, "lawyer"));
    } else if (assignment.respondedAt) {
      const key = assignment.status === "accepted" ? "lawyer_accepted" : "lawyer_rejected";
      push(derived("respond", assignment.respondedAt, key, assignment.lawyerId, { assignmentId: assignment.id }));
    }
  }

  if (verification) {
    push(derived("verif", verification.createdAt, "verification_submitted", verification.lawyerId, { status: verification.status }));
    if (verification.status !== "pending" && verification.verifiedAt) {
      push(derived("verifDec", verification.verifiedAt, "verification_decided", verification.lawyerId, { status: verification.status }));
    }
  }

  for (const w of witnesses) {
    push(derived("wit", w.createdAt, "witness_invited", null, { witnessId: w.id, status: w.status }));
  }

  for (const t of txns) {
    if (t.verifiedAt) {
      push(derived("txnVer", t.verifiedAt, "transaction_verified", t.verifiedBy, { txnId: t.id, kind: t.kind }));
    }
    if (t.sellerAckAt) {
      push(derived("ack", t.sellerAckAt, "seller_receipt_uploaded", null, { txnId: t.id, kind: t.kind }));
    }
    if (t.approvedReleaseAt) {
      push(derived("appr", t.approvedReleaseAt, "transaction_approved_release", t.releasedBy, { txnId: t.id, kind: t.kind }));
    }
    if (t.releasedAt) {
      push(derived("rel", t.releasedAt, "escrow_disbursed", t.releasedBy, { txnId: t.id, kind: t.kind }));
    }
  }

  for (const s of signatures) {
    push(derived("sig", s.createdAt, "contract_signed", s.signerId, { role: s.role }));
  }

  if (deal.meetingHeldAt) {
    push(derived("meet", deal.meetingHeldAt, "meeting_confirmed", deal.meetingHeldBy ?? null, undefined));
  }

  if (cancelReq) {
    push(derived("cReq", cancelReq.createdAt, "cancellation_requested", cancelReq.requestedBy, { status: cancelReq.status }));
    if (cancelReq.respondedAt) {
      push(derived("cResp", cancelReq.respondedAt, "cancellation_responded", cancelReq.respondedBy, { status: cancelReq.status }));
    }
    if (cancelReq.decidedAt) {
      push(derived("cDec", cancelReq.decidedAt, "cancellation_decided", cancelReq.decidedBy, { outcome: cancelReq.outcome }));
    }
  }

  items.push(...mapDealEventsToTimeline(events));

  const seen = new Set<string>();
  return items
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
    .filter((it) => {
      const k = `${it.type}|${it.at}|${it.actorId ?? ""}|${JSON.stringify(it.meta ?? {})}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** عنصر «آخر تحديث على بيانات الصفقة» — يُستخدم لسطر «آخر تحديث» لا كحدث. */
export function lastUpdateAt(deal: Deal): string {
  return deal.updatedAt || deal.createdAt;
}
