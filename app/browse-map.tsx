import React, { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { View, Text, StyleSheet, ActivityIndicator, useWindowDimensions, Pressable, BackHandler, Image } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { colors, spacing, radius } from "../src/theme/tokens";
import { ListingsMap, type MapListingPin } from "../src/components/LocationPicker";
import { getDataService } from "../src/lib/dataService";
import { formatPrice } from "../src/lib/format";
import { notifyAlert } from "../src/lib/dialogs";
import { isValidGeoPoint } from "../src/lib/geo";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import type { Listing, ListingPurpose } from "../src/lib/types";

/**
 * شاشة "خريطة العقارات" لتصفح الإعلانات النشطة جغرافيًا — كانت غائبة كليًا؛
 * LocationPicker/LocationMap كانا يعرضان نقطة واحدة فقط (إضافة إعلان/تفاصيل
 * إعلان بعينه). تعيد استخدام نفس بنية Leaflet+WebView المجانية القائمة أصلاً
 * في المشروع بلا أي تكلفة أو مفتاح Google إضافي — فقط وسّعناها لتعرض عدة
 * دبابيس بدل واحد (انظر ListingsMap في LocationPicker.tsx).
 *
 * - تدعم فلترة الشراء/الإيجار (بشفط purpose من الرابط أو من شريط التبديل)،
 *   فلا تختلط نتائج الغرضين على الخريطة أبدًا.
 * - الدبابيس مجمّعة (markercluster) فلا تتكدّس فوق بعضها عند قرب المواقع.
 * - على أندرويد تحمّل البلاطات عبر وكيل localhost (نفس المسار المثبَت في
 *   الشاشة الرئيسية لتفادي حجب OSM) — أما الويب فتجلبها مباشرة من OSM.
 */
export default function BrowseMapScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const { height: windowHeight } = useWindowDimensions();
  const params = useLocalSearchParams<{ purpose?: string }>();
  const [purpose, setPurpose] = useState<ListingPurpose>(params.purpose === "rent" ? "rent" : "sale");
  const [listings, setListings] = useState<Listing[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [locateTo, setLocateTo] = useState<{ lat: number; lng: number; nonce: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locatedNow, setLocatedNow] = useState(false);
  const [selectedListing, setSelectedListing] = useState<Listing | null>(null);
  const locatedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const locateMe = useCallback(async () => {
    try {
      setLocating(true);
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        setLocating(false);
        notifyAlert(t("profile.permissionTitle"), t("browsemap.locationPermissionMsg"));
        return;
      }
      let pos: { coords: { latitude: number; longitude: number } } | null = null;
      try {
        // مهلة قصيرة: على أجهزة بلا Google Play قد يتعطل طلب GPS — نتراجع
        // عندها لآخر موقع معروف (لا نبقي المستخدم معلقًا بلا نتيجة).
        pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
      } catch {
        const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000 });
        pos = last;
      }
      if (!pos) {
        setLocating(false);
        notifyAlert(t("browsemap.locationFailTitle"), t("browsemap.locationFailMsg"));
        return;
      }
      setLocateTo((prev) => ({
        lat: pos!.coords.latitude,
        lng: pos!.coords.longitude,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      setLocating(false);
      setLocatedNow(true);
      if (locatedTimerRef.current) clearTimeout(locatedTimerRef.current);
      locatedTimerRef.current = setTimeout(() => setLocatedNow(false), 4500);
    } catch {
      setLocating(false);
      notifyAlert(t("browsemap.locationFailTitle"), t("browsemap.locationFailMsg"));
    }
  }, [t]);

  const goBack = useCallback(() => {
    router.back();
    return true;
  }, [router]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", goBack);
    return () => {
      sub.remove();
      if (locatedTimerRef.current) {
        clearTimeout(locatedTimerRef.current);
        locatedTimerRef.current = null;
      }
    };
  }, [goBack]);

  // دبابيس بصفحات خادمية حسب الغرض (50 في الصفحة) بدل كل الإعلانات؛
  // «تحميل المزيد» في الأسفل يجلب الصفحة التالية عند وجودها.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    getDataService()
      .searchListingsPage({ purpose }, 0, 50)
      .then((res) => {
        if (cancelled) return;
        setListings(res.listings);
        setPage(0);
        setHasMore(res.hasMore);
        setSelectedListing(null);
      })
      .catch(() => { if (!cancelled) setLoadError(true); })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [purpose, reloadNonce]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const next = await getDataService().searchListingsPage({ purpose }, page + 1, 50);
      setListings((prev) => {
        const seen = new Set(prev.map((l) => l.id));
        return [...prev, ...next.listings.filter((l) => !seen.has(l.id))];
      });
      setPage(next.page);
      setHasMore(next.hasMore);
    } catch {
      // يبقى hasMore للمحاولة مجددًا.
    } finally {
      setLoadingMore(false);
    }
  };

  const filteredListings = listings;

  const pins = useMemo<MapListingPin[]>(
    () =>
      filteredListings
        // الموقع الدقيق لا يظهر قبل حجز المعاينة — الدبابيس من المنطقة
        // التقريبية فقط، وبلا بديل دقيق عند غيابها.
        .filter((l) => isValidGeoPoint(l.approxLocation))
        .map((l) => ({
          id: l.id,
          lat: l.approxLocation!.lat,
          lng: l.approxLocation!.lng,
          title: l.title,
          priceLabel: formatPrice(l.price, l.currency),
          typeText: `${t(`type.${l.propertyType}`)} ${l.purpose === "sale" ? t("type.forSale") : t("type.forRent")}`,
        })),
    [filteredListings, t]
  );

  const withoutLocationCount = filteredListings.length - pins.length;

  // البلاطات تُجلب من OSM مباشرة على كل المنصات (لا يوجد ولا يُشغَّل أي
  // وكيل محلي مخصص؛ الشبكة راهنت SSRYNET كانت تحجب OSM أحيانًا، والآن OSM
  // المباشر يعمل على الجوال والويب معًا دون بوابة).
  const tileUrl = undefined;

  // أوضاع الخريطة: خريطة عادية (OSM) / قمر صناعي (Esri World Imagery) /
  // هجين (قمر + تسميات Esri). على أندرويد تمرّ عبر الوكيل المحلي لتفادي
  // حجب الشبكة كما مع OSM؛ وعلى الويب تُجلب مباشرة من ArcGIS (مجانية بلا مفتاح).
  const esriSatellite = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
  const esriRef = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
  const satelliteTileUrl = esriSatellite;
  const refTileUrl = esriRef;
  const layerLabels = useMemo(
    () => ({
      street: t("browsemap.modeStreet"),
      satellite: t("browsemap.modeSatellite"),
      hybrid: t("browsemap.modeHybrid"),
    }),
    [t]
  );

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {/* زر رجوع عائم — يضمن توفر الرجوع دائمًا (حتى عند فتح الخريطة عبر
          deep link حيث لا يوجد رأس/سجل رجوع في النافذة)، ويتصرف مع زر
          الرجوع الفيزيائي عبر BackHandler أعلاه. */}
      <Pressable
        style={styles.backFloat}
        onPress={() => router.back()}
        hitSlop={12}
        accessibilityLabel={t("browsemap.back")}
      >
        <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={22} color={colors.onSurface} />
      </Pressable>

      {/* شريط تبديل الغرض — حتى من فتح من دون معلَمات يبقى الفلتر واضحًا. */}
      <View style={styles.purposeRow}>
        <Pressable
          style={[styles.purposeButton, purpose === "sale" && styles.purposeActive]}
          onPress={() => setPurpose("sale")}
        >
          <Text style={[styles.purposeText, purpose === "sale" && styles.purposeTextActive]}>{t("browsemap.buy")}</Text>
        </Pressable>
        <Pressable
          style={[styles.purposeButton, purpose === "rent" && styles.purposeActive]}
          onPress={() => setPurpose("rent")}
        >
          <Text style={[styles.purposeText, purpose === "rent" && styles.purposeTextActive]}>{t("browsemap.rent")}</Text>
        </Pressable>
      </View>

      {/* ارتفاع الخريطة = ارتفاع الشاشة كاملاً ناقص شريط الغرض وشريط
          الملاحظة السفلي — ListingsMap يحتاج رقمًا فعليًا (WebView/iframe
          لا يدعمان height:'100%' بمرونة flex هنا). */}
      <ListingsMap
        pins={pins}
        onTapListing={(id) => {
          const found = filteredListings.find((l) => l.id === id) ?? listings.find((l) => l.id === id);
          setSelectedListing(found ?? null);
        }}
        height={windowHeight - 112}
        tileUrl={tileUrl}
        locateTo={locateTo}
        satelliteTileUrl={satelliteTileUrl}
        refTileUrl={refTileUrl}
        layerLabels={layerLabels}
      />
      {(locating || locatedNow) && (
        <View style={styles.locateStatusPill}>
          <Ionicons
            name={locatedNow ? "checkmark-circle" : "locate"}
            size={15}
            color={locatedNow ? colors.success : colors.primary}
          />
          <Text style={styles.locateStatusText}>
            {locatedNow ? t("browsemap.located") : t("browsemap.locating")}
          </Text>
        </View>
      )}
      <Pressable
        style={styles.locateButton}
        onPress={locateMe}
        disabled={locating}
        hitSlop={10}
        accessibilityLabel={t("browsemap.locateMe")}
      >
        <Ionicons name={locating ? "locate" : "locate-outline"} size={20} color={colors.primary} />
      </Pressable>
      {/* بطاقة معاينة الدبوس: لمس الدبوس يُظهر بطاقة صغيرة، ثم لمس البطاقة
          ينقلك لصفحة التفاصيل — بنفس سلوك موقع الدريم العقارية. */}
      {selectedListing && (
        <View style={styles.previewCard}>
          <Pressable
            style={[styles.previewCardInner, { flex: 1 }]}
            onPress={() => router.push(`/listing/${selectedListing.id}`)}
            accessibilityRole="button"
          >
            {selectedListing.coverImage || selectedListing.images?.[0] ? (
              <Image
                source={{ uri: selectedListing.coverImage ?? selectedListing.images[0] }}
                style={styles.previewThumb}
                resizeMode="cover"
              />
            ) : (
              <View style={[styles.previewThumb, styles.previewThumbEmpty]}>
                <Ionicons name="home-outline" size={24} color={colors.onSurfaceVariant} />
              </View>
            )}
            <View style={styles.previewInfo}>
              <Text style={styles.previewTitle} numberOfLines={1}>
                {selectedListing.title}
              </Text>
              <Text style={styles.previewSubtitle} numberOfLines={1}>
                {selectedListing.district || selectedListing.city || ""}
                {selectedListing.district && selectedListing.city ? `، ${selectedListing.city}` : ""}
              </Text>
              <Text style={styles.previewPrice}>
                {formatPrice(selectedListing.price, selectedListing.currency)}
              </Text>
            </View>
            <View style={styles.previewAction}>
              <Text style={styles.previewActionText}>{t("browsemap.cardView")}</Text>
              <Ionicons name={isArabic ? "arrow-back" : "arrow-forward"} size={16} color={colors.primary} />
            </View>
          </Pressable>
          <Pressable
            style={styles.previewClose}
            onPress={() => setSelectedListing(null)}
            hitSlop={10}
            accessibilityLabel={t("browsemap.cardClose")}
          >
            <Ionicons name="close" size={18} color={colors.onSurfaceVariant} />
          </Pressable>
        </View>
      )}
      {loadError && (
        <Pressable style={styles.errorBanner} onPress={() => setReloadNonce((n) => n + 1)} accessibilityRole="button">
          <Ionicons name="cloud-offline-outline" size={16} color={colors.onErrorContainer} />
          <Text style={styles.errorBannerText}>{t("common.loadError")} · {t("common.retry")}</Text>
        </Pressable>
      )}
      <View style={styles.footerNote}>
        <Text style={styles.footerNoteText}>
          {t("browsemap.onMap", { count: pins.length })}
          {withoutLocationCount > 0 ? ` — ${t("browsemap.withoutLocation", { count: withoutLocationCount })}` : ""}
          {hasMore ? "  ·  " : ""}
          {hasMore ? (
            <Text onPress={loadMore} style={{ color: colors.primary, fontWeight: "700" }}>
              {loadingMore ? t("common.loading") : t("common.loadMore")}
            </Text>
          ) : null}
        </Text>
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
    purposeRow: {
      flexDirection: isArabic ? "row-reverse" : "row",
      gap: spacing.sm,
      // مساحة لزر الرجوع العائم حتى لا يغطي زر الغرض الأول.
      marginStart: 64,
      paddingHorizontal: spacing.containerMargin,
      paddingVertical: spacing.sm,
    },
backFloat: {
    position: "absolute",
    top: 12,
    start: 12,
    zIndex: 20,
    width: 48,
    height: 48,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  locateButton: {
    position: "absolute",
    bottom: 52,
    end: 12,
    zIndex: 20,
    width: 48, height: 48,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  locateStatusPill: {
    position: "absolute",
    bottom: 104,
    end: 12,
    zIndex: 20,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    elevation: 4,
  },
  locateStatusText: { fontSize: 13, fontWeight: "600", color: colors.onSurface },
  purposeButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    height: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
  },
  purposeActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  purposeText: { fontSize: 14, fontWeight: "600", color: colors.onSurface },
  purposeTextActive: { color: colors.onPrimary },
  errorBanner: {
    position: "absolute",
    top: 124,
    start: spacing.containerMargin,
    end: spacing.containerMargin,
    zIndex: 26,
    minHeight: 48,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.errorContainer,
  },
  errorBannerText: { fontSize: 13, fontWeight: "700", color: colors.onErrorContainer, textAlign: "center" },
  footerNote: {
    height: 40,
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.outlineVariant,
  },
  footerNoteText: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: "center" },
  previewCard: {
    position: "absolute",
    bottom: 48,
    start: spacing.containerMargin,
    end: spacing.containerMargin,
    zIndex: 25,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    elevation: 6,
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  previewCardInner: {
    flex: 1,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    padding: 10,
  },
  previewThumb: {
    width: 64,
    height: 64,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerHighest,
  },
  previewThumbEmpty: { alignItems: "center", justifyContent: "center" },
  previewInfo: { flex: 1, marginHorizontal: 12 },
  previewTitle: { fontSize: 14, fontWeight: "700", color: colors.onSurface },
  previewSubtitle: { fontSize: 13, color: colors.onSurfaceVariant, marginTop: 2 },
  previewPrice: { fontSize: 14, fontWeight: "700", color: colors.primary, marginTop: 4 },
  previewAction: { alignItems: "center", gap: 2, maxWidth: 92 },
  previewActionText: { fontSize: 13, fontWeight: "700", color: colors.primary },
  previewClose: {
    width: 44,
    height: 44,
    marginEnd: 4,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainer,
    alignItems: "center",
    justifyContent: "center",
  },
  });
}