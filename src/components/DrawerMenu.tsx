import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, Pressable, Modal, Alert, Image } from "react-native";
import { useRouter, usePathname } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../theme/tokens";
import { getDataService } from "../lib/dataService";
import { isSupabaseConfigured } from "../lib/supabaseClient";
import { signOut } from "../lib/authService";
import { confirmAndRun } from "../lib/dialogs";
import { resolveEffectivePremium, type EffectivePremiumState } from "../lib/featured";
import type { Profile } from "../lib/types";
import { useIsArabic } from "../lib/language";
import { useT, type TKey } from "../lib/i18n";
import { humanErrorMessage } from "./humanError";

interface DrawerMenuProps {
  visible: boolean;
  onClose: () => void;
}

const MENU_ITEMS: { labelKey: TKey; icon: keyof typeof Ionicons.glyphMap; route: string }[] = [
  { labelKey: "drawer.home", icon: "home-outline", route: "/(tabs)" },
  { labelKey: "drawer.search", icon: "search-outline", route: "/(tabs)/search" },
  { labelKey: "drawer.favorites", icon: "heart-outline", route: "/(tabs)/favorites" },
  { labelKey: "drawer.profile", icon: "person-outline", route: "/(tabs)/profile" },
  { labelKey: "drawer.addListing", icon: "diamond-outline", route: "/add-listing" },
  { labelKey: "drawer.requestProperty", icon: "file-tray-full-outline", route: "/request-property" },
  { labelKey: "drawer.settings", icon: "settings-outline", route: "/settings" },
];

export function DrawerMenu({ visible, onClose }: DrawerMenuProps) {
  const router = useRouter();
  const pathname = usePathname();
  const svc = getDataService();
  // موضع القائمة الجانبية يتبع لغة الواجهة: عربي → يمين الشاشة، إنجليزي → يسارها.
  const isArabic = useIsArabic();
  const t = useT();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [officePremium, setOfficePremium] = useState<EffectivePremiumState>({ isPremium: false, isLifetime: false, premiumUntil: null });

  // كان الاسم هنا ثابتًا "مستخدم عقاري" دومًا حتى مع Supabase حقيقي، رغم أن
  // شاشة "حسابي" (profile.tsx) نفسها أُصلحت لتقرأ الاسم الحقيقي من profiles —
  // القائمة الجانبية وحدها بقيت تعرض بيانات وهمية. أُصلح بنفس النمط هنا.
  useEffect(() => {
    if (!visible) return;
    svc.getProfile(svc.currentUserId).then((p) => {
      setProfile(p);
      setIsAdminUser(Boolean(p?.isAdmin));
    }).catch(() => setProfile(null));
    svc.getOfficeByOwner(svc.currentUserId).then(async (off) => {
      if (!off) {
        setOfficePremium({ isPremium: false, isLifetime: false, premiumUntil: null });
        return;
      }
      const [ownerEmail, royaEnabled] = await Promise.all([
        svc.getOfficeOwnerEmail(off.id),
        svc.getRoyaPremiumEnabled().catch(() => true),
      ]);
      setOfficePremium(resolveEffectivePremium(off, ownerEmail, royaEnabled));
    }).catch(() => {});
  }, [visible]);

  const navigate = (route: string) => {
    onClose();
    if (route === "/(tabs)") {
      router.push(route);
    } else {
      router.push(route);
    }
  };

  const handleSignOut = () => {
    confirmAndRun(t("drawer.signOut"), t("profile.signOutConfirm"), t("drawer.signOut"), async () => {
      try {
        await signOut();
      } catch (e: any) {
        Alert.alert(t("profile.signOutFailTitle"), humanErrorMessage(e, t, t("profile.tryAgain")));
      }
    });
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable
          style={[styles.drawer, isArabic ? styles.drawerOnRight : styles.drawerOnLeft]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.header}>
            {profile?.avatarUrl ? <Image source={{ uri: profile.avatarUrl }} style={styles.avatarLarge} /> : <View style={styles.avatarLarge} />}
            <Text style={styles.userName}>{profile?.fullName || t("drawer.defaultName")}</Text>
            {isAdminUser ? (
              <View style={styles.premiumBadge}>
                <Ionicons name="shield-checkmark" size={14} color={colors.onSecondary} />
                <Text style={styles.premiumBadgeText}>{t("drawer.premiumAdmin")}</Text>
              </View>
            ) : officePremium.isPremium ? (
              <View style={styles.premiumBadge}>
                <Ionicons name="diamond" size={14} color={colors.onSecondary} />
                <Text style={styles.premiumBadgeText}>
                  {officePremium.isLifetime ? t("drawer.premiumLifetime") : t("drawer.premium")}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.divider} />

          {MENU_ITEMS.map((item) => (
            <Pressable
              key={item.route}
              style={styles.menuItem}
              onPress={() => navigate(item.route)}
            >
              <Ionicons name={item.icon} size={22} color={colors.onSurfaceVariant} />
              <Text style={styles.menuLabel}>{t(item.labelKey)}</Text>
            </Pressable>
          ))}

          <View style={styles.divider} />

          {isSupabaseConfigured ? (
            <Pressable style={styles.menuItem} onPress={handleSignOut}>
              <Ionicons name="log-out-outline" size={22} color={colors.error} />
              <Text style={[styles.menuLabel, { color: colors.error }]}>{t("drawer.signOut")}</Text>
            </Pressable>
          ) : (
            <Pressable
              style={styles.menuItem}
              onPress={() => {
                onClose();
                router.push("/auth/sign-in");
              }}
            >
              <Ionicons name="log-in-outline" size={22} color={colors.secondary} />
              <Text style={[styles.menuLabel, { color: colors.secondary }]}>{t("drawer.signIn")}</Text>
            </Pressable>
          )}
        </Pressable>
      </Pressable>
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
    backgroundColor: colors.surface,
    paddingTop: 60,
    paddingBottom: spacing.lg,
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
  userName: {
    fontSize: typography.headlineMd.fontSize,
    fontWeight: "700",
    color: colors.onSurface,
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
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  menuLabel: {
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
  },
  });
}
