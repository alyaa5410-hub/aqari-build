import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { colors, spacing, radius } from "../theme/tokens";
import { captureError } from "../lib/monitoring";
import { Ionicons } from "@expo/vector-icons";
import { translate } from "../lib/i18n";
import { getCurrentLanguage } from "../lib/language";

/** حد أخطاء عربي: عطل شاشة لا يُسقط التطبيق كله لشاشة بيضاء. */
export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    captureError(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const lang = getCurrentLanguage();
    return (
      <View style={styles.centered} accessibilityLiveRegion="assertive">
        <Ionicons name="alert-circle-outline" size={44} color={colors.error} />
        <Text style={styles.title}>{translate(lang, "error.title")}</Text>
        <Text style={styles.body}>{translate(lang, "error.body")}</Text>
        <Pressable style={({ pressed }) => [styles.button, pressed && { opacity: 0.85 }]} onPress={() => this.setState({ failed: false })} accessibilityRole="button" accessibilityLabel={translate(lang, "error.retry")}>
          <Text style={styles.buttonText}>{translate(lang, "error.retry")}</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, padding: spacing.lg, backgroundColor: colors.background },
  title: { fontSize: 18, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
  body: { fontSize: 14, lineHeight: 22, color: colors.onSurfaceVariant, textAlign: "center" },
  button: { minHeight: 48, justifyContent: "center", backgroundColor: colors.primary, borderRadius: radius.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  buttonText: { color: colors.onPrimary, fontWeight: "700" },
});
