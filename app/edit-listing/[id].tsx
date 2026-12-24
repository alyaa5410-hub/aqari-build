import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, ScrollView, StyleSheet, Pressable, ActivityIndicator, Image } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { PrimaryButton } from "../../src/components/PrimaryButton";
import { Chip } from "../../src/components/Chip";
import { PropertyTypeGrid } from "../../src/components/PropertyTypeGrid";
import { LocationMap } from "../../src/components/LocationPicker";
import { beginLocationPick } from "../../src/lib/locationPick";
import { getDataService } from "../../src/lib/dataService";
import { processListingImage } from "../../src/lib/imageProcessing";
import { notifyAlert } from "../../src/lib/dialogs";
import { CURRENCIES, CURRENCY_LABEL } from "../../src/lib/format";
import type { PropertyType, ListingPurpose, PropertyCondition, Listing, Currency } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

/**
 * تعديل إعلان قائم — لم تكن هذه الشاشة موجودة إطلاقًا (my-listings.tsx كانت
 * للعرض والتجديد فقط). لا تُعيد نموذج إضافة الإعلان الكامل (عقد الإدراج
 * الحصري، تقييم السعر...) عمدًا — تلك خطوات "نشر جديد" حدثت مسبقًا؛ هذه
 * الشاشة تعدّل محتوى إعلان موجود بالفعل فقط (النص والحقول + إدارة الصور
 * والصورة الرئيسية). تعديل الموقع الدقيق غير مشمول في هذا الإصدار (نطاق
 * مقصود لتفادي مخاطرة كبيرة على شاشة التعديل)؛ يبقى ممكنًا لاحقًا.
 */

const PROPERTY_TYPES: { key: PropertyType; labelKey: string }[] = [
  { key: "villa", labelKey: "editlisting.type.villa" },
  { key: "apartment", labelKey: "editlisting.type.apartment" },
  { key: "land", labelKey: "editlisting.type.land" },
  { key: "office", labelKey: "editlisting.type.office" },
  { key: "farm", labelKey: "editlisting.type.farm" },
  { key: "shop", labelKey: "editlisting.type.shop" },
  { key: "showroom", labelKey: "editlisting.type.showroom" },
  { key: "warehouse", labelKey: "editlisting.type.warehouse" },
  { key: "building", labelKey: "editlisting.type.building" },
];

const CONDITIONS: { key: PropertyCondition; labelKey: string }[] = [
  { key: "excellent", labelKey: "editlisting.condition.excellent" },
  { key: "good", labelKey: "editlisting.condition.good" },
  { key: "needs_renovation", labelKey: "editlisting.condition.needsRenovation" },
  { key: "shell", labelKey: "editlisting.condition.shell" },
];

const PLACEHOLDER_IMAGE = "https://images.unsplash.com/photo-1560518883-ce09059eeffa?w=1200";

const MAX_IMAGES = 6;

export default function EditListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [purpose, setPurpose] = useState<ListingPurpose>("sale");
  const [propertyType, setPropertyType] = useState<PropertyType>("apartment");
  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [bedrooms, setBedrooms] = useState("");
  const [bathrooms, setBathrooms] = useState("");
  const [areaSqm, setAreaSqm] = useState("");
  const [condition, setCondition] = useState<PropertyCondition>("good");
  const [officialAdReference, setOfficialAdReference] = useState("");
  const [electricity, setElectricity] = useState(false);
  const [water, setWater] = useState(false);
  const [sewage, setSewage] = useState(false);
  // الموقع الدقيق — يُحمَّل من الإعلان ويُعدَّل عبر شاشة اختيار الموقع الكاملة.
  const [exactLat, setExactLat] = useState("");
  const [exactLng, setExactLng] = useState("");
  // إدارة صور الإعلان والصورة الرئيسية — العبارة "مرفوعة من قبل" تُحفظ
  // روابط عامة في images وتُحدد الصورة الرئيسية (coverUrl) إحداها.
  const [images, setImages] = useState<string[]>([]);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [removedImages, setRemovedImages] = useState<string[]>([]);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      notifyAlert(t("editlisting.notFoundTitle"), t("editlisting.notFoundMsg"));
      router.back();
      return;
    }
    svc
      .getListing(id)
      .then((listing) => {
        if (!listing) {
          notifyAlert(t("editlisting.notFoundTitle"), t("editlisting.notFoundMsg"));
          router.back();
          return;
        }
        if (listing.ownerId !== svc.currentUserId) {
          notifyAlert(t("editlisting.unauthorizedTitle"), t("editlisting.unauthorizedMsg"));
          router.back();
          return;
        }
        setTitle(listing.title);
        setPrice(String(listing.price));
        setCurrency(listing.currency);
        setPurpose(listing.purpose);
        setPropertyType(listing.propertyType);
        setCity(listing.city);
        setDistrict(listing.district);
        setBedrooms(String(listing.bedrooms));
        setBathrooms(String(listing.bathrooms));
        setAreaSqm(String(listing.areaSqm));
        setCondition(listing.condition);
        setOfficialAdReference(listing.officialAdReference ?? "");
        setElectricity(listing.utilities?.electricity ?? false);
        setWater(listing.utilities?.water ?? false);
        setSewage(listing.utilities?.sewage ?? false);
        setImages(listing.images ?? []);
        setCoverUrl(listing.coverImage ?? null);
        // تحميل الموقع السابق تلقائيًا حتى يبدأ المحدِّد من نفس النقطة.
        const loc = listing.exactLocation;
        setExactLat(loc && Number.isFinite(loc.lat) ? String(loc.lat) : "");
        setExactLng(loc && Number.isFinite(loc.lng) ? String(loc.lng) : "");
        setLoading(false);
      })
      .catch(() => {
        notifyAlert(t("editlisting.errorTitle"), t("editlisting.loadFailMsg"));
        router.back();
      });
  }, [id]);

  const validLocation = (): { lat: number; lng: number } | null => {
    const lat = Number(exactLat);
    const lng = Number(exactLng);
    if (!exactLat.trim() || !exactLng.trim()) return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    if (lat === 0 && lng === 0) return null;
    return { lat, lng };
  };

  const openLocationPicker = () => {
    beginLocationPick((point) => {
      setExactLat(point.lat.toFixed(6));
      setExactLng(point.lng.toFixed(6));
    });
    const valid = validLocation();
    router.push({
      pathname: "/location-picker",
      params: { lat: valid ? exactLat : "", lng: valid ? exactLng : "" },
    });
  };

  const save = async () => {
    if (!title.trim() || !city.trim() || !district.trim() || !price.trim() || !areaSqm.trim()) {
      notifyAlert(t("editlisting.missingDataTitle"), t("editlisting.missingFieldsMsg"));
      return;
    }
    const priceNum = Number(price);
    const areaNum = Number(areaSqm);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      notifyAlert(t("editlisting.invalidPriceTitle"), t("editlisting.invalidNumberMsg"));
      return;
    }
    if (!Number.isFinite(areaNum) || areaNum <= 0) {
      notifyAlert(t("editlisting.invalidAreaTitle"), t("editlisting.invalidNumberMsg"));
      return;
    }
    const bedroomsNum = bedrooms.trim() ? Number(bedrooms) : 0;
    const bathroomsNum = bathrooms.trim() ? Number(bathrooms) : 0;
    if (!Number.isInteger(bedroomsNum) || bedroomsNum < 0 || !Number.isInteger(bathroomsNum) || bathroomsNum < 0) {
      notifyAlert(t("editlisting.missingDataTitle"), t("editlisting.invalidNumberMsg"));
      return;
    }
    setSaving(true);
    try {
      const loc = validLocation();
      await svc.updateListing(id, {
        title: title.trim(),
        price: priceNum,
        currency,
        purpose,
        propertyType,
        city: city.trim(),
        district: district.trim(),
        bedrooms: bedroomsNum,
        bathrooms: bathroomsNum,
        areaSqm: areaNum,
        condition,
        officialAdReference: officialAdReference.trim() || undefined,
        utilities: { electricity, water, sewage },
        images: images.length ? images : [PLACEHOLDER_IMAGE],
        coverImage: images.length ? coverUrl ?? images[0] : PLACEHOLDER_IMAGE,
        exactLocation: loc ?? null,
      });
      await Promise.all(removedImages.map((url) => svc.removeListingImage(url).catch(() => {})));
      setRemovedImages([]);
      notifyAlert(t("common.opDone", { action: t("editlisting.saveButton") }), t("editlisting.savedMsg"));
      router.replace(`/listing/${id}`);
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("editlisting.saveButton") }), humanErrorMessage(e, t, t("editlisting.tryAgain")));
    } finally {
      setSaving(false);
    }
  };

  const pickMore = async () => {
    if (images.length >= MAX_IMAGES) return;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notifyAlert(t("profile.permissionTitle"), t("editlisting.permissionImagesMsg"));
      return;
    }
    setPicking(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: MAX_IMAGES - images.length,
        quality: 0.8,
      });
      if (result.canceled) return;
      const uploaded: string[] = [];
      for (const asset of result.assets) {
        const processed = await processListingImage(asset.uri);
        uploaded.push(await svc.uploadListingImage(processed.largeUri, processed.thumbUri));
      }
      setImages((prev) => [...prev, ...uploaded].slice(0, MAX_IMAGES));
    } catch {
      notifyAlert(t("common.opFail", { action: t("editlisting.addImagesButton") }), t("editlisting.imageUploadFailMsg"));
    } finally {
      setPicking(false);
    }
  };

  const removeImage = (url: string) => {
    // لا حذف من التخزين قبل الحفظ: الخروج دون حفظ كان يترك الإعلان بصورة مكسورة.
    const next = images.filter((u) => u !== url);
    setRemovedImages((prev) => [...prev, url]);
    setImages(next);
    if (url === coverUrl) setCoverUrl(next.length ? next[0] : null);
  };

  const chooseMain = (url: string) => {
    // الصورة الرئيسية تُدخل المعرض حتمًا (العمود cover_image إحدى صور
    // images — انظر 20261018_listings_cover_image.sql) — التحديث عند الحفظ.
    setCoverUrl(url);
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.label}>{t("editlisting.titleLabel")}</Text>
      <TextInput value={title} onChangeText={setTitle} style={styles.input} textAlign={isArabic ? "right" : "left"} />

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("editlisting.priceLabel")}</Text>
          <TextInput value={price} onChangeText={setPrice} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
      </View>

      <Text style={styles.label}>{t("editlisting.currencyLabel")}</Text>
      <View style={styles.chipsRow}>
        {CURRENCIES.map((c) => (
          <Chip key={c} label={CURRENCY_LABEL[c]} active={currency === c} onPress={() => setCurrency(c)} />
        ))}
      </View>
      <Text style={styles.helperHint}>{t("editlisting.priceNote")}</Text>

      <Text style={styles.label}>{t("editlisting.purposeLabel")}</Text>
      <View style={styles.chipsRow}>
        <Chip label={t("editlisting.purpose.sale")} active={purpose === "sale"} onPress={() => setPurpose("sale")} />
        <Chip label={t("editlisting.purpose.rent")} active={purpose === "rent"} onPress={() => setPurpose("rent")} />
      </View>

      <Text style={styles.label}>{t("editlisting.propertyTypeLabel")}</Text>
      <PropertyTypeGrid
        cards={PROPERTY_TYPES.map((pt) => ({ key: pt.key, label: t(pt.labelKey) }))}
        value={propertyType}
        onSelect={(key) => setPropertyType(key)}
      />

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("editlisting.cityLabel")}</Text>
          <TextInput value={city} onChangeText={setCity} style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("editlisting.districtLabel")}</Text>
          <TextInput value={district} onChangeText={setDistrict} style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
      </View>

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("editlisting.bedroomsLabel")}</Text>
          <TextInput value={bedrooms} onChangeText={setBedrooms} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("editlisting.bathroomsLabel")}</Text>
          <TextInput value={bathrooms} onChangeText={setBathrooms} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("editlisting.areaLabel")}</Text>
          <TextInput value={areaSqm} onChangeText={setAreaSqm} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
      </View>

      <Text style={styles.label}>{t("editlisting.conditionLabel")}</Text>
      <View style={styles.chipsWrap}>
        {CONDITIONS.map((c) => (
          <Chip key={c.key} label={t(c.labelKey)} active={condition === c.key} onPress={() => setCondition(c.key)} />
        ))}
      </View>

      {/* رقم ترخيص/تسجيل الإعلان الرسمي — حقل جديد لم يكن موجودًا سابقًا على
          مستوى الإعلان (اختياري، انظر توثيق officialAdReference في types.ts). */}
      <Text style={styles.label}>{t("editlisting.referenceLabel")}</Text>
      <TextInput
        value={officialAdReference}
        onChangeText={setOfficialAdReference}
        style={styles.input}
        textAlign={isArabic ? "right" : "left"}
        placeholder={t("editlisting.referencePlaceholder")}
        placeholderTextColor={colors.onSurfaceVariant}
      />

      {/* الخدمات الأساسية — حقل جديد لم يكن موجودًا سابقًا، مهم خصوصًا لإعلانات الأراضي. */}
      <Text style={styles.label}>{t("editlisting.utilitiesLabel")}</Text>
      <View style={styles.chipsRow}>
        <Chip label={t("editlisting.utility.electricity")} active={electricity} onPress={() => setElectricity((v) => !v)} />
        <Chip label={t("editlisting.utility.water")} active={water} onPress={() => setWater((v) => !v)} />
        <Chip label={t("editlisting.utility.sewage")} active={sewage} onPress={() => setSewage((v) => !v)} />
      </View>

      {/* الموقع الدقيق على الخريطة — يُحمَّل من الإعلان ويُعدَّل عبر الشاشة الكاملة. */}
      <Text style={styles.label}>{t("addlisting.exactLocationTitle")}</Text>
      <Text style={styles.locationHint}>{t("addlisting.exactLocationSubtitle")}</Text>
      <Pressable style={styles.mapPreview} onPress={openLocationPicker} accessibilityRole="button" accessibilityLabel={t("addlisting.openMapTitle")}>
        {validLocation() ? (
          <View pointerEvents="none">
            <LocationMap point={validLocation()!} height={180} />
          </View>
        ) : (
          <View style={styles.mapPreviewPlaceholder}>
            <Ionicons name="map-outline" size={30} color={colors.secondary} />
            <Text style={styles.mapPreviewPlaceholderText}>{t("addlisting.openMapTitle")}</Text>
          </View>
        )}
        <View style={styles.mapPreviewBadge}>
          <Ionicons name="expand-outline" size={14} color={colors.onPrimary} />
          <Text style={styles.mapPreviewBadgeText}>
            {validLocation() ? t("addlisting.changeLocation") : t("addlisting.openMapTitle")}
          </Text>
        </View>
      </Pressable>

      {/* صور الإعلان + الصورة الرئيسية — إدارة كاملة: إضافة/حذف/تحديد غلاف. */}
      <Text style={styles.label}>{t("editlisting.imagesLabel", { max: MAX_IMAGES })}</Text>
      {images.length > 0 && (
        <View style={styles.photoGrid}>
          {images.map((uri) => {
            const isMain = (coverUrl ?? images[0]) === uri;
            return (
              <View key={uri} style={[styles.photoThumb, isMain && styles.photoThumbMain]}>
                <Image source={{ uri }} style={styles.photo} />
                <Pressable style={styles.photoMain} onPress={() => chooseMain(uri)} hitSlop={6}>
                  <Ionicons name={isMain ? "star" : "star-outline"} size={18} color={isMain ? colors.secondary : colors.onSurfaceVariant} />
                </Pressable>
                <Pressable style={styles.photoRemove} onPress={() => removeImage(uri)}>
                  <Ionicons name="close-circle" size={20} color={colors.error} />
                </Pressable>
                {isMain && <Text style={styles.photoMainBadge}>{t("editlisting.mainImageBadge")}</Text>}
              </View>
            );
          })}
        </View>
      )}
      {images.length < MAX_IMAGES && (
        <Pressable style={styles.photoAdd} onPress={pickMore} disabled={picking}>
          <Ionicons name="images-outline" size={22} color={colors.secondary} />
          <Text style={styles.photoAddText}>
            {picking ? t("editlisting.pickingImages") : images.length ? t("editlisting.addMoreImages") : t("editlisting.pickImages")}
          </Text>
        </Pressable>
      )}
      <Text style={styles.helperText}>{t("editlisting.imagesHelper")}</Text>
      <Text style={styles.helperText}>{t("editlisting.mainImageHelper")}</Text>

      <PrimaryButton label={t("editlisting.saveButton")} onPress={save} loading={saving} style={{ marginTop: spacing.lg }} />
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, gap: spacing.sm, paddingBottom: spacing.xl * 2 },
  label: { fontSize: 13, fontWeight: "600", color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: spacing.sm },
  locationHint: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18, marginBottom: spacing.xs },
  mapPreview: {
    borderRadius: radius.DEFAULT,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLow,
    position: "relative",
  },
  mapPreviewPlaceholder: { height: 160, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  mapPreviewPlaceholderText: { fontSize: 13, fontWeight: "600", color: colors.secondary },
  mapPreviewBadge: {
    position: "absolute",
    bottom: 8,
    start: 8,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.secondary,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  mapPreviewBadgeText: { fontSize: 12, fontWeight: "700", color: colors.onPrimary },
  input: {
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 15,
    color: colors.onSurface,
  },
  row: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  chipsRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.xs, flexWrap: "wrap" },
  chipsWrap: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.xs, flexWrap: "wrap" },
  photoGrid: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.sm },
  photoThumb: { width: 84, height: 84, borderRadius: radius.md, overflow: "hidden", position: "relative" },
  photoThumbMain: { borderWidth: 2, borderColor: colors.secondary },
  photo: { width: "100%", height: "100%" },
  photoRemove: { position: "absolute", top: 2, left: 2, backgroundColor: colors.surface, borderRadius: radius.full },
  photoMain: {
    position: "absolute",
    top: 2,
    right: 2,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    padding: 1,
  },
  photoMainBadge: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingVertical: 2,
    color: "#fff",
    fontSize: 10,
    fontWeight: "700",
    textAlign: "center",
  },
  photoAdd: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerLow,
  },
  photoAddText: { fontSize: typography.bodyMd.fontSize, color: colors.secondary, fontWeight: "600" },
  helperText: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
  helperHint: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18, marginTop: spacing.xs },
  });
}
