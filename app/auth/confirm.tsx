import React, { useEffect, useState } from "react";
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getCurrentSession } from "../../src/lib/authService";
import { supabase, isSupabaseConfigured } from "../../src/lib/supabaseClient";
import { useT } from "../../src/lib/i18n";

/**
 * شاشة تأكيد البريد الإلكتروني:
 *  - الويب: يصل رابط التأكيد عادةً إلى أي صفحة تعمل فيها detectSessionInUrl
 *    فتتبادل Supabase التوكن تلقائيًا وتجلسك؛ هذه الشاشة تخدم مسار التأكيد
 *    المباشر إن وُجد وتتحقق من وجود جلسة.
 *  - الجوال: يصل عبر الرابط العميق aqari://auth/confirm?token_hash=…&type=email
 *    (تُعرَّف في إعدادات تأكيد البريد بمشروع Supabase) — نتحقق منه صراحةً
 *    عبر verifyOtp ثم نكمل.
 */
export default function ConfirmEmailScreen() {
  const router = useRouter();
  const t = useT();
  const params = useLocalSearchParams<{ token_hash?: string; type?: string }>();
  const [state, setState] = useState<"loading" | "success" | "invalid">("loading");
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      router.replace("/(tabs)");
      return;
    }
    let cancelled = false;
    let navTimer: ReturnType<typeof setTimeout> | null = null;
    const run = async () => {
      try {
        const tokenHash = typeof params.token_hash === "string" ? params.token_hash : undefined;
        if (tokenHash) {
          const allowedTypes = ["email", "recovery", "invite", "magiclink", "signup"] as const;
          const otpType = allowedTypes.includes(params.type as (typeof allowedTypes)[number])
            ? (params.type as (typeof allowedTypes)[number])
            : "email";
          const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: otpType });
          if (cancelled) return;
          if (error) {
            setState("invalid");
            return;
          }
        }
        const session = await getCurrentSession();
        if (cancelled) return;
        if (session) {
          // الجلسة جاهزة — البوابة ستنقلنا للتطبيق الرئيسي تلقائيًا.
          setHasSession(true);
          navTimer = setTimeout(() => router.replace("/(tabs)"), 800);
          setState("success");
        } else {
          setState("success"); // تأكيد تم دون جلسة فورية — أدخله يدويًا.
        }
      } catch {
        if (!cancelled) setState("invalid");
      }
    };
    run();
    return () => {
      cancelled = true;
      if (navTimer) clearTimeout(navTimer);
    };
  }, [router, params.token_hash, params.type]);

  if (state === "loading") {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.secondary} />
        <Text style={styles.foot}>{t("confirm.loading")}</Text>
      </View>
    );
  }

  if (state === "invalid") {
    return (
      <View style={styles.center}>
        <Ionicons name="alert-circle-outline" size={38} color={colors.error} />
        <Text style={styles.title}>{t("confirm.invalidTitle")}</Text>
        <Text style={styles.foot}>{t("confirm.invalidHint")}</Text>
        <Pressable style={styles.primaryButton} onPress={() => router.replace("/auth/sign-in")} accessibilityRole="button" accessibilityLabel={t("confirm.backToSignIn")}>
          <Text style={styles.primaryButtonText}>{t("confirm.backToSignIn")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.center}>
      <Ionicons name="checkmark-circle-outline" size={44} color={colors.success} />
      <Text style={styles.title}>{t("confirm.successTitle")}</Text>
      <Text style={styles.foot}>{t("confirm.successHint")}</Text>
      {hasSession ? (
        <ActivityIndicator color={colors.secondary} style={{ marginTop: spacing.sm }} />
      ) : (
        <Pressable style={styles.primaryButton} onPress={() => router.replace("/auth/sign-in")} accessibilityRole="button" accessibilityLabel={t("confirm.signIn")}>
          <Text style={styles.primaryButtonText}>{t("confirm.signIn")}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
  foot: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: "center", lineHeight: 20 },
  primaryButton: {
    minHeight: 52,
    justifyContent: "center",
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    alignItems: "center",
    marginTop: spacing.sm,
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
});