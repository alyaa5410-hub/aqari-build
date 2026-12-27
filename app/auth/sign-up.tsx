import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TextInput, StyleSheet, ScrollView, Pressable, Image } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Path, Rect } from "react-native-svg";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { PrimaryButton } from "../../src/components/PrimaryButton";
import { validateSignupForm, requiresOfficeName } from "../../src/lib/signupForm";
import type { AccountType } from "../../src/lib/signupForm";
import { signUpWithEmail, signInWithOAuth, type OAuthProvider } from "../../src/lib/authService";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

/**
 * شاشة إنشاء حساب — تطابق التصميم المُعتمَد: أزرار مصادقة سريعة (جوجل/فيسبوك/
 * آبل) أعلى الشاشة، ثم بطاقات اختيار نوع الحساب الثلاث، حقل اسم المكتب يظهر
 * فقط عند اختيار "مكتب أو شركة عقارية" (requiresOfficeName من signupForm.ts)،
 * ثم نموذج البريد وكلمة المرور.
 *
 * لماذا بريد/كلمة مرور لا رقم هاتف؟ تسجيل عبر OTP بالرسائل النصية يحتاج مزوّد
 * SMS مدفوعًا (نفس قيود النظام المصرفي/الاتصالات السودانية الموثّقة في وثيقة
 * منطق المنصة) — البريد وكلمة المرور لا يعتمدان على أي طرف ثالث ويعملان فورًا
 * مع Supabase Auth. رقم الهاتف يبقى حقلاً في الملف الشخصي لاحقًا، لا بيانات دخول.
 */

// ===== خلفية أفق الرياض + شعار المنصة — نفس هوية شاشتَي الافتتاح وتسجيل الدخول =====
const SPLASH_IMAGE_URI = require("../../assets/splash.jpg");
const LOGO_MARK_URI = require("../../assets/logo-mark.png");

const ACCOUNT_TYPES: { key: AccountType; icon: keyof typeof Ionicons.glyphMap; labelKey: string; subKey: string }[] = [
  { key: "individual", icon: "key-outline", labelKey: "signup.type.owner", subKey: "signup.type.ownerSub" },
  { key: "office", icon: "business-outline", labelKey: "signup.type.office", subKey: "signup.type.officeSub" },
  { key: "lawyer", icon: "briefcase-outline", labelKey: "signup.type.lawyer", subKey: "signup.type.lawyerSub" },
  { key: "seeker", icon: "search-outline", labelKey: "signup.type.seeker", subKey: "signup.type.seekerSub" },
];

function GoogleIcon() {
  return (
    <Svg width={20} height={20} viewBox="0 0 48 48">
      <Path fill="#4285F4" d="M40.4,35.5 A20,20 0 0,1 12.5,40.4 L17.1,33.8 A12,12 0 0,0 33.8,30.9 Z" />
      <Path fill="#34A853" d="M12.5,40.4 A20,20 0 0,1 7.6,12.5 L14.2,17.1 A12,12 0 0,0 17.1,33.8 Z" />
      <Path fill="#FBBC05" d="M7.6,12.5 A20,20 0 0,1 24,4 L24,12 A12,12 0 0,0 14.2,17.1 Z" />
      <Path fill="#EA4335" d="M24,4 A20,20 0 0,1 40.4,12.5 L33.8,17.1 A12,12 0 0,0 24,12 Z" />
      <Rect x={24} y={20} width={20} height={8} fill="#4285F4" />
    </Svg>
  );
}

type Status = { kind: "error" | "success"; text: string } | null;

export default function SignUpScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [accountType, setAccountType] = useState<AccountType | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [officeName, setOfficeName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<OAuthProvider | null>(null);
  const [status, setStatus] = useState<Status>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (statusTimer.current) clearTimeout(statusTimer.current);
    };
  }, []);

  const submit = async () => {
    setStatus(null);
    const { valid, errors } = validateSignupForm({ accountType, fullName, email, password, officeName });
    if (!valid) {
      // رسائل validateSignupForm عربية فقط — نعرضها بلغة الواجهة حسب الحقل.
      const localized: Record<string, string> = isArabic
        ? {
            accountType: "اختر نوع الحساب للمتابعة",
            fullName: "أدخل الاسم الكامل",
            email: email.trim() ? "صيغة البريد الإلكتروني غير صحيحة" : "أدخل البريد الإلكتروني",
            password: password ? "كلمة المرور يجب أن تكون 8 أحرف على الأقل" : "أدخل كلمة المرور",
            officeName: "أدخل اسم المكتب أو الشركة",
          }
        : {
            accountType: "Choose an account type to continue",
            fullName: "Enter your full name",
            email: email.trim() ? "That email address does not look valid" : "Enter your email address",
            password: password ? "Password must be at least 8 characters" : "Enter a password",
            officeName: "Enter the office or company name",
          };
      const firstKey = Object.keys(errors)[0];
      setStatus({ kind: "error", text: (firstKey && localized[firstKey]) || t("signup.missingData") });
      return;
    }
    setSubmitting(true);
    try {
      const result = await signUpWithEmail({
        fullName,
        email,
        password,
        accountType: accountType as AccountType,
        officeName: requiresOfficeName(accountType) ? officeName : undefined,
      });
      if (result.needsEmailConfirmation) {
        // تأكيد البريد مفعّل في المشروع — لا جلسة نشطة بعد. نرسل رمز التحقق
        // وننقل مباشرة إلى شاشة إدخال الكود (OTP) بدل رسالة عابرة ثم الدخول.
        setStatus({
          kind: "success",
          text: t("signup.successCreated"),
        });
        const nextRoute = accountType === "lawyer" ? "/lawyer/apply" : "/(tabs)";
        statusTimer.current = setTimeout(
          () => router.replace({ pathname: "/auth/verify-otp", params: { email: email.trim(), next: nextRoute } }),
          900
        );
      } else {
        // محامٍ يسجّل من البداية (لا كمكتب يتحوّل لاحقًا) يُتابع فورًا لطلب
        // التوثيق بدل الصفحة الرئيسية العامة.
        router.replace(accountType === "lawyer" ? "/lawyer/apply" : "/(tabs)");
      }
    } catch (e: any) {
      if (e?.code === "EMAIL_EXISTS") {
        setStatus({ kind: "error", text: t("signup.emailExists") });
      } else {
        setStatus({ kind: "error", text: humanErrorMessage(e, t, t("signup.unexpectedError")) });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const continueWithOAuth = async (provider: OAuthProvider) => {
    setStatus(null);
    setOauthLoading(provider);
    try {
      await signInWithOAuth(provider);
      // عند النجاح تُعيد Supabase توجيه المستخدم عبر رابط عميق، ويلتقط
      // app/_layout.tsx تغيّر الجلسة تلقائيًا وينقله للتطبيق الرئيسي.
    } catch (e: any) {
      setStatus({ kind: "error", text: humanErrorMessage(e, t, t("signup.unexpectedError")) });
    } finally {
      setOauthLoading(null);
    }
  };

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Image source={SPLASH_IMAGE_URI} style={styles.imgFill} resizeMode="cover" />
        <LinearGradient
          colors={["rgba(2,9,18,0.45)", "rgba(2,9,18,0.80)", colors.background]}
          locations={[0, 0.72, 1]}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.headerContent}>
          <Image source={LOGO_MARK_URI} style={styles.headerLogo} resizeMode="contain" />
          <Text style={styles.headerBrand}>{t("signup.brand")}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>{t("signup.title")}</Text>
      <Text style={styles.subtitle}>{t("signup.subtitle")}</Text>

      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>{t("signup.dividerManual")}</Text>
        <View style={styles.dividerLine} />
      </View>

      <View style={{ gap: spacing.sm }}>
        {ACCOUNT_TYPES.map((acct) => {
          const active = accountType === acct.key;
          return (
            <Pressable
              key={acct.key}
              onPress={() => { setAccountType(acct.key); setStatus(null); }}
              disabled={submitting || !!oauthLoading}
              style={[styles.typeCard, active && styles.typeCardActive]}
              accessibilityRole="radio"
              accessibilityLabel={`${t(acct.labelKey)} — ${t(acct.subKey)}`}
              accessibilityState={{ selected: active, disabled: submitting || !!oauthLoading }}
            >
              <Ionicons name={active ? "checkmark-circle" : "ellipse-outline"} size={18} color={active ? colors.secondary : colors.outlineVariant} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.typeLabel, active && { color: colors.onSecondaryContainer }]}>{t(acct.labelKey)}</Text>
                <Text style={[styles.typeSub, active && { color: colors.onSecondaryContainer }]}>{t(acct.subKey)}</Text>
              </View>
              <Ionicons name={acct.icon} size={20} color={active ? colors.onSecondaryContainer : colors.onSurfaceVariant} />
            </Pressable>
          );
        })}
      </View>

      {requiresOfficeName(accountType) && (
        <View style={styles.officeBox}>
          <Text style={styles.fieldLabel}>{t("signup.officeNameLabel")}</Text>
          <TextInput
            value={officeName}
            onChangeText={setOfficeName}
            style={styles.input}
            textAlign={isArabic ? "right" : "left"}
            placeholder={t("signup.officeNamePlaceholder")}
            placeholderTextColor={colors.outline}
          />
        </View>
      )}

      <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
        <View>
          <Text style={styles.fieldLabel}>{t("signup.fullNameLabel")}</Text>
          <TextInput testID="qa-signup-name-input" value={fullName} onChangeText={setFullName} style={styles.input} textAlign={isArabic ? "right" : "left"} placeholderTextColor={colors.outline} autoComplete="name" textContentType="name" autoCapitalize="words" editable={!submitting && !oauthLoading} />
        </View>
        <View>
          <Text style={styles.fieldLabel}>{t("signup.emailLabel")}</Text>
          <TextInput
            testID="qa-signup-email-input"
            value={email}
            onChangeText={setEmail}
            style={styles.input}
            textAlign={isArabic ? "right" : "left"}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
            placeholderTextColor={colors.outline}
            autoCorrect={false}
            editable={!submitting && !oauthLoading}
          />
        </View>
        <View>
          <Text style={styles.fieldLabel}>{t("signup.passwordLabel")}</Text>
          <TextInput testID="qa-signup-password-input" value={password} onChangeText={setPassword} style={styles.input} textAlign={isArabic ? "right" : "left"} secureTextEntry autoComplete="new-password" textContentType="newPassword" placeholderTextColor={colors.outline} editable={!submitting && !oauthLoading} returnKeyType="done" onSubmitEditing={submit} />
        </View>
      </View>

      {status && (
        <View style={[styles.statusBanner, status.kind === "error" ? styles.statusError : styles.statusSuccess]} accessibilityLiveRegion="polite">
          <Ionicons
            name={status.kind === "error" ? "alert-circle-outline" : "checkmark-circle-outline"}
            size={16}
            color={status.kind === "error" ? colors.error : "#1b7f4d"}
          />
          <Text style={[styles.statusText, { color: status.kind === "error" ? colors.error : "#1b7f4d" }]}>
            {status.text}
          </Text>
        </View>
      )}

      <PrimaryButton label={t("signup.continue")} onPress={submit} loading={submitting} style={{ marginTop: spacing.lg }} />

      <Pressable
        onPress={() => continueWithOAuth("google")}
        disabled={!!oauthLoading || submitting}
        style={({ pressed }) => [styles.googleFab, pressed && { opacity: 0.6 }]}
        accessibilityRole="button"
        accessibilityLabel={t("signup.continueWithGoogle")}
        accessibilityState={{ disabled: !!oauthLoading || submitting, busy: !!oauthLoading }}
      >
        <GoogleIcon />
      </Pressable>

      <Text style={styles.consentText}>
        {t("signup.consentAgree1")}
        <Text style={styles.consentLink} onPress={() => router.push("/legal/terms")}>
          {t("signup.terms")}
        </Text>
        {t("signup.consentAnd")}
        <Text style={styles.consentLink} onPress={() => router.push("/legal/privacy")}>
          {t("signup.privacy")}
        </Text>
        {t("signup.consentDot")}
      </Text>

      <Pressable onPress={() => router.push("/auth/sign-in")} disabled={submitting || !!oauthLoading} style={{ marginTop: spacing.md }} accessibilityRole="button" accessibilityLabel={t("signup.haveAccount")}>
        <Text style={styles.linkText}>{t("signup.haveAccount")}</Text>
      </Pressable>
      </ScrollView>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  imgFill: {
    ...StyleSheet.absoluteFill,
    width: "100%",
    height: "100%",
  },
  header: {
    height: 168,
    width: "100%",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 22,
  },
  headerContent: { alignItems: "center", gap: 10 },
  headerLogo: { width: 96, height: 66 },
  headerBrand: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.5,
    textShadowColor: "rgba(0,0,0,0.45)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  content: { padding: spacing.containerMargin, paddingTop: 20, paddingBottom: 40 },
  title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  subtitle: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: 4, marginBottom: spacing.md },
  googleFab: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    marginTop: spacing.md,
  },
  dividerRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm, marginVertical: spacing.md },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.surfaceContainerHighest },
  dividerText: { fontSize: 11, color: colors.outline },
  typeCard: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.surfaceContainerLowest,
  },
  typeCardActive: { borderColor: colors.secondary, borderWidth: 2, backgroundColor: colors.secondaryContainer },
  typeLabel: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  typeSub: { fontSize: 11, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  officeBox: { backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.surfaceContainerHighest, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.sm },
  fieldLabel: { fontSize: 11, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left", marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerLowest,
  },
  linkText: { textAlign: "center", fontSize: 12, color: colors.secondary, fontWeight: "600" },
  statusBanner: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 8,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: spacing.md,
    borderWidth: 1,
  },
  statusError: {
    backgroundColor: "rgba(176,38,38,0.08)",
    borderColor: "rgba(176,38,38,0.25)",
  },
  statusSuccess: {
    backgroundColor: "rgba(27,127,77,0.08)",
    borderColor: "rgba(27,127,77,0.30)",
  },
  statusText: { flex: 1, fontSize: 12, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
  consentText: { textAlign: "center", fontSize: 11, color: colors.outline, marginTop: spacing.md, lineHeight: 18 },
  consentLink: { textAlign: "center", fontSize: 11, color: colors.secondary, fontWeight: "700" },
  });
}
