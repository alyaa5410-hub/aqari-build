import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, Pressable, ScrollView, TextInput, RefreshControl } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { colors, spacing, typography, radius } from "../../../src/theme/tokens";
import { getDataService } from "../../../src/lib/dataService";
import { notifyAlert } from "../../../src/lib/dialogs";
import { useT } from "../../../src/lib/i18n";
import { useIsArabic } from "../../../src/lib/language";
import type { DeedStatus, Listing, Profile, PropertyDocument, PropertyDocumentKind } from "../../../src/lib/types";
import { humanErrorMessage } from "../../../src/components/humanError";
import { DOCUMENT_PICKER_TYPES, MAX_DOCUMENT_BYTES } from "../../../src/lib/documentUpload";

const DEED_CHOICES: { key: DeedStatus; labelKey: string }[] = [
  { key: "has_deed", labelKey: "addlisting.deedHasDeed" },
  { key: "deed_pending", labelKey: "addlisting.deedPending" },
  { key: "on_plan", labelKey: "addlisting.deedOnPlan" },
];

const KIND_CHOICES: PropertyDocumentKind[] = ["title", "authorization"];

function kindLabelKey(kind: PropertyDocumentKind): string {
  return `docview.kind${kind[0].toUpperCase()}${kind.slice(1)}`;
}

export default function ListingDocumentsScreen() {
  const { listingId } = useLocalSearchParams<{ listingId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [listing, setListing] = useState<Listing | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [docs, setDocs] = useState<PropertyDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [savingDeed, setSavingDeed] = useState(false);
  const [deedDraft, setDeedDraft] = useState<DeedStatus>("unknown");
  const [deedNumberDraft, setDeedNumberDraft] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    async (asRefresh = false) => {
      if (!listingId) {
        setLoading(false);
        setLoadError(t("listingdoc.notFound"));
        return;
      }
      setLoadError(null);
      if (asRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const [found, me, all] = await Promise.all([
          svc.getListing(listingId),
          svc.getProfile(svc.currentUserId),
          svc.myViewableDocuments(),
        ]);
        if (!found) {
          setLoadError(t("listingdoc.notFound"));
          return;
        }
        setListing(found);
        setProfile(me);
        setDocs(all.filter((doc) => doc.listingId === listingId));
        setDeedDraft(found.deedStatus ?? "unknown");
        setDeedNumberDraft(found.deedNumber ?? "");
      } catch (e) {
        setLoadError(humanErrorMessage(e, t, t("listingdoc.loadFail")));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [listingId]
  );

  useEffect(() => {
    load();
  }, [load]);

  const isOwn = listing != null && listing.ownerId === svc.currentUserId;
  // يعكس fn_user_may_manage_listing_docs: المالك أو إداري المنصة.
  // لا يُعتمد على isLicensedBroker لأنها تصريح يعلنه المستخدم بنفسه أثناء
  // إعداد الحساب، والدالة الخادمية لا تمنحها أي صلاحية أصلًا.
  // (رتابة موظفي المنصة تُفحص خادميًا عبر fn_user_is_staff.)
  const canManage = isOwn || Boolean(profile?.isAdmin);

  const pickAndUpload = async (kind: PropertyDocumentKind) => {
    if (!listingId) return;
    let result;
    try {
      result = await DocumentPicker.getDocumentAsync({
      // قائمة صريحة بلا image/* — تلك تشمل SVG الخطر (المرحلة 14).
      type: DOCUMENT_PICKER_TYPES,
      copyToCacheDirectory: true,
        multiple: false,
      });
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("listingdoc.uploadButton") }), humanErrorMessage(e, t, t("listingdoc.uploadFail")));
      return;
    }
    if (result.canceled || !result.assets?.length) return;
    const asset = result.assets[0];
    if (asset.size != null && asset.size > MAX_DOCUMENT_BYTES) {
      notifyAlert(t("common.opFail", { action: t("listingdoc.uploadButton") }), t("listingdoc.fileRejected"));
      return;
    }
    const lower = (asset.name ?? asset.uri).toLowerCase();
    const mime = asset.mimeType ?? (lower.endsWith(".pdf") ? "application/pdf" : lower.endsWith(".png") ? "image/png" : "image/jpeg");
    setUploading(true);
    try {
      const doc = await svc.uploadPropertyDocument({
        listingId,
        kind,
        localUri: asset.uri,
        fileName: asset.name ?? (lower.endsWith(".pdf") ? "document.pdf" : "document.jpg"),
        mime,
      });
      setDocs((prev) => [...prev, doc]);
      notifyAlert(t("common.opDone", { action: t("listingdoc.uploadButton") }), t("listingdoc.uploadDone"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("listingdoc.uploadButton") }), humanErrorMessage(e, t, t("listingdoc.uploadFail")));
    } finally {
      setUploading(false);
    }
  };

  const saveDeed = async () => {
    if (!listing) return;
    setSavingDeed(true);
    try {
      const updated = await svc.setListingDeed(listing.id, deedDraft, deedDraft === "has_deed" ? deedNumberDraft.trim() || null : null);
      setListing(updated);
      setDeedDraft(updated.deedStatus ?? "unknown");
      setDeedNumberDraft(updated.deedNumber ?? "");
      notifyAlert(t("common.opDone", { action: t("listingdoc.saveDeed") }), t("listingdoc.deedSavedMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("listingdoc.saveDeed") }), humanErrorMessage(e, t, t("listingdoc.deedSaveFail")));
    } finally {
      setSavingDeed(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.screen}>
        <Text style={styles.empty}>{t("deals.loading")}</Text>
      </View>
    );
  }

  if (!listing) {
    return (
      <View style={styles.screen}>
        <Ionicons name="document-text-outline" size={32} color={colors.onSurfaceVariant} />
        <Text style={styles.empty}>{loadError ?? t("listingdoc.notFound")}</Text>
        <Pressable style={styles.secondaryButton} onPress={() => load()} accessibilityRole="button">
          <Text style={styles.secondaryButtonText}>{t("common.retry")}</Text>
        </Pressable>
        <Pressable style={styles.secondaryButton} onPress={() => router.back()} accessibilityRole="button">
          <Text style={styles.secondaryButtonText}>{t("common.back")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <ScrollView
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
        contentContainerStyle={styles.content}
      >
        <Text style={styles.header}>{t("listingdoc.title")}</Text>
        <Text style={styles.subtitle}>{listing.title}</Text>

        {/* حالة صك الملكية المعلنة — تُقرأ من خادم fn_set_listing_deed البوابة عند
            العربون (fn_guard_deal_deed) تعتمد عليها البيع الجاد. */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("listingdoc.deedSectionTitle")}</Text>
          <Text style={styles.hint}>{t("listingdoc.deedSectionSubtitle")}</Text>
          <View style={styles.factRow}>
            <Text style={styles.factLabel}>{t("listingdoc.deedStatusLabel")}</Text>
            <Text style={styles.factValue}>
              {t(
                listing.deedStatus === "has_deed"
                  ? "listing.deedBadgeHas"
                  : listing.deedStatus === "deed_pending"
                    ? "listing.deedBadgePending"
                    : listing.deedStatus === "on_plan"
                      ? "listing.deedBadgeOnPlan"
                      : "listingdoc.deedUnknown",
              )}
            </Text>
          </View>
          {canManage && listing.deedNumber ? (
            <Text style={styles.hint}>
              {t("listingdoc.deedNumberLabel")}: {listing.deedNumber}
            </Text>
          ) : null}

          {canManage && (
            <>
              <View style={styles.toggleRow}>
                {DEED_CHOICES.map((choice) => (
                  <Pressable
                    key={choice.key}
                    onPress={() => setDeedDraft(choice.key)}
                    style={[styles.toggle, deedDraft === choice.key && styles.toggleActive]}
                  >
                    <Text style={[styles.toggleText, deedDraft === choice.key && styles.toggleTextActive]}>
                      {t(choice.labelKey)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {deedDraft === "has_deed" && (
                <TextInput
                  style={styles.input}
                  value={deedNumberDraft}
                  onChangeText={setDeedNumberDraft}
                  textAlign={isArabic ? "right" : "left"}
                  placeholder={t("addlisting.deedNumberPlaceholder")}
                  placeholderTextColor={colors.onSurfaceVariant}
                />
              )}
              <Pressable style={styles.secondaryButton} onPress={saveDeed} disabled={savingDeed}>
                <Text style={styles.secondaryButtonText}>
                  {savingDeed ? t("deal.saving") : t("listingdoc.saveDeed")}
                </Text>
              </Pressable>
            </>
          )}
        </View>

        {/* مستندات الإعلان المرفوعة — العرض عبر شاشة المستند الآمن بجلسة. */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("deals.secureDocsTitle")}</Text>
          {docs.length === 0 ? (
            <Text style={styles.hint}>{t("deals.noSecureDocs")}</Text>
          ) : (
            docs.map((doc) => (
              <View key={doc.id} style={styles.docRow}>
                <Ionicons
                  name={doc.mime === "application/pdf" || doc.fileName.toLowerCase().endsWith(".pdf") ? "document-text-outline" : "image-outline"}
                  size={18}
                  color={colors.onSurfaceVariant}
                />
                <View style={styles.docRowText}>
                  <Text style={styles.docRowName} numberOfLines={1}>
                    {doc.fileName}
                  </Text>
                  <Text style={styles.docRowMeta}>
                    {t(kindLabelKey(doc.kind))}
                    {doc.mime === "application/pdf" || doc.fileName.toLowerCase().endsWith(".pdf") ? " · " + t("listingdoc.pdfBadge") : ""}
                    {doc.status === "verified" ? " · " + t("deal.docVerified") : ""}
                    {doc.status === "rejected" ? " · " + t("deal.docRejected") : ""}
                  </Text>
                  {doc.status === "rejected" ? (
                    <Text style={[styles.docRowMeta, { color: colors.error }]}>
                      {t("deal.docRejectionReason", { reason: doc.rejectionReason || "—" })}
                    </Text>
                  ) : null}
                </View>
                <Pressable style={styles.docRowButton} onPress={() => router.push(`/document/${doc.id}`)}>
                  <Text style={styles.docRowButtonText}>{t("deals.openDocViewer")}</Text>
                </Pressable>
              </View>
            ))
          )}

          {canManage && (
            <View style={styles.uploadBox}>
              <Text style={styles.uploadBoxTitle}>{t("listingdoc.addDocsTitle")}</Text>
              <Text style={styles.hint}>{t("listingdoc.addDocsSubtitle")}</Text>
              <Text style={styles.hint}>{t("listingdoc.allowedFormats")}</Text>
              {isOwn &&
                KIND_CHOICES.map((kind) => (
                  <Pressable
                    key={kind}
                    style={[styles.primaryButton, uploading && styles.buttonDisabled]}
                    onPress={() => pickAndUpload(kind)}
                    disabled={uploading}
                  >
                    <Text style={styles.primaryButtonText}>
                      {uploading
                        ? t("listingdoc.uploading")
                        : t(kind === "title" ? "listingdoc.uploadTitle" : "listingdoc.uploadAuthorization")}
                    </Text>
                  </Pressable>
                ))}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, paddingTop: spacing.md, paddingHorizontal: spacing.containerMargin, gap: spacing.lg },
    content: { gap: spacing.lg, paddingBottom: spacing.xl },
    header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
    subtitle: { color: colors.onSurfaceVariant, fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left" },
    empty: { color: colors.onSurfaceVariant, textAlign: "center", marginTop: 32, fontSize: typography.bodyMd.fontSize },
    card: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      padding: spacing.md,
      gap: spacing.sm,
    },
    cardTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    hint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
    factRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
    factLabel: { color: colors.onSurfaceVariant, fontSize: 13 },
    factValue: { color: colors.onSurface, fontSize: 13, fontWeight: "700" },
    toggleRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, marginTop: spacing.xs },
    toggle: {
      flex: 1,
      paddingVertical: spacing.sm,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      alignItems: "center",
    },
    toggleActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    toggleText: { fontSize: 12, color: colors.onSurface, fontWeight: "600" },
    toggleTextActive: { color: colors.onPrimary },
    input: {
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      color: colors.onSurface,
      fontSize: typography.bodyMd.fontSize,
      textAlign: isArabic ? "right" : "left",
      backgroundColor: colors.surfaceContainerLowest,
    },
    primaryButton: {
      backgroundColor: colors.secondary,
      borderRadius: radius.md,
      paddingVertical: spacing.md,
      alignItems: "center",
    },
    primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
    buttonDisabled: { opacity: 0.45 },
    secondaryButton: {
      borderWidth: 1,
      borderColor: colors.secondary,
      borderRadius: radius.md,
      paddingVertical: spacing.sm + 2,
      alignItems: "center",
    },
    secondaryButtonText: { color: colors.secondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
    docRow: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      gap: spacing.sm,
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      borderRadius: radius.md,
      padding: spacing.sm,
    },
    docRowText: { flex: 1, gap: 2 },
    docRowName: { fontSize: 13, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    docRowMeta: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    docRowButton: {
      borderWidth: 1,
      borderColor: colors.secondary,
      borderRadius: radius.md,
      paddingVertical: spacing.xs,
      paddingHorizontal: spacing.sm,
    },
    docRowButtonText: { color: colors.secondary, fontWeight: "700", fontSize: 12 },
    uploadBox: {
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.outlineVariant,
      borderRadius: radius.md,
      padding: spacing.md,
      gap: spacing.sm,
      marginTop: spacing.sm,
    },
    uploadBoxTitle: { fontSize: 13, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  });
}