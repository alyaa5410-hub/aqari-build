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
import { CURRENCIES, CURRENCY_LABEL, formatPrice } from "../src/lib/format";
import type { PropertyType, ListingPurpose, Currency, PropertyRequest, PropertyRequestMatch } from "../src/lib/types";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import { humanErrorMessage } from "../src/components/humanError";

/**
 * "اطلب عقارك" — نموذج عكسي: الباحث يصف ما يريده بدل تصفح الإعلانات فقط.
 * كانت هذه الوظيفة غائبة كليًا، وكان نوع حساب "seeker" (accountType) موجودًا
 * في التسجيل بلا أي وظيفة مميزة تخصّه — هذا أول استخدام فعلي له.
 *
 * مرحلة 11: مطابقة خادمية مع الإعلانات الحالية والجديدة + إشعار داخل
 * التطبيق + رؤية إدارية، ورقم الطالب لا يظهر للمستخدمين (مواصفات مقنّعة فقط).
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
  const [bedroomsMin, setBedroomsMin] = useState("");
  const [areaMin, setAreaMin] = useState("");
  const [matches, setMatches] = useState<PropertyRequestMatch[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [myRequests, setMyRequests] = useState<PropertyRequest[]>([]);
  const [loadingMine, setLoadingMine] = useState(true);
  const [loadMineError, setLoadMineError] = useState(false);

  const loadMine = () => {
    setLoadingMine(true);
    setLoadMineError(false);
    svc
      .listMyPropertyRequests(svc.currentUserId)
      .then(setMyRequests)
      .then(() => svc.listMyPropertyRequestMatches().then(setMatches).catch(() => setMatches([])))
      .catch(() => setLoadMineError(true))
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
    const minB = minBudget.trim() ? Number(minBudget) : undefined;
    const maxB = maxBudget.trim() ? Number(maxBudget) : undefined;
    const bedroomsNum = bedroomsMin.trim() ? Number(bedroomsMin) : undefined;
    const areaNum = areaMin.trim() ? Number(areaMin) : undefined;
    if (
      (bedroomsNum != null && (!Number.isInteger(bedroomsNum) || bedroomsNum < 0)) ||
      (areaNum != null && !(areaNum > 0)) ||
      !/^[+\d][\d\s-]{5,}$/.test(contactPhone.trim())
    ) {
      notifyAlert(t("requestproperty.missingTitle"), t("requestproperty.invalidBudget"));
      return;
    }
    if ((minB != null && !(minB > 0)) || (maxB != null && !(maxB > 0)) || (minB != null && maxB != null && minB > maxB)) {
      notifyAlert(t("requestproperty.missingTitle"), t("requestproperty.invalidBudget"));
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
        minBudget: minB,
        maxBudget: maxB,
        bedroomsMin: bedroomsNum,
        areaMinSqm: areaNum,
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
      notifyAlert(t("common.opFail", { action: t("requestproperty.submit") }), humanErrorMessage(e, t, t("profile.tryAgain")));
    } finally {
      setSubmitting(false);
    }
  };

  const closeRequest = (id: string) => {
    confirmAndRun(t("requestproperty.closeRequest"), t("requestproperty.closeRequestMsg"), t("requestproperty.closeAction"), async () => {
      try {
        await svc.closePropertyRequest(id);
        loadMine();
        notifyAlert(t("common.opDone", { action: t("requestproperty.closeAction") }), t("requestproperty.statusClosed"));
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("requestproperty.closeAction") }), humanErrorMessage(e, t, t("profile.tryAgain")));
      }
    });
  };

  const deleteRequest = (id: string) => {
    confirmAndRun(t("requestproperty.deleteRequest"), t("requestproperty.closeRequestMsg"), t("requestproperty.deleteRequest"), async () => {
      try {
        await svc.deletePropertyRequest(id);
        loadMine();
        notifyAlert(t("common.opDone", { action: t("requestproperty.deleteRequest") }), t("requestproperty.statusClosed"));
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("requestproperty.deleteRequest") }), humanErrorMessage(e, t, t("profile.tryAgain")));
      }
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
          style={[styles.input, styles.budgetInput]}
          textAlign={isArabic ? "right" : "left"}
          placeholder={t("requestproperty.budgetFrom")}
          placeholderTextColor={colors.onSurfaceVariant}
        />
        <TextInput
          value={maxBudget}
          onChangeText={setMaxBudget}
          keyboardType="numeric"
          style={[styles.input, styles.budgetInput]}
          textAlign={isArabic ? "right" : "left"}
          placeholder={t("requestproperty.budgetTo")}
          placeholderTextColor={colors.onSurfaceVariant}
        />
      </View>
      <View style={styles.chipsRow}>
        {CURRENCIES.map((c) => (
          <Chip key={c} label={CURRENCY_LABEL[c]} active={currency === c} onPress={() => setCurrency(c)} />
        ))}
      </View>
      <Text style={styles.helperHint}>{t("requestproperty.priceNote")}</Text>

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("requestproperty.bedroomsMin")}</Text>
          <TextInput value={bedroomsMin} onChangeText={setBedroomsMin} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t("requestproperty.areaMin")}</Text>
          <TextInput value={areaMin} onChangeText={setAreaMin} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} />
        </View>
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
                  <Text style={styles.statusBadgeText}>{r.status === "open" ? t("requestproperty.statusOpen") : r.status === "expired" ? t("requestproperty.statusExpired") : t("requestproperty.statusClosed")}</Text>
                </View>
                <Text style={styles.requestCardTitle}>
                  {t(PROPERTY_TYPES.find((pt) => pt.key === r.propertyType)?.labelKey ?? "")} — {r.city}
                </Text>
              </View>
              {r.expiresAt ? <Text style={styles.helperHint}>{t("requestproperty.expiresAt")} {new Date(r.expiresAt).toLocaleDateString(isArabic ? "ar-SD-u-ca-gregory" : "en-GB")}</Text> : null}
              {matches.filter((m) => m.requestId === r.id).length > 0 ? (
                <>
                  <Text style={styles.label}>{t("requestproperty.matches")}</Text>
                  {matches.filter((m) => m.requestId === r.id).map((m) => (
                    <Pressable key={m.listingId} onPress={() => router.push(`/listing/${m.listingId}` as never)}>
                      <Text style={styles.matchLink}>{m.title} — {m.city} · {formatPrice(m.price, m.currency)}</Text>
                    </Pressable>
                  ))}
                </>
              ) : r.status === "open" ? <Text style={styles.helperHint}>{t("requestproperty.noMatches")}</Text> : null}
              {r.status === "open" && (
                <Pressable onPress={() => closeRequest(r.id)}>
                  <Text style={styles.closeLink}>{t("requestproperty.closeRequest")}</Text>
                </Pressable>
              )}
              <Pressable onPress={() => deleteRequest(r.id)}>
                <Text style={styles.closeLink}>{t("requestproperty.deleteRequest")}</Text>
              </Pressable>
            </View>
          ))}
        </>
      )}
      {loadMineError && !loadingMine ? (
        <Pressable onPress={loadMine} accessibilityRole="button">
          <Text style={styles.sectionTitle}>{t("common.loadError")} · {t("common.retry")}</Text>
        </Pressable>
      ) : null}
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
  budgetInput: { flex: 1, flexBasis: 0, minWidth: 0, width: "100%" },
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
  statusBadgeText: { fontSize: 12, fontWeight: "700", color: colors.onSecondaryContainer },
  closeLink: { fontSize: 13, color: colors.error, textAlign: isArabic ? "right" : "left", fontWeight: "600", paddingVertical: 8 },
  matchLink: { fontSize: 13, color: colors.secondary, textAlign: isArabic ? "right" : "left", fontWeight: "600", paddingVertical: 8 },
  });
}
