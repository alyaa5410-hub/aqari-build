import React, { useMemo, useState } from "react";
import { View, Text, TextInput, StyleSheet, Pressable, ScrollView } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { getDataService } from "../src/lib/dataService";
import { notifyAlert } from "../src/lib/dialogs";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import { humanErrorMessage } from "../src/components/humanError";

/**
 * شاشة الإبلاغ عن محاولة التفاف (الطبقة 5 — الرصد): يقدر أي طرف في صفقة أن
 * يُبلّغ عن اشتباه باتفاق خارجي/تسريب بيانات تواصل. البلاغ يدخل
 * circumvention_flags بحالة open، والمبلِّغ = المستخدم الحالي حتمًا على
 * الخادم (circumvention_guard.sql)، وتقرأه الإدارة وتصرفه.
 */
export default function ReportScreen() {
  const { dealId, conversationId } = useLocalSearchParams<{ dealId: string; conversationId: string }>();
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const svc = getDataService();
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // البلاغ يجب أن يرتبط بموضوع (صفقة أو محادثة)؛ رابط aqari://report العميق
  // كان يفتح الشاشة بلا موضوع فيُقبل بلاغ بلا سياق.
  const hasSubject = Boolean(dealId || conversationId);

  const submit = async () => {
    if (!hasSubject) {
      notifyAlert(t("report.alertTitle"), t("report.noSubject"));
      return;
    }
    if (reason.trim().length < 10) {
      notifyAlert(t("report.alertTitle"), t("report.alertDescription"));
      return;
    }
    setSubmitting(true);
    try {
      await svc.reportCircumvention({
        dealId: dealId || null,
        conversationId: conversationId || null,
        reason: reason.trim(),
      });
      notifyAlert(t("common.opDone", { action: t("report.submit") }), t("report.sentMessage"));
      router.back();
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("report.submit") }), humanErrorMessage(e, t, t("profile.tryAgain")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.iconBox}>
          <Ionicons name="flag-outline" size={28} color={colors.secondary} />
        </View>
        <Text style={styles.title}>{t("report.title")}</Text>
        <Text style={styles.subtitle}>
          {t("report.subtitle")}
        </Text>
        {!hasSubject ? <Text style={styles.subtitle}>{t("report.noSubject")}</Text> : null}
        <TextInput
          style={styles.input}
          maxLength={1000}
          accessibilityLabel={t("report.title")}
          placeholder={t("report.placeholder")}
          placeholderTextColor={colors.outline}
          value={reason}
          onChangeText={setReason}
          multiline
          textAlign={isArabic ? "right" : "left"}
        />
      </ScrollView>
      <View style={styles.footer}>
        <Text style={styles.counter}>{reason.trim().length}/1000</Text>
        <Pressable style={[styles.button, (submitting || !hasSubject) && styles.buttonDisabled]} onPress={submit} disabled={submitting || !hasSubject} accessibilityRole="button" accessibilityState={{ disabled: submitting || !hasSubject, busy: submitting }}>
          <Text style={styles.buttonText}>{submitting ? t("report.sending") : t("report.submit")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, justifyContent: "space-between" },
  content: { padding: spacing.containerMargin, gap: spacing.md, alignItems: "stretch" },
  iconBox: { alignItems: "center", marginTop: spacing.lg },
  title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  subtitle: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 24 },
  input: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 130,
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerLowest,
    textAlign: isArabic ? "right" : "left",
    textAlignVertical: "top",
  },
  counter: { color: colors.onSurfaceVariant, fontSize: 12, textAlign: isArabic ? "left" : "right" },
  buttonDisabled: { opacity: 0.5 },
  footer: { padding: spacing.containerMargin, borderTopWidth: 1, borderTopColor: colors.surfaceContainerHighest },
  button: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  buttonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  });
}