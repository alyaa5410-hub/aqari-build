import React, { useMemo } from "react";
import { View, Text, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../theme/tokens";
import type { DealRequirement, ReqStatus } from "../lib/dealRequirements";
import type { GuideRole } from "../lib/dealGuide";
import type { Deal } from "../lib/types";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

const OWNER_KEY: Record<string, string> = {
  buyer: "dealreq.ownerBuyer",
  seller: "dealreq.ownerSeller",
  // رافع وثيقة الصك هو مالك الإعلان — نفس مسؤولية البائع في هذه الحالات.
  owner: "dealreq.ownerSeller",
  lawyer: "dealreq.ownerLawyer",
  staff: "dealreq.ownerStaff",
  admin: "dealreq.ownerAdmin",
  any: "dealreq.ownerAny",
};

/** تسمية موحّدة للخطوات التي يسمح بها أكثر من طرف (owner + alsoOwners). */
const MULTI_OWNER_KEY = "dealreq.ownerSellerOrLawyer";

/** هل هذا الدور يستطيع إتمام المتطلب فعلًا (مطابق لما يسمح به الخادم)؟ */
const roleCanDo = (r: DealRequirement, role: GuideRole): boolean => {
  const owners = [r.owner, ...(r.alsoOwners ?? [])];
  return owners.some((o) => {
    if (o === "any") return true;
    if (o === role) return true;
    if (o === "staff" && (role === "staff" || role === "admin")) return true;
    if (o === "lawyer" && role === "lawyer") return true;
    return false;
  });
};

/** النص المعروض للمسؤول: وحده إذا كان طرف واحد، أو النص الجماعي إن وُجد. */
const ownerLabelKey = (r: DealRequirement): string =>
  r.alsoOwners && r.alsoOwners.length > 0 ? MULTI_OWNER_KEY : (OWNER_KEY[r.owner] ?? "dealreq.ownerAny");

const DOC_KIND_KEY: Record<string, string> = {
  title: "docview.kindTitle",
  authorization: "docview.kindAuthorization",
  contract: "docview.kindContract",
  other: "docview.kindOther",
  proof: "dealreq.docKindProof",
  receipt: "dealreq.docKindReceipt",
};

interface Props {
  requirements: DealRequirement[];
  /** دور المشاهد الفعلي — يحدّد أي متطلبات «المطلوب منك». */
  role: GuideRole;
  /** أحداث خارج خط الصفقة تُعرض في بنر تحذير منفصل فوق المتطلبات. */
  outOfLineKeys?: string[];
  deal: Deal;
}

const statusIcon = (s: ReqStatus): keyof typeof Ionicons.glyphMap =>
  s === "done" ? "checkmark-circle" : s === "action" ? "alert-circle" : "hourglass-outline";

export function DealRequirementView({ requirements, role, outOfLineKeys = [], deal }: Props) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const isMine = (r: DealRequirement): boolean => {
    if (r.status !== "action") return false;
    if (r.owner === "any") return true;
    return roleCanDo(r, role);
  };

  const mine = requirements.filter(isMine);
  const done = requirements.filter((r) => r.status === "done");
  const waiting = requirements.filter((r) => r.status === "awaiting" || (r.status === "action" && !isMine(r)));

  const overdue = requirements.filter((r) => r.overdue === true);
  const cancelBlocking = requirements.find((r) => r.key === "cancel_request" && r.status === "action");
  const warningKeys = [...outOfLineKeys];
  if (cancelBlocking) warningKeys.unshift("dealreq.cancelBanner");

  const lateOwnerLabel = (r: DealRequirement): string => {
    if (r.owner === "any" || roleCanDo(r, role)) return t("dealreq.lateYou");
    return t("dealreq.lateFrom", { who: t(ownerLabelKey(r)) });
  };

  const renderRow = (r: DealRequirement) => {
    const vars = r.meta?.count != null ? { n: Number(r.meta.count) } : undefined;
    return (
      <View key={r.key} style={[styles.row, r.status === "done" && styles.rowDone]}>
        <View
          style={[
            styles.iconCircle,
            r.status === "done" && styles.iconDone,
            r.status === "action" && styles.iconAction,
            r.status === "awaiting" && styles.iconWait,
          ]}
        >
          <Ionicons
            name={statusIcon(r.status)}
            size={16}
            color={
              r.status === "done"
                ? colors.onSecondary
                : r.status === "action"
                  ? colors.onSecondary
                  : colors.onSurfaceVariant
            }
          />
        </View>
        <View style={styles.rowBody}>
          <Text style={[styles.rowLabel, r.status === "done" && styles.rowLabelDone]}>{t(r.labelKey, vars)}</Text>
          <Text style={styles.rowAction}>{t(r.actionKey, vars)}</Text>

          {r.deadlineAt ? (
            <View style={styles.chipRow}>
              <View style={[styles.chip, r.overdue ? styles.chipLate : styles.chipTime]}>
                <Ionicons name="time-outline" size={12} color={r.overdue ? colors.onErrorContainer : colors.primary} />
                <Text style={[styles.chipText, r.overdue && styles.chipTextLate]}>
                  {r.overdue
                    ? t("dealreq.overdueNow")
                    : t("dealreq.hoursLeft", { n: Math.max(1, Math.ceil(r.deadlineHoursRemaining ?? 0)) })}
                </Text>
              </View>
              {r.overdue ? (
                <Text style={styles.lateText}>{lateOwnerLabel(r)}</Text>
              ) : null}
            </View>
          ) : null}

          {r.docKind ? (
            <Text style={styles.metaLine}>
              {t("dealreq.needDoc")} · {t(DOC_KIND_KEY[r.docKind] ?? "docview.kindOther")} ·{" "}
              {t(`dealreq.docState.${r.docState ?? "none"}`)}
            </Text>
          ) : null}
          {r.uploaderRole ? <Text style={styles.metaLine}>{t("dealreq.uploadsBy", { who: t(OWNER_KEY[r.uploaderRole] ?? "dealreq.ownerAny") })}</Text> : null}
          {r.reviewerRole ? <Text style={styles.metaLine}>{t("dealreq.reviewedBy", { who: t(r.reviewerRole === "lawyer" ? "dealreq.ownerLawyer" : r.reviewerRole === "staff" ? "dealreq.ownerStaff" : "dealreq.ownerAdmin") })}</Text> : null}

          {r.status !== "done" && r.owner !== "any" ? (
            <Text style={styles.ownerLine}>{t("dealreq.responsible", { who: t(ownerLabelKey(r)) })}</Text>
          ) : null}

          {r.waitingOnKey && r.status !== "done" ? (
            <Text style={styles.waitLine}>
              <Ionicons name="hourglass-outline" size={12} color={colors.onSurfaceVariant} /> {t(r.waitingOnKey)}
            </Text>
          ) : null}

          {r.blocksNext && r.status !== "done" ? (
            <View style={styles.blockPill}>
              <Ionicons name="lock-closed-outline" size={11} color={colors.onErrorContainer} />
              <Text style={styles.blockPillText}>{t("dealreq.blocks")}</Text>
            </View>
          ) : null}

          {r.nextActionHintKey ? <Text style={styles.hintLine}>{t("dealreq.nextAfter", { text: t(r.nextActionHintKey) })}</Text> : null}
          {r.meta?.reason ? <Text style={styles.metaLine}>«{String(r.meta.reason)}»</Text> : null}
        </View>
      </View>
    );
  };

  const renderGroup = (title: string, items: DealRequirement[], emptyText?: string) =>
    items.length === 0 && !emptyText ? null : (
      <View style={styles.group}>
        <Text style={styles.groupTitle}>{title}</Text>
        {items.length === 0 ? <Text style={styles.emptyGroup}>{emptyText}</Text> : items.map(renderRow)}
      </View>
    );

  return (
    <View style={styles.wrap}>
      {warningKeys.length > 0 ? (
        <View style={styles.warnBanner}>
          <View style={styles.warnHead}>
            <Ionicons name="warning-outline" size={16} color={colors.onErrorContainer} />
            <Text style={styles.warnTitle}>{t("dealreq.late")}</Text>
          </View>
          {warningKeys.map((k) => (
            <Text key={k} style={styles.warnText}>
              {t(k)}
            </Text>
          ))}
          {overdue.map((r) => (
            <Text key={`od-${r.key}`} style={styles.warnText}>
              {t(r.labelKey)} — {lateOwnerLabel(r)}
            </Text>
          ))}
        </View>
      ) : null}

      {renderGroup(t("dealreq.groupMine"), mine, mine.length === 0 && done.length > 0 ? t("dealreq.allDone") : undefined)}
      {renderGroup(t("dealreq.groupWaiting"), waiting, waiting.length === 0 ? t("dealreq.noActionForYou") : undefined)}
      {renderGroup(t("dealreq.groupDone"), done)}

      <Text style={styles.lastUpdate}>
        {t("dealreq.lastUpdate", { date: new Date(deal.updatedAt || deal.createdAt).toLocaleString(isArabic ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }) })}
      </Text>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    wrap: { gap: spacing.sm },
    warnBanner: {
      backgroundColor: colors.errorContainer,
      borderWidth: 1,
      borderColor: colors.error,
      borderRadius: radius.lg,
      padding: spacing.md,
      gap: 4,
    },
    warnHead: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
    warnTitle: { fontSize: typography.labelSm.fontSize, fontWeight: "700", color: colors.onErrorContainer },
    warnText: { fontSize: 12, color: colors.onErrorContainer, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
    group: { gap: spacing.xs },
    groupTitle: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.onSurfaceVariant,
      textAlign: isArabic ? "right" : "left",
      marginTop: spacing.xs,
    },
    emptyGroup: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    row: {
      flexDirection: isArabic ? "row-reverse" : "row",
      gap: spacing.sm,
      alignItems: "flex-start",
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      padding: spacing.sm,
    },
    rowDone: { backgroundColor: colors.surfaceContainerLow, opacity: 0.85 },
    iconCircle: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.surfaceContainerHigh,
      alignItems: "center",
      justifyContent: "center",
    },
    iconDone: { backgroundColor: colors.secondary },
    iconAction: { backgroundColor: colors.error },
    iconWait: { backgroundColor: colors.surfaceContainerHighest },
    rowBody: { flex: 1, gap: 2 },
    rowLabel: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    rowLabelDone: { color: colors.onSurfaceVariant },
    rowAction: { fontSize: 12, color: colors.onSurface, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
    chipRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 2 },
    chip: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: 4,
      borderRadius: radius.full,
      paddingHorizontal: 8,
      paddingVertical: 3,
      backgroundColor: colors.surface,
      borderWidth: 1,
    },
    chipTime: { borderColor: colors.primary },
    chipLate: { borderColor: colors.error, backgroundColor: colors.errorContainer },
    chipText: { fontSize: 11, fontWeight: "700", color: colors.primary },
    chipTextLate: { color: colors.onErrorContainer },
    lateText: { fontSize: 11, fontWeight: "700", color: colors.error },
    metaLine: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    ownerLine: { fontSize: 12, color: colors.onSurfaceVariant, fontWeight: "600", textAlign: isArabic ? "right" : "left" },
    waitLine: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    blockPill: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
      backgroundColor: colors.errorContainer,
      borderRadius: radius.full,
      paddingHorizontal: 8,
      paddingVertical: 3,
      marginTop: 2,
    },
    blockPillText: { fontSize: 11, fontWeight: "700", color: colors.onErrorContainer },
    hintLine: { fontSize: 12, color: colors.onSurfaceVariant, fontStyle: "italic", textAlign: isArabic ? "right" : "left" },
    lastUpdate: { fontSize: 11, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  });
}
