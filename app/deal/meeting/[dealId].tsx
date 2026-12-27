import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator, Linking, Platform, Share } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { WebView } from "react-native-webview";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../../src/theme/tokens";
import { getDataService } from "../../../src/lib/dataService";
import type { DealWitness } from "../../../src/lib/types";
import { useT } from "../../../src/lib/i18n";
import { useIsArabic } from "../../../src/lib/language";

/**
 * الاجتماع الإلزامي قبل التوقيع (شاهدان + الأطراف + المحامي).
 * الرابط يُولَّد تلقائيًا عند أول دخول (غرفة MiroTalk مجانية بلا تسجيل لأي طرف) — لا يكتبه
 * أحد يدويًا. يصل الجميع بإشعار، ويستلمه الشاهد في صفحة دعوته. على الجوال يُفتح في المتصفح
 * (أوثق للكاميرا والميكروفون من WebView)، وعلى الويب يُضمَّن داخل الصفحة.
 * الشاشة تُحدِّث حالة الحضور كل 15 ثانية فيرى الأطراف من حضر من الشاهدين.
 */
const REFRESH_MS = 15000;

export default function DealMeetingScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [link, setLink] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [witnesses, setWitnesses] = useState<DealWitness[]>([]);
  const [myName, setMyName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [witnessError, setWitnessError] = useState(false);

  const refresh = useCallback(async () => {
    if (!dealId) return;
    const deal = await svc.getDeal(dealId);
    if (!deal) throw new Error("not_found");
    let current = deal.meetingLink ?? null;
    if (!current) {
      // لا رابط بعد: يُولَّد الآن (طرف/محامٍ مكلَّف/موظف فقط؛ غيرهم يُرفض خادميًا).
      current = await svc.ensureDealMeeting(dealId);
    }
    setLink(current);
    setHeld(deal.meetingHeld === true);
    svc.listDealWitnesses(dealId).then((w) => { setWitnesses(w); setWitnessError(false); }).catch(() => setWitnessError(true));
  }, [dealId, svc]);

  useEffect(() => {
    if (!dealId) { setError(t("contract.loadFail")); setLoading(false); return; }
    let cancelled = false;
    (async () => {
      try {
        await refresh();
        const me = await svc.getProfile(svc.currentUserId).catch(() => null);
        if (!cancelled) setMyName(me?.fullName ?? "");
      } catch (e) {
        if (!cancelled) setError(e instanceof Error && e.message.startsWith("meeting_stage") ? t("meeting.stageNotReady") : t("contract.loadFail"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    const timer = setInterval(() => {
      refresh().catch(() => {});
    }, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refresh, svc, t]);

  // الاسم يظهر لباقي الحاضرين داخل الغرفة؛ الكاميرا والصوت مفعّلان افتراضيًا.
  const joinUrl = useMemo(() => {
    if (!link) return null;
    const sep = link.includes("?") ? "&" : "?";
    const name = myName ? `&name=${encodeURIComponent(myName)}` : "";
    return `${link}${sep}audio=1&video=1&screen=0&notify=0${name}`;
  }, [link, myName]);

  const shareLink = async () => {
    if (!link) return;
    try {
      await Share.share({ message: link });
    } catch {
      // لا يمنع شيء إن ألغى المستخدم المشاركة.
    }
  };

  if (loading) {
    return (
      <View style={styles.screen}>
        <ActivityIndicator size="large" color={colors.secondary} style={{ marginTop: 60 }} />
      </View>
    );
  }

  if (error || !link || !joinUrl) {
    return (
      <View style={styles.screen}>
        <View style={styles.card}>
          <View style={styles.successIcon}>
            <Ionicons name="videocam-off-outline" size={44} color={colors.onSurfaceVariant} />
          </View>
          <Text testID="qa-meeting-title" style={styles.header}>{t("meeting.title")}</Text>
          <Text style={styles.hint}>{error ?? t("meeting.requiredMsg")}</Text>
          <Pressable style={styles.primaryButton} onPress={() => router.back()}>
            <Text style={styles.primaryButtonText}>{t("videocall.closeButton")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const presentCount = witnesses.filter((w) => w.presentAtMeeting === true).length;

  return (
    <View style={styles.screen}>
      <View style={styles.topbar}>
        <Text testID="qa-meeting-title" style={styles.topbarTitle} numberOfLines={1}>
          {t("meeting.title")}
        </Text>
        <Pressable style={styles.iframeBtn} onPress={shareLink}>
          <Ionicons name="share-outline" size={15} color={colors.secondary} />
          <Text style={styles.iframeBtnText}>{t("meeting.shareLink")}</Text>
        </Pressable>
      </View>

      <View style={styles.statusBar}>
        <Ionicons
          name={held ? "checkmark-circle" : "lock-closed"}
          size={15}
          color={held ? colors.secondary : colors.onSurfaceVariant}
        />
        <Text style={[styles.statusText, held && styles.statusHeld]}>
          {held ? t("meeting.held") : t("meeting.notHeld")}
        </Text>
      </View>

      <Pressable style={styles.joinBtn} onPress={() => Linking.openURL(joinUrl).catch(() => setError(t("contract.loadFail")))} accessibilityRole="button">
        <Ionicons name="videocam" size={20} color={colors.onSecondary} />
        <Text style={styles.joinBtnText}>{t("meeting.joinNow")}</Text>
      </Pressable>
      <Text style={styles.hint}>{t("meeting.freeNoLoginHint")}</Text>

      <View style={styles.card2}>
        <Text style={styles.sectionTitle}>
          {t("meeting.witnessesCount", { present: presentCount, total: witnesses.length })}
        </Text>
        {witnessError ? (
          <Text style={styles.hint}>{t("mylistings.genericError")}</Text>
        ) : witnesses.length === 0 ? (
          <Text style={styles.hint}>{t("witness.empty")}</Text>
        ) : (
          witnesses.map((w) => (
            <View key={w.id} style={styles.witnessRow}>
              <Ionicons
                name={w.presentAtMeeting ? "checkmark-circle" : "time-outline"}
                size={16}
                color={w.presentAtMeeting ? colors.secondary : colors.onSurfaceVariant}
              />
              <Text style={styles.witnessName}>{w.fullName}</Text>
              <Text style={styles.witnessState}>
                {w.presentAtMeeting ? t("meeting.witnessPresent") : t("meeting.witnessWaiting")}
              </Text>
            </View>
          ))
        )}
        <Text style={styles.hint}>{t("meeting.staffConfirmsHint")}</Text>
      </View>

      {Platform.OS === "web" ? (
        <View style={styles.player}>
          <WebView
            source={{ uri: joinUrl }}
            style={styles.webview}
            javaScriptEnabled
            domStorageEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            startInLoadingState
            renderLoading={() => (
              <View style={styles.loading}>
                <ActivityIndicator size="large" color={colors.secondary} />
                <Text style={styles.hint}>{t("videocall.loading")}</Text>
              </View>
            )}
          />
        </View>
      ) : null}
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  joinBtn: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  joinBtnText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyLg.fontSize },
  card2: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  sectionTitle: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  witnessRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.xs },
  witnessName: { flex: 1, color: colors.onSurface, fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left" },
  witnessState: { color: colors.onSurfaceVariant, fontSize: 12 },
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56, paddingHorizontal: spacing.containerMargin, gap: spacing.md },
  topbar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  topbarTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, flex: 1 },
  iframeBtn: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
  },
  iframeBtnText: { color: colors.secondary, fontWeight: "700", fontSize: 12 },
  statusBar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    backgroundColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  statusText: { color: colors.onSurfaceVariant, fontWeight: "600", fontSize: 13 },
  statusHeld: { color: colors.secondary },
  hint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
  player: { flex: 1, borderRadius: radius.lg, overflow: "hidden", backgroundColor: "#0B0F14" },
  webview: { flex: 1 },
  loading: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: spacing.sm, backgroundColor: "#0B0F14" },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    padding: spacing.md,
    gap: spacing.sm,
  },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  successIcon: { alignItems: "center", marginTop: spacing.sm },
  primaryButton: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  });
}
