import React, { useMemo } from "react";
import { View, Text, ScrollView, StyleSheet } from "react-native";
import { colors, spacing, typography, radius } from "../theme/tokens";
import type { LegalSection } from "../lib/legal";
import { LEGAL_META } from "../lib/legal";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

interface LegalDocProps {
  title: string;
  intro: string[];
  sections: LegalSection[];
}

export function LegalDoc({ title, intro, sections }: LegalDocProps) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title} selectable>{title}</Text>

      {intro.map((p, i) => (
        <Text key={`intro-${i}`} style={styles.intro} selectable>
          {p}
        </Text>
      ))}

      {sections.map((section, i) => (
        <View key={i} style={styles.section}>
          <Text style={styles.heading} selectable>{`\u2066${i + 1}.\u2069 ${section.title}`}</Text>
          {section.paragraphs.map((p, j) => (
            <Text key={j} style={styles.body} selectable>
              {p}
            </Text>
          ))}
        </View>
      ))}

      <View style={styles.metaBox}>
        <Text style={styles.metaText}>{t("legaldoc.lastUpdated", { date: LEGAL_META.lastUpdated })}</Text>
        {LEGAL_META.disclaimer ? <Text style={styles.metaText}>{LEGAL_META.disclaimer}</Text> : null}
      </View>
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, paddingBottom: spacing.xl },
  title: {
    fontSize: typography.headlineLg.fontSize,
    fontWeight: "700",
    color: colors.onSurface,
    textAlign: isArabic ? "right" : "left",
    marginBottom: spacing.md,
  },
  intro: {
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurfaceVariant,
    lineHeight: 24,
    textAlign: isArabic ? "right" : "left",
    marginBottom: spacing.sm,
  },
  section: { marginTop: spacing.lg },
  heading: {
    fontSize: typography.headlineMd.fontSize,
    fontWeight: "700",
    color: colors.secondary,
    textAlign: isArabic ? "right" : "left",
    marginBottom: spacing.sm,
  },
  body: {
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    lineHeight: 24,
    textAlign: isArabic ? "right" : "left",
    marginBottom: spacing.sm,
  },
  metaBox: {
    marginTop: spacing.xl,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerLowest,
    gap: spacing.sm,
  },
  metaText: {
    fontSize: typography.labelSm.fontSize,
    color: colors.onSurfaceVariant,
    lineHeight: 20,
    textAlign: isArabic ? "right" : "left",
  },
  disclaimerText: {
    fontSize: typography.labelSm.fontSize,
    color: colors.onSurfaceVariant,
    lineHeight: 20,
    textAlign: "right",
  },
  });
}