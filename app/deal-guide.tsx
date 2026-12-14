import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { getDataService } from "../src/lib/dataService";
import { guideRoleForDeal, type GuideRole } from "../src/lib/dealGuide";
import { DealFlowGuide } from "../src/components/DealFlowGuide";
import { DealProgressBar } from "../src/components/DealProgressBar";
import { computeDealProgress } from "../src/lib/dealProgress";
import {
  followupForDeal,
  requirementActionPlan,
  type DealFollowup,
  type OwnerRole,
} from "../src/lib/dealFollowup";
import { notifyAlert } from "../src/lib/dialogs";
import type {
  ContractSignature,
  Deal,
  DealCancellationRequest,
  DealWitness,
  FinancialTransaction,
  LawyerAssignment,
  Listing,
  PropertyDocument,
  PropertyVerification,
} from "../src/lib/types";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";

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

const OWNER_KEY: Record<OwnerRole, string> = {
  buyer: "followup.ownerBuyer",
  seller: "followup.ownerSeller",
  lawyer: "followup.ownerLawyer",
  staff: "followup.ownerStaff",
  admin: "followup.ownerAdmin",
};

/** كل البيانات الحقيقية اللازمة لحساب التقدّم والخطوة القادمة لصفقة واحدة. */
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
  conversationId: string | null;
}

function titleDocIdOf(docs: PropertyDocument[]): string | null {
  return docs.find((d) => d.kind === "title" && d.status !== "rejected")?.id
    ?? docs.find((d) => d.kind === "title")?.id
    ?? null;
}

/**
 * صفحة «دليل الصفقات» — تجيب عن: كيف تسير الصفقة في المنصة فعليًا، وما دورك
 * فيها الآن. جزء ثابت: خريطة المسار المرجعية (مشتقة من gating.ts وحرّاس
 * fn_guard_deal_stage، لا من خيال). جزء حي: قائمة صفقات المستخدم، كل صفقة
 * تعرض نسبة تقدّمها الحقيقية، وخطوتها القادمة، ومسؤولها، وزر إجراء مباشر
 * لوجهة حقيقية حسب دور المستخدم وحالة الصفقة.
 */
export default function DealGuideScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ dealId?: string }>();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const scrollRef = useRef<ScrollView>(null);
  const cardRefs = useRef<Record<string, View>>({});

  const [cards, setCards] = useState<DealCardData[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [isAdmin, setIsAdmin] = useState(false);
  const [staffRoles, setStaffRoles] = useState<string[]>([]);
  const [highlightedDealId, setHighlightedDealId] = useState<string | null>(null);

  const targetDealId = useMemo(() => {
    const v = (params as any)?.dealId;
    if (Array.isArray(v)) return v[0] ?? null;
    return typeof v === "string" && v.length > 0 ? v : null;
  }, [params]);

  // التحميل عند كل عودة للشاشة
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        try {
          const uid = svc.currentUserId;
          if (!uid) {
            if (!cancelled) setCards([]);
            return;
          }
          const [p, roles, deals, allDocs] = await Promise.all([
            svc.getProfile(uid).catch(() => null),
            svc.myStaffRoles().catch(() => [] as string[]),
            svc.listDealsForUser(uid),
            svc.myViewableDocuments().catch(() => [] as PropertyDocument[]),
          ]);
          if (cancelled) return;
          setLoadError(false);
          setIsAdmin(Boolean(p?.isAdmin));
          setStaffRoles(roles ?? []);

          const enriched = await Promise.all(
            deals.map(async (deal): Promise<DealCardData> => {
              const [listing, assignment, verification, witnesses, txns, signatures, cancelReq, conversation] =
                await Promise.all([
                  svc.getListing(deal.listingId).catch(() => null),
                  svc.getLawyerAssignment(deal.id).catch(() => null),
                  svc.getLatestPropertyVerification(deal.listingId).catch(() => null),
                  svc.listDealWitnesses(deal.id).catch(() => []),
                  svc.listTransactionsForDeal(deal.id).catch(() => []),
                  svc.listContractSignatures(deal.id).catch(() => []),
                  svc.getOpenCancellationRequest(deal.id).catch(() => null),
                  svc.getConversationForDeal(deal.id).catch(() => null),
                ]);
              return {
                deal,
                listing,
                assignment,
                verification,
                docs: allDocs.filter((doc) => doc.listingId === deal.listingId),
                witnesses,
                txns,
                signatures,
                cancelReq,
                conversationId: conversation?.id ?? null,
              };
            })
          );
          if (!cancelled) setCards(enriched);
        } catch {
          if (!cancelled) { setCards([]); setLoadError(true); }
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [svc, reloadKey])
  );

  useEffect(() => {
    if (!targetDealId) {
      setHighlightedDealId(null);
      return;
    }
    setHighlightedDealId(targetDealId);
    // Scroll to the target card after layout
    const t = setTimeout(() => {
      const ref = cardRefs.current[targetDealId];
      if (ref && scrollRef.current) {
        ref.measureLayout(
          scrollRef.current as any,
          (_x, y) => {
            scrollRef.current?.scrollTo({ y: Math.max(0, y - 120), animated: true });
          },
          () => {}
        );
      }
    }, 300);
    return () => clearTimeout(t);
  }, [targetDealId, cards]);

  return (
    <ScrollView ref={scrollRef} style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{t("dealguide.title")}</Text>
      <Text style={styles.subtitle}>{t("dealguide.subtitle")}</Text>

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <Ionicons name="map-outline" size={15} color={colors.secondary} />
          <Text style={styles.sectionTitle}>{t("dealguide.referencePath")}</Text>
        </View>
        {loading ? (
          <View style={styles.centeredBox}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <DealFlowGuide deal={null} role={null} variant="full" />
        )}
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <Ionicons name="albums-outline" size={15} color={colors.secondary} />
          <Text style={styles.sectionTitle}>{t("dealguide.yourDeals")}</Text>
        </View>
        {loading ? (
          <View style={styles.centeredBox}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : loadError ? (
          <Pressable style={styles.emptyCard} onPress={() => setReloadKey((k) => k + 1)} accessibilityRole="button">
            <Ionicons name="cloud-offline-outline" size={26} color={colors.onSurfaceVariant} />
            <Text style={styles.emptyText}>{t("mylistings.genericError")}</Text>
            <Text style={styles.openText}>{t("profile.tryAgain")}</Text>
          </Pressable>
        ) : cards.length === 0 ? (
          <Pressable style={styles.emptyCard} onPress={() => router.push("/")}>
            <Ionicons name="file-tray-outline" size={26} color={colors.onSurfaceVariant} />
            <Text style={styles.emptyText}>{t("dealguide.yourDealsEmpty")}</Text>
          </Pressable>
        ) : (
          <View style={styles.dealsList}>
            {cards.map((card) => (
              <View
                key={card.deal.id}
                ref={(ref) => {
                  if (ref) cardRefs.current[card.deal.id] = ref;
                }}
                style={highlightedDealId === card.deal.id ? styles.highlightedCardWrap : undefined}
              >
                <DealGuideCard
                  card={card}
                  role={guideRoleForDeal({
                    deal: card.deal,
                    currentUserId: svc.currentUserId,
                    isAdmin,
                    staffRoles,
                    assignedLawyerId: card.assignment?.lawyerId ?? null,
                  })}
                />
              </View>
            ))}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

function DealGuideCard({ card, role }: { card: DealCardData; role: GuideRole }) {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const { deal, listing, assignment, verification, docs, witnesses, txns, signatures, cancelReq, conversationId } = card;

  const titleDocId = useMemo(() => titleDocIdOf(docs), [docs]);
  const progress = useMemo(
    () =>
      computeDealProgress({
        deal,
        assignment,
        verification,
        docs,
        txns,
        witnesses,
        signatures,
        cancelReq,
      }),
    [deal, assignment, verification, docs, txns, witnesses, signatures, cancelReq]
  );

  const followup: DealFollowup = useMemo(() => {
    const ctx = {
      deal,
      listing,
      assignment,
      docs,
      witnesses,
      txns,
      verification,
      cancelReq,
      identitySlots: [],
      now: new Date().toISOString(),
    };
    return followupForDeal(ctx, role, {
      dealId: deal.id,
      listingId: deal.listingId,
      titleDocId,
      conversationId,
      role,
      assignmentStatus: assignment?.status ?? null,
    });
  }, [deal, listing, assignment, docs, witnesses, txns, verification, cancelReq, role, titleDocId, conversationId]);

  const plan = followup.active
    ? requirementActionPlan(followup.active.key, {
        dealId: deal.id,
        listingId: deal.listingId,
        titleDocId,
        conversationId,
        role,
        assignmentStatus: assignment?.status ?? null,
      })
    : null;
  const ownerKey = followup.ownerRole ? OWNER_KEY[followup.ownerRole] : "followup.ownerAny";

  const onAct = () => {
    if (!followup.active) return;
    if (!followup.mine) {
      notifyAlert(t("followup.guideTitle"), t("followup.waitingOnOwner", { who: t(ownerKey) }));
      return;
    }
    if (!plan?.target) {
      notifyAlert(t("followup.guideTitle"), t(plan?.reasonKey ?? "followup.actionUnavailable"));
      return;
    }
    router.push(plan.target as never);
  };

  return (
    <View style={styles.dealCard}>
      <View style={styles.dealCardHead}>
        <Text style={styles.dealTitle} numberOfLines={1}>
          {listing?.title || t("deals.propertyFallback")}
        </Text>
        <View style={[styles.stageBadge, deal.stage === "cancelled" && styles.stageBadgeCancel]}>
          <Text style={styles.stageBadgeText}>{t(STAGE_LABELS[deal.stage])}</Text>
        </View>
      </View>


      {followup.active ? (
        <View style={[styles.nextStep, followup.mine ? styles.nextStepMine : styles.nextStepWait]}>
          <View style={styles.nextStepHead}>
            <Ionicons
              name={followup.mine ? "arrow-forward-circle-outline" : "time-outline"}
              size={14}
              color={followup.mine ? colors.secondary : colors.onSurfaceVariant}
            />
            <Text style={styles.nextStepLabel}>
              {followup.mine ? t("followup.yourNextStep") : t("followup.waitingStep")}
            </Text>
          </View>
          <Text style={styles.nextStepTitle}>{t(followup.active.labelKey)}</Text>
          <Text style={styles.nextStepMeta}>
            {t("followup.responsible")}: {t(ownerKey)}
          </Text>
          {followup.mine ? (
            plan?.target ? (
              <Pressable style={styles.actionBtn} onPress={onAct}>
                <Ionicons name="open-outline" size={14} color={colors.onPrimary} />
                <Text style={styles.actionBtnText}>{t("followup.goAction")}</Text>
              </Pressable>
            ) : (
              <Text style={styles.actionReason}>
                {t(plan?.reasonKey ?? "followup.actionUnavailable")}
              </Text>
            )
          ) : (
            <Text style={styles.actionReason}>
              {t("followup.waitingOnOwner", { who: t(ownerKey) })}
            </Text>
          )}
        </View>
      ) : progress.status === "in_progress" ? (
        // لا نضيف نصًا ثانيًا فوق شارة الحالة/سبب التوقف حين لا توجد خطوة مفتوحة.
        <Text style={styles.doneText}>{t("followup.doneAll")}</Text>
      ) : null}

      <View style={styles.progressWrapGuide}>
        <DealProgressBar progress={progress} />
      </View>

      <Pressable style={styles.dealCardFoot} onPress={() => router.push(`/deal/${deal.id}`)}>
        <Text style={styles.openText}>{t("followup.openDealScreen")}</Text>
        <Ionicons
          name={isArabic ? "chevron-back" : "chevron-forward"}
          size={14}
          color={colors.secondary}
        />
      </Pressable>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { padding: spacing.containerMargin, gap: spacing.lg },
    title: { fontSize: typography.headlineLg.fontSize, fontWeight: "800", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    subtitle: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, lineHeight: 21, textAlign: isArabic ? "right" : "left" },
    section: { gap: spacing.sm },
    sectionHead: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
    sectionTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, flex: 1 },
    centeredBox: { paddingVertical: spacing.xl, alignItems: "center" },
    emptyCard: {
      alignItems: "center",
      gap: spacing.sm,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.outlineVariant,
      borderRadius: radius.lg,
      padding: spacing.xl,
      backgroundColor: colors.surfaceContainerLowest,
    },
    emptyText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center", lineHeight: 20 },
    dealsList: { gap: spacing.md },
    dealCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      padding: spacing.md,
      gap: spacing.sm,
    },
    highlightedCardWrap: {
      borderWidth: 2,
      borderColor: colors.secondary,
      borderRadius: radius.xl,
    },
    dealCardHead: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
    dealTitle: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, flex: 1, textAlign: isArabic ? "right" : "left" },
    stageBadge: { backgroundColor: colors.secondaryContainer, borderRadius: radius.full, paddingHorizontal: 10, paddingVertical: 4 },
    stageBadgeCancel: { backgroundColor: colors.errorContainer },
    stageBadgeText: { fontSize: 11, fontWeight: "700", color: colors.onSecondaryContainer },
    nextStep: {
      borderWidth: 1,
      borderRadius: radius.lg,
      padding: spacing.sm,
      gap: 3,
    },
    nextStepMine: { backgroundColor: colors.surfaceContainerLow, borderColor: colors.secondary },
    nextStepWait: { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant },
    nextStepHead: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 5 },
    nextStepLabel: { fontSize: 11, fontWeight: "800", color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    nextStepTitle: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    nextStepMeta: { fontSize: 12, color: colors.onSurfaceVariant, fontWeight: "600", textAlign: isArabic ? "right" : "left" },
    actionBtn: {
      marginTop: 4,
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: colors.primary,
      borderRadius: radius.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
    },
    actionBtnText: { color: colors.onPrimary, fontSize: 13, fontWeight: "800" },
    actionReason: { fontSize: 11, color: colors.onSurfaceVariant, lineHeight: 17, textAlign: isArabic ? "right" : "left" },
    doneText: { fontSize: 12, color: colors.onSurfaceVariant, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
    progressWrapGuide: { paddingTop: 2 },
    dealCardFoot: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "flex-end", gap: 4, paddingTop: 2 },
    openText: { fontSize: 13, color: colors.secondary, fontWeight: "700" },
  });
}
