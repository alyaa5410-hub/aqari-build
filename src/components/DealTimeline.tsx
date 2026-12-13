import React, { useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, radius } from "../theme/tokens";
import type { DealTimelineItem } from "../lib/dealTimeline";
import type { GuideRole } from "../lib/dealGuide";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

const COLLAPSED = 8;

interface Props {
  items: DealTimelineItem[];
  /** معرّفات الأطراف لعرض «مَن فعل هذا» بلغة مفهومة. */
  actors: { buyerId: string; sellerId: string; lawyerId?: string | null; meId: string };
  /** دور المشاهد — يؤثر في نص «التأخير من ...» فقط، الحقائق نفسها لا تتغيّر. */
  role: GuideRole;
}

const LATE_OWNER_KEY: Record<string, string> = {
  buyer: "dealreq.ownerBuyer",
  seller: "dealreq.ownerSeller",
  lawyer: "dealreq.ownerLawyer",
  staff: "dealreq.ownerStaff",
  admin: "dealreq.ownerAdmin",
};

const WHO_KEY: Record<string, string> = {
  buyer: "timeline.whoBuyer",
  seller: "timeline.whoSeller",
  lawyer: "timeline.whoLawyer",
  staff: "timeline.whoStaff",
  admin: "timeline.whoAdmin",
  system: "timeline.whoSystem",
  you: "timeline.whoYou",
};

export function DealTimeline({ items, actors, role }: Props) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [expanded, setExpanded] = useState(false);

  // الأحدث أولًا — القارئ يريد «ماذا حدث مؤخرًا وأين نحن الآن».
  const ordered = useMemo(
    () => items.slice().sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
    [items]
  );
  const shown = expanded ? ordered : ordered.slice(0, COLLAPSED);

  const actorLabel = (id: string | null): string | null => {
    if (!id) return t(WHO_KEY.system);
    if (id === actors.meId) return t(WHO_KEY.you);
    if (id === actors.buyerId) return t(WHO_KEY.buyer);
    if (id === actors.sellerId) return t(WHO_KEY.seller);
    if (actors.lawyerId && id === actors.lawyerId) return t(WHO_KEY.lawyer);
    return null;
  };

  const lateLine = (it: DealTimelineItem): { text: string; mine: boolean } | null => {
    if (!it.lateOwner) return null;
    const mine =
      it.lateOwner === role || (it.lateOwner === "staff" && (role === "staff" || role === "admin"));
    return {
      text: mine ? t("dealreq.lateYou") : t("dealreq.lateFrom", { who: t(LATE_OWNER_KEY[it.lateOwner] ?? "dealreq.ownerAny") }),
      mine,
    };
  };

  const fmt = (at: string): string => {
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString(isArabic ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" });
  };

  return (
    <View style={styles.wrap}>
      {ordered.length === 0 ? (
        <Text style={styles.empty}>{t("timeline.empty")}</Text>
      ) : (
        shown.map((it, idx) => {
          const who = actorLabel(it.actorId);
          const late = lateLine(it);
          return (
            <View key={it.id} style={styles.row}>
              <View style={styles.dotCol}>
                <View style={[styles.dot, it.lateOwner ? styles.dotLate : null]} />
                {idx < shown.length - 1 ? <View style={styles.line} /> : null}
              </View>
              <View style={styles.body}>
                <Text style={styles.title}>{t(it.titleKey)}</Text>
                <Text style={styles.desc}>{t(it.bodyKey)}</Text>
                <View style={styles.metaRow}>
                  <Text style={styles.meta}>{fmt(it.at)}</Text>
                  {who ? <Text style={styles.meta}>· {who}</Text> : null}
                </View>
                {late ? (
                  <View style={[styles.latePill, late.mine ? styles.latePillMine : null]}>
                    <Ionicons name="alarm-outline" size={11} color={late.mine ? colors.onErrorContainer : colors.onSurfaceVariant} />
                    <Text style={[styles.lateText, !late.mine && styles.lateTextOther]}>{late.text}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          );
        })
      )}

      {ordered.length > COLLAPSED ? (
        <Pressable style={styles.more} onPress={() => setExpanded((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded }}>
          <Text style={styles.moreText}>{expanded ? t("timeline.showLess") : t("timeline.showMore")}</Text>
          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={colors.secondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    wrap: { gap: spacing.xs },
    empty: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    row: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
    dotCol: { alignItems: "center", width: 14 },
    dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.secondary, marginTop: 5 },
    dotLate: { backgroundColor: colors.error },
    line: { width: 1, flex: 1, backgroundColor: colors.outlineVariant, marginTop: 2 },
    body: { flex: 1, gap: 2, paddingBottom: spacing.sm },
    title: { fontSize: 13, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    desc: { fontSize: 12, color: colors.onSurfaceVariant, lineHeight: 18, textAlign: isArabic ? "right" : "left" },
    metaRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: 4, flexWrap: "wrap" },
    meta: { fontSize: 12, color: colors.onSurfaceVariant },
    latePill: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: 4,
      alignSelf: isArabic ? "flex-end" : "flex-start",
      backgroundColor: colors.surfaceContainerHigh,
      borderRadius: radius.full,
      paddingHorizontal: 8,
      paddingVertical: 3,
      marginTop: 2,
    },
    latePillMine: { backgroundColor: colors.errorContainer },
    lateText: { fontSize: 12, fontWeight: "700", color: colors.onSurfaceVariant },
    lateTextOther: { color: colors.onSurfaceVariant },
    more: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      paddingVertical: spacing.xs,
    },
    moreText: { color: colors.secondary, fontSize: 13, fontWeight: "700" },
  });
}
