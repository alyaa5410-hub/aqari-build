import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  ActivityIndicator,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { notifyAlert } from "../src/lib/dialogs";
import { getDataService } from "../src/lib/dataService";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import type { AppNotification } from "../src/lib/types";
import { formatServerNotification } from "../src/lib/serverNotificationTemplates";
import { humanErrorMessage } from "../src/components/humanError";
import { subscribeToNotifications } from "../src/lib/realtime";

const TYPE_ICONS: Record<AppNotification["type"], keyof typeof Ionicons.glyphMap> = {
  admin: "shield-checkmark-outline",
  listing: "home-outline",
  deal: "document-text-outline",
  message: "chatbubble-outline",
  system: "notifications-outline",
};

function timeAgo(iso: string, t: (key: string, vars?: Record<string, string | number>) => string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return "";
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return t("notifications.timeNow");
  if (minutes < 60) return t("notifications.timeMinutes", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("notifications.timeHours", { n: hours });
  const days = Math.floor(hours / 24);
  return t("notifications.timeDays", { n: days });
}

export default function NotificationsScreen() {
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const load = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      setItems(await svc.listNotifications());
    } catch {
      // لا نبتلع الفشل: نُظهر حالة خطأ مع زر إعادة محاولة بدل «لا إشعارات».
      setItems([]);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  const loadRef = useRef(load);
  loadRef.current = load;
  useFocusEffect(useCallback(() => { loadRef.current(); }, []));
  useEffect(() => {
    const s = getDataService();
    if (!s.currentUserId) return;
    return subscribeToNotifications(s.currentUserId, () => loadRef.current());
  }, []);

  const openItem = async (n: AppNotification) => {
    if (!n.isRead) {
      try {
        await svc.markNotificationRead(n.id);
        setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
      } catch {
        // لا نمنع التنقل إن فشل التمييز.
      }
    }
    const ALLOWED = ["/chat/", "/deal/", "/listing/", "/office/", "/lawyer/", "/notifications", "/deals", "/my-listings", "/premium", "/admin", "/request-property", "/(tabs)/profile", "/profile", "/contract/", "/review/", "/settings", "/support"];
    if (n.link && ALLOWED.some((p) => n.link!.startsWith(p))) {
      router.push(n.link as never);
    }
  };

  const markAll = async () => {
    if (markingAll) return;
    setMarkingAll(true);
    try {
      await svc.markAllNotificationsRead();
      setItems((prev) => prev.map((x) => ({ ...x, isRead: true })));
    } catch (e) {
      notifyAlert(t("common.loadError"), humanErrorMessage(e, t, t("common.loadError")));
    } finally {
      setMarkingAll(false);
    }
  };

  const unreadCount = items.filter((n) => !n.isRead).length;

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.centered}>
        <Ionicons name="alert-circle-outline" size={42} color={colors.onSurfaceVariant} />
        <Text style={styles.emptyText}>{t("notifications.loadFailed")}</Text>
        <Pressable style={styles.retryButton} onPress={load} accessibilityRole="button" accessibilityLabel={t("profile.tryAgain")}>
          <Text style={styles.retryButtonText}>{t("profile.tryAgain")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.topBar}>
        <Text style={styles.header}>{t("notifications.header")}</Text>
        {unreadCount > 0 ? (
          <Pressable onPress={markAll} disabled={markingAll} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("notifications.markAll")} accessibilityState={{ disabled: markingAll, busy: markingAll }}>
            {markingAll ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.markAll}>{t("notifications.markAll")}</Text>}
          </Pressable>
        ) : null}
      </View>

      <FlatList
        data={items}
        keyExtractor={(n) => n.id}
        contentContainerStyle={{ padding: spacing.containerMargin, gap: spacing.sm }}
        renderItem={({ item }) => {
          const display = formatServerNotification(item, t);
          return (
            <Pressable
              style={[styles.row, !item.isRead && styles.rowUnread]}
              onPress={() => openItem(item)}
              accessibilityRole="button"
              accessibilityLabel={display.body ? `${display.title}. ${display.body}` : display.title}
            >
              <View style={[styles.iconWrap, !item.isRead && styles.iconWrapUnread]}>
                <Ionicons name={TYPE_ICONS[item.type] ?? "notifications-outline"} size={18} color={colors.primary} />
              </View>
              <View style={styles.body}>
                <View style={styles.titleRow}>
                  <Text style={styles.title} numberOfLines={2}>
                    {display.title}
                    {!item.isRead ? <Text style={styles.unreadDot}> • {t("notifications.new")}</Text> : null}
                  </Text>
                  <Text style={styles.time}>{timeAgo(item.createdAt, t)}</Text>
                </View>
                {display.body ? <Text style={styles.bodyText} numberOfLines={3}>{display.body}</Text> : null}
              </View>
              {item.link && ["/chat/","/deal/","/listing/","/office/","/lawyer/","/notifications","/deals","/my-listings","/premium","/admin","/request-property","/(tabs)/profile","/profile","/contract/","/review/","/settings", "/support"].some((p) => item.link!.startsWith(p)) ? (
                <Ionicons name="chevron-back" size={18} color={colors.onSurfaceVariant} />
              ) : null}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Ionicons name="notifications-off-outline" size={42} color={colors.onSurfaceVariant} />
            <Text style={styles.emptyText}>{t("notifications.empty")}</Text>
            <Text style={styles.emptyHint}>{t("notifications.emptyHint")}</Text>
          </View>
        }
      />
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg, backgroundColor: colors.background },
  retryButton: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.containerMargin,
    paddingTop: 56,
    paddingBottom: spacing.sm,
  },
  header: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface },
  markAll: { fontSize: 13, fontWeight: "700", color: colors.primary },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.DEFAULT,
    padding: spacing.sm,
  },
  rowUnread: { backgroundColor: colors.primaryContainer },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  iconWrapUnread: { backgroundColor: colors.background },
  body: { flex: 1, gap: 2 },
  titleRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "flex-start", gap: spacing.xs },
  title: { flex: 1, fontSize: 14, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  unreadDot: { color: colors.error, fontSize: 12 },
  time: { fontSize: 11, color: colors.onSurfaceVariant },
  bodyText: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 19 },
  emptyWrap: { alignItems: "center", gap: spacing.sm, marginTop: spacing.xl * 2 },
  emptyText: { fontSize: 16, fontWeight: "700", color: colors.onSurface },
  emptyHint: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: "center" },
  });
}