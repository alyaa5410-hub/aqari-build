import React, { useEffect, useMemo, useState } from "react";
import { ForwardChevron } from "../src/components/ui";
import { View, Text, FlatList, StyleSheet, Pressable, ActivityIndicator, TextInput, Image } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { getDataService } from "../src/lib/dataService";
import { formatPrice } from "../src/lib/format";
import type { LawyerDirectoryItem } from "../src/lib/types";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import { isCurrentlyFeatured } from "../src/lib/featured";

/** ترتيب الدليل المتاح للمستخدم: الأفضل تقييمًا / الأقل سعرًا / الأكثر عمليات منجزة. */
type SortKey = "rating" | "price" | "completed";

const SORT_LABELS: Record<SortKey, string> = {
  rating: "lawyers.sortRating",
  price: "lawyers.sortPrice",
  completed: "lawyers.sortCompleted",
};

/** خدمات المحامي المعروضة في الدليل (الفلترة حسب الخدمات المعلنة). */
type ServiceKey = "consultation" | "verification" | "drafting";

const SERVICE_LABELS: Record<ServiceKey, string> = {
  consultation: "lawyers.serviceConsultation",
  verification: "lawyers.serviceVerification",
  drafting: "lawyers.serviceDrafting",
};

function hasService(item: LawyerDirectoryItem, key: ServiceKey): boolean {
  if (key === "consultation") return item.verification.consultationFee != null;
  if (key === "verification") return item.verification.verificationFee != null;
  return item.verification.draftingFee != null;
}

/**
 * دليل المحامين العام — يجيب عن "كيف يجد العميل محاميًا موثوقًا بخدماته"):
 * كل محامٍ معتمد إداريًا (lawyer_verifications approved) يظهر هنا مع:
 *   * خدمات معلنة الأسعار — وأدنى سعر ظاهر "ابتداءً من" (أفضل سعر).
 *   * متوسط تقييمات مرتبطة بصفقات حقيقية (lawyer_reviews) وعددها.
 *   * عدد المعاملات المنجزة (الصفقات التي بلغت contract_generated بتوثيقه).
 * بحث نصي + فلترة بالمدينة ونوع الخدمة + ترتيب (تقييم/سعر/عمليات).
 */
export default function LawyersScreen() {
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [items, setItems] = useState<LawyerDirectoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [isApprovedLawyer, setIsApprovedLawyer] = useState(false);
  const [query, setQuery] = useState("");
  const [city, setCity] = useState<string | null>(null);
  const [services, setServices] = useState<Set<ServiceKey>>(new Set());
  const [sort, setSort] = useState<SortKey>("rating");

  const [reloadNonce, setReloadNonce] = useState(0);
  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    svc
      .listLawyerDirectory()
      .then(setItems)
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadNonce]);

  // هل زائر الدليل محامٍ معتمد أصلاً؟ يحدّد نص الزر (اعتماد أم إدارة الملف).
  // فشل الجلب لا يجب أن يمنع ظهور الدليل ولا زر الاعتماد.
  useEffect(() => {
    const uid = svc.currentUserId;
    if (!uid) return;
    Promise.all([svc.getProfile(uid), svc.getLawyerVerification(uid)])
      .then(([p, v]) => setIsApprovedLawyer(Boolean(p?.isLawyer || v?.status === "approved")))
      .catch(() => {});
  }, [svc]);

  const cities = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) {
      if (it.verification.city?.trim()) set.add(it.verification.city.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b, "ar"));
  }, [items]);

  const toggleService = (key: ServiceKey) => {
    setServices((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = items.filter((it) => {
      if (city && it.verification.city?.trim() !== city) return false;
      if (services.size > 0 && ![...services].every((s) => hasService(it, s))) return false;
      if (!q) return true;
      const haystack = [
        it.profile.fullName,
        it.verification.firmName,
        it.verification.specialization,
        it.verification.city,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
    return [...filtered].sort((a, b) => {
      if (sort === "price") {
        const pa = a.bestPrice ?? Number.POSITIVE_INFINITY;
        const pb = b.bestPrice ?? Number.POSITIVE_INFINITY;
        if (pa !== pb) return pa - pb;
      }
      if (sort === "completed") {
        if (a.completedCount !== b.completedCount) return b.completedCount - a.completedCount;
      }
      if (a.rating !== b.rating) return b.rating - a.rating;
      if (a.reviewCount !== b.reviewCount) return b.reviewCount - a.reviewCount;
      return (a.profile.fullName || "").localeCompare(b.profile.fullName || "", "ar");
    });
  }, [items, query, city, services, sort]);

  const Chip = ({
    label,
    active,
    onPress,
    small,
  }: {
    label: string;
    active: boolean;
    onPress: () => void;
    small?: boolean;
  }) => {
    return (
      <Pressable style={[styles.chip, active && styles.chipActive, small && styles.chipSmall]} onPress={onPress}>
        <Text style={[styles.chipText, active && styles.chipTextActive, small && styles.chipTextSmall]}>{label}</Text>
      </Pressable>
    );
  };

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
      data={visible}
      keyExtractor={(item) => item.profile.id}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={styles.header}>
          <Text style={styles.lead}>{t("lawyers.lead")}</Text>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={16} color={colors.outline} />
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder={t("lawyers.searchPlaceholder")}
              placeholderTextColor={colors.outline}
              textAlign={isArabic ? "right" : "left"}
            />
            {query ? (
              <Pressable onPress={() => setQuery("")} hitSlop={10} accessibilityRole="button" accessibilityLabel={t("common.delete")}>
                <Ionicons name="close-circle" size={18} color={colors.outline} />
              </Pressable>
            ) : null}
          </View>

          {cities.length > 0 && (
            <View style={styles.chipsRow}>
              <Chip label={t("lawyers.allCities")} active={city === null} onPress={() => setCity(null)} />
              {cities.map((c) => (
                <Chip key={c} label={c} active={city === c} onPress={() => setCity(city === c ? null : c)} />
              ))}
            </View>
          )}

          <View style={styles.chipsRow}>
            {(Object.keys(SERVICE_LABELS) as ServiceKey[]).map((key) => (
              <Chip
                key={key}
                label={t(SERVICE_LABELS[key])}
                active={services.has(key)}
                onPress={() => toggleService(key)}
              />
            ))}
          </View>

          <View style={styles.sortRow}>
            <Text style={styles.sortLabel}>{t("lawyers.sortBy")}</Text>
            {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
              <Chip key={key} label={t(SORT_LABELS[key])} active={sort === key} onPress={() => setSort(key)} small />
            ))}
          </View>

          {/* زر انضمام/إدارة: يوصل المحامي مباشرة لرفع أوراق اعتماده بدل أن
              يبحث عنها في "حسابي" — الاعتماد يبقى إداريًا بعد مراجعة الأوراق. */}
          <Pressable style={styles.joinCard} onPress={() => router.push("/lawyer/apply")}>
            <View style={styles.joinIcon}>
              <Ionicons
                name={isApprovedLawyer ? "settings-outline" : "ribbon-outline"}
                size={20}
                color={colors.secondary}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.joinTitle}>
                {isApprovedLawyer ? t("lawyers.manageCta") : t("lawyers.registerCta")}
              </Text>
              {!isApprovedLawyer && <Text style={styles.joinHint}>{t("lawyers.registerCtaHint")}</Text>}
            </View>
            <ForwardChevron size={18} color={colors.secondary} />
          </Pressable>
        </View>
      }
      ListEmptyComponent={
        <View style={styles.centered}>
          <Ionicons name="briefcase-outline" size={34} color={colors.onSurfaceVariant} />
          <Text style={styles.emptyText}>{loadError ? t("common.loadError") : t("lawyers.empty")}</Text>
          {loadError ? (
            <Pressable style={styles.retryButton} onPress={() => setReloadNonce((n) => n + 1)} accessibilityRole="button">
              <Text style={styles.retryButtonText}>{t("common.retry")}</Text>
            </Pressable>
          ) : items.length > 0 ? (
            <Pressable
              style={styles.retryButton}
              onPress={() => { setQuery(""); setCity(null); setServices(new Set()); }}
              accessibilityRole="button"
            >
              <Text style={styles.retryButtonText}>{t("lawyers.allCities")}</Text>
            </Pressable>
          ) : null}
        </View>
      }
      renderItem={({ item }) => {
        const { profile, verification, firm, rating, reviewCount, completedCount, bestPrice } = item;
        const isFirm = verification.kind === "firm";
        return (
          <Pressable style={styles.card} onPress={() => router.push(`/lawyer/${profile.id}`)}>
            <View style={styles.cardHeader}>
              <View style={styles.avatar}>
                {profile.avatarUrl ? (
                  <Image source={{ uri: profile.avatarUrl }} style={styles.avatarImage} />
                ) : (
                  <Ionicons name="ribbon-outline" size={20} color={colors.primary} />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {isFirm ? verification.firmName ?? profile.fullName : verification.fullName ?? profile.fullName}
                </Text>
                <View style={styles.metaRow}>
                  <Text style={styles.metaText} numberOfLines={1}>
                    {isFirm
                      ? t("lawyers.firm", { name: profile.fullName ?? "" })
                      : firm
                        ? t("lawyers.inOffice", { name: firm.name })
                        : t("lawyers.freelance")}
                  </Text>
                </View>
              </View>
              {(isFirm || firm) && (
                <View style={styles.badge}>
                  <Ionicons name="business-outline" size={12} color={colors.onSecondaryContainer} />
                  <Text style={styles.badgeText}>{t("type.office")}</Text>
                </View>
              )}
              {Boolean(profile.isPremium && isCurrentlyFeatured(profile.premiumUntil ?? null)) && (
                <View style={styles.premiumBadge}>
                  <Ionicons name="diamond" size={12} color={colors.onPrimary} />
                  <Text style={styles.premiumBadgeText}>{t("lawyers.premiumBadge")}</Text>
                </View>
              )}
            </View>

            {verification.specialization ? (
              <Text style={styles.desc} numberOfLines={1}>
                {t("lawyers.specialization", { name: verification.specialization })}
              </Text>
            ) : null}

            <View style={styles.cityRow}>
              <Ionicons name="location-outline" size={13} color={colors.onSurfaceVariant} />
              <Text style={styles.cityText}>{verification.city?.trim() || t("lawyers.cityUnknown")}</Text>
              {bestPrice != null && (
                <View style={styles.pricePill}>
                  <Text style={styles.pricePillText}>{t("lawyers.fromPrice", { price: formatPrice(bestPrice, "SDG") })}</Text>
                </View>
              )}
            </View>

            <View style={styles.statsRow}>
              <View style={styles.statsGroup}>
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
                    <Text style={styles.statsText}>{rating.toFixed(1)} · {t("lawyers.reviewCount", { count: reviewCount })}</Text>
                  </>
                ) : (
                  <Text style={styles.statsText}>{t("lawyers.noReviews")}</Text>
                )}
                <Text style={styles.statsText}> · {t("lawyers.dealsDone", { count: completedCount })}</Text>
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
  header: { gap: spacing.sm },
  lead: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 21 },
  searchBar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
  },
  searchInput: { flex: 1, fontSize: typography.bodyMd.fontSize, color: colors.onSurface },
  chipsRow: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.xs },
  chip: {
    minHeight: 44,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    backgroundColor: colors.surfaceContainerLowest,
  },
  chipActive: { backgroundColor: colors.secondary, borderColor: colors.secondary },
  chipText: { fontSize: 13, color: colors.onSurfaceVariant },
  chipTextActive: { color: colors.onSecondary ?? "#fff", fontWeight: "700" },
  chipSmall: { paddingHorizontal: spacing.sm, paddingVertical: 4 },
  chipTextSmall: { fontSize: 12 },
  sortRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", flexWrap: "wrap", gap: spacing.xs, marginTop: 2 },
  sortLabel: { fontSize: 13, color: colors.onSurfaceVariant, marginEnd: 4 },
  joinCard: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.secondary,
    backgroundColor: colors.surfaceContainerLowest,
  },
  joinIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: colors.secondaryContainer,
    alignItems: "center",
    justifyContent: "center",
  },
  joinTitle: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  joinHint: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18, marginTop: 2 },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarImage: { width: 44, height: 44, borderRadius: radius.full },
  name: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  metaRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: 4 },
  metaText: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: { fontSize: 12, fontWeight: "700", color: colors.onSecondaryContainer },
  premiumBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  premiumBadgeText: { fontSize: 12, fontWeight: "700", color: colors.onPrimary },
  desc: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  cityRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4 },
  cityText: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant, flex: 1 },
  pricePill: {
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pricePillText: { fontSize: 12, fontWeight: "700", color: colors.onSecondaryContainer },
  statsRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between" },
  statsGroup: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  stars: { flexDirection: "row" },
  statsText: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant },
  emptyText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center" },
  retryButton: { minHeight: 48, justifyContent: "center", paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: colors.primary },
  retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  });
}