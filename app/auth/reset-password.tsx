import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, StyleSheet, ScrollView, Pressable, ActivityIndicator, Linking } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getCurrentSession, updatePassword, signOut } from "../../src/lib/authService";
import { supabase, isSupabaseConfigured } from "../../src/lib/supabaseClient";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

const MIN_LENGTH = 8;

/**
 * شاشة تعيين كلمة مرور جديدة بعد فتح رابط الاستعادة:
 *  - الويب: يصل المستخدم عبر /auth/reset-password#access_token=… — يتعامل
 *    supabase-js (detectSessionInUrl) مع التبادل تلقائيًا فيصبح لدينا جلسة
 *    من نوع recovery فورًا.
 *  - الجوال: يصل عبر aqari://auth/reset-password#access_token=… — لا
 *    detection في RN، لذا نستخرج التوكنين من رابط التطبيق الأولي ونمرّرهما
 *    عبر supabase.auth.setSession ثم نعرض النموذج.
 */
export default function ResetPasswordScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const applyUrl = async (url: string | null) => {
      if (!url || cancelled) return;
      const raw = (url.split("#")[1] ?? "").split("?")[0];
      if (!raw) return;
      const params = new URLSearchParams(raw);
      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");
      if (!accessToken || !refreshToken) return;
      try {
        await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
        const sessionUser = (await getCurrentSession())?.user ?? null;
        if (!cancelled && sessionUser) {
          setReady(true);
          setNotice(null);
        }
      } catch {
        // نتركها لرسالة "رابط غير صالح" أدناه.
      }
    };
    const init = async () => {
      if (!isSupabaseConfigured) {
        router.replace("/(tabs)");
        return;
      }
      let sessionUser = (await getCurrentSession())?.user ?? null;

      if (!sessionUser) {
        // جوال: الرابط العميق قد يضع التوكنين بشكل #… خلف
        // aqari://auth/reset-password. على الإقلاع البارد نقرأ الرابط الأولي،
        // وعلى الإقلاع الدافئ (التطبيق مفتوح عند الضغط على الرابط) نستقبل
        // حدث Linking «url» عبر المستمع أدناه.
        await applyUrl(await Linking.getInitialURL().catch(() => null));
        sessionUser = (await getCurrentSession())?.user ?? null;
      }

      if (cancelled) return;
      if (!sessionUser) {
        setNotice(t("reset.invalidLink"));
      } else {
        setReady(true);
      }
    };
    init();
    const sub = Linking.addEventListener("url", (e) => {
      if (!cancelled) applyUrl(e.url);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [router]);

  const submit = async () => {
    if (password.length < MIN_LENGTH) {
      setError(t("reset.minLength", { count: MIN_LENGTH }));
      return;
    }
    if (password !== confirm) {
      setError(t("reset.mismatch"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await updatePassword(password);
      await signOut(); // يُنهي جلسة الاستعادة ليبدأ الدخول بالمعلومات الجديدة.
      router.replace("/auth/sign-in");
    } catch (e) {
      setError(humanErrorMessage(e, t, t("reset.updateFail")));
    } finally {
      setSubmitting(false);
    }
  };

  if (!ready) {
    return (
      <View style={styles.center}>
        {!notice ? <ActivityIndicator color={colors.secondary} /> : null}
        {notice ? (
          <>
            <Ionicons name="link-outline" size={30} color={colors.onSurfaceVariant} />
            <Text style={styles.noticeText}>{notice}</Text>
            <Pressable style={styles.primaryButton} onPress={() => router.replace("/auth/forgot-password")} accessibilityRole="button" accessibilityLabel={t("reset.requestNewLink")}>
              <Text style={styles.primaryButtonText}>{t("reset.requestNewLink")}</Text>
            </Pressable>
          </>
        ) : null}
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Ionicons name="key-outline" size={40} color={colors.secondary} />
      <Text style={styles.title}>{t("reset.title")}</Text>
      <Text style={styles.lead}>{t("reset.lead")}</Text>

      <View>
        <Text style={styles.fieldLabel}>{t("reset.newPasswordLabel")}</Text>
        <View style={styles.passwordWrap}>
          <TextInput
            value={password}
            onChangeText={(v) => { setPassword(v); setError(null); }}
            style={[styles.input, styles.passwordInput]}
            textAlign={isArabic ? "right" : "left"}
            secureTextEntry={!passwordVisible}
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!submitting}
            placeholder={t("reset.minLengthPlaceholder", { count: MIN_LENGTH })}
            placeholderTextColor={colors.outline}
            returnKeyType="next"
          />
          <Pressable style={styles.eyeButton} onPress={() => setPasswordVisible((v) => !v)} hitSlop={6} accessibilityRole="button" accessibilityLabel={t(passwordVisible ? "signin.hidePassword" : "signin.showPassword")} accessibilityState={{ selected: passwordVisible }}>
            <Ionicons name={passwordVisible ? "eye-off-outline" : "eye-outline"} size={18} color={colors.onSurfaceVariant} />
          </Pressable>
        </View>
      </View>

      <View>
        <Text style={styles.fieldLabel}>{t("reset.confirmLabel")}</Text>
        <View style={styles.passwordWrap}>
          <TextInput
            value={confirm}
            onChangeText={(v) => { setConfirm(v); setError(null); }}
            style={[styles.input, styles.passwordInput]}
            textAlign={isArabic ? "right" : "left"}
            secureTextEntry={!confirmVisible}
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!submitting}
            placeholder={t("reset.confirmPlaceholder")}
            placeholderTextColor={colors.outline}
            returnKeyType="done"
            onSubmitEditing={submit}
          />
          <Pressable style={styles.eyeButton} onPress={() => setConfirmVisible((v) => !v)} hitSlop={6} accessibilityRole="button" accessibilityLabel={t(confirmVisible ? "signin.hidePassword" : "signin.showPassword")} accessibilityState={{ selected: confirmVisible }}>
            <Ionicons name={confirmVisible ? "eye-off-outline" : "eye-outline"} size={18} color={colors.onSurfaceVariant} />
          </Pressable>
        </View>
      </View>

      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}

      <Pressable style={[styles.primaryButton, submitting && styles.buttonDisabled]} onPress={submit} disabled={submitting} accessibilityRole="button" accessibilityLabel={t("reset.saveButton")} accessibilityState={{ disabled: submitting, busy: submitting }}>
        {submitting ? (
          <ActivityIndicator color={colors.onSecondary} />
        ) : (
          <Text style={styles.primaryButtonText}>{t("reset.saveButton")}</Text>
        )}
      </Pressable>

      <Text style={styles.hint}>{t("reset.afterHint")}</Text>
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, paddingTop: 48, paddingBottom: 40, gap: spacing.md },
  center: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  lead: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 22 },
  noticeText: { fontSize: 14, color: colors.onSurfaceVariant, textAlign: "center", lineHeight: 22 },
  fieldLabel: { fontSize: 13, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left", marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerLowest,
  },
  error: { color: colors.error, fontSize: 13, textAlign: isArabic ? "right" : "left" },
  hint: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: "center" },
  passwordWrap: { flexDirection: "row", alignItems: "center" },
  passwordInput: { flex: 1, paddingLeft: 44 },
  eyeButton: { position: "absolute", left: 0, zIndex: 1, width: 44, height: 52, alignItems: "center", justifyContent: "center" },
  buttonDisabled: { opacity: 0.6 },
  primaryButton: {
    minHeight: 52,
    justifyContent: "center",
    alignSelf: "stretch",
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
    marginTop: spacing.xs,
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  });
}