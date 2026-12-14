import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, radius, typography, fontFamily } from "../theme/tokens";
import { registerDialogBridge, type DialogVariant } from "../lib/dialogs";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

/**
 * DialogHost — نافذة منبثقة بهوية التطبيق (بدل window.alert/confirm أو
 * نافذة النظام). تُركَّب مرة واحدة في app/_layout.tsx وتُربط بجسر
 * src/lib/dialogs.ts، فتصبح كل رسائل notifyAlert وconfirmAndRun تعرض في
 * هذه النافذة نفسها على الويب والجوال بألوان / خط / RTL التطبيق.
 *
 * - أيقونة حسب النتيجة (نجاح/فشل/معلومة/تأكيد) بلونها النسيجي.
 * - زر واحد «حسناً» للتنبيه، وزرا «إلغاء» + زر التأكيد للحوارات.
 * - حركة ظهور/اختفاء باهتة مع تحجيم، وطابور للرسائل المتتالية.
 */

type DialogVariantExt = DialogVariant | "confirm";

interface NotifyRequest {
  kind: "notify";
  title: string;
  message?: string;
  variant: DialogVariant;
}

interface ConfirmRequest {
  kind: "confirm";
  title: string;
  message?: string;
  confirmLabel: string;
  destructive: boolean;
  onConfirm: () => void;
}

type Request = NotifyRequest | ConfirmRequest;

/** استنتاج نوع التنبيه من عنوان الرسالة إن لم يُمرَّر صراحةً. */
function inferVariant(title: string): DialogVariant {
  const s = title.trim();
  if (s.startsWith("تم") || s.startsWith("Done")) return "success";
  if (s.startsWith("تعذّر") || s.startsWith("Failed") || s.startsWith("خطأ") || s.startsWith("Error")) {
    return "error";
  }
  return "info";
}

function iconFor(r: Request): { name: keyof typeof Ionicons.glyphMap; color: string; bg: string } {
  if (r.kind === "confirm") {
    return { name: "help-circle-outline", color: colors.secondary, bg: colors.secondaryContainer };
  }
  switch (r.variant) {
    case "success":
      return { name: "checkmark-circle", color: colors.success, bg: "rgba(46,125,50,0.14)" };
    case "error":
      return { name: "alert-circle", color: colors.error, bg: colors.errorContainer };
    default:
      return { name: "information-circle", color: colors.primary, bg: "rgba(2,9,18,0.08)" };
  }
}

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const t = useT();
  const isArabic = useIsArabic();
  const [current, setCurrent] = useState<Request | null>(null);
  const [visible, setVisible] = useState(false);
  const queueRef = useRef<Request[]>([]);
  const anim = useRef(new Animated.Value(0)).current;

  const showNext = useCallback(() => {
    const next = queueRef.current.shift();
    if (!next) return;
    setCurrent(next);
    setVisible(true);
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 200, useNativeDriver: true }).start();
  }, [anim]);

  const dismiss = useCallback(
    (onClosed?: () => void) => {
      Animated.timing(anim, { toValue: 0, duration: 130, useNativeDriver: true }).start(() => {
        setVisible(false);
        setCurrent(null);
        onClosed?.();
        showNext();
      });
    },
    [anim, showNext]
  );

  const notify = useCallback(
    (title: string, message?: string, variant?: DialogVariant) => {
      queueRef.current.push({ kind: "notify", title, message, variant: variant ?? inferVariant(title) });
      showNext();
    },
    [showNext]
  );

  const confirm = useCallback(
    (
      title: string,
      message: string,
      confirmLabel: string,
      onConfirm: () => void,
      destructive: boolean
    ) => {
      queueRef.current.push({ kind: "confirm", title, message, confirmLabel, destructive, onConfirm });
      showNext();
    },
    [showNext]
  );

  useEffect(() => {
    registerDialogBridge({ notify, confirm });
  }, [notify, confirm]);

  const closeAsCancel = useCallback(() => {
    if (current?.kind === "confirm") dismiss(); // إلغاء — لا يُنفَّذ onConfirm
    else dismiss();
  }, [current, dismiss]);

  if (!current) return <>{children}</>;

  const icon = iconFor(current);
  const styles = createStyles(isArabic);
  const Icon = Ionicons;

  return (
    <>
      {children}
      <Modal
        transparent
        visible={visible}
        animationType="none"
        onRequestClose={closeAsCancel}
        statusBarTranslucent
      >
        <Animated.View
          style={[styles.backdrop, { opacity: anim.interpolate({ inputRange: [0, 1], outputRange: [0, 0.9] }) }]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={closeAsCancel} accessibilityLabel="close" />
          <Animated.View
            style={[
              styles.card,
              {
                opacity: anim,
                transform: [
                  {
                    scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }),
                  },
                ],
              },
            ]}
          >
            <View style={[styles.iconCircle, { backgroundColor: icon.bg }]}>
              <Icon name={icon.name} size={38} color={icon.color} />
            </View>

            <Text style={styles.title}>{current.title}</Text>
            {Boolean(current.message) && <Text style={styles.message}>{current.message}</Text>}

            {current.kind === "notify" ? (
              <Pressable
                style={({ pressed }) => [styles.button, styles.buttonPrimary, pressed && styles.pressed]}
                onPress={() => dismiss()}
              >
                <Text style={styles.buttonPrimaryText}>{t("dialog.ok")}</Text>
              </Pressable>
            ) : (
              <View style={styles.actionsRow}>
                <Pressable
                  style={({ pressed }) => [styles.button, styles.buttonCancel, pressed && styles.pressed]}
                  onPress={() => dismiss()}
                >
                  <Text style={styles.buttonCancelText}>{t("dialog.cancel")}</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    styles.button,
                    current.destructive ? styles.buttonDestructive : styles.buttonPrimary,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => dismiss(current.onConfirm)}
                >
                  <Text
                    style={current.destructive ? styles.buttonDestructiveText : styles.buttonPrimaryText}
                  >
                    {current.confirmLabel}
                  </Text>
                </Pressable>
              </View>
            )}
          </Animated.View>
        </Animated.View>
      </Modal>
    </>
  );
}

function createStyles(isArabic: boolean) {
  const ltr = !isArabic;
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.45)",
      alignItems: "center",
      justifyContent: "center",
      padding: spacing.lg,
    },
    card: {
      width: "100%",
      maxWidth: 420,
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.lg,
      paddingVertical: spacing.lg,
      paddingHorizontal: spacing.lg,
      alignItems: "center",
      shadowColor: "#000",
      shadowOpacity: 0.25,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 10 },
      elevation: 10,
    },
    iconCircle: {
      width: 68,
      height: 68,
      borderRadius: radius.full,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: spacing.md,
    },
    title: {
      fontFamily: fontFamily.bold,
      fontSize: typography.headlineMd.fontSize,
      lineHeight: typography.headlineMd.lineHeight,
      color: colors.onSurface,
      textAlign: "center",
      marginBottom: spacing.xs,
    },
    message: {
      fontFamily: fontFamily.regular,
      fontSize: typography.bodyLg.fontSize,
      lineHeight: typography.bodyLg.lineHeight,
      color: colors.onSurfaceVariant,
      textAlign: isArabic ? "right" : "left",
      alignSelf: "stretch",
      marginBottom: spacing.md,
    },
    actionsRow: {
      flexDirection: ltr ? "row" : "row-reverse",
      alignSelf: "stretch",
      gap: spacing.sm,
      marginTop: spacing.sm,
    },
    button: {
      flex: 1,
      paddingVertical: 13,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      alignItems: "center",
      justifyContent: "center",
    },
    buttonPrimary: { backgroundColor: colors.primary },
    buttonPrimaryText: {
      fontFamily: fontFamily.semibold,
      fontSize: typography.bodyLg.fontSize,
      color: colors.onPrimary,
      textAlign: "center",
    },
    buttonCancel: { backgroundColor: colors.surfaceContainer },
    buttonCancelText: {
      fontFamily: fontFamily.regular,
      fontSize: typography.bodyLg.fontSize,
      color: colors.onSurface,
      textAlign: "center",
    },
    buttonDestructive: { backgroundColor: colors.error },
    buttonDestructiveText: {
      fontFamily: fontFamily.semibold,
      fontSize: typography.bodyLg.fontSize,
      color: colors.onError,
      textAlign: "center",
    },
    pressed: { opacity: 0.85 },
  });
}