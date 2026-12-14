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
import { useAppLanguage } from "../../src/lib/language";
import { formatPrice } from "../../src/lib/format";
import { useT, type TKey } from "../../src/lib/i18n";
import type { Listing, Profile, PropertyType } from "../../src/lib/types";
import { subscribeToNotifications } from "../../src/lib/realtime";
import { loadCached, saveCached, homeCacheKey } from "../../src/lib/offlineCache";
import { CachedDataNotice } from "../../src/components/OfflineBanner";
import { ScreenState, SkeletonList } from "../../src/components/ui";
import { notifyAlert } from "../../src/lib/dialogs";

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
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [purpose, setPurpose] = useState<"sale" | "rent">("sale");
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [homeType, setHomeType] = useState<PropertyType | null>(null);
  const [homeView, setHomeView] = useState<"list" | "grid">("list");
  const [unreadCount, setUnreadCount] = useState(0);
  const [officePremiumMap, setOfficePremiumMap] = useState<Record<string, boolean>>({});
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [profile, setProfile] = useState<Profile | null>(null);

  useEffect(() => {
    const svc = getDataService();
    svc.listFavoriteListingIds(svc.currentUserId).then((ids) => setFavoriteIds(new Set(ids))).catch(() => {});
    svc.getOfficePremiumMap().then(setOfficePremiumMap).catch(() => {});
    if (svc.currentUserId) svc.getProfile(svc.currentUserId).then(setProfile).catch(() => {});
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

  // لحظي (المرحلة 4أ): شارة غير المقروء تتحدث فور وصول إشعار/قراءته،
  // لا عند إعادة تركيز الشاشة فقط.
  useEffect(() => {
    const svc = getDataService();
    if (!svc.currentUserId) return;
    return subscribeToNotifications(svc.currentUserId, () => {
      svc.unreadNotificationCount().then(setUnreadCount).catch(() => {});
    });
  }, []);

  // بحث خادمي بصفحات: الغرض ونص البحث فلاتر خادمية، والفرز مميز ثم أحدث
  // على الخادم — لا تحميل لكل الإعلانات. الخريطة والمميزة من الصفحات المحمّلة.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      getDataService()
        .searchListingsPage({ purpose, query: searchQuery.trim() || undefined }, 0, 20)
        .then((res) => {
          if (cancelled) return;
          setListings(res.listings);
          setTotal(res.total);
          setPage(0);
          setHasMore(res.hasMore);
          setCachedAt(null);
          setInitialLoading(false);
          setLoadFailed(false);
          saveCached(homeCacheKey(purpose, searchQuery), res);
        })
        .catch(async () => {
          // شبكة ضعيفة/مقطوعة: آخر نتيجة ناجحة من الكاش بدل شاشة فارغة.
          const cached = await loadCached<{ listings: Listing[]; total: number; hasMore: boolean }>(
            homeCacheKey(purpose, searchQuery)
          );
          if (cancelled) return;
          setInitialLoading(false);
          if (!cached) { setLoadFailed(true); return; }
          setListings(cached.data.listings);
          setTotal(cached.data.total);
          setPage(0);
          setHasMore(false);
          setCachedAt(cached.savedAt);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [purpose, searchQuery, reloadKey]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const next = await getDataService().searchListingsPage(
        { purpose, query: searchQuery.trim() || undefined },
        page + 1,
        20
      );
      setListings((prev) => {
        const seen = new Set(prev.map((l) => l.id));
        return [...prev, ...next.listings.filter((l) => !seen.has(l.id))];
      });
      setPage(next.page);
      setHasMore(next.hasMore);
      setTotal(next.total);
    } catch {
      // يبقى hasMore للمحاولة مجددًا، ويُقال للمستخدم إن التحميل فشل.
      notifyAlert(t("common.loadError"), t("profile.tryAgain"));
    } finally {
      setLoadingMore(false);
    }
  };

  const filteredListings = listings;
  const featured = filteredListings.filter((l) => isCurrentlyFeatured(l.featuredUntil));
  const rankedListings = listings;

  // خريطة "خريطة العقارات": دبابيس تتبع نفس فلتر النتائج (شراء/إيجار + النوع +
  // البحث). تعرض عبر مكوّن Leaflet (WebView) المُجرَّب في شاشة الخريطة الكاملة —
  // على عكس react-native-maps الذي كان يبقي البلاطات فارغة فيزيل "المستطيل
  // الرمادي" من الرئيسية. على أندرويد البلاطات تمر عبر الوكيل المحلي نفسه.
  const mapPins = useMemo<MapListingPin[]>(
    () =>
      filteredListings
        .filter(
          (l) => { const pt = l.approxLocation ?? l.exactLocation; return pt != null && Number.isFinite(pt.lat) && Number.isFinite(pt.lng); }
        )
        .map((l) => ({
          id: l.id,
          lat: (l.approxLocation ?? l.exactLocation)!.lat,
          lng: (l.approxLocation ?? l.exactLocation)!.lng,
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
    let nowFavorited: boolean;
    try {
      nowFavorited = await svc.toggleFavorite(svc.currentUserId, listingId);
    } catch {
      notifyAlert(t("common.loadError"), t("profile.tryAgain"));
      return;
    }
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (nowFavorited) next.add(listingId);
      else next.delete(listingId);
      return next;
    });
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingBottom: 128 }}>
      <DrawerMenu visible={drawerVisible} onClose={() => setDrawerVisible(false)} />

      {/* Top App Bar — اتجاهه يتبع اللغة: عربي → زر القائمة يمين الشاشة.
          أيقونة البروفايل القابلة للضغط كما الأصل (تفتح حسابي). */}
      <View style={[styles.topBar, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
        <View style={[styles.topBarSide, { justifyContent: isArabic ? "flex-end" : "flex-start", gap: spacing.md }]}>
          {isArabic ? (
            <>
              <Pressable style={styles.langChip} onPress={toggleLang} hitSlop={10} accessibilityRole="button" accessibilityLabel={langLabel}>
                <Text style={styles.langChipText}>{langLabel}</Text>
              </Pressable>
              <Pressable onPress={() => router.push("/notifications")} hitSlop={10} accessibilityRole="button" accessibilityLabel={t("route.notifications")}>
                <Ionicons name="notifications-outline" size={22} color={colors.primary} />
                {unreadCount > 0 ? (
                  <View style={styles.notifBadge}>
                    <Text style={styles.notifBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
                  </View>
                ) : null}
              </Pressable>
              {profile?.avatarUrl ? (
                <Pressable onPress={() => router.push("/(tabs)/profile")} hitSlop={8} accessibilityRole="button" accessibilityLabel="profile">
                  <Image source={{ uri: profile.avatarUrl }} style={styles.avatar} />
                </Pressable>
              ) : (
                <Pressable onPress={() => router.push("/(tabs)/profile")} hitSlop={8} accessibilityRole="button" accessibilityLabel="profile">
                  <View style={styles.avatar} />
                </Pressable>
              )}
            </>
          ) : (
            <>
              {profile?.avatarUrl ? (
                <Pressable onPress={() => router.push("/(tabs)/profile")} hitSlop={8} accessibilityRole="button" accessibilityLabel="profile">
                  <Image source={{ uri: profile.avatarUrl }} style={styles.avatar} />
                </Pressable>
              ) : (
                <Pressable onPress={() => router.push("/(tabs)/profile")} hitSlop={8} accessibilityRole="button" accessibilityLabel="profile">
                  <View style={styles.avatar} />
                </Pressable>
              )}
              <Pressable onPress={() => router.push("/notifications")} hitSlop={10} accessibilityRole="button" accessibilityLabel={t("route.notifications")}>
                <Ionicons name="notifications-outline" size={22} color={colors.primary} />
                {unreadCount > 0 ? (
                  <View style={styles.notifBadge}>
                    <Text style={styles.notifBadgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
                  </View>
                ) : null}
              </Pressable>
              <Pressable style={styles.langChip} onPress={toggleLang} hitSlop={10} accessibilityRole="button" accessibilityLabel={langLabel}>
                <Text style={styles.langChipText}>{langLabel}</Text>
              </Pressable>
            </>
          )}
        </View>
        <Text style={styles.appTitle} numberOfLines={2}>{t("home.title")}</Text>
        <View style={[styles.topBarSide, { justifyContent: isArabic ? "flex-start" : "flex-end" }]}>
          <Pressable onPress={() => setDrawerVisible(true)} hitSlop={12} accessibilityRole="button" accessibilityLabel={t("drawer.menu")}>
            <Ionicons name="menu" size={24} color={colors.primary} />
          </Pressable>
        </View>
      </View>

      <View style={styles.content}>
        <Text style={styles.hero}>{t("home.hero")}</Text>
        {cachedAt ? <CachedDataNotice savedAt={cachedAt} /> : null}

        <FollowupCard />

        <View style={[styles.quickRow, { flexDirection: isArabic ? "row-reverse" : "row" }]}>
          <Pressable style={({ pressed }) => [styles.quickCard, pressed && { opacity: 0.85 }]} onPress={() => router.push("/offices")} accessibilityRole="button" accessibilityLabel={t("home.officesTitle")}>
            <View style={styles.quickCardIcon}>
              <Ionicons name="business-outline" size={20} color={colors.onSecondary} />
            </View>
            <Text style={styles.quickCardTitle} numberOfLines={1}>{t("home.officesTitle")}</Text>
            <Text style={styles.quickCardSub} numberOfLines={1}>{t("home.officesSub")}</Text>
          </Pressable>
          <Pressable style={({ pressed }) => [styles.quickCard, pressed && { opacity: 0.85 }]} onPress={() => router.push("/lawyers")} accessibilityRole="button" accessibilityLabel={t("home.lawyersTitle")}>
            <View style={styles.quickCardIcon}>
              <Ionicons name="ribbon-outline" size={20} color={colors.onSecondary} />
            </View>
            <Text style={styles.quickCardTitle} numberOfLines={1}>{t("home.lawyersTitle")}</Text>
            <Text style={styles.quickCardSub} numberOfLines={1}>{t("home.lawyersSub")}</Text>
          </Pressable>
          <Pressable style={({ pressed }) => [styles.quickCard, pressed && { opacity: 0.85 }]} onPress={() => router.push("/deal-guide")} accessibilityRole="button" accessibilityLabel={t("home.dealsGuideTitle")}>
            <View style={styles.quickCardIcon}>
              <Ionicons name="compass-outline" size={20} color={colors.onSecondary} />
            </View>
            <Text style={styles.quickCardTitle} numberOfLines={1}>{t("home.dealsGuideTitle")}</Text>
            <Text style={styles.quickCardSub} numberOfLines={1}>{t("home.dealsGuideSub")}</Text>
          </Pressable>
        </View>

        {mapPins.length === 0 ? (
          <Pressable style={({ pressed }) => [styles.mapEmpty, pressed && { opacity: 0.85 }]} onPress={() => router.push({ pathname: "/browse-map", params: { purpose } })} accessibilityRole="button" accessibilityLabel={t("home.mapTitle")}>
            <Ionicons name="map-outline" size={22} color={colors.secondary} />
            <Text style={styles.mapEmptyText}>{t("home.mapEmpty")}</Text>
            <Text style={styles.seeAll}>{t("home.openFullMap")}</Text>
          </Pressable>
        ) : (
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
            accessibilityRole="button" accessibilityLabel={t("home.openFullMap")}
          >
            <Ionicons name="expand-outline" size={12} color={colors.primary} />
            <Text style={styles.mapExpandText}>{t("home.openFullMap")}</Text>
          </Pressable>
        </View>
        )}

        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={colors.outline} />
          <TextInput
            placeholder={t("home.searchPlaceholder")}
            placeholderTextColor={colors.outline}
            style={styles.searchInput}
            textAlign={isArabic ? "right" : "left"}
            value={searchQuery}
            onChangeText={setSearchQuery}
            accessibilityLabel={t("home.searchPlaceholder")}
            returnKeyType="search"
          />
          {searchQuery ? (
            <Pressable style={styles.searchClear} onPress={() => setSearchQuery("")} accessibilityRole="button" accessibilityLabel={t("drawer.close")}>
              <Ionicons name="close-circle" size={20} color={colors.outline} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.purposeRow}>
          <Pressable
            style={({ pressed }) => [styles.purposeButton, purpose === "sale" && styles.purposeButtonActive, pressed && { opacity: 0.85 }]}
            onPress={() => setPurpose("sale")}
            accessibilityRole="button" accessibilityLabel={t("home.buy")} accessibilityState={{ selected: purpose === "sale" }}
          >
            <Ionicons name="briefcase-outline" size={16} color={purpose === "sale" ? colors.onPrimary : colors.onSurface} />
            <Text style={[styles.purposeText, purpose === "sale" && styles.purposeTextActive]}>{t("home.buy")}</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.purposeButton, purpose === "rent" && styles.purposeButtonActive, pressed && { opacity: 0.85 }]}
            onPress={() => setPurpose("rent")}
            accessibilityRole="button" accessibilityLabel={t("home.rent")} accessibilityState={{ selected: purpose === "rent" }}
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
          <Pressable onPress={() => router.push("/(tabs)/search")} accessibilityRole="button" accessibilityLabel={t("home.seeAll")}>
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
          <Text style={styles.sectionTitle}>{t("home.allResults", { count: total })}</Text>
          <View style={styles.viewToggle}>
            <Pressable
              style={[styles.viewToggleBtn, homeView === "list" && styles.viewToggleBtnActive]}
              onPress={() => setHomeView("list")}
              accessibilityRole="button"
              accessibilityLabel={t("search.listView")}
              accessibilityState={{ selected: homeView === "list" }}
              hitSlop={6}
            >
              <Ionicons name="list-outline" size={17} color={homeView === "list" ? colors.onPrimary : colors.onSurfaceVariant} />
            </Pressable>
            <Pressable
              style={[styles.viewToggleBtn, homeView === "grid" && styles.viewToggleBtnActive]}
              onPress={() => setHomeView("grid")}
              accessibilityRole="button"
              accessibilityLabel={t("search.gridView")}
              accessibilityState={{ selected: homeView === "grid" }}
              hitSlop={6}
            >
              <Ionicons name="grid-outline" size={17} color={homeView === "grid" ? colors.onPrimary : colors.onSurfaceVariant} />
            </Pressable>
          </View>
        </View>
        {initialLoading ? (
          <SkeletonList rows={2} />
        ) : rankedListings.length === 0 ? (
          loadFailed ? (
            <ScreenState icon="cloud-offline-outline" title={t("common.loadError")} actionLabel={t("profile.tryAgain")} onAction={() => { setInitialLoading(true); setReloadKey((k) => k + 1); }} />
          ) : (
            <ScreenState icon="search-outline" title={t("home.noResults")} hint={t("search.emptyHint")} actionLabel={t("drawer.requestProperty")} onAction={() => router.push("/request-property")} />
          )
        ) : null}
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
      {hasMore && (
        <Pressable onPress={loadMore} style={styles.loadMoreButton} accessibilityRole="button" accessibilityLabel={t("common.loadMore")}>
          <Text style={styles.loadMoreText}>{loadingMore ? t("common.loading") : t("common.loadMore")}</Text>
        </Pressable>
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
  topBarButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surfaceContainerHigh },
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
  mapEmpty: {
    minHeight: 76,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLow,
  },
  mapEmptyText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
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
  searchClear: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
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
  seeAllButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.sm },
  loadMoreButton: { alignSelf: "center", minHeight: 48, justifyContent: "center", paddingHorizontal: spacing.lg, marginTop: spacing.md, borderRadius: radius.full, borderWidth: 1, borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest },
  loadMoreText: { fontSize: 15, fontWeight: "700", color: colors.secondary },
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
