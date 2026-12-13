import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, Pressable, Modal, Alert, Image, ScrollView } from "react-native";
import { useRouter, usePathname } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, spacing, typography, radius } from "../theme/tokens";
import { getDataService, setSupabaseCurrentUserId } from "../lib/dataService";
import { signOut, getCurrentSession, onAuthStateChange } from "../lib/authService";
import { isSupabaseConfigured } from "../lib/supabaseClient";
import { confirmAndRun } from "../lib/dialogs";
import { resolveEffectivePremium, type EffectivePremiumState } from "../lib/featured";
import type { Office, Profile } from "../lib/types";
import { useIsArabic } from "../lib/language";
import { useT, type TKey } from "../lib/i18n";
import { humanErrorMessage } from "./humanError";

interface DrawerMenuProps {
  visible: boolean;
  onClose: () => void;
}

const MENU_ITEMS: { labelKey: TKey; icon: keyof typeof Ionicons.glyphMap; route: string; match: string[] }[] = [
  { labelKey: "drawer.home", icon: "home-outline", route: "/(tabs)", match: ["/", "/(tabs)"] },
  { labelKey: "drawer.search", icon: "search-outline", route: "/(tabs)/search", match: ["/search"] },
  { labelKey: "drawer.favorites", icon: "heart-outline", route: "/(tabs)/favorites", match: ["/favorites"] },
  { labelKey: "drawer.profile", icon: "person-outline", route: "/(tabs)/profile", match: ["/profile"] },
  // أيقونة الماسة طلب احمد نفسه — تبقى كما هي.
  { labelKey: "drawer.addListing", icon: "diamond-outline", route: "/add-listing", match: ["/add-listing"] },
  { labelKey: "drawer.requestProperty", icon: "file-tray-full-outline", route: "/request-property", match: ["/request-property"] },
  { labelKey: "drawer.settings", icon: "settings-outline", route: "/settings", match: ["/settings"] },
];

const EMPTY_PREMIUM: EffectivePremiumState = { isPremium: false, isLifetime: false, premiumUntil: null };

export function DrawerMenu({ visible, onClose }: DrawerMenuProps) {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const isArabic = useIsArabic();
  const t = useT();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  // حالة الجلسة الحقيقية: null = لم تُفحص بعد، "" = زائر، غير ذلك معرّف المستخدم.
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [officePremium, setOfficePremium] = useState<EffectivePremiumState>(EMPTY_PREMIUM);
  const [office, setOffice] = useState<Office | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const isSignedIn = Boolean(sessionUserId);
  useEffect(() => { setCoverFailed(false); }, [office?.coverUrl]);
  useEffect(() => { setAvatarFailed(false); }, [office?.logoUrl, profile?.avatarUrl]);

  const resetState = useCallback(() => {
    setProfile(null);
    setIsAdminUser(false);
    setOfficePremium(EMPTY_PREMIUM);
    setOffice(null);
    setCoverFailed(false);
    setAvatarFailed(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getCurrentSession()
      .then((s) => { if (!cancelled) setSessionUserId(s?.user?.id ?? ""); })
      .catch(() => { if (!cancelled) setSessionUserId(""); });
    const unsub = onAuthStateChange((userId) => {
      setSessionUserId(userId ?? "");
      if (!userId) resetState();
    });
    return () => { cancelled = true; unsub(); };
  }, [resetState]);

  useEffect(() => {
    if (!visible || !sessionUserId) {
      if (!sessionUserId) resetState();
      return;
    }
    let cancelled = false;
    setSupabaseCurrentUserId(sessionUserId);
    const svc = getDataService();
    svc.getProfile(sessionUserId).then((p) => {
      if (cancelled) return;
      setProfile(p);
      setIsAdminUser(Boolean(p?.isAdmin));
    }).catch(() => { if (!cancelled) resetState(); });
    svc.getOfficeByOwner(sessionUserId).then(async (off) => {
      if (cancelled) return;
      setOffice(off);
      if (!off) { setOfficePremium(EMPTY_PREMIUM); return; }
      const [ownerEmail, royaEnabled] = await Promise.all([
        svc.getOfficeOwnerEmail(off.id),
        svc.getRoyaPremiumEnabled().catch(() => true),
      ]);
      if (!cancelled) setOfficePremium(resolveEffectivePremium(off, ownerEmail, royaEnabled));
    }).catch(() => { if (!cancelled) setOfficePremium(EMPTY_PREMIUM); });
    return () => { cancelled = true; };
  }, [visible, sessionUserId, resetState]);

  const navigate = (route: string) => {
    onClose();
    const accountOnly = ["/(tabs)/favorites", "/(tabs)/profile", "/add-listing", "/request-property", "/settings"];
    if (!isSignedIn && isSupabaseConfigured && accountOnly.includes(route)) {
      router.push("/auth/sign-in" as never);
      return;
    }
    router.push(route as never);
  };

  const handleSignOut = () => {
    confirmAndRun(t("drawer.signOut"), t("profile.signOutConfirm"), t("drawer.signOut"), async () => {
      try {
        await signOut();
        resetState();
        setSessionUserId("");
        onClose();
      } catch (e: any) {
        Alert.alert(t("profile.signOutFailTitle"), humanErrorMessage(e, t, t("profile.tryAgain")));
      }
    });
  };

  const renderItem = (
    key: string,
    label: string,
    icon: keyof typeof Ionicons.glyphMap,
    onPress: () => void,
    opts: { active?: boolean; color?: string } = {},
  ) => (
    <Pressable
      key={key}
      style={({ pressed }) => [styles.menuItem, opts.active && styles.menuItemActive, pressed && { opacity: 0.85 }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(opts.active) }}
    >
      {/* عمود أيقونة بعرض ثابت: كل الأيقونات على خط واحد، وكل النصوص
          تبدأ من نفس النقطة وبنفس المسافة عن أيقونتها — لا نص أبعد من غيره. */}
      <View style={styles.menuIcon}>
        <Ionicons name={icon} size={22} color={opts.color ?? (opts.active ? colors.primary : colors.onSurfaceVariant)} />
      </View>
      <Text
        style={[styles.menuLabel, opts.active && styles.menuLabelActive, opts.color ? { color: opts.color } : null]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      {/* الخلفية زر مستقل شقيق للقائمة لا أب لها: أبٌ قابل للضغط حول أزرار
          القائمة = <button> داخل <button> على الويب (خطأ hydration). */}
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel={t("drawer.close")} />
        <View
          style={[
            styles.drawer,
            isArabic ? styles.drawerOnRight : styles.drawerOnLeft,
            { paddingTop: isSignedIn && office?.coverUrl && !coverFailed ? 0 : insets.top + spacing.md, paddingBottom: insets.bottom + spacing.lg },
          ]}
        >
          <Pressable
            style={[styles.closeButton, isArabic ? styles.closeOnLeft : styles.closeOnRight]}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t("drawer.close")}
          >
            <Ionicons name="close" size={22} color={colors.onSurfaceVariant} />
          </Pressable>

          <ScrollView showsVerticalScrollIndicator={false}>
            {/* رأس الحساب: إن كان للمستخدم مكتب/شركة نعرض غلافه وشعاره واسمه
                (offices.cover_url/logo_url/name) كما كان يظهر لاحمد، وإلا
                صورة ملفه الشخصي واسمه. */}
            {isSignedIn && office?.coverUrl && !coverFailed ? (
              <Image source={{ uri: office.coverUrl }} style={styles.coverBanner} resizeMode="cover" onError={() => setCoverFailed(true)} />
            ) : null}
            <View style={[styles.header, isSignedIn && office?.coverUrl && !coverFailed ? styles.headerOnCover : null]}>
              {isSignedIn && (office?.logoUrl || profile?.avatarUrl) && !avatarFailed ? (
                <Image source={{ uri: (office?.logoUrl || profile?.avatarUrl) as string }} style={[styles.avatarLarge, styles.avatarRing]} onError={() => setAvatarFailed(true)} />
              ) : (
                <View style={[styles.avatarLarge, styles.avatarFallback]}>
                  <Ionicons name="person-outline" size={34} color={colors.onSurfaceVariant} />
                </View>
              )}
              <Text style={styles.userName} numberOfLines={2}>
                {isSignedIn ? (office?.name || profile?.fullName || t("drawer.defaultName")) : t("drawer.guest")}
              </Text>
              {!isSignedIn ? <Text style={styles.guestHint}>{t("drawer.guestHint")}</Text> : null}
              {isSignedIn && isAdminUser ? (
                <View style={styles.premiumBadge}>
                  <Ionicons name="shield-checkmark" size={14} color={colors.onSecondary} />
                  <Text style={styles.premiumBadgeText}>{t("drawer.premiumAdmin")}</Text>
                </View>
              ) : isSignedIn && officePremium.isPremium ? (
                <View style={styles.premiumBadge}>
                  <Ionicons name="diamond" size={14} color={colors.onSecondary} />
                  <Text style={styles.premiumBadgeText}>
                    {officePremium.isLifetime ? t("drawer.premiumLifetime") : t("drawer.premium")}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.divider} />

            {MENU_ITEMS.map((item) =>
              renderItem(item.route, t(item.labelKey), item.icon, () => navigate(item.route), {
                active: item.match.includes(pathname),
              }),
            )}

            {isSignedIn && isAdminUser
              ? renderItem("admin", t("route.adminPanel"), "shield-checkmark-outline", () => navigate("/admin"), {
                  active: pathname.startsWith("/admin"),
                })
              : null}

            <View style={styles.divider} />

            {isSignedIn
              ? renderItem("sign-out", t("drawer.signOut"), "log-out-outline", handleSignOut, { color: colors.error })
              : renderItem("sign-in", t("drawer.signIn"), "log-in-outline", () => navigate("/auth/sign-in"), { color: colors.secondary })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.5)",
    },
    drawer: {
      position: "absolute",
      top: 0,
      bottom: 0,
      width: 280,
      maxWidth: "85%",
      backgroundColor: colors.surface,
      elevation: 8,
    },
    drawerOnRight: {
      right: 0,
      borderTopLeftRadius: radius.lg,
      borderBottomLeftRadius: radius.lg,
    },
    drawerOnLeft: {
      left: 0,
      borderTopRightRadius: radius.lg,
      borderBottomRightRadius: radius.lg,
    },
    closeButton: {
      position: "absolute",
      top: spacing.sm,
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      zIndex: 1,
    },
    closeOnLeft: { left: spacing.xs },
    closeOnRight: { right: spacing.xs },
    coverBanner: {
      width: "100%",
      height: 110,
    },
    headerOnCover: { marginTop: -40 },
    avatarRing: { borderWidth: 3, borderColor: colors.surface },
    header: {
      alignItems: "center",
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      gap: spacing.sm,
    },
    avatarLarge: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor: colors.surfaceContainerHigh,
    },
    avatarFallback: {
      alignItems: "center",
      justifyContent: "center",
    },
    userName: {
      fontSize: typography.headlineMd.fontSize,
      fontWeight: "700",
      color: colors.onSurface,
      textAlign: "center",
    },
    guestHint: {
      fontSize: 13,
      color: colors.onSurfaceVariant,
      textAlign: "center",
    },
    premiumBadge: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.secondary,
      borderRadius: radius.sm,
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
    },
    premiumBadgeText: { color: colors.onSecondary, fontSize: 12, fontWeight: "700" },
    divider: {
      height: 1,
      backgroundColor: colors.surfaceContainerHighest,
      marginVertical: spacing.sm,
      marginHorizontal: spacing.lg,
    },
    menuItem: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.md,
      minHeight: 48,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      marginHorizontal: spacing.sm,
      borderRadius: radius.md,
    },
    menuItemActive: {
      backgroundColor: colors.surfaceContainerHigh,
    },
    // عرض ثابت + توسيط: الأيقونات متوازية مهما اختلف رسمها،
    // والنص بعدها يبدأ دائمًا من نفس الإحداثي.
    menuIcon: {
      width: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    menuLabel: {
      flex: 1,

      fontSize: typography.bodyMd.fontSize,
      color: colors.onSurface,
      textAlign: isArabic ? "right" : "left",
    },
    menuLabelActive: {
      fontWeight: "700",
      color: colors.primary,
    },
  });
}
