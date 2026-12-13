/**
 * ui.tsx — مكوّنات اتجاه/حالة موحّدة (المرحلة 16: التصميم والتنسيق).
 * الاتجاه يُحسب مرة واحدة هنا بدل اجتهاد كل شاشة: في العربية «التالي/فتح»
 * يشير لليسار والرجوع لليمين، وفي الإنجليزية العكس. لا ألوان جديدة —
 * كلها من tokens الهوية الحالية.
 */
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, radius, spacing, typography } from "../theme/tokens";
import { useIsArabic } from "../lib/language";
import { useT } from "../lib/i18n";

/** سهم «افتح/التالي» في نهاية صف قائمة. */
export function ForwardChevron({ size = 18, color = colors.outline }: { size?: number; color?: string }) {
  const isArabic = useIsArabic();
  return <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={size} color={color} />;
}

/** سهم الرجوع (بداية الشاشة في اتجاه اللغة). */
export function BackChevron({ size = 20, color = colors.onSurface }: { size?: number; color?: string }) {
  const isArabic = useIsArabic();
  return <Ionicons name={isArabic ? "chevron-forward" : "chevron-back"} size={size} color={color} />;
}

/** هيكل تحميل لقوائم العقارات بدل دوّارة وحيدة بلا نص. */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  const t = useT();
  const isArabic = useIsArabic();
  const lineAlign = { alignSelf: isArabic ? ("flex-end" as const) : ("flex-start" as const) };
  return (
    <View style={styles.skeletonWrap} accessibilityLabel={t("common.loading")} accessibilityLiveRegion="polite">
      {Array.from({ length: rows }).map((_, i) => (
        <View key={i} style={styles.skeletonCard}>
          <View style={styles.skeletonImage} />
          <View style={[styles.skeletonLineWide, lineAlign]} />
          <View style={[styles.skeletonLineNarrow, lineAlign]} />
        </View>
      ))}
      <Text style={styles.stateHint}>{t("common.loading")}</Text>
    </View>
  );
}

/** حالة موحّدة: تحميل/فراغ/خطأ — أيقونة + عنوان + تلميح + زر إجراء اختياري. */
export function ScreenState({
  icon,
  title,
  hint,
  actionLabel,
  onAction,
  loading,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
  loading?: boolean;
}) {
  return (
    <View style={styles.stateWrap} accessibilityLiveRegion="polite">
      {loading ? (
        <ActivityIndicator color={colors.secondary} size="large" />
      ) : icon ? (
        <View style={styles.stateIcon}>
          <Ionicons name={icon} size={28} color={colors.secondary} />
        </View>
      ) : null}
      <Text style={styles.stateTitle}>{title}</Text>
      {hint ? <Text style={styles.stateHint}>{hint}</Text> : null}
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          style={({ pressed }) => [styles.stateButton, pressed && { opacity: 0.85 }]}
        >
          <Text style={styles.stateButtonText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  skeletonWrap: { gap: spacing.md, paddingVertical: spacing.sm },
  skeletonCard: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    backgroundColor: colors.surfaceContainerLowest,
  },
  skeletonImage: { height: 140, borderRadius: radius.md, backgroundColor: colors.surfaceContainerHigh },
  skeletonLineWide: { height: 16, borderRadius: radius.sm, backgroundColor: colors.surfaceContainerHigh, width: "70%" },
  skeletonLineNarrow: { height: 14, borderRadius: radius.sm, backgroundColor: colors.surfaceContainer, width: "45%" },
  stateWrap: { alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg },
  stateIcon: {
    width: 64,
    height: 64,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerLow,
    alignItems: "center",
    justifyContent: "center",
  },
  stateTitle: {
    fontSize: typography.headlineMd.fontSize,
    fontWeight: "700",
    color: colors.onSurface,
    textAlign: "center",
  },
  stateHint: {
    fontSize: typography.bodyMd.fontSize,
    lineHeight: 24,
    color: colors.onSurfaceVariant,
    textAlign: "center",
  },
  stateButton: {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    marginTop: spacing.xs,
  },
  stateButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
});
