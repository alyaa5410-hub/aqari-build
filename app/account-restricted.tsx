import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, Pressable, SafeAreaView, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { getDataService } from "../src/lib/dataService";
import { getCurrentSession, signOut } from "../src/lib/authService";
import { useT } from "../src/lib/i18n";

/**
 * شاشة "حسابك مقيد" — يُحتجز فيها حساب محظور أو معلّق من بوابة app/_layout.tsx
 * (بعد قراءة moderationStatus من البروفايل). الحساب على الخادم مقيد أيضًا:
 * كل كتاباته مرفوضة عبر fn_guard_restricted_user، وإعلاناته مغلقة ومكتبه مخفي
 * عبر fn_moderate_user. الشاشة مجرد تحسين تجربة: توضح الحالة، وتعرض ملاحظة
 * الإدارة إن وجدت، وتسمح بتسجيل الخروج.
 */
export default function AccountRestrictedScreen() {
  const router = useRouter();
  const t = useT();
  const [status, setStatus] = useState<"suspended" | "banned" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getCurrentSession()
      .then(async (session) => {
        const userId = session?.user?.id;
        if (!userId) return;
        const profile = await getDataService().getProfile(userId);
        if (!profile) return;
        if (profile.moderationStatus === "banned" || profile.moderationStatus === "suspended") {
          setStatus(profile.moderationStatus);
          setNote(profile.moderationNote ?? null);
        }
      })
      // فشّل مغلقًا لا مفتوحًا: كان الخطأ يُبتلع فتبقى status=null، أي لا
      // دليل على أن الحساب مُقيَّد — والبوابة (_layout) كانت تقرأ حالة فارغة
      // كـ"غير مقيد". أي فشل في قراءة moderationStatus يُعامل كـ"مقيَّد".
      .catch(() => setStatus("suspended"))
      .finally(() => setLoading(false));
  }, []);

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch {
      // حتى لو فشل التسجيل من الخادم نعود لشاشة الدخول محليًا.
    }
    router.replace("/onboarding");
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.centered}>
        <ActivityIndicator color={colors.primary} />
      </SafeAreaView>
    );
  }

  const isBanned = status === "banned";

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.card}>
        <View style={[styles.iconWrap, { backgroundColor: colors.errorContainer }]}>
          <Ionicons name="shield-checkmark" size={34} color={colors.onErrorContainer} />
        </View>
        <Text style={styles.title}>{isBanned ? t("accountrestricted.bannedTitle") : t("accountrestricted.suspendedTitle")}</Text>
        <Text style={styles.body}>
          {isBanned ? t("accountrestricted.bannedBody") : t("accountrestricted.suspendedBody")}
        </Text>
        {note ? (
          <View style={styles.noteBox}>
            <Text style={styles.noteLabel}>{t("accountrestricted.reasonLabel")}</Text>
            <Text style={styles.noteText}>{note}</Text>
          </View>
        ) : null}
        <Pressable style={styles.button} onPress={handleSignOut}>
          <Text style={styles.buttonText}>{t("drawer.signOut")}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  card: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    padding: spacing.lg,
    alignItems: "center",
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.md,
  },
  title: {
    ...typography.headlineMd,
    color: colors.onSurface,
    textAlign: "center",
    marginBottom: spacing.sm,
  },
  body: {
    ...typography.bodyMd,
    color: colors.onSurfaceVariant,
    textAlign: "center",
    lineHeight: 24,
  },
  noteBox: {
    alignSelf: "stretch",
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radius.DEFAULT,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  noteLabel: {
    ...typography.labelSm,
    color: colors.onSurfaceVariant,
    marginBottom: spacing.xs,
  },
  noteText: {
    ...typography.bodyMd,
    color: colors.onSurface,
  },
  button: {
    alignSelf: "stretch",
    backgroundColor: colors.primary,
    borderRadius: radius.DEFAULT,
    paddingVertical: spacing.md,
    alignItems: "center",
    marginTop: spacing.lg,
  },
  buttonText: {
    color: colors.onPrimary,
    ...typography.bodyLg,
    fontWeight: "600",
  },
});