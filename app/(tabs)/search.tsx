import React, { useEffect, useMemo, useState } from "react";
import { View, Text, FlatList, StyleSheet, TextInput, ScrollView, Pressable } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { Chip } from "../../src/components/Chip";
import { PropertyCard } from "../../src/components/PropertyCard";
import { PropertyTypeGrid } from "../../src/components/PropertyTypeGrid";
import { getDataService } from "../../src/lib/dataService";
import { buildRelaxationAttempts, type ListingFilters } from "../../src/lib/search";
import { parseSearchState, serializeSearchState } from "../../src/lib/searchState";
import { useT, type TKey } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { CURRENCIES, CURRENCY_LABEL } from "../../src/lib/format";
import type { Listing, PropertyType, ListingPurpose, Currency } from "../../src/lib/types";
import { loadCached, saveCached, searchCacheKey } from "../../src/lib/offlineCache";
import { CachedDataNotice } from "../../src/components/OfflineBanner";
import { useFavorites } from "../../src/lib/useFavorites";
import { ScreenState, SkeletonList } from "../../src/components/ui";
import { formatResultsCount } from "../../src/lib/format";
import { useAppLanguage } from "../../src/lib/language";

const PROPERTY_TYPES: { key: PropertyType; labelKey: TKey; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: "villa", labelKey: "type.villa", icon: "home-outline" },
  { key: "apartment", labelKey: "type.apartment", icon: "business-outline" },
  { key: "land", labelKey: "type.land", icon: "map-outline" },
  { key: "office", labelKey: "type.office", icon: "briefcase-outline" },
  { key: "farm", labelKey: "type.farm", icon: "leaf-outline" },
  { key: "shop", labelKey: "type.shop", icon: "storefront-outline" },
  { key: "showroom", labelKey: "type.showroom", icon: "albums-outline" },
  { key: "warehouse", labelKey: "type.warehouse", icon: "cube-outline" },
  { key: "building", labelKey: "type.building", icon: "layers-outline" },
];

const VIEW_MODE_KEY = "aqari:listingViewMode";
const SEARCH_STATE_KEY = "aqari:searchState";

export default function SearchScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ type?: string; purpose?: string }>();
  const t = useT();
  const isArabic = useIsArabic();
  const [lang] = useAppLanguage();
  const [loading, setLoading] = useState(true);
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [listings, setListings] = useState<Listing[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [relaxationMessage, setRelaxationMessage] = useState<string | null>(null);
  // فلاتر الاستعلام الحالي فعليًا (قد تكون فلاتر اقتراح بديل عند صفر نتائج).
  const [activeFilters, setActiveFilters] = useState<ListingFilters>({});
  const [officePremiumMap, setOfficePremiumMap] = useState<Record<string, boolean>>({});
  const [showFilters, setShowFilters] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const { favoriteIds, toggleFavorite } = useFavorites();

  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [purpose, setPurpose] = useState<ListingPurpose | null>(null);
  const [propertyType, setPropertyType] = useState<PropertyType | null>(null);
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [currency, setCurrency] = useState<Currency | null>(null);
  const [minBedrooms, setMinBedrooms] = useState("");
  const [stateLoaded, setStateLoaded] = useState(false);

  useEffect(() => {
    getDataService().getOfficePremiumMap().then(setOfficePremiumMap).catch(() => {});
    AsyncStorage.getItem(VIEW_MODE_KEY)
      .then((v) => {
        if (v === "grid" || v === "list") setViewMode(v);
      })
      .catch(() => {});
  }, []);

  // تصفح حسب الفئة من الرئيسية: { type: "shop", purpose: "rent" } ...
  useEffect(() => {
    const p = typeof params.type === "string" && params.type ? params.type : null;
    const r = typeof params.purpose === "string" && params.purpose ? params.purpose : null;
    if (p && PROPERTY_TYPES.some((c) => c.key === p)) setPropertyType(p as PropertyType);
    if (r === "sale" || r === "rent") setPurpose(r);
  }, [params.type, params.purpose]);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(SEARCH_STATE_KEY)
      .then((raw) => {
        if (cancelled) return;
        const saved = parseSearchState(raw);
        const navType =
          typeof params.type === "string" && PROPERTY_TYPES.some((c) => c.key === params.type)
            ? (params.type as PropertyType)
            : null;
        const navPurpose =
          params.purpose === "sale" || params.purpose === "rent" ? params.purpose : null;
        setCity(saved.city);
        setDistrict(saved.district);
        setPurpose(navPurpose ?? saved.purpose);
        setPropertyType(navType ?? saved.propertyType);
        setMinPrice(saved.minPrice);
        setMaxPrice(saved.maxPrice);
        setCurrency(saved.currency);
        setMinBedrooms(saved.minBedrooms);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setStateLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!stateLoaded) return;
    AsyncStorage.setItem(
      SEARCH_STATE_KEY,
      serializeSearchState({
        city,
        district,
        purpose,
        propertyType,
        minPrice,
        maxPrice,
        currency,
        minBedrooms,
      })
    ).catch(() => {});
  }, [stateLoaded, city, district, purpose, propertyType, minPrice, maxPrice, currency, minBedrooms]);

  const selectViewMode = (m: "grid" | "list") => {
    setViewMode(m);
    AsyncStorage.setItem(VIEW_MODE_KEY, m).catch(() => {});
  };

  const filters: ListingFilters = useMemo(() => {
    const f: ListingFilters = {};
    if (city.trim()) f.city = city.trim();
    if (district.trim()) f.district = district.trim();
    if (purpose) f.purpose = purpose;
    if (propertyType) f.propertyType = propertyType;
    if (currency) f.currency = currency;
    const num = (v: string) => { const n = Number(v.replace(/[^0-9.]/g, "")); return Number.isFinite(n) && n > 0 ? n : undefined; };
    const lo = num(minPrice); if (lo !== undefined) f.minPrice = lo;
    const hi = num(maxPrice); if (hi !== undefined) f.maxPrice = hi;
    const beds = num(minBedrooms); if (beds !== undefined) f.minBedrooms = Math.floor(beds);
    return f;
  }, [city, district, purpose, propertyType, currency, minPrice, maxPrice, minBedrooms]);

  const hasAnyFilter = Object.keys(filters).length > 0;
  const clearFilters = () => {
    setCity(""); setDistrict(""); setPurpose(null); setPropertyType(null);
    setMinPrice(""); setMaxPrice(""); setCurrency(null); setMinBedrooms("");
  };

  // بحث خادمي بصفحات (المرحلة 3): الفلاتر والفرز (مميز ثم أحدث) على
  // الخادم، ولا تُحمَّل كل الإعلانات للجهاز. عند صفر نتائج تُجرَّب اقتراحات
  // search.ts النقية كاستعلامات خادمية متتابعة (أحياء مجاورة → مدينة →
  // سعر أوسع) ونقف عند أول نجاح.
  useEffect(() => {
    if (!stateLoaded) return;
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      const svc = getDataService();
      try {
        const exact = await svc.searchListingsPage(filters, 0, 20);
        if (cancelled) return;
        if (exact.total > 0) {
          setLoadFailed(false);
          setCachedAt(null);
          saveCached(searchCacheKey(filters as Record<string, unknown>), exact);
          setListings(exact.listings);
          setTotal(exact.total);
          setPage(0);
          setHasMore(exact.hasMore);
          setActiveFilters(filters);
          setRelaxationMessage(null);
          return;
        }
        const attempts = buildRelaxationAttempts(filters);
        const nearbyGroups: { district: string; total: number; listings: Listing[] }[] = [];
        for (const attempt of attempts) {
          const res = await svc.searchListingsPage(attempt.filters, 0, 20);
          if (cancelled) return;
          if (attempt.type === "nearby_district") {
            if (res.total > 0) {
              nearbyGroups.push({ district: attempt.district!, total: res.total, listings: res.listings });
            }
            continue;
          }
          if (nearbyGroups.length > 0) break;
          if (res.total > 0) {
            setListings(res.listings);
            setTotal(res.total);
            setPage(0);
            setHasMore(res.hasMore);
            setActiveFilters(attempt.filters);
            setRelaxationMessage(
              attempt.type === "same_city_any_district"
                ? t("search.relaxCity", { district: filters.district ?? "", city: filters.city ?? "" })
                : t("search.relaxPrice")
            );
            return;
          }
        }
        if (nearbyGroups.length > 0) {
          const names = nearbyGroups.map((g) => `${g.district} (${g.total})`).join("، ");
          setListings(nearbyGroups.flatMap((g) => g.listings));
          setTotal(nearbyGroups.reduce((sum, g) => sum + g.total, 0));
          setPage(0);
          // اقتراح الأحياء المجاورة يعرض أول صفحة من كل حي؛ لا تحميل إضافي
          // مختلط الأحياء (تكييف موثّق بدل تحميل الكل).
          setHasMore(false);
          setActiveFilters(filters);
          setRelaxationMessage(t("search.relaxNearby", { district: filters.district ?? "", names }));
          return;
        }
        setListings([]);
        setTotal(0);
        setPage(0);
        setHasMore(false);
        setActiveFilters(filters);
        setRelaxationMessage(null);
      } catch {
        if (cancelled) return;
        // انقطاع الشبكة: آخر نتائج لنفس الفلاتر من الكاش مع مؤشر قدم.
        const cached = await loadCached<{ listings: Listing[]; total: number }>(
          searchCacheKey(filters as Record<string, unknown>)
        );
        if (cancelled) return;
        if (cached) {
          setListings(cached.data.listings);
          setTotal(cached.data.total);
          setPage(0);
          setHasMore(false);
          setActiveFilters(filters);
          setRelaxationMessage(null);
          setCachedAt(cached.savedAt);
        } else {
          setListings([]);
          setTotal(0);
          setHasMore(false);
          setLoadFailed(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filters, stateLoaded, reloadKey]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const next = await getDataService().searchListingsPage(activeFilters, page + 1, 20);
      setListings((prev) => {
        const seen = new Set(prev.map((l) => l.id));
        return [...prev, ...next.listings.filter((l) => !seen.has(l.id))];
      });
      setPage(next.page);
      setHasMore(next.hasMore);
      setTotal(next.total);
    } catch {
      // يبقى hasMore كما هو ليحاول المستخدم مجددًا بالتمرير.
    } finally {
      setLoadingMore(false);
    }
  };

  const displayedListings = listings;

  return (
    <View style={styles.screen}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>{t("search.header")}</Text>
        <View style={styles.viewToggle}>
          <Pressable
            style={[styles.viewToggleBtn, viewMode === "list" && styles.viewToggleBtnActive]}
            onPress={() => selectViewMode("list")}
            accessibilityRole="button"
            accessibilityLabel={t("search.listView")}
            accessibilityState={{ selected: viewMode === "list" }}
            hitSlop={6}
          >
            <Ionicons name="list-outline" size={17} color={viewMode === "list" ? colors.onPrimary : colors.onSurfaceVariant} />
          </Pressable>
          <Pressable
            style={[styles.viewToggleBtn, viewMode === "grid" && styles.viewToggleBtnActive]}
            onPress={() => selectViewMode("grid")}
            accessibilityRole="button"
            accessibilityLabel={t("search.gridView")}
            accessibilityState={{ selected: viewMode === "grid" }}
            hitSlop={6}
          >
            <Ionicons name="grid-outline" size={17} color={viewMode === "grid" ? colors.onPrimary : colors.onSurfaceVariant} />
          </Pressable>
        </View>
      </View>

      <View style={styles.searchBar}>
        <Ionicons name="search" size={18} color={colors.outline} />
        <TextInput
          value={district}
          onChangeText={setDistrict}
          placeholder={t("search.districtPlaceholder")}
          accessibilityLabel={t("search.districtPlaceholder")}
          returnKeyType="search"
          placeholderTextColor={colors.outline}
          style={styles.input}
          textAlign={isArabic ? "right" : "left"}
        />
        <Pressable style={[styles.filterButton, showFilters && { backgroundColor: colors.secondary }]} onPress={() => setShowFilters((v) => !v)} accessibilityRole="button" accessibilityLabel={t("search.filters")} accessibilityState={{ expanded: showFilters }}>
          <Ionicons name="options-outline" size={18} color={showFilters ? colors.onSecondary : colors.secondary} />
          <Text style={[styles.filterButtonText, showFilters && styles.filterButtonTextActive]}>{t("search.filters")}</Text>
        </Pressable>
      </View>

      {/* تصفح حسب الفئة — شبكة موحّدة: 3 أنواع افتراضيًا + «عرض الكل» */}
      <View style={styles.categoryWrap}>
        <PropertyTypeGrid
          cards={PROPERTY_TYPES.map((c) => ({ key: c.key, label: t(c.labelKey), icon: c.icon }))}
          value={propertyType}
          onSelect={(key) => setPropertyType(propertyType === key ? null : key)}
        />
      </View>

      <View style={styles.entryRow}>
        <Pressable onPress={() => router.push({ pathname: "/browse-map", params: purpose ? { purpose } : {} })} style={({ pressed }) => [styles.entryButton, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={t("search.mapEntry")}>
          <Ionicons name="map-outline" size={18} color={colors.secondary} />
          <Text style={styles.entryButtonText}>{t("search.mapEntry")}</Text>
        </Pressable>
        <Pressable onPress={() => router.push("/request-property")} style={({ pressed }) => [styles.entryButton, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={t("drawer.requestProperty")}>
          <Ionicons name="clipboard-outline" size={18} color={colors.secondary} />
          <Text style={styles.entryButtonText}>{t("drawer.requestProperty")}</Text>
        </Pressable>
      </View>

      {showFilters && (
        <ScrollView style={styles.filtersScroll} contentContainerStyle={styles.filtersPanel} nestedScrollEnabled>
          <Text style={styles.filterLabel}>{t("search.cityLabel")}</Text>
          <TextInput
            value={city}
            onChangeText={setCity}
            placeholder={t("search.cityPlaceholder")}
            placeholderTextColor={colors.outline}
            style={styles.filterInput}
            textAlign={isArabic ? "right" : "left"}
          />

          <Text style={styles.filterLabel}>{t("search.purposeLabel")}</Text>
          <View style={styles.chipRow}>
            <Chip label={t("home.buy")} active={purpose === "sale"} onPress={() => setPurpose(purpose === "sale" ? null : "sale")} />
            <Chip label={t("home.rent")} active={purpose === "rent"} onPress={() => setPurpose(purpose === "rent" ? null : "rent")} />
          </View>


          {/* عملة فلتر السعر: لا مقارنة أسعار بين عملات مختلفة (لا تحويل). */}
          <Text style={styles.filterLabel}>{t("search.currencyLabel")}</Text>
          <View style={styles.chipRow}>
            {CURRENCIES.map((c) => (
              <Chip
                key={c}
                label={CURRENCY_LABEL[c]}
                active={currency === c}
                onPress={() => setCurrency(currency === c ? null : c)}
              />
            ))}
          </View>

          <Text style={styles.filterLabel}>{t("search.priceLabel")}</Text>
          <View style={styles.row}>
            <TextInput
              value={minPrice}
              onChangeText={(v) => setMinPrice(v.replace(/[^0-9]/g, ""))}
            accessibilityLabel={t("search.minPrice")}
              placeholder={t("search.minPrice")}
              keyboardType="numeric"
              placeholderTextColor={colors.outline}
              style={[styles.filterInput, { flex: 1 }]}
              textAlign={isArabic ? "right" : "left"}
            />
            <TextInput
              value={maxPrice}
              onChangeText={(v) => setMaxPrice(v.replace(/[^0-9]/g, ""))}
            accessibilityLabel={t("search.maxPrice")}
              placeholder={t("search.maxPrice")}
              keyboardType="numeric"
              placeholderTextColor={colors.outline}
              style={[styles.filterInput, { flex: 1 }]}
              textAlign={isArabic ? "right" : "left"}
            />
          </View>

          <Text style={styles.filterLabel}>{t("search.bedroomsLabel")}</Text>
          <TextInput
            value={minBedrooms}
            onChangeText={(v) => setMinBedrooms(v.replace(/[^0-9]/g, ""))}
            accessibilityLabel={t("search.minBedrooms")}
            placeholder={t("search.minBedrooms")}
            keyboardType="numeric"
            placeholderTextColor={colors.outline}
            style={styles.filterInput}
            textAlign={isArabic ? "right" : "left"}
          />
          {hasAnyFilter ? (
            <Pressable style={styles.clearButton} onPress={clearFilters} accessibilityRole="button" accessibilityLabel={t("ux.clearFilters")}>
              <Text style={styles.clearButtonText}>{t("ux.clearFilters")}</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      )}

      {cachedAt ? <CachedDataNotice savedAt={cachedAt} /> : null}
      {relaxationMessage && (
        <View style={styles.relaxationBanner}>
          <Ionicons name="bulb-outline" size={16} color={colors.onSecondaryContainer} />
          <Text style={styles.relaxationText}>{relaxationMessage}</Text>
        </View>
      )}

      <FlatList
        data={displayedListings}
        key={viewMode}
        keyExtractor={(item) => item.id}
        numColumns={viewMode === "grid" ? 2 : 1}
        columnWrapperStyle={viewMode === "grid" ? styles.gridRow : undefined}
        contentContainerStyle={styles.resultsContainer}
        renderItem={({ item }) => (
          <View style={viewMode === "grid" ? styles.gridCell : undefined}>
            <PropertyCard
              listing={item}
              variant={viewMode === "grid" ? "grid" : "list"}
              onPress={() => router.push(`/listing/${item.id}`)}
              isPremiumOffice={Boolean(item.officeId && officePremiumMap[item.officeId])}
              isFavorited={favoriteIds.has(item.id)}
              onToggleFavorite={() => toggleFavorite(item.id)}
            />
          </View>
        )}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          displayedListings.length > 0 ? (
            <Text style={styles.resultCount}>{formatResultsCount(total, lang)}</Text>
          ) : null
        }
        ListFooterComponent={
          hasMore ? (
            <Pressable onPress={loadMore} style={styles.loadMoreButton} accessibilityRole="button" accessibilityLabel={t("common.loadMore")}>
              <Text style={styles.loadMoreText}>{loadingMore ? t("common.loading") : t("common.loadMore")}</Text>
            </Pressable>
          ) : null
        }
        ListEmptyComponent={
          loading ? (
            <SkeletonList rows={2} />
          ) : (
            loadFailed ? (
              <ScreenState icon="cloud-offline-outline" title={t("common.loadError")} actionLabel={t("common.retry")} onAction={() => setReloadKey((k) => k + 1)} />
            ) : (
              <ScreenState
                icon="search-outline"
                title={hasAnyFilter ? t("search.emptyFiltered") : t("search.emptyStart")}
                hint={t("search.emptyHint")}
                actionLabel={hasAnyFilter ? t("ux.clearFilters") : t("drawer.requestProperty")}
                onAction={hasAnyFilter ? clearFilters : () => router.push("/request-property")}
              />
            )
          )
        }
      />
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: 48, gap: spacing.sm },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  headerRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.containerMargin,
  },
  viewToggle: { flexDirection: "row", alignItems: "center", gap: 2, backgroundColor: colors.surfaceContainerHigh, borderRadius: radius.full, padding: 2 },
  viewToggleBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.full },
  viewToggleBtnActive: { backgroundColor: colors.primary },
  entryRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "stretch", gap: spacing.sm, marginHorizontal: spacing.containerMargin },
  entryButton: {
    flex: 1,
    minHeight: 56,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
  },
  entryButtonText: { flexShrink: 1, fontSize: 14, fontWeight: "700", color: colors.secondary, textAlign: "center" },
  filterButton: {
    minHeight: 44,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerLow,
  },
  filterButtonText: { fontSize: 13, fontWeight: "700", color: colors.secondary },
  filterButtonTextActive: { color: colors.onSecondary },
  filterLabel: { fontSize: 14, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left", marginTop: spacing.xs },
  loadMoreButton: { alignSelf: "center", minHeight: 48, justifyContent: "center", paddingHorizontal: spacing.lg, marginVertical: spacing.sm, borderRadius: radius.full, borderWidth: 1, borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainerLowest },
  loadMoreText: { fontSize: 15, fontWeight: "700", color: colors.secondary },
  searchBar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.containerMargin,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    height: 52,
  },
  input: { flex: 1, fontSize: typography.bodyMd.fontSize, color: colors.onSurface },
  categoryWrap: {
    paddingHorizontal: spacing.containerMargin,
  },
  categoryGrid: {
    flexDirection: isArabic ? "row-reverse" : "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    paddingHorizontal: spacing.containerMargin,
  },
  typeCard: {
    flexGrow: 1,
    flexBasis: "30%",
    height: 92,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
  },
  typeCardActive: { borderColor: colors.primary, backgroundColor: colors.primaryContainer },
  typeLabel: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center", lineHeight: 20 },
  typeLabelActive: { color: colors.primary },
  filtersScroll: { flexShrink: 1, maxHeight: "48%" },
  filtersPanel: {
    marginHorizontal: spacing.containerMargin,
    padding: spacing.md,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.lg,
    gap: spacing.sm,
  },
  filterInput: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerLowest,
  },
  chipRow: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.xs },
  row: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  relaxationBanner: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "flex-start",
    gap: 6,
    marginHorizontal: spacing.containerMargin,
    padding: spacing.sm,
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.DEFAULT,
  },
  relaxationText: { flex: 1, fontSize: 14, color: colors.onSecondaryContainer, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
  resultsContainer: { padding: spacing.containerMargin, gap: spacing.sm },
  gridRow: { gap: spacing.sm },
  gridCell: { flex: 1 },
  resultCount: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.onSurfaceVariant,
    textAlign: isArabic ? "right" : "left",
    marginBottom: spacing.xs,
  },
  empty: { textAlign: "center", color: colors.onSurfaceVariant, marginTop: spacing.xl },
  emptyWrap: { alignItems: "center", gap: spacing.md },
  clearButton: { minHeight: 48, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary, borderRadius: radius.full, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  clearButtonText: { color: colors.onPrimary, fontWeight: "700" },
  });
}
