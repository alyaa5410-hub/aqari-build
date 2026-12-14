import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, ScrollView, TextInput, StyleSheet, Pressable, Image } from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ListingsMap, type MapListingPin } from "../../src/components/LocationPicker";
import { colors, radius, spacing, typography } from "../../src/theme/tokens";
import { PropertyCard } from "../../src/components/PropertyCard";
import { PropertyTypeGrid } from "../../src/components/PropertyTypeGrid";
import { DrawerMenu } from "../../src/components/DrawerMenu";
import { FollowupCard } from "../../src/components/FollowupCard";
import { getDataService } from "../../src/lib/dataService";
import { logAuditEvent } from "../../src/lib/auditLog";
import { isCurrentlyFeatured } from "../../src/lib/featured";
import { rankSearchResults } from "../../src/lib/search";
import { useAppLanguage } from "../../src/lib/language";
import { formatPrice } from "../../src/lib/format";
import { useT, type TKey } from "../../src/lib/i18n";
import type { Listing, PropertyType, Profile } from "../../src/lib/types";

const PROPERTY_TYPES: { key: PropertyType; labelKey: TKey; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: "villa", labelKey: "type.villa", icon: "business-outline" },
  { key: "apartment", labelKey: "type.apartment", icon: "home-outline" },
  { key: "land", labelKey: "type.land", icon: "grid-outline" },
  { key: "office", labelKey: "type.office", icon: "briefcase-outline" },
  { key: "farm", labelKey: "type.farm", icon: "leaf-outline" },
  { key: "shop", labelKey: "type.shop", icon: "storefront-outline" },
  { key: "showroom", labelKey: "type.showroom", icon: "albums-outline" },
  { key: "warehouse", labelKey: "type.warehouse", icon: "cube-outline" },
  { key: "building", labelKey: "type.building", icon: "business-outline" },
];

export default function HomeScreen() {
  const router = useRouter();
  const [lang, toggleLang] = useAppLanguage();
  const isArabic = lang === "ar";
  const t = useT();
  const langLabel = lang === "ar" ? "EN" : "AR";
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [listings, setListings] = useState<Listing[]>([]);
  const [purpose, setPurpose] = useState<"sale" | "rent">("sale");
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [homeType, setHomeType] = useState<PropertyType | null>(null);
  const [homeView, setHomeView] = useState<"list" | "grid">("list");
  const [unreadCount, setUnreadCount] = useState(0);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [officePremiumMap, setOfficePremiumMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const svc = getDataService();
    svc.listListings().then(setListings);
    svc.listFavoriteListingIds(svc.currentUserId).then((ids) => setFavoriteIds(new Set(ids)));
    svc.getProfile(svc.currentUserId).then(setProfile);
    svc.getOfficePremiumMap().then(setOfficePremiumMap).catch(() => {});
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      getDataService()
        .unreadNotificationCount()
        .then((c) => {
          if (active) setUnreadCount(c);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [])
  );

  const filteredListings = listings.filter((l) => {
    if (l.purpose !== purpose) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const match =
        l.title.toLowerCase().includes(q) ||
        l.city.toLowerCase().includes(q) ||
        l.district.toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });

  const featured = filteredListings.filter((l) => isCurrentlyFeatured(l.featuredUntil));

  // نفس ترتيب البحث: مميز أولًا ثم الأحدث — نقطة ارتكاز مشتركة rankSearchResults.
  const rankedListings = useMemo(
    () =>
      rankSearchResults(filteredListings, (l) => Boolean(l.officeId && officePremiumMap[l.officeId])),
    [filteredListings, officePremiumMap]
  );

  // خريطة "خريطة العقارات": دبابيس تتبع نفس فلتر النتائج (شراء/إيجار + النوع +
  // البحث). تعرض عبر مكوّن Leaflet (WebView) المُجرَّب في شاشة الخريطة الكاملة —
  // على عكس react-native-maps الذي كان يبقي البلاطات فارغة فيزيل "المستطيل
  // الرمادي" من الرئيسية. على أندرويد البلاطات تمر عبر الوكيل المحلي نفسه.
  const mapPins = useMemo<MapListingPin[]>(
    () =>
      filteredListings
        .filter(
          (l) => l.exactLocation != null && Number.isFinite(l.exactLocation.lat) && Number.isFinite(l.exactLocation.lng)
        )
        .map((l) => ({
          id: l.id,
          lat: l.exactLocation!.lat,
          lng: l.exactLocation!.lng,
          title: l.title,
          priceLabel: formatPrice(l.price, l.currency),
          typeText: `${t(`type.${l.propertyType}`)} ${l.purpose === "sale" ? t("type.forSale") : t("type.forRent")}`,
        })),
    [filteredListings, t]
  );

  // البلاطات من OSM المباشر على كل المنصات — لا وكيل محلي (لا يوجد له سكربت).
  const mapTileUrl = undefined;

  const openListing = (listing: Listing) => {
    logAuditEvent(getDataService().currentUserId, "listing_viewed", { listingId: listing.id });
    router.push(`/listing/${listing.id}`);
  };

  const toggleFavorite = async (listingId: string) => {
    const svc = getDataService();
    const nowFavorited = await svc.toggleFavorite(svc.currentUserId, listingId);
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (nowFavorited) next.add(listingId);
      else next.delete(listingId);
      return next;
    });
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingBottom: 40 }}>
      <DrawerMenu visible={drawerVisible} onClose={() => setDrawerVisible(false)} />

      {/* Top App Bar — اتجاهه يتبع اللغة: عربي → زر القائمة يمين الشاشة */}
      <View style={[styles.topBar, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
        <View style={[styles.topBarSide, { justifyContent: isArabic ? "flex-end" : "flex-start", gap: spacing.md }]}>
          {isArabic ? (
            <>
              <Pressable style={styles.langChip} onPress={toggleLang} hitSlop={10}>
                <Text style={styles.langChipText}>{langLabel}</Text>
              </Pressable>
              <Pressable onPress={() => router.push("/notifications")} hitSlop={10}>
                <Ionicons name="notifications-outline" size={22} color={colors.primary} />
                {unreadCount > 0 ? (
                  <View style={styles.notifBadge}>
                    <Text style={styles.notifBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
                  </View>
                ) : null}
              </Pressable>
              {profile?.avatarUrl ? (
                <Pressable onPress={() => router.push("/(tabs)/profile")} hitSlop={8} accessibilityLabel="profile">
                  <Image source={{ uri: profile.avatarUrl }} style={styles.avatar} />
                </Pressable>
              ) : (
                <Pressable onPress={() => router.push("/(tabs)/profile")} hitSlop={8} accessibilityLabel="profile">
                  <View style={styles.avatar} />
                </Pressable>
              )}
            </>
          ) : (
            <>
              {profile?.avatarUrl ? (
                <Pressable onPress={() => router.push("/(tabs)/profile")} hitSlop={8} accessibilityLabel="profile">
                  <Image source={{ uri: profile.avatarUrl }} style={styles.avatar} />
                </Pressable>
              ) : (
                <Pressable onPress={() => router.push("/(tabs)/profile")} hitSlop={8} accessibilityLabel="profile">
                  <View style={styles.avatar} />
                </Pressable>
              )}
              <Pressable onPress={() => router.push("/notifications")} hitSlop={10}>
                <Ionicons name="notifications-outline" size={22} color={colors.primary} />
                {unreadCount > 0 ? (
                  <View style={styles.notifBadge}>
                    <Text style={styles.notifBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
                  </View>
                ) : null}
              </Pressable>
              <Pressable style={styles.langChip} onPress={toggleLang} hitSlop={10}>
                <Text style={styles.langChipText}>{langLabel}</Text>
              </Pressable>
            </>
          )}
        </View>
        <Text style={styles.appTitle} numberOfLines={2}>{t("home.title")}</Text>
        <View style={[styles.topBarSide, { justifyContent: isArabic ? "flex-start" : "flex-end" }]}>
          <Pressable onPress={() => setDrawerVisible(true)} hitSlop={12}>
            <Ionicons name="menu" size={24} color={colors.primary} />
          </Pressable>
        </View>
      </View>

      <View style={styles.content}>
        <Text style={styles.hero}>{t("home.hero")}</Text>

        <FollowupCard />

        <View style={[styles.quickRow, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
          <Pressable style={styles.quickCard} onPress={() => router.push("/offices")}>
            <View style={styles.quickCardIcon}>
              <Ionicons name="business-outline" size={20} color={colors.onSecondary} />
            </View>
            <Text style={styles.quickCardTitle} numberOfLines={1}>{t("home.officesTitle")}</Text>
            <Text style={styles.quickCardSub} numberOfLines={1}>{t("home.officesSub")}</Text>
          </Pressable>
          <Pressable style={styles.quickCard} onPress={() => router.push("/lawyers")}>
            <View style={styles.quickCardIcon}>
              <Ionicons name="ribbon-outline" size={20} color={colors.onSecondary} />
            </View>
            <Text style={styles.quickCardTitle} numberOfLines={1}>{t("home.lawyersTitle")}</Text>
            <Text style={styles.quickCardSub} numberOfLines={1}>{t("home.lawyersSub")}</Text>
          </Pressable>
          <Pressable style={styles.quickCard} onPress={() => router.push("/deal-guide")}>
            <View style={styles.quickCardIcon}>
              <Ionicons name="compass-outline" size={20} color={colors.onSecondary} />
            </View>
            <Text style={styles.quickCardTitle} numberOfLines={1}>{t("home.dealsGuideTitle")}</Text>
            <Text style={styles.quickCardSub} numberOfLines={1}>{t("home.dealsGuideSub")}</Text>
          </Pressable>
        </View>

        <View style={styles.mapCard}>
          <ListingsMap
            pins={mapPins}
            onTapListing={(id) => router.push(`/listing/${id}`)}
            height={236}
            tileUrl={mapTileUrl}
          />
          <View style={styles.mapOverlay}>
            <Ionicons name="map-outline" size={14} color="#fff" />
            <Text style={styles.mapOverlayText}>{t("home.mapTitle")}</Text>
            {mapPins.length > 0 ? <View style={styles.mapOverlayCount}><Text style={styles.mapOverlayCountText}>{mapPins.length}</Text></View> : null}
          </View>
          <Pressable
            style={styles.mapExpandButton}
            onPress={() => router.push({ pathname: "/browse-map", params: { purpose } })}
            hitSlop={8}
          >
            <Ionicons name="expand-outline" size={12} color={colors.primary} />
            <Text style={styles.mapExpandText}>{t("home.openFullMap")}</Text>
          </Pressable>
        </View>

        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={colors.outline} />
          <TextInput
            placeholder={t("home.searchPlaceholder")}
            placeholderTextColor={colors.outline}
            style={styles.searchInput}
            textAlign={isArabic ? "right" : "left"}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
        </View>

        <View style={styles.purposeRow}>
          <Pressable
            style={[styles.purposeButton, purpose === "sale" && styles.purposeButtonActive]}
            onPress={() => setPurpose("sale")}
          >
            <Ionicons name="briefcase-outline" size={16} color={purpose === "sale" ? colors.onPrimary : colors.onSurface} />
            <Text style={[styles.purposeText, purpose === "sale" && styles.purposeTextActive]}>{t("home.buy")}</Text>
          </Pressable>
          <Pressable
            style={[styles.purposeButton, purpose === "rent" && styles.purposeButtonActive]}
            onPress={() => setPurpose("rent")}
          >
            <Ionicons name="key-outline" size={16} color={purpose === "rent" ? colors.onPrimary : colors.onSurface} />
            <Text style={[styles.purposeText, purpose === "rent" && styles.purposeTextActive]}>{t("home.rent")}</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>{t("home.browseByCategory")}</Text>
        <PropertyTypeGrid
          cards={PROPERTY_TYPES.map((c) => ({ key: c.key, label: t(c.labelKey), icon: c.icon }))}
          value={homeType}
          onSelect={(key) => router.push({ pathname: "/(tabs)/search", params: { type: key, purpose } })}
        />

        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>{t("home.featured")}</Text>
          <Pressable onPress={() => router.push("/(tabs)/search")}>
            <Text style={styles.seeAll}>{t("home.seeAll")}</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: spacing.gutter, paddingHorizontal: spacing.containerMargin }}
      >
        {featured.map((listing) => (
          <PropertyCard
            key={listing.id}
            listing={listing}
            onPress={() => openListing(listing)}
            isFavorited={favoriteIds.has(listing.id)}
            onToggleFavorite={() => toggleFavorite(listing.id)}
            isPremiumOffice={Boolean(listing.officeId && officePremiumMap[listing.officeId])}
          />
        ))}
      </ScrollView>

      <View style={[styles.content, { marginTop: spacing.lg }]}>
        <View style={[styles.sectionHeaderRow, { marginTop: spacing.lg }]}>
          <Text style={styles.sectionTitle}>{t("home.allResults", { count: rankedListings.length })}</Text>
          <View style={styles.viewToggle}>
            <Pressable
              style={[styles.viewToggleBtn, homeView === "list" && styles.viewToggleBtnActive]}
              onPress={() => setHomeView("list")}
              accessibilityLabel={t("search.listView")}
              hitSlop={6}
            >
              <Ionicons name="list-outline" size={17} color={homeView === "list" ? colors.onPrimary : colors.onSurfaceVariant} />
            </Pressable>
            <Pressable
              style={[styles.viewToggleBtn, homeView === "grid" && styles.viewToggleBtnActive]}
              onPress={() => setHomeView("grid")}
              accessibilityLabel={t("search.gridView")}
              hitSlop={6}
            >
              <Ionicons name="grid-outline" size={17} color={homeView === "grid" ? colors.onPrimary : colors.onSurfaceVariant} />
            </Pressable>
          </View>
        </View>
        {rankedListings.length === 0 && (
          <Text style={styles.emptyText}>{t("home.noResults")}</Text>
        )}
      </View>

      {homeView === "grid" ? (
        <View style={styles.resultsGrid}>
          {rankedListings.map((listing) => (
            <View key={listing.id} style={styles.gridCell}>
              <PropertyCard
                listing={listing}
                variant="grid"
                onPress={() => openListing(listing)}
                isFavorited={favoriteIds.has(listing.id)}
                onToggleFavorite={() => toggleFavorite(listing.id)}
                isPremiumOffice={Boolean(listing.officeId && officePremiumMap[listing.officeId])}
              />
            </View>
          ))}
        </View>
      ) : (
        <View style={{ paddingHorizontal: spacing.containerMargin, gap: spacing.md }}>
          {rankedListings.map((listing) => (
            <PropertyCard
              key={listing.id}
              listing={listing}
              onPress={() => openListing(listing)}
              isFavorited={favoriteIds.has(listing.id)}
              onToggleFavorite={() => toggleFavorite(listing.id)}
              isPremiumOffice={Boolean(listing.officeId && officePremiumMap[listing.officeId])}
            />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.containerMargin,
    paddingTop: 56,
    paddingBottom: spacing.sm,
  },
  topBarSide: { flexDirection: "row", alignItems: "center", width: 128 },
  langChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerHigh,
  },
  langChipText: { fontSize: 11, fontWeight: "700", color: colors.primary },
  appTitle: { fontSize: 15, fontWeight: "700", color: colors.primary, flex: 1, textAlign: "center", flexShrink: 1 },
  notifBadge: {
    position: "absolute",
    top: -6,
    right: -8,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 3,
    backgroundColor: colors.error,
    alignItems: "center",
    justifyContent: "center",
  },
  notifBadgeText: { color: colors.onError ?? "#fff", fontSize: 10, fontWeight: "700" },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surfaceContainerHigh },
  content: { paddingHorizontal: spacing.containerMargin, gap: spacing.md },
  quickRow: { gap: spacing.sm },
  quickCard: {
    flex: 1,
    alignItems: "center",
    gap: spacing.xs,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    padding: spacing.sm,
  },
  quickCardIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  quickCardTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.onSurface,
    textAlign: "center",
  },
  quickCardSub: {
    fontSize: 11,
    color: colors.onSurfaceVariant,
    textAlign: "center",
  },
  mapCard: {
    height: 240,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    overflow: "hidden",
    backgroundColor: colors.surfaceContainerHigh,
  },
  mapOverlay: {
    position: "absolute",
    top: spacing.sm,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  mapOverlayText: { color: "#fff", fontSize: 12, fontWeight: "600" },
  mapOverlayCount: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.secondary,
  },
  mapOverlayCountText: { color: "#fff", fontSize: 10, fontWeight: "800" },
  mapExpandButton: {
    position: "absolute",
    bottom: spacing.sm,
    right: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  mapExpandText: { color: colors.primary, fontSize: 11, fontWeight: "700" },
  hero: {
    fontSize: typography.displayHero.fontSize,
    fontWeight: "700",
    color: colors.onBackground,
    textAlign: isArabic ? "right" : "left",
    marginTop: spacing.sm,
  },
searchBar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  searchInput: { flex: 1, fontSize: typography.bodyMd.fontSize, color: colors.onSurface },
  purposeRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  purposeButton: {
    flex: 1,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 52,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  purposeButtonActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  purposeText: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface },
  purposeTextActive: { color: colors.onPrimary },
  sectionTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  sectionHeaderRow: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "center" },
  seeAll: { fontSize: typography.labelSm.fontSize, color: colors.secondary, fontWeight: "600" },
  typeGrid: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.sm },
  typeCard: {
    flexGrow: 1,
    flexBasis: "30%",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 92,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
  },
  typeLabel: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center", lineHeight: 20 },
  emptyText: {
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurfaceVariant,
    textAlign: "center",
    paddingVertical: spacing.lg,
  },
  viewToggle: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radius.full,
    padding: 2,
  },
  viewToggleBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.full,
  },
  viewToggleBtnActive: { backgroundColor: colors.primary },
  resultsGrid: {    flexDirection: isArabic ? "row-reverse" : "row",
    flexWrap: "wrap",
    gap: spacing.gutter,
    paddingHorizontal: spacing.containerMargin,
  },
  gridCell: { flex: 1, minWidth: 140 },
  });
}
