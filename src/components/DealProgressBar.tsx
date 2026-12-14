import React, { useMemo } from "react";
import { View, Text, StyleSheet } from "react-native";
import { colors, spacing, typography, radius } from "../theme/tokens";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";
import type { DealProgress, DealProgressStatus } from "../lib/dealProgress";

const STATUS_KEY: Record<DealProgressStatus, string> = {
  in_progress: "progress.status.in_progress",
  completed: "progress.status.completed",
  cancelled: "progress.status.cancelled",
  disputed: "progress.status.disputed",
  blocked: "progress.status.blocked",
};

const STATUS_NOTE_KEY: Partial<Record<DealProgressStatus, string>> = {
  completed: "progress.completedNote",
  cancelled: "progress.cancelledNote",
  disputed: "progress.disputedNote",
};

function toneFor(status: DealProgressStatus): { fill: string; text: string; bg: string } {
  switch (status) {
    case "completed":
      return { fill: colors.secondary, text: colors.secondary, bg: colors.secondaryContainer };
    case "cancelled":
    case "disputed":
    case "blocked":
      return { fill: colors.error, text: colors.error, bg: colors.errorContainer };
    default:
      return { fill: colors.primary, text: colors.primary, bg: colors.surfaceContainerHigh };
  }
}

interface Props {
  progress: DealProgress;
  /** نسخة مضغوطة داخل بطاقة الدليل. */
  compact?: boolean;
}

/**
 * شريط تقدّم الصفقة (AQ-028) — بصري + نسبة مئوية + مكتمل/متبقٍ + الحالة.
 * لا يحسب شيئًا بنفسه: يعرض DealProgress المشتق من بيانات الصفقة الفعلية.
 */
export function DealProgressBar({ progress, compact = false }: Props) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic, compact), [isArabic, compact]);
  const tone = toneFor(progress.status);
  const percent = Math.max(0, Math.min(100, Math.round(progress.percent) || 0));
  const noteKey = STATUS_NOTE_KEY[progress.status];
  const blockKey = progress.status === "blocked" ? progress.blockReasonKeys[0] : undefined;

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.title}>{t("progress.title")}</Text>
        <View style={[styles.badge, { backgroundColor: tone.bg }]}>
          <Text style={[styles.badgeText, { color: tone.text }]}>{t(STATUS_KEY[progress.status])}</Text>
        </View>
        <Text style={[styles.percent, { color: tone.text }]}>{`${percent}%`}</Text>
      </View>

      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            { width: `${percent}%` as `${number}%`, backgroundColor: tone.fill },
          ]}
        />
      </View>

      <View style={styles.metaRow}>
        <Text style={styles.meta}>
          {t("progress.doneOf", { done: progress.doneCount, total: progress.totalCount })}
        </Text>
        {progress.remainingCount > 0 ? (
          <Text style={styles.meta}>{t("progress.remainingCount", { n: progress.remainingCount })}</Text>
        ) : null}
      </View>

      {noteKey ? <Text style={[styles.note, { color: tone.text }]}>{t(noteKey)}</Text> : null}
      {blockKey ? <Text style={[styles.note, { color: colors.error }]}>{t(blockKey)}</Text> : null}
    </View>
  );
}

function createStyles(isArabic: boolean, compact: boolean) {
  return StyleSheet.create({
    wrap: { gap: compact ? 4 : spacing.sm },
    head: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: 8,
    },
    title: {
      flex: 1,
      fontSize: compact ? 12 : typography.labelSm.fontSize,
      fontWeight: "800",
      color: colors.onSurface,
      textAlign: isArabic ? "right" : "left",
    },
    badge: {
      borderRadius: radius.full,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    badgeText: { fontSize: 10, fontWeight: "800" },
    percent: { fontSize: compact ? 13 : 15, fontWeight: "800", minWidth: 38, textAlign: isArabic ? "left" : "right" },
    track: {
      height: compact ? 7 : 10,
      borderRadius: radius.full,
      backgroundColor: colors.surfaceContainerHigh,
      overflow: "hidden",
      flexDirection: isArabic ? "row-reverse" : "row",
    },
    fill: { height: "100%", borderRadius: radius.full },
    metaRow: {
      flexDirection: isArabic ? "row-reverse" : "row",
      justifyContent: "space-between",
      gap: spacing.sm,
    },
    meta: {
      fontSize: 11,
      color: colors.onSurfaceVariant,
      textAlign: isArabic ? "right" : "left",
    },
    note: {
      fontSize: 11,
      fontWeight: "600",
      lineHeight: 17,
      textAlign: isArabic ? "right" : "left",
    },
  });
}
