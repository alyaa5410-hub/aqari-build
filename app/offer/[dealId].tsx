import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, StyleSheet, ActivityIndicator, Pressable } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { PrimaryButton } from "../../src/components/PrimaryButton";
import { getDataService, InvalidStageTransitionError } from "../../src/lib/dataService";
import { formatPrice } from "../../src/lib/format";
import { notifyAlert, confirmAndRun } from "../../src/lib/dialogs";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { showPopup } from "../../src/lib/popups";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import type { Deal, Listing } from "../../src/lib/types";
import { humanErrorMessage } from "../../src/components/humanError";

/**
 * شاشة تقديم عرض رسمي — الانتقال إلى مرحلة "offer_submitted" (الطبقة 1).
 * هذا هو أول توثيق رسمي وملزم للنية الجادة للشراء، ويُسجَّل بالكامل في سجل
 * الإثبات (audit_log) عبر advanceDealStage.
 */
export default function OfferScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [deal, setDeal] = useState<Deal | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  // المؤشر + الخطأ: بدونهما كان أي فشل في جلب الصفقة/الإعلان يترك الشاشة
  // ترجع null إلى الأبد (شاشة فارغة) دون سبب ولا زر إعادة محاولة.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!dealId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const d = await svc.getDeal(dealId);
      if (d && d.buyerId !== svc.currentUserId) {
        // فحص تفويض جانب العميل — كان غائبًا تمامًا قبل هذا الإصلاح، ما يعني
        // أن البائع نفسه كان يقدر يفتح هذه الشاشة لصفقته الخاصة ويقدّم عرضًا
        // عليها. الفرض الملزم فعليًا مصدره RLS على الخادم (deals_update_participant
        // مع فحص الدور في fn_guard_deal_stage)، وهذا فقط يمنع فتح الشاشة أصلاً.
        notifyAlert(t("offer.notAllowedTitle"), t("offer.notAllowedMsg"));
        router.back();
        return;
      }
      setDeal(d);
      if (d) setListing(await svc.getListing(d.listingId));
    } catch {
      setLoadError(t("mylistings.genericError"));
    } finally {
      setLoading(false);
    }
  }, [dealId, svc, t, router]);

  useEffect(() => {
    load();
  }, [load]);

  // حفظ تقدم النموذج: مبلغ العرض يبقى على الجهاز إن خرج المستخدم وعاد
  // (مكالمة، انقطاع) بدل إعادة كتابته من الصفر. يُمسح بعد إرسال ناجح.
  const draftKey = dealId ? `aqari_offer_draft_${dealId}` : null;
  useEffect(() => {
    if (!draftKey) return;
    AsyncStorage.getItem(draftKey).then((saved) => { if (saved) setAmount(saved); }).catch(() => {});
  }, [draftKey]);
  const changeAmount = (v: string) => {
    setAmount(v);
    if (draftKey) AsyncStorage.setItem(draftKey, v).catch(() => {});
  };

  const submit = () => {
    if (!deal || !listing || submitting) return;
    const numeric = Number(amount.replace(/[^\d.]/g, ""));
    if (!numeric || numeric <= 0) {
      notifyAlert(t("offer.invalidAmountTitle"), t("offer.invalidAmountMsg"));
      return;
    }
    confirmAndRun(
      t("ux.offerConfirmTitle"),
      t("ux.offerConfirmMsg", { amount: formatPrice(numeric, listing.currency), asking: formatPrice(listing.price, listing.currency) }),
      t("offer.submitButton"),
      () => void doSubmit(numeric)
    );
  };

  const doSubmit = async (numeric: number) => {
    if (!deal || !listing) return;
    setSubmitting(true);
    try {
      await svc.advanceDealStage(deal.id, "offer_submitted", numeric);
      if (draftKey) AsyncStorage.removeItem(draftKey).catch(() => {});
      // نافذة منبثقة كبيرة وسط الشاشة في مكان التنبيه الصغير — إشعار «العرض
      // وصل» الذي طلبه المستخدم، يظهر فورًا هنا وللمعلن عبر LivePopupHost.
      showPopup({
        title: t("offer.popupTitle"),
        body: t("offer.popupBody", { price: formatPrice(numeric, listing.currency) }),
        ctaLabel: t("offer.popupCta"),
        onCta: () => router.back(),
      });
      router.back();
    } catch (e) {
      if (e instanceof InvalidStageTransitionError) {
        notifyAlert(t("common.opFail", { action: t("offer.submitButton") }), humanErrorMessage(e, t));
      } else {
        notifyAlert(t("common.opFail", { action: t("offer.submitButton") }), t("offer.submitFailMsg"));
      }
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

  if (loadError) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>{loadError}</Text>
        <Pressable style={styles.retryButton} onPress={load}>
          <Text style={styles.retryButtonText}>{t("profile.tryAgain")}</Text>
        </Pressable>
      </View>
    );
  }

  if (!deal || !listing) {
    // الصفقة/الإعلان غير موجودين أو خارج الصلاحية: بدل إرجاع null (شاشة
    // بيضاء تحت شريط عنوان) نعرض سببًا وزر رجوع صريح.
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>{t("deal.notFound")}</Text>
        <Pressable style={styles.retryButton} onPress={() => router.back()}>
          <Text style={styles.retryButtonText}>{t("common.back")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.content}>
        <Text style={styles.title}>{t("offer.title")}</Text>
        <Text style={styles.subtitle}>{listing.title}</Text>
        <Text style={styles.askingPrice}>{t("offer.askingPrice", { price: formatPrice(listing.price, listing.currency) })}</Text>

        <Text style={styles.label}>{t("offer.amountLabel")}</Text>
        <TextInput
          value={amount}
          onChangeText={changeAmount}
          keyboardType="numeric"
          placeholder={t("offer.amountPlaceholder")}
          placeholderTextColor={colors.outline}
          style={styles.input}
          textAlign={isArabic ? "right" : "left"}
        />

        {(() => {
          const numeric = Number(amount.replace(/[^\d.]/g, ""));
          return numeric > 0 && listing.price > 0 ? (
            <Text style={styles.vsAsking}>
              {t("ux.offerVsAsking", { amount: formatPrice(numeric, listing.currency), percent: Math.round((numeric / listing.price) * 100) })}
            </Text>
          ) : (
            <Text style={styles.vsAsking}>{t("ux.offerDraftSaved")}</Text>
          );
        })()}

        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{t("offer.noticeText")}</Text>
        </View>
      </View>

      <View style={styles.footer}>
        <PrimaryButton label={t("offer.submitButton")} onPress={submit} loading={submitting} />
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, justifyContent: "space-between" },
    centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg },
    errorText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center" },
    retryButton: {
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: colors.primary,
    },
    retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
    content: { padding: spacing.containerMargin, gap: spacing.sm },
    title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
    subtitle: { fontSize: typography.bodyLg.fontSize, textAlign: isArabic ? "right" : "left", color: colors.onSurfaceVariant },
    askingPrice: { fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left", color: colors.secondary, marginBottom: spacing.md },
    label: { fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left", color: colors.onSurface, fontWeight: "600" },
    input: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.md,
      padding: spacing.md,
      fontSize: typography.bodyLg.fontSize,
      color: colors.onSurface,
      backgroundColor: colors.surfaceContainerLowest,
    },
    vsAsking: { fontSize: 13, fontWeight: "700", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
  noticeBox: { backgroundColor: colors.surfaceContainerLow, borderRadius: radius.DEFAULT, padding: spacing.sm, marginTop: spacing.md },
    noticeText: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
    footer: { padding: spacing.containerMargin, borderTopWidth: 1, borderTopColor: colors.surfaceContainerHighest },
  });
}
