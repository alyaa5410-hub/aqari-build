import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing } from "../theme/tokens";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";
import { useIsOnline } from "../lib/network";
import { cacheAgeLabel } from "../lib/offlineCore";

/** شريط انقطاع شبكة عام يظهر فوق كل الشاشات عند فقدان الاتصال. */
export function OfflineBanner() {
  const online = useIsOnline();
  const t = useT();
  const isArabic = useIsArabic();
  if (online) return null;
  return (
    <View style={[styles.banner, { flexDirection: isArabic ? "row-reverse" : "row" }]} accessibilityLiveRegion="polite">
      <Ionicons name="cloud-offline-outline" size={15} color={colors.onErrorContainer} />
      <Text style={[styles.text, { textAlign: isArabic ? "right" : "left" }]}>{t("offline.banner")}</Text>
    </View>
  );
}

/** مؤشر «بيانات محفوظة» مع عمر الكاش، يُعرض فوق قائمة جاءت من الكاش. */
export function CachedDataNotice({ savedAt }: { savedAt: number }) {
  const t = useT();
  const isArabic = useIsArabic();
  const age = cacheAgeLabel(savedAt);
  const when =
    age.days > 0
      ? t("offline.daysAgo", { n: age.days })
      : age.hours > 0
        ? t("offline.hoursAgo", { n: age.hours })
        : age.minutes > 0
          ? t("offline.minutesAgo", { n: age.minutes })
          : t("offline.justNow");
  return (
    <View style={[styles.cached, { flexDirection: isArabic ? "row-reverse" : "row" }]} accessibilityLiveRegion="polite">
      <Ionicons name="time-outline" size={14} color={colors.onSecondaryContainer} />
      <Text style={[styles.cachedText, { textAlign: isArabic ? "right" : "left" }]}>
        {t("offline.cachedData", { when })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    alignItems: "center",
    gap: 6,
    paddingHorizontal: spacing.containerMargin,
    paddingVertical: 6,
    backgroundColor: colors.errorContainer,
  },
  text: { flex: 1, fontSize: 12, fontWeight: "600", color: colors.onErrorContainer },
  cached: {
    alignItems: "center",
    gap: 6,
    marginHorizontal: spacing.containerMargin,
    marginVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.secondaryContainer,
  },
  cachedText: { flex: 1, fontSize: 12, color: colors.onSecondaryContainer },
});
