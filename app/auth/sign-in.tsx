import React, { useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  Pressable,
  Image,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Path, Rect } from "react-native-svg";
import { signInWithEmail, signInWithOAuth, type OAuthProvider } from "../../src/lib/authService";
import { useAppLanguage, useIsArabic } from "../../src/lib/language";
import { useT } from "../../src/lib/i18n";
import { humanErrorMessage } from "../../src/components/humanError";
import { safeReturnTo } from "../../src/lib/guestGate";

/**
 * شاشة تسجيل الدخول — تطابق تصميم stitch_ (2).zip (code.html / screen.png):
 * "تسجيل الدخول الفاخر" بهوية داكنة (فحمي/ذهبي) بخلاف بقية التطبيق (عاجي).
 * لذلك الثيم يبقى محليًا هنا (ألوان brand) ولا يُحمَّل في theme/tokens.ts،
 * لأن نظام التصميم الفاتح يفترض خلفية عاجية فاتحة.
 *
 * الحقول/المنطق الوظيفي محفوظ (signInWithEmail / signInWithOAuth) — فقط
 * الشكل الجمالي والبنية أصبحتا مطابقتين للتصميم.
 */

// ===== لوحة ألوان "العلامة الداكنة" من التصميم =====
const brand = {
  bgOuter: "#080d12",
  bgMain: "#0d141c",
  gold: "#C9A66B",
  goldBright: "#E3C287",
  goldMuted: "#967b48",
  textMuted: "#94a3b8",
  textDim: "#64748b",
  white90: "rgba(255,255,255,0.9)",
  white80: "rgba(255,255,255,0.8)",
  white15: "rgba(255,255,255,0.15)",
  white08: "rgba(255,255,255,0.08)",
  black40: "rgba(0,0,0,0.40)",
  black30: "rgba(0,0,0,0.30)",
  goldBorder: "rgba(201,166,107,0.30)",
  inputBg: "rgba(255,255,255,0.05)",
  glassBorder: "rgba(201,166,107,0.22)",
};

// ===== خلفية أفق الرياض الحقيقية (نفس صورة شاشة الافتتاح) — لهوية بصرية موحّدة =====
const VILLA_IMAGE_URI = require("../../assets/splash.jpg");
const LOGO_MARK_URI = require("../../assets/logo-mark.png");

// نصوص الشاشة مشتقّة الآن من src/lib/i18n عبر مفتاح t("signin.*").

function GoogleIcon() {
  return (
    <Svg width={18} height={18} viewBox="0 0 48 48">
      <Path fill="#4285F4" d="M40.4,35.5 A20,20 0 0,1 12.5,40.4 L17.1,33.8 A12,12 0 0,0 33.8,30.9 Z" />
      <Path fill="#34A853" d="M12.5,40.4 A20,20 0 0,1 7.6,12.5 L14.2,17.1 A12,12 0 0,0 17.1,33.8 Z" />
      <Path fill="#FBBC05" d="M7.6,12.5 A20,20 0 0,1 24,4 L24,12 A12,12 0 0,0 14.2,17.1 Z" />
      <Path fill="#EA4335" d="M24,4 A20,20 0 0,1 40.4,12.5 L33.8,17.1 A12,12 0 0,0 24,12 Z" />
      <Rect x={24} y={20} width={20} height={8} fill="#4285F4" />
    </Svg>
  );
}

export default function SignInScreen() {
  const router = useRouter();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const insets = useSafeAreaInsets();
  const [lang, toggleLang] = useAppLanguage();
  const isEn = lang === "en";
  const isArabic = useIsArabic();
  const t = useT();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<OAuthProvider | null>(null);
  // تنبيهات RN (Alert.alert) لا تعمل على الويب — نعرض الأخطاء داخل الشاشة.
  const [status, setStatus] = useState<{ kind: "error" | "success"; text: string } | null>(null);

  const submit = async () => {
    setStatus(null);
    if (!identifier.trim() || !password) {
      setStatus({ kind: "error", text: t("signin.missingFieldsMsg") });
      return;
    }
    // الحقل يعد برقم الجوال لكن المصادقة بالبريد فقط — لا نرسل رقمًا ليُرفض
    // بخطأ غامض؛ نوضّح للمستخدم مباشرة.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim())) {
      setStatus({
        kind: "error",
        text: isArabic
          ? "سجّل الدخول ببريدك الإلكتروني — الدخول برقم الجوال غير متاح بعد."
          : "Sign in with your email address — phone sign-in is not available yet.",
      });
      return;
    }
    setSubmitting(true);
    try {
      await signInWithEmail(identifier.trim(), password, rememberMe);
      router.replace(safeReturnTo(returnTo) as never);
    } catch (e: any) {
      setStatus({ kind: "error", text: humanErrorMessage(e, t, t("signin.signInFailedMsg")) });
    } finally {
      setSubmitting(false);
    }
  };

  const continueWithOAuth = async (provider: OAuthProvider) => {
    setStatus(null);
    setOauthLoading(provider);
    try {
      await signInWithOAuth(provider, rememberMe);
      // عند النجاح تُثبَّت الجلسة إما عبر WebBrowser+setSession (جوال) أو
      // detectSessionInUrl (ويب)؛ بوابة app/_layout.tsx تنقل المستخدم إما
      // لشاشة إعداد الحساب (مستخدم جديد) أو مباشرة للتطبيق الرئيسي.
    } catch (e: any) {
      setStatus({ kind: "error", text: humanErrorMessage(e, t, t("signin.oauthFailedMsg")) });
    } finally {
      setOauthLoading(null);
    }
  };

  return (
    <View style={styles.screen}>
      <Image source={VILLA_IMAGE_URI} style={styles.imgFill} resizeMode="cover" />
      {/* سكرم متدرّج لضمان مقروئية النص فوق الصورة (كما في التصميم) */}
      <LinearGradient
        colors={["rgba(2,9,18,0.55)", "rgba(2,9,18,0.58)", "rgba(8,13,18,0.95)"]}
        locations={[0, 0.5, 1]}
        style={StyleSheet.absoluteFill}
      />

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 20 },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {/* الشريط العلوي: رجوع | شارة AQARI | اللغة */}
          <View style={[styles.topBar, isEn && styles.rowLTR]}>
            <Pressable
              style={({ pressed }) => [styles.circleButton, pressed && { opacity: 0.7, transform: [{ scale: 0.95 }] }]}
              onPress={() => (router.canGoBack() ? router.back() : router.replace("/onboarding"))}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("signin.back")}
            >
              <Ionicons name={isEn ? "arrow-back" : "arrow-forward"} size={16} color={brand.white90} />
            </Pressable>

            <View style={[styles.brandPill, isEn && styles.rowLTR]}>
              <Image source={LOGO_MARK_URI} style={styles.brandLogo} resizeMode="contain" />
              <Text style={styles.brandAr}>{t("signin.brand")}</Text>
            </View>

            {/* كان هذا الزر بلا onPress إطلاقًا — لا يفعل شيئًا عند الضغط.
                أصبح الآن يبدّل اللغة فعليًا ويحفظ التفضيل (src/lib/language.ts). */}
            <Pressable
              style={({ pressed }) => [styles.langPill, pressed && { opacity: 0.7 }]}
              onPress={toggleLang}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("signin.langSwitchLabel")}
            >
              <Text style={styles.langText}>{t("signin.langSwitchLabel")}</Text>
            </Pressable>
          </View>

          {/* الترحيب */}
          <View style={styles.welcome}>
            <Text style={styles.welcomeTitle}>
              {t("signin.welcomePrefix")}
              <Text style={styles.welcomeAccent}>{t("signin.brand")}</Text>
            </Text>
            <Text style={styles.welcomeSubtitle}>{t("signin.welcomeSubtitle")}</Text>
          </View>

          {/* بطاقة النموذج */}
          {status && (
            <View style={[styles.statusBanner, status.kind === "error" ? styles.statusError : styles.statusSuccess]} accessibilityLiveRegion="polite">
              <Ionicons
                name={status.kind === "error" ? "alert-circle-outline" : "checkmark-circle-outline"}
                size={16}
                color={status.kind === "error" ? "#f2b8b5" : "#7bd8a1"}
              />
              <Text style={[styles.statusText, { color: status.kind === "error" ? "#f2b8b5" : "#7bd8a1" }]}>
                {status.text}
              </Text>
            </View>
          )}
          <View style={styles.card}>
            <View style={styles.inputWrap}>
              <TextInput
                value={identifier}
                onChangeText={setIdentifier}
                style={styles.input}
                textAlign={isEn ? "left" : "right"}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
                placeholder={t("signin.identifierPlaceholder")}
                placeholderTextColor={brand.textDim}
                returnKeyType="next"
                editable={!submitting && !oauthLoading}
              />
              <View pointerEvents="none" style={styles.inputIcon}>
                <Ionicons name="mail-outline" size={16} color={brand.textMuted} />
              </View>
            </View>

            <View style={styles.inputWrap}>
              <TextInput
                value={password}
                onChangeText={setPassword}
                style={styles.input}
                textAlign={isEn ? "left" : "right"}
                secureTextEntry={!passwordVisible}
                autoCapitalize="none"
                autoComplete="current-password"
                textContentType="password"
                placeholder={t("signin.passwordPlaceholder")}
                placeholderTextColor={brand.textDim}
                returnKeyType="done"
                onSubmitEditing={submit}
                editable={!submitting && !oauthLoading}
              />
              <Pressable style={styles.inputIcon} onPress={() => setPasswordVisible((v) => !v)} hitSlop={10} accessibilityRole="button" accessibilityLabel={t(passwordVisible ? "signin.hidePassword" : "signin.showPassword")} accessibilityState={{ selected: passwordVisible }}>
                <Ionicons
                  name={passwordVisible ? "eye-off-outline" : "eye-outline"}
                  size={17}
                  color={brand.textMuted}
                />
              </Pressable>
            </View>

            <View style={[styles.optionsRow, isEn && styles.rowLTR]}>
              <Pressable style={[styles.rememberRow, isEn && styles.rowLTR]} onPress={() => setRememberMe((v) => !v)} hitSlop={8} accessibilityRole="checkbox" accessibilityLabel={t("signin.rememberMe")} accessibilityState={{ checked: rememberMe }}>
                <Ionicons
                  name={rememberMe ? "checkbox" : "square-outline"}
                  size={16}
                  color={rememberMe ? brand.gold : brand.textDim}
                />
                <Text style={styles.rememberText}>{t("signin.rememberMe")}</Text>
              </Pressable>
              <Pressable hitSlop={8} disabled={submitting || !!oauthLoading} onPress={() => router.push({ pathname: "/auth/forgot-password", params: identifier.includes("@") ? { email: identifier.trim() } : {} })} accessibilityRole="button" accessibilityLabel={t("signin.forgotPassword")}>
                <Text style={styles.forgotText}>{t("signin.forgotPassword")}</Text>
              </Pressable>
            </View>

            <Pressable
              onPress={submit}
              disabled={submitting || !!oauthLoading}
              accessibilityRole="button"
              accessibilityLabel={t("signin.signIn")}
              accessibilityState={{ disabled: submitting || !!oauthLoading, busy: submitting }}
              style={({ pressed }) => pressed && { opacity: 0.9, transform: [{ scale: 0.99 }] }}>
              <LinearGradient
                colors={[brand.gold, brand.goldBright, brand.gold]}
                start={isEn ? { x: 0, y: 0 } : { x: 1, y: 0 }}
                end={isEn ? { x: 1, y: 0 } : { x: 0, y: 0 }}
                style={[styles.loginButton, isEn && styles.rowLTR]}
              >
                {submitting ? (
                  <ActivityIndicator color={brand.bgMain} />
                ) : (
                  <>
                    <Text style={styles.loginText}>{t("signin.signIn")}</Text>
                    <Ionicons name={isEn ? "arrow-forward" : "arrow-back"} size={14} color={brand.bgMain} />
                  </>
                )}
              </LinearGradient>
            </Pressable>

            {/* تسجيل عبر جوجل — مستطيل شفاف بعرض كامل أسفل زر الدخول داخل البطاقة */}
            <Pressable
              style={({ pressed }) => [styles.googleFab, pressed && { opacity: 0.6 }]}
              onPress={() => continueWithOAuth("google")}
              disabled={!!oauthLoading || submitting}
              accessibilityRole="button"
              accessibilityLabel={t("signin.continueWithGoogle")}
              accessibilityState={{ disabled: !!oauthLoading || submitting, busy: !!oauthLoading }}
            >
              <GoogleIcon />
            </Pressable>
          </View>

          {/* تسجيل حساب جديد */}
          <Text style={styles.footerText}>
            {t("signin.noAccount")}
            <Text style={styles.footerLink} onPress={() => { if (!submitting && !oauthLoading) router.push("/auth/sign-up"); }}>
              {t("signin.createAccount")}
            </Text>
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: brand.bgOuter },
  imgFill: {
    ...StyleSheet.absoluteFill,
    width: "100%",
    height: "100%",
  },
  flex: { flex: 1 },
  // يُطبَّق فوق أي حاوية row-reverse عند تفعيل الإنجليزية (isEn) لعكسها إلى
  // row عادي — انظر useAppLanguage في src/lib/language.ts.
  rowLTR: { flexDirection: "row" },
  content: {
    flexGrow: 1,
    justifyContent: "space-between",
    paddingHorizontal: 24,
    gap: 28,
  },
  topBar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  circleButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: brand.black30,
    borderWidth: 1,
    borderColor: brand.white15,
    alignItems: "center",
    justifyContent: "center",
  },
  brandPill: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: brand.black40,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: brand.goldBorder,
  },
  brandLogo: {
    width: 22,
    height: 15,
  },
  brandName: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 2,
    color: brand.goldBright,
  },
  brandDivider: { fontSize: 11, color: brand.white80 },
  brandAr: { fontSize: 11, fontWeight: "600", color: brand.white80 },
  langPill: {
    backgroundColor: brand.black30,
    borderWidth: 1,
    borderColor: brand.white15,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  langText: { fontSize: 11, fontWeight: "600", color: brand.white80 },
  welcome: { alignItems: "center", gap: 8, paddingHorizontal: 8 },
  welcomeTitle: {
    fontSize: 26,
    fontWeight: "700",
    color: "#fff",
    textAlign: "center",
  },
  welcomeAccent: { fontWeight: "800", color: brand.goldBright },
  welcomeSubtitle: {
    fontSize: 12,
    color: brand.white80,
    lineHeight: 20,
    textAlign: "center",
    maxWidth: 300,
  },
  statusBanner: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
  },
  statusError: {
    backgroundColor: "rgba(242,184,181,0.08)",
    borderColor: "rgba(242,184,181,0.28)",
  },
  statusSuccess: {
    backgroundColor: "rgba(123,216,161,0.08)",
    borderColor: "rgba(123,216,161,0.30)",
  },
  statusText: { flex: 1, fontSize: 12, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
  card: {
    backgroundColor: brand.black40,
    borderWidth: 1,
    borderColor: brand.white15,
    borderRadius: 24,
    padding: 20,
    gap: 12,
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 16 },
    elevation: 8,
  },
  inputWrap: { flexDirection: "row", alignItems: "center" },
  input: {
    flex: 1,
    height: 44,
    backgroundColor: brand.inputBg,
    borderWidth: 1,
    borderColor: brand.white15,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingLeft: 40,
    fontSize: 12,
    fontWeight: "500",
    color: "#fff",
    textAlignVertical: "center",
  },
  inputIcon: {
    position: "absolute",
    left: 12,
    zIndex: 1,
  },
  optionsRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rememberRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
  rememberText: { fontSize: 11, color: brand.textMuted },
  forgotText: { fontSize: 11, color: brand.goldBright, fontWeight: "600" },
  loginButton: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: isArabic ? "row-reverse" : "row",
    gap: 8,
    marginTop: 4,
    shadowColor: brand.gold,
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  loginText: { fontSize: 12, fontWeight: "700", color: brand.bgMain },
  googleFab: {
    alignSelf: "stretch",
    height: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 10,
    borderWidth: 1,
    borderColor: brand.white15,
    backgroundColor: "transparent",
  },
  footerText: {
    fontSize: 12,
    color: brand.white80,
    textAlign: "center",
  },
  footerLink: { fontWeight: "700", color: brand.goldBright },
  });
}