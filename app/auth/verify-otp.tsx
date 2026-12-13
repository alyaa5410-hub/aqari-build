import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TextInput, StyleSheet, Pressable, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { sendEmailOtp, verifyEmailOtp } from "../../src/lib/authService";
import { isSupabaseConfigured } from "../../src/lib/supabaseClient";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

/**
 * شاشة رمز التحقق (OTP):
 *  - بعد إنشاء الحساب بالبريد (تأكيد البريد مفعّل في Supabase) يُرسَل رمز
 *    6 أرقام عبر تدفّق Magic Link (sendEmailOtp) — ويدخله المستخدم يدويًا
 *    بدل الاكتفاء بضغطة الرابط في البريد.
 *  - verifyEmailOtp تعبد verifyOtp(type: "email") فتثبّت جلسة تؤكد البريد
 *    وتنقل المستخدم للتطبيق تلقائيًا عبر بوابة app/_layout.tsx.
 *  - زر إعادة الإرسال مع عدّاد؛ والخطأ في الرمز يُعرض بوضوح.
 */
export default function VerifyOtpScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const params = useLocalSearchParams<{ email?: string; next?: string }>();
  const email = typeof params.email === "string" ? params.email : "";
  // next من الرابط — قائمة سماح فقط حتى لا يتحول لتنقل مفتوح.
  const next = params.next === "/lawyer/apply" ? "/lawyer/apply" : "/(tabs)";

  const [code, setCode] = useState("");
  const [status, setStatus] = useState<"idle" | "sent" | "verifying" | "success">("idle");
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<TextInput | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
    };
  }, []);

  const startResendCountdown = () => {
    setResendIn(RESEND_SECONDS);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setResendIn((s) => {
        if (s <= 1 && timerRef.current) clearInterval(timerRef.current);
        return s - 1;
      });
    }, 1000);
  };

  // إرسال الرمز تلقائيًا عند فتح الشاشة.
  const resend = async () => {
    if (status === "verifying" || resendIn > 0) return;
    setError(null);
    try {
      await sendEmailOtp(email);
      setStatus("sent");
      startResendCountdown();
    } catch (e) {
      setError(humanErrorMessage(e, t, t("verify.sendFail")));
    }
  };

  useEffect(() => {
    if (!isSupabaseConfigured) {
      router.replace("/(tabs)");
      return;
    }
    if (!email) {
      router.replace("/auth/sign-up");
      return;
    }
    resend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCodeChange = (value: string) => {
    setCode(value.replace(/[^0-9]/g, "").slice(0, CODE_LENGTH));
    setError(null);
  };

  const submit = async () => {
    if (code.length < CODE_LENGTH || status === "verifying") return;
    setStatus("verifying");
    setError(null);
    try {
      await verifyEmailOtp(email, code);
      setStatus("success");
      navTimerRef.current = setTimeout(() => router.replace(next as any), 1200);
    } catch (e) {
      // كود خاطئ/منتهي → رسالة واضحة ولا نسقط في خطأ تقني إنجليزي.
      setError(t("verify.invalidCode"));
      setCode("");
      setStatus("sent");
    }
  };

  if (status === "success") {
    return (
      <View style={styles.center}>
        <Ionicons name="checkmark-circle-outline" size={44} color={colors.success} />
        <Text style={styles.successTitle}>{t("verify.successTitle")}</Text>
        <Text style={styles.successHint}>{t("verify.successHint")}</Text>
        <ActivityIndicator color={colors.secondary} style={{ marginTop: spacing.md }} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.centerContent}>
        <View style={styles.iconWrap}>
          <Ionicons name="mail-unread-outline" size={34} color={colors.secondary} />
        </View>
        <Text style={styles.title}>{t("verify.title")}</Text>
        <Text style={styles.lead}>{t("verify.lead", { email })}</Text>

        <View style={styles.codeRow}>
          {Array.from({ length: CODE_LENGTH }).map((_, i) => {
            const digit = code[i] ?? "";
            return (
              <View key={i} style={[styles.codeBox, digit ? styles.codeBoxFilled : null]}>
                <Text style={styles.codeDigit}>{digit}</Text>
              </View>
            );
          })}
          <TextInput
            ref={inputRef}
            style={styles.hiddenInput}
            value={code}
            onChangeText={handleCodeChange}
            onKeyPress={({ nativeEvent }) => {
              if (nativeEvent.key === "Backspace") {
                setCode((c) => c.slice(0, -1));
                setError(null);
              }
            }}
            maxLength={CODE_LENGTH}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            accessibilityLabel={t("verify.title")}
            autoFocus
          />
        </View>

        {error && (
          <View style={styles.errorBanner} accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle-outline" size={16} color={colors.error} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {status === "sent" && (
          <Text style={styles.sentHint}>{t("verify.sentHint")}</Text>
        )}

        <Pressable
          style={[styles.resendBtn, resendIn > 0 && styles.resendBtnDisabled]}
          onPress={resend}
          disabled={resendIn > 0 || status === "verifying"}
          accessibilityRole="button"
          accessibilityLabel={t("verify.resendLabel")}
          accessibilityState={{ disabled: resendIn > 0 || status === "verifying" }}
        >
          <Ionicons name="refresh" size={16} color={resendIn > 0 ? colors.outline : colors.secondary} />
          <Text style={[styles.resendText, resendIn > 0 && styles.resendTextDisabled]}>
            {resendIn > 0 ? t("verify.resendIn", { count: resendIn }) : t("verify.resendLabel")}
          </Text>
        </Pressable>
      </View>

      <View style={styles.bottomArea}>
        <Pressable
          style={[styles.verifyBtn, (code.length < CODE_LENGTH || status === "verifying") && styles.verifyBtnDisabled]}
          onPress={submit}
          disabled={code.length < CODE_LENGTH || status === "verifying"}
          accessibilityRole="button"
          accessibilityLabel={t("verify.verifyButton")}
          accessibilityState={{ disabled: code.length < CODE_LENGTH || status === "verifying", busy: status === "verifying" }}
        >
          {status === "verifying" ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.verifyBtnText}>{t("verify.verifyButton")}</Text>
          )}
        </Pressable>
        <Pressable onPress={() => router.replace("/auth/sign-up")} style={styles.changeEmailButton} accessibilityRole="button" accessibilityLabel={t("verify.changeEmail")}>
          <Text style={styles.changeEmail}>{t("verify.changeEmail")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, padding: spacing.containerMargin, justifyContent: "space-between" },
    center: { flex: 1, backgroundColor: colors.background, alignItems: "center", justifyContent: "center", padding: spacing.lg, gap: spacing.sm },
    centerContent: { paddingTop: spacing.xl },
    iconWrap: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: colors.secondaryContainer,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: spacing.md,
      alignSelf: isArabic ? "flex-end" : "flex-start",
    },
    title: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    lead: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, marginTop: spacing.sm, lineHeight: 24, textAlign: isArabic ? "right" : "left" },
    codeRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: spacing.sm,
      marginTop: spacing.lg,
      position: "relative",
    },
    codeBox: {
      flex: 1,
      maxWidth: 52,
      height: 58,
      borderWidth: 1.5,
      borderColor: colors.outlineVariant,
      borderRadius: radius.md,
      backgroundColor: colors.surfaceContainerLowest,
      alignItems: "center",
      justifyContent: "center",
    },
    codeBoxFilled: { borderColor: colors.secondary, backgroundColor: colors.secondaryContainer },
    codeDigit: { fontSize: 24, fontWeight: "700", color: colors.onSurface },
    hiddenInput: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      opacity: 0,
      color: "transparent",
    },
    errorBanner: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: 8,
      borderRadius: radius.md,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginTop: spacing.lg,
      backgroundColor: "rgba(176,38,38,0.08)",
      borderColor: "rgba(176,38,38,0.25)",
      borderWidth: 1,
    },
    errorText: { flex: 1, fontSize: 12, lineHeight: 18, color: colors.error, textAlign: isArabic ? "right" : "left" },
    sentHint: { fontSize: 12, color: colors.outline, marginTop: spacing.md, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
    resendBtn: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6, marginTop: spacing.sm, minHeight: 44, alignSelf: isArabic ? "flex-end" : "flex-start" },
    resendBtnDisabled: { opacity: 0.6 },
    resendText: { fontSize: 13, color: colors.secondary, fontWeight: "600" },
    resendTextDisabled: { color: colors.outline },
    bottomArea: { paddingBottom: spacing.lg },
    verifyBtn: {
      minHeight: 52,
      justifyContent: "center",
      backgroundColor: colors.secondary,
      borderRadius: radius.md,
      paddingVertical: spacing.md,
      alignItems: "center",
    },
    verifyBtnDisabled: { opacity: 0.5 },
    verifyBtnText: { color: "#fff", fontWeight: "700", fontSize: typography.bodyLg.fontSize },
    changeEmail: { textAlign: "center", fontSize: 13, color: colors.secondary, fontWeight: "600" },
    changeEmailButton: { minHeight: 48, alignItems: "center", justifyContent: "center", marginTop: spacing.sm },
    successTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
    successHint: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: "center", lineHeight: 20 },
  });
}