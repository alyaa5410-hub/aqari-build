import React from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { colors, spacing, radius } from "../theme/tokens";
import { captureError } from "../lib/monitoring";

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
    return (
      <View style={styles.centered}>
        <Text style={styles.title}>حدث خطأ غير متوقع</Text>
        <Text style={styles.body}>أعد المحاولة، وإن تكرر الخطأ أعد تشغيل التطبيق.</Text>
        <Pressable style={styles.button} onPress={() => this.setState({ failed: false })}>
          <Text style={styles.buttonText}>إعادة المحاولة</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, padding: spacing.lg, backgroundColor: colors.background },
  title: { fontSize: 18, fontWeight: "700", color: colors.onSurface },
  body: { fontSize: 14, color: colors.onSurfaceVariant, textAlign: "center" },
  button: { backgroundColor: colors.primary, borderRadius: radius.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  buttonText: { color: colors.onPrimary, fontWeight: "700" },
});
