import React, { useEffect, useMemo, useState } from "react";
import { ForwardChevron } from "../src/components/ui";
import { View, Text, FlatList, StyleSheet, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { PremiumAvatar } from "../src/components/PremiumAvatar";
import { getDataService } from "../src/lib/dataService";
import { isLifetimePremium, isCurrentlyFeatured } from "../src/lib/featured";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import type { OfficeDirectoryItem } from "../src/lib/officeRanking";

/**
 * دليل المكاتب العام — يجيب على سؤال "كيف يظهر المكتب المميز للجميع عند
 * النشر؟": شاشة يفتحها أي زائر من الرئيسية، تعرض كل المكاتب مرتّبة وفق
 * قاعدة الترتيب (officeRanking.ts): المميزة متصدرة (شركة رؤية "مميزة مدى
 * الحياة" في القمة)، ثم بتقييم وآراء العملاء. بالضغط تنفتح صفحة المكتب.
 */
export default function OfficesScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [items, setItems] = useState<OfficeDirectoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [reloadNonce, setReloadNonce] = useState(0);
  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    getDataService()
      .listOfficesDirectory()
      .then(setItems)
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [reloadNonce]);

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={items}
      keyExtractor={(item) => item.office.id}
      ListHeaderComponent={
        <Text style={styles.subtitle}>{t("offices.subtitle")}</Text>
      }
      ListEmptyComponent={
        <View style={styles.centered}>
          <Ionicons name="business-outline" size={34} color={colors.onSurfaceVariant} />
          <Text style={styles.emptyText}>{loadError ? t("common.loadError") : t("offices.empty")}</Text>
          {loadError && (
            <Pressable style={styles.retryButton} onPress={() => setReloadNonce((n) => n + 1)} accessibilityRole="button">
              <Text style={styles.retryButtonText}>{t("common.retry")}</Text>
            </Pressable>
          )}
        </View>
      }
      renderItem={({ item }) => {
        const { office, rating, reviewCount } = item;
        const lifetime = isLifetimePremium(office.premiumUntil);
        const premiumActive = office.isPremium && isCurrentlyFeatured(office.premiumUntil);
        return (
          <Pressable style={styles.card} onPress={() => router.push(`/office/${office.id}`)}>
            <View style={styles.cardHeader}>
              <PremiumAvatar
                uri={office.logoUrl}
                size={44}
                premium={premiumActive}
                shape="rounded"
                icon="business-outline"
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={2}>
                  {office.name}
                </Text>
                {office.directorName ? (
                  <Text style={styles.director} numberOfLines={1}>
                    {t("offices.director", { name: office.directorName })}
                  </Text>
                ) : null}
              </View>
              {premiumActive && (
                <View style={[styles.badge, styles.badgeShrink, lifetime && styles.badgeLifetime]}>
                  <Ionicons
                    name="checkmark-circle"
                    size={13}
                    color={lifetime ? "#fff" : colors.onSecondaryContainer}
                  />
                  <Text style={[styles.badgeText, lifetime && styles.badgeTextLifetime]}>
                    {lifetime ? t("offices.lifetimePremium") : t("card.trustedOffice")}
                  </Text>
                </View>
              )}
            </View>

            {office.description ? (
              <Text style={styles.description} numberOfLines={2}>
                {office.description}
              </Text>
            ) : null}

            {office.city ? (
              <View style={styles.cityRow}>
                <Ionicons name="location-outline" size={13} color={colors.onSurfaceVariant} />
                <Text style={styles.cityText}>{office.city}</Text>
              </View>
            ) : null}

            <View style={styles.statsRow}>
              <View style={styles.ratingGroup}>
                {rating > 0 ? (
                  <>
                    <View style={styles.stars}>
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Ionicons
                          key={i}
                          name={i < Math.round(rating) ? "star" : "star-outline"}
                          size={13}
                          color={colors.secondary}
                        />
                      ))}
                    </View>
                    <Text style={styles.statsText}>{rating.toFixed(1)}</Text>
                  </>
                ) : (
                  <Text style={styles.statsText}>{t("offices.noReviews")}</Text>
                )}
                <Text style={styles.statsText}> · {t("offices.reviewCount", { count: reviewCount })}</Text>
              </View>
              <ForwardChevron size={16} color={colors.onSurfaceVariant} />
            </View>
          </Pressable>
        );
      }}
    />
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, padding: spacing.xl },
  content: { padding: spacing.containerMargin, gap: spacing.md },
  subtitle: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
  name: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  director: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  badge: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeLifetime: { backgroundColor: colors.secondary },
  badgeText: { fontSize: 12, fontWeight: "700", color: colors.onSecondaryContainer },
  badgeTextLifetime: { color: colors.onSecondary ?? "#fff" },
  description: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  cityRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4 },
  cityText: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant },
  statsRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between" },
  ratingGroup: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
  stars: { flexDirection: "row" },
  statsText: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant },
  emptyText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center" },
  retryButton: { minHeight: 48, justifyContent: "center", paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: colors.primary },
  retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  badgeShrink: { flexShrink: 1 },
  });
}