import React, { useMemo } from "react";
import { View, Text, StyleSheet, Pressable, Linking, ScrollView } from "react-native";
import Constants from "expo-constants";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { useAppLanguage } from "../src/lib/language";
import { useT } from "../src/lib/i18n";
import { notifyAlert } from "../src/lib/dialogs";

/**
 * شاشة الإعدادات — لم تكن موجودة إطلاقًا في التطبيق. أضيفت لتكون المكان
 * الدائم والمكتشَف لتبديل اللغة (بدل الاعتماد فقط على زر داخل شاشة تسجيل
 * الدخول لا يظهر بعد تسجيل الدخول)، ونقطة انطلاق طبيعية لأي إعداد مستقبلي.
 *
 * ملاحظة صريحة: تبديل اللغة هنا يغيّر نفس التفضيل المحفوظ الذي تقرأه شاشتا
 * تسجيل الدخول والرئيسية (src/lib/language.ts) — لكن لا يوجد نظام ترجمة
 * شامل لكل شاشات التطبيق بعد؛ التوسّع تدريجي.
 */

export default function SettingsScreen() {
  const router = useRouter();
  const [lang, toggleLang] = useAppLanguage();
  const isEn = lang === "en";
  const isArabic = lang === "ar";
  const t = useT();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const appVersion = Constants.expoConfig?.version ?? "1.0.0";

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, isEn && styles.textLeft]}>{t("settings.languageSection")}</Text>
        <View style={[styles.optionRow, isEn && styles.rowLTR]}>
          <Pressable
            style={[styles.langOption, !isEn && styles.langOptionActive]}
            onPress={() => {
              if (isEn) toggleLang();
            }}
            accessibilityRole="radio"
            accessibilityLabel={t("settings.arabic")}
            accessibilityState={{ selected: !isEn }}
          >
            <Text style={[styles.langOptionText, !isEn && styles.langOptionTextActive]}>{t("settings.arabic")}</Text>
            {!isEn ? <Ionicons name="checkmark-circle" size={18} color={colors.onSecondary} /> : null}
          </Pressable>
          <Pressable
            style={[styles.langOption, isEn && styles.langOptionActive]}
            onPress={() => {
              if (!isEn) toggleLang();
            }}
            accessibilityRole="radio"
            accessibilityLabel={t("settings.english")}
            accessibilityState={{ selected: isEn }}
          >
            <Text style={[styles.langOptionText, isEn && styles.langOptionTextActive]}>{t("settings.english")}</Text>
            {isEn ? <Ionicons name="checkmark-circle" size={18} color={colors.onSecondary} /> : null}
          </Pressable>
        </View>
        <Text style={[styles.hint, isEn && styles.textLeft]}>{t("settings.languageHint")}</Text>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, isEn && styles.textLeft]}>{t("settings.aboutSection")}</Text>
        <View style={[styles.infoRow, isEn && styles.rowLTR]}>
          <Text style={styles.infoLabel}>{t("settings.version")}</Text>
          <Text style={styles.infoValue}>{appVersion}</Text>
        </View>
        <Pressable style={[styles.linkRow, isEn && styles.rowLTR]} onPress={() => router.push("/legal/privacy")} accessibilityRole="button" accessibilityLabel={t("settings.privacy")}>
          <Text style={styles.linkText}>{t("settings.privacy")}</Text>
          <Ionicons name={isEn ? "chevron-forward" : "chevron-back"} size={16} color={colors.onSurfaceVariant} />
        </Pressable>
        <Pressable style={[styles.linkRow, isEn && styles.rowLTR]} onPress={() => router.push("/legal/terms")} accessibilityRole="button" accessibilityLabel={t("settings.terms")}>
          <Text style={styles.linkText}>{t("settings.terms")}</Text>
          <Ionicons name={isEn ? "chevron-forward" : "chevron-back"} size={16} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>

      {process.env.EXPO_PUBLIC_SUPPORT_EMAIL ? (
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, isEn && styles.textLeft]}>{t("settings.contactSection")}</Text>
        <Pressable
          style={[styles.linkRow, styles.emailRow, isEn && styles.rowLTR]}
          accessibilityRole="button"
          accessibilityLabel={t("settings.supportEmail")}
          onPress={() => { const email = process.env.EXPO_PUBLIC_SUPPORT_EMAIL; if (email) void Linking.openURL(`mailto:${email}`).catch(() => notifyAlert(t("settings.supportEmail"), email)); }}
        >
          <Ionicons name="mail-outline" size={16} color={colors.onSurfaceVariant} />
          <Text style={styles.linkText}>{t("settings.supportEmail")}</Text>
        </Pressable>
      </View>
      ) : null}
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, gap: spacing.lg, paddingBottom: spacing.xl },
  rowLTR: { flexDirection: "row" },
  textLeft: { textAlign: "left" },
  section: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: spacing.md,
    gap: spacing.sm,
  },
  sectionTitle: {
    fontSize: typography.bodyLg.fontSize,
    fontWeight: "700",
    color: colors.onSurface,
    textAlign: isArabic ? "right" : "left",
  },
  optionRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  langOption: {
    flex: 1,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 48,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surface,
  },
  langOptionActive: { backgroundColor: colors.secondary, borderColor: colors.secondary },
  langOptionText: { fontSize: 14, fontWeight: "600", color: colors.onSurface },
  langOptionTextActive: { color: colors.onSecondary },
  hint: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
  infoRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    justifyContent: "space-between",
    paddingVertical: spacing.xs,
  },
  infoLabel: { fontSize: 14, color: colors.onSurfaceVariant },
  infoValue: { fontSize: 14, fontWeight: "600", color: colors.onSurface },
  linkRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    minHeight: 48,
    paddingVertical: spacing.sm,
  },
  emailRow: { justifyContent: "flex-start" },
  linkText: { fontSize: 14, color: colors.onSurface },
  });
}
