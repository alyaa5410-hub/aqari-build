import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  FlatList,
  TextInput,
  Pressable,
  StyleSheet, ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { ChatBubble } from "../../src/components/ChatBubble";
import { StageProgress } from "../../src/components/StageProgress";
import { PrimaryButton } from "../../src/components/PrimaryButton";
import { getDataService, CircumventionBlockedError, InvalidStageTransitionError } from "../../src/lib/dataService";
import { getDisclosurePolicy } from "../../src/lib/gating";
import { formatPrice } from "../../src/lib/format";
import type { Message, Deal, DealStage, Listing, LawyerAssignment, PropertyVerification, OfficeReview, LawyerReview } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { notifyAlert, confirmAndRun } from "../../src/lib/dialogs";
import { subscribeToConversationMessages, subscribeToDeal } from "../../src/lib/realtime";
import { mergeRealtimeMessage } from "../../src/lib/realtimePush";
import { scanMessageForCircumvention } from "../../src/lib/contactFilter";
import { fetchIsOnline, onNetworkBack } from "../../src/lib/network";
import { localGet, localSet } from "../../src/lib/localStore";
import {
  enqueueOutbox,
  dueOutboxMessages,
  markOutboxAttempt,
  resetOutboxMessage,
  removeOutboxMessage,
  parseOutbox,
  serializeOutbox,
  type OutboxMessage,
} from "../../src/lib/offlineCore";
import { humanErrorMessage } from "../../src/components/humanError";

export default function ChatScreen() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const router = useRouter();
  const t = useT();
  const svc = getDataService();
  const isArabic = useIsArabic();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [blockedNotice, setBlockedNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<OutboxMessage[]>([]);
  const pendingRef = useRef<OutboxMessage[]>([]);
  const flushingRef = useRef(false);
  const outboxKey = conversationId ? `aqari:outbox:${svc.currentUserId}:${conversationId}` : null;
  const [deal, setDeal] = useState<Deal | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [lawyerAssignment, setLawyerAssignment] = useState<LawyerAssignment | null>(null);
  const [verification, setVerification] = useState<PropertyVerification | null>(null);
  const [officeReview, setOfficeReview] = useState<OfficeReview | null>(null);
  const [lawyerReview, setLawyerReview] = useState<LawyerReview | null>(null);
  const [assignedLawyerId, setAssignedLawyerId] = useState<string | null>(null);
  const [checkingAgreement, setCheckingAgreement] = useState(true);
  // هل المستخدم الحالي كادر منصة (verifier/auditor/…) أو أدمن؟ يفتح له توليد
  // العقد النهائي كما يسمح الخادم في fn_guard_deal_stage.
  const [isStaffOrAdmin, setIsStaffOrAdmin] = useState(false);
  // منع النقر المزدوج على أفعال المرحلة (قبول/رفض/معاينة) أثناء التنفيذ.
  const [stageBusy, setStageBusy] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(true);
  const [messagesError, setMessagesError] = useState<string | null>(null);

  // بوابة إلزامية: لا محادثة قبل قبول بند الحماية من الالتفاف (الطبقة 3)
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      svc
        .hasAcceptedCircumventionAgreement(svc.currentUserId)
        .then((accepted) => {
          if (cancelled) return;
          setCheckingAgreement(false);
          if (!accepted) router.push("/agreement");
        })
        .catch(() => {
          // رفض القراءة كان يُبقي checkingAgreement=true إلى الأبد، فترجع
          // الشاشة فارغة إلى الأبد. نعامله كـ"غير مقبول" تمامًا كالفرع الأعلى
          // (فشل القراءة = لا إثبات قبول، فلا محادثة).
          if (cancelled) return;
          setCheckingAgreement(false);
          router.push("/agreement");
        });
      return () => {
        cancelled = true;
      };
    }, [])
  );

  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    svc.getConversation(conversationId).then(async (conv) => {
      if (!conv || cancelled) return;
      if (conv.dealId) {
        const d = await svc.getDeal(conv.dealId);
        if (!cancelled) setDeal(d);
      } else if (conv.listingId && conv.buyerId === svc.currentUserId) {
        try {
          let d = await svc.getOrCreateDealForConversation(conversationId, conv.listingId, conv.buyerId, conv.sellerId);
          if (d.stage === "browsing") d = await svc.advanceDealStage(d.id, "interested");
          if (!cancelled) setDeal(d);
        } catch {
          // إنشاء الصفقة مسموح للمشتري فقط (deals_insert_buyer): البائع يجد
          // الصفقة جاهزة عندما ينشئها المشتري عند فتح المحادثة.
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  // كادر المنصة/الأدمن يملك توليد العقد النهائي خادميًا (fn_guard_deal_stage)،
  // فتُظهر الشاشة الزر له بدل حجبه. فشل القراءة = لا صلاحية (fail-closed).
  useEffect(() => {
    let cancelled = false;
    Promise.all([svc.getProfile(svc.currentUserId), svc.myStaffRoles().catch(() => [])])
      .then(([p, roles]) => {
        if (!cancelled) setIsStaffOrAdmin(p?.isAdmin === true || roles.length > 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // بعد قبول العرض، يحتاج الطرفان معرفة حالة تعيين المحامي/توثيق العقار
  // لمتابعة الصفقة نحو دفع العربون — كانت هذه الحالة غير مقروءة إطلاقًا هنا.
  const refreshDealFlowState = useCallback(async () => {
    if (conversationId) {
      svc.listMessagesPage(conversationId).then((res) => {
        setMessagesLoading(false); setMessagesError(null);
        // أحدث صفحة فقط؛ الرسائل الأقدم المحمّلة سابقًا تبقى فوقها بلا تكرار.
        setMessages((prev) => {
          const freshIds = new Set(res.messages.map((m) => m.id));
          const olderKept = prev.filter((m) => !freshIds.has(m.id) && m.createdAt < (res.messages[0]?.createdAt ?? ""));
          return [...olderKept, ...res.messages];
        });
        setHasMoreOlder(res.hasMoreOlder);
        setNextBefore((prev) => prev ?? res.nextBefore);
      }).catch(() => { setMessagesLoading(false); setMessagesError(t("mylistings.genericError")); });
    }
    if (!deal) return;
    const [l, la, ofr, lr, assigned] = await Promise.all([
      svc.getListing(deal.listingId),
      svc.getLawyerAssignment(deal.id),
      svc.getOfficeReviewForDeal(deal.id),
      svc.getLawyerReviewForDeal(deal.id),
      svc.getAssignedLawyerForDeal(deal.id),
    ]);
    setListing(l);
    setLawyerAssignment(la);
    setOfficeReview(ofr);
    setLawyerReview(lr);
    setAssignedLawyerId(assigned?.lawyerId ?? null);
    if (l) {
      const v = await svc.getLatestPropertyVerification(l.id);
      setVerification(v);
    }
  }, [deal?.id]);

  useFocusEffect(
    useCallback(() => {
      refreshDealFlowState();
    }, [refreshDealFlowState])
  );

  // لحظي (المرحلة 4أ): رسائل الطرف الآخر تصل فورًا بلا إعادة فتح الشاشة،
  // وتغيّر مرحلة الصفقة ينعكس على الأزرار/التقدم مباشرة. الدمج بلا تكرار
  // مع رسالتي المرسلة محليًا، والتنظيف عند الخروج/تبديل المحادثة.
  useEffect(() => {
    if (!conversationId) return;
    return subscribeToConversationMessages(conversationId, (incoming) => {
      setMessages((prev) => mergeRealtimeMessage(prev, incoming, conversationId));
    });
  }, [conversationId]);

  useEffect(() => {
    if (!deal?.id) return;
    return subscribeToDeal(deal.id, (updated) => {
      setDeal((prev) => (prev && prev.id === updated.id ? updated : prev));
    });
  }, [deal?.id]);

  const loadOlder = async () => {
    if (!conversationId || loadingOlder || !hasMoreOlder || !nextBefore) return;
    setLoadingOlder(true);
    try {
      const res = await svc.listMessagesPage(conversationId, { before: nextBefore });
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...res.messages.filter((m) => !seen.has(m.id)), ...prev];
      });
      setHasMoreOlder(res.hasMoreOlder);
      setNextBefore(res.nextBefore);
    } catch {
      // يبقى المؤشر للمحاولة مجددًا.
    } finally {
      setLoadingOlder(false);
    }
  };

  // صف انتظار الرسائل (المرحلة 5): رسالة بلا شبكة تبقى ظاهرة بحالة
  // «بانتظار الإرسال» وتُرسل عند عودة الشبكة. الفلترة تعمل قبل الصف
  // (هنا) وبعده خادميًا (sendMessage) — لا تجاوز لضوابط التسريب.
  const persistPending = useCallback(
    (queue: OutboxMessage[]) => {
      pendingRef.current = queue;
      setPending(queue);
      if (outboxKey) localSet(outboxKey, serializeOutbox(queue)).catch(() => {});
    },
    [outboxKey]
  );

  const flushOutbox = useCallback(async () => {
    if (flushingRef.current || !conversationId) return;
    if (!(await fetchIsOnline())) return;
    flushingRef.current = true;
    try {
      for (const item of dueOutboxMessages(pendingRef.current)) {
        try {
          const msg = await svc.sendMessage(item.conversationId, item.senderId, item.body);
          persistPending(removeOutboxMessage(pendingRef.current, item.clientId));
          setMessages((prev) => mergeRealtimeMessage(prev, msg, conversationId));
        } catch (e) {
          if (e instanceof CircumventionBlockedError) {
            persistPending(removeOutboxMessage(pendingRef.current, item.clientId));
            setBlockedNotice(humanErrorMessage(e, t));
          } else {
            persistPending(markOutboxAttempt(pendingRef.current, item.clientId));
          }
        }
      }
    } finally {
      flushingRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, persistPending]);

  useEffect(() => {
    if (!outboxKey) return;
    let cancelled = false;
    localGet(outboxKey)
      .then((raw) => {
        if (cancelled) return;
        const queue = parseOutbox(raw);
        pendingRef.current = queue;
        setPending(queue);
        flushOutbox();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outboxKey]);

  useEffect(() => onNetworkBack(() => flushOutbox()), [flushOutbox]);

  useEffect(() => {
    const timer = setInterval(() => flushOutbox(), 10_000);
    return () => clearInterval(timer);
  }, [flushOutbox]);

  const policy = getDisclosurePolicy(deal?.stage ?? "interested");
  // كانت الأزرار تظهر بنفس الشكل للمشتري والبائع معًا بلا أي تمييز للدور —
  // يعني البائع كان يشوف زر "تقديم عرض رسمي" على عقاره الخاص. الخادم يرفض
  // هذا فعليًا الآن (fn_guard_deal_stage)، لكن إخفاؤه من الواجهة من الأساس
  // تجربة أوضح بكثير من رفض بعد المحاولة.
  const isBuyer = deal?.buyerId === svc.currentUserId;
  const isSeller = deal?.sellerId === svc.currentUserId;
  // نفس منطق إخفاء أزرار الأدوار أعلاه: fn_guard_deal_stage يقصر توليد العقد
  // النهائي على البائع أو المحامي المعيَّن على الصفقة أو إدارة المنصة. كان الزر
  // يظهر للمشتري أيضًا، فكان يصل إلى مرحلة contract_generated بمفرده — وهي
  // المرحلة التي تفتح payout للبائع. الخادم يرفض الآن، وإخفاؤه أوضح للمستخدم.
  const canGenerateContract = Boolean(
    isSeller || assignedLawyerId === svc.currentUserId || isStaffOrAdmin
  );

  const send = async () => {
    const body = draft.trim();
    if (!body || !conversationId) return;
    if (sending) return;
    // الفلترة قبل أي صف انتظار: المحظور لا يُحفظ ولا يُرسل لاحقًا.
    const scan = scanMessageForCircumvention(body);
    if (scan.shouldBlock) {
      setBlockedNotice(scan.userFacingMessage ?? t("chat.unexpectedError"));
      return;
    }
    setSending(true);
    setBlockedNotice(null);
    const enqueue = () => {
      const item: OutboxMessage = {
        clientId: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        conversationId,
        senderId: svc.currentUserId,
        body,
        createdAt: Date.now(),
        attempts: 0,
        nextRetryAt: Date.now(),
        status: "pending",
      };
      persistPending(enqueueOutbox(pendingRef.current, item));
      setDraft("");
    };
    try {
      if (!(await fetchIsOnline())) {
        enqueue();
        return;
      }
      const msg = await svc.sendMessage(conversationId, svc.currentUserId, body);
      setMessages((prev) => mergeRealtimeMessage(prev, msg, conversationId));
      setDraft("");
    } catch (e) {
      if (e instanceof CircumventionBlockedError) {
        setBlockedNotice(humanErrorMessage(e, t));
      } else {
        // فشل شبكة/خادم مؤقت: صف انتظار بدل فقدان الرسالة.
        enqueue();
      }
    } finally {
      setSending(false);
    }
  };

  const retryPending = (clientId: string) => {
    persistPending(resetOutboxMessage(pendingRef.current, clientId));
    flushOutbox();
  };

  const requestViewing = async () => {
    if (!deal || stageBusy) return;
    setStageBusy(true);
    try {
      const updated = await svc.advanceDealStage(deal.id, "viewing_requested" as DealStage);
      setDeal(updated);
      notifyAlert(t("chat.requestViewing"), t("ux.viewingSent"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("chat.requestViewing") }), humanErrorMessage(e, t, t("ux.viewingFail")));
    } finally {
      setStageBusy(false);
    }
  };

  const confirmViewing = async () => {
    if (!deal || stageBusy) return;
    setStageBusy(true);
    try {
      const updated = await svc.confirmViewing(deal.id);
      setDeal(updated);
      notifyAlert(t("chat.confirmViewing"), t("chat.viewingConfirmed"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("chat.confirmViewing") }), humanErrorMessage(e, t, t("ux.viewingFail")));
    } finally {
      setStageBusy(false);
    }
  };

  const acceptOffer = () => {
    if (!deal || stageBusy) return;
    confirmAndRun(
      t("ux.acceptOfferConfirmTitle"),
      t("ux.acceptOfferConfirmMsg", { amount: deal.offerAmount ? formatPrice(deal.offerAmount, listing?.currency ?? "USD") : "—" }),
      t("chat.acceptOffer"),
      () => void doAcceptOffer()
    );
  };

  const doAcceptOffer = async () => {
    if (!deal) return;
    setStageBusy(true);
    try {
      const updated = await svc.advanceDealStage(deal.id, "offer_accepted");
      setDeal(updated);
      refreshDealFlowState();
      notifyAlert(t("chat.acceptOfferDone"));
    } catch (e) {
      if (e instanceof InvalidStageTransitionError) {
        notifyAlert(t("common.opFail", { action: t("chat.acceptOffer") }), humanErrorMessage(e, t));
      } else {
        notifyAlert(t("common.opFail", { action: t("chat.acceptOffer") }), t("profile.tryAgain"));
      }
    } finally {
      setStageBusy(false);
    }
  };

  const rejectOffer = () => {
    if (!deal || stageBusy) return;
    confirmAndRun(t("ux.rejectOfferConfirmTitle"), t("ux.rejectOfferConfirmMsg"), t("chat.rejectOffer"), () => void doRejectOffer());
  };

  const doRejectOffer = async () => {
    if (!deal) return;
    setStageBusy(true);
    try {
      const updated = await svc.advanceDealStage(deal.id, "offer_rejected");
      setDeal(updated);
      refreshDealFlowState();
      notifyAlert(t("chat.rejectOfferDone"));
    } catch (e) {
      if (e instanceof InvalidStageTransitionError) {
        notifyAlert(t("common.opFail", { action: t("chat.rejectOffer") }), humanErrorMessage(e, t));
      } else {
        notifyAlert(t("common.opFail", { action: t("chat.rejectOffer") }), t("profile.tryAgain"));
      }
    } finally {
      setStageBusy(false);
    }
  };

  const confirmDeposit = () => {
    if (!deal || stageBusy) return;
    confirmAndRun(t("chat.confirmDeposit"), t("chat.confirmDeposit"), t("chat.confirmDeposit"), () => void doConfirmDeposit());
  };
  const doConfirmDeposit = async () => {
    if (!deal) return;
    setStageBusy(true);
    try {
      const updated = await svc.advanceDealStage(deal.id, "deposit_paid");
      setDeal(updated);
      refreshDealFlowState();
      notifyAlert(t("chat.confirmDepositDone"));
    } catch (e) {
      // "missing_property_verification" يصل هنا كرسالة خادم خام إن حاول
      // المستخدم تجاوز الواجهة (مثال: نداء API مباشر) قبل اعتماد التوثيق.
      notifyAlert(t("common.opFail", { action: t("chat.confirmDeposit") }), humanErrorMessage(e, t, t("chat.confirmDepositFail")));
    } finally { setStageBusy(false); }
  };

  const generateContract = () => {
    if (!deal || stageBusy) return;
    confirmAndRun(t("chat.generateContract"), t("chat.generateContract"), t("chat.generateContract"), () => void doGenerateContract());
  };
  const doGenerateContract = async () => {
    if (!deal) return;
    setStageBusy(true);
    try {
      const updated = await svc.advanceDealStage(deal.id, "contract_generated");
      setDeal(updated);
      refreshDealFlowState();
      notifyAlert(t("chat.generateContractDone"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("chat.generateContract") }), humanErrorMessage(e, t, t("chat.generateContractFail")));
    } finally { setStageBusy(false); }
  };

  if (checkingAgreement) return (<View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={colors.primary} /></View>);

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={80}
    >
      <View style={styles.stageWrap}>
        <StageProgress stage={deal?.stage ?? "interested"} />
      </View>

      <View style={styles.privacyBanner}>
        <Ionicons name="shield-checkmark-outline" size={14} color={colors.onSecondaryContainer} />
        <Text style={styles.privacyBannerText}>
          {t("chat.privacyBanner")}
        </Text>
      </View>

      <FlatList
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: spacing.containerMargin, gap: spacing.xs }}
        renderItem={({ item }) => <ChatBubble message={item} isOwn={item.senderId === svc.currentUserId} />}
        ListHeaderComponent={
          hasMoreOlder ? (
            <Pressable onPress={loadOlder} hitSlop={8} style={{ alignItems: "center", paddingVertical: spacing.sm }}>
              <Text style={{ color: colors.primary, fontWeight: "700", fontSize: 13 }}>{t("chat.loadOlder")}</Text>
            </Pressable>
          ) : null
        }
        ListEmptyComponent={
          pending.length === 0 ? (
            messagesLoading ? <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.xl }} />
            : messagesError ? <Text style={styles.emptyText}>{messagesError}</Text>
            : <Text style={styles.emptyText}>{t("chat.emptyStart")}</Text>
          ) : null
        }
        ListFooterComponent={
          pending.length > 0 ? (
            <View>
              {pending.map((item) => (
                <View key={item.clientId}>
                  <ChatBubble
                    message={{
                      id: item.clientId,
                      conversationId: item.conversationId,
                      senderId: item.senderId,
                      body: item.body,
                      createdAt: new Date(item.createdAt).toISOString(),
                      flaggedForReview: false,
                    }}
                    isOwn
                  />
                  <View style={styles.pendingRow}>
                    <Text style={styles.pendingText}>
                      {item.status === "failed" ? t("chat.sendFailed") : t("chat.pendingSend")}
                    </Text>
                    {item.status === "failed" && (
                      <Pressable onPress={() => retryPending(item.clientId)} hitSlop={8}>
                        <Text style={styles.retryText}>{t("chat.retrySend")}</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              ))}
            </View>
          ) : null
        }
      />

      {!policy.canSubmitOffer && isBuyer && (
        <View style={styles.actionsRow}>
          <PrimaryButton label={t("chat.requestViewing")} onPress={requestViewing} variant="outline" loading={stageBusy} />
        </View>
      )}

      {isSeller && deal && !deal.viewingConfirmedAt &&
        ["viewing_requested", "offer_submitted", "offer_rejected", "offer_accepted", "deposit_paid", "contract_generated"].includes(deal.stage) && (
        <View style={styles.actionsRow}>
          <PrimaryButton label={t("chat.confirmViewing")} onPress={confirmViewing} loading={stageBusy} />
        </View>
      )}

      {isBuyer && deal?.stage === "viewing_requested" && !deal.viewingConfirmedAt && (
        <View style={styles.statusRow}>
          <Text style={styles.statusText}>{t("chat.viewingAwaitingConfirm")}</Text>
        </View>
      )}

      {isBuyer && deal?.stage === "viewing_requested" && (
        <View style={styles.actionsRow}>
          <PrimaryButton
            testID="qa-chat-submit-offer"
            label={t("chat.submitOffer")}
            onPress={() => deal && router.push(`/offer/${deal.id}`)}
          />
        </View>
      )}

      {isBuyer && deal?.stage === "offer_submitted" && (
        <View style={styles.statusRow}>
          <Text style={styles.statusText}>
            {deal.offerAmount
              ? t("chat.offerSubmittedStatus", { amount: formatPrice(deal.offerAmount, listing?.currency ?? "USD") })
              : t("chat.offerSubmittedStatusNoAmount")}
          </Text>
        </View>
      )}

      {isSeller && deal?.stage === "offer_submitted" && (
        <View style={styles.actionsRow}>
          <Text style={styles.offerAmountText}>
            {deal.offerAmount
              ? t("chat.buyerOffer", { amount: formatPrice(deal.offerAmount, listing?.currency ?? "USD") })
              : t("chat.formalOfferSubmitted")}
          </Text>
          <PrimaryButton label={t("chat.acceptOffer")} onPress={acceptOffer} loading={stageBusy} />
          <PrimaryButton label={t("chat.rejectOffer")} onPress={rejectOffer} variant="outline" disabled={stageBusy} />
        </View>
      )}

      {deal?.stage === "offer_rejected" && isBuyer && (
        <View style={styles.actionsRow}>
          <Text style={styles.statusText}>{t("chat.offerRejectedStatus")}</Text>
          <PrimaryButton
            label={t("chat.resubmitOffer")}
            onPress={() => router.push(`/offer/${deal.id}`)}
          />
        </View>
      )}

      {deal?.stage === "offer_accepted" && (
        <View style={styles.actionsRow}>
          {!lawyerAssignment ? (
            <>
              <Text style={styles.statusText}>{t("chat.offerAcceptedStatus")}</Text>
              <PrimaryButton
                testID="qa-chat-assign-lawyer"
                label={t("chat.assignLawyer")}
                variant="outline"
                onPress={() => router.push(`/lawyer/assign/${deal.id}`)}
              />
            </>
          ) : verification?.status === "verified" ? (
            isBuyer ? (
              <>
                <PrimaryButton
                  label={t("chat.payDeposit")}
                  onPress={() => deal && router.push(`/deal/payments/${deal.id}?from=chat&conversationId=${conversationId}`)}
                />
                <PrimaryButton label={t("chat.confirmDeposit")} onPress={confirmDeposit} variant="outline" loading={stageBusy} />
              </>
            ) : (
              <Text style={styles.statusText}>{t("chat.verifiedAwaitBuyerDeposit")}</Text>
            )
          ) : verification?.status === "rejected" ? (
            <Text style={styles.statusText}>
              {t("chat.lawyerRejectedStatus", {
                reason: verification.notes || t("chat.noReason"),
              })}
            </Text>
          ) : (
            <Text style={styles.statusText}>{t("chat.lawyerAssignedStatus")}</Text>
          )}
          {isSeller && lawyerAssignment && (
            <PrimaryButton
              label={t("deal.manageDocs")}
              variant="outline"
              onPress={() => router.push(`/listing/documents/${deal.listingId}`)}
            />
          )}
        </View>
      )}

      {deal && ["deposit_paid", "contract_generated"].includes(deal.stage) && (
        <View style={styles.actionsRow}>
          <Text style={styles.statusText}>
            {deal.stage === "deposit_paid" && t("chat.depositPaidStatus")}
            {deal.stage === "contract_generated" && t("chat.contractGeneratedStatus")}
          </Text>
          {deal.stage === "deposit_paid" && canGenerateContract && (
            <PrimaryButton label={t("chat.generateContract")} onPress={generateContract} loading={stageBusy} />
          )}
          {listing?.officeId && !officeReview && (
            <PrimaryButton
              label={t("chat.rateOffice")}
              variant="outline"
              onPress={() => router.push(`/review/${deal.id}`)}
            />
          )}
          {assignedLawyerId && !lawyerReview && (
            <PrimaryButton
              label={t("chat.rateLawyer")}
              variant="outline"
              onPress={() => router.push(`/lawyer-review/${deal.id}`)}
            />
          )}
        </View>
      )}

      {deal && deal.stage === "contract_generated" && (
        <View style={styles.actionsRow}>
          <Text style={styles.statusText}>{t("chat.contractReadSignHint")}</Text>
          <PrimaryButton
            label={t("chat.contractReadSign")}
            onPress={() => deal && router.push(`/contract/${deal.id}`)}
          />
        </View>
      )}

      {blockedNotice && (
        <View style={styles.blockedBanner}>
          <Ionicons name="alert-circle-outline" size={16} color={colors.onErrorContainer} />
          <Text style={styles.blockedText}>{blockedNotice}</Text>
        </View>
      )}

      {deal && (
        <Pressable style={styles.reportLink} onPress={() => router.push(`/report?dealId=${deal.id}&conversationId=${conversationId}`)}>
          <Ionicons name="flag-outline" size={14} color={colors.onSurfaceVariant} />
          <Text style={styles.reportLinkText}>{t("report.title")}</Text>
        </Pressable>
      )}

      <View style={[styles.inputRow, { paddingBottom: insets.bottom + spacing.containerMargin }]}>
        <Pressable
          style={({ pressed }) => [styles.sendButton, (sending || pressed) && { opacity: 0.6 }]}
          disabled={sending}
          onPress={send}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t("chat.send")}
          accessibilityState={{ disabled: sending, busy: sending }}
        >
          <Ionicons name="send" size={18} color={colors.onPrimary} />
        </Pressable>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={t("chat.inputPlaceholder")}
          placeholderTextColor={colors.outline}
          style={styles.input}
          textAlign={isArabic ? "right" : "left"}
          multiline
          maxLength={2000}
          accessibilityLabel={t("chat.inputPlaceholder")}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  stageWrap: { paddingHorizontal: spacing.containerMargin, paddingTop: spacing.sm },
  privacyBanner: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    marginHorizontal: spacing.containerMargin,
    marginTop: spacing.sm,
    padding: spacing.sm,
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.DEFAULT,
  },
  privacyBannerText: { flex: 1, fontSize: 11, color: colors.onSecondaryContainer, textAlign: isArabic ? "right" : "left" },
  emptyText: { textAlign: "center", color: colors.onSurfaceVariant, marginTop: spacing.xl },
  pendingRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 8, alignSelf: isArabic ? "flex-end" : "flex-start" },
  pendingText: { fontSize: 11, color: colors.onSurfaceVariant },
  retryText: { fontSize: 11, fontWeight: "700", color: colors.primary },
  actionsRow: { paddingHorizontal: spacing.containerMargin, paddingBottom: spacing.sm, gap: spacing.xs },
  statusRow: { paddingHorizontal: spacing.containerMargin, paddingBottom: spacing.sm },
  statusText: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
  offerAmountText: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
  blockedBanner: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "flex-start",
    gap: 6,
    marginHorizontal: spacing.containerMargin,
    marginBottom: spacing.sm,
    padding: spacing.sm,
    backgroundColor: colors.errorContainer,
    borderRadius: radius.DEFAULT,
  },
  blockedText: { flex: 1, fontSize: 12, color: colors.onErrorContainer, textAlign: isArabic ? "right" : "left" },
  reportLink: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    marginHorizontal: spacing.containerMargin,
    marginBottom: spacing.sm,
  },
  reportLinkText: { fontSize: 12, color: colors.onSurfaceVariant, fontWeight: "600", textAlign: "center" },
  inputRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "flex-end",
    gap: spacing.sm,
    padding: spacing.containerMargin,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceContainerHighest,
  },
  input: {
    flex: 1,
    maxHeight: 100,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  });
}
