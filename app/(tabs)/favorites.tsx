import React, { useCallback, useMemo, useState } from "react";
import { View, Text, StyleSheet, FlatList, ActivityIndicator, Pressable } from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { PropertyCard } from "../../src/components/PropertyCard";
import { getDataService } from "../../src/lib/dataService";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import type { Listing } from "../../src/lib/types";
import { loadCached, saveCached, favoritesCacheKey } from "../../src/lib/offlineCache";
import { CachedDataNotice } from "../../src/components/OfflineBanner";
import { notifyAlert } from "../../src/lib/dialogs";
import { SkeletonList } from "../../src/components/ui";

/**
 * كانت هذه الشاشة نصًا ثابتًا فارغًا دومًا بلا أي منطق فعلي — لا علاقة لها
 * بزر القلب في PropertyCard (الذي بدوره لم يكن يفعل شيئًا). الآن تعرض
 * المفضلة الحقيقية، وتُحدَّث في كل مرة تُفتح الشاشة (useFocusEffect) حتى
 * تعكس تبديلات القلب من الشاشة الرئيسية فورًا.
 */
export default function FavoritesScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [listings, setListings] = useState<Listing[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [officePremiumMap, setOfficePremiumMap] = useState<Record<string, boolean>>({});
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useFocusEffect(
    useCallback(() => {
      const svc = getDataService();
      // الفشل كان يُبقي loaded=false إلى الأبد — فلا حالة فارغة ولا قائمة، شاشة
      // شبه بيضاء. نعتبر التحميل منتهيًا في الحالتين حتى تظهر رسالة "لا مفضلة".
      svc
        .listFavoriteListings(svc.currentUserId)
        .then((l) => {
          setListings(l);
          setLoaded(true);
          setLoadFailed(false);
          setCachedAt(null);
          saveCached(favoritesCacheKey(svc.currentUserId), l);
        })
        .catch(async () => {
          const cached = await loadCached<Listing[]>(favoritesCacheKey(svc.currentUserId));
          setListings(cached?.data ?? []);
          setCachedAt(cached?.savedAt ?? null);
          setLoadFailed(!cached);
          setLoaded(true);
        });
      svc.getOfficePremiumMap().then(setOfficePremiumMap).catch(() => {});
    }, [reloadKey])
  );

  const toggleFavorite = async (listingId: string) => {
    const svc = getDataService();
    try {
      await svc.toggleFavorite(svc.currentUserId, listingId);
      setListings((prev) => prev.filter((l) => l.id !== listingId));
    } catch {
      // يبقى العنصر ظاهرًا عند فشل الشبكة بدل اختفائه كذبًا، ويُقال للمستخدم.
      notifyAlert(t("common.loadError"), t("profile.tryAgain"));
    }
  };

  return (
    <View style={styles.screen}>
      <Text style={styles.header}>{t("favorites.header")}</Text>
      {cachedAt ? <CachedDataNotice savedAt={cachedAt} /> : null}

      {!loaded ? (
        <SkeletonList rows={2} />
      ) : loadFailed && listings.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="cloud-offline-outline" size={48} color={colors.outlineVariant} />
          <Text style={styles.emptyText}>{t("common.loadError")}</Text>
          <Pressable style={styles.emptyButton} onPress={() => { setLoaded(false); setReloadKey((k) => k + 1); }} accessibilityRole="button" accessibilityLabel={t("common.retry")}>
            <Text style={styles.emptyButtonText}>{t("common.retry")}</Text>
          </Pressable>
        </View>
      ) : loaded && listings.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="heart-outline" size={48} color={colors.outlineVariant} />
          <Text style={styles.emptyText}>{t("favorites.empty")}</Text>
          <Text style={styles.emptyHint}>{t("ux.favoritesEmptyHint")}</Text>
          <Pressable style={styles.emptyButton} onPress={() => router.push("/(tabs)")} accessibilityRole="button" accessibilityLabel={t("ux.browseProperties")}>
            <Text style={styles.emptyButtonText}>{t("ux.browseProperties")}</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={listings}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: spacing.containerMargin, paddingBottom: spacing.containerMargin + 72, gap: spacing.md }}
          renderItem={({ item }) => (
            <PropertyCard
              listing={item}
              onPress={() => router.push(`/listing/${item.id}`)}
              isFavorited
              onToggleFavorite={() => toggleFavorite(item.id)}
              isPremiumOffice={Boolean(item.officeId && officePremiumMap[item.officeId])}
            />
          )}
        />
      )}
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56 },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", paddingHorizontal: spacing.containerMargin },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  emptyText: { color: colors.onSurface, fontWeight: "700", fontSize: typography.bodyLg.fontSize },
  emptyHint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: "center", paddingHorizontal: spacing.xl, lineHeight: 20 },
  emptyButton: { minHeight: 48, justifyContent: "center", backgroundColor: colors.primary, borderRadius: radius.full, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, marginTop: spacing.sm },
  emptyButtonText: { color: colors.onPrimary, fontWeight: "700" },
  });
}
