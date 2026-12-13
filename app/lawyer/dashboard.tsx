import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ForwardChevron, ScreenState } from "../../src/components/ui";
import { View, Text, FlatList, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getDataService } from "../../src/lib/dataService";
import { formatPrice } from "../../src/lib/format";
import { confirmAndRun, notifyAlert } from "../../src/lib/dialogs";
import type { Deal, LawyerAssignment, Listing, PropertyVerification } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

/**
 * لوحة المحامي — قسمان:
 *  1) طلبات التعيين (lawyer_assignments status = pending): يعتمد أو يرفض؛
 *     رفضُه يحرر الصفقة لإعادة تعيين محامٍ آخر (uq_lawyer_assignment_active).
 *  2) صفقاته المُسنَدة المعتمدة (accepted): تفتح التفاصيل وزر توثيق المستندات؛
 *     الصفقات الموثَّقة تبقى في اللوحة لإثبات الدور والاطلاع على مرجع العقد.
 */
const STAGE_KEYS: Record<string, string> = {
  browsing: "deals.stage.browsing", interested: "deals.stage.interested",
  viewing_requested: "deals.stage.viewingRequested", offer_submitted: "deals.stage.offerSubmitted",
  offer_rejected: "deals.stage.offerRejected", offer_accepted: "deals.stage.offerAccepted",
  deposit_paid: "deals.stage.depositPaid", contract_generated: "deals.stage.contractGenerated",
  cancelled: "deals.stage.cancelled",
};

export default function LawyerDashboardScreen() {
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [rows, setRows] = useState<
    { deal: Deal; listing: Listing | null; verification: PropertyVerification | null; assignment: LawyerAssignment | null }[]
  >([]);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [premiumActive, setPremiumActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  // setLoading(false) في السطر الأخير كان غير قابل للوصول عند فشل أي استعلام
  // (الشاشة تدور إلى الأبد). الآن الإمساك دائم عبر finally، مع خطأ + إعادة محاولة.
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [assignments, deals] = await Promise.all([
        svc.listPendingLawyerAssignments(svc.currentUserId),
        svc.listDealsAssignedToLawyer(svc.currentUserId),
      ]);
      svc
        .getProfile(svc.currentUserId)
        .then((p) =>
          setPremiumActive(
            Boolean(p?.isPremium && p?.premiumUntil && new Date(p.premiumUntil).getTime() > Date.now())
          )
        )
        .catch(() => {});
      const [pendingRows, activeRows] = await Promise.all([
        Promise.all(
          assignments.map(async (a) => {
            const deal = await svc.getDeal(a.dealId);
            return deal
              ? {
                  deal,
                  listing: await svc.getListing(deal.listingId),
                  verification: await svc.getLatestPropertyVerification(deal.listingId),
                  assignment: a,
                }
              : null;
          })
        ),
        Promise.all(
          deals.map(async (d) => ({
            deal: d,
            listing: await svc.getListing(d.listingId),
            verification: await svc.getLatestPropertyVerification(d.listingId),
            assignment: null,
          }))
        ),
      ]);
      setRows([...pendingRows.filter(Boolean), ...activeRows] as typeof rows);
      setPendingRequests(assignments.length);
    } catch {
      setLoadError(t("mylistings.genericError"));
    } finally {
      setLoading(false);
    }
  }, [svc, t]);

  useEffect(() => {
    load();
  }, [load]);

  const decide = async (assignmentId: string, decision: "accepted" | "rejected") => {
    if (decidingId) return;
    setDecidingId(assignmentId);
    const action = decision === "accepted" ? t("lawyerdash.accept") : t("lawyerdash.reject");
    try {
      await svc.respondToLawyerAssignment(assignmentId, decision);
      notifyAlert(t("common.opDone", { action }), t("lawyerdash.updated"));
      load();
    } catch (e) {
      notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("profile.tryAgain")));
    } finally {
      setDecidingId(null);
    }
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ScreenState loading title={t("common.loading")} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.centered}>
        <ScreenState icon="cloud-offline-outline" title={loadError} actionLabel={t("profile.tryAgain")} onAction={load} />
      </View>
    );
  }

  if (rows.length === 0) {
    return (
      <View style={styles.centered}>
        <ScreenState icon="briefcase-outline" title={t("lawyerdash.empty")} actionLabel={t("profile.tryAgain")} onAction={load} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={({ deal, assignment }) => (assignment ? `${deal.id}_${assignment.id}` : deal.id)}
      ListHeaderComponent={
        <>
          {premiumActive ? (
            <View style={styles.premiumBanner}>
              <Ionicons name="diamond" size={16} color={colors.onPrimary} />
              <Text style={styles.premiumBannerText}>{t("lawyerdash.premiumBanner")}</Text>
            </View>
          ) : null}
          {pendingRequests > 0 ? (
            <View style={styles.headerNote}>
              <Ionicons name="notifications-outline" size={16} color={colors.secondary} />
              <Text style={styles.headerNoteText}>
                {t("lawyerdash.pendingNote", { count: pendingRequests })}
              </Text>
            </View>
          ) : null}
        </>
      }
      renderItem={({ item }) => {
        if (item.assignment) {
          // طلب تعيين بانتظار القبول/الرفض.
          return (
            <View style={styles.row}>
              <Ionicons name="help-circle-outline" size={22} color={colors.secondary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.listingTitle} numberOfLines={1}>
                  {item.listing?.title ?? t("lawyerdash.listingDeleted")}
                </Text>
                {item.listing && <Text style={styles.price}>{formatPrice(item.listing.price, item.listing.currency)}</Text>}
                <Text style={styles.stage}>{t("lawyerdash.stage", { stage: t(STAGE_KEYS[item.deal.stage] ?? item.deal.stage) })}</Text>
                <Text style={styles.status}>{t("lawyerdash.pendingAssignment", { fee: item.assignment.feePercent })}</Text>
              </View>
              <View style={styles.actions}>
                <Pressable style={[styles.respondButton, styles.acceptButton, decidingId != null && { opacity: 0.5 }]} disabled={decidingId != null} onPress={() => decide(item.assignment!.id, "accepted")}>
                  <Text style={styles.respondButtonText}>{t("lawyerdash.accept")}</Text>
                </Pressable>
                <Pressable
                  disabled={decidingId != null}
                  style={[styles.respondButton, styles.rejectButton, decidingId != null && { opacity: 0.5 }]}
                  onPress={() =>
                    confirmAndRun(t("lawyerdash.rejectTitle"), t("lawyerdash.rejectMessage"), t("lawyerdash.reject"), () =>
                      decide(item.assignment!.id, "rejected")
                    )
                  }
                >
                  <Text style={styles.respondButtonText}>{t("lawyerdash.reject")}</Text>
                </Pressable>
              </View>
            </View>
          );
        }
        const needsVerification = !item.verification || item.verification.status !== "verified";
        return (
          <View style={styles.row}>
            <ForwardChevron size={18} color={colors.onSurfaceVariant} />
            <View style={{ flex: 1 }}>
              <Text style={styles.listingTitle} numberOfLines={1}>
                {item.listing?.title ?? t("lawyerdash.listingDeleted")}
              </Text>
              {item.listing && <Text style={styles.price}>{formatPrice(item.listing.price, item.listing.currency)}</Text>}
              <Text style={styles.stage}>{t("lawyerdash.stage", { stage: t(STAGE_KEYS[item.deal.stage] ?? item.deal.stage) })}</Text>
              <Text style={styles.status}>
                {needsVerification
                  ? item.verification?.status === "rejected"
                    ? t("lawyerdash.statusRejected")
                    : t("lawyerdash.statusPendingVerify")
                  : t("lawyerdash.statusVerified")}
              </Text>
            </View>
            {needsVerification ? (
              <Pressable style={styles.verifyButton} onPress={() => router.push(`/lawyer/verify/${item.deal.id}`)} accessibilityRole="button">
                <Text style={styles.verifyButtonText}>{t("lawyerdash.verifyButton")}</Text>
              </Pressable>
            ) : (
              <Pressable style={styles.verifyButton} onPress={() => router.push(`/deal/${item.deal.id}`)} accessibilityRole="button">
                <Text style={styles.verifyButtonText}>{t("followup.openDealScreen")}</Text>
              </Pressable>
            )}
          </View>
        );
      }}
    />
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background, gap: spacing.sm, padding: spacing.lg },
  content: { padding: spacing.containerMargin, gap: spacing.sm },
  headerNote: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.secondary,
    backgroundColor: colors.surfaceContainerLowest,
  },
  headerNoteText: { flex: 1, textAlign: isArabic ? "right" : "left", fontSize: 13, color: colors.onSurfaceVariant },
  premiumBanner: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.secondary,
  },
  premiumBannerText: { flex: 1, textAlign: isArabic ? "right" : "left", fontSize: 13, color: colors.onPrimary, fontWeight: "700" },
  row: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
  },
  listingTitle: { fontSize: typography.bodyLg.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  price: { fontSize: 13, color: colors.secondary, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  stage: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  status: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  actions: { gap: spacing.xs },
  respondButton: { borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, minHeight: 44, justifyContent: "center" },
  acceptButton: { backgroundColor: colors.secondary },
  rejectButton: { backgroundColor: colors.error ?? "#B3261E" },
  respondButtonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13, textAlign: "center" },
  verifyButton: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  verifyButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: 13 },
  emptyText: { textAlign: "center", color: colors.onSurfaceVariant },
  retryButton: {
    minHeight: 48, justifyContent: "center", alignItems: "center", marginTop: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.secondary,
  },
  retryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: 13 },
  });
}