import React from "react";
import { Pressable, Text, StyleSheet, View } from "react-native";
import { colors, radius, typography, spacing } from "../theme/tokens";
import { formatApprovalBadge } from "../lib/approvalBadge";
import { useIsArabic } from "../lib/language";

interface Props {
  label: string;
  active?: boolean;
  onPress?: () => void;
  /**
   * عدد عناصر تنتظر هذا التبويب. 0 أو undefined => بلا شارة.
   *
   * الفرق عن center icon badge في مركز الإشعارات: هناك الإشعار يُقرأ مرة
   * ويمسح. هنا الرقم يعني «ما زال مفتوحاً» — طلب توثيق أو نزاع لم يُحسم بعد،
   * وهو سبب فتح اللوحة أصلاً. لذلك نمرّر العدّاد كـ prop بدل قراءة حالة عامّة
   * داخل المكوّن: يبقى Chip مكسور المعرفة عن العودة للقاعدة.
   */
  badge?: number;
}

export function Chip({ label, active, onPress, badge }: Props) {
  const isArabic = useIsArabic();
  const badgeText = formatApprovalBadge(badge);
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={badgeText !== null ? `${label} (${badgeText})` : label}
      accessibilityState={{ selected: Boolean(active), disabled: !onPress }}
      style={({ pressed }) => [
        styles.chip,
        pressed && { opacity: 0.75 },
        { flexDirection: isArabic ? "row-reverse" : "row" },
        {
          backgroundColor: active ? colors.secondaryContainer : colors.surfaceContainerLow,
          borderColor: active ? colors.secondary : colors.outlineVariant,
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[styles.label, { color: active ? colors.onSecondaryContainer : colors.onSurfaceVariant }]}
      >
        {label}
      </Text>
      {badgeText !== null ? (
        <View style={[styles.badge, { backgroundColor: colors.error }]}>
          <Text style={styles.badgeText}>{badgeText}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    maxWidth: "100%",
    minHeight: 44,
    justifyContent: "center",
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    borderWidth: 1,
    alignItems: "center",
  },
  label: {
    flexShrink: 1,
    fontSize: typography.labelSm.fontSize,
    fontWeight: "600",
  },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  badgeText: {
    color: colors.onError,
    fontSize: 12,
    fontWeight: "700",
  },
});
