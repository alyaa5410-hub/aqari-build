import React, { useMemo } from "react";
import { Tabs, useRouter } from "expo-router";
import { View, Pressable, Text, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radius, spacing, typography } from "../../src/theme/tokens";
import { useT, type TKey } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";

/**
 * Ø´Ø±ÙŠØ· ØªÙ†Ù‚Ù‘Ù„ Ø³ÙÙ„ÙŠ Ù…Ø®ØµÙ‘Øµ ÙŠØ·Ø§Ø¨Ù‚ ØªØµÙ…ÙŠÙ… Stitch Ø§Ù„Ø£ØµÙ„ÙŠ (code.html / screen.png):
 * 4 Ø¹Ù†Ø§ØµØ± ØªÙ†Ù‚Ù‘Ù„ + Ø²Ø± "Ø¥Ø¶Ø§ÙØ©" Ù…Ø±ØªÙØ¹ Ø¨Ø´ÙƒÙ„ FAB ÙÙŠ Ø§Ù„Ù…Ù†ØªØµÙ. Ù†Ø³ØªØ®Ø¯Ù… tabBar
 * Ù…Ø®ØµÙ‘Øµ Ø¨Ø¯Ù„ Ø§Ù„Ø§ÙØªØ±Ø§Ø¶ÙŠ Ù„ØªØ­Ù‚ÙŠÙ‚ Ù†ÙØ³ Ø§Ù„Ø´ÙƒÙ„ Ø¨Ø¯Ù‚Ø© (Ø§Ù„Ø²Ø± Ø§Ù„Ø¨Ø§Ø±Ø²ØŒ Ø§Ù„Ø£ÙŠÙ‚ÙˆÙ†Ø© Ø§Ù„Ù…Ø¹Ø¨Ø£Ø©
 * Ù„Ù„Ø¹Ù†ØµØ± Ø§Ù„Ù†Ø´Ø·).
 *
 * Ø§Ù„ØªØ±ØªÙŠØ¨ Ù…Ù† Ø§Ù„ÙŠÙ…ÙŠÙ† Ù„Ù„ÙŠØ³Ø§Ø± ÙÙŠ Ø§Ù„ØªØµÙ…ÙŠÙ… Ø§Ù„Ø£ØµÙ„ÙŠ: Ø§Ù„Ø±Ø¦ÙŠØ³ÙŠØ©ØŒ Ø¨Ø­Ø«ØŒ Ø¥Ø¶Ø§ÙØ©ØŒ Ø§Ù„Ù…ÙØ¶Ù„Ø©ØŒ Ø­Ø³Ø§Ø¨ÙŠ.
 * Ø¨Ù…Ø§ Ø£Ù†Ù†Ø§ Ù„Ø§ Ù†ÙØ±Ø¶ RTL Ø¹Ù„Ù‰ Ù…Ø³ØªÙˆÙ‰ Ø§Ù„Ù†Ø¸Ø§Ù… (Ø§Ù†Ø¸Ø± app/_layout.tsx)ØŒ Ù†Ø¨Ù†ÙŠ Ù‡Ø°Ø§
 * Ø§Ù„ØªØ±ØªÙŠØ¨ ÙŠØ¯ÙˆÙŠÙ‹Ø§ Ø¨ØªØ±ØªÙŠØ¨ Ø¹Ù†Ø§ØµØ± Ù…ØµÙÙˆÙØ© TABS Ù†ÙØ³Ù‡Ø§ Ù…Ù† Ø§Ù„ÙŠÙ…ÙŠÙ† Ù„Ù„ÙŠØ³Ø§Ø±.
 */

const TABS: { name: string; labelKey: TKey; icon: keyof typeof Ionicons.glyphMap }[] = [
  { name: "index", labelKey: "tabs.home", icon: "home" },
  { name: "search", labelKey: "tabs.search", icon: "search" },
  { name: "favorites", labelKey: "tabs.favorites", icon: "heart" },
  { name: "profile", labelKey: "tabs.profile", icon: "person" },
];

function CustomTabBar({ state, navigation, styles }: any) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const t = useT();

  const routesByName = Object.fromEntries(state.routes.map((r: any, i: number) => [r.name, { ...r, index: i }]));

  const renderTab = (tab: (typeof TABS)[number]) => {
    const route = routesByName[tab.name];
    if (!route) return null;
    const isFocused = state.index === route.index;
    return (
      <Pressable
        key={tab.name}
        onPress={() => {
          const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
          if (!isFocused && !event.defaultPrevented) navigation.navigate(route.name);
        }}
        style={({ pressed }) => [styles.tabItem, pressed && { opacity: 0.7 }]}
        accessibilityRole="tab"
        accessibilityLabel={t(tab.labelKey)}
        accessibilityState={{ selected: isFocused }}
      >
        <Ionicons
          name={isFocused ? tab.icon : (`${tab.icon}-outline` as keyof typeof Ionicons.glyphMap)}
          size={22}
          color={isFocused ? colors.secondary : colors.onSurfaceVariant}
        />
        <Text style={[styles.tabLabel, { color: isFocused ? colors.secondary : colors.onSurfaceVariant }]}>
          {t(tab.labelKey)}
        </Text>
      </Pressable>
    );
  };

  // Ø§Ù„ÙŠÙ…ÙŠÙ†: Ø§Ù„Ø±Ø¦ÙŠØ³ÙŠØ©ØŒ Ø¨Ø­Ø« â€” Ø§Ù„Ù…Ù†ØªØµÙ: Ø¥Ø¶Ø§ÙØ© (FAB) â€” Ø§Ù„ÙŠØ³Ø§Ø±: Ø§Ù„Ù…ÙØ¶Ù„Ø©ØŒ Ø­Ø³Ø§Ø¨ÙŠ
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      {renderTab(TABS[0])}
      {renderTab(TABS[1])}

      <Pressable style={({ pressed }) => [styles.fabWrap, pressed && { opacity: 0.85 }]} onPress={() => router.push("/add-listing")} accessibilityRole="button" accessibilityLabel={t("tabs.add")}>
        <View style={styles.fab}>
          <Ionicons name="add" size={30} color={colors.onSecondary} />
        </View>
        <Text style={[styles.tabLabel, { color: colors.secondary, fontWeight: "700" }]}>{t("tabs.add")}</Text>
      </Pressable>

      {renderTab(TABS[2])}
      {renderTab(TABS[3])}
    </View>
  );
}

export default function TabsLayout() {
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  return (
    <Tabs
      tabBar={(props) => <CustomTabBar {...props} styles={styles} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="search" />
      <Tabs.Screen name="favorites" />
      <Tabs.Screen name="profile" />
    </Tabs>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  bar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    justifyContent: "space-around",
    alignItems: "flex-end",
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceContainerHighest,
    paddingTop: spacing.sm,
  },
  tabItem: { alignItems: "center", justifyContent: "center", gap: 2, width: 68, minHeight: 52 },
  tabLabel: { fontSize: 12, lineHeight: 16, marginTop: 2, textAlign: "center" },
  fabWrap: { alignItems: "center", width: 76, minHeight: 52, marginTop: -28 },
  fab: {
    width: 56,
    height: 56,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: colors.secondary,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  });
}
