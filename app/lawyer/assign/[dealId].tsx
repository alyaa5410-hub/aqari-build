import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, FlatList, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../../src/theme/tokens";
import { PrimaryButton } from "../../../src/components/PrimaryButton";
import { getDataService } from "../../../src/lib/dataService";
import { notifyAlert } from "../../../src/lib/dialogs";
import { PLATFORM_FEES_FALLBACK } from "../../../src/lib/freeLimits";
import type { Deal, LawFirm, PlatformFees, Profile } from "../../../src/lib/types";
import { useT } from "../../../src/lib/i18n";
import { useIsArabic } from "../../../src/lib/language";
import { humanErrorMessage } from "../../../src/components/humanError";

/**
 * تعيين محامٍ لتوثيق مستندات ملكية العقار قبل الانتقال لمرحلة "دفع العربون"
 * (يفرض الخادم هذا الشرط فعليًا — fn_guard_deal_stage). كانت هذه الشاشة
 * غائبة تمامًا، ما يجعل الصفقة عالقة عند "قبول العرض" للأبد بلا أي وسيلة
 * للمتابعة.
 */
export default function AssignLawyerScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [deal, setDeal] = useState<Deal | null>(null);
  const [lawyers, setLawyers] = useState<Profile[]>([]);
  const [firms, setFirms] = useState<LawFirm[]>([]);
  const [selectedLawyerId, setSelectedLawyerId] = useState<string | null>(null);
  const [feePercent, setFeePercent] = useState("1");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [priorRejected, setPriorRejected] = useState(false);
  const [priorExpired, setPriorExpired] = useState(false);
  // سقف الأتعاب ومهلة الردّ يأتيان من platform_fee_config (مرجع القاعدة)،
  // ونحتفظ بالقيم الاحتياطية فقط إن تعذّرت قراءته.
  const [fees, setFees] = useState<PlatformFees>({ ...PLATFORM_FEES_FALLBACK });
  const feeCap = fees.lawyerFeeCapPercent;

  useEffect(() => {
    if (!dealId) {
      setLoading(false);
      return;
    }
    // كل فروع الخروج هنا تستدعي router.back() ولم يكن أي منها يصفّر loading،
    // فالدخول عبر رابط مباشر (بلا history) يترك الدوّارة إلى الأبد.
    Promise.all([
      svc.getDeal(dealId),
      svc.listLawyers(),
      svc.getLawyerAssignment(dealId),
      svc.listLawFirms(),
      svc.getPlatformFees(),
    ])
      .then(async ([d, ls, existing, frms, fees]) => {
        setFees(fees);
        // مهلة ردّ منتهية = مخرج إعادة تعيين، لا جمود: ننهي التعيين
        // المنتهي خادميًا ثم نكمل لاختيار محامٍ جديد.
        if (existing?.status === "pending" && existing.expiresAt && new Date(existing.expiresAt).getTime() <= Date.now()) {
          await svc.expireLawyerAssignment(dealId).catch(() => 0);
          existing = { ...existing, status: "expired" as const };
          setPriorExpired(true);
        }
        // إعادة تعيين بعد رفض سابق مشروعة؛ أما التعيين النشط (بانتظار القبول
        // أو المقبول) فيمنع تعيينًا ثانيًا — يقابلها uq_lawyer_assignment_active.
        if (existing && (existing.status === "pending" || existing.status === "accepted")) {
          notifyAlert(t("lawyerassign.alreadyAssignedTitle"), t("lawyerassign.alreadyAssignedMsg"));
          setLoading(false);
          router.back();
          return;
        }
        if (!d) {
          notifyAlert(t("profile.error"), t("lawyerassign.dealNotFound"));
          setLoading(false);
          router.back();
          return;
        }
        // حماية الدور: تعيين المحامي مشروع لطرفي الصفقة فقط، وعند مرحلة قبول
        // العرض تحديدًا (تقابلها fn_guard_lawyer_assignment خادميًا).
        if (d.stage !== "offer_accepted") {
          notifyAlert(t("lawyerassign.stageNotAllowed"), t("lawyerassign.stageNotAllowedMsg"));
          setLoading(false);
          router.back();
          return;
        }
        if (svc.currentUserId !== d.buyerId && svc.currentUserId !== d.sellerId) {
          notifyAlert(t("lawyerassign.unauthorized"), t("lawyerassign.unauthorizedMsg"));
          setLoading(false);
          router.back();
          return;
        }
        setDeal(d);
        setLawyers(ls.filter((l) => l.id !== svc.currentUserId && l.id !== d.buyerId && l.id !== d.sellerId));
        setFirms(frms);
        setPriorRejected(Boolean(existing && existing.status === "rejected"));
      })
      .catch(() => {
        notifyAlert(t("common.opFail", { action: t("lawyerassign.assignButton") }), t("lawyerassign.assignFail"));
      })
      .finally(() => setLoading(false));
  }, [dealId]);

  const submit = async () => {
    if (!deal || !selectedLawyerId) return;
    const fee = Number(feePercent.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/٫/g, "."));
    if (!feePercent.trim()) { notifyAlert(t("lawyerassign.invalidFee"), t("lawyerassign.invalidFeeMsg")); return; }
    if (!Number.isFinite(fee) || fee < 0) {
      notifyAlert(t("lawyerassign.invalidFee"), t("lawyerassign.invalidFeeMsg"));
      return;
    }
    if (fee > feeCap) {
      notifyAlert(
        t("lawyerassign.invalidFee"),
        isArabic ? `أتعاب المحامي لا تتجاوز ${feeCap}% من ثمن الصفقة (سقف المنصة)` : `Lawyer fee must not exceed ${feeCap}% of the deal price (platform cap)`
      );
      return;
    }
    setSubmitting(true);
    try {
      await svc.assignLawyer(deal.id, selectedLawyerId, fee);
      notifyAlert(t("common.opDone", { action: t("lawyerassign.assignButton") }), t("lawyerassign.assignmentCreatedMsg"));
      router.back();
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("lawyerassign.assignButton") }), humanErrorMessage(e, t, t("lawyerassign.assignFail")));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <FlatList
        contentContainerStyle={styles.content}
        data={lawyers}
        keyExtractor={(l) => l.id}
        ListHeaderComponent={
          <View style={{ gap: spacing.sm, marginBottom: spacing.md }}>
            <Text style={styles.title}>{t("lawyerassign.title")}</Text>
            <Text style={styles.subtitle}>
              {priorExpired ? t("lawyerassign.subtitleExpired") : priorRejected ? t("lawyerassign.subtitleRejected") : t("lawyerassign.subtitle")}
            </Text>
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="person-remove-outline" size={28} color={colors.onSurfaceVariant} />
            <Text style={styles.emptyText}>{t("lawyerassign.empty")}</Text>
          </View>
        }
        renderItem={({ item }) => {
          const selected = selectedLawyerId === item.id;
          const firm = firms.find((f) => f.ownerId === item.id && f.status === "approved");
          return (
            <Pressable
              style={[styles.lawyerRow, selected && styles.lawyerRowSelected]}
              onPress={() => setSelectedLawyerId(item.id)}
              accessibilityRole="button"
              accessibilityLabel={item.fullName}
              accessibilityState={{ selected }}
            >
              <Ionicons
                name={selected ? "checkmark-circle" : "ellipse-outline"}
                size={20}
                color={selected ? colors.secondary : colors.outlineVariant}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.lawyerName}>{item.fullName}</Text>
                {firm ? (
                  <Text style={styles.lawyerFirm}>
                    <Ionicons name="business-outline" size={13} color={colors.secondary} /> {t("lawyerassign.firm", { name: firm.name })}
                  </Text>
                ) : null}
                <View style={styles.lawyerMetaRow}>
                  <Text style={styles.lawyerMeta}>{t("lawyerassign.trustScore", { score: item.trustScore })}</Text>
                  {Boolean(
                    item.isPremium && item.premiumUntil && new Date(item.premiumUntil).getTime() > Date.now()
                  ) && (
                    <View style={styles.premiumBadge}>
                      <Ionicons name="diamond" size={11} color={colors.onPrimary} />
                      <Text style={styles.premiumBadgeText}>{t("lawyers.premiumBadge")}</Text>
                    </View>
                  )}
                </View>
              </View>
            </Pressable>
          );
        }}
        ListFooterComponent={
          selectedLawyerId ? (
            <View style={{ marginTop: spacing.md }}>
              <Text style={styles.label}>{t("lawyerassign.feeLabel")}</Text>
              <TextInput
                value={feePercent}
                onChangeText={setFeePercent}
                keyboardType="numeric"
                style={styles.input}
                textAlign={isArabic ? "right" : "left"}
              />
              <Text style={styles.hint}>
                {isArabic ? `الحد الأقصى ${feeCap}% من ثمن الصفقة · مهلة ردّ المحامي ${fees.assignmentExpiryHours} ساعة` : `Maximum ${feeCap}% of the deal price · Lawyer response window ${fees.assignmentExpiryHours} hours`}
              </Text>
            </View>
          ) : null
        }
      />
      <View style={styles.footer}>
        <PrimaryButton
          label={t("lawyerassign.assignButton")}
          onPress={submit}
          loading={submitting}
          disabled={!selectedLawyerId}
        />
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, justifyContent: "space-between" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
  content: { padding: spacing.containerMargin },
  title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  subtitle: { fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left", color: colors.onSurfaceVariant, lineHeight: 22 },
  lawyerRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    marginBottom: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
  },
  lawyerRowSelected: { borderColor: colors.secondary, borderWidth: 2 },
  lawyerName: { fontSize: typography.bodyLg.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  lawyerFirm: { fontSize: 13, color: colors.secondary, textAlign: isArabic ? "right" : "left", marginTop: 2, fontWeight: "600" },
  lawyerMeta: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  lawyerMetaRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6, marginTop: 2 },
  premiumBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  premiumBadgeText: { fontSize: 10, fontWeight: "700", color: colors.onPrimary },
  label: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left", marginBottom: spacing.xs },
  hint: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: spacing.xs },
  input: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: typography.bodyLg.fontSize,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerLowest,
  },
  emptyBox: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  emptyText: { textAlign: "center", color: colors.onSurfaceVariant, paddingHorizontal: spacing.lg, lineHeight: 20 },
  footer: { padding: spacing.containerMargin, borderTopWidth: 1, borderTopColor: colors.surfaceContainerHighest },
  });
}
