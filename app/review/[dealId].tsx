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
import type { Deal, Listing } from "../../src/lib/types";
import { humanErrorMessage } from "../../src/components/humanError";

/**
 * تقييم مكتب بعد إتمام صفقة فعلية — كل شروط الأهلية مفروضة خادميًا
 * (fn_guard_office_review: تقدّم الصفقة ≥ deposit_paid، تطابق المكتب مع
 * الإعلان، مشاركة المُقيِّم الفعلية، منع الازدواج). هذه الشاشة كانت الجزء
 * الوحيد الناقص لتفعيل ميزة "تقييمات موثوقة" المذكورة في types.ts وschema.sql
 * منذ البداية دون أي واجهة تستخدمها.
 */
export default function ReviewOfficeScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [deal, setDeal] = useState<Deal | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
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
      // حماية الدور: المُقيِّم يجب أن يكون طرفًا في الصفقة (المشتري غالبًا),
      // ولا يسمح لصاحب المكتب بتقييم مكتبه (تقابلها شروط
      // fn_guard_office_review خادميًا: not_a_deal_participant + self_review_forbidden).
      if (svc.currentUserId !== d.buyerId && svc.currentUserId !== d.sellerId) {
        notifyAlert(t("review.unauthorizedTitle"), t("review.unauthorizedMsg")); setLoadError(t("review.unauthorizedMsg"));
        setLoading(false);
        return;
      }
      const l = await svc.getListing(d.listingId);
      const existingReview = await svc.getOfficeReviewForDeal(d.id);
      if (existingReview) {
        notifyAlert(t("review.alreadyTitle"), t("review.alreadyMsg")); setLoadError(t("review.alreadyMsg"));
        setLoading(false);
        return;
      }
      if (!l?.officeId) {
        notifyAlert(t("review.noOfficeTitle"), t("review.noOfficeMsg")); setLoadError(t("review.noOfficeMsg"));
        setLoading(false);
        return;
      }
      const office = await svc.getOffice(l.officeId);
      if (office && office.ownerId === svc.currentUserId) {
        notifyAlert(t("review.unauthorizedTitle"), t("review.selfReviewMsg")); setLoadError(t("review.selfReviewMsg"));
        setLoading(false);
        return;
      }
      setDeal(d);
      setListing(l);
      setLoading(false);
    }).catch(() => { setLoadError(t("common.loadError")); setLoading(false); });
  }, [dealId]);

  const submit = async () => {
    if (rating < 1) { notifyAlert(t("review.pickRating"), t("review.pickRating")); return; }
    if (!deal || !listing?.officeId) return;
    setSubmitting(true);
    try {
      await svc.submitOfficeReview({
        officeId: listing.officeId,
        dealId: deal.id,
        reviewerId: svc.currentUserId,
        rating: rating as 1 | 2 | 3 | 4 | 5,
        comment: comment.trim(),
      });
      notifyAlert(t("common.opDone", { action: t("review.submitButton") }), t("review.successMsg"));
      router.push(`/office/${listing.officeId}`);
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("review.submitButton") }), humanErrorMessage(e, t, t("review.submitFailMsg")));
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

  if (!deal || !listing) {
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
        <Text style={styles.title}>{t("review.title")}</Text>
        <Text style={styles.subtitle}>{listing.title}</Text>

        <View style={styles.starsRow}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable key={n} onPress={() => setRating(n)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${n}/5`} accessibilityState={{ selected: rating === n }} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
              <Ionicons
                name={n <= rating ? "star" : "star-outline"}
                size={36}
                color={colors.secondary}
              />
            </Pressable>
          ))}
        </View>

        <TextInput
          value={comment}
          onChangeText={setComment}
          placeholder={t("review.commentPlaceholder")}
          placeholderTextColor={colors.outline}
          style={styles.textArea}
          textAlign={isArabic ? "right" : "left"}
          multiline
          maxLength={1000}
          numberOfLines={4}
        />
      </View>

      <View style={styles.footer}>
        <PrimaryButton label={t("review.submitButton")} onPress={submit} loading={submitting} />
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
