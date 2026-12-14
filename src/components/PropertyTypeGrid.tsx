/**
 * PropertyTypeGrid.tsx — شبكة أزرار «نوع العقار» الموحّدة.
 * ----------------------------------------------------------------------------
 * حسب مواصفات Meta AI (رسالة تعديل أزرار نوع العقار):
 * - 3 أنواع ظاهرة افتراضيًا (فيلا - شقة - أرض) والباقي خلف «عرض الكل».
 * - جميع الكروت بارتفاع ثابت h-[100px] حتى لو النص سطرين.
 * - الأيقونة فوق النص ومتوسّطة تمامًا: justify-center + items-center + text-center.
 * - نفس المقاس والشكل للكل.
 * ----------------------------------------------------------------------------
 */

import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, radius, typography } from "../theme/tokens";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";
import type { PropertyType } from "../lib/types";

export interface PropertyTypeCard {
  key: PropertyType;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
}

const ICON_BY_KEY: Record<PropertyType, keyof typeof Ionicons.glyphMap> = {
  villa: "business-outline",
  apartment: "home-outline",
  land: "grid-outline",
  office: "briefcase-outline",
  farm: "leaf-outline",
  shop: "storefront-outline",
  showroom: "albums-outline",
  warehouse: "cube-outline",
  building: "business-outline",
};

interface PropertyTypeGridProps {
  cards: PropertyTypeCard[];
  value: PropertyType | null;
  onSelect: (key: PropertyType) => void;
  defaultVisible?: number;
}

export function PropertyTypeGrid({ cards, value, onSelect, defaultVisible = 3 }: PropertyTypeGridProps) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? cards : cards.slice(0, defaultVisible);
  const hasMore = cards.length > defaultVisible;

  return (
    <View style={styles.grid}>
      {visible.map((c) => (
        <Pressable
          key={c.key}
          style={({ pressed }) => [styles.card, value === c.key && styles.cardActive, pressed && { opacity: 0.85 }]}
          onPress={() => onSelect(c.key)}
          accessibilityRole="button"
          accessibilityLabel={c.label}
          accessibilityState={{ selected: value === c.key }}
        >
          <Ionicons name={c.icon ?? ICON_BY_KEY[c.key]} size={26} color={value === c.key ? colors.secondary : colors.onSurfaceVariant} />
          <Text numberOfLines={2} style={[styles.cardLabel, value === c.key && styles.cardLabelActive]}>
            {c.label}
          </Text>
        </Pressable>
      ))}

      {hasMore &&
        (expanded ? (
          <Pressable style={({ pressed }) => [styles.card, styles.moreCard, pressed && { opacity: 0.85 }]} onPress={() => setExpanded(false)} accessibilityRole="button" accessibilityLabel={t("home.showLess")}>
            <Ionicons name="chevron-up-outline" size={26} color={colors.onSurfaceVariant} />
            <Text style={styles.moreLabel}>{t("home.showLess")}</Text>
          </Pressable>
        ) : (
          <Pressable style={({ pressed }) => [styles.card, styles.moreCard, pressed && { opacity: 0.85 }]} onPress={() => setExpanded(true)} accessibilityRole="button" accessibilityLabel={t("home.seeAll")}>
            <Ionicons name="apps-outline" size={26} color={colors.secondary} />
            <Text style={styles.moreLabel}>{t("home.seeAll")}</Text>
          </Pressable>
        ))}
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    grid: {
      flexDirection: isArabic ? "row-reverse" : "row",
      flexWrap: "wrap",
      gap: spacing.sm,
    },
    card: {
      flexGrow: 1,
      flexBasis: "30%",
      height: 100,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: spacing.xs,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      backgroundColor: colors.surfaceContainerLowest,
    },
    cardActive: { borderColor: colors.secondary, backgroundColor: colors.secondaryContainer },
    cardLabel: {
      fontSize: typography.bodyMd.fontSize,
      color: colors.onSurfaceVariant,
      textAlign: "center",
      lineHeight: 20,
    },
    cardLabelActive: { color: colors.onSecondaryContainer, fontWeight: "600" },
    moreCard: {
      borderStyle: "dashed",
      borderColor: colors.secondary,
      backgroundColor: colors.surfaceContainerLow,
    },
    moreLabel: {
      fontSize: typography.labelSm.fontSize,
      color: colors.secondary,
      textAlign: "center",
      lineHeight: 20,
      fontWeight: "600",
    },
  });
}