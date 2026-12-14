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
import { searchListings, rankSearchResults, ListingFilters } from "../../src/lib/search";
import { parseSearchState, serializeSearchState } from "../../src/lib/searchState";
import { useT, type TKey } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { CURRENCIES, CURRENCY_LABEL } from "../../src/lib/format";
import type { Listing, PropertyType, ListingPurpose, Currency } from "../../src/lib/types";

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

const VIEW_MODE_KEY = "aqari:listingViewMode";
const SEARCH_STATE_KEY = "aqari:searchState";

export default function SearchScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ type?: string; purpose?: string }>();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [allListings, setAllListings] = useState<Listing[]>([]);
  const [officePremiumMap, setOfficePremiumMap] = useState<Record<string, boolean>>({});
  const [showFilters, setShowFilters] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");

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
    // ملاحظة: listListings() الحالية تُرجع فقط الإعلانات النشطة (وهي كل ما
    // يحتاجه البحث)، لكنها لا تُطبِّق فلاتر الخادم — البحث كله يتم هنا محليًا
    // على القائمة الكاملة. لمنصة بحجم كبير (آلاف الإعلانات من مكاتب متعددة)
    // هذا يجب أن ينتقل لفلترة على مستوى الخادم/قاعدة البيانات لاحقًا، لكن
    // المنطق نفسه (searchListings) بيور ولا يتغيّر — فقط مصدر البيانات يتغيّر.
    getDataService().listListings().then(setAllListings);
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
    if (minPrice.trim()) f.minPrice = Number(minPrice);
    if (maxPrice.trim()) f.maxPrice = Number(maxPrice);
    if (minBedrooms.trim()) f.minBedrooms = Number(minBedrooms);
    return f;
  }, [city, district, purpose, propertyType, currency, minPrice, maxPrice, minBedrooms]);

  const result = useMemo(() => searchListings(allListings, filters), [allListings, filters]);
  const hasAnyFilter = Object.keys(filters).length > 0;

  // ترتيب النتائج (قرار منتج): مميز أولًا ثم الأحدث — عبر rankSearchResults
  // النقية، ليُصبح جاهزًا للنقل لفرز خادمي بلا تغيير في الواجهة.
  const displayedListings = useMemo(() => {
    const base = result.exactListings.length > 0 ? result.exactListings : (result.relaxation?.listings ?? []);
    return rankSearchResults(base, (l) => Boolean(l.officeId && officePremiumMap[l.officeId]));
  }, [result, officePremiumMap]);

  return (
    <View style={styles.screen}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>{t("search.header")}</Text>
        <View style={styles.viewToggle}>
          <Pressable
            style={[styles.viewToggleBtn, viewMode === "list" && styles.viewToggleBtnActive]}
            onPress={() => selectViewMode("list")}
            accessibilityLabel={t("search.listView")}
            hitSlop={6}
          >
            <Ionicons name="list-outline" size={17} color={viewMode === "list" ? colors.onPrimary : colors.onSurfaceVariant} />
          </Pressable>
          <Pressable
            style={[styles.viewToggleBtn, viewMode === "grid" && styles.viewToggleBtnActive]}
            onPress={() => selectViewMode("grid")}
            accessibilityLabel={t("search.gridView")}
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
          placeholderTextColor={colors.outline}
          style={styles.input}
          textAlign={isArabic ? "right" : "left"}
        />
        <Pressable onPress={() => setShowFilters((v) => !v)} hitSlop={8}>
          <Ionicons name="options-outline" size={20} color={showFilters ? colors.secondary : colors.onSurfaceVariant} />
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

      {/* دخول مباشر لشاشة الخريطة — كانت غائبة كليًا عن التطبيق. */}
      <Pressable
        onPress={() => router.push({ pathname: "/browse-map", params: purpose ? { purpose } : {} })}
        hitSlop={8}
        style={styles.mapEntryRow}
      >
        <Ionicons name="map-outline" size={16} color={colors.secondary} />
        <Text style={styles.mapEntryText}>{t("search.mapEntry")}</Text>
      </Pressable>

      {showFilters && (
        <ScrollView contentContainerStyle={styles.filtersPanel}>
          <TextInput
            value={city}
            onChangeText={setCity}
            placeholder={t("search.cityPlaceholder")}
            placeholderTextColor={colors.outline}
            style={styles.filterInput}
            textAlign={isArabic ? "right" : "left"}
          />

          <View style={styles.chipRow}>
            <Chip label={t("home.buy")} active={purpose === "sale"} onPress={() => setPurpose(purpose === "sale" ? null : "sale")} />
            <Chip label={t("home.rent")} active={purpose === "rent"} onPress={() => setPurpose(purpose === "rent" ? null : "rent")} />
          </View>

          <View style={styles.chipRow}>
            {PROPERTY_TYPES.map((t2) => (
              <Chip
                key={t2.key}
                label={t(t2.labelKey)}
                active={propertyType === t2.key}
                onPress={() => setPropertyType(propertyType === t2.key ? null : t2.key)}
              />
            ))}
          </View>

          {/* عملة فلتر السعر: لا مقارنة أسعار بين عملات مختلفة (لا تحويل). */}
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

          <View style={styles.row}>
            <TextInput
              value={minPrice}
              onChangeText={setMinPrice}
              placeholder={t("search.minPrice")}
              keyboardType="numeric"
              placeholderTextColor={colors.outline}
              style={[styles.filterInput, { flex: 1 }]}
              textAlign={isArabic ? "right" : "left"}
            />
            <TextInput
              value={maxPrice}
              onChangeText={setMaxPrice}
              placeholder={t("search.maxPrice")}
              keyboardType="numeric"
              placeholderTextColor={colors.outline}
              style={[styles.filterInput, { flex: 1 }]}
              textAlign={isArabic ? "right" : "left"}
            />
          </View>

          <TextInput
            value={minBedrooms}
            onChangeText={setMinBedrooms}
            placeholder={t("search.minBedrooms")}
            keyboardType="numeric"
            placeholderTextColor={colors.outline}
            style={styles.filterInput}
            textAlign={isArabic ? "right" : "left"}
          />
        </ScrollView>
      )}

      {result.relaxation && (
        <View style={styles.relaxationBanner}>
          <Ionicons name="bulb-outline" size={16} color={colors.onSecondaryContainer} />
          <Text style={styles.relaxationText}>{result.relaxation.message}</Text>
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
            />
          </View>
        )}
        ListHeaderComponent={
          displayedListings.length > 0 ? (
            <Text style={styles.resultCount}>{t("search.resultsCount", { count: displayedListings.length })}</Text>
          ) : null
        }
        ListEmptyComponent={
          <Text style={styles.empty}>
            {hasAnyFilter ? t("search.emptyFiltered") : t("search.emptyStart")}
          </Text>
        }
      />
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56, gap: spacing.sm },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  headerRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.containerMargin,
  },
  viewToggle: { flexDirection: "row", alignItems: "center", gap: 2, backgroundColor: colors.surfaceContainerHigh, borderRadius: radius.full, padding: 2 },
  viewToggleBtn: { width: 30, height: 28, alignItems: "center", justifyContent: "center", borderRadius: radius.full },
  viewToggleBtnActive: { backgroundColor: colors.primary },
  mapEntryRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    marginHorizontal: spacing.containerMargin,
    alignSelf: isArabic ? "flex-start" : "flex-end",
  },
  mapEntryText: { fontSize: 12, fontWeight: "700", color: colors.secondary },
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
  filtersPanel: {
    marginHorizontal: spacing.containerMargin,
    padding: spacing.md,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.lg,
    gap: spacing.sm,
  },
  filterInput: {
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
  relaxationText: { flex: 1, fontSize: 12, color: colors.onSecondaryContainer, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
  resultsContainer: { padding: spacing.containerMargin, gap: spacing.sm },
  gridRow: { gap: spacing.sm },
  gridCell: { flex: 1 },
  resultCount: {
    fontSize: typography.labelSm.fontSize,
    color: colors.onSurfaceVariant,
    textAlign: isArabic ? "right" : "left",
    marginBottom: spacing.xs,
  },
  empty: { textAlign: "center", color: colors.onSurfaceVariant, marginTop: spacing.xl },
  });
}
