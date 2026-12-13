import React, { useMemo, useState } from "react";
import { ForwardChevron } from "./ui";
import { View, Text, Pressable, StyleSheet, ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../theme/tokens";
import { GUIDE_ROADMAP, GUIDE_ROLE_NOTES, nextGuideAction, type GuideRole } from "../lib/dealGuide";
import { stageIndex } from "../lib/gating";
import type { Deal, DealStage } from "../lib/types";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

const STAGE_TITLES: Record<DealStage, string> = {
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

interface Props {
  /** الصفقة — عند تمريرها يُفعَّل الوضع الحي (أنت هنا + مطلوب منك الآن). */
  deal?: Deal | null;
  /** دور المستخدم الفعلي في هذه الصفقة. */
  role?: GuideRole | null;
  /** full = خريطة رأسية كاملة (صفحة الدليل)، compact = بانر + مسار أفقي. */
  variant?: "full" | "compact" | "banner";
  /** مستدعى عند زر "الدليل الكامل" في النسخة المختصرة. */
  onOpenFull?: () => void;
  /** حالة توثيق العقار (تصحّح رسالة «المطلوب منك» في مرحلة قبول العرض). */
  titleVerified?: boolean;
  /** وجود عربون محفوظ (verified/approved_for_release) — تصحّح رسالة المشتري في
   *  قبول العرض من «ادفع العربون» إلى «أكّد دفع العربون». */
  depositHeld?: boolean;
}

type StepState = "done" | "current" | "upcoming";

export function DealFlowGuide({ deal, role, variant = "full", onOpenFull, titleVerified, depositHeld }: Props) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic, variant === "compact"), [isArabic, variant]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const toggle = (stage: string) => setExpanded((cur) => (cur === stage ? null : stage));

  const currentStage = deal?.stage ?? null;
  const currentIdx = currentStage != null ? stageIndex(currentStage) : -1;

  const stepState = (i: number): StepState => {
    if (currentIdx === -1) return "upcoming";
    if (currentStage === "cancelled") return "upcoming";
    if (i < currentIdx) return "done";
    if (i === currentIdx) return "current";
    return "upcoming";
  };

  const action = deal && role ? nextGuideAction(deal, role, { titleVerified, depositHeld }) : null;

  const banner =
    deal && role && action ? (
      <View style={[styles.banner, deal.stage === "cancelled" && styles.bannerCancelled]}>
        <View style={styles.bannerHead}>
          <Ionicons
            name={action.kind === "action" ? "arrow-forward-circle-outline" : "hourglass-outline"}
            size={18}
            color={action.kind === "action" ? colors.secondary : colors.onSurfaceVariant}
          />
          <Text style={[styles.bannerTitle, action.kind === "action" && styles.bannerTitleAction]}>
            {action.kind === "action" ? t("dealguide.action") : t("dealguide.waitingOn")}
          </Text>
        </View>
        <Text style={styles.bannerText}>{t(action.key)}</Text>
        <View style={styles.roleRow}>
          <Ionicons name="person-circle-outline" size={14} color={colors.onSurfaceVariant} />
          <Text style={styles.roleText}>{t(GUIDE_ROLE_NOTES[role])}</Text>
        </View>
        {deal.stage === "cancelled" && (
          <View style={styles.cancelPill}>
            <Ionicons name="close-circle" size={12} color={colors.onErrorContainer} />
            <Text style={styles.cancelPillText}>{t("dealguide.cancelledTag")}</Text>
          </View>
        )}
      </View>
    ) : null;

  return (
    <View style={styles.wrap}>
      {banner}

      {currentStage != null && currentStage !== "cancelled" && (
        <Text style={styles.youHere}>
          {t("dealguide.livePosition")} · {t(STAGE_TITLES[currentStage])}
        </Text>
      )}

      {variant === "banner" ? null : variant === "full" ? (
        <View style={styles.steps}>
          {GUIDE_ROADMAP.map((step, i) => {
            const state = stepState(i);
            const hasDetail = Boolean(step.detailSections?.length);
            const isOpen = expanded === step.stage;
            return (
              <View key={step.stage} style={styles.stepBlock}>
                <Pressable
                  style={styles.stepRow}
                  onPress={hasDetail ? () => toggle(step.stage) : undefined}
                  disabled={!hasDetail}
                  accessibilityRole={hasDetail ? "button" : undefined}
                  accessibilityState={hasDetail ? { expanded: isOpen } : undefined}
                >
                  <View style={[styles.iconCircle, state !== "upcoming" && styles.iconCircleActive]}>
                    <Ionicons name={step.icon} size={18} color={state === "upcoming" ? colors.onSurfaceVariant : colors.onSecondary} />
                  </View>
                  <View style={styles.stepBody}>
                    <View style={styles.stepTitleRow}>
                      <Text style={[styles.stepTitle, state === "upcoming" && styles.stepTitleUpcoming]}>{t(step.titleKey)}</Text>
                      {hasDetail ? (
                        <Ionicons name={isOpen ? "chevron-up" : "chevron-down"} size={16} color={colors.secondary} />
                      ) : null}
                    </View>
                    <Text style={styles.stepDesc}>{t(step.descKey)}</Text>
                    {state === "current" && (
                      <View style={styles.herePill}>
                        <Ionicons name="location" size={11} color={colors.onPrimary} />
                        <Text style={styles.herePillText}>{t("dealguide.youAreHere")}</Text>
                      </View>
                    )}
                    {hasDetail ? (
                      <Text style={styles.detailHint}>
                        {isOpen ? t("dealguide.detail.common.close") : t("dealguide.detail.common.open")}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>

                {hasDetail && isOpen ? (
                  <View style={styles.detailPanel}>
                    {step.detailSections!.map((sec) => (
                      <View key={sec.titleKey} style={styles.detailSection}>
                        <View style={styles.detailSectionHead}>
                          <Ionicons name="information-circle-outline" size={15} color={colors.secondary} />
                          <Text style={styles.detailSectionTitle}>{t(sec.titleKey)}</Text>
                        </View>
                        <Text style={styles.detailWhat}>{t(sec.whatKey)}</Text>

                        <Text style={styles.detailSubLabel}>{t("dealguide.detail.common.steps")}</Text>
                        {sec.stepKeys.map((k, idx) => (
                          <View key={k} style={styles.detailStepRow}>
                            <View style={styles.detailNum}>
                              <Text style={styles.detailNumText}>{idx + 1}</Text>
                            </View>
                            <Text style={styles.detailStepText}>{t(k)}</Text>
                          </View>
                        ))}

                        {sec.requiredKeys.length > 0 ? (
                          <>
                            <Text style={styles.detailSubLabel}>{t("dealguide.detail.common.required")}</Text>
                            {sec.requiredKeys.map((k) => (
                              <View key={k} style={styles.detailReqRow}>
                                <Ionicons name="checkmark-circle-outline" size={13} color={colors.success} />
                                <Text style={styles.detailReqText}>{t(k)}</Text>
                              </View>
                            ))}
                          </>
                        ) : null}

                        <Text style={styles.detailSubLabel}>{t("dealguide.detail.common.who")}</Text>
                        <Text style={styles.detailWho}>{t(sec.whoKey)}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
          {/* فرع خارج الخط: الإلغاء — شارة جانبية لا ضمن الخط. */}
          {currentStage === "cancelled" && (
            <View style={styles.cancelRow}>
              <Ionicons name="close-circle-outline" size={16} color={colors.error} />
              <Text style={styles.cancelRowText}>{t("dealguide.stage.cancelled")}</Text>
            </View>
          )}
        </View>
      ) : (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.trail, isArabic ? { flexDirection: "row-reverse" } : { flexDirection: "row" }]}
          >
            {GUIDE_ROADMAP.map((step, i) => {
              const state = stepState(i);
              return (
                <View key={step.stage} style={styles.trailStep}>
                  <View style={[styles.trailCircle, state !== "upcoming" && styles.trailCircleActive, state === "current" && styles.trailCircleCurrent]}>
                    <Ionicons name={step.icon} size={14} color={state === "upcoming" ? colors.onSurfaceVariant : colors.onSecondary} />
                  </View>
                  {i < GUIDE_ROADMAP.length - 1 ? <View style={styles.trailLine} /> : null}
                </View>
              );
            })}
          </ScrollView>
          {onOpenFull ? (
            <Pressable style={styles.openFull} onPress={onOpenFull}>
              <Text style={styles.openFullText}>{t("dealguide.openFull")}</Text>
              <ForwardChevron size={14} color={colors.secondary} />
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );
}

function createStyles(isArabic: boolean, compact: boolean) {
  return StyleSheet.create({
  wrap: { gap: spacing.sm },
  banner: {
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xs,
  },
  bannerCancelled: { backgroundColor: colors.errorContainer, borderColor: colors.error },
  bannerHead: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
  bannerTitle: { fontSize: typography.labelSm.fontSize, fontWeight: "700", color: colors.onSurfaceVariant },
  bannerTitleAction: { color: colors.secondary },
  bannerText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurface, lineHeight: 20, textAlign: isArabic ? "right" : "left" },
  roleRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4, marginTop: 2 },
  roleText: { fontSize: 12, color: colors.onSurfaceVariant, flex: 1, textAlign: isArabic ? "right" : "left" },
  cancelPill: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    alignSelf: isArabic ? "flex-end" : "flex-start",
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 4,
  },
  cancelPillText: { fontSize: 12, fontWeight: "700", color: colors.onErrorContainer },
  youHere: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", fontWeight: "600" },
  steps: { gap: spacing.sm },
  stepRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, alignItems: "flex-start" },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  iconCircleActive: { backgroundColor: colors.secondary },
  stepBody: { flex: 1, gap: 2 },
  stepTitle: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, flex: 1, textAlign: isArabic ? "right" : "left" },
  stepTitleUpcoming: { color: colors.onSurfaceVariant },
  stepDesc: { fontSize: 12, color: colors.onSurfaceVariant, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
  herePill: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 3,
    alignSelf: isArabic ? "flex-end" : "flex-start",
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginTop: 4,
  },
  herePillText: { color: colors.onPrimary, fontSize: 12, fontWeight: "700" },
  cancelRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6, marginTop: spacing.xs },
  cancelRowText: { color: colors.error, fontSize: 12, fontWeight: "600" },
  trail: { gap: 0, alignItems: "center" },
  trailStep: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center" },
  trailCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  trailCircleActive: { backgroundColor: colors.secondary },
  trailCircleCurrent: { backgroundColor: colors.primary, borderWidth: 2, borderColor: colors.secondary },
  trailLine: { width: 14, height: 2, backgroundColor: colors.surfaceContainerHighest },
  openFull: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: spacing.sm,
  },
  openFullText: { color: colors.secondary, fontSize: 13, fontWeight: "700" },
  stepBlock: { gap: spacing.xs },
  stepTitleRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
  detailHint: { fontSize: 12, color: colors.secondary, fontWeight: "700", marginTop: 4, textAlign: isArabic ? "right" : "left" },
  detailPanel: {
    marginTop: spacing.xs,
    marginLeft: isArabic ? 0 : 44,
    marginRight: isArabic ? 44 : 0,
    borderLeftWidth: isArabic ? 0 : 2,
    borderRightWidth: isArabic ? 2 : 0,
    borderColor: colors.secondary,
    paddingLeft: isArabic ? 0 : spacing.sm,
    paddingRight: isArabic ? spacing.sm : 0,
    gap: spacing.sm,
  },
  detailSection: {
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 4,
  },
  detailSectionHead: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 5 },
  detailSectionTitle: { fontSize: 13, fontWeight: "800", color: colors.onSurface, flex: 1, textAlign: isArabic ? "right" : "left" },
  detailWhat: { fontSize: 12, color: colors.onSurface, lineHeight: 19, textAlign: isArabic ? "right" : "left" },
  detailSubLabel: { fontSize: 12, fontWeight: "800", color: colors.secondary, marginTop: 4, textAlign: isArabic ? "right" : "left" },
  detailStepRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "flex-start", gap: 6 },
  detailNum: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.secondaryContainer,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  detailNumText: { fontSize: 12, fontWeight: "800", color: colors.onSecondaryContainer },
  detailStepText: { fontSize: 12, color: colors.onSurfaceVariant, flex: 1, lineHeight: 19, textAlign: isArabic ? "right" : "left" },
  detailReqRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "flex-start", gap: 5 },
  detailReqText: { fontSize: 12, color: colors.onSurfaceVariant, flex: 1, lineHeight: 19, textAlign: isArabic ? "right" : "left" },
  detailWho: { fontSize: 12, color: colors.onSurfaceVariant, lineHeight: 19, textAlign: isArabic ? "right" : "left", fontStyle: "italic" },
  });
}