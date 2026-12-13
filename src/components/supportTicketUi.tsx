import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { colors, spacing, radius } from "../theme/tokens";
import { useT } from "../lib/i18n";
import type { SupportTicketPriority, SupportTicketStatus } from "../lib/types";

/** مفاتيح i18n لعرض أولوية/حالة/تصنيف تذكرة الدعم — مشتركة بين شاشة الدعم ولوحة الإدارة. */
export const SUPPORT_PRIORITY_LABEL_KEY: Record<SupportTicketPriority, string> = {
  standard: "support.priorityStandard",
  priority: "support.priorityPriority",
  dedicated: "support.priorityDedicated",
};

export const SUPPORT_STATUS_LABEL_KEY: Record<SupportTicketStatus, string> = {
  open: "support.statusOpen",
  answered: "support.statusAnswered",
  closed: "support.statusClosed",
};

export const SUPPORT_CATEGORY_LABEL_KEY: Record<string, string> = {
  general: "support.catGeneral",
  account: "support.catAccount",
  listing: "support.catListing",
  deal: "support.catDeal",
  payment: "support.catPayment",
  technical: "support.catTechnical",
  other: "support.catOther",
};

export const SUPPORT_CATEGORIES = Object.keys(SUPPORT_CATEGORY_LABEL_KEY);

/** شارة أولوية التذكرة: المخصص أبرز، ثم الأولوية، ثم العادية. */
export function SupportPriorityBadge({ priority }: { priority: SupportTicketPriority }) {
  const t = useT();
  const style =
    priority === "dedicated" ? styles.dedicated : priority === "priority" ? styles.priority : styles.standard;
  const textStyle =
    priority === "dedicated"
      ? styles.dedicatedText
      : priority === "priority"
        ? styles.priorityText
        : styles.standardText;
  const labelKey = SUPPORT_PRIORITY_LABEL_KEY[priority] ?? SUPPORT_PRIORITY_LABEL_KEY.standard;
  return (
    <View style={[styles.badge, style]} accessibilityLabel={t(labelKey)}>
      <Text style={[styles.badgeText, textStyle]}>{t(labelKey)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  badgeText: { fontSize: 12, fontWeight: "700", textAlign: "center" },
  dedicated: { backgroundColor: colors.secondary, borderColor: colors.secondary },
  dedicatedText: { color: colors.onSecondary },
  priority: { backgroundColor: colors.secondaryContainer, borderColor: colors.secondary },
  priorityText: { color: colors.onSecondaryContainer },
  standard: { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant },
  standardText: { color: colors.onSurfaceVariant },
});
