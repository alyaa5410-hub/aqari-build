import React, { useMemo } from "react";
import { View, Text, StyleSheet } from "react-native";
import { colors, radius, spacing, typography } from "../theme/tokens";
import type { Message } from "../lib/types";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

export function ChatBubble({ message, isOwn }: { message: Message; isOwn: boolean }) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  return (
    <View style={[styles.wrap, isOwn ? styles.wrapOwn : styles.wrapOther]}>
      <View style={[styles.bubble, isOwn ? styles.bubbleOwn : styles.bubbleOther]}>
        <Text selectable style={[styles.text, isOwn ? styles.textOwn : styles.textOther]}>{message.body}</Text>
        <Text style={[styles.time, isOwn ? styles.textOwn : styles.textOther]}>
          {new Date(message.createdAt).toLocaleTimeString(isArabic ? "ar" : "en", { hour: "numeric", minute: "2-digit" })}
        </Text>
      </View>
      {message.flaggedForReview && (
        <Text style={styles.flag}>{t("chatbubble.flaggedForReview")}</Text>
      )}
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  wrap: { marginVertical: 4, maxWidth: "80%" },
  // لا نعتمد على I18nManager.forceRTL (يتطلب إعادة تشغيل كاملة للتطبيق وغير
  // مستقر داخل Expo Go)، بل نتحكم يدويًا بالاتجاه: رسائلي الخاصة على اليمين،
  // رسائل الطرف الآخر على اليسار — كما في أغلب تطبيقات الدردشة العربية.
  wrapOwn: { alignSelf: "flex-end" },
  wrapOther: { alignSelf: "flex-start" },
  bubble: { borderRadius: radius.lg, paddingVertical: 10, paddingHorizontal: 14 },
  bubbleOwn: { backgroundColor: colors.primary },
  bubbleOther: { backgroundColor: colors.surfaceContainerLow },
  text: { fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left" },
  textOwn: { color: colors.onPrimary },
  textOther: { color: colors.onSurface },
  time: { fontSize: 12, opacity: 0.75, marginTop: 2, textAlign: isArabic ? "left" : "right" },
  flag: { fontSize: 12, color: colors.error, marginTop: 2, textAlign: isArabic ? "right" : "left" },
  });
}
