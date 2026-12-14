import React, { useMemo, useState } from "react";
import { View, Text, ScrollView, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { getDataService } from "../src/lib/dataService";
import { notifyAlert } from "../src/lib/dialogs";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";

/**
 * "الطبقة 3" من وثيقة منطق المنصة: البند التعاقدي (Circumvention Clause).
 * هذه الشاشة تُعرض إلزاميًا قبل فتح أول محادثة أو تقديم أول عرض (انظر التحقق
 * في chat/[conversationId].tsx و offer/[listingId].tsx). القبول يُسجَّل في
 * جدول circumvention_agreements مع إصدار نص البند (clauseVersion) وطابع
 * زمني، لاستخدامه كإثبات لاحقًا عند المطالبة بالعمولة.
 */
export default function AgreementScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [accepting, setAccepting] = useState(false);

  const accept = async () => {
    setAccepting(true);
    const svc = getDataService();
    try {
      await svc.acceptCircumventionAgreement(svc.currentUserId);
      router.back();
    } catch {
      // الفشل (شبكة/قاعدة بيانات) كان يرمي الاستثناء خارج أي معالجة، فتبقى
      // حالة accepting تجعل الزر معطّلًا إلى الأبد — ولا ثانية للتجربة.
      notifyAlert(
        t("common.opFail", { action: t("agreement.accept") }),
        t("mylistings.genericError")
      );
    } finally {
      setAccepting(false);
    }
  };

  const ClauseItem = ({ text }: { text: string }) => (
    <View style={styles.clauseItemRow}>
      <View style={styles.bullet} />
      <Text style={styles.clauseItemText}>{text}</Text>
    </View>
  );

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t("agreement.title")}</Text>

        <Text style={styles.paragraph}>
          بقبولك هذا البند، فإنك تقرّ بأن منصة سوق العقار الموحد (عقاري) هي القناة الوحيدة المعتمدة للتواصل
          وإتمام أي صفقة بيع أو إيجار بين المستخدمين المسجَّلين عليها.
        </Text>

        <View style={styles.clauseBox}>
          <Text style={styles.clauseTitle}>{t("agreement.summaryTitle")}</Text>
          <ClauseItem text="جميع التواصلات بين البائع والمشتري تتم حصريًا عبر المحادثة الداخلية للمنصة." />
          <ClauseItem text="لا يجوز مشاركة أرقام الهاتف أو البريد الإلكتروني أو أي وسيلة تواصل خارجية داخل المحادثة." />
          <ClauseItem text="لا يجوز اقتراح إتمام الصفقة أو أي جزء منها خارج المنصة." />
          <ClauseItem text="في حال تم التعارف بين طرفين عبر المنصة، وأُتمت الصفقة بينهما خارج المنصة خلال 12 شهرًا من أول تواصل موثّق، تبقى عمولة المنصة مستحقة بالكامل." />
          <ClauseItem text="تحتفظ المنصة بسجل إثبات (تاريخ ووقت كل تفاعل) يُستخدم عند أي نزاع متعلق بهذا البند." />
        </View>

        <Text style={styles.paragraph}>
          هذا ملخّص لأغراض العرض داخل التطبيق. النص القانوني الكامل والملزم متاح ضمن
          اتفاقية استخدام المنصة الرسمية.
        </Text>
      </ScrollView>

      <View style={styles.footer}>
        <PrimaryButton label={t("agreement.accept")} onPress={accept} loading={accepting} />
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, gap: spacing.md },
  title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  paragraph: { fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left", color: colors.onSurfaceVariant, lineHeight: 24 },
  clauseBox: {
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  clauseTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  clauseItemRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: 8, alignItems: "flex-start" },
  bullet: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.secondary, marginTop: 8 },
  clauseItemText: { flex: 1, fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left", color: colors.onSurface, lineHeight: 22 },
  footer: {
    padding: spacing.containerMargin,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceContainerHighest,
    backgroundColor: colors.surface,
  },
  });
}
