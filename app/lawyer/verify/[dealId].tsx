import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, StyleSheet, ActivityIndicator, ScrollView, Pressable } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../../src/theme/tokens";
import { PrimaryButton } from "../../../src/components/PrimaryButton";
import { getDataService } from "../../../src/lib/dataService";
import { formatPrice } from "../../../src/lib/format";
import { notifyAlert, confirmAndRun } from "../../../src/lib/dialogs";
import type { Deal, Listing, PropertyVerification, PropertyDocument } from "../../../src/lib/types";
import { useT } from "../../../src/lib/i18n";
import { useIsArabic } from "../../../src/lib/language";
import { humanErrorMessage } from "../../../src/components/humanError";

/**
 * شاشة المحامي: يعتمد أو يرفض مستندات ملكية العقار لصفقة مُسنَدة له. اعتماده
 * هو الشرط الوحيد الذي يفتح مرحلة "دفع العربون" على الخادم (fn_guard_deal_stage
 * — missing_property_verification). كانت هذه الشاشة غائبة تمامًا رغم أن شاشة
 * تعيين المحامي (assign/[dealId].tsx) تعتمد عليها لإكمال المسار.
 */
export default function VerifyPropertyScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [deal, setDeal] = useState<Deal | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [existing, setExisting] = useState<PropertyVerification | null>(null);
  const [deedDocs, setDeedDocs] = useState<PropertyDocument[]>([]);
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  // فشل تحميل صك الملكية كان يُترجَم خطأً إلى «لم يُرفع صك» فيُمنع الاعتماد
  // بلا تفسير حقيقي؛ نميّز فشل التحميل عن غياب الصك.
  const [docsError, setDocsError] = useState(false);

  useEffect(() => {
    if (!dealId) {
      setLoading(false);
      return;
    }
    // setLoading كان داخل المسار الناجح فقط — أي رفض (شبكة/جلسة) يعني دوّارة
    // لا تنتهي. finally يضمن الإمساك دائمًا، فتقود الحالة الفاشلة إلى شاشة
    // "الصفقة غير موجودة" الموجودة أصلًا أسفل.
    svc
      .getDeal(dealId)
      .then(async (d) => {
        if (!d) {
          setLoading(false);
          return;
        }
        const [l, v, assignment] = await Promise.all([
          svc.getListing(d.listingId),
          svc.getLatestPropertyVerification(d.listingId),
          svc.getLawyerAssignment(d.id),
        ]);        // حماية الدور: المحامي الوحيد المخوَّل بالتوثيق هو المُعيَّن فعليًا على
        // صفقة هذا الإعلان وقابلاً للتعيين (accepted) — لا من يُسند إليه بعد،
        // ولا من رفض (يقابلها fn_guard_property_verification + حالة accepted).
        if (!assignment || assignment.lawyerId !== svc.currentUserId) {
          notifyAlert(t("lawyerverify.unauthorized"), t("lawyerverify.unauthorizedMsg"));
          router.back();
          setLoading(false);
          return;
        }
        if (assignment.status !== "accepted") {
          notifyAlert(t("lawyerverify.pendingAcceptance"), t("lawyerverify.pendingAcceptanceMsg"));
          router.back();
          setLoading(false);
          return;
        }
        let docsFailed = false;
        // صك الملكية (kind='title') الذي رفعه البائع لهذا العقار تحديدًا —
        // كان غائبًا هنا تمامًا فلم يكن للمحامي أي وسيلة لمشاهدته قبل قراره.
        const allDocs = await svc.myViewableDocuments().catch(() => {
          docsFailed = true;
          return [] as PropertyDocument[];
        });
        setDocsError(docsFailed);
        setDeedDocs(allDocs.filter((doc) => doc.listingId === d.listingId && doc.kind === "title"));
        setDeal(d);
        setListing(l);
        setExisting(v);
        setLoading(false);
      })
      .finally(() => setLoading(false));
  }, [dealId]);

  const decide = (status: "verified" | "rejected") => {
    const label = status === "verified" ? t("lawyerverify.approveButton") : t("lawyerverify.rejectButton");
    confirmAndRun(label, label, label, () => void doDecide(status));
  };
  const doDecide = async (status: "verified" | "rejected") => {
    if (!listing) return;
    // لا إعادة كتابة لقرار "verified" سابق — إعادة المراجعة مشروعة بعد الرفض فقط
    // (نفس قيد fn_guard_property_verification: already_verified).
    if (existing?.status === "verified") {
      notifyAlert(t("lawyerverify.alreadyVerifiedTitle"), t("lawyerverify.alreadyVerifiedMsg"));
      return;
    }
    if (status === "rejected" && !notes.trim()) {
      notifyAlert(t("lawyerverify.notesRequired"), t("lawyerverify.notesRequiredMsg"));
      return;
    }
    if (status === "verified" && docsError) {
      notifyAlert(t("lawyerverify.approveButton"), t("mylistings.genericError"));
      return;
    }
    if (status === "verified" && deedDocs.length === 0) {
      notifyAlert(t("lawyerverify.noDeedTitle"), t("lawyerverify.noDeedUploaded"));
      return;
    }
    const actionLabel = status === "verified" ? t("lawyerverify.approveButton") : t("lawyerverify.rejectButton");
    setSubmitting(true);
    try {
      const v = await svc.submitPropertyVerification({
        listingId: listing.id,
        lawyerId: svc.currentUserId,
        status,
        notes: notes.trim(),
      });
      setExisting(v);
      notifyAlert(t("common.opDone", { action: actionLabel }), status === "verified" ? t("lawyerverify.verifiedMsg") : t("lawyerverify.rejectedMsg"));
      router.back();
    } catch (e) {
      notifyAlert(t("common.opFail", { action: actionLabel }), humanErrorMessage(e, t, t("lawyerverify.recordFail")));
    } finally {
      setSubmitting(false);
    }
  };

  const retryDocs = async () => {
    if (!listing) return;
    const fresh = await svc.myViewableDocuments().catch(() => null);
    if (!fresh) {
      setDocsError(true);
      return;
    }
    setDeedDocs(fresh.filter((doc) => doc.listingId === listing.id && doc.kind === "title"));
    setDocsError(false);
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!deal || !listing) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyText}>{t("lawyerverify.dealNotFound")}</Text>
        <PrimaryButton label={t("common.back")} onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{t("lawyerverify.title")}</Text>
      <Text style={styles.listingTitle}>{listing.title}</Text>
      <Text style={styles.price}>{formatPrice(listing.price, listing.currency)}</Text>
      <Text style={styles.meta}>
        {listing.city} — {listing.district} · {listing.areaSqm} {isArabic ? "م²" : "m²"}
      </Text>

{docsError ? (
        <View style={[styles.statusBox, styles.statusRejected]}>
          <Text style={styles.statusText}>{t("mylistings.genericError")}</Text>
          <Pressable style={styles.deedViewBtn} onPress={() => void retryDocs()}>
            <Text style={styles.deedViewBtnText}>{t("profile.tryAgain")}</Text>
          </Pressable>
        </View>
      ) : deedDocs.length === 0 ? (
        <View style={[styles.statusBox, styles.statusRejected]}>
          <Text style={styles.statusText}>{t("lawyerverify.noDeedUploaded")}</Text>
        </View>
      ) : (
        deedDocs.map((doc) => (
          <View key={doc.id} style={styles.deedRow}>
            <Ionicons name="document-text-outline" size={18} color={colors.onSurfaceVariant} />
            <Text style={styles.deedRowName} numberOfLines={1}>{doc.fileName}</Text>
            <Pressable style={styles.deedViewBtn} onPress={() => router.push(`/document/${doc.id}`)}>
              <Text style={styles.deedViewBtnText}>{t("lawyerverify.viewDeed")}</Text>
            </Pressable>
          </View>
        ))
      )}

      {existing && (
        <View
          style={[
            styles.statusBox,
            existing.status === "verified" ? styles.statusVerified : styles.statusRejected,
          ]}
        >
          <Text style={styles.statusText}>
            {existing.status === "verified" ? t("lawyerverify.statusVerified") : t("lawyerverify.statusRejected")}
            {existing.notes ? ` — ${existing.notes}` : ""}
          </Text>
        </View>
      )}

      <Text style={styles.label}>{t("lawyerverify.notesLabel")}</Text>
      <TextInput
        value={notes}
        onChangeText={setNotes}
        placeholder={t("lawyerverify.notesPlaceholder")}
        placeholderTextColor={colors.outline}
        style={styles.textArea}
        textAlign={isArabic ? "right" : "left"}
        multiline
        maxLength={1000}
        editable={existing?.status !== "verified" && !submitting}
        numberOfLines={4}
      />

      {existing?.status === "verified" && (
        <PrimaryButton
          label={t("lawyerverify.approvedLocked")}
          variant="outline"
          disabled
          onPress={() => {}}
          style={{ flex: 1 }}
        />
      )}
      {existing?.status !== "verified" && (
        <View style={styles.actionsRow}>
          <PrimaryButton
            label={t("lawyerverify.rejectButton")}
            variant="outline"
            onPress={() => decide("rejected")}
            loading={submitting}
            style={{ flex: 1 }}
          />
          <PrimaryButton
            label={t("lawyerverify.approveButton")}
            onPress={() => decide("verified")}
            loading={submitting}
            style={{ flex: 1 }}
          />
        </View>
      )}
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background, gap: spacing.md, padding: spacing.lg },
  content: { padding: spacing.containerMargin, gap: spacing.sm },
  title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  listingTitle: { fontSize: typography.bodyLg.fontSize, fontWeight: "600", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  price: { fontSize: typography.priceLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.secondary },
  meta: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  statusBox: { borderRadius: radius.DEFAULT, padding: spacing.sm, marginTop: spacing.sm },
  statusVerified: { backgroundColor: colors.secondaryContainer },
  statusRejected: { backgroundColor: colors.errorContainer },
  statusText: { fontSize: 13, textAlign: isArabic ? "right" : "left", color: colors.onSurface, lineHeight: 20 },
  label: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left", marginTop: spacing.md },
  textArea: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerLowest,
    minHeight: 90,
    textAlignVertical: "top",
  },
  actionsRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, marginTop: spacing.md },
  emptyText: { textAlign: "center", color: colors.onSurfaceVariant },
  deedRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  deedRowName: { flex: 1, fontSize: typography.bodyMd.fontSize, color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  deedViewBtn: { backgroundColor: colors.secondaryContainer, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 6, minHeight: 44, justifyContent: "center" },
  deedViewBtnText: { color: colors.secondary, fontWeight: "600", fontSize: 13 },
  });
}
