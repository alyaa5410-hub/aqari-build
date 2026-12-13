/**
 * LivePopupHost.tsx — عارض الإشعارات المنبثقة الكبيرة وسط الشاشة.
 * ----------------------------------------------------------------------------
 * - يركّب مرة واحدة في _layout داخل موفّر التنقل.
 * - يشترك في بث popups.ts ويعرض أي رسالة في نافذة مركزية كبيرة بتصميم التطبيق.
 * - يعمل أيضًا كـ «مستقبِل» تلقائي: يفحص دوريًا إشعارات المستخدم الجديدة
 *   (نوع deal/message) فيعرض نافذة للمُتلقّي فور وصول مرحلة عرض/محادثة —
 *   بلا أي اعتماد على ستارة إشعارات النظام.
 * ----------------------------------------------------------------------------
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Modal, View, Text, Pressable, ScrollView, StyleSheet, AppState, Platform } from "react-native";
import { useRouter, usePathname } from "expo-router";
import { getDataService } from "../lib/dataService";
import { isSupabaseConfigured, supabase } from "../lib/supabaseClient";
import { subscribePopup, type LivePopupPayload } from "../lib/popups";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";
import { colors, spacing, radius, typography } from "../theme/tokens";
import { formatServerNotification } from "../lib/serverNotificationTemplates";
import type { AppNotification } from "../lib/types";

const POLL_INTERVAL_MS = 10000;

export function LivePopupHost() {
  const router = useRouter();
  const pathname = usePathname();
  const t = useT();
  const isArabic = useIsArabic();
  const svc = getDataService();

  const [popup, setPopup] = useState<LivePopupPayload | null>(null);
  const popupQueueRef = useRef<LivePopupPayload[]>([]);
  const popupRef = useRef<LivePopupPayload | null>(null);
  // طابور بدل الاستبدال: نافذة ثانية أثناء العرض كانت تمسح الأولى بلا أثر.
  const enqueuePopup = useCallback((p: LivePopupPayload) => {
    if (popupRef.current) { popupQueueRef.current.push(p); return; }
    popupRef.current = p;
    setPopup(p);
  }, []);
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState == null
  );
  const lastSeenAtRef = useRef<string | null>(null);
  const shownIdsRef = useRef<Set<string>>(new Set());

  // عرض الرسائل المُعَلَّمة من أي شاشة عبر showPopup.
  useEffect(() => subscribePopup(enqueuePopup), [enqueuePopup]);

  const dismiss = useCallback(() => {
    const next = popupQueueRef.current.shift() ?? null;
    popupRef.current = next;
    setPopup(next);
  }, []);

  const openLink = useCallback(
    (p: LivePopupPayload) => {
      if (p.onCta) {
        p.onCta();
        dismiss();
        return;
      }
      if (p.link && p.link.startsWith("/")) {
        router.push(p.link as never);
      }
      dismiss();
    },
    [router, dismiss]
  );

  // عرض إشعار واحد كنافذة مركزية، مع احترام الشاشات التي يعرضها المستخدم
  // بالفعل (محادثة/عرض/الإشعارات) ومنع تكرار نفس الإشعار.
  const present = useCallback(
    (n: AppNotification) => {
      // فقط «العروض ومحادثات المعاملات» — وهي ما ينبّه الطرف إلى تغيّر صفقته.
      // إشعارات admin تبقى في مركز الإشعارات ولا تقاطع الشاشة.
      if (n.isRead || (n.type !== "deal" && n.type !== "message")) return;
      if (shownIdsRef.current.has(n.id)) return;
      const p = pathname || "";
      if (p.startsWith("/chat") || p.startsWith("/offer") || p.startsWith("/deal") || p.startsWith("/contract") || p.startsWith("/notifications")) return;
      if (!n.link || !n.link.startsWith("/")) return;
      shownIdsRef.current.add(n.id);
      const display = formatServerNotification(n, t);
      enqueuePopup({
        title: display.title || n.title,
        body: display.body || n.body || undefined,
        ctaLabel: t("livepopup.open"),
        link: n.link,
      });
    },
    [pathname, t, enqueuePopup]
  );

  // الاشتراك اللحظي (Realtime): يستبدل الاستطلاع الدقيق في وضع Supabase
  // الحقيقي — الإشعار يصل فور insert صفّه، بلا انتظار دورة مؤقّت.
  // migration 20261016 تضيف app_notifications إلى publication
  // supabase_realtime، والفلتر أدناه يقيّده لهذا المستخدم وحده؛ مع RLS
  // القارئ لا تصل الصفوف إلا صاحبه.
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;
    if (Platform.OS === "web") return;
    const uid = svc.currentUserId;
    if (!uid) return;

    const channel = supabase
      .channel(`live-popup:${uid}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "app_notifications",
          filter: `user_id=eq.${uid}`,
        },
        (payload) => {
          // صفوف app_notifications تأتي بأسماء أعمدة القاعدة (snake_case)،
          // فنحوّلها إلى شكل AppNotification المستخدم في بقية التطبيق.
          const row = (payload.new ?? {}) as Record<string, unknown>;
          present({
            id: String(row.id ?? ""),
            userId: String(row.user_id ?? uid),
            type: (row.type ?? "system") as AppNotification["type"],
            title: String(row.title ?? ""),
            body: String(row.body ?? ""),
            link: (row.link as string | null | undefined) ?? null,
            isRead: Boolean(row.is_read ?? false),
            createdAt: String(row.created_at ?? new Date().toISOString()),
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [svc.currentUserId, present]);

  // الفحص الدوري: يبقى فقط لوضع المحاكاة (بلا Supabase)، أو كشبكة أمان
  // خفيفة. يتوقف تمامًا في الخلفية — التطبيق الموقوف لا يستهلك الشبكة،
  // وعند العودة إلى active نلتقط ما فات فورًا.
  useEffect(() => {
    if (!svc.currentUserId) return;
    if (isSupabaseConfigured) return;
    if (!appActive) return;

    let stopped = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const poll = async () => {
      let items: AppNotification[] = [];
      try {
        items = await svc.listNotifications();
      } catch {
        return;
      }
      if (stopped || !items?.length) return;
      const prev = lastSeenAtRef.current;
      lastSeenAtRef.current = items[0].createdAt;
      // أول فحص بعد الفتح: يُثبّت المعيار فقط (لا ننبج قائمة قديمة).
      if (prev === null) return;
      // كل ما هو أحدث من المعيار، الأقدم أولًا — لا الأحدث فقط.
      items.filter((n) => n.createdAt > prev).reverse().forEach(present);
    };

    const boot = setTimeout(poll, 1200);
    timer = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      clearTimeout(boot);
      if (timer) clearInterval(timer);
    };
  }, [svc, present, appActive]);

  // تتبّع حالة التطبيق: الاستطلاع متوقف في الخلفية، ويستأنف فور العودة.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setAppActive(s === "active"));
    return () => sub.remove();
  }, []);

  return (
    <Modal
      visible={popup !== null}
      transparent
      animationType="fade"
      onRequestClose={dismiss}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Pressable
            style={[styles.close, isArabic ? { left: 12 } : { right: 12 }]}
            onPress={dismiss}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t("dialog.cancel")}
          >
            <Text style={styles.closeText}>✕</Text>
          </Pressable>
          <Text style={styles.title}>{popup?.title}</Text>
          {popup?.body ? (
            <ScrollView style={styles.bodyScroll} showsVerticalScrollIndicator={false}>
              <Text style={styles.body}>{popup.body}</Text>
            </ScrollView>
          ) : null}
          {popup?.ctaLabel && (popup.link || popup.onCta) ? (
            <Pressable style={styles.cta} onPress={() => popup && openLink(popup)} accessibilityRole="button" accessibilityLabel={popup.ctaLabel}>
              <Text style={styles.ctaText}>{popup.ctaLabel}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
  },
  card: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    alignItems: "center",
    gap: spacing.sm,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  close: {
    position: "absolute",
    top: 10,
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    backgroundColor: colors.surfaceContainerHigh,
  },
  closeText: { color: colors.onSurfaceVariant, fontWeight: "700", fontSize: 14 },
  title: {
    fontSize: typography.headlineMd.fontSize,
    fontWeight: "800",
    color: colors.onSurface,
    textAlign: "center",
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  bodyScroll: { maxHeight: 240, alignSelf: "stretch" },
  body: {
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurfaceVariant,
    textAlign: "center",
    lineHeight: 22,
  },
  cta: {
    alignSelf: "stretch",
    marginTop: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    minHeight: 48,
    justifyContent: "center",
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  ctaText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyLg.fontSize },
});
