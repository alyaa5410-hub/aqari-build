import React, { useMemo } from "react";
import { View, Text, Pressable, StyleSheet, Modal } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, radius, typography } from "../theme/tokens";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * قائمة إجراءات منزلقة من الأسفل — بُنيت لدعم زر "⋮" (ثلاث نقاط) على بطاقة
 * الإعلان، حيث قائمة خيارات بسيطة عبر Alert.alert غير كافية (محدودة بثلاثة
 * أزرار على معظم المنصات، بينما قائمة صاحب الإعلان تحتاج أكثر من ذلك).
 */
export interface ActionSheetOption {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  destructive?: boolean;
  onPress: () => void;
}

export default function ActionSheet({
  visible,
  onClose,
  title,
  options,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  options: ActionSheetOption[];
}) {
  const t = useT();
  const isArabic = useIsArabic();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(isArabic, insets.bottom), [isArabic, insets.bottom]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          {title ? <Text style={styles.title}>{title}</Text> : null}
          {options.map((opt) => (
            <Pressable
              key={opt.key}
              accessibilityRole="button"
              accessibilityLabel={opt.label}
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
              onPress={() => {
                onClose();
                opt.onPress();
              }}
            >
              <Ionicons name={opt.icon} size={20} color={opt.destructive ? colors.error : colors.onSurface} />
              <Text style={[styles.rowLabel, opt.destructive && { color: colors.error }]} numberOfLines={2}>{opt.label}</Text>
            </Pressable>
          ))}
          <Pressable style={[styles.row, styles.cancelRow]} onPress={onClose} accessibilityRole="button" accessibilityLabel={t("mylistings.cancel")}>
            <Text style={styles.cancelLabel}>{t("mylistings.cancel")}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function createStyles(isArabic: boolean, bottomInset: number) {
  return StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: spacing.md,
    paddingBottom: Math.max(spacing.xl, bottomInset + spacing.md),
    paddingHorizontal: spacing.lg,
  },
  title: {
    fontSize: typography.bodyMd.fontSize,
    fontWeight: "700",
    color: colors.onSurfaceVariant,
    textAlign: isArabic ? "right" : "left",
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 52,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.outlineVariant,
  },
  rowLabel: { flex: 1, fontSize: 15, color: colors.onSurface, fontWeight: "600", textAlign: isArabic ? "right" : "left" },
  cancelRow: { justifyContent: "center", marginTop: spacing.xs },
  cancelLabel: { fontSize: 15, color: colors.onSurfaceVariant, fontWeight: "700" },
  });
}
