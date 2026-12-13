import React, { useMemo } from "react";
import { View, Text, StyleSheet } from "react-native";
import { colors, spacing, typography } from "../theme/tokens";
import { STAGE_ORDER, stageIndex } from "../lib/gating";
import type { DealStage } from "../lib/types";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

const STAGE_LABEL_KEYS: Record<DealStage, string> = {
  browsing: "deals.stage.browsing",
  interested: "deals.stage.interested",
  viewing_requested: "deals.stage.viewingRequested",
  offer_submitted: "deals.stage.offerSubmitted",
  offer_rejected: "stageprogress.offerRejected",
  offer_accepted: "deals.stage.offerAccepted",
  deposit_paid: "deals.stage.depositPaid",
  contract_generated: "deals.stage.contractGenerated",
  cancelled: "deals.stage.cancelled",
};

export function StageProgress({ stage }: { stage: DealStage }) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const currentIndex = stageIndex(stage);

  return (
    <View>
    {(stage === "cancelled" || stage === "offer_rejected") ? (
      <Text style={styles.branchLabel}>{t(STAGE_LABEL_KEYS[stage])}</Text>
    ) : null}
    <View style={styles.row}>
      {STAGE_ORDER.map((s, i) => {
        const done = stage !== "cancelled" && i <= currentIndex;
        return (
          <View key={s} style={styles.step}>
            <View style={[styles.circle, done && styles.circleDone]}>
              <Text style={[styles.circleText, done && styles.circleTextDone]}>{i + 1}</Text>
            </View>
            <Text style={[styles.label, i === currentIndex && styles.labelCurrent]} numberOfLines={2}>
              {t(STAGE_LABEL_KEYS[s])}
            </Text>
          </View>
        );
      })}
    </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  row: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between" },
  step: { alignItems: "center", flex: 1, gap: 4 },
  circle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  circleDone: { backgroundColor: colors.secondary },
  circleText: { fontSize: 12, fontWeight: "700", color: colors.onSurfaceVariant },
  circleTextDone: { color: colors.onSecondary },
  label: { fontSize: 12, lineHeight: 16, color: colors.onSurfaceVariant, textAlign: "center" },
  labelCurrent: { color: colors.onSurface, fontWeight: "700" },
  branchLabel: { fontSize: 13, fontWeight: "800", color: colors.error, textAlign: "center", marginBottom: 6 },
  });
}
