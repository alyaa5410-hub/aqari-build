import React, { useEffect, useMemo, useState, useCallback } from "react";
import { View, Text, StyleSheet, Pressable, ScrollView, RefreshControl } from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { getDataService } from "../src/lib/dataService";
import { currencyFullName } from "../src/lib/format";
import { useT } from "../src/lib/i18n";
import { SkeletonList } from "../src/components/ui";
import { useAppLanguage, useIsArabic } from "../src/lib/language";
import type { Deal, Listing } from "../src/lib/types";
import { subscribeToUserDeals } from "../src/lib/realtime";

const STAGE_LABELS: Record<Deal["stage"], string> = {
  browsing: "deals.stage.browsing",
  interested: "deals.stage.interested",
  viewing_requested: "deals.stage.viewingRequested",
  offer_submitted: "deals.stage.offerSubmitted",
  offer_rejected: "deals.stage.offerRejected",
  offer_accepted: "deals.stage.offerAccepted",
  deposit_paid: "deals.stage.depositPaid",
  contract_generated: "deals.stage.contractGenerated",
  cancelled: "deals.stage.cancelled",
};

const ESCROW_LABELS: Record<NonNullable<Deal["escrowStatus"]>, string> = {
  none: "deals.escrow.none",
  hold: "deals.escrow.hold",
  disbursed: "deals.escrow.disbursed",
};

const CLOSED_REASON_KEY: Record<NonNullable<Listing["closedReason"]>, string> = {
  sold: "admin.reasonSold",
  admin: "admin.reasonAdmin",
  owner: "admin.reasonOwner",
  moderation: "admin.reasonModeration",
  archived: "admin.reasonArchived",
};

export default function DealsScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const [lang] = useAppLanguage();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const svc = getDataService();
  const [deals, setDeals] = useState<{ deal: Deal; listing: Listing | null }[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async (asRefresh = false) => {
    if (asRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const userDeals = await svc.listDealsForUser(svc.currentUserId);
      const withListings = await Promise.all(
        userDeals.map(async (deal) => {
          try {
            return { deal, listing: await svc.getListing(deal.listingId) };
          } catch {
            // فشل جلب بيانات الإعلان لصفقةٍ واحدة لا يفرغ القائمة كلها —
            // كان الخطأ في أي عنصر يمحو الكل (لا يظهر العرض رغم وجوده).
            return { deal, listing: null };
          }
        })
      );
      setDeals(withListings);
      setLoadError(null);
    } catch {
      // خطأ عابر (شبكة) — نبقي آخر قائمة معروفة بدل مسحها إلى الفارغة،
      // ونعرض تنبيهًا مع إعادة محاولة بدل الشاشة الفارغة الصامتة.
      setLoadError(t("mylistings.genericError"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [svc, t]);


  // لحظي (المرحلة 4أ): أي تغيّر في صفقاتي (عرض/قبول/مرحلة) يعيد تحميل
  // القائمة فورًا وأنا عليها، بدل انتظار إعادة التركيز أو السحب اليدوي.
  useEffect(() => {
    if (!svc.currentUserId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeToUserDeals(svc.currentUserId, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => load(true), 300);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [load, svc.currentUserId]);

  // إعادة التحميل كلما عاد المستخدم إلى تبويب «صفقاتي» (بعد استقبال عرض
  // أو تبديل حساب) — كانت القائمة تُحمل مرة واحدة عند فتح الشاشة فقط،
  // فيبدو العرض الجديد وكأنه «لم يصل».
  useFocusEffect(
    useCallback(() => {
      load();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load])
  );

  return (
    <View style={styles.screen}>
      <Text style={styles.header}>{t("profile.myDeals")}</Text>
      <ScrollView
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
        contentContainerStyle={styles.list}
      >
        {loading ? (
          <SkeletonList rows={2} />
        ) : loadError && deals.length === 0 ? (
          <View style={styles.errorBox}>
            <Ionicons name="cloud-offline-outline" size={28} color={colors.onSurfaceVariant} />
            <Text style={styles.empty}>{loadError}</Text>
            <Pressable style={styles.retryButton} onPress={() => load()}>
              <Text style={styles.retryButtonText}>{t("profile.tryAgain")}</Text>
            </Pressable>
          </View>
        ) : (<>
          {loadError ? (
            <View style={styles.errorBox}>
              <Text style={styles.empty}>{loadError}</Text>
              <Pressable style={styles.retryButton} onPress={() => load()} accessibilityRole="button">
                <Text style={styles.retryButtonText}>{t("profile.tryAgain")}</Text>
              </Pressable>
            </View>
          ) : null}
          {deals.length === 0 ? (
          <View style={styles.errorBox}>
            <Ionicons name="briefcase-outline" size={40} color={colors.outlineVariant} />
            <Text style={styles.emptyTitle}>{t("deals.empty")}</Text>
            <Text style={styles.emptyHint}>{t("ux.dealsEmptyHint")}</Text>
            <Pressable style={styles.retryButton} onPress={() => router.push("/(tabs)")}>
              <Text style={styles.retryButtonText}>{t("ux.browseProperties")}</Text>
            </Pressable>
          </View>
        ) : (
          deals.map(({ deal, listing }) => (
            <Pressable key={deal.id} style={styles.card} onPress={() => router.push(`/deal/${deal.id}`)} accessibilityRole="button" accessibilityLabel={listing?.title || t("deals.propertyFallback")}>
              <View style={styles.cardTop}>
                <Text style={styles.listingTitle}>{listing?.title || t("deals.propertyFallback")}</Text>
                {deal.escrowStatus && deal.escrowStatus !== "none" && (
                  <View style={[styles.badge, deal.escrowStatus === "disbursed" ? styles.badgeDone : styles.badgeHold]}>
                    <Ionicons name="briefcase" size={12} color={colors.onSecondary} />
                    <Text style={styles.badgeText}>{t(ESCROW_LABELS[deal.escrowStatus])}</Text>
                  </View>
                )}
              </View>
              <Text style={styles.stage}>{t("deals.stageLabel", { stage: t(STAGE_LABELS[deal.stage]) })}</Text>
              {listing?.status === "closed" && (
                <View style={styles.closedPill}>
                  <Ionicons name="lock-closed-outline" size={12} color={colors.onSurfaceVariant} />
                  <Text style={styles.closedPillText}>
                    {t("deals.listingClosed", { reason: t(CLOSED_REASON_KEY[listing.closedReason ?? "sold"]) })}
                  </Text>
                </View>
              )}
              {deal.offerAmount != null && (
                <Text style={styles.amount}>
                  {`${deal.offerAmount.toLocaleString("en-US")} ${currencyFullName(listing?.currency ?? "USD", lang)}`}
                </Text>
              )}
            </Pressable>
          )))}
          </>)}
      </ScrollView>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56, paddingHorizontal: spacing.containerMargin, gap: spacing.lg },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  list: { gap: spacing.md, paddingBottom: spacing.xl },
  empty: { color: colors.onSurfaceVariant, textAlign: "center", marginTop: 32, fontSize: typography.bodyMd.fontSize },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    padding: spacing.md,
    gap: spacing.xs,
  },
  cardTop: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "center" },
  listingTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSurface, flex: 1, textAlign: isArabic ? "right" : "left" },
  badge: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4, borderRadius: radius.full, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  badgeHold: { backgroundColor: colors.secondary },
  badgeDone: { backgroundColor: colors.primary },
  badgeText: { color: colors.onSecondary, fontSize: 12, fontWeight: "700" },
  stage: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  closedPill: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4, alignSelf: isArabic ? "flex-end" : "flex-start", backgroundColor: colors.surfaceContainerHighest, borderRadius: radius.full, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  closedPillText: { fontSize: 12, fontWeight: "700", color: colors.onSurfaceVariant },
  amount: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
  errorBox: { alignItems: "center", gap: spacing.sm, marginTop: 32 },
  emptyTitle: { color: colors.onSurface, fontWeight: "700", fontSize: typography.bodyLg.fontSize, textAlign: "center" },
  emptyHint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: "center", lineHeight: 20, paddingHorizontal: spacing.md },
  retryButton: {
    minHeight: 48, justifyContent: "center", alignItems: "center", backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  retryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  });
}