/**
 * account-setup.tsx
 * ----------------------------------------------------------------------------
 * "بطاقة بيانات المكتب / المالك" — تظهر مرة واحدة فقط بعد أول تسجيل دخول
 * (خاصة مستخدمي OAuth الذين يُصنَّفون تلقائيًا كـ individual افتراضيًا،
 * وصاحب شركة رؤية عند دخوله عبر Google لأول مرة).
 * يجمع بيانات بطاقة التعريف: نوع الحساب + الاسم + رقم الجوال + بيانات المكتب
 * (اسم المكتب، المدير، المدينة، العنوان، الترخيص). تُملأ البيانات الأساسية
 * تلقائيًا إن وُجدت (خاصة شركة رؤية: يُحدَّد نوع "office" ويُجلب اسم الشركة).
 * ----------------------------------------------------------------------------
 */
import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Switch,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { colors, fontFamily, radius } from "../src/theme/tokens";
import type { AccountType } from "../src/lib/signupForm";
import { requiresOfficeName, requiresBankAccount } from "../src/lib/signupForm";
import { getCurrentSession } from "../src/lib/authService";
import {
  confirmAccountType,
  notifyAccountSetupCompleted,
  getAccountSetupPrefill,
} from "../src/lib/accountSetup";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";

const OPTIONS: { type: AccountType; icon: string; titleKey: string; descKey: string }[] = [
  {
    type: "individual",
    icon: "home-outline",
    titleKey: "accountsetup.optionIndividualTitle",
    descKey: "accountsetup.optionIndividualDesc",
  },
  {
    type: "seeker",
    icon: "search-outline",
    titleKey: "accountsetup.optionSeekerTitle",
    descKey: "accountsetup.optionSeekerDesc",
  },
  {
    type: "office",
    icon: "business-outline",
    titleKey: "accountsetup.optionOfficeTitle",
    descKey: "accountsetup.optionOfficeDesc",
  },
  {
    type: "lawyer",
    icon: "briefcase-outline",
    titleKey: "accountsetup.optionLawyerTitle",
    descKey: "accountsetup.optionLawyerDesc",
  },
];

export default function AccountSetupScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<AccountType | null>(null);
  const [fullName, setFullName] = useState("");
  const [officeName, setOfficeName] = useState("");
  const [directorName, setDirectorName] = useState("");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [falLicenseNumber, setFalLicenseNumber] = useState("");
  const [isLicensedBroker, setIsLicensedBroker] = useState(false);
  const [bankAccount, setBankAccount] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankHolder, setBankHolder] = useState("");
  const [bankIban, setBankIban] = useState("");
  const [existingBankLast4, setExistingBankLast4] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prefilling, setPrefilling] = useState(true);

  // ملء البيانات الأولية تلقائيًا: نوع الحساب إن كان موجودًا + بيانات المكتب/
  // المالك المتاحة (خاصة شركة رؤية عند دخول صاحبها عبر Google لأول مرة).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = await getCurrentSession().catch(() => null);
        const userId = session?.user?.id;
        const userEmail = session?.user?.email ?? null;
        if (!cancelled && userId) {
          const prefill = await getAccountSetupPrefill(userId, userEmail).catch(() => null);
          if (!cancelled && prefill) {
            setSelected(prefill.choice);
            setFullName(prefill.fullName);
            setOfficeName(prefill.officeName);
            setDirectorName(prefill.directorName);
            setCity(prefill.city);
            setAddress(prefill.address);
            setPhone(prefill.phone);
            setFalLicenseNumber(prefill.falLicenseNumber);
            setIsLicensedBroker(prefill.isLicensedBroker);
            setBankName(prefill.bankName);
            setBankHolder(prefill.bankHolder);
            setExistingBankLast4(prefill.bankLast4);
          }
        }
      } finally {
        if (!cancelled) setPrefilling(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const MIN_PHONE_DIGITS = 9;
  // أرقام فقط (مع + اختياري) — كانت الحروف تمر كرقم صالح بطول كافٍ.
  const phoneValid = /^\+?[0-9\s-]{9,}$/.test(phone.trim()) && phone.replace(/[^0-9]/g, "").length >= MIN_PHONE_DIGITS;
  const nameForIndividual = fullName.trim();
  // اسم المالك إلزامي للمستخدم الفرد فقط؛ أما المكتب فهو موثّق باسم المكتب.
  const needsName = selected === "individual" || selected === "lawyer";
  // الحساب البنكي إلزامي للمستفيدين (مالك/مكتب/محامٍ) منذ الإعداد؛ "باحث" مشترٍ
  // فقط فلا يُلزَم. إن كان له حساب محفوظ مسبقًا يكفي دون إعادة الإدخال.
  const beneficiaryNeedsBank = requiresBankAccount(selected);
  const bankFormComplete = Boolean(bankAccount.trim() && bankName.trim() && bankHolder.trim());
  const bankOk = !beneficiaryNeedsBank || Boolean(existingBankLast4) || bankFormComplete;
  const canSubmit =
    selected !== null &&
    (!requiresOfficeName(selected) || officeName.trim() !== "") &&
    phoneValid &&
    bankOk &&
    (!needsName || nameForIndividual !== "");

  const submit = async () => {
    if (!selected || !canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const session = await getCurrentSession().catch(() => null);
      const userId = session?.user?.id;
      if (!userId) {
        setError(t("accountsetup.errorTryAgain"));
        setSaving(false);
        return;
      }
      await confirmAccountType(userId, selected, {
        officeName,
        fullName,
        directorName,
        city,
        address,
        phone,
        falLicenseNumber,
        isLicensedBroker,
        bankAccount: bankFormComplete ? bankAccount : undefined,
        bankName: bankFormComplete ? bankName : undefined,
        bankHolder: bankFormComplete ? bankHolder : undefined,
        bankIban: bankFormComplete ? bankIban : undefined,
      });
      // إعلام _layout فورًا (قبل التنقل) حتى لا تعيد البوابة التوجيه للخلف — هذا
      // الخادم يحدّث account_type_confirmed وستنجح القراءات اللاحقة من القاعدة.
      notifyAccountSetupCompleted();
      // من اختار "محامٍ" يُتابع مباشرة إلى طلب اعتماد صفة المحامي بدل التبويبات —
      // نفس مسار التسجيل الجديد؛ الموافقة الإدارية وحدها تقلّب is_lawyer.
      router.replace(selected === "lawyer" ? "/lawyer/apply" : "/(tabs)");
    } catch {
      setError(t("accountsetup.errorSave"));
      setSaving(false);
    }
  };

  return (
    <View style={styles.screen}>
      <LinearGradient
        colors={[colors.surfaceContainerHigh, colors.surface, colors.background]}
        style={StyleSheet.absoluteFill}
      />

      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {/* العنوان */}
        <View style={styles.header}>
          <Text style={styles.title}>{t("accountsetup.businessCardTitle")}</Text>
          <Text style={styles.subtitle}>{t("accountsetup.businessCardSubtitle")}</Text>
        </View>

        {/* البطاقات */}
        <View style={styles.cards}>
          {OPTIONS.map((opt) => {
            const isActive = selected === opt.type;
            return (
              <Pressable
                key={opt.type}
                disabled={prefilling || saving}
                onPress={() => {
                  setSelected(opt.type);
                  setError(null);
                }}
                accessibilityRole="radio"
                accessibilityLabel={`${t(opt.titleKey)} — ${t(opt.descKey)}`}
                accessibilityState={{ selected: isActive, disabled: prefilling || saving }}
                style={({ pressed }) => [
                  styles.card,
                  isActive && styles.cardActive,
                  pressed && { opacity: 0.92 },
                ]}
              >
                <View style={[styles.cardIcon, isActive && styles.cardIconActive]}>
                  <Ionicons
                    name={opt.icon as any}
                    size={24}
                    color={isActive ? colors.onPrimary : colors.secondary}
                  />
                </View>
                <View style={styles.cardText}>
                  <Text style={[styles.cardTitle, isActive && styles.cardTitleActive]}>
                    {t(opt.titleKey)}
                  </Text>
                  <Text style={[styles.cardDesc, isActive && styles.cardDescActive]}>{t(opt.descKey)}</Text>
                </View>
                {isActive && (
                  <Ionicons name="checkmark-circle" size={22} color={colors.onPrimary} />
                )}
              </Pressable>
            );
          })}
        </View>

        {/* حقل اسم المكتب (يظهر فقط عند اختيار office) */}
        {selected === "office" && (
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>{t("signup.officeNameLabel")}</Text>
            <TextInput
              value={officeName}
              onChangeText={setOfficeName}
              style={styles.input}
              textAlign={isArabic ? "right" : "left"}
              placeholder={t("accountsetup.officeNamePlaceholder")}
              placeholderTextColor={colors.outline}
              autoCapitalize="words"
            />
          </View>
        )}

        {/* اسم المالك الفردي / مدير المكتب — بطاقة بيانات المالك */}
        {(selected === "individual" || selected === "seeker" || selected === "lawyer") && (
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>
              {t(
                selected === "individual"
                  ? "accountsetup.ownerNameLabel"
                  : "accountsetup.fullNameLabel",
              )}
            </Text>
            <TextInput
              value={fullName}
              onChangeText={setFullName}
              style={styles.input}
              textAlign={isArabic ? "right" : "left"}
              placeholder={t(
                selected === "individual"
                  ? "accountsetup.ownerNamePlaceholder"
                  : "accountsetup.fullNamePlaceholder",
              )}
              placeholderTextColor={colors.outline}
              autoCapitalize="words"
            />
          </View>
        )}

        {/* اسم مدير المكتب — يُملأ تلقائيًا إن كان المكتب موجودًا */}
        {selected === "office" && (
          <View style={styles.fieldWrap}>
            <Text style={styles.label}>{t("accountsetup.directorLabel")}</Text>
            <TextInput
              value={directorName}
              onChangeText={setDirectorName}
              style={styles.input}
              textAlign={isArabic ? "right" : "left"}
              placeholder={t("accountsetup.directorPlaceholder")}
              placeholderTextColor={colors.outline}
              autoCapitalize="words"
            />
          </View>
        )}

        {/* مدينة المكتب + العنوان — تُملآ تلقائيًا إن كان المكتب موجودًا */}
        {selected === "office" && (
          <>
            <View style={styles.fieldWrap}>
              <Text style={styles.label}>{t("accountsetup.cityLabel")}</Text>
              <TextInput
                value={city}
                onChangeText={setCity}
                style={styles.input}
                textAlign={isArabic ? "right" : "left"}
                placeholder={t("accountsetup.cityPlaceholder")}
                placeholderTextColor={colors.outline}
              />
            </View>
            <View style={styles.fieldWrap}>
              <Text style={styles.label}>{t("accountsetup.addressLabel")}</Text>
              <TextInput
                value={address}
                onChangeText={setAddress}
                style={[styles.input, styles.inputMultiline]}
                textAlign={isArabic ? "right" : "left"}
                multiline
                numberOfLines={2}
                placeholder={t("accountsetup.addressPlaceholder")}
                placeholderTextColor={colors.outline}
              />
            </View>
          </>
        )}

        {/* متطلبات التسجيل الأساسية: رقم الجوال/واتساب (مطلوب للجميع) */}
        <View style={styles.fieldWrap}>
          <Text style={styles.label}>{t("accountsetup.phoneLabel")}</Text>
          <TextInput
            value={phone}
            onChangeText={setPhone}
            style={styles.input}
            textAlign={isArabic ? "right" : "left"}
            keyboardType="phone-pad"
            autoComplete="tel"
            textContentType="telephoneNumber"
            placeholder="05xxxxxxxx"
            placeholderTextColor={colors.outline}
          />
          {selected !== null && !phoneValid && (
            <Text style={styles.hint}>{t("accountsetup.phoneHint")}</Text>
          )}
        </View>

        {/* الحساب البنكي — إلزامي للمستفيد (مالك/مكتب/محامٍ) منذ الإعداد لتصل أمواله. */}
        {requiresBankAccount(selected) && (
          <View style={styles.fieldWrap}>
            <View style={styles.bankHead}>
              <Ionicons name="card-outline" size={18} color={colors.secondary} />
              <Text style={styles.label}>{t("accountsetup.bankTitle")}</Text>
            </View>
            <Text style={styles.hint}>{t("accountsetup.bankHint")}</Text>
            {existingBankLast4 ? (
              <Text style={styles.hint}>{t("accountsetup.bankExisting", { last4: existingBankLast4 })}</Text>
            ) : null}
            <Text style={styles.label}>{t("pays.bankNameField")}</Text>
            <TextInput
              value={bankName}
              onChangeText={setBankName}
              style={styles.input}
              textAlign={isArabic ? "right" : "left"}
              placeholder={t("pays.bankNameField")}
              placeholderTextColor={colors.outline}
            />
            <Text style={styles.label}>{t("pays.bankAccountField")}</Text>
            <TextInput
              value={bankAccount}
              onChangeText={setBankAccount}
              style={styles.input}
              textAlign={isArabic ? "right" : "left"}
              keyboardType="numeric"
              placeholder={t("pays.bankAccountField")}
              placeholderTextColor={colors.outline}
            />
            <Text style={styles.label}>{t("pays.bankHolderField")}</Text>
            <TextInput
              value={bankHolder}
              onChangeText={setBankHolder}
              style={styles.input}
              textAlign={isArabic ? "right" : "left"}
              placeholder={t("pays.bankHolderField")}
              placeholderTextColor={colors.outline}
            />
            <Text style={styles.label}>{t("pays.bankIbanField")}</Text>
            <TextInput
              value={bankIban}
              onChangeText={(v) => setBankIban(v.toUpperCase())}
              style={styles.input}
              textAlign={isArabic ? "right" : "left"}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder={t("pays.bankIbanField")}
              placeholderTextColor={colors.outline}
            />
            {!bankOk && <Text style={styles.hint}>{t("accountsetup.bankRequired")}</Text>}
          </View>
        )}

        {/* بيانات الترخيص العقاري — تظهر فقط عند اختيار office */}
        {selected === "office" && (
          <>
            <View style={styles.fieldWrap}>
              <Text style={styles.label}>{t("accountsetup.licenseLabel")}</Text>
              <TextInput
                value={falLicenseNumber}
                onChangeText={setFalLicenseNumber}
                style={styles.input}
                textAlign={isArabic ? "right" : "left"}
                keyboardType="number-pad"
                placeholder={t("accountsetup.licensePlaceholder")}
                placeholderTextColor={colors.outline}
              />
            </View>
            <View style={styles.switchRow}>
              <Pressable
                style={styles.switchLabelWrap}
                onPress={() => setIsLicensedBroker((v) => !v)}
                accessibilityRole="switch"
                accessibilityLabel={t("accountsetup.licensedBroker")}
                accessibilityState={{ checked: isLicensedBroker }}
              >
                <Ionicons name="ribbon-outline" size={20} color={colors.secondary} />
                <Text style={styles.switchLabel}>{t("accountsetup.licensedBroker")}</Text>
              </Pressable>
              <Switch
                value={isLicensedBroker}
                onValueChange={setIsLicensedBroker}
                thumbColor="#fff"
                trackColor={{ false: colors.outlineVariant, true: colors.secondary }}
                accessibilityLabel={t("accountsetup.licensedBroker")}
              />
            </View>
          </>
        )}

        {/* الخطأ */}
        {error && (
          <View style={styles.errorBanner} accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle-outline" size={16} color={colors.error} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* زر المتابعة */}
        <Pressable
          onPress={submit}
          disabled={!canSubmit || saving || prefilling}
          accessibilityRole="button"
          accessibilityLabel={t("accountsetup.startNow")}
          accessibilityState={{ disabled: !canSubmit || saving || prefilling, busy: saving || prefilling }}
          style={({ pressed }) => [
            styles.button,
            pressed && { opacity: 0.9 },
            (!canSubmit || saving || prefilling) && styles.buttonDisabled,
          ]}
        >
          <LinearGradient
            colors={[colors.secondary, "#8a6829", colors.secondary]}
            start={isArabic ? { x: 1, y: 0 } : { x: 0, y: 0 }}
            end={isArabic ? { x: 0, y: 0 } : { x: 1, y: 0 }}
            style={styles.buttonGradient}
          >
            {saving || prefilling ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <Text style={styles.buttonText}>{t("accountsetup.startNow")}</Text>
                <Ionicons name={isArabic ? "arrow-back" : "arrow-forward"} size={16} color="#fff" />
              </>
            )}
          </LinearGradient>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingHorizontal: 24, gap: 28 },
  header: { alignItems: "center", gap: 8 },
  title: {
    fontFamily: fontFamily.bold,
    fontSize: 24,
    color: colors.onBackground,
    textAlign: "center",
  },
  subtitle: {
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: colors.onSurfaceVariant,
    textAlign: "center",
    lineHeight: 22,
    maxWidth: 320,
  },
  cards: { gap: 12 },
  card: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1.5,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    padding: 16,
  },
  cardActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  cardIcon: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  cardIconActive: { backgroundColor: "rgba(255,255,255,0.15)" },
  cardText: { flex: 1, gap: 2 },
  cardTitle: {
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    color: colors.onBackground,
    textAlign: isArabic ? "right" : "left",
  },
  cardTitleActive: { color: colors.onPrimary },
  cardDesc: {
    fontFamily: fontFamily.regular,
    fontSize: 12,
    color: colors.onSurfaceVariant,
    textAlign: isArabic ? "right" : "left",
    lineHeight: 18,
  },
  cardDescActive: { color: "rgba(255,255,255,0.85)" },
  fieldWrap: { gap: 6 },
  bankHead: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 8,
  },
  label: {
    fontFamily: fontFamily.semibold,
    fontSize: 12,
    color: colors.onBackground,
    textAlign: isArabic ? "right" : "left",
  },
  input: {
    height: 48,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    paddingHorizontal: 16,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    color: colors.onBackground,
  },
  inputMultiline: {
    height: 72,
    paddingTop: 12,
    paddingBottom: 12,
    textAlignVertical: "top",
  },
  hint: {
    fontFamily: fontFamily.regular,
    fontSize: 12,
    color: colors.onSurfaceVariant,
    textAlign: isArabic ? "right" : "left",
  },
  switchRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  switchLabelWrap: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
    minHeight: 44,
  },
  switchLabel: {
    fontFamily: fontFamily.semibold,
    fontSize: 14,
    color: colors.onBackground,
    textAlign: isArabic ? "right" : "left",
    flex: 1,
  },
  errorBanner: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.errorContainer,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorText: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    color: colors.onErrorContainer,
    flex: 1,
    textAlign: isArabic ? "right" : "left",
  },
  button: { borderRadius: radius.lg, overflow: "hidden" },
  buttonDisabled: { opacity: 0.5 },
  buttonGradient: {
    height: 50,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: isArabic ? "row-reverse" : "row",
    gap: 8,
  },
  buttonText: {
    fontFamily: fontFamily.bold,
    fontSize: 16,
    color: "#fff",
  },
  });
}
