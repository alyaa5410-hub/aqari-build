import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { Chip } from "../src/components/Chip";
import { getDataService } from "../src/lib/dataService";
import { confirmAndRun } from "../src/lib/dialogs";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import { humanErrorMessage } from "../src/components/humanError";
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABEL_KEY,
  SUPPORT_STATUS_LABEL_KEY,
  SupportPriorityBadge,
} from "../src/components/supportTicketUi";
import type { SupportTicket, SupportTicketReply } from "../src/lib/types";

/**
 * شاشة الدعم (مرحلة 12): تذاكر داخل التطبيق بدل واتساب فقط. الأولوية وهدف
 * الرد يحددهما الخادم من باقة صاحب التذكرة عند إنشائها (مخصص 4 ساعات
 * للمكتب المؤسسي، أولوية 12 ساعة للمميز/المحامي) ويظهران على كل تذكرة.
 */
export default function SupportScreen() {
  const t = useT();
  const isArabic = useIsArabic();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(isArabic, insets.bottom), [isArabic, insets.bottom]);
  const svc = getDataService();

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("general");
  const [body, setBody] = useState("");
  const [creating, setCreating] = useState(false);
  const [openTicket, setOpenTicket] = useState<SupportTicket | null>(null);
  const [replies, setReplies] = useState<SupportTicketReply[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replying, setReplying] = useState(false);
  const [closing, setClosing] = useState(false);
  // رسائل داخل الشاشة بدل حوار منبثق: الحوار كان يعيد تركيب الشاشة على
  // الويب فيضيع فتح المحادثة وحالة النموذج.
  const [statusMsg, setStatusMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setTickets(await svc.listMySupportTickets());
    } catch (e) {
      setLoadError(humanErrorMessage(e, t, t("support.loadFail")));
    } finally {
      setLoading(false);
    }
    // svc ثابت من getDataService؛ t تتغير مع اللغة فقط.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const create = async () => {
    if (creating) return;
    if (!subject.trim() || !body.trim()) {
      setStatusMsg({ kind: "error", text: t("support.required") });
      return;
    }
    setCreating(true);
    try {
      const ticket = await svc.createSupportTicket({ subject, body, category });
      setSubject("");
      setBody("");
      setCategory("general");
      await load();
      // افتح المحادثة أولًا ثم أكّد — كان التنبيه يسبق الفتح فلا تُفتح.
      await openThread(ticket);
      setStatusMsg({ kind: "success", text: t("support.created") });
    } catch (e) {
      setStatusMsg({ kind: "error", text: humanErrorMessage(e, t, t("support.createFail")) });
    } finally {
      setCreating(false);
    }
  };

  const openThread = async (ticket: SupportTicket) => {
    setOpenTicket(ticket);
    setReplies([]);
    setReplyText("");
    setThreadLoading(true);
    try {
      const thread = await svc.getSupportTicketThread(ticket.id);
      setOpenTicket(thread.ticket);
      setReplies(thread.replies);
    } catch (e) {
      setStatusMsg({ kind: "error", text: humanErrorMessage(e, t, t("support.loadFail")) });
    } finally {
      setThreadLoading(false);
    }
  };

  const sendReply = async () => {
    if (!openTicket || !replyText.trim() || replying) return;
    setReplying(true);
    try {
      const reply = await svc.replySupportTicket(openTicket.id, replyText);
      setReplies((prev) => [...prev, reply]);
      setReplyText("");
      setOpenTicket({ ...openTicket, status: "open" });
      load();
    } catch (e) {
      setStatusMsg({ kind: "error", text: humanErrorMessage(e, t, t("support.replyFail")) });
    } finally {
      setReplying(false);
    }
  };

  const close = () => {
    if (!openTicket || closing) return;
    // الإغلاق لا رجعة فيه من الواجهة — أكّد قبل التنفيذ.
    confirmAndRun(
      t("support.closeTicket"),
      isArabic
        ? "ستُغلق هذه التذكرة ولن تستطيع الرد عليها بعد ذلك. يمكنك فتح تذكرة جديدة عند الحاجة."
        : "This ticket will be closed and you will not be able to reply to it. You can open a new ticket if needed.",
      t("support.closeTicket"),
      () => { void doClose(); }
    );
  };

  const doClose = async () => {
    if (!openTicket) return;
    setClosing(true);
    try {
      const closed = await svc.closeSupportTicket(openTicket.id);
      setOpenTicket(closed);
      load();
    } catch (e) {
      setStatusMsg({ kind: "error", text: humanErrorMessage(e, t, t("support.closeFail")) });
    } finally {
      setClosing(false);
    }
  };

  const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : `\u2066${d.toLocaleDateString(isArabic ? "ar-SD" : "en-US")}\u2069`;
  };

  const TicketMeta = ({ ticket }: { ticket: SupportTicket }) => (
    <View style={styles.metaRow}>
      <SupportPriorityBadge priority={ticket.priority} />
      <Text style={styles.metaText}>{t(SUPPORT_STATUS_LABEL_KEY[ticket.status])}</Text>
      <Text style={styles.metaText}>{t("support.sla", { hours: ticket.slaHours })}</Text>
      <Text style={styles.metaText}>{fmtDate(ticket.createdAt)}</Text>
    </View>
  );

  const StatusBanner = statusMsg ? (
    <View style={[styles.statusBanner, statusMsg.kind === "error" ? styles.statusError : styles.statusSuccess]} accessibilityLiveRegion="polite">
      <Ionicons name={statusMsg.kind === "error" ? "alert-circle-outline" : "checkmark-circle-outline"} size={16} color={statusMsg.kind === "error" ? colors.error : colors.success} />
      <Text style={[styles.statusText, { color: statusMsg.kind === "error" ? colors.error : colors.success }]}>{statusMsg.text}</Text>
      <Pressable onPress={() => setStatusMsg(null)} hitSlop={8} accessibilityRole="button" accessibilityLabel={isArabic ? "إغلاق الرسالة" : "Dismiss"}>
        <Ionicons name="close" size={16} color={colors.onSurfaceVariant} />
      </Pressable>
    </View>
  ) : null;

  if (openTicket) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {StatusBanner}
        <Pressable style={styles.backRow} onPress={() => setOpenTicket(null)} accessibilityRole="button" accessibilityLabel={t("support.backToList")}>
          <Ionicons name={isArabic ? "arrow-forward" : "arrow-back"} size={18} color={colors.secondary} />
          <Text style={styles.backText}>{t("support.backToList")}</Text>
        </Pressable>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{openTicket.subject}</Text>
          <TicketMeta ticket={openTicket} />
          <Text style={styles.metaText}>
            {t(SUPPORT_CATEGORY_LABEL_KEY[openTicket.category] ?? "support.catGeneral")}
          </Text>
          <Text style={styles.bodyText}>{openTicket.body}</Text>
        </View>

        {threadLoading ? (
          <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.lg }} />
        ) : (
          replies.map((r) => (
            <View key={r.id} style={[styles.replyCard, r.isAdmin ? styles.replyAdmin : styles.replyMine]}>
              <Text style={styles.replyAuthor}>{r.isAdmin ? t("support.team") : t("support.you")}</Text>
              <Text style={styles.bodyText}>{r.body}</Text>
              <Text style={styles.metaText}>{fmtDate(r.createdAt)}</Text>
            </View>
          ))
        )}

        {openTicket.status === "closed" ? (
          <Text style={styles.closedNote}>{t("support.closedNote")}</Text>
        ) : (
          <>
            <TextInput
              style={[styles.input, styles.multiline]}
              value={replyText}
              onChangeText={setReplyText}
              placeholder={t("support.replyPlaceholder")}
              placeholderTextColor={colors.onSurfaceVariant}
              multiline
            />
            <PrimaryButton
              label={t("support.reply")}
              onPress={sendReply}
              loading={replying}
              disabled={!replyText.trim()}
              style={{ marginTop: spacing.sm }}
            />
            <PrimaryButton
              label={t("support.closeTicket")}
              variant="outline"
              onPress={close}
              loading={closing}
              style={{ marginTop: spacing.sm }}
            />
          </>
        )}
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {StatusBanner}
      <Text style={styles.title}>{t("support.title")}</Text>
      <Text style={styles.subtitle}>{t("support.subtitle")}</Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t("support.newTicket")}</Text>
        <Text style={styles.label}>{t("support.subject")}</Text>
        <TextInput
          style={styles.input}
          value={subject}
          onChangeText={setSubject}
          placeholder={t("support.subjectPlaceholder")}
          placeholderTextColor={colors.onSurfaceVariant}
        />
        <Text style={styles.label}>{t("support.category")}</Text>
        <View style={styles.chipRow}>
          {SUPPORT_CATEGORIES.map((c) => (
            <Chip
              key={c}
              label={t(SUPPORT_CATEGORY_LABEL_KEY[c])}
              active={category === c}
              onPress={() => setCategory(c)}
            />
          ))}
        </View>
        <Text style={styles.label}>{t("support.body")}</Text>
        <TextInput
          style={[styles.input, styles.multiline]}
          value={body}
          onChangeText={setBody}
          placeholder={t("support.bodyPlaceholder")}
          placeholderTextColor={colors.onSurfaceVariant}
          multiline
        />
        <PrimaryButton
          label={t("support.send")}
          onPress={create}
          loading={creating}
          style={{ marginTop: spacing.md }}
        />
      </View>

      <Text style={styles.sectionTitle}>{t("support.myTickets")}</Text>
      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.lg }} />
      ) : loadError ? (
        <View style={styles.card}>
          <Text style={styles.bodyText}>{loadError}</Text>
          <PrimaryButton label={t("profile.tryAgain")} variant="outline" onPress={load} style={{ marginTop: spacing.sm }} />
        </View>
      ) : tickets.length === 0 ? (
        <Text style={styles.emptyText}>{t("support.empty")}</Text>
      ) : (
        tickets.map((ticket) => (
          <Pressable key={ticket.id} style={({ pressed }) => [styles.card, pressed && styles.cardPressed]} onPress={() => openThread(ticket)} accessibilityRole="button" accessibilityLabel={ticket.subject}>
            <View style={styles.ticketHeader}>
              <Text style={styles.ticketSubject} numberOfLines={2}>
                {ticket.subject}
              </Text>
              <Ionicons
                name={isArabic ? "chevron-back" : "chevron-forward"}
                size={18}
                color={colors.outlineVariant}
              />
            </View>
            <TicketMeta ticket={ticket} />
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}

function createStyles(isArabic: boolean, bottomInset: number) {
  const dir = isArabic ? "row-reverse" : "row";
  const align = isArabic ? "right" : "left";
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { padding: spacing.containerMargin, paddingBottom: bottomInset + spacing.xl },
    title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: align },
    subtitle: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: align, marginTop: spacing.xs, marginBottom: spacing.lg },
    sectionTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: align, marginTop: spacing.lg, marginBottom: spacing.sm },
    card: {
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.md,
      gap: spacing.xs,
    },
    cardTitle: { fontSize: typography.bodyLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: align },
    label: { fontSize: typography.labelSm.fontSize, fontWeight: "600", color: colors.onSurfaceVariant, textAlign: align, marginTop: spacing.sm },
    input: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      color: colors.onSurface,
      fontSize: typography.bodyMd.fontSize,
      textAlign: align,
      backgroundColor: colors.surfaceContainerLowest,
    },
    multiline: { minHeight: 96, textAlignVertical: "top" },
    chipRow: { flexDirection: dir, flexWrap: "wrap", gap: spacing.xs },
    ticketHeader: { flexDirection: dir, alignItems: "center", gap: spacing.sm },
    ticketSubject: { flex: 1, fontSize: typography.bodyLg.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: align },
    metaRow: { flexDirection: dir, alignItems: "center", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
    metaText: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: align },
    bodyText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurface, textAlign: align, marginTop: spacing.xs },
    emptyText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: align },
    backRow: { flexDirection: dir, alignItems: "center", gap: spacing.xs, marginBottom: spacing.md, minHeight: 44 },
    cardPressed: { opacity: 0.75 },
    statusBanner: { flexDirection: dir, alignItems: "center", gap: spacing.sm, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginBottom: spacing.md },
    statusError: { backgroundColor: colors.errorContainer, borderColor: colors.error },
    statusSuccess: { backgroundColor: "rgba(46,125,50,0.10)", borderColor: colors.success },
    statusText: { flex: 1, fontSize: 13, lineHeight: 19, textAlign: align, fontWeight: "600" },
    backText: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.secondary },
    replyCard: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.sm,
      gap: 2,
    },
    replyAdmin: { backgroundColor: colors.secondaryContainer },
    replyMine: { backgroundColor: colors.surfaceContainerLowest },
    replyAuthor: { fontSize: typography.labelSm.fontSize, fontWeight: "700", color: colors.onSurfaceVariant, textAlign: align },
    closedNote: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: align, marginTop: spacing.md },
  });
}
