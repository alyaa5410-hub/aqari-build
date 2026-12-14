import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { View, Text, StyleSheet, Pressable, ActivityIndicator, Image, Platform, ScrollView } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { WebView } from "react-native-webview";
import * as ScreenCapture from "expo-screen-capture";
import * as Sharing from "expo-sharing";
import { BlurView } from "expo-blur";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getDataService } from "../../src/lib/dataService";
import type { DocumentViewSession, PropertyDocumentKind } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { getCurrentSession } from "../../src/lib/authService";
import { humanErrorMessage } from "../../src/components/humanError";
import { notifyAlert } from "../../src/lib/dialogs";

/** صلاحية جلسة المشاهدة الخادمية (ثوانٍ) — تُجدَّد ذاتيًا قبل الانتهاء. */
const VIEW_TTL_SECONDS = 900;
/** صلاحية الرابط الموقّع من Storage REST — أقصر من الجلسة دائمًا. */
const URL_TTL_SECONDS = Math.min(300, VIEW_TTL_SECONDS - 120);
/** نجدّد قبل الانتهاء بـ90 ثانية. */
const RENEW_BEFORE_MS = 90_000;
/** دورية فحص التجديد. */
const CHECK_INTERVAL_MS = 15_000;
/** دورية تحديث العدّاد. */
const TICK_INTERVAL_MS = 1_000;
/** شدّة ضبابية المعاينة (0-100). */
const blurIntensity = 70;

const KIND_LABELS: Record<PropertyDocumentKind, string> = {
  title: "docview.kindTitle",
  contract: "docview.kindContract",
  authorization: "docview.kindAuthorization",
  watermark_proof: "docview.kindWatermarkProof",
  other: "docview.kindOther",
};

/** أدوار المشاهد التي تُحسب خادميًا وتُرسم داخل الكليشيه. */
const ROLE_LABELS: Record<string, string> = {
  owner: "docview.roleOwner",
  seller: "docview.roleSeller",
  buyer: "docview.roleBuyer",
  lawyer: "docview.roleLawyer",
  staff: "docview.roleStaff",
  participant: "docview.roleParticipant",
  viewer: "docview.roleViewer",
};

function formatWmTime(iso: string | undefined): string {
  try {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return new Date().toLocaleString();
    return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return "";
  }
}

function isPdfish(session: DocumentViewSession) {
  return /\.pdf$/i.test(session.fileName) || session.kind === "contract";
}

/**
 * ترجمة الخطأ الخام إلى رسالة عربية قابلة للفهم.
 *
 * السبب الحقيقي الأكثر شيوعًا لفشل فتح الصك ليس صلاحيات RLS إطلاقًا: سجل
 * المستند موجود ومرئي للطرفين، لكن الملف نفسه غير محفوظ في Storage (لم يكتمل
 * الرفع أو حُذف)، وعندها يفشل createSignedUrl دائمًا بينما تعطي الواجهة رسالة
 * عامة تدفع المستخدم لإعادة المحاولة بلا جدوى. هذة الدالة تفرّق بين الحالتين.
 */
function docErrorKey(raw: string | null): string {
  const m = (raw ?? "").toLowerCase();
  if (
    m.includes("not found") ||
    m.includes("does not exist") ||
    m.includes("no such file") ||
    m.includes("resource was not found") ||
    m.includes("404")
  ) {
    return "docview.errMissingFile";
  }
  if (
    m.includes("row-level security") ||
    m.includes("permission") ||
    m.includes("unauthorized") ||
    m.includes("not authorized") ||
    m.includes("violates")
  ) {
    return "docview.errPermission";
  }
  if (m.includes("session") || m.includes("jwt") || m.includes("token")) {
    return "docview.errSession";
  }
  return "docview.loadFail";
}

/** JWT المستخدم الحالي لتأمين الطلب عند البوابة (verify_jwt) — يعيد null في وضع mock. */
async function currentJwt(): Promise<string | null> {
  try {
    const s = await getCurrentSession();
    return s && "access_token" in s && typeof s.access_token === "string" ? s.access_token : null;
  } catch {
    return null;
  }
}

export default function SecureDocumentScreen() {
  const { docId } = useLocalSearchParams<{ docId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [session, setSession] = useState<DocumentViewSession | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  // للـ PDF: نعرض الكليشيه الخادمي (render-doc: نصوص عربية مرسومة + العلامة
  // المائية مطبوعة في الملف) بدل الرابط الموقّع + الطبقة المحلية.
  const [renderUrl, setRenderUrl] = useState<string | null>(null);
  /** JWT يرفق في ترويسة Authorization عند فتح الكليشيه في WebView. */
  const [renderAuth, setRenderAuth] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renewing, setRenewing] = useState(false);
  const [expired, setExpired] = useState(false);
  const [msLeft, setMsLeft] = useState<number>(0);
  const [ending, setEnding] = useState(false);
  /** المعاينة الضبابية افتراضيًا — يُكشَف التفاصيل فقط عند الطلب (حماية إضافية). */
  const [blurred, setBlurred] = useState(true);
  /** تكبير الصورة (1–4) مع تمرير — صك صغير الخط يُقرأ أخيرًا (المرحلة 14). */
  const [zoom, setZoom] = useState(1);
  const [areaSize, setAreaSize] = useState({ width: 0, height: 0 });
  const [downloading, setDownloading] = useState(false);
  const lastTapRef = useRef(0);
  // يُفعَّل FLAG_SECURE (منع السكرين شوت/تصوير الشاشة) أثناء عرض المستند.
  const [captureLocked, setCaptureLocked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (Platform.OS !== "web") await ScreenCapture.preventScreenCaptureAsync();
        if (!cancelled) setCaptureLocked(true);
      } catch {
        // غير مدعوم/فشل — نعوّل على العلامة المائية.
      }
    })();
    return () => {
      cancelled = true;
      try {
        if (Platform.OS !== "web") ScreenCapture.allowScreenCaptureAsync().catch(() => undefined);
      } catch {
        // تجاهل.
      }
    };
  }, []);

  /** نص الكليشيه الديناميكي — يُبنى من بيانات الجلسة الخادمية (لا يُزوّر محليًا). */
  const watermarkText = useMemo(() => {
    if (!session) return "عقاري";
    const roleKey = ROLE_LABELS[session.viewerRole] ?? "docview.roleViewer";
    const role = t(roleKey);
    const viewer = session.viewerName || "—";
    const deal = session.dealId
      ? `${t("docview.wmDeal")} ${session.dealId.replace(/-/g, "").slice(0, 6).toUpperCase()}`
      : "—";
    const stamp = formatWmTime(session.startedAt);
    const ses = session.sessionId.replace(/^vsess_/, "").slice(0, 6).toUpperCase();
    return `عقاري · ${viewer} · ${role} · ${deal} · ${stamp} · ${t("docview.wmSession")} ${ses}`;
  }, [session, t]);

  const sessionRef = useRef<DocumentViewSession | null>(null);
  const urlExpiresAtRef = useRef<number>(0);
  const bootingRef = useRef<boolean>(false);

  const endCurrentSession = useCallback(() => {
    const s = sessionRef.current;
    sessionRef.current = null;
    if (s) svc.endDocumentView(s.sessionId).catch(() => undefined);
  }, [svc]);

  /** يبدأ جلسة جديدة ويوقّع الرابط. */
  const startFresh = useCallback(async (): Promise<boolean> => {
    if (!docId) return false;
    const s = await svc.startDocumentView(docId, VIEW_TTL_SECONDS);
    const url = await svc.getDocumentSignedUrl(s.filePath, URL_TTL_SECONDS);
    sessionRef.current = s;
    urlExpiresAtRef.current = Date.now() + URL_TTL_SECONDS * 1000;
    setSession(s);
    setSignedUrl(url);
    setRenderUrl(isPdfish(s) ? svc.renderDocumentUrl(docId, s.sessionToken) : null);
    if (isPdfish(s)) setRenderAuth(await currentJwt());
    setExpired(false);
    setMsLeft(Date.parse(s.expiresAt) - Date.now());
    return true;
  }, [docId, svc]);

  /** تجديد ذاتي: إما نوقّع رابطًا جديدًا والجلسة ما زالت صالحة، أو نفتح جلسة جديدة. */
  const renew = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    const now = Date.now();
    const exp = Date.parse(s.expiresAt);
    const urlExp = urlExpiresAtRef.current;
    try {
      if (!Number.isNaN(exp) && exp - now > RENEW_BEFORE_MS) {
        // للـ PDF نعرض عبر توكن الجلسة (render-doc) — لا نعيد توقيع رابط تخزين.
        if (isPdfish(s)) return;
        if (!Number.isNaN(urlExp) && urlExp - now > RENEW_BEFORE_MS) return;
        const url = await svc.getDocumentSignedUrl(s.filePath, URL_TTL_SECONDS);
        urlExpiresAtRef.current = Date.now() + URL_TTL_SECONDS * 1000;
        setSignedUrl(url);
        return;
      }
      setRenewing(true);
      await startFresh();
    } catch {
      // لا نقطع العرض فورًا على خطأ شبكة مؤقت — يلتقطه الفحص التالي.
    } finally {
      setRenewing(false);
    }
  }, [svc, startFresh]);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      if (!docId) { setError(t("docview.loadFail")); setLoading(false); return; }
      if (bootingRef.current) return;
      bootingRef.current = true;
      endCurrentSession();
      setLoading(true);
      setError(null);
      try {
        await startFresh();
      } catch (e) {
        // النص الخام (أخطاء Supabase/RSL الإنجليزية) لا يصل المستخدم إطلاقًا —
        // يبقى في الـ console للتشخيص، والواجهة تعرض رسالة محلية فقط.
        console.warn("doc_open_failed", e);
        if (!cancelled) setError(humanErrorMessage(e, t));
      } finally {
        bootingRef.current = false;
        if (!cancelled) setLoading(false);
      }
    };
    boot();
    const renewTimer = setInterval(renew, CHECK_INTERVAL_MS);
    const tickTimer = setInterval(() => {
      const s = sessionRef.current;
      if (!s) return;
      const left = Date.parse(s.expiresAt) - Date.now();
      setMsLeft(left);
      if (left <= 0) {
        // الجلسة منتهية فعلاً — أزلنا الرابط الموقّع.
        setExpired(true);
        setSignedUrl(null);
        sessionRef.current = null;
      }
    }, TICK_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(renewTimer);
      clearInterval(tickTimer);
      endCurrentSession();
    };
  }, [docId, renew, startFresh, endCurrentSession]);

  const exitSession = () => {
    if (ending) return;
    setEnding(true);
    endCurrentSession();
    if (router.canGoBack()) router.back();
    else router.replace("/deals");
  };

  const reopen = async () => {
    setLoading(true);
    setError(null);
    try {
      await startFresh();
    } catch (e) {
      console.warn("doc_open_failed", e);
      setError(humanErrorMessage(e, t));
    } finally {
      setLoading(false);
    }
  };

  /**
   * تنزيل مناسب: نسخة PDF بعلامة مائية من render-doc (موسومة بالمشاهد
   * والجلسة) — الأصل لا يُسلَّم. تتطلب جلسة مشاهدة نشطة خادميًا.
   */
  const downloadWatermarked = async () => {
    if (!docId || !session || downloading) return;
    setDownloading(true);
    try {
      const base = svc.renderDocumentUrl(docId, session.sessionToken);
      const url = `${base}${base.includes("?") ? "&" : "?"}download=1`;
      const jwt = await currentJwt();
      const headers = jwt ? { Authorization: `Bearer ${jwt}` } : undefined;
      if (Platform.OS === "web") {
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(`download_failed_${res.status}`);
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = objectUrl;
        a.download = "aqari-document-watermarked.pdf";
        a.click();
        URL.revokeObjectURL(objectUrl);
      } else {
        const { File, Paths } = await import("expo-file-system");
        const dest = new File(Paths.cache, `aqari-document-${Date.now()}.pdf`);
        const file = await File.downloadFileAsync(url, dest, { headers, idempotent: true });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", dialogTitle: t("docview.download") });
        }
      }
    } catch (e) {
      console.warn("doc_download_failed", e);
      notifyAlert(t("docview.download"), t("docview.downloadFail"));
    } finally {
      setDownloading(false);
    }
  };

  const secs = Math.max(0, Math.ceil(msLeft / 1000));
  const fadeExp = msLeft <= RENEW_BEFORE_MS;

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable onPress={exitSession} disabled={ending} style={styles.backButton} hitSlop={8}>
          <Ionicons name="close" size={22} color={colors.onSurface} />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t("docview.screenTitle")}
          </Text>
          {session && !expired && (
            <Text style={[styles.expiry, fadeExp && styles.expiryUrgent]}>
              {renewing ? t("docview.renewing") : t("docview.expiresIn", { secs })}
            </Text>
          )}
        </View>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.centerWrap}>
          <ActivityIndicator color={colors.secondary} />
          <Text style={styles.centerHint}>{t("docview.loading")}</Text>
        </View>
      ) : error ? (
        <View style={styles.centerWrap}>
          <Ionicons name="lock-closed-outline" size={36} color={colors.onSurfaceVariant} />
          <Text style={styles.centerTitle}>{t("docview.loadFail")}</Text>
          <Text style={styles.centerHint}>{t(docErrorKey(error))}</Text>
          <Pressable style={styles.primaryButton} onPress={reopen}>
            <Text style={styles.primaryButtonText}>{t("docview.reopen")}</Text>
          </Pressable>
          <Pressable style={[styles.secondaryButton, { marginTop: spacing.sm }]} onPress={exitSession}>
            <Text style={styles.secondaryButtonText}>{t("docview.endButton")}</Text>
          </Pressable>
        </View>
      ) : expired || !session || (isPdfish(session) ? !renderUrl : !signedUrl) ? (
        <View style={styles.centerWrap}>
          <Ionicons name="hourglass-outline" size={36} color={colors.onSurfaceVariant} />
          <Text style={styles.centerTitle}>{t("docview.expiredTitle")}</Text>
          <Text style={styles.centerHint}>{t("docview.expiredMsg")}</Text>
          <Pressable style={styles.primaryButton} onPress={reopen}>
            <Text style={styles.primaryButtonText}>{t("docview.reopen")}</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.docMeta}>
            <Text style={styles.docName} numberOfLines={1}>
              {t("docview.namedFile", { name: session.fileName })}
            </Text>
            <Text style={styles.docKind}>{t(KIND_LABELS[session.kind])}</Text>
          </View>

          <View
            style={styles.docArea}
            onLayout={(e) => setAreaSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
          >
            {isPdfish(session) ? (
              <WebView
                source={{
                  uri: renderUrl ?? "",
                  headers: renderAuth ? { Authorization: `Bearer ${renderAuth}` } : undefined,
                }}
                style={styles.webview}
                startInLoadingState
                javaScriptEnabled={false}
                originWhitelist={["*"]}
                setSupportMultipleWindows={false}
                scalesPageToFit
                setBuiltInZoomControls
                setDisplayZoomControls={false}
              />
            ) : (
              <>
                <ScrollView
                  style={styles.zoomScroll}
                  contentContainerStyle={{ height: Math.max(areaSize.height, 1) * zoom }}
                  maximumZoomScale={4}
                  minimumZoomScale={1}
                  bouncesZoom
                  showsVerticalScrollIndicator={zoom > 1}
                >
                  <ScrollView
                    horizontal
                    contentContainerStyle={{
                      width: Math.max(areaSize.width, 1) * zoom,
                      height: Math.max(areaSize.height, 1) * zoom,
                    }}
                    showsHorizontalScrollIndicator={zoom > 1}
                  >
                  <Pressable
                    style={{ width: "100%", height: "100%" }}
                    onPress={() => {
                      const now = Date.now();
                      if (now - lastTapRef.current < 300) setZoom((z) => (z > 1 ? 1 : 2.5));
                      lastTapRef.current = now;
                    }}
                  >
                    <Image
                      source={{ uri: signedUrl ?? undefined }}
                      style={styles.docImage}
                      resizeMode="contain"
                    />
                  </Pressable>
                  </ScrollView>
                </ScrollView>
                {blurred && (
                  <BlurView intensity={blurIntensity} style={styles.blurOverlay} pointerEvents="none" />
                )}
              </>
            )}
            <Watermark text={watermarkText} />
            {captureLocked && Platform.OS !== "web" && (
              <View style={styles.shieldBadge} pointerEvents="none">
                <Ionicons name="shield-checkmark-outline" size={13} color="#fff" />
                <Text style={styles.shieldText}>{t("docview.shielded")}</Text>
              </View>
            )}
            {!isPdfish(session) && (
              <Pressable
                style={[styles.revealButton, blurred ? styles.revealButtonWanted : styles.revealButtonActive]}
                onPress={() => setBlurred((v) => !v)}
                hitSlop={8}
              >
                <Ionicons name={blurred ? "eye-outline" : "eye-off-outline"} size={15} color={colors.onSecondary} />
                <Text style={styles.revealButtonText}>
                  {blurred ? t("docview.reveal") : t("docview.hideBlur")}
                </Text>
              </Pressable>
            )}
            {renewing && (
              <View style={styles.renewBadge}>
                <ActivityIndicator size="small" color={colors.secondary} />
                <Text style={styles.renewBadgeText}>{t("docview.renewing")}</Text>
              </View>
            )}
          </View>

          <View style={styles.footer}>
            {!isPdfish(session) && (
              <View style={styles.zoomRow}>
                <Pressable
                  style={styles.zoomButton}
                  onPress={() => setZoom((z) => Math.max(1, Math.round((z - 0.5) * 10) / 10))}
                  disabled={zoom <= 1}
                  accessibilityLabel={t("docview.zoomOut")}
                >
                  <Ionicons name="remove" size={18} color={colors.secondary} />
                </Pressable>
                <Pressable style={styles.zoomButton} onPress={() => setZoom(1)} accessibilityLabel={t("docview.zoomReset")}>
                  <Text style={styles.zoomLabel}>{Math.round(zoom * 100)}%</Text>
                </Pressable>
                <Pressable
                  style={styles.zoomButton}
                  onPress={() => setZoom((z) => Math.min(4, Math.round((z + 0.5) * 10) / 10))}
                  disabled={zoom >= 4}
                  accessibilityLabel={t("docview.zoomIn")}
                >
                  <Ionicons name="add" size={18} color={colors.secondary} />
                </Pressable>
              </View>
            )}
            <Pressable
              style={[styles.primaryButton, downloading && styles.disabled]}
              onPress={downloadWatermarked}
              disabled={downloading}
            >
              <Text style={styles.primaryButtonText}>
                {downloading ? t("docview.downloading") : t("docview.download")}
              </Text>
            </Pressable>
            <Text style={styles.footnote}>{t("docview.downloadHint")}</Text>
            <Text style={styles.footnote}>{t("docview.forensicHint")}</Text>
            <Text style={styles.footnote}>{t("docview.endHint")}</Text>
            <Pressable style={[styles.secondaryButton, ending && styles.disabled]} onPress={exitSession} disabled={ending}>
              <Text style={styles.secondaryButtonText}>{t("docview.endButton")}</Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

/** طبقة علامة مائية واضحة فوق المستند — كثيفة ومائلة ومتكررة حتى تفي بالغرض
 *  (خصوصًا عند تصوير المستند بجوالٍ آخر) — لا تلتقط اللمس (pointerEvents="none"). */
const watermarkPadding = Platform.OS === "web" ? 18 : 8;

const watermarkScene = StyleSheet.create({
  layer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    padding: watermarkPadding,
    gap: watermarkPadding,
  },
  label: {
    color: "rgba(20,50,70,0.92)",
    backgroundColor: "rgba(255,255,255,0.62)",
    borderWidth: 1,
    borderColor: "rgba(0,0,0,0.22)",
    borderRadius: 5,
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.2,
    lineHeight: 17,
    maxWidth: Platform.OS === "web" ? 300 : 250,
    paddingHorizontal: 6,
    paddingVertical: 2,
    textAlign: "center",
    transform: [{ rotate: "-32deg" }],
    opacity: 0.9,
    overflow: "hidden",
    textShadowColor: "rgba(255,255,255,0.85)",
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 2,
  },
  alt: {
    transform: [{ rotate: "28deg" }],
  },
});

function Watermark({ text }: { text: string }) {
  // شبكة كثيفة تغطي كامل المستند (فعالة حتى مع تصوير خارجيّ بجوالٍ آخر).
  const items = useMemo(() => Array.from({ length: 24 }, (_, i) => i), []);
  return (
    <View pointerEvents="none" style={watermarkScene.layer}>
      {items.map((i) => (
        <Text
          key={i}
          style={[watermarkScene.label, i % 2 === 1 && watermarkScene.alt]}
          numberOfLines={3}
        >
          {text}
        </Text>
      ))}
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.background,
      paddingTop: 56,
      paddingHorizontal: spacing.containerMargin,
      gap: spacing.md,
    },
    header: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.sm,
    },
    backButton: {
      width: 36,
      height: 36,
      borderRadius: radius.md,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
    },
    headerText: { flex: 1, gap: 2 },
    headerTitle: {
      fontSize: typography.headlineMd.fontSize,
      fontWeight: "700",
      color: colors.onSurface,
      textAlign: isArabic ? "right" : "left",
    },
    headerSpacer: { width: 36 },
    expiry: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    expiryUrgent: { color: colors.error, fontWeight: "700" },
    centerWrap: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, paddingBottom: 80 },
    centerTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
    centerHint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: "center", maxWidth: 320 },
    docMeta: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
    docName: { flex: 1, fontSize: 13, color: colors.onSurface, fontWeight: "600" },
    docKind: { fontSize: 12, color: colors.onSurfaceVariant },
    docArea: {
      flex: 1,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      backgroundColor: colors.surfaceContainerLowest,
      overflow: "hidden",
      position: "relative",
    },
    docImage: { width: "100%", height: "100%", position: "absolute" },
    zoomScroll: { flex: 1 },
    zoomRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
    zoomButton: {
      minWidth: 52,
      height: 48,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.secondary,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: spacing.sm,
    },
    zoomLabel: { color: colors.secondary, fontWeight: "700", fontSize: 12 },
    blurOverlay: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
    },
    webview: { flex: 1, backgroundColor: colors.surfaceContainerLowest },
    shieldBadge: {
      position: "absolute",
      bottom: spacing.sm + 2,
      alignSelf: "center",
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.xs,
      backgroundColor: "rgba(13,20,28,0.75)",
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
    },
    shieldText: { color: "#fff", fontSize: 11, fontWeight: "700" },
    revealButton: {
      position: "absolute",
      alignSelf: "center",
      top: spacing.sm,
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.xs,
      backgroundColor: colors.secondary,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
    },
    revealButtonWanted: { opacity: 1 },
    revealButtonActive: { opacity: 0.85 },
    revealButtonText: { color: colors.onSecondary, fontSize: 12, fontWeight: "700" },
    renewBadge: {
      position: "absolute",
      top: spacing.sm,
      alignSelf: "center",
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.xs,
      backgroundColor: colors.inverseSurface ?? colors.surfaceContainerLowest,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
    },
    renewBadgeText: { color: colors.inverseOnSurface, fontSize: 12, fontWeight: "600" },
    footer: { gap: spacing.xs, paddingBottom: spacing.md },
    footnote: { color: colors.onSurfaceVariant, fontSize: 12, textAlign: isArabic ? "right" : "left" },
    primaryButton: {
      backgroundColor: colors.secondary,
      borderRadius: radius.md,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.xl,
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
    disabled: { opacity: 0.5 },
  });
}