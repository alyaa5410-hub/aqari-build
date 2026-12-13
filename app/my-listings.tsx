import React, { useCallback, useMemo, useState } from "react";
import { View, Text, FlatList, Pressable, StyleSheet, ActivityIndicator, Share } from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { Chip } from "../src/components/Chip";
import { PrimaryButton } from "../src/components/PrimaryButton";
import ActionSheet, { type ActionSheetOption } from "../src/components/ActionSheet";
import { getDataService } from "../src/lib/dataService";
import { isAgreementExpired } from "../src/lib/exclusiveAgreement";
import { isCurrentlyFeatured } from "../src/lib/featured";
import { formatPrice } from "../src/lib/format";
import { confirmAndRun, notifyAlert } from "../src/lib/dialogs";
import type { Listing, ListingViewStats } from "../src/lib/types";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import { humanErrorMessage } from "../src/components/humanError";

/**
 * "إعلاناتي" — لم تكن هذه الشاشة موجودة إطلاقًا: لا وسيلة سابقة لأي بائع
 * لرؤية كل إعلاناته في مكان واحد، فضلاً عن معرفة أيها انتهت فترة عرضه (ربما
 * بيع خارج المنصة) ويحتاج "إعادة نشر". هذه الشاشة تجمع الحالتين معًا.
 */
const TONE_STYLES: Record<
  "active" | "expired" | "sold" | "draft",
  { badge: object; text: object }
> = {
  active: { badge: { backgroundColor: colors.secondaryContainer }, text: { color: colors.onSecondaryContainer } },
  expired: { badge: { backgroundColor: colors.errorContainer }, text: { color: colors.onErrorContainer } },
  sold: { badge: { backgroundColor: colors.surfaceContainerHigh }, text: { color: colors.onSurfaceVariant } },
  draft: { badge: { backgroundColor: colors.surfaceContainerHigh }, text: { color: colors.onSurfaceVariant } },
};

/** نافذة إحصاءات المشاهدات المعروضة (تُطابق p_days الخادمي: افتراضي 14). */
const STATS_WINDOW_DAYS = 14;

/** رسم أعمدة مبسّط لسلسلة المشاهدات اليومية (بلا مكتبة رسوم). */
function ViewsBars({ days, styles }: { days: ListingViewStats["days"]; styles: ReturnType<typeof createStyles> }) {
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <View style={styles.barsRow}>
      {days.map((d) => (
        <View key={d.date} style={styles.barCol}>
          <View style={[styles.barFill, { height: Math.max(2, Math.round((d.count / max) * 48)) }]} />
        </View>
      ))}
    </View>
  );
}

export default function MyListingsScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const svc = getDataService();

  const [listings, setListings] = useState<Listing[]>([]);
  const [expiry, setExpiry] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [republishingId, setRepublishingId] = useState<string | null>(null);
  const [durationById, setDurationById] = useState<Record<string, 90 | 180>>({});
  // إدارة الإعلان (تعديل/حذف/تحديد كمباع/إيقاف مؤقت) — لم تكن موجودة إطلاقًا؛
  // كانت هذه الشاشة تعرض للمشاهدة والتجديد فقط، بلا أي وسيلة أخرى للمالك.
  const [menuListing, setMenuListing] = useState<Listing | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // إحصاءات المشاهدات (ميزة خطط المميز): تُجلب فقط لمالك مكتب مميز الفعّال
  // أو مدير المنصة، وتُعرض أعلى قائمة الإعلانات في هذه الشاشة.
  const [viewStats, setViewStats] = useState<ListingViewStats | null>(null);
  const [statsEnabled, setStatsEnabled] = useState(false);
  const [statsLoaded, setStatsLoaded] = useState(false);

  // جلب اختياري للاستحقاق والإحصاءات: فشله لا يجوز أن يُفشل شاشة الإعلانات
  // نفسها (ولذلك لا نلمس loadError هنا إطلاقًا).
  const loadViewStats = useCallback(async () => {
    try {
      const [profile, office] = await Promise.all([
        svc.getProfile(svc.currentUserId).catch(() => null),
        svc.getOfficeByOwner(svc.currentUserId).catch(() => null),
      ]);
      const premiumActive = Boolean(
        profile?.isAdmin || (office?.isPremium && isCurrentlyFeatured(office.premiumUntil ?? null))
      );
      setStatsEnabled(premiumActive);
      if (!premiumActive) {
        setViewStats(null);
        return;
      }
      const stats = await svc.getListingViewStats(STATS_WINDOW_DAYS).catch(() => null);
      if (stats) setViewStats(stats);
      setStatsLoaded(true);
    } catch {
      // الإحصاءات إثراء اختياري — نتجاهل الفشل بهدوء.
    }
  }, [svc]);

  // كان أي رفض من listListingsByOwner/getListingExpiry يترك loading=true
  // إلى الأبد (الدوّارة تغطي الشاشة). الآن الإمساك في finally مع خطأ وزر إعادة.
  // لا نعيد setLoading(true) هنا عمدًا: load تُستدعى أيضًا بعد عمليات مثل
  // markSold، فرفع المؤشر كان سيخفي القائمة تحت دوّارة وامضة.
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const owned = await svc.listListingsByOwner(svc.currentUserId);
      setListings(owned);
      if (owned.length > 0) {
        const map = await svc.getListingExpiry(owned.map((l) => l.id));
        setExpiry(map);
      }
      await loadViewStats();
    } catch {
      setLoadError(t("mylistings.genericError"));
    } finally {
      setLoading(false);
    }
  }, [svc, t, loadViewStats]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const closedReasonKey: Record<NonNullable<Listing["closedReason"]>, string> = {
    sold: "admin.reasonSold",
    admin: "admin.reasonAdmin",
    owner: "admin.reasonOwner",
    moderation: "admin.reasonModeration",
    archived: "admin.reasonArchived",
  };

  const statusLabel = (listing: Listing): { text: string; tone: "active" | "expired" | "sold" | "draft" } => {
    if (listing.status === "closed") {
      const reason = listing.closedReason ?? "sold";
      return { text: t(closedReasonKey[reason]), tone: "sold" };
    }
    if (listing.status === "draft") return { text: t("mylistings.statusDraft"), tone: "draft" };
    const end = expiry[listing.id];
    if (end && isAgreementExpired(end)) return { text: t("mylistings.statusExpired"), tone: "expired" };
    return { text: t("mylistings.statusActive"), tone: "active" };
  };

  const republish = async (listingId: string) => {
    const duration = durationById[listingId] ?? 90;
    setRepublishingId(listingId);
    try {
      const agreement = await svc.republishListing(listingId, duration);
      setExpiry((prev) => ({ ...prev, [listingId]: agreement.endDate }));
      notifyAlert(t("common.opDone", { action: t("mylistings.republish") }), t("mylistings.republishSuccessMsg", { days: duration }));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("mylistings.republish") }), humanErrorMessage(e, t, t("mylistings.genericError")));
    } finally {
      setRepublishingId(null);
    }
  };

  const shareListing = async (item: Listing) => {
    try {
      await Share.share({
        message: `${item.title} — ${formatPrice(item.price, item.currency)} · ${item.city}/${item.district}\nعقاري Aqari\naqari://listing/${item.id}`,
      });
    } catch {
      // المستخدم أغلق ورقة المشاركة — ليس خطأً يستحق تنبيهًا.
    }
  };

  const markSold = (item: Listing) => {
    confirmAndRun(t("mylistings.markSold"), t("mylistings.markSoldMsg"), t("mylistings.confirm"), async () => {
      setBusyId(item.id);
      try {
        await svc.setListingStatus(item.id, "closed");
        notifyAlert(t("common.opDone", { action: t("mylistings.markSold") }), t("mylistings.markSoldDoneMsg"));
        await load();
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("mylistings.markSold") }), humanErrorMessage(e, t, t("profile.tryAgain")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const togglePause = async (item: Listing) => {
    setBusyId(item.id);
    const action = item.status === "active" ? t("mylistings.pause") : t("mylistings.reactivate");
    try {
      const nextStatus = item.status === "active" ? "draft" : "active";
      await svc.setListingStatus(item.id, nextStatus);
      await load();
      notifyAlert(t("common.opDone", { action }), t("mylistings.pauseDoneMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("profile.tryAgain")));
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = (item: Listing) => {
    confirmAndRun(t("mylistings.deleteTitle"), t("mylistings.deleteMsg"), t("mylistings.delete"), async () => {
      setBusyId(item.id);
      try {
        const result = await svc.deleteListing(item.id);
        if (result === "archived") {
          notifyAlert(t("common.opDone", { action: t("mylistings.menuDelete") }), t("mylistings.deleteArchivedMsg"));
        } else {
          notifyAlert(t("common.opDone", { action: t("mylistings.menuDelete") }), t("mylistings.deleteDoneMsg"));
        }
        await load();
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("mylistings.menuDelete") }), humanErrorMessage(e, t, t("profile.tryAgain")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const menuOptionsFor = (item: Listing): ActionSheetOption[] => {
    const options: ActionSheetOption[] = [
      { key: "edit", label: t("mylistings.menuEdit"), icon: "create-outline", onPress: () => router.push(`/edit-listing/${item.id}`) },
      { key: "share", label: t("mylistings.menuShare"), icon: "share-social-outline", onPress: () => shareListing(item) },
    ];
    if (item.status === "active" || item.status === "under_offer") {
      options.push({ key: "sold", label: t("mylistings.markSold"), icon: "checkmark-done-outline", onPress: () => markSold(item) });
      options.push({ key: "pause", label: t("mylistings.pause"), icon: "pause-circle-outline", onPress: () => togglePause(item) });
    } else if (item.status === "draft") {
      options.push({ key: "reactivate", label: t("mylistings.reactivate"), icon: "play-circle-outline", onPress: () => togglePause(item) });
    }
    options.push({ key: "delete", label: t("mylistings.menuDelete"), icon: "trash-outline", destructive: true, onPress: () => confirmDelete(item) });
    return options;
  };

  // قسم «إحصائيات المشاهدات» — يظهر فقط لمن يستحقه (مكتب مميز فعّال أو مدير)
  // وكسطر علوي للقائمة، فيبقى ظاهرًا حتى لو لم يكن للمالك أي إعلان بعد.
  const statsHeader = statsEnabled ? (
    <View style={styles.statsCard}>
      <View style={styles.statsHeaderRow}>
        <Ionicons name="stats-chart-outline" size={18} color={colors.primary} />
        <Text style={styles.statsTitle}>{t("views.title")}</Text>
        <Text style={styles.statsSubtitle}>{t("views.subtitle", { days: STATS_WINDOW_DAYS })}</Text>
      </View>
      {viewStats ? (
        <>
          <Text style={styles.statsTotal}>{viewStats.total}</Text>
          <Text style={styles.statsTotalLabel}>{t("views.totalLabel")}</Text>
          {viewStats.total > 0 ? (
            <ViewsBars days={viewStats.days} styles={styles} />
          ) : (
            <Text style={styles.statsEmpty}>{t("views.empty")}</Text>
          )}
          {viewStats.listings.length > 0 && (
            <View style={styles.topWrap}>
              <Text style={styles.topTitle}>{t("views.topTitle")}</Text>
              {viewStats.listings.map((row) => (
                <View key={row.listingId} style={styles.topRow}>
                  <Text style={styles.topRowTitle} numberOfLines={1}>{row.title}</Text>
                  <Text style={styles.topRowCount}>{t("views.viewsCount", { count: row.count })}</Text>
                </View>
              ))}
            </View>
          )}
          <Text style={styles.statsNote}>{t("views.note")}</Text>
        </>
      ) : statsLoaded ? (
        <Text style={styles.statsEmpty}>{t("views.empty")}</Text>
      ) : (
        <ActivityIndicator size="small" color={colors.onSurfaceVariant} />
      )}
    </View>
  ) : null;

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
        <Text style={styles.emptyText}>{loadError}</Text>
        <Pressable style={styles.retryButton} onPress={load}>
          <Text style={styles.retryButtonText}>{t("profile.tryAgain")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <>
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.content}
      data={listings}
      keyExtractor={(l) => l.id}
      ListHeaderComponent={statsHeader}
      ListEmptyComponent={
        <View style={styles.emptyBox}>
          <Ionicons name="home-outline" size={32} color={colors.onSurfaceVariant} />
          <Text style={styles.emptyText}>{t("mylistings.empty")}</Text>
          <PrimaryButton label={t("drawer.addListing")} onPress={() => router.push("/add-listing")} />
        </View>
      }
      renderItem={({ item }) => {
        const status = statusLabel(item);
        const isBusy = busyId === item.id;
        return (
          <Pressable style={styles.card} onPress={() => router.push(`/listing/${item.id}`)}>
            <View style={styles.cardHeader}>
              <View style={[styles.badge, TONE_STYLES[status.tone].badge]}>
                <Text style={[styles.badgeText, TONE_STYLES[status.tone].text]}>{status.text}</Text>
              </View>
              <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
              {/* زر إدارة الإعلان (⋮) — لم يكن موجودًا؛ كانت هذه الشاشة للعرض
                  والتجديد فقط. انظر menuOptionsFor أعلاه لكل الخيارات. */}
              <Pressable
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={item.title}
                onPress={(e) => {
                  e.stopPropagation();
                  setMenuListing(item);
                }}
                disabled={isBusy}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color={colors.onSurfaceVariant} />
                ) : (
                  <Ionicons name="ellipsis-vertical" size={18} color={colors.onSurfaceVariant} />
                )}
              </Pressable>
            </View>
            <Text style={styles.price}>{formatPrice(item.price, item.currency)}</Text>
            <Text style={styles.meta}>{item.city} — {item.district}</Text>

            {status.tone === "expired" && (
              <View style={styles.republishRow}>
                <Chip
                  label={t("mylistings.days", { days: 180 })}
                  active={(durationById[item.id] ?? 90) === 180}
                  onPress={() => setDurationById((p) => ({ ...p, [item.id]: 180 }))}
                />
                <Chip
                  label={t("mylistings.days", { days: 90 })}
                  active={(durationById[item.id] ?? 90) === 90}
                  onPress={() => setDurationById((p) => ({ ...p, [item.id]: 90 }))}
                />
                <PrimaryButton
                  label={t("mylistings.republish")}
                  onPress={() => republish(item.id)}
                  loading={republishingId === item.id}
                  style={{ flex: 1 }}
                />
              </View>
            )}
          </Pressable>
        );
      }}
    />
    <ActionSheet
      visible={!!menuListing}
      onClose={() => setMenuListing(null)}
      title={menuListing?.title}
      options={menuListing ? menuOptionsFor(menuListing) : []}
    />
    </>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, gap: spacing.sm },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: spacing.md,
    gap: 4,
  },
  cardHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
  title: { flex: 1, fontSize: typography.bodyLg.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  price: { fontSize: 14, fontWeight: "700", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
  meta: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  badge: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.full },
  badgeText: { fontSize: 12, fontWeight: "700" },
  republishRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.xs },
  emptyBox: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  emptyText: { textAlign: "center", color: colors.onSurfaceVariant },
  retryButton: {
    minHeight: 48, justifyContent: "center", alignItems: "center", marginTop: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  statsCard: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: spacing.md,
    gap: spacing.xs,
  },
  statsHeaderRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.xs },
  statsTitle: { flex: 1, fontSize: typography.bodyLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  statsSubtitle: { fontSize: 12, color: colors.onSurfaceVariant },
  statsTotal: { fontSize: 28, fontWeight: "800", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  statsTotalLabel: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  barsRow: { flexDirection: "row", alignItems: "flex-end", gap: 3, height: 52, marginTop: spacing.xs },
  barCol: { flex: 1, alignItems: "center", justifyContent: "flex-end" },
  barFill: { width: "100%", borderRadius: 2, backgroundColor: colors.primary },
  statsEmpty: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", paddingVertical: spacing.sm },
  topWrap: { marginTop: spacing.xs, gap: 4 },
  topTitle: { fontSize: 13, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  topRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
  topRowTitle: { flex: 1, fontSize: 12, color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  topRowCount: { fontSize: 12, fontWeight: "600", color: colors.secondary },
  statsNote: { fontSize: 12, color: colors.onSurfaceVariant, lineHeight: 16, marginTop: spacing.xs, textAlign: isArabic ? "right" : "left" },
  });
}
