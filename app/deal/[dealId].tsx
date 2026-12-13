import React, { useState, useCallback, useMemo } from "react";
import { View, Text, StyleSheet, Pressable, ScrollView, TextInput, RefreshControl, Image, Share } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getDataService } from "../../src/lib/dataService";
import { splitEscrowDisbursement, splitRentEscrowDisbursement } from "../../src/lib/escrowSplit";
import { rentSecurityAmount } from "../../src/lib/rentTerms";
import { currencyFullName, formatPrice } from "../../src/lib/format";
import { confirmAndRun, notifyAlert } from "../../src/lib/dialogs";
import { StageProgress } from "../../src/components/StageProgress";
import { DealFlowGuide } from "../../src/components/DealFlowGuide";
import { DealRequirementView } from "../../src/components/DealRequirementView";
import { FollowupPanel } from "../../src/components/FollowupPanel";
import { DealTimeline } from "../../src/components/DealTimeline";
import { guideRoleForDeal } from "../../src/lib/dealGuide";
import { resolveDealRequirements, type DealRequirement } from "../../src/lib/dealRequirements";
import { computeDealProgress } from "../../src/lib/dealProgress";
import { deriveDealTimeline } from "../../src/lib/dealTimeline";
import type { Deal, EscrowDisbursement, ExclusiveListingAgreement, LawyerAssignment, Listing, OfficeReview, Profile, PropertyCondition, PropertyDocument, DealWitness, DealCancellationRequest, DealCancelCause, PropertyVerification, FinancialTransaction, ContractSignature, AuditEvent } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { STAGE_ORDER } from "../../src/lib/gating";
import * as DocumentPicker from "expo-document-picker";
import { humanErrorMessage } from "../../src/components/humanError";

const STAGE_LABELS: Record<Deal["stage"], string> = {
  browsing: "deals.stage.browsing",
  interested: "deals.stage.interested",
  viewing_requested: "deals.stage.viewingRequested",
  offer_submitted: "deals.stage.offerSubmitted",
  offer_rejected: "deals.stage.offerRejected",
  offer_accepted: "deals.stage.offerAccepted",
  deposit_paid: "deals.stage.depositPaid",
  contract_generated: "deals.stage.contractGenerated",
  cancelled: "deals.stage.cancelled",
};

const ESCROW_LABELS: Record<NonNullable<Deal["escrowStatus"]>, string> = {
  none: "deals.escrow.none",
  hold: "deal.escrow.hold",
  disbursed: "deal.escrow.disbursed",
};

const CONDITION_LABELS: Record<PropertyCondition, string> = {
  excellent: "editlisting.condition.excellent",
  good: "editlisting.condition.good",
  needs_renovation: "editlisting.condition.needsRenovation",
  shell: "editlisting.condition.shell",
};

const WITNESS_STATUS: Record<DealWitness["status"], { key: string; color: string }> = {
  invited: { key: "witness.statusInvited", color: colors.onSurfaceVariant },
  identified: { key: "witness.statusIdentified", color: colors.onSurfaceVariant },
  signed: { key: "witness.statusSigned", color: colors.secondary },
  verified: { key: "witness.statusVerified", color: colors.secondary },
  rejected: { key: "witness.statusRejected", color: colors.error },
};

const BUYER_CANCEL_CAUSES: DealCancelCause[] = [
  "mutual_agreement",
  "seller_fault",
  "sale_impossible",
  "agreed_condition",
  "contract_void",
  "buyer_withdrawal",
];
const SELLER_CANCEL_CAUSES: DealCancelCause[] = [
  "mutual_agreement",
  "seller_fault",
  "sale_impossible",
  "contract_void",
  "buyer_default",
];
const CANCEL_CAUSE_LABELS: Record<DealCancelCause, string> = {
  mutual_agreement: "deal.cancelCause.mutualAgreement",
  seller_fault: "deal.cancelCause.sellerFault",
  sale_impossible: "deal.cancelCause.saleImpossible",
  agreed_condition: "deal.cancelCause.agreedCondition",
  contract_void: "deal.cancelCause.contractVoid",
  buyer_withdrawal: "deal.cancelCause.buyerWithdrawal",
  buyer_default: "deal.cancelCause.buyerDefault",
};

export default function DealDetailScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [deal, setDeal] = useState<Deal | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [agreement, setAgreement] = useState<ExclusiveListingAgreement | null>(null);
  const [lawyer, setLawyer] = useState<LawyerAssignment | null>(null);
  const [lawyerName, setLawyerName] = useState<string | null>(null);
  const [disbursement, setDisbursement] = useState<EscrowDisbursement | null>(null);
  const [review, setReview] = useState<OfficeReview | null>(null);
  const [docs, setDocs] = useState<PropertyDocument[]>([]);
  const [witnesses, setWitnesses] = useState<DealWitness[]>([]);
  const [witName, setWitName] = useState("");
  const [witNationality, setWitNationality] = useState("");
  const [witId, setWitId] = useState("");
  const [witIdType, setWitIdType] = useState<"national" | "passport">("national");
  const [witBusy, setWitBusy] = useState(false);
  // per-witness action guard (markPresent / verifyWitness) — prevents double-fire
  const [witBusyId, setWitBusyId] = useState<string | null>(null);
  const [witDocFront, setWitDocFront] = useState<{ uri: string; mime?: string } | null>(null);
  const [witDocBack, setWitDocBack] = useState<{ uri: string; mime?: string } | null>(null);
  const [pickingWitDoc, setPickingWitDoc] = useState<"front" | "back" | null>(null);
  const [staffRoles, setStaffRoles] = useState<string[]>([]);
  const [staffServices, setStaffServices] = useState<string[]>([]);
  const [docRef, setDocRef] = useState("");
  const [payingOut, setPayingOut] = useState(false);
  const [offerBusy, setOfferBusy] = useState(false);
  const [savingRef, setSavingRef] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelCause, setCancelCause] = useState<DealCancelCause | null>(null);
  const [cancelRequest, setCancelRequest] = useState<DealCancellationRequest | null>(null);
  const [verification, setVerification] = useState<PropertyVerification | null>(null);
  const [txns, setTxns] = useState<FinancialTransaction[]>([]);
  const [signatures, setSignatures] = useState<ContractSignature[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [dealEvents, setDealEvents] = useState<AuditEvent[]>([]);
  const [respondBusy, setRespondBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (asRefresh = false): Promise<DealRequirement[] | null> => {
      if (dealId == null) return null;
      if (asRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const [d, p] = await Promise.all([svc.getDeal(dealId), svc.getProfile(svc.currentUserId)]);
        if (d == null) {
          setError(t("deal.notFound"));
          setLoading(false);
          setRefreshing(false);
          return null;
        }
        // بوابة المشاركة قبل جلب بقية البيانات أو إرسال أي تذكير: غريب لا
        // يحرّك آثارًا جانبية ولا تُجلب بيانات الصفقة إلى جهازه أصلًا.
        const foundLawyer = await svc.getLawyerAssignment(d.id);
        if (!isParticipant(d, p ?? null, svc.currentUserId) && foundLawyer?.lawyerId !== svc.currentUserId) {
          setError(t("deal.notFound"));
          setLoading(false);
          setRefreshing(false);
          return null;
        }
        setError(null);
        const [
          foundListing,
          foundAgreement,
          foundDis,
          foundReview,
          foundDocs,
          foundWitnesses,
          foundTxns,
          foundVerification,
          foundCancel,
          foundConversation,
        ] = await Promise.all([
          svc.getListing(d.listingId),
          svc.getExclusiveAgreement(d.listingId),
          svc.getEscrowDisbursement(d.id),
          svc.getOfficeReviewForDeal(d.id),
          svc.myViewableDocuments().then((all) => all.filter((doc) => doc.listingId === d.listingId)),
          svc.listDealWitnesses(d.id).catch(() => []),
          svc.listTransactionsForDeal(d.id).catch(() => []),
          svc.getLatestPropertyVerification(d.listingId).catch(() => null),
          svc.getOpenCancellationRequest(d.id).catch(() => null),
          svc.getConversationForDeal(d.id).catch(() => null),
        ]);
        setDeal(d);
        setProfile(p);
        setListing(foundListing);
        setAgreement(foundAgreement);
        setLawyer(foundLawyer);
        setLawyerName(foundLawyer ? (await svc.getProfile(foundLawyer.lawyerId))?.fullName ?? null : null);
        setDisbursement(foundDis);
        setReview(foundReview);
        setDocs(foundDocs);
        setWitnesses(foundWitnesses);
        setTxns(foundTxns);
        setVerification(foundVerification);
        setCancelRequest(foundCancel);
        setConversationId(foundConversation?.id ?? null);
        setDocRef(d.contractDocumentRef ?? "");
        svc.myStaffRoles().then(setStaffRoles).catch(() => setStaffRoles([]));
        svc.myStaffServices().then(setStaffServices).catch(() => setStaffServices([]));
        svc.listContractSignatures(d.id).then(setSignatures).catch(() => setSignatures([]));
        svc.listDealEvents(d.id).then(setDealEvents).catch(() => setDealEvents([]));
        // اكتساح كسول واحد عند فتح الشاشة: يرسل ما يستحق التأخير فقط (مهلة محامية ٧٢ ساعة
        // أو دعوة شاهد ٧ أيام) ويسجّل كل تذكير في deal_events — بلا cron.
        svc.sendDealLateReminders(d.id)
          .then((r) => {
            if (r.sent > 0) svc.listDealEvents(d.id).then(setDealEvents).catch(() => undefined);
          })
          .catch(() => undefined);
        const freshRequirements = resolveDealRequirements({
          deal: d,
          listing: foundListing,
          assignment: foundLawyer,
          docs: foundDocs,
          witnesses: foundWitnesses,
          txns: foundTxns,
          verification: foundVerification,
          cancelReq: foundCancel,
          identitySlots: [],
      signatures,
          now: new Date().toISOString(),
        });
        setLoading(false);
        setRefreshing(false);
        return freshRequirements;
      } catch (e) {
        setLoading(false);
        setRefreshing(false);
        setError(humanErrorMessage(e, t, t("deal.loadFail")));
        return null;
      }
    },
    [dealId, t]
  );

  // إعادة الجلب عند كل عودة إلى الشاشة (بعد تنفيذ خطوة في شاشة أخرى) حتى
  // يتحدّث التقدّم والخطوة القادمة فورًا بدل الاعتماد على إعادة التشغيل.
  useFocusEffect(
    useCallback(() => {
      load(true).catch(() => undefined);
    }, [load])
  );

  const pickWitDoc = async (side: "front" | "back") => {
    setPickingWitDoc(side);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["image/*", "application/pdf"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      const lower = (asset.name ?? asset.uri).toLowerCase();
      const mime = asset.mimeType ?? (lower.endsWith(".pdf") ? "application/pdf" : lower.endsWith(".png") ? "image/png" : "image/jpeg");
      if (side === "front") setWitDocFront({ uri: asset.uri, mime });
      else setWitDocBack({ uri: asset.uri, mime });
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("witness.inviteDocFront") }), humanErrorMessage(e, t, t("witness.pickFail")));
    } finally {
      setPickingWitDoc(null);
    }
  };

  const inviteWitness = async () => {
    if (!deal || !witName.trim() || !witId.trim()) {
      notifyAlert(t("witness.fieldsRequired"), t("witness.fieldsRequiredMsg"));
      return;
    }
    if (!witDocFront || !witDocBack) {
      notifyAlert(t("witness.docsRequired"), t("witness.docsRequiredMsg"));
      return;
    }
    setWitBusy(true);
    try {
      const created = await svc.inviteDealWitness(deal.id, {
        fullName: witName,
        nationality: witNationality || undefined,
        idNumber: witId,
        idType: witIdType,
        photos: { front: witDocFront, back: witDocBack },
      });
      setWitName("");
      setWitNationality("");
      setWitId("");
      setWitDocFront(null);
      setWitDocBack(null);
      await svc.listDealWitnesses(deal.id).then(setWitnesses).catch(() => {});
      Share.share({ message: created.inviteUrl }).catch(() => undefined);
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("witness.inviteButton") }), humanErrorMessage(e, t, t("witness.inviteFail")));
    } finally {
      setWitBusy(false);
    }
  };

  const removeWitness = (witness: DealWitness) => {
    if (!deal) return;
    confirmAndRun(t("witness.removeTitle"), t("witness.removeMsg"), t("witness.removeConfirm"), async () => {
      try {
        await svc.removeDealWitness(witness.id);
        await svc.listDealWitnesses(deal.id).then(setWitnesses).catch(() => {});
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("witness.removeConfirm") }), humanErrorMessage(e, t, t("witness.removeFail")));
      }
    });
  };

  const verifyWitness = async (witness: DealWitness) => {
    if (!deal) return;
    // per-row guard: a double tap used to fire two verify RPCs
    if (witBusyId === witness.id) return;
    setWitBusyId(witness.id);
    try {
      await svc.verifyDealWitness(witness.id);
      await svc.listDealWitnesses(deal.id).then(setWitnesses).catch(() => {});
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("witness.verifyButton") }), humanErrorMessage(e, t, t("witness.verifyFail")));
    } finally {
      setWitBusyId(null);
    }
  };

  const markPresent = async (witness: DealWitness) => {
    if (!deal) return;
    if (witBusyId === witness.id) return;
    setWitBusyId(witness.id);
    try {
      await svc.markWitnessPresent(witness.id);
      await svc.listDealWitnesses(deal.id).then(setWitnesses).catch(() => {});
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("meeting.markPresent") }), humanErrorMessage(e, t, t("meeting.markPresentFail")));
    } finally {
      setWitBusyId(null);
    }
  };

  const canView = !error && deal != null;
  const guideRole = canView
    ? guideRoleForDeal({
        deal,
        currentUserId: svc.currentUserId,
        isAdmin: Boolean(profile?.isAdmin),
        staffRoles,
        assignedLawyerId: lawyer?.lawyerId ?? null,
      })
    : null;

  const buyerDepositHeld = useMemo(() => {
    const verifiedSum = (kind: string) =>
      txns
        .filter(
          (t2) =>
            t2.kind === kind &&
            t2.direction === "in" &&
            !t2.isVoid &&
            (t2.status === "verified" || t2.status === "approved_for_release")
        )
        .reduce((sum, t2) => sum + (t2.amount ?? 0), 0);
    if (deal?.dealType === "rent") {
      const monthly = deal.offerAmount ?? 0;
      return (deal.depositMonths ?? 0) > 0
        ? verifiedSum("rent_security_deposit") >= rentSecurityAmount(monthly, deal.depositMonths)
        : verifiedSum("rent_advance") >= monthly && monthly > 0;
    }
    return verifiedSum("deposit") > 0;
  }, [deal?.dealType, deal?.offerAmount, deal?.depositMonths, txns]);

  const requirements = useMemo(() => {
    if (!canView || deal == null) return [];
    return resolveDealRequirements({
      deal,
      listing,
      assignment: lawyer,
      docs,
      witnesses,
      txns,
      verification,
      cancelReq: cancelRequest,
      identitySlots: [],
      signatures,
      now: new Date().toISOString(),
    });
  }, [canView, deal, listing, lawyer, docs, witnesses, txns, verification, cancelRequest, signatures]);

  const progress = useMemo(() => {
    if (deal == null) return null;
    return computeDealProgress({
      deal,
      assignment: lawyer,
      verification,
      docs,
      txns,
      witnesses,
      signatures,
      cancelReq: cancelRequest,
    });
  }, [deal, lawyer, verification, docs, txns, witnesses, signatures, cancelRequest]);

  const timelineItems = useMemo(() => {
    if (!canView || deal == null) return [];
    return deriveDealTimeline({
      deal,
      assignment: lawyer,
      txns,
      verification,
      witnesses,
      signatures,
      cancelReq: cancelRequest,
      events: dealEvents,
    });
  }, [canView, deal, lawyer, txns, verification, witnesses, signatures, cancelRequest, dealEvents]);

  // أحداث خارج خط الصفقة (شك قائم / استرداد قيد التنفيذ) — لا تُخلط بمتطلبات المراحل.
  const outOfLineKeys = useMemo(() => {
    if (!canView || deal == null) return [];
    const keys: string[] = [];
    if (deal.disputeReason && !deal.disputeResolvedAt) keys.push("pays.disputedNotice");
    if (txns.some((t) => t.status === "refund_pending" || t.status === "forfeit_pending")) keys.push("admin.txnStatus.refund_pending");
    return keys;
  }, [canView, deal, txns]);

  const isAssignedLawyer = canView && lawyer?.lawyerId === svc.currentUserId;
  const isParticipantFlag = canView && (isParticipant(deal, profile, svc.currentUserId) || isAssignedLawyer);
  const isSeller = canView && deal.sellerId === svc.currentUserId;
  const isAdmin = Boolean(profile?.isAdmin);
  // شهود الاجتماع يُثبّتهم صاحب خدمة 'meetings' فقط (fn_witness_mark_present).
  const isOperator = isAdmin || staffServices.includes("meetings");
  const isParty = canView && (deal.buyerId === svc.currentUserId || deal.sellerId === svc.currentUserId);
  const canPayout = canView && deal.escrowStatus === "hold" && deal.stage === "contract_generated" && (isAdmin || staffServices.includes("financial"));
  // مرجع العقد يُكتب بتحديث مباشر على deals؛ سياسة RLS تسمح للطرفين فقط
  // (deals_update_participant)، فلا يُعرض للمحامي/الكادر (سيُرفض خادميًا).
  const canSetRef = isParty && deal.stage === "contract_generated" && deal.escrowStatus !== "disbursed";
  // إلغاء الصفقة: الطرفان فقط (fn_deal_cancel_request يرفض غير الطرف) — الكادر
  // يحسم النزاع عبر fn_deal_cancel_decide لا يطلب الإلغاء.
  const canCancel = isParty && deal.stage !== "cancelled" && deal.escrowStatus !== "disbursed";
  // إدارة الشهود (إضافة/إزالة): الطرفان أو الكادر (fn_may_manage_witnesses) —
  // المحامي المعيَّن ليس ضمنهم، فلا يُعرض له نموذج يفشل خادميًا.
  const isStaff = isAdmin || staffRoles.length > 0;
  const canManageWitnesses = isParty || isStaff;

  // بوابة الصك (fn_guard_deal_deed الخادمية): البيع الجاد لا يُفتح مال المشتري
  // بلا صك 'title' موثّق أو إعلان has_deed برقم صك — هذه عاكسة للواجهة فقط.
  const hasVerifiedTitle = docs.some((doc) => doc.kind === "title" && doc.status === "verified");
  // أول وثيقة صك لعرضها مباشرة من زر «توثيق العقار» في لوحة المتابعة.
  const titleDoc =
    docs.find((doc) => doc.kind === "title" && doc.status !== "rejected") ??
    docs.find((doc) => doc.kind === "title") ??
    null;
  const deedGateRelevant =
    canView && listing?.purpose === "sale" && (deal.stage === "offer_accepted" || deal.stage === "deposit_paid");
  const deedGateOpen = listing ? hasVerifiedTitle || listing.deedStatus === "has_deed" : false;

  const preview =
    canView && deal.escrowStatus === "hold" && deal.offerAmount != null
      ? deal.dealType === "rent"
        ? splitRentEscrowDisbursement({
            monthlyRent: deal.offerAmount,
            depositMonths: deal.depositMonths ?? 0,
            commissionPercent: agreement?.commissionPercent ?? 0,
            lawyerFeePercent: lawyer?.feePercent ?? 0,
          })
        : splitEscrowDisbursement({
            salePrice: deal.offerAmount,
            commissionPercent: agreement?.commissionPercent ?? 0,
            lawyerFeePercent: lawyer?.feePercent ?? 0,
          })
      : null;

  const priceDiff =
    canView && listing && deal.offerAmount != null
      ? (() => {
          const diff = deal.offerAmount - listing.price;
          const percent = listing.price > 0 ? (Math.abs(diff) / listing.price) * 100 : 0;
          const amount = Math.abs(diff).toLocaleString("en-US");
          const pct = percent.toFixed(1);
          if (diff === 0) return t("deal.priceDiffEqual");
          return diff < 0
            ? t("deal.priceDiffBelow", { amount, percent: pct })
            : t("deal.priceDiffAbove", { amount, percent: pct });
        })()
      : null;

  const doPayout = () => {
    if (!deal) return;
    confirmAndRun(t("deal.openPayout"), t("deal.payoutConfirmMsg"), t("deal.distribute"), async () => {
      setPayingOut(true);
      try {
        const rec = await svc.payoutEscrow(deal.id);
        setDisbursement(rec);
        const updated = await svc.getDeal(deal.id);
        if (updated) setDeal(updated);
        notifyAlert(t("common.opDone", { action: t("deal.distribute") }), t("deal.payoutDoneMsg"));
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("deal.distribute") }), humanErrorMessage(e, t, t("deal.tryAgain")));
      } finally {
        setPayingOut(false);
      }
    });
  };

  const saveDocRef = async () => {
    if (!deal || !docRef.trim()) {
      notifyAlert(t("deal.docRefRequiredTitle"), t("deal.docRefRequiredMsg"));
      return;
    }
    setSavingRef(true);
    try {
      const updated = await svc.setContractDocumentRef(deal.id, docRef);
      setDeal(updated);
      notifyAlert(t("common.opDone", { action: t("deal.saveDocRef") }), t("deal.saveRefDoneMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("deal.saveDocRef") }), humanErrorMessage(e, t, t("deal.tryAgain")));
    } finally {
      setSavingRef(false);
    }
  };

  const doCancel = () => {
    if (!deal) return;
    if (!cancelReason.trim()) {
      notifyAlert(t("deal.cancelReasonRequiredTitle"), t("deal.cancelReasonRequiredMsg"));
      return;
    }
    if (!cancelCause) {
      notifyAlert(t("deal.cancelCauseRequiredTitle"), t("deal.cancelCauseRequiredMsg"));
      return;
    }
    confirmAndRun(t("deal.cancelDealTitle"), t("deal.cancelDealConfirmMsg"), t("deal.cancelDealButton"), async () => {
      setCancelling(true);
      try {
        await svc.requestDealCancellation(deal.id, cancelCause, cancelReason.trim());
        const [updated, req] = await Promise.all([svc.getDeal(deal.id), svc.getOpenCancellationRequest(deal.id)]);
        if (updated) setDeal(updated);
        setCancelRequest(req);
        notifyAlert(
          t("common.opDone", { action: t("deal.cancelDealButton") }),
          updated?.stage === "cancelled" ? t("deal.cancelDealDoneMsg") : t("deal.cancelRequestPendingMsg")
        );
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("deal.cancelDealButton") }), humanErrorMessage(e, t, t("deal.tryAgain")));
      } finally {
        setCancelling(false);
      }
    });
  };

  const doRespondCancel = (accept: boolean) => {
    if (!cancelRequest) return;
    confirmAndRun(
      accept ? t("deal.cancelAcceptTitle") : t("deal.cancelContestTitle"),
      accept ? t("deal.cancelAcceptConfirmMsg") : t("deal.cancelContestConfirmMsg"),
      accept ? t("deal.cancelAcceptButton") : t("deal.cancelContestButton"),
      async () => {
        setRespondBusy(true);
        try {
          await svc.respondToCancellationRequest(cancelRequest.id, accept);
          const [updated, req] = await Promise.all([svc.getDeal(deal!.id), svc.getOpenCancellationRequest(deal!.id)]);
          if (updated) setDeal(updated);
          setCancelRequest(req);
        } catch (e) {
          notifyAlert(t("common.opFail", { action: t("deal.cancelDealButton") }), humanErrorMessage(e, t, t("deal.tryAgain")));
        } finally {
          setRespondBusy(false);
        }
      }
    );
  };

  // قرار نزاع الإلغاء (refund/forfeit) لدور 'verifier' فقط (fn_cancel_decide*).
  const isStaffMember = isAdmin || staffRoles.includes("verifier");

  const doStaffDecide = (outcome: "refund" | "forfeit") => {
    if (!cancelRequest) return;
    confirmAndRun(t("deal.cancelDecideTitle"), t("deal.cancelDecideConfirmMsg"), t("deal.cancelDecideButton"), async () => {
      setRespondBusy(true);
      try {
        await svc.decideCancellationRequest(cancelRequest.id, outcome);
        const [updated, req] = await Promise.all([svc.getDeal(deal!.id), svc.getOpenCancellationRequest(deal!.id)]);
        if (updated) setDeal(updated);
        setCancelRequest(req);
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("deal.cancelDealButton") }), humanErrorMessage(e, t, t("deal.tryAgain")));
      } finally {
        setRespondBusy(false);
      }
    });
  };

  // قبول/رفض العرض من شاشة الصفقة مباشرة (كان متاحًا في الشات فقط، فلا
  // يجد البائع الذي وصلته نافذة «عرض جديد» مسارًا فوريًا للرد عليه).
  const doAcceptOffer = () => {
    if (!deal || offerBusy) return;
    confirmAndRun(
      t("ux.acceptOfferConfirmTitle"),
      t("ux.acceptOfferConfirmMsg", { amount: deal.offerAmount != null ? formatPrice(deal.offerAmount, listing?.currency ?? "USD") : "—" }),
      t("chat.acceptOffer"),
      () => void runAcceptOffer()
    );
  };

  const runAcceptOffer = async () => {
    if (!deal) return;
    setOfferBusy(true);
    try {
      const updated = await svc.advanceDealStage(deal.id, "offer_accepted");
      setDeal(updated);
      notifyAlert(t("chat.acceptOfferDone"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("chat.acceptOffer") }), humanErrorMessage(e, t, t("profile.tryAgain")));
    } finally {
      setOfferBusy(false);
    }
  };

  const doRejectOffer = () => {
    if (!deal || offerBusy) return;
    confirmAndRun(t("ux.rejectOfferConfirmTitle"), t("ux.rejectOfferConfirmMsg"), t("chat.rejectOffer"), () => void runRejectOffer());
  };

  const runRejectOffer = async () => {
    if (!deal) return;
    setOfferBusy(true);
    try {
      const updated = await svc.advanceDealStage(deal.id, "offer_rejected");
      setDeal(updated);
      notifyAlert(t("chat.rejectOfferDone"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("chat.rejectOffer") }), humanErrorMessage(e, t, t("profile.tryAgain")));
    } finally {
      setOfferBusy(false);
    }
  };

  // انتقال deposit_paid يشترطه حارس الخادم على المشتري مع وجود عربون محفوظ
  // (fn_guard_deal_stage: wrong_role + deposit_funds_missing)، وبلا زر تأكيد
  // يبقى المشتري عالقًا عند offer_accepted رغم اعتماد المشغّل للعربون.
  const doConfirmDeposit = async () => {
    if (!deal) return;
    setOfferBusy(true);
    try {
      const updated = await svc.advanceDealStage(deal.id, "deposit_paid");
      setDeal(updated);
      notifyAlert(t("pays.confirmDepositDone"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("pays.confirmDepositButton") }), humanErrorMessage(e, t, t("profile.tryAgain")));
    } finally {
      setOfferBusy(false);
    }
  };

  const MoneyRow = ({ label, value, highlight = false, t }: { label: string; value: number; highlight?: boolean; t: (key: string, vars?: Record<string, string | number>) => string }) => {
    const currencyLabel = currencyFullName(listing?.currency ?? "USD", isArabic ? "ar" : "en");
    return (
      <View style={styles.moneyRow}>
        <Text style={[styles.moneyValue, highlight && styles.moneyHighlight]}>
          {value.toLocaleString("en-US")} {currencyLabel}
        </Text>
        <Text style={styles.moneyLabel}>{label}</Text>
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.screen}>
        <Text style={styles.empty}>{t("deals.loading")}</Text>
      </View>
    );
  }

  if (error || !deal) {
    return (
      <View style={styles.screen}>
        <Ionicons name="lock-closed-outline" size={32} color={colors.onSurfaceVariant} />
        <Text style={styles.empty}>{error || t("deal.unavailable")}</Text>
        <Pressable style={styles.secondaryButton} onPress={() => load()} accessibilityRole="button">
          <Text style={styles.secondaryButtonText}>{t("profile.tryAgain")}</Text>
        </Pressable>
        <Pressable style={styles.secondaryButton} onPress={() => router.back()} accessibilityRole="button">
          <Text style={styles.secondaryButtonText}>{t("common.back")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
        contentContainerStyle={styles.content}
      >
        <Text style={styles.header}>{listing?.title || t("deal.detailTitle")}</Text>

        {/* دليل الصفقات الحي — المطلوب من المستخدم الآن حسب دوره الفعلي في هذه الصفقة. */}
        {guideRole && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("dealguide.title")}</Text>
            <DealFlowGuide deal={deal} role={guideRole} variant="compact" titleVerified={hasVerifiedTitle} depositHeld={buyerDepositHeld} onOpenFull={() => router.push("/deal-guide")} />
          </View>
        )}

        {/* متابعة وتنفيذ (AQ-028): الخطوة القادمة + زر إجراء مباشر + تذكير الطرف الآخر. */}
        {guideRole && (
          <View style={styles.card}>
            <FollowupPanel
              deal={deal}
              role={guideRole}
              requirements={requirements}
              progress={progress}
              listingId={deal.listingId}
              titleDocId={titleDoc?.id ?? null}
              assignedLawyerId={lawyer?.lawyerId ?? null}
              assignmentStatus={lawyer?.status ?? null}
              conversationId={conversationId}
              currentUserId={svc.currentUserId}
              staffServices={staffServices}
              refreshRequirements={() => load(true)}
            />
          </View>
        )}


        {listing && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("deal.propertyTitle")}</Text>
            {listing.coverImage || listing.images[0] ? (
              <Image source={{ uri: listing.coverImage ?? listing.images[0] }} style={styles.propertyImage} />
            ) : null}
            <View style={styles.propertyHead}>
              <Text style={styles.amount}>{formatPrice(listing.price, listing.currency)}</Text>
              <Text style={styles.propertyType}>
                {t(`type.${listing.propertyType}`)} ·{" "}
                {listing.purpose === "sale" ? t("type.forSale") : t("type.forRent")}
              </Text>
            </View>
            <Text style={styles.hint}>
              {t("listing.locationSubtitle", { city: listing.city, district: listing.district })}
            </Text>
            <View style={styles.factRow}>
              <Text style={styles.fact}>{t("card.rooms", { n: listing.bedrooms })}</Text>
              <Text style={styles.fact}>{t("card.baths", { n: listing.bathrooms })}</Text>
              <Text style={styles.fact}>{t("listing.area", { n: listing.areaSqm })}</Text>
            </View>
            <Text style={styles.hint}>{t(CONDITION_LABELS[listing.condition])}</Text>
            <Pressable style={styles.secondaryButton} onPress={() => router.push(`/listing/${listing.id}`)}>
              <Text style={styles.secondaryButtonText}>{t("deal.viewListing")}</Text>
            </Pressable>
          </View>
        )}

        {listing && deal.offerAmount != null && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("deal.priceCompareTitle")}</Text>
            <View style={styles.moneyRow}>
              <Text style={styles.moneyValue}>{formatPrice(listing.price, listing.currency)}</Text>
              <Text style={styles.moneyLabel}>{t("deal.listingPrice")}</Text>
            </View>
            <View style={styles.moneyRow}>
              <Text style={[styles.moneyValue, styles.moneyHighlight]}>
                {formatPrice(deal.offerAmount, listing.currency)}
              </Text>
              <Text style={styles.moneyLabel}>{t("deal.offerAmount")}</Text>
            </View>
            {priceDiff ? <Text style={styles.hint}>{priceDiff}</Text> : null}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("deal.stagesTitle")}</Text>
          <StageProgress stage={deal.stage} />
          <Text style={styles.stageLabel}>{t("deal.currentStage", { stage: t(STAGE_LABELS[deal.stage]) })}</Text>
          {deal.offerAmount != null && (
            <Text style={styles.amount}>
              {`${deal.offerAmount.toLocaleString("en-US")} ${currencyFullName(listing?.currency ?? "USD", isArabic ? "ar" : "en")}`}
            </Text>
          )}
          {deal.stage === "offer_submitted" && isSeller && (
            <View style={styles.offerActions}>
              <Pressable style={styles.primaryButton} onPress={doAcceptOffer} disabled={offerBusy}>
                <Text style={styles.primaryButtonText}>{t("chat.acceptOffer")}</Text>
              </Pressable>
              <Pressable style={styles.dangerButton} onPress={doRejectOffer} disabled={offerBusy}>
                <Text style={styles.dangerButtonText}>{t("chat.rejectOffer")}</Text>
              </Pressable>
            </View>
          )}
          {deal.stage === "offer_accepted" && deal.buyerId === svc.currentUserId && buyerDepositHeld && (
            <View style={styles.offerActions}>
              <Pressable style={styles.primaryButton} onPress={doConfirmDeposit} disabled={offerBusy}>
                <Text style={styles.primaryButtonText}>{offerBusy ? t("deal.saving") : t("pays.confirmDepositButton")}</Text>
              </Pressable>
            </View>
          )}
        </View>

        {/* طبقة المتطلبات: مَن يفعل ماذا، وما يمنع انتقال الصفقة — مبنية على منطق الخادم والمهل الحقيقية. */}
        {guideRole && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("dealreq.groupMine")}</Text>
            <DealRequirementView requirements={requirements} role={guideRole} deal={deal} outOfLineKeys={outOfLineKeys} />
          </View>
        )}

        {/* السجل الزمني: ما حدث ومتى ومَن — من deal_events وما يمكن قراءته فعلًا. */}
        {guideRole && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("timeline.title")}</Text>
            <DealTimeline
              items={timelineItems}
              role={guideRole}
              actors={{ buyerId: deal.buyerId, sellerId: deal.sellerId, lawyerId: lawyer?.lawyerId ?? null, meId: svc.currentUserId }}
            />
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("deal.escrowTitle")}</Text>
          <Text style={styles.escrowStatus}>{t(ESCROW_LABELS[deal.escrowStatus ?? "none"])}</Text>

          {disbursement ? (
            <>
              <MoneyRow t={t} label={t("deal.salePrice")} value={disbursement.salePrice} />
              <MoneyRow t={t} label={t("deal.commissionPlatform")} value={disbursement.commissionAmount} />
              <MoneyRow t={t} label={t("deal.lawyerFees")} value={disbursement.lawyerFeeAmount} />
              <MoneyRow t={t} label={t("deal.sellerNet")} value={disbursement.sellerNetAmount} highlight />
            </>
          ) : preview ? (
            <>
              <MoneyRow t={t} label={t("deal.commission")} value={preview.commissionAmount} />
              <MoneyRow t={t} label={t("deal.lawyerFees")} value={preview.lawyerFeeAmount} />
              <MoneyRow t={t} label={t("deal.sellerNet")} value={preview.sellerNetAmount} highlight />
              <Text style={styles.hint}>{t("deal.precomputeHint")}</Text>
              {canPayout && (
                <Pressable style={styles.primaryButton} onPress={doPayout} disabled={payingOut}>
                  <Text style={styles.primaryButtonText}>{payingOut ? t("deal.payingOut") : t("deal.openPayout")}</Text>
                </Pressable>
              )}
            </>
          ) : (
            <Text style={styles.hint}>{t("deal.escrowHoldHint")}</Text>
          )}
          <Pressable style={styles.secondaryButton} onPress={() => router.push(`/deal/payments/${deal.id}`)}>
            <Text style={styles.secondaryButtonText}>{t("deal.openPaymentsScreen")}</Text>
          </Pressable>
        </View>

        {deal.stage === "cancelled" ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("deals.stage.cancelled")}</Text>
            <Text style={styles.hint}>{t("deal.cancelledNotice")}</Text>
            {deal.cancelReason != null ? <Text style={styles.hint}>{t("deal.cancelReasonLabel")} «{deal.cancelReason}»</Text> : null}
          </View>
        ) : cancelRequest ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("deal.cancelRequestTitle")}</Text>
            <Text style={styles.hint}>{t(CANCEL_CAUSE_LABELS[cancelRequest.cause])} — «{cancelRequest.reason}»</Text>
            {cancelRequest.requestedBy === svc.currentUserId ? (
              <Text style={styles.hint}>
                {cancelRequest.status === "contested" ? t("deal.cancelWaitingStaff") : t("deal.cancelWaitingOtherParty")}
              </Text>
            ) : isParty && cancelRequest.status === "pending" ? (
              <View style={styles.cancelCauseRow}>
                <Pressable style={styles.dangerButton} onPress={() => doRespondCancel(true)} disabled={respondBusy}>
                  <Text style={styles.dangerButtonText}>{t("deal.cancelAcceptButton")}</Text>
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={() => doRespondCancel(false)} disabled={respondBusy}>
                  <Text style={styles.secondaryButtonText}>{t("deal.cancelContestButton")}</Text>
                </Pressable>
              </View>
            ) : (
              <Text style={styles.hint}>{t("deal.cancelWaitingStaff")}</Text>
            )}
            {isStaffMember && cancelRequest.status === "contested" ? (
              <View style={styles.cancelCauseRow}>
                <Pressable style={styles.dangerButton} onPress={() => doStaffDecide("refund")} disabled={respondBusy}>
                  <Text style={styles.dangerButtonText}>{t("deal.cancelDecideRefund")}</Text>
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={() => doStaffDecide("forfeit")} disabled={respondBusy}>
                  <Text style={styles.secondaryButtonText}>{t("deal.cancelDecideForfeit")}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : canCancel ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("deal.cancelDealTitle")}</Text>
            <Text style={styles.hint}>{t("deal.cancelCauseHint")}</Text>
            <View style={styles.cancelCauseRow}>
              {(deal.buyerId === svc.currentUserId ? BUYER_CANCEL_CAUSES : SELLER_CANCEL_CAUSES).map((c) => (
                <Pressable
                  key={c}
                  style={[styles.causeChip, cancelCause === c && styles.causeChipActive]}
                  onPress={() => setCancelCause(c)}
                >
                  <Text style={[styles.causeChipText, cancelCause === c && styles.causeChipTextActive]}>{t(CANCEL_CAUSE_LABELS[c])}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              style={styles.input}
              value={cancelReason}
              onChangeText={setCancelReason}
              placeholder={t("deal.cancelReasonLabel")}
              placeholderTextColor={colors.onSurfaceVariant}
              maxLength={1000}
              multiline
              editable={!cancelling}
            />
            <Pressable style={styles.dangerButton} onPress={doCancel} disabled={cancelling}>
              <Text style={styles.dangerButtonText}>{cancelling ? t("deal.cancelling") : t("deal.cancelDealButton")}</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("deal.assignedLawyerTitle")}</Text>
          {lawyer ? (
            <>
              {lawyer.status === "pending" && (
                <Text style={styles.hint}>
                  {t("deal.lawyerPending", { lawyer: lawyerName ?? "" })}
                </Text>
              )}
              {(lawyer.status === "rejected" || lawyer.status === "expired") && (
                <Text style={styles.hint}>
                  {t("deal.lawyerRejected", { lawyer: lawyerName ?? t("deal.assignedLawyerTitle") })}
                </Text>
              )}
              {lawyer.status === "accepted" && (
                <>
                  <Text style={styles.hint}>
                    {lawyerName ? `${lawyerName} — ` : ""}
                    {t("deal.lawyerAccepted", { percent: lawyer.feePercent })}
                  </Text>
                  {isAssignedLawyer && (
                    <Pressable style={styles.primaryButton} onPress={() => router.push(`/lawyer/verify/${deal.id}`)}>
                      <Text style={styles.primaryButtonText}>{t("deal.openVerificationScreen")}</Text>
                    </Pressable>
                  )}
                </>
              )}
            </>
          ) : (
            <Text style={styles.hint}>{t("deal.noLawyerYet")}</Text>
          )}
          {isParticipantFlag &&
            deal.stage === "offer_accepted" &&
            (!lawyer || lawyer.status === "rejected" || lawyer.status === "expired") && (
              <Pressable style={styles.primaryButton} onPress={() => router.push(`/lawyer/assign/${deal.id}`)}>
                <Text style={styles.primaryButtonText}>{lawyer ? t("deal.assignAnotherLawyer") : t("deal.assignLawyer")}</Text>
              </Pressable>
            )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("deal.docRefTitle")}</Text>
          {canSetRef || deal.contractDocumentRef ? (
            <>
              <TextInput
                style={styles.input}
                placeholder={t("deal.docRefPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={docRef}
                onChangeText={setDocRef}
                editable={canSetRef}
              />
              {canSetRef && (
                <Pressable style={styles.primaryButton} onPress={saveDocRef} disabled={savingRef}>
                  <Text style={styles.primaryButtonText}>{savingRef ? t("deal.saving") : t("deal.saveDocRef")}</Text>
                </Pressable>
              )}
            </>
          ) : (
            <Text style={styles.hint}>{t("deal.docRefNotAvailable")}</Text>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("deals.secureDocsTitle")}</Text>
          {deedGateRelevant && !deedGateOpen && (
            <View style={styles.deedGateBanner}>
              <View style={styles.deedGateRow}>
                <Ionicons name="shield-outline" size={18} color={colors.error} />
                <Text style={styles.deedGateText}>{t("deal.deedGateMsg")}</Text>
              </View>
              {isSeller && (
                <Pressable style={styles.secondaryButton} onPress={() => listing && router.push(`/listing/documents/${listing.id}`)}>
                  <Text style={styles.secondaryButtonText}>{t("deal.deedGateButton")}</Text>
                </Pressable>
              )}
            </View>
          )}
          {docs.length === 0 ? (
            <Text style={styles.hint}>{t("deals.noSecureDocs")}</Text>
          ) : (
            docs.map((doc) => (
              <View key={doc.id} style={styles.docRow}>
                <Ionicons name="document-text-outline" size={18} color={colors.onSurfaceVariant} />
                <View style={styles.docRowText}>
                  <Text style={styles.docRowName} numberOfLines={1}>
                    {doc.fileName}
                  </Text>
                  <Text style={styles.docRowMeta}>
                    {t(`docview.kind${doc.kind[0].toUpperCase()}${doc.kind.slice(1)}`)}
                    {doc.status === "verified" ? " · " + t("deal.docVerified") : ""}
                    {doc.status === "rejected" ? " · " + t("deal.docRejected") : ""}
                  </Text>
                  {doc.status === "rejected" ? (
                    <Text style={[styles.docRowMeta, { color: colors.error }]}>
                      {t("deal.docRejectionReason", { reason: doc.rejectionReason || "—" })}
                    </Text>
                  ) : null}
                </View>
                <Pressable style={styles.docRowButton} onPress={() => router.push(`/document/${doc.id}`)}>
                  <Text style={styles.docRowButtonText}>{t("deals.openDocViewer")}</Text>
                </Pressable>
              </View>
            ))
          )}
          {isSeller && (
            <Pressable style={styles.secondaryButton} onPress={() => listing && router.push(`/listing/documents/${listing.id}`)}>
              <Text style={styles.secondaryButtonText}>{t("deal.manageDocs")}</Text>
            </Pressable>
          )}
        </View>

        {deal.meetingRequired !== false && STAGE_ORDER.indexOf(deal.stage) >= STAGE_ORDER.indexOf("deposit_paid") && (
          <View style={styles.card}>
            <View style={styles.meetingHead}>
              <Ionicons name="videocam-outline" size={18} color={deal.meetingHeld ? colors.secondary : colors.onSurfaceVariant} />
              <Text style={styles.cardTitle}>{t("meeting.title")}</Text>
            </View>
            <Text style={styles.hint}>{t("meeting.requiredMsg")}</Text>
            <View style={styles.meetingStatus}>
              <Ionicons
                name={deal.meetingHeld ? "checkmark-circle" : "lock-closed"}
                size={15}
                color={deal.meetingHeld ? colors.secondary : colors.onSurfaceVariant}
              />
              <Text style={[styles.meetingStatusText, deal.meetingHeld && styles.meetingStatusHeld]}>
                {deal.meetingHeld ? t("meeting.held") : t("meeting.notHeld")}
              </Text>
            </View>
            {deal.meetingLink ? (
              <Pressable style={styles.videoButton} onPress={() => router.push(`/deal/meeting/${deal.id}`)}>
                <Ionicons name="videocam" size={16} color={colors.onSecondaryContainer} />
                <Text style={styles.videoButtonText}>{t("meeting.openLink")}</Text>
              </Pressable>
            ) : isParticipantFlag || isAdmin || isAssignedLawyer ? (
              <Pressable
                style={styles.videoButton}
                onPress={async () => {
                  try {
                    await svc.ensureDealMeeting(deal.id);
                    router.push(`/deal/meeting/${deal.id}`);
                  } catch (e) {
                    notifyAlert(t("meeting.title"), humanErrorMessage(e, t, t("deal.tryAgain")));
                  }
                }}
              >
                <Ionicons name="videocam" size={16} color={colors.onSecondaryContainer} />
                <Text style={styles.videoButtonText}>{t("meeting.prepareLink")}</Text>
              </Pressable>
            ) : (
              <Text style={styles.hint}>{t("meeting.linkPlaceholder")}</Text>
            )}
            <Text style={styles.meetingCount}>
              {t("meeting.witnessesCount", {
                present: witnesses.filter((w) => w.presentAtMeeting === true).length,
                total: witnesses.length,
              })}
            </Text>
            {isAdmin && (
              <Text style={styles.hint}>{t("meeting.setFromPanel")}</Text>
            )}
          </View>
        )}

        {deal.stage === "contract_generated" && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("contract.screenTitle")}</Text>
            <Text style={styles.hint}>
              {t("deal.contractCardHint")}
            </Text>
            <Pressable style={styles.primaryButton} onPress={() => router.push(`/contract/${deal.id}`)}>
              <Text style={styles.primaryButtonText}>{t("deal.openContractScreen")}</Text>
            </Pressable>
            {(isParticipantFlag || isAdmin || isAssignedLawyer) && (
              <Pressable style={styles.videoButton} onPress={() => router.push(`/deal/video/${deal.id}`)}>
                <Ionicons name="videocam" size={16} color={colors.onSecondaryContainer} />
                <Text style={styles.videoButtonText}>{t("videocall.startButton")}</Text>
              </Pressable>
            )}
            <Text style={styles.sectionLabel}>{t("witness.sectionTitle")}</Text>
            {witnesses.length === 0 ? (
              <Text style={styles.hint}>{t("witness.empty")}</Text>
            ) : (
              witnesses.map((w) => {
                const st = WITNESS_STATUS[w.status] ?? WITNESS_STATUS.invited;
                return (
                  <View key={w.id} style={styles.docRow}>
                    <View style={styles.docRowText}>
                      <Text style={styles.docRowName} numberOfLines={1}>{w.fullName}</Text>
                      <Text style={styles.docRowMeta}>
                        {w.nationality ? `${w.nationality} · ` : ""}{w.idNumberMasked} ·{" "}
                        <Text style={{ color: st.color, fontWeight: "700" }}>{t(st.key)}</Text>
                        {w.idPhotoFrontPath ? (
                          <>
                            {" · "}
                            <Text style={{ color: colors.primary, fontWeight: "700" }}>{t("witness.docsAttached")}</Text>
                          </>
                        ) : null}
                        {w.presentAtMeeting === true ? (
                          <>
                            {" · "}
                            <Text style={{ color: colors.secondary, fontWeight: "700" }}>{t("meeting.present")}</Text>
                          </>
                        ) : null}
                      </Text>
                    </View>
                    <View style={styles.witActions}>
                      {isOperator && w.status !== "rejected" && w.presentAtMeeting !== true && (
                        <Pressable
                          style={styles.docRowButton}
                          disabled={witBusyId !== null}
                          onPress={() => markPresent(w)}
                        >
                          <Text style={styles.docRowButtonText}>{t("meeting.markPresent")}</Text>
                        </Pressable>
                      )}
                      {w.status === "signed" && isStaff && (
                        <Pressable
                          style={styles.docRowButton}
                          disabled={witBusyId !== null}
                          onPress={() => verifyWitness(w)}
                        >
                          <Text style={styles.docRowButtonText}>{t("witness.verifyButton")}</Text>
                        </Pressable>
                      )}
                      {canManageWitnesses && w.status !== "signed" && w.status !== "verified" && (
                        <Pressable
                          style={styles.docRowButton}
                          disabled={witBusyId !== null}
                          onPress={() => removeWitness(w)}
                        >
                          <Text style={styles.docRowButtonText}>{t("witness.removeShort")}</Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                );
              })
            )}
            {canManageWitnesses && (
              <View style={styles.inviteBlock}>
                <Text style={styles.inputLabel}>{t("witness.nameLabel")}</Text>
                <TextInput
                  style={styles.input}
                  value={witName}
                  onChangeText={setWitName}
                  placeholder={t("witness.fullNamePlaceholder")}
                  editable={!witBusy}
                />
                <Text style={styles.hint}>{t("witness.nameLabelHint")}</Text>
                <Text style={styles.inputLabel}>{t("witness.nationalityPlaceholder")}</Text>
                <TextInput
                  style={styles.input}
                  value={witNationality}
                  onChangeText={setWitNationality}
                  placeholder={t("witness.nationalityPlaceholder")}
                  editable={!witBusy}
                />
                <View style={styles.witTypeRow}>
                  <Pressable
                    style={[styles.witTypePill, witIdType === "national" && styles.witTypePillActive]}
                    onPress={() => setWitIdType("national")}
                    disabled={witBusy}
                  >
                    <Text style={[styles.witTypePillText, witIdType === "national" && styles.witTypePillTextActive]}>
                      {t("identity.typeNational")}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.witTypePill, witIdType === "passport" && styles.witTypePillActive]}
                    onPress={() => setWitIdType("passport")}
                    disabled={witBusy}
                  >
                    <Text style={[styles.witTypePillText, witIdType === "passport" && styles.witTypePillTextActive]}>
                      {t("identity.typePassport")}
                    </Text>
                  </Pressable>
                </View>
                <Text style={styles.inputLabel}>{t("witness.idLabel")}</Text>
                <TextInput
                  style={styles.input}
                  value={witId}
                  onChangeText={setWitId}
                  placeholder={witIdType === "passport" ? t("witness.idNumberPlaceholderPassport") : t("witness.idNumberPlaceholderNational")}
                  keyboardType={witIdType === "passport" ? "default" : "number-pad"}
                  editable={!witBusy}
                />
                <Text style={styles.inputLabel}>{t("witness.inviteDocLabel")}</Text>
                <Text style={styles.hint}>{t("witness.inviteDocHint")}</Text>
                <View style={styles.witDocRow}>
                  <Pressable
                    style={[styles.witDocPick, pickingWitDoc === "front" && styles.witDocPickBusy]}
                    onPress={() => pickWitDoc("front")}
                    disabled={witBusy || pickingWitDoc !== null}
                  >
                    <Ionicons name={witDocFront ? "checkmark-circle" : "document-text"} size={16} color={witDocFront ? colors.primary : colors.onSurfaceVariant} />
                    <Text style={[styles.witDocPickText, witDocFront && { color: colors.primary }]}>
                      {witDocFront ? t("witness.inviteDocPicked") : t("witness.inviteDocFront")}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.witDocPick, pickingWitDoc === "back" && styles.witDocPickBusy]}
                    onPress={() => pickWitDoc("back")}
                    disabled={witBusy || pickingWitDoc !== null}
                  >
                    <Ionicons name={witDocBack ? "checkmark-circle" : "document-text"} size={16} color={witDocBack ? colors.primary : colors.onSurfaceVariant} />
                    <Text style={[styles.witDocPickText, witDocBack && { color: colors.primary }]}>
                      {witDocBack ? t("witness.inviteDocPicked") : t("witness.inviteDocBack")}
                    </Text>
                  </Pressable>
                </View>
                <Pressable style={styles.secondaryButton} onPress={inviteWitness} disabled={witBusy}>
                  <Text style={styles.secondaryButtonText}>
                    {witBusy ? t("witness.inviting") : t("witness.inviteButton")}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("deal.officeReviewTitle")}</Text>
          {review ? (
            <>
              <Text style={styles.ratingText}>{t("deal.rating", { rating: review.rating })}</Text>
              {review.comment ? <Text style={styles.comment}>«{review.comment}»</Text> : null}
            </>
          ) : (
            <Text style={styles.hint}>{t("deal.noReviewYet")}</Text>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function isParticipant(deal: Deal, profile: Profile | null, userId: string) {
  return deal.buyerId === userId || deal.sellerId === userId || Boolean(profile?.isAdmin);
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56, paddingHorizontal: spacing.containerMargin, gap: spacing.lg },
  scroll: { flex: 1 },
  content: { gap: spacing.lg, paddingBottom: spacing.xl },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  empty: { color: colors.onSurfaceVariant, textAlign: "center", marginTop: 32, fontSize: typography.bodyMd.fontSize },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  stageLabel: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: spacing.sm },
  amount: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
  escrowStatus: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  moneyRow: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "center" },
  offerActions: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, marginTop: spacing.sm },
  moneyLabel: { fontSize: 13, color: colors.onSurfaceVariant },
  moneyValue: { fontSize: 14, fontWeight: "600", color: colors.onSurface, textAlign: "left" },
  moneyHighlight: { color: colors.secondary, fontWeight: "800" },
  propertyImage: { width: "100%", height: 180, borderRadius: radius.md, backgroundColor: colors.surfaceContainerHighest },
  propertyHead: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "center" },
  propertyType: { fontSize: 13, color: colors.onSurfaceVariant },
  factRow: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.md },
  fact: { fontSize: 13, color: colors.onSurface },
  secondaryButton: {
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    alignItems: "center",
  },
  secondaryButtonText: { color: colors.secondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  witTypeRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  witTypePill: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    alignItems: "center",
    backgroundColor: colors.surfaceContainerLowest,
  },
  witTypePillActive: { borderColor: colors.secondary, backgroundColor: colors.secondary },
  witTypePillText: { color: colors.onSurfaceVariant, fontWeight: "600", fontSize: typography.bodyMd.fontSize },
  witTypePillTextActive: { color: colors.onSecondary },
  witDocRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  witDocPick: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    borderStyle: "dashed",
    paddingVertical: spacing.md,
    backgroundColor: colors.surfaceContainerLowest,
  },
  witDocPickBusy: { opacity: 0.6 },
  witDocPickText: { color: colors.onSurfaceVariant, fontWeight: "600", fontSize: typography.bodyMd.fontSize },
  hint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left" },
  input: {
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.onSurface,
    fontSize: typography.bodyMd.fontSize,
    textAlign: isArabic ? "right" : "left",
    backgroundColor: colors.surfaceContainerLowest,
  },
  primaryButton: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  ratingText: { fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  comment: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left" },
  docRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  docRowText: { flex: 1, gap: 2 },
  docRowName: { fontSize: 13, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  docRowMeta: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  deedGateBanner: {
    backgroundColor: colors.errorContainer,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  deedGateRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  deedGateText: { flex: 1, color: colors.onErrorContainer, fontSize: 13, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
  docRowButton: {
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
  },
  docRowButtonText: { color: colors.secondary, fontWeight: "700", fontSize: 13 },
  sectionLabel: {
    fontSize: typography.bodyMd.fontSize,
    fontWeight: "700",
    color: colors.onSurface,
    textAlign: isArabic ? "right" : "left",
    marginTop: spacing.xs,
  },
  inputLabel: { fontSize: 12, fontWeight: "600", color: colors.onSurfaceVariant, marginTop: spacing.xs, textAlign: isArabic ? "right" : "left" },
  witActions: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.xs, alignItems: "center" },
  inviteBlock: { gap: spacing.sm, marginTop: spacing.sm },
  videoButton: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
  },
  videoButtonText: { color: colors.onSecondaryContainer, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  dangerButton: {
    backgroundColor: colors.error,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    alignItems: "center",
  },
  dangerButtonText: { color: colors.onError, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  cancelCauseRow: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs, marginBottom: spacing.xs },
  causeChip: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  causeChipActive: { backgroundColor: colors.error, borderColor: colors.error },
  causeChipText: { fontSize: 13, color: colors.onSurfaceVariant },
  causeChipTextActive: { color: colors.onError, fontWeight: "700" },
  meetingHead: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  meetingStatus: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    alignSelf: isArabic ? "flex-end" : "flex-start",
  },
  meetingStatusText: { color: colors.onSurfaceVariant, fontWeight: "600", fontSize: 13 },
  meetingStatusHeld: { color: colors.secondary },
  meetingCount: { color: colors.onSurfaceVariant, fontSize: 12, textAlign: isArabic ? "right" : "left" },
  meetingOps: { gap: spacing.sm, marginTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.surfaceContainerHighest, paddingTop: spacing.sm },
  });
}