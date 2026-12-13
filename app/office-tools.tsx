import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  Pressable,
  ScrollView,
  Share,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { getDataService, OFFICE_TEAM_LIMIT } from "../src/lib/dataService";
import { notifyAlert, confirmAndRun } from "../src/lib/dialogs";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import { humanErrorMessage } from "../src/components/humanError";
import { ScreenState } from "../src/components/ui";
import type {
  Office,
  OfficeAdvancedAnalytics,
  OfficeTeamMember,
  PremiumTier,
} from "../src/lib/types";

/**
 * أدوات المكتب المؤسسي (مرحلة 12): فريق حتى 10 حسابات، تحليلات متقدمة آخر
 * 90 يومًا، ورابط مخصص aqari://office/<slug>. البوابة getMyPremiumTier:
 * غير باقة 'office' الفعّالة يرى رسالة ترقية فقط — لا أدوات تعمل شكليًا —
 * والخادم يفرض premium_required على كل عملية أصلًا.
 */
export default function OfficeToolsScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(isArabic, insets.bottom), [isArabic, insets.bottom]);
  const svc = getDataService();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [office, setOffice] = useState<Office | null>(null);
  const [tier, setTier] = useState<PremiumTier | null>(null);
  const [team, setTeam] = useState<OfficeTeamMember[]>([]);
  const [analytics, setAnalytics] = useState<OfficeAdvancedAnalytics | null>(null);
  const [email, setEmail] = useState("");
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [o, myTier] = await Promise.all([
        svc.getOfficeByOwner(svc.currentUserId),
        svc.getMyPremiumTier(),
      ]);
      setOffice(o);
      setTier(myTier);
      setSlug(o?.slug ?? "");
      if (o && myTier === "office") {
        const [members, stats] = await Promise.all([
          svc.listOfficeTeam(o.id),
          svc.getOfficeAdvancedAnalytics(o.id, 90),
        ]);
        setTeam(members);
        setAnalytics(stats);
      }
    } catch (e) {
      setLoadError(humanErrorMessage(e, t, t("officeTools.loadFail")));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try {
      await action();
    } catch (e) {
      notifyAlert(t("officeTools.title"), humanErrorMessage(e, t, t("officeTools.actionFail")));
    } finally {
      setBusy(null);
    }
  };

  const addMember = () => {
    if (!office) return;
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      notifyAlert(t("officeTools.title"), t("officeTools.emailInvalid"), "error");
      return;
    }
    void run("add", async () => {
      const member = await svc.addOfficeTeamMember(office.id, clean);
      setTeam((prev) => (prev.some((m) => m.userId === member.userId) ? prev : [...prev, member]));
      setEmail("");
      notifyAlert(t("officeTools.title"), t("officeTools.memberAdded"), "success");
    });
  };

  const removeMember = (member: OfficeTeamMember) => {
    if (!office) return;
    confirmAndRun(
      t("officeTools.removeConfirmTitle"),
      t("officeTools.removeConfirmMsg", { name: member.fullName }),
      t("officeTools.remove"),
      () => void run(`remove:${member.userId}`, async () => {
      await svc.removeOfficeTeamMember(office.id, member.userId);
        setTeam((prev) => prev.filter((m) => m.userId !== member.userId));
        notifyAlert(t("officeTools.title"), t("officeTools.memberRemoved"), "success");
      })
    );
  };

  const saveSlug = () => {
    if (!office) return;
    const clean = slug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(clean)) {
      notifyAlert(t("officeTools.title"), t("officeTools.slugInvalid"), "error");
      return;
    }
    void run("slug", async () => {
      const saved = await svc.setOfficeSlug(office.id, clean);
      setSlug(saved);
      setOffice((prev) => (prev ? { ...prev, slug: saved } : prev));
      notifyAlert(t("officeTools.title"), t("officeTools.slugSaved"), "success");
    });
  };

  const officeLink = office?.slug ? `aqari://office/${office.slug}` : null;
  const shareLink = async () => {
    if (!officeLink) return;
    await Share.share({ message: officeLink }).catch(() => undefined);
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ScreenState loading title={t("common.loading")} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.centered}>
        <ScreenState icon="cloud-offline-outline" title={loadError} actionLabel={t("profile.tryAgain")} onAction={load} />
      </View>
    );
  }

  // لا مكتب أصلًا، أو الباقة ليست مكتبًا مؤسسيًا فعّالًا: رسالة ترقية فقط.
  if (!office || tier !== "office") {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>{t("officeTools.title")}</Text>
        <Text style={styles.subtitle}>{t("officeTools.subtitle")}</Text>
        <View style={styles.card}>
          <Ionicons name="lock-closed-outline" size={28} color={colors.secondary} />
          <Text style={styles.cardTitle}>
            {office ? t("officeTools.upgradeTitle") : t("officeTools.noOfficeTitle")}
          </Text>
          <Text style={styles.bodyText}>
            {office ? t("officeTools.upgradeBody") : t("officeTools.noOfficeBody")}
          </Text>
          <PrimaryButton
            label={t("officeTools.upgradeBtn")}
            onPress={() => router.push("/premium")}
            style={{ marginTop: spacing.md }}
          />
        </View>
      </ScrollView>
    );
  }

  const daily = analytics?.daily.slice(-30) ?? [];
  const maxViews = Math.max(1, ...daily.map((d) => d.views));
  const conversion = analytics
    ? `${Math.round((analytics.conversionRate <= 1 ? analytics.conversionRate * 100 : analytics.conversionRate) * 10) / 10}%`
    : "0%";

  const Stat = ({ label, value }: { label: string; value: string }) => (
    <View style={styles.statBox}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Text style={styles.title}>{t("officeTools.title")}</Text>
      <Text style={styles.subtitle}>{office.name}</Text>

      {/* ── الفريق ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t("officeTools.teamTitle")}</Text>
        <Text style={styles.bodyText}>{t("officeTools.teamHint")}</Text>
        <Text style={styles.metaText}>
          {t("officeTools.teamCount", { count: team.length, limit: OFFICE_TEAM_LIMIT })}
        </Text>
        {team.map((member) => (
          <View key={member.userId} style={styles.memberRow}>
            <View style={styles.memberText}>
              <Text style={styles.memberName} numberOfLines={1}>
                {member.fullName}
              </Text>
              <Text style={styles.metaText}>
                {member.role === "owner" ? t("officeTools.owner") : t("officeTools.member")}
              </Text>
            </View>
            {member.role !== "owner" ? (
              <Pressable
                style={[styles.removeBtn, busy != null && { opacity: 0.5 }]}
                onPress={() => removeMember(member)}
                disabled={busy != null}
                accessibilityRole="button"
                accessibilityLabel={`${t("officeTools.remove")}: ${member.fullName}`}
              >
                <Text style={styles.removeText}>{t("officeTools.remove")}</Text>
              </Pressable>
            ) : null}
          </View>
        ))}
        <TextInput
          style={styles.input}
          value={email}
          onChangeText={setEmail}
          placeholder={t("officeTools.emailPlaceholder")}
          placeholderTextColor={colors.onSurfaceVariant}
          keyboardType="email-address"
          textAlign="left"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <PrimaryButton
          label={t("officeTools.addMember")}
          onPress={addMember}
          loading={busy === "add"}
          disabled={!email.trim() || team.length >= OFFICE_TEAM_LIMIT || busy != null}
          style={{ marginTop: spacing.sm }}
        />
      </View>

      {/* ── التحليلات ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t("officeTools.analyticsTitle")}</Text>
        <Text style={styles.bodyText}>{t("officeTools.analyticsHint")}</Text>
        {!analytics ? (
          <Text style={styles.emptyText}>{t("officeTools.analyticsEmpty")}</Text>
        ) : (
          <>
            <View style={styles.statGrid}>
              <Stat label={t("officeTools.totalViews")} value={String(analytics.totalViews)} />
              <Stat label={t("officeTools.totalFavorites")} value={String(analytics.totalFavorites)} />
              <Stat label={t("officeTools.totalConversations")} value={String(analytics.totalConversations)} />
              <Stat label={t("officeTools.totalDeals")} value={String(analytics.totalDeals)} />
            </View>
            <Text style={styles.metaText}>
              {t("officeTools.conversion")}: {conversion}
            </Text>
            <Text style={styles.label}>{t("officeTools.dailyViews")}</Text>
            <View style={styles.chart}>
              {daily.map((d) => (
                <View
                  key={d.date}
                  style={[styles.chartBar, { height: 4 + (d.views / maxViews) * 68 }]}
                />
              ))}
            </View>
            <Text style={styles.label}>{t("officeTools.perListing")}</Text>
            {analytics.listings.length === 0 ? (
              <Text style={styles.emptyText}>{t("officeTools.noListings")}</Text>
            ) : (
              analytics.listings.map((l) => (
                <View key={l.listingId} style={styles.listingRow}>
                  <Text style={styles.memberName} numberOfLines={1}>
                    {l.title}
                  </Text>
                  <Text style={styles.metaText}>
                    {t("officeTools.totalViews")} {l.views} · {t("officeTools.totalFavorites")} {l.favorites} ·{" "}
                    {t("officeTools.totalConversations")} {l.conversations} · {t("officeTools.totalDeals")}{" "}
                    {l.deals}
                  </Text>
                </View>
              ))
            )}
          </>
        )}
      </View>

      {/* ── الرابط المخصص ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t("officeTools.slugTitle")}</Text>
        <Text style={styles.bodyText}>{t("officeTools.slugHint")}</Text>
        {officeLink ? (
          <>
            <Text style={styles.label}>{t("officeTools.currentLink")}</Text>
            <Text style={styles.linkText} selectable>
              {officeLink}
            </Text>
            <PrimaryButton
              label={t("officeTools.shareLink")}
              variant="outline"
              onPress={shareLink}
              style={{ marginTop: spacing.sm }}
            />
          </>
        ) : null}
        <TextInput
          style={[styles.input, { marginTop: spacing.md }]}
          value={slug}
          onChangeText={(v) => setSlug(v.toLowerCase())}
          placeholder={t("officeTools.slugPlaceholder")}
          placeholderTextColor={colors.onSurfaceVariant}
          textAlign="left"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <PrimaryButton
          label={t("officeTools.slugSave")}
          onPress={saveSlug}
          loading={busy === "slug"}
          disabled={!slug.trim() || slug.trim().toLowerCase() === (office.slug ?? "") || busy != null}
          style={{ marginTop: spacing.sm }}
        />
      </View>
    </ScrollView>
  );
}

function createStyles(isArabic: boolean, bottomInset: number) {
  const dir = isArabic ? "row-reverse" : "row";
  const align = isArabic ? "right" : "left";
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    centered: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.md,
      backgroundColor: colors.background,
      padding: spacing.lg,
    },
    content: { padding: spacing.containerMargin, paddingBottom: bottomInset + spacing.xl },
    title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: align },
    subtitle: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: align, marginTop: spacing.xs, marginBottom: spacing.lg },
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
    bodyText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: align },
    metaText: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: align },
    emptyText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center" },
    label: { fontSize: typography.labelSm.fontSize, fontWeight: "600", color: colors.onSurfaceVariant, textAlign: align, marginTop: spacing.md },
    input: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      color: colors.onSurface,
      fontSize: typography.bodyMd.fontSize,
      textAlign: align, backgroundColor: colors.surfaceContainerLowest,
      marginTop: spacing.sm,
    },
    memberRow: { flexDirection: dir, alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xs },
    memberText: { flex: 1 },
    memberName: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: align },
    removeBtn: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.sm, paddingVertical: 6 },
    removeText: { fontSize: 13, fontWeight: "700", color: colors.error },
    statGrid: { flexDirection: dir, flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
    statBox: {
      flexGrow: 1,
      flexBasis: "45%",
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.md,
      padding: spacing.md,
      alignItems: "center",
      gap: 2,
    },
    statValue: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface },
    statLabel: { fontSize: 13, color: colors.onSurfaceVariant },
    chart: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 2,
      height: 80,
      marginTop: spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: colors.outlineVariant,
    },
    chartBar: { flex: 1, backgroundColor: colors.secondary, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
    listingRow: { paddingVertical: spacing.xs, gap: 2 },
    linkText: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.secondary, textAlign: "left" },
  });
}
