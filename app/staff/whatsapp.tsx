/**
 * staff/whatsapp.tsx — لوحة محادثات واتساب المرتبطة بالإعلانات (متطلب الربط).
 * ----------------------------------------------------------------------------
 * متاحة لكادر المنصة المأذون فقط (دعم/مدقق/مشغّل/أدمن). تعرض سجل اتصالات
 * واتساب المسجَّلة من أزرار واتساب داخل الإعلانات: الرقم/مصدر الاتصال،
 * الإعلان المرتبط، مكتبه، تاريخ نشره، سعره — مع زر «فتح الإعلان» مباشرة.
 * لا تُخزَّن محتوى المحادثات داخل التطبيق؛ المنصة وسيط والتواصل في واتساب.
 * ----------------------------------------------------------------------------
 */

import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, FlatList, Pressable, RefreshControl, Linking } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, radius, typography } from "../../src/theme/tokens";
import { getDataService } from "../../src/lib/dataService";
import { formatPrice } from "../../src/lib/format";
import { notifyAlert } from "../../src/lib/dialogs";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import type { WhatsAppLead, Listing } from "../../src/lib/types";
import { toWhatsAppNumber } from "../../src/lib/platformContact";
import { humanErrorMessage } from "../../src/components/humanError";
import { ScreenState } from "../../src/components/ui";

interface EnrichedLead {
  lead: WhatsAppLead;
  listing: Listing | null;
  officeName: string | null;
  actorName: string | null;
  actorPhone: string | null;
  /** رقم صاحب الإعلان — عبر fn_staff_contact_phone (مرتبط بالإعلان ومُسجَّل). */
  advertiserPhone: string | null;
}

const CHANNEL_ICONS: Record<WhatsAppLead["channel"], keyof typeof Ionicons.glyphMap> = {
  buyer: "person-outline",
  owner: "megaphone-outline",
  staff: "shield-checkmark-outline",
};

export default function StaffWhatsAppScreen() {
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [rows, setRows] = useState<EnrichedLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = async () => {
    try {
      const leads = await svc.listWhatsAppLeads();
      const enriched = await Promise.all(
        leads.map(async (lead): Promise<EnrichedLead> => {
          let listing: Listing | null = null;
          let officeName: string | null = null;
          let actorName: string | null = null;
          let actorPhone: string | null = null;
          let advertiserPhone: string | null = null;
          try {
            listing = await svc.getListing(lead.listingId);
          } catch {
            listing = null;
          }
          if (listing?.officeId) {
            try {
              const office = await svc.getOffice(listing.officeId);
              officeName = office?.name ?? null;
            } catch {
              officeName = null;
            }
          }
          try {
            const actor = await svc.getProfile(lead.actorId);
            actorName = actor?.fullName ?? null;
            actorPhone = actor?.phone ?? null;
          } catch {
            actorName = null;
            actorPhone = null;
          }
          // رقم صاحب الإعلان لا يُجلب هنا: جلبه يُسجَّل كشفًا في
          // contact_disclosures، فيُطلب عند ضغط زر التواصل فقط (أدناه).
          return { lead, listing, officeName, actorName, actorPhone, advertiserPhone };
        })
      );
      setRows(enriched);
      setLoadError(null);
    } catch (e) {
      // حالة خطأ صريحة + إعادة محاولة، لا «لا سجلات» مضللة بعد فشل التحميل.
      setLoadError(humanErrorMessage(e, t, t("profile.tryAgain")));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    svc
      .myStaffServices()
      .then((services) => {
        // بوابة الخدمة هي نفس شرط الخادم (fn_staff_has_service('whatsapp')) —
        // لا يكفي مجرد امتلاك دور كادر، وإلا فشل الاستدعاء وأظهر خطأً بلا بيانات.
        setAuthorized(services.includes("whatsapp"));
      })
      .catch(() => setAuthorized(false));
  }, [svc, router]);

  useEffect(() => {
    if (authorized) load();
  }, [authorized]);

  if (authorized === null || (authorized && loading)) {
    return (
      <View style={styles.centered}>
        <ScreenState loading title={t("common.loading")} />
      </View>
    );
  }

  if (!authorized) {
    return (
      <View style={styles.centered}>
        <ScreenState
          icon="lock-closed-outline"
          title={t("staffwa.notStaffTitle")}
          hint={t("staffwa.notStaffMsg")}
          actionLabel={t("signin.back")}
          onAction={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
        />
      </View>
    );
  }

  if (loadError && rows.length === 0) {
    return (
      <View style={styles.centered}>
        <ScreenState icon="cloud-offline-outline" title={loadError} actionLabel={t("profile.tryAgain")} onAction={load} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <Text style={styles.hint}>{t("staffwa.hint")}</Text>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.lead.id}
        contentContainerStyle={{ padding: spacing.containerMargin, paddingBottom: spacing.xl, gap: spacing.sm }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />
        }
        renderItem={({ item }) => {
          const listing = item.listing;
          const channel = item.lead.channel;
          const actorWa = toWhatsAppNumber(item.actorPhone);
          const advertiserWa = toWhatsAppNumber(item.advertiserPhone);
          const contactAdvertiser = async () => {
            if (!listing) return;
            // الرقم محجوب في هذه اللوحة (profiles_public بلا phone) — يُطلب من
            // الخادم عند الضغط فقط كي يُسجَّل الكشف في contact_disclosures.
            let wa: string | null = advertiserWa;
            if (!wa) {
              try {
                wa = toWhatsAppNumber(await svc.getAdvertiserContactPhone(item.lead.listingId));
              } catch {
                wa = null;
              }
            }
            if (!wa) {
              notifyAlert(t("staffwa.contactAdvertiser"), t("staffwa.noAdvertiserNumber"), "error");
              return;
            }
            Linking.openURL(`https://wa.me/${wa}`).catch(() =>
              notifyAlert(t("staffwa.contactAdvertiser"), t("staffwa.noAdvertiserNumber"), "error")
            );
          };
          return (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <View style={[styles.channelBadge, channel === "staff" && styles.channelBadgeStaff]}>
                  <Ionicons name={CHANNEL_ICONS[channel]} size={14} color={colors.primary} />
                  <Text style={styles.channelText}>{t(`staffwa.channel.${channel}`)}</Text>
                </View>
                <Text style={styles.time}>{new Date(item.lead.createdAt).toLocaleString(isArabic ? "ar-SD-u-ca-gregory" : "en-US", { dateStyle: "medium", timeStyle: "short" })}</Text>
              </View>
              <Text style={styles.listingTitle} numberOfLines={2}>{listing?.title ?? t("staffwa.listingGone")}</Text>
              <View style={styles.metaRow}>
                <Ionicons name="person-outline" size={14} color={colors.onSurfaceVariant} />
                <Text style={styles.metaText}>{item.actorName ?? t("staffwa.unknownActor")}</Text>
              </View>
              <View style={styles.metaRow}>
                <Ionicons name="business-outline" size={14} color={colors.onSurfaceVariant} />
                <Text style={styles.metaText}>{item.officeName ?? t("staffwa.noOffice")}</Text>
              </View>
              {listing ? (
                <>
                  <View style={styles.metaRow}>
                    <Ionicons name="calendar-outline" size={14} color={colors.onSurfaceVariant} />
                    <Text style={styles.metaText}>{t("staffwa.published", { date: new Date(listing.createdAt).toLocaleDateString(isArabic ? "ar-SD-u-ca-gregory" : "en-US") })}</Text>
                  </View>
                  <View style={styles.metaRow}>
                    <Ionicons name="pricetag-outline" size={14} color={colors.onSurfaceVariant} />
                    <Text style={styles.metaText}>{formatPrice(listing.price, listing.currency)}</Text>
                  </View>
                </>
              ) : null}
              {listing ? (
              <Pressable style={styles.openButton} onPress={() => router.push(`/listing/${item.lead.listingId}` as never)} accessibilityRole="button" accessibilityLabel={t("staffwa.openListing")}>
                <Text style={styles.openButtonText}>{t("staffwa.openListing")}</Text>
                <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={16} color={colors.onPrimary} />
              </Pressable>
              ) : null}
              {listing ? (
                <Pressable
                  style={styles.callButton}
                  accessibilityRole="button"
                  onPress={() => {
                    void contactAdvertiser();
                  }}
                >
                  <Ionicons name="logo-whatsapp" size={16} color={colors.primary} />
                  <Text style={styles.callButtonText}>{t("staffwa.contactAdvertiser")}</Text>
                </Pressable>
              ) : null}
              {actorWa ? (
                <Pressable
                  style={styles.callButton}
                  accessibilityRole="button"
                  onPress={() => {
                    Linking.openURL(`https://wa.me/${actorWa}`).catch(() =>
                      notifyAlert(t("staffwa.contactActor"), t("staffwa.noAdvertiserNumber"), "error")
                    );
                  }}
                >
                  <Ionicons name="logo-whatsapp" size={16} color={colors.primary} />
                  <Text style={styles.callButtonText}>{t("staffwa.contactActor")}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Ionicons name="logo-whatsapp" size={44} color={colors.onSurfaceVariant} />
            <Text style={styles.emptyText}>{t("staffwa.empty")}</Text>
            <Text style={styles.emptyHint}>{t("staffwa.emptyHint")}</Text>
          </View>
        }
      />
    </View>
  );
}

function createStyles(isArabic: boolean) {
  const dir = isArabic ? "row-reverse" : "row";
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
    hint: {
      marginHorizontal: spacing.containerMargin,
      marginTop: spacing.md,
      fontSize: 12,
      color: colors.onSurfaceVariant,
      textAlign: isArabic ? "right" : "left",
      lineHeight: 18,
    },
    card: {
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.DEFAULT,
      padding: spacing.md,
      gap: 6,
    },
    cardTop: { flexDirection: dir, alignItems: "center", justifyContent: "space-between" },
    channelBadge: {
      flexDirection: dir,
      alignItems: "center",
      gap: 5,
      backgroundColor: colors.primaryContainer,
      borderRadius: radius.full,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    channelBadgeStaff: { backgroundColor: colors.secondaryContainer },
    channelText: { fontSize: 12, fontWeight: "700", color: colors.primary },
    time: { fontSize: 12, color: colors.onSurfaceVariant },
    listingTitle: { fontSize: typography.bodyLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    metaRow: { flexDirection: dir, alignItems: "center", gap: 6 },
    metaText: { flex: 1, fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    openButton: {
      flexDirection: dir,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 4,
      backgroundColor: colors.primary,
      borderRadius: radius.md,
      minHeight: 48,
      paddingVertical: 10,
    },
    openButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: 14 },
    callButton: {
      flexDirection: dir,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 4,
      borderWidth: 1,
      borderColor: colors.primary,
      borderRadius: radius.md,
      minHeight: 48,
      paddingVertical: 10,
    },
    callButtonText: { color: colors.primary, fontWeight: "700", fontSize: 14 },
    emptyWrap: { alignItems: "center", gap: spacing.sm, marginTop: spacing.xl * 2 },
    emptyText: { fontSize: 16, fontWeight: "700", color: colors.onSurface },
    emptyHint: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: "center" },
  });
}