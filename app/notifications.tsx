import React, { useEffect, useMemo, useState } from "react";
import { ForwardChevron } from "../src/components/ui";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  ActivityIndicator,
} from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { notifyAlert } from "../src/lib/dialogs";
import { getDataService } from "../src/lib/dataService";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import type { AppNotification } from "../src/lib/types";
import { formatServerNotification } from "../src/lib/serverNotificationTemplates";
import { humanErrorMessage } from "../src/components/humanError";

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

  useEffect(() => {
    load();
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
    const ALLOWED = ["/chat/", "/deal/", "/listing/", "/office/", "/lawyer/", "/notifications", "/deals", "/my-listings", "/premium", "/admin", "/request-property", "/(tabs)/profile", "/profile", "/contract/", "/review/", "/settings"];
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
      {unreadCount > 0 ? (
        <View style={styles.topBar}>
          <Pressable onPress={markAll} disabled={markingAll} style={[styles.markAllButton, markingAll && styles.markAllDisabled]} accessibilityRole="button" accessibilityLabel={t("notifications.markAll")} accessibilityState={{ disabled: markingAll, busy: markingAll }}>
            {markingAll ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.markAll}>{t("notifications.markAll")}</Text>}
          </Pressable>
        </View>
      ) : null}

      <FlatList
        data={items}
        keyExtractor={(n) => n.id}
        contentContainerStyle={{ padding: spacing.containerMargin, gap: spacing.sm }}
        renderItem={({ item }) => {
          const display = formatServerNotification(item, t);
          return (
            <Pressable
              style={({ pressed }) => [styles.row, !item.isRead && styles.rowUnread, pressed && styles.rowPressed]}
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
              {item.link && ["/chat/","/deal/","/listing/","/office/","/lawyer/","/notifications","/deals","/my-listings","/premium","/admin","/request-property","/(tabs)/profile","/profile","/contract/","/review/","/settings"].some((p) => item.link!.startsWith(p)) ? (
                <ForwardChevron size={18} color={colors.onSurfaceVariant} />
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
    minHeight: 48, justifyContent: "center", alignItems: "center", paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  topBar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "flex-start",
    paddingHorizontal: spacing.containerMargin,
    paddingTop: spacing.sm,
  },
  markAllButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.sm },
  markAllDisabled: { opacity: 0.6 },
  markAll: { fontSize: 14, fontWeight: "700", color: colors.primary },
  row: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.DEFAULT,
    padding: spacing.sm,
  },
  rowUnread: { backgroundColor: colors.secondaryContainer },
  rowPressed: { opacity: 0.75 },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: "center",
    justifyContent: "center",
  },
  iconWrapUnread: { backgroundColor: colors.surfaceContainerLowest },
  body: { flex: 1, gap: 2 },
  titleRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "flex-start", gap: spacing.xs },
  title: { flex: 1, fontSize: 14, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  unreadDot: { color: colors.error, fontSize: 12 },
  time: { fontSize: 12, color: colors.onSurfaceVariant },
  bodyText: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 19 },
  emptyWrap: { alignItems: "center", gap: spacing.sm, marginTop: spacing.xl * 2 },
  emptyText: { fontSize: 16, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
  emptyHint: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: "center" },
  });
}