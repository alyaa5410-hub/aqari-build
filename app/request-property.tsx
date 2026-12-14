import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, ScrollView, StyleSheet, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { Chip } from "../src/components/Chip";
import { PropertyTypeGrid } from "../src/components/PropertyTypeGrid";
import { getDataService } from "../src/lib/dataService";
import { notifyAlert, confirmAndRun } from "../src/lib/dialogs";
import { CURRENCIES, CURRENCY_LABEL } from "../src/lib/format";
import type { PropertyType, ListingPurpose, Currency, PropertyRequest } from "../src/lib/types";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";

/**
 * "اطلب عقارك" — نموذج عكسي: الباحث يصف ما يريده بدل تصفح الإعلانات فقط.
 * كانت هذه الوظيفة غائبة كليًا، وكان نوع حساب "seeker" (accountType) موجودًا
 * في التسجيل بلا أي وظيفة مميزة تخصّه — هذا أول استخدام فعلي له.
 *
 * نطاق مقصود: نموذج إرسال + عرض طلباتي الخاصة فقط (بلا لوحة تصفح/مطابقة
 * للمكاتب في هذا الإصدار الأول — ذلك توسعة منفصلة أكبر تحتاج قرار منتج عن
 * كيفية إشعار المكاتب المناسبة، خارج نطاق هذا الإصلاح).
 */

const PROPERTY_TYPES: { key: PropertyType; labelKey: string }[] = [
  { key: "villa", labelKey: "type.villa" },
  { key: "apartment", labelKey: "type.apartment" },
  { key: "land", labelKey: "type.land" },
  { key: "office", labelKey: "type.office" },
  { key: "farm", labelKey: "type.farm" },
  { key: "shop", labelKey: "type.shop" },
  { key: "showroom", labelKey: "type.showroom" },
  { key: "warehouse", labelKey: "type.warehouse" },
  { key: "building", labelKey: "type.building" },
];

export default function RequestPropertyScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const svc = getDataService();

  const [purpose, setPurpose] = useState<ListingPurpose>("sale");
  const [propertyType, setPropertyType] = useState<PropertyType>("apartment");
  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [minBudget, setMinBudget] = useState("");
  const [maxBudget, setMaxBudget] = useState("");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [message, setMessage] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [myRequests, setMyRequests] = useState<PropertyRequest[]>([]);
  const [loadingMine, setLoadingMine] = useState(true);

  const loadMine = () => {
    setLoadingMine(true);
    svc
      .listMyPropertyRequests(svc.currentUserId)
      .then(setMyRequests)
      .finally(() => setLoadingMine(false));
  };

  useEffect(() => {
    loadMine();
    // ملاحظة: Profile لا يملك حقل هاتف مخزَّنًا حاليًا في هذا التطبيق (فقط
    // Office يملك phone) — لا تعبئة تلقائية ممكنة هنا، يُدخله المستخدم يدويًا.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    if (!city.trim() || !contactPhone.trim()) {
      notifyAlert(t("requestproperty.missingTitle"), t("requestproperty.missingMsg"));
      return;
    }
    setSubmitting(true);
    try {
      await svc.createPropertyRequest({
        requesterId: svc.currentUserId,
        purpose,
        propertyType,
        city: city.trim(),
        district: district.trim() || undefined,
        minBudget: minBudget ? Number(minBudget) : undefined,
        maxBudget: maxBudget ? Number(maxBudget) : undefined,
        currency,
        message: message.trim() || undefined,
        contactPhone: contactPhone.trim(),
      });
      notifyAlert(t("common.opDone", { action: t("requestproperty.submit") }), t("requestproperty.sentMsg"));
      setDistrict("");
      setMinBudget("");
      setMaxBudget("");
      setMessage("");
      loadMine();
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("requestproperty.submit") }), e instanceof Error ? e.message : t("profile.tryAgain"));
    } finally {
      setSubmitting(false);
    }
  };

  const closeRequest = (id: string) => {
    confirmAndRun(t("requestproperty.closeRequest"), t("requestproperty.closeRequestMsg"), t("requestproperty.closeAction"), async () => {
      await svc.closePropertyRequest(id);
      loadMine();
      notifyAlert(t("common.opDone", { action: t("requestproperty.closeAction") }), "");
    });
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.sectionTitle}>{t("requestproperty.title")}</Text>

      <Text style={styles.label}>{t("requestproperty.purpose")}</Text>
      <View style={styles.chipsRow}>
        <Chip label={t("home.buy")} active={purpose === "sale"} onPress={() => setPurpose("sale")} />
        <Chip label={t("home.rent")} active={purpose === "rent"} onPress={() => setPurpose("rent")} />
      </View>

      <Text style={styles.label}>{t("requestproperty.propertyType")}</Text>
      <PropertyTypeGrid
        cards={PROPERTY_TYPES.map((pt) => ({ key: pt.key, label: t(pt.labelKey) }))}
        value={propertyType}
        onSelect={(key) => setPropertyType(key)}
      />

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("requestproperty.city")}</Text>
          <TextInput value={city} onChangeText={setCity} style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("requestproperty.district")}</Text>
          <TextInput value={district} onChangeText={setDistrict} style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
      </View>

      <Text style={styles.label}>{t("requestproperty.budget")}</Text>
      <View style={styles.row}>
        <TextInput
          value={minBudget}
          onChangeText={setMinBudget}
          keyboardType="numeric"
          style={[styles.input, { flex: 1 }]}
          textAlign={isArabic ? "right" : "left"}
          placeholder={t("requestproperty.budgetFrom")}
          placeholderTextColor={colors.onSurfaceVariant}
        />
        <TextInput
          value={maxBudget}
          onChangeText={setMaxBudget}
          keyboardType="numeric"
          style={[styles.input, { flex: 1 }]}
          textAlign={isArabic ? "right" : "left"}
          placeholder={t("requestproperty.budgetTo")}
          placeholderTextColor={colors.onSurfaceVariant}
        />
        <View style={styles.chipsRow}>
          {CURRENCIES.map((c) => (
            <Chip key={c} label={CURRENCY_LABEL[c]} active={currency === c} onPress={() => setCurrency(c)} />
          ))}
        </View>
        <Text style={styles.helperHint}>{t("requestproperty.priceNote")}</Text>
      </View>

      <Text style={styles.label}>{t("requestproperty.details")}</Text>
      <TextInput
        value={message}
        onChangeText={setMessage}
        style={[styles.input, { minHeight: 80, textAlignVertical: "top" }]}
        textAlign={isArabic ? "right" : "left"}
        multiline
      />

      <Text style={styles.label}>{t("requestproperty.contactPhone")}</Text>
      <TextInput value={contactPhone} onChangeText={setContactPhone} style={styles.input} textAlign={isArabic ? "right" : "left"} keyboardType="phone-pad" />

      <PrimaryButton label={t("requestproperty.submit")} onPress={submit} loading={submitting} style={{ marginTop: spacing.md }} />

      {myRequests.length > 0 && (
        <>
          <Text style={[styles.sectionTitle, { marginTop: spacing.xl }]}>{t("requestproperty.myRequests")}</Text>
          {myRequests.map((r) => (
            <View key={r.id} style={styles.requestCard}>
              <View style={styles.requestCardHeader}>
                <View style={[styles.statusBadge, r.status === "open" ? styles.statusOpen : styles.statusClosed]}>
                  <Text style={styles.statusBadgeText}>{r.status === "open" ? t("requestproperty.statusOpen") : t("requestproperty.statusClosed")}</Text>
                </View>
                <Text style={styles.requestCardTitle}>
                  {t(PROPERTY_TYPES.find((pt) => pt.key === r.propertyType)?.labelKey ?? "")} — {r.city}
                </Text>
              </View>
              {r.status === "open" && (
                <Pressable onPress={() => closeRequest(r.id)}>
                  <Text style={styles.closeLink}>{t("requestproperty.closeRequest")}</Text>
                </Pressable>
              )}
            </View>
          ))}
        </>
      )}
      {loadingMine && <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.md }} />}
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, gap: spacing.sm, paddingBottom: spacing.xl * 2 },
  sectionTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  label: { fontSize: 13, fontWeight: "600", color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: spacing.sm },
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
  row: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, alignItems: "center" },
  chipsRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.xs, flexWrap: "wrap" },
  helperHint: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18, marginTop: spacing.xs },
  chipsWrap: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.xs, flexWrap: "wrap" },
  requestCard: {
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  requestCardHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
  requestCardTitle: { flex: 1, fontSize: 14, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  statusBadge: { borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 2 },
  statusOpen: { backgroundColor: colors.secondaryContainer },
  statusClosed: { backgroundColor: colors.surfaceContainerHigh },
  statusBadgeText: { fontSize: 11, fontWeight: "700", color: colors.onSecondaryContainer },
  closeLink: { fontSize: 12, color: colors.error, textAlign: isArabic ? "right" : "left", fontWeight: "600" },
  });
}
