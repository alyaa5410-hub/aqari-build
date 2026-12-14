import React, { useCallback, useMemo, useState } from "react";
import { View, Text, StyleSheet, FlatList } from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography } from "../../src/theme/tokens";
import { PropertyCard } from "../../src/components/PropertyCard";
import { getDataService } from "../../src/lib/dataService";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import type { Listing } from "../../src/lib/types";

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
        })
        .catch(() => {
          setListings([]);
          setLoaded(true);
        });
      svc.getOfficePremiumMap().then(setOfficePremiumMap).catch(() => {});
    }, [])
  );

  const toggleFavorite = async (listingId: string) => {
    const svc = getDataService();
    await svc.toggleFavorite(svc.currentUserId, listingId);
    setListings((prev) => prev.filter((l) => l.id !== listingId));
  };

  return (
    <View style={styles.screen}>
      <Text style={styles.header}>{t("favorites.header")}</Text>

      {loaded && listings.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="heart-outline" size={48} color={colors.outlineVariant} />
          <Text style={styles.emptyText}>{t("favorites.empty")}</Text>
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
  emptyText: { color: colors.onSurfaceVariant, fontSize: typography.bodyMd.fontSize },
  });
}
