import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { PrimaryButton } from "../../src/components/PrimaryButton";
import { getDataService } from "../../src/lib/dataService";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { notifyAlert } from "../../src/lib/dialogs";
import type { Deal } from "../../src/lib/types";
import { humanErrorMessage } from "../../src/components/humanError";

/**
 * تقييم محامٍ بعد صفقة موثّقة فعلية — كل شروط الأهلية مفروضة خادميًا
 * (fn_guard_lawyer_review في lawyer_services.sql): الصفقة بلغت deposit_paid على
 * الأقل، والمُقيِّم طرف فعلي، والمحامي هو المُعيَّن المقبول لهذه الصفقة تحديدًا،
 * وتقييم واحد لكل (محامٍ، صفقة) — لا تقييمات وهمية ولا ازدواج مع تقييم المكتب.
 */
export default function ReviewLawyerScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [deal, setDeal] = useState<Deal | null>(null);
  const [lawyerId, setLawyerId] = useState<string | null>(null);
  const [lawyerName, setLawyerName] = useState<string>("");
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!dealId) { setLoadError(t("common.loadError")); setLoading(false); return; }
    svc.getDeal(dealId).then(async (d) => {
      if (!d) {
        setLoading(false);
        return;
      }
      // حماية الدور: المُقيِّم يجب أن يكون طرفًا في الصفقة (المشتري غالبًا).
      if (svc.currentUserId !== d.buyerId && svc.currentUserId !== d.sellerId) {
        notifyAlert(t("lawyerreview.unauthorizedTitle"), t("lawyerreview.unauthorizedMsg")); setLoadError(t("lawyerreview.unauthorizedMsg"));
        setLoading(false);
        return;
      }
      const existing = await svc.getLawyerReviewForDeal(d.id);
      if (existing) {
        notifyAlert(t("lawyerreview.alreadyTitle"), t("lawyerreview.alreadyMsg")); setLoadError(t("lawyerreview.alreadyMsg"));
        setLoading(false);
        return;
      }
      const assigned = await svc.getAssignedLawyerForDeal(d.id);
      if (!assigned) {
        notifyAlert(t("lawyerreview.noLawyerTitle"), t("lawyerreview.noLawyerMsg")); setLoadError(t("lawyerreview.noLawyerMsg"));
        setLoading(false);
        return;
      }
      const profile = await svc.getProfile(assigned.lawyerId);
      setLawyerId(assigned.lawyerId);
      setLawyerName(profile?.fullName ?? t("lawyerreview.lawyerFallback"));
      setDeal(d);
      setLoading(false);
    }).catch(() => { setLoadError(t("common.loadError")); setLoading(false); });
  }, [dealId]);

  const submit = async () => {
    if (rating < 1) { notifyAlert(t("review.pickRating"), t("review.pickRating")); return; }
    if (!deal || !lawyerId) return;
    setSubmitting(true);
    try {
      await svc.submitLawyerReview({
        lawyerId,
        dealId: deal.id,
        reviewerId: svc.currentUserId,
        rating: rating as 1 | 2 | 3 | 4 | 5,
        comment: comment.trim(),
      });
      notifyAlert(t("common.opDone", { action: t("lawyerreview.submitButton") }), t("lawyerreview.successMsg"));
      router.push(`/lawyer/${lawyerId}`);
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("lawyerreview.submitButton") }), humanErrorMessage(e, t, t("lawyerreview.submitFailMsg")));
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

  if (!deal || !lawyerId) {
    return (
      <View style={styles.centered}>
        <Ionicons name="cloud-offline-outline" size={32} color={colors.onSurfaceVariant} />
        <Text style={styles.subtitle}>{loadError ?? t("common.loadError")}</Text>
        <PrimaryButton label={t("common.back")} onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.content}>
        <Text style={styles.title}>{t("lawyerreview.title")}</Text>
        <Text style={styles.subtitle}>{lawyerName}</Text>

        <View style={styles.starsRow}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable key={n} onPress={() => setRating(n)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${n}/5`} accessibilityState={{ selected: rating === n }} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name={n <= rating ? "star" : "star-outline"} size={36} color={colors.secondary} />
            </Pressable>
          ))}
        </View>

        <TextInput
          value={comment}
          onChangeText={setComment}
          placeholder={t("lawyerreview.commentPlaceholder")}
          placeholderTextColor={colors.outline}
          style={styles.textArea}
          textAlign={isArabic ? "right" : "left"}
          multiline
          maxLength={1000}
          numberOfLines={4}
        />
      </View>

      <View style={styles.footer}>
        <PrimaryButton label={t("lawyerreview.submitButton")} onPress={submit} loading={submitting} />
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, justifyContent: "space-between" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background, gap: spacing.md, padding: spacing.lg },
  content: { padding: spacing.containerMargin, gap: spacing.sm },
  title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  subtitle: { fontSize: typography.bodyLg.fontSize, textAlign: isArabic ? "right" : "left", color: colors.onSurfaceVariant },
  starsRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, justifyContent: "center", marginVertical: spacing.lg },
  textArea: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerLowest,
    minHeight: 90,
    textAlignVertical: "top",
  },
  footer: { padding: spacing.containerMargin, borderTopWidth: 1, borderTopColor: colors.surfaceContainerHighest },
  });
}