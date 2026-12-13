import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, StyleSheet, ScrollView, Pressable, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { sendPasswordResetEmail } from "../../src/lib/authService";
import { isSupabaseConfigured } from "../../src/lib/supabaseClient";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

/**
 * شاشة «نسيت كلمة المرور؟»: إدخال البريد → إرسال رابط الاستعادة عبر
 * supabase.auth.resetPasswordForEmail (رسالة حقيقية من Supabase Auth تضم
 * رابطًا يعيد المستخدم إلى /auth/reset-password حيث يضع كلمة مرور جديدة).
 */
export default function ForgotPasswordScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const { email: prefill } = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(prefill ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!email.trim()) {
      setError(t("forgot.emptyEmail"));
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(isArabic ? "صيغة البريد الإلكتروني غير صحيحة." : "That email address does not look valid.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await sendPasswordResetEmail(email.trim());
      setSent(true);
    } catch (e) {
      setError(humanErrorMessage(e, t, t("forgot.sendFail")));
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    // وضع mock: لا مصادقة — أعد المستخدم فورًا (في effect لا أثناء الرسم).
    if (!isSupabaseConfigured) router.replace("/(tabs)");
  }, [router]);

  if (!isSupabaseConfigured) return null;

  if (sent) {
    return (
      <View style={styles.center}>
        <Ionicons name="mail-unread-outline" size={40} color={colors.secondary} />
        <Text style={styles.titleSuccess}>{t("forgot.sentTitle")}</Text>
        <Text style={styles.leadCenter}>{t("forgot.sentLead", { email: email.trim() })}</Text>
        <Text style={styles.hint}>{t("forgot.hint")}</Text>
        <Pressable style={styles.primaryButton} onPress={() => router.replace("/auth/sign-in")} accessibilityRole="button" accessibilityLabel={t("forgot.backToSignIn")}>
          <Text style={styles.primaryButtonText}>{t("forgot.backToSignIn")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Ionicons name="key-outline" size={40} color={colors.secondary} />
      <Text style={styles.title}>{t("forgot.title")}</Text>
      <Text style={styles.lead}>{t("forgot.lead")}</Text>

      <View>
        <Text style={styles.fieldLabel}>{t("forgot.emailLabel")}</Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          style={styles.input}
          textAlign={isArabic ? "right" : "left"}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          editable={!submitting}
          placeholder="you@example.com"
          placeholderTextColor={colors.outline}
          returnKeyType="done"
          onSubmitEditing={submit}
        />
      </View>

      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}

      <Pressable style={[styles.primaryButton, submitting && styles.buttonDisabled]} onPress={submit} disabled={submitting} accessibilityRole="button" accessibilityLabel={t("forgot.sendButton")} accessibilityState={{ disabled: submitting, busy: submitting }}>
        {submitting ? (
          <ActivityIndicator color={colors.onSecondary} />
        ) : (
          <Text style={styles.primaryButtonText}>{t("forgot.sendButton")}</Text>
        )}
      </Pressable>

      <Pressable
        style={styles.backButton}
        disabled={submitting}
        onPress={() => (router.canGoBack() ? router.back() : router.replace("/auth/sign-in"))}
        accessibilityRole="button"
        accessibilityLabel={t("forgot.backLink")}
      >
        <Text style={styles.linkText}>{t("forgot.backLink")}</Text>
      </Pressable>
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
  titleSuccess: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
  lead: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 22 },
  leadCenter: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center", lineHeight: 22 },
  buttonDisabled: { opacity: 0.6 },
  backButton: { minHeight: 44, justifyContent: "center", marginTop: spacing.sm },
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
  linkText: { textAlign: "center", fontSize: 12, color: colors.secondary, fontWeight: "600" },
  });
}