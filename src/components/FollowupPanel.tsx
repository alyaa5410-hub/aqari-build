import React, { useEffect, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../theme/tokens";
import type { DealRequirement } from "../lib/dealRequirements";
import type { GuideRole } from "../lib/dealGuide";
import type { Deal, LawyerAssignment } from "../lib/types";
import type { DealProgress } from "../lib/dealProgress";
import { DealProgressBar } from "./DealProgressBar";
import { getDataService } from "../lib/dataService";
import {
  canRolePerformRequirement,
  pickActiveRequirement,
  requirementActionCtaKey,
  requirementActionPlan,
  remindTarget,
  type OwnerRole,
} from "../lib/dealFollowup";
import { notifyAlert } from "../lib/dialogs";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

const OWNER_KEY: Record<OwnerRole, string> = {
  buyer: "followup.ownerBuyer",
  seller: "followup.ownerSeller",
  lawyer: "followup.ownerLawyer",
  staff: "followup.ownerStaff",
  admin: "followup.ownerAdmin",
};

const DOC_KIND_KEY: Record<string, string> = {
  title: "docview.kindTitle",
  authorization: "docview.kindAuthorization",
  contract: "docview.kindContract",
  other: "docview.kindOther",
  proof: "dealreq.docKindProof",
  receipt: "dealreq.docKindReceipt",
};

interface Props {
  deal: Deal;
  role: GuideRole;
  /** المتطلبات المحسوبة مسبقًا في شاشة الصفقة (نفس مصدر الحقيقة). */
  requirements: DealRequirement[];
  /** شريط التقدّم المحسوب من نفس بيانات الصفقة. */
  progress?: DealProgress | null;
  listingId?: string | null;
  titleDocId?: string | null;
  assignedLawyerId?: string | null;
  assignmentStatus?: LawyerAssignment["status"] | null;
  /** محادثة الصفقة — لخطوات تُنفَّذ من الشات فقط. */
  conversationId?: string | null;
  /** المستخدم الحالي — لتمييز رافع طلب الإلغاء عن الطرف الذي يردّ. */
  currentUserId?: string | null;
  /** خدمات كادر المنصة — تحكم الاجتماع/الحضور فعليًا على الخادم. */
  staffServices?: string[];
  refreshRequirements?: () => Promise<DealRequirement[] | null>;
}

/**
 * لوحة «متابعة وتنفيذ» التنفيذية (AQ-028.B/C/D) — تُعرض داخل شاشة الصفقة حيث
 * تتوفر الحقيقة الكاملة (docs/txns/witnesses). تعرض: الخطوة القادمة، المسؤول،
 * العوائق، المستندات، التوقيع، زر إجراء مباشر، وزر تذكير الطرف الآخر.
 */
export function FollowupPanel({ deal, role, requirements, progress, listingId, titleDocId, assignedLawyerId, assignmentStatus, conversationId, currentUserId, staffServices, refreshRequirements }: Props) {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [remindBusy, setRemindBusy] = useState(false);
  const [remindDone, setRemindDone] = useState(false);
  const [goBusy, setGoBusy] = useState(false);

  const active = pickActiveRequirement(requirements);
  const performer = {
    currentUserId: currentUserId ?? getDataService().currentUserId,
    staffServices,
    assignmentStatus: assignmentStatus ?? null,
  };
  const mine = active ? canRolePerformRequirement(active, role, performer) : false;

  // عند تبديل الخطوة النشطة (بعد إعادة الجلب) يُعاد فتح زر التذكير.
  useEffect(() => {
    setRemindDone(false);
  }, [active?.key]);
  const blockers = requirements.filter((r) => r.status !== "done" && r.blocksNext && r.key !== active?.key);
  const actionIds = {
    dealId: deal.id,
    listingId,
    titleDocId,
    conversationId,
    role,
    assignmentStatus: assignmentStatus ?? null,
    currentUserId: performer.currentUserId,
  };
  const plan = active ? requirementActionPlan(active.key, actionIds) : null;
  const target = plan?.target ?? null;
  const canAct = Boolean(active && mine && active.status === "action" && target);
  const ctaKey = active
    ? requirementActionCtaKey(active.key, {
        assignmentStatus: assignmentStatus ?? null,
        cancelStatus: active.meta?.status != null ? String(active.meta.status) : null,
      })
    : "followup.goAction";
  const waitingKey =
    active && mine && active.status !== "action"
      ? active.waitingOnKey ?? "followup.stepNotReady"
      : null;
  const unavailableKey = active && mine && active.status === "action" && !target ? plan?.reasonKey ?? "followup.actionUnavailable" : null;
  const notMineKey =
    active && active.waitingOnKey && active.status !== "action"
      ? active.waitingOnKey
      : active && active.owner === "any"
        ? "followup.actionNotAllowed"
        : null;
  const needsSignature = active?.key === "sign_contract" || active?.key === "seller_receipt";
  const ownerKey = active && active.owner !== "any" ? OWNER_KEY[active.owner] : "followup.ownerAny";

  const remind = remindTarget({
    deal: { buyerId: deal.buyerId, sellerId: deal.sellerId, stage: deal.stage },
    role,
    currentUserId: getDataService().currentUserId,
    active,
    assignedLawyerId: assignedLawyerId ?? null,
  });

  const onGo = async () => {
    if (!canAct || !target || !active || !mine || goBusy) return;
    setGoBusy(true);
    try {
      const fresh = refreshRequirements ? await refreshRequirements() : requirements;
      if (!fresh) {
        notifyAlert(t("followup.guideTitle"), t("deal.loadFail"));
        return;
      }
      const stillOpen = pickActiveRequirement(fresh);
      if (
        !stillOpen ||
        stillOpen.key !== active.key ||
        stillOpen.status !== "action" ||
        !canRolePerformRequirement(stillOpen, role, performer)
      ) {
        notifyAlert(t("followup.guideTitle"), t("followup.stepChanged"));
        return;
      }
      const freshTarget = requirementActionPlan(stillOpen.key, {
        ...actionIds,
        assignmentStatus: assignmentStatus ?? null,
      });
      if (!freshTarget.target) {
        notifyAlert(t("followup.guideTitle"), t(freshTarget.reasonKey ?? "followup.actionUnavailable"));
        return;
      }
      router.push(freshTarget.target as never);
    } catch {
      notifyAlert(t("followup.guideTitle"), t("deal.loadFail"));
    } finally {
      setGoBusy(false);
    }
  };

  const onRemind = async () => {
    if (!remind.canRemind || !remind.targetUserId) {
      notifyAlert(t("followup.remindButton"), t(remind.reasonKey ?? "followup.remindNothing"));
      return;
    }
    setRemindBusy(true);
    try {
      const res = await getDataService().sendDealPartyReminder(deal.id, remind.targetUserId);
      if (res.sent) {
        setRemindDone(true);
        notifyAlert(t("followup.remindButton"), t("followup.remindSent"));
      } else {
        const failed =
          res.reason === "rpc_failed" ||
          res.reason === "not_allowed" ||
          res.reason === "bad_target" ||
          res.reason === "deal_not_found";
        const key =
          res.reason === "cancelled"
            ? "followup.remindNoDeal"
            : failed
              ? "followup.remindFailed"
              : "followup.remindAlreadySent";
        notifyAlert(t("followup.remindButton"), t(key));
      }
    } catch {
      notifyAlert(t("followup.remindButton"), t("followup.remindFailed"));
    } finally {
      setRemindBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Ionicons name="navigate-circle-outline" size={16} color={colors.secondary} />
        <Text style={styles.headTitle}>{t("followup.guideTitle")}</Text>
      </View>

      {progress ? <DealProgressBar progress={progress} /> : null}

      {active == null ? (
        <Text style={styles.doneText}>{t("followup.doneAll")}</Text>
      ) : (
        <>
          <View style={[styles.banner, mine ? styles.bannerAction : styles.bannerWait]}>
            <Text style={styles.bannerLabel}>{mine ? t("followup.yourNextStep") : t("followup.waitingStep")}</Text>
            <Text style={styles.bannerMain}>{t(active.labelKey)}</Text>
            <Text style={styles.bannerAction2}>{t(active.actionKey)}</Text>
            <Text style={styles.ownerLine}>{t("followup.responsible")}: {t(ownerKey)}</Text>
          </View>

          {active.docKind ? (
            <View style={styles.metaRow}>
              <Ionicons name="document-text-outline" size={13} color={colors.onSurfaceVariant} />
              <Text style={styles.metaText}>{t("followup.requiredDocs")}: {t(DOC_KIND_KEY[active.docKind] ?? "docview.kindOther")}</Text>
            </View>
          ) : null}

          {needsSignature ? (
            <View style={styles.metaRow}>
              <Ionicons name="create-outline" size={13} color={colors.onSurfaceVariant} />
              <Text style={styles.metaText}>{t("followup.needsSignature")}</Text>
            </View>
          ) : null}

          {blockers.length > 0 ? (
            <View style={styles.blockers}>
              <Text style={styles.blockersTitle}>{t("followup.blockers")}</Text>
              {blockers.map((b) => (
                <Text key={b.key} style={styles.blockerText}>
                  • {t(b.labelKey)}
                </Text>
              ))}
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            {canAct ? (
              <Pressable
                style={styles.primaryBtn}
                onPress={onGo}
                disabled={goBusy}
              >
                {goBusy ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <Ionicons name="arrow-forward-circle-outline" size={16} color={colors.onPrimary} />
                )}
                <Text style={styles.primaryBtnText}>{t(ctaKey)}</Text>
              </Pressable>
            ) : null}

            {waitingKey ? (
              <View style={styles.waitingBox}>
                <Ionicons name="hourglass-outline" size={14} color={colors.onSurfaceVariant} />
                <Text style={styles.waitingText}>{t(waitingKey)}</Text>
              </View>
            ) : null}

            {unavailableKey ? (
              <View style={styles.unavailable}>
                <Ionicons name="alert-circle-outline" size={14} color={colors.error} />
                <Text style={styles.unavailableText}>{t(unavailableKey)}</Text>
              </View>
            ) : null}

            {!mine && remind.canRemind ? (
              <Pressable style={styles.secondaryBtn} onPress={onRemind} disabled={remindBusy || remindDone}>
                {remindBusy ? (
                  <ActivityIndicator size="small" color={colors.secondary} />
                ) : (
                  <>
                    <Ionicons name="notifications-outline" size={15} color={colors.secondary} />
                    <Text style={styles.secondaryBtnText}>
                      {remindDone ? t("followup.remindAlreadySent") : t("followup.remindButton")}
                    </Text>
                  </>
                )}
              </Pressable>
            ) : null}
          </View>

          {!mine && remind.canRemind ? (
            <Text style={styles.suggestText}>{t("followup.remindSuggest", { who: t(ownerKey) })}</Text>
          ) : null}
          {!mine && !remind.canRemind ? (
            <Text style={styles.suggestText}>
              {notMineKey ? t(notMineKey) : t("followup.waitingOnOwner", { who: t(ownerKey) })}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    wrap: { gap: spacing.sm },
    head: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
    headTitle: { fontSize: typography.labelSm.fontSize, fontWeight: "800", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
    doneText: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 19 },
    banner: {
      borderWidth: 1,
      borderRadius: radius.lg,
      padding: spacing.md,
      gap: 3,
    },
    bannerAction: { backgroundColor: colors.surfaceContainerLow, borderColor: colors.secondary },
    bannerWait: { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant },
    bannerLabel: { fontSize: 11, fontWeight: "800", color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    bannerMain: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    bannerAction2: { fontSize: 12, color: colors.onSurfaceVariant, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
    ownerLine: { fontSize: 12, color: colors.onSurfaceVariant, fontWeight: "600", marginTop: 2, textAlign: isArabic ? "right" : "left" },
    metaRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 5 },
    metaText: { fontSize: 12, color: colors.onSurfaceVariant, flex: 1, textAlign: isArabic ? "right" : "left" },
    blockers: {
      backgroundColor: colors.errorContainer,
      borderRadius: radius.md,
      padding: spacing.sm,
      gap: 2,
    },
    blockersTitle: { fontSize: 12, fontWeight: "800", color: colors.onErrorContainer, textAlign: isArabic ? "right" : "left" },
    blockerText: { fontSize: 12, color: colors.onErrorContainer, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
    actionsRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, flexWrap: "wrap" },
    primaryBtn: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: colors.primary,
      borderRadius: radius.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      flexGrow: 1,
    },
    primaryBtnText: { color: colors.onPrimary, fontSize: 14, fontWeight: "700" },
    secondaryBtn: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderWidth: 1,
      borderColor: colors.secondary,
      borderRadius: radius.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      flexGrow: 1,
    },
    secondaryBtnText: { color: colors.secondary, fontSize: 13, fontWeight: "700" },
    unavailable: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: 5,
      flexGrow: 1,
      backgroundColor: colors.errorContainer,
      borderRadius: radius.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
    },
    unavailableText: { color: colors.onErrorContainer, fontSize: 12, fontWeight: "600", flex: 1, textAlign: isArabic ? "right" : "left", lineHeight: 17 },
    waitingBox: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: 5,
      flexGrow: 1,
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
    },
    waitingText: { color: colors.onSurfaceVariant, fontSize: 12, fontWeight: "600", flex: 1, textAlign: isArabic ? "right" : "left", lineHeight: 17 },
    suggestText: { fontSize: 11, color: colors.onSurfaceVariant, fontStyle: "italic", textAlign: isArabic ? "right" : "left" },
  });
}
