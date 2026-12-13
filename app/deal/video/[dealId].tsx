import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator, TextInput, Linking } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { WebView } from "react-native-webview";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../../src/theme/tokens";
import { getDataService } from "../../../src/lib/dataService";
import { useT } from "../../../src/lib/i18n";
import { useIsArabic } from "../../../src/lib/language";

const SESSION_SECONDS = 3 * 60; // 3 دقائق

/** يضيف اسم الحاضر وتفعيل الكاميرا/الصوت لرابط الغرفة (MiroTalk) — لا يؤثر على روابط المزوّدين الآخرين. */
function withJoinParams(link: string, name: string): string {
  const sep = link.includes("?") ? "&" : "?";
  const n = name ? `&name=${encodeURIComponent(name)}` : "";
  return `${link}${sep}audio=1&video=1&screen=0&notify=0${n}`;
}

function secondsToClock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * جلسة التوقيع بالفيديو (3 دقائق) بين أطراف الصفقة عند مرحلة العقد.
 * الرابط يُولَّد تلقائيًا (غرفة MiroTalk مجانية بلا تسجيل) وهو نفسه رابط اجتماع الشهود؛
 * لا حاجة لأن يلصق أحد رابط Google Meet يدويًا. الأدمن ما زال يستطيع استبداله يدويًا.
 * تُفتح الجلسة داخل WebView مع زر "فتح في المتصفح" بديلًا (أوثق للكاميرا على الجوال).
 * العدّاد يغلق الجلسة إجباريًا عند الصفر، وتُسجَّل أحداث started/ended في
 * سجل التدقيق عبر svc.videoCallEvent.
 */
export default function DealVideoCallScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [secondsLeft, setSecondsLeft] = useState(SESSION_SECONDS);
  const [ended, setEnded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [link, setLink] = useState<string | null>(null);
  const [linkInput, setLinkInput] = useState("");
  const [canSetLink, setCanSetLink] = useState(false);
  const [saving, setSaving] = useState(false);
  const [myName, setMyName] = useState("");
  const [joined, setJoined] = useState(false);
  const startedRef = useRef(false);
  const endedReportedRef = useRef(false);
  const linkRef = useRef<string | null>(null);
  linkRef.current = link;

  useEffect(() => {
    if (!dealId) { setLoadError(t("contract.loadFail")); setLoading(false); return; }
    let cancelled = false;
    (async () => {
      try {
        const deal = await svc.getDeal(dealId);
        if (cancelled) return;
        if (!deal) {
          setLoadError(t("contract.loadFail"));
        } else {
          // الرابط نفسه الذي يستخدمه اجتماع الشهود (عمود واحد): يُولَّد تلقائيًا إن لم يوجد
          // بدل أن يلصقه أحد يدويًا من Google Meet.
          let current = deal.meetingLink ?? null;
          if (!current) {
            current = await svc.ensureDealMeeting(dealId).catch(() => null);
          }
          setLink(current);
          setLinkInput(current ?? "");
          const uid = svc.currentUserId;
          const profile = await svc.getProfile(uid).catch(() => null);
          if (cancelled) return;
          setMyName(profile?.fullName ?? "");
          // إنشاء/تعديل رابط الاجتماع مخصص لأدمن المنصة فقط — الأطراف يفتحون الرابط
          // بعد إعداده ولا يملكون كتابته.
          setCanSetLink(Boolean(profile?.isAdmin));
        }
      } catch {
        if (!cancelled) setLoadError(t("contract.loadFail"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dealId, svc, t]);

  const reportEnded = useCallback(async () => {
    if (!dealId || endedReportedRef.current) return;
    endedReportedRef.current = true;
    try {
      await svc.videoCallEvent(dealId, "ended");
    } catch {
      // لا نقطع الإغلاق على خطأ تدقيق مؤقت.
    }
  }, [dealId, svc]);

  useEffect(() => {
    if (!dealId || !linkRef.current || !joined) return;
    const started = async () => {
      try {
        await svc.videoCallEvent(dealId, "started");
      } catch {
        // لا يمنع فتح الجلسة خطأ تسجيل حدث.
      }
    };
    void started();
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setEnded(true);
          void reportEnded();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      clearInterval(timer);
      void reportEnded();
    };
  }, [dealId, svc, reportEnded, link, joined]);

  const handleLoadEnd = useCallback(() => {
    if (!startedRef.current) startedRef.current = true;
    setJoined(true);
  }, []);

  const saveLink = async () => {
    if (!dealId || !linkInput.trim()) return;
    let parsed: URL;
    try { parsed = new URL(linkInput.trim()); } catch { setLoadError(t("meeting.linkFail")); return; }
    if (parsed.protocol !== "https:") { setLoadError(t("meeting.linkFail")); return; }
    setSaving(true);
    try {
      await svc.setDealMeetingLink(dealId, linkInput.trim());
      setLoadError(null);
      setLink(linkInput.trim());
    } catch {
      setLoadError(t("meeting.linkFail"));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.screen}>
        <ActivityIndicator size="large" color={colors.secondary} style={{ marginTop: 60 }} />
      </View>
    );
  }

  if (ended) {
    return (
      <View style={styles.screen}>
        <View style={styles.card}>
          <View style={styles.successIcon}>
            <Ionicons name="stop-circle" size={44} color={colors.secondary} />
          </View>
          <Text style={styles.header}>{t("videocall.endedTitle")}</Text>
          <Text style={styles.hint}>{t("videocall.endedMsg")}</Text>
          <Pressable style={styles.primaryButton} onPress={() => router.back()}>
            <Text style={styles.primaryButtonText}>{t("videocall.closeButton")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (loadError && !link) {
    return (
      <View style={styles.screen}>
        <View style={styles.card}>
          <Text style={styles.header}>{t("videocall.noLinkTitle")}</Text>
          <Text style={styles.hint}>{loadError}</Text>
          <Pressable style={styles.secondaryButton} onPress={() => router.back()}>
            <Text style={styles.secondaryButtonText}>{t("videocall.closeButton")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (!link && !canSetLink) {
    return (
      <View style={styles.screen}>
        <View style={styles.card}>
          <View style={styles.successIcon}>
            <Ionicons name="videocam-off-outline" size={44} color={colors.onSurfaceVariant} />
          </View>
          <Text style={styles.header}>{t("videocall.noLinkTitle")}</Text>
          <Text style={styles.hint}>{t("videocall.noLinkMsg")}</Text>
          <Pressable style={styles.primaryButton} onPress={() => router.back()}>
            <Text style={styles.primaryButtonText}>{t("videocall.closeButton")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (!link) {
    return (
      <View style={styles.screen}>
        <Text style={styles.header}>{t("videocall.setupTitle")}</Text>
        <Text style={styles.hint}>{t("videocall.setupHint")}</Text>

        <Text style={styles.sectionLabel}>{t("videocall.createMeet")}</Text>
        <Pressable style={styles.providerRow} onPress={() => Linking.openURL("https://meet.new")}>
          <Ionicons name="videocam" size={18} color={colors.secondary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.providerTitle}>{t("videocall.createMeet")}</Text>
            <Text style={styles.providerHint}>{t("videocall.meetHint")}</Text>
          </View>
          <View style={styles.meetBadge}>
            <Text style={styles.meetBadgeText}>{t("videocall.meetRecommended")}</Text>
          </View>
        </Pressable>

        <Text style={styles.sectionLabel}>{t("videocall.createZoom")}</Text>
        <Pressable style={styles.providerRow} onPress={() => Linking.openURL("https://zoom.us/start/videomeeting")}>
          <Ionicons name="videocam-outline" size={18} color={colors.onSurfaceVariant} />
          <View style={{ flex: 1 }}>
            <Text style={styles.providerTitle}>{t("videocall.createZoom")}</Text>
            <Text style={styles.providerHint}>{t("videocall.zoomHint")}</Text>
          </View>
        </Pressable>

        <Text style={styles.sectionLabel}>{t("meeting.linkLabel")}</Text>
        <TextInput
          style={styles.input}
          value={linkInput}
          onChangeText={setLinkInput}
          placeholder={t("videocall.pasteLink")}
          placeholderTextColor={colors.onSurfaceVariant}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!saving}
        />
        <Pressable style={styles.primaryButton} onPress={saveLink} disabled={saving || !linkInput.trim()}>
          <Text style={styles.primaryButtonText}>
            {saving ? t("meeting.linkSaving", {}) : t("videocall.saveAndContinue")}
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.topbar}>
        <Text style={styles.topbarTitle} numberOfLines={1}>
          {t("videocall.title")}
        </Text>
        <Pressable style={styles.iframeBtn} onPress={() => { setJoined(true); Linking.openURL(withJoinParams(link, myName)).catch(() => setLoadError(t("videocall.loadError"))); }} accessibilityRole="button">
          <Ionicons name="open-outline" size={15} color={colors.secondary} />
          <Text style={styles.iframeBtnText}>{t("meeting.openInBrowser")}</Text>
        </Pressable>
        <View style={styles.timerPill}>
          <Ionicons name="timer-outline" size={14} color={colors.onSecondaryContainer} />
          <Text style={styles.timerText}>{secondsToClock(secondsLeft)}</Text>
        </View>
      </View>

      {loadError ? (
        <View style={styles.card}>
          <Text style={styles.hint}>{loadError}</Text>
          <Pressable style={styles.secondaryButton} onPress={() => router.back()}>
            <Text style={styles.secondaryButtonText}>{t("videocall.closeButton")}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.player}>
          <WebView
            source={{ uri: withJoinParams(link, myName) }}
            style={styles.webview}
            onLoadEnd={handleLoadEnd}
            onError={() => setLoadError(t("videocall.loadError"))}
            onHttpError={() => setLoadError(t("videocall.loadError"))}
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
      )}

      <Pressable style={styles.endButton} onPress={() => { setEnded(true); void reportEnded(); }}>
        <Ionicons name="call" size={16} color={colors.onError} />
        <Text style={styles.endButtonText}>{t("videocall.endButton")}</Text>
      </Pressable>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56, paddingHorizontal: spacing.containerMargin, gap: spacing.md },
  topbar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  topbarTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, flex: 1 },
  timerPill: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
  },
  timerText: { color: colors.onSecondaryContainer, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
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
  player: { flex: 1, borderRadius: radius.lg, overflow: "hidden", backgroundColor: "#0B0F14" },
  webview: { flex: 1 },
  loading: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: spacing.sm, backgroundColor: "#0B0F14" },
  endButton: {
    backgroundColor: colors.error,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  endButtonText: { color: colors.onError, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    padding: spacing.md,
    gap: spacing.sm,
  },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  sectionLabel: { fontSize: 12, fontWeight: "600", color: colors.onSurfaceVariant, marginTop: spacing.xs, textAlign: isArabic ? "right" : "left" },
  hint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
  successIcon: { alignItems: "center", marginTop: spacing.sm },
  providerRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.surfaceContainerLowest,
  },
  providerTitle: { fontWeight: "700", fontSize: typography.bodyMd.fontSize, color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  providerHint: { color: colors.onSurfaceVariant, fontSize: 12, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
  meetBadge: {
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  meetBadgeText: { color: colors.onSecondaryContainer, fontSize: 12, fontWeight: "700" },
  input: {
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.onSurface,
    fontSize: typography.bodyMd.fontSize,
    textAlign: isArabic ? "right" : "left",
    backgroundColor: colors.surfaceContainerLowest,
  },
  primaryButton: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  secondaryButton: {
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    alignItems: "center",
  },
  secondaryButtonText: { color: colors.secondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  });
}