import React, { useCallback, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet, Modal, FlatList, TouchableOpacity } from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, radius } from "../theme/tokens";
import { getDataService } from "../lib/dataService";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";
import { isActiveDeal } from "../lib/dealFollowup";
import { DealProgressBar } from "./DealProgressBar";
import { computeDealProgress } from "../lib/dealProgress";
import type { Deal, Listing, LawyerAssignment, PropertyVerification, PropertyDocument, DealWitness, FinancialTransaction, ContractSignature, DealCancellationRequest } from "../lib/types";

interface DealCardData {
  deal: Deal;
  listing: Listing | null;
  assignment: LawyerAssignment | null;
  verification: PropertyVerification | null;
  docs: PropertyDocument[];
  witnesses: DealWitness[];
  txns: FinancialTransaction[];
  signatures: ContractSignature[];
  cancelReq: DealCancellationRequest | null;
}

/**
 * «متابعة الصفقة» — بطاقة الرئيسية (AQ-028.A).
 * صفقة جارية واحدة ⇒ انتقال مباشر إليها؛ أكثر من واحدة ⇒ قائمة المتابعة.
 * تعتمد على listDealsForUser (RLS يعرض صفقات المستخدم فقط).
 */
export function FollowupCard() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = React.useMemo(() => createStyles(isArabic), [isArabic]);
  const [count, setCount] = useState<number | null>(null);
  const [cards, setCards] = useState<DealCardData[]>([]);
  const [dropdownVisible, setDropdownVisible] = useState(false);

  const loadDeals = useCallback(async () => {
    const svc = getDataService();
    try {
      const deals = await svc.listDealsForUser(svc.currentUserId);
      const mine = deals.filter(isActiveDeal);
      setCount(mine.length);
      const allDocs = await svc.myViewableDocuments().catch(() => [] as PropertyDocument[]);
      const enriched = await Promise.all(
        mine.map(async (deal): Promise<DealCardData> => {
          try {
            const [listing, assignment, verification, witnesses, txns, signatures, cancelReq] =
              await Promise.all([
                svc.getListing(deal.listingId).catch(() => null),
                svc.getLawyerAssignment(deal.id).catch(() => null),
                svc.getLatestPropertyVerification(deal.listingId).catch(() => null),
                svc.listDealWitnesses(deal.id).catch(() => []),
                svc.listTransactionsForDeal(deal.id).catch(() => []),
                svc.listContractSignatures(deal.id).catch(() => []),
                svc.getOpenCancellationRequest(deal.id).catch(() => null),
              ]);
            return {
              deal,
              listing,
              assignment,
              verification,
              docs: allDocs.filter((doc: any) => doc.listingId === deal.listingId),
              witnesses,
              txns,
              signatures,
              cancelReq,
            };
          } catch {
            return {
              deal,
              listing: null,
              assignment: null,
              verification: null,
              docs: allDocs.filter((doc: any) => doc.listingId === deal.listingId),
              witnesses: [],
              txns: [],
              signatures: [],
              cancelReq: null,
            };
          }
        })
      );
      setCards(enriched);
    } catch {
      setCount(0);
      setCards([]);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadDeals();
    }, [loadDeals])
  );

  const n = count ?? 0;

  // لا صفقة جارية ⇒ لا بطاقة إطلاقًا
  if (count == null || n === 0) return null;

  const title = t("followup.homeCardTitle");
  const sub =
    n === 1
      ? t("followup.homeCardOne")
      : t("followup.homeCardMany", { n });

  const goToGuide = (dealId?: string) => {
    setDropdownVisible(false);
    if (dealId) {
      router.push({ pathname: "/deal-guide", params: { dealId } } as any);
    } else {
      router.push("/deal-guide");
    }
  };

  const progressFor = (card: DealCardData) =>
    computeDealProgress({
      deal: card.deal,
      assignment: card.assignment,
      verification: card.verification,
      docs: card.docs,
      txns: card.txns,
      witnesses: card.witnesses,
      signatures: card.signatures,
      cancelReq: card.cancelReq,
    });

  const overallProgress = n === 1 && cards[0] ? progressFor(cards[0]) : null;

  const getDealLabel = (card: DealCardData) => {
    if (card.listing?.title) return card.listing.title;
    return card.deal.id.slice(0, 8).toUpperCase();
  };

  const getStepDesc = (card: DealCardData) => {
    const p = progressFor(card);
    if (!p.current) {
      if (p.status === "completed") return t("followup.doneAll");
      if (p.status === "cancelled") return t("deals.stage.cancelled");
      if (p.status === "blocked") return p.blockReasonKeys[0] ? t(p.blockReasonKeys[0]) : t("followup.actionUnavailable");
      return t("followup.doneAll");
    }
    return t(p.current.labelKey);
  };

  return (
    <>
      <View style={styles.card}>
        <View style={styles.header}>
          <Pressable style={styles.headerMain} onPress={() => goToGuide()} accessibilityRole="button" accessibilityLabel={`${title} — ${sub}`}>
          <View style={styles.iconWrap}>
            <Ionicons name="git-branch-outline" size={20} color={colors.onSecondary} />
          </View>
          <View style={styles.body}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.sub} numberOfLines={1}>{sub}</Text>
          </View>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{n}</Text>
          </View>
          </Pressable>
          <Pressable
            style={styles.chevronBtn}
            onPress={() => setDropdownVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={title}
            accessibilityState={{ expanded: dropdownVisible }}
            hitSlop={10}
          >
            <Ionicons name="chevron-down" size={16} color={colors.secondary} />
          </Pressable>
        </View>
        {overallProgress ? (
          <View style={styles.progressWrap}>
            <DealProgressBar progress={overallProgress} compact />
          </View>
        ) : null}
      </View>

      <Modal
        visible={dropdownVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDropdownVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDropdownVisible(false)} accessibilityRole="button" accessibilityLabel={t("drawer.close")} />
          <View style={styles.dropdown}>
            <View style={styles.dropdownHeader}>
              <Text style={styles.dropdownTitle}>{t("followup.homeCardTitle")}</Text>
              <View style={styles.dropdownHeaderSide}>
                <Text style={styles.dropdownCount}>{n}</Text>
                <Pressable style={styles.dropdownClose} onPress={() => setDropdownVisible(false)} accessibilityRole="button" accessibilityLabel={t("drawer.close")}>
                  <Ionicons name="close" size={20} color={colors.onSurfaceVariant} />
                </Pressable>
              </View>
            </View>
            <FlatList
              data={cards}
              keyExtractor={(item) => item.deal.id}
              renderItem={({ item }) => {
                const p = progressFor(item);
                return (
                  <TouchableOpacity
                    style={styles.dropdownItem}
                    onPress={() => goToGuide(item.deal.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`${getDealLabel(item)} — ${getStepDesc(item)}`}
                  >
                    <View style={styles.dropdownItemHeader}>
                      <Text style={styles.dropdownItemTitle} numberOfLines={1}>{getDealLabel(item)}</Text>
                      <Text style={styles.dropdownItemPercent}>{p.percent}%</Text>
                    </View>
                    <Text style={styles.dropdownItemStep} numberOfLines={2}>{getStepDesc(item)}</Text>
                    <View style={styles.dropdownProgressWrap}>
                      <DealProgressBar progress={p} compact />
                    </View>
                  </TouchableOpacity>
                );
              }}
              ItemSeparatorComponent={() => <View style={styles.separator} />}
            />
          </View>
        </View>
      </Modal>
    </>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.secondary,
      borderRadius: radius.lg,
      padding: spacing.sm,
      gap: spacing.xs,
    },
    header: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.sm,
    },
    headerMain: {
      flex: 1,
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.sm,
      minHeight: 48,
    },
    iconWrap: {
      width: 40,
      height: 40,
      borderRadius: radius.md,
      backgroundColor: colors.secondary,
      alignItems: "center",
      justifyContent: "center",
    },
    body: { flex: 1, gap: 2 },
    title: { fontSize: 14, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    sub: { fontSize: 11, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    badge: {
      minWidth: 22,
      height: 22,
      borderRadius: 11,
      paddingHorizontal: 6,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.secondaryContainer,
    },
    badgeText: { fontSize: 11, fontWeight: "800", color: colors.onSecondaryContainer },
    chevronBtn: {
      paddingHorizontal: 6,
      paddingVertical: 4,
      alignItems: "center",
      justifyContent: "center",
    },
    progressWrap: { paddingTop: spacing.xs },
    modalOverlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.4)",
      justifyContent: "flex-start",
      paddingHorizontal: spacing.containerMargin,
      paddingTop: 120,
    },
    dropdown: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      maxHeight: 420,
      overflow: "hidden",
    },
    dropdownHeader: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surfaceContainerHigh,
    },
    dropdownTitle: { fontSize: 13, fontWeight: "800", color: colors.onSurface },
    dropdownHeaderSide: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.xs },
    dropdownClose: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    dropdownCount: {
      minWidth: 22,
      height: 22,
      borderRadius: 11,
      paddingHorizontal: 6,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.secondaryContainer,
      fontSize: 11,
      fontWeight: "800",
      color: colors.onSecondaryContainer,
      overflow: "hidden",
    },
    dropdownItem: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      gap: 4,
    },
    dropdownItemHeader: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: spacing.sm,
    },
    dropdownItemTitle: { flex: 1, fontSize: 13, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    dropdownItemPercent: { fontSize: 11, fontWeight: "800", color: colors.secondary },
    dropdownItemStep: { fontSize: 11, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    dropdownProgressWrap: { paddingTop: 2 },
    separator: { height: 1, backgroundColor: colors.outlineVariant, marginHorizontal: spacing.md },
  });
}
