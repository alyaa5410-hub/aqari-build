import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, StyleSheet, Pressable, BackHandler } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { colors, spacing, radius } from "../src/theme/tokens";
import { LocationPickerMap } from "../src/components/LocationPicker";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { resolveLocationPick, cancelLocationPick } from "../src/lib/locationPick";
import { isValidGeoPoint, type GeoPoint } from "../src/lib/geo";
import { notifyAlert } from "../src/lib/dialogs";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";

/**
 * شاشة اختيار الموقع الكاملة — تُفتح من نموذج إضافة/تعديل الإعلان عند الضغط
 * على الخريطة. كانت المشكلة أن الخريطة كانت مضمّنة داخل نموذج طويل قابل
 * للتمرير، فيتعارض سحب الخريطة مع التمرير الخارجي ويحتاج المستخدم لسحب الصفحة
 * كاملة ليحرّكها. هنا الخريطة تشغل الشاشة كاملة (لا تمرير خارجي)، مع الأنماط
 * الثلاثة (شوارع/أقمار صناعية/هجين) ودبوس واضح وأزرار «تأكيد الموقع» و«إلغاء».
 *
 * الإرجاع إلى النموذج يتم عبر جسر locationPick (beginLocationPick قبل التنقّل →
 * resolveLocationPick هنا → router.back). عند الإلغاء لا يُبلَّغ النموذج بأي
 * تغيير فيبقى موقعه السابق كما هو.
 */
export default function LocationPickerScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ lat?: string; lng?: string }>();

  const initial = useMemo<GeoPoint | null>(() => {
    const lat = Number(params.lat);
    const lng = Number(params.lng);
    const point = { lat, lng };
    return isValidGeoPoint(point) ? point : null;
  }, [params.lat, params.lng]);

  const [selected, setSelected] = useState<GeoPoint | null>(initial);
  const [recenter, setRecenter] = useState<{ lat: number; lng: number; nonce: number } | null>(null);
  const [locating, setLocating] = useState(false);
  // يُضبط true عند التأكيد حتى لا يُسجَّل الإلغاء على unmount (تفادي إلغاء صحيح).
  const confirmedRef = useRef(false);
  // إلغاء الجسر إذا أُزيلت الشاشة دون تأكيد (رجوع/إيماءة) — لا يُعتمد موقع جديد.
  useEffect(() => {
    return () => {
      if (!confirmedRef.current) cancelLocationPick();
    };
  }, []);

  const goBack = useCallback(() => {
    cancelLocationPick();
    router.back();
    return true;
  }, [router]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", goBack);
    return () => sub.remove();
  }, [goBack]);

  const useMyLocation = useCallback(async () => {
    try {
      setLocating(true);
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        notifyAlert(t("profile.permissionTitle"), t("addlisting.permissionLocationMsg"));
        return;
      }
      let pos: { coords: { latitude: number; longitude: number } } | null = null;
      try {
        pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      } catch {
        pos = await Location.getLastKnownPositionAsync({ maxAge: 60_000 });
      }
      if (!pos) {
        notifyAlert(t("addlisting.locationFailTitle"), t("addlisting.locationFailMsg"));
        return;
      }
      const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setSelected(point);
      setRecenter((prev) => ({ ...point, nonce: (prev?.nonce ?? 0) + 1 }));
    } catch {
      notifyAlert(t("addlisting.locationFailTitle"), t("addlisting.locationFailMsg"));
    } finally {
      setLocating(false);
    }
  }, [t]);

  const confirm = useCallback(() => {
    if (!selected) {
      notifyAlert(t("locationpicker.noPointTitle"), t("locationpicker.noPointMsg"));
      return;
    }
    confirmedRef.current = true;
    resolveLocationPick(selected);
    router.back();
  }, [selected, router, t]);

  return (
    <View style={styles.screen}>
      <LocationPickerMap initial={initial} onPick={setSelected} recenter={recenter} style={styles.map} />

      {/* رأس عائم: إلغاء/رجوع + العنوان. */}
      <View style={[styles.header, { paddingTop: insets.top + spacing.xs }]}>
        <Pressable style={styles.headerBtn} onPress={goBack} hitSlop={12} accessibilityRole="button" accessibilityLabel={t("locationpicker.cancel")}>
          <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={22} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>{t("locationpicker.screenTitle")}</Text>
        <Pressable style={styles.headerBtn} onPress={useMyLocation} disabled={locating} hitSlop={12} accessibilityRole="button" accessibilityLabel={t("addlisting.useMyLocation")}>
          <Ionicons name={locating ? "locate" : "locate-outline"} size={22} color={colors.primary} />
        </Pressable>
      </View>

      {/* الشريط السفلي: الإحداثيات المختارة + تأكيد. */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
        <View style={styles.coordsRow}>
          <Ionicons name="location" size={16} color={selected ? colors.primary : colors.outline} />
          <Text style={styles.coordsText}>
            {selected
              ? t("locationpicker.coordsValue", { lat: selected.lat.toFixed(6), lng: selected.lng.toFixed(6) })
              : t("locationpicker.noPointInline")}
          </Text>
        </View>
        <PrimaryButton label={t("locationpicker.confirm")} onPress={confirm} disabled={!selected} />
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({    screen: { flex: 1, backgroundColor: colors.background },
    map: { position: "absolute", top: 0, bottom: 0, start: 0, end: 0 },
    header: {
      position: "absolute",
      top: 0,
      start: 0,
      end: 0,
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
      backgroundColor: colors.surfaceContainerLowest,
      borderBottomWidth: 1,
      borderBottomColor: colors.outlineVariant,
    },
    headerBtn: {
      width: 44,
      height: 44,
      borderRadius: radius.full,
      backgroundColor: colors.surfaceContainer,
      alignItems: "center",
      justifyContent: "center",
    },
    headerTitle: { flex: 1, fontSize: 16, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
    footer: {
      position: "absolute",
      bottom: 0,
      start: 0,
      end: 0,
      paddingHorizontal: spacing.containerMargin,
      paddingTop: spacing.sm,
      gap: spacing.sm,
      backgroundColor: colors.surfaceContainerLowest,
      borderTopWidth: 1,
      borderTopColor: colors.outlineVariant,
    },
    coordsRow: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    coordsText: { fontSize: 13, fontWeight: "600", color: colors.onSurface, textAlign: "center" },
  });
}
