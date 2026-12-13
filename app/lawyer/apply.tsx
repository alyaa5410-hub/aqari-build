import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet, TextInput, ActivityIndicator, ScrollView, Image, Linking } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getDataService, normalizeLegalDocMime, toLegalDocsPath } from "../../src/lib/dataService";
import { notifyAlert } from "../../src/lib/dialogs";
import type { LawyerVerification, Profile } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

const STATUS_LABEL: Record<string, { labelKey: string; color: string }> = {
  approved: { labelKey: "lawyerapply.statusApproved", color: colors.secondary },
  pending: { labelKey: "lawyerapply.statusPending", color: colors.onSurfaceVariant },
  rejected: { labelKey: "lawyerapply.statusRejected", color: colors.error },
};

/**
 * شاشة "طلب اعتماد المحامي" — مع التسجيل يختار المقدِّم نمط الاعتماد:
 *   * محامٍ فرد: الاسم الكامل + رقم قيد النقابة إلزاميان.
 *   * مكتب محاماة: اسم المكتب + رقم ترخيص المكتب إلزاميان.
 * في الحالتين تُرفع صورة الإثبات (إجازة المحاماة / ترخيص المكتب) إلى
 * bucket legal-docs، وكل الطلب يمر بمراجعة إدارية في lawyer_verifications —
 * القرار الإداري هو الوحيد الذي يقلب is_lawyer وينشئ سجل law_firms (المكاتب).
 * الطلب المرفوض يُعاد إرساله من نفس الشاشة ببيانات محدثة.
 */
export default function LawyerApplyScreen() {
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [verification, setVerification] = useState<LawyerVerification | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [formMessageOk, setFormMessageOk] = useState(false);

  const [kind, setKind] = useState<"individual" | "firm">("individual");
  const [fullName, setFullName] = useState("");
  const [barNumber, setBarNumber] = useState("");
  const [firmName, setFirmName] = useState("");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [licenseImageUrl, setLicenseImageUrl] = useState<string | null>(null);
  const [licenseIsPdf, setLicenseIsPdf] = useState(false);
  // bucket legal-docs became private (20260929_legal_docs_private.sql), so a stored
  // value is a storage path, not a displayable URL. This holds what we actually
  // render: a fresh local file:// right after picking, otherwise a short-lived
  // signed URL for the stored object.
  const [licensePreviewUri, setLicensePreviewUri] = useState<string | null>(null);
  const [specialization, setSpecialization] = useState("");
  const [documents, setDocuments] = useState("");

  const [servicesBio, setServicesBio] = useState("");
  const [servicesCity, setServicesCity] = useState("");
  const [servicesConsultation, setServicesConsultation] = useState("");
  const [servicesVerification, setServicesVerification] = useState("");
  const [servicesDrafting, setServicesDrafting] = useState("");
  const [savingServices, setSavingServices] = useState(false);

  // setLoading(false) كان في نهاية الجسم فقط، وأي رفض من Promise.all كان
  // يعني دوّارة لا تنتهي. الآن الإمساك دائم عبر finally، مع خطأ وإعادة محاولة.
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [p, v] = await Promise.all([
        svc.getProfile(svc.currentUserId),
        svc.getOwnLawyerVerification(svc.currentUserId),
      ]);
      setProfile(p);
      setVerification(v);
      if (v) {
        setKind(v.kind);
        setFullName(v.fullName ?? "");
        setBarNumber(v.barNumber ?? "");
        setFirmName(v.firmName ?? "");
        setLicenseNumber(v.licenseNumber ?? "");
        setLicenseImageUrl(v.licenseImageUrl ?? null);
        setLicensePreviewUri(null);
        const storedPath = toLegalDocsPath(v.licenseImageUrl);
        if (storedPath) {
          // The owner is entitled by legal_docs_select_privileged, so this signs fine.
          svc.getLawyerDocumentSignedUrl(storedPath, 900)
            .then(setLicensePreviewUri)
            .catch(() => setLicensePreviewUri(null));
        }
        setSpecialization(v.specialization ?? "");
        setDocuments(v.documents ?? "");
        setServicesBio(v.bio ?? "");
        setServicesCity(v.city ?? "");
        setServicesConsultation(v.consultationFee != null ? String(v.consultationFee) : "");
        setServicesVerification(v.verificationFee != null ? String(v.verificationFee) : "");
        setServicesDrafting(v.draftingFee != null ? String(v.draftingFee) : "");
      } else if (p) {
        setFullName(p.fullName ?? "");
      }
    } catch {
      setLoadError(t("mylistings.genericError"));
    } finally {
      setLoading(false);
    }
  }, [svc, t]);

  useEffect(() => {
    load();
  }, [load]);

  const pickLicense = async () => {
    setPicking(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/jpeg", "image/png"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (asset.size != null && asset.size > 10 * 1024 * 1024) {
        setFormMessageOk(false);
        setFormMessage(t("listingdoc.fileRejected"));
        return;
      }
      const mime = normalizeLegalDocMime(asset.uri, asset.mimeType, asset.name);
      const url = await svc.uploadLawyerDocument(asset.uri, mime);
      setLicenseImageUrl(url);
      // Show the file the user just picked; no signing needed for a local URI.
      setLicensePreviewUri(asset.uri);
      setLicenseIsPdf(mime.toLowerCase() === "application/pdf");
      setFormMessage(null);
    } catch (e) {
      setFormMessageOk(false);
      setFormMessage(humanErrorMessage(e, t, t("lawyerapply.uploadFail")));
    } finally {
      setPicking(false);
    }
  };

  const submit = async () => {
    setSubmitting(true);
    setFormMessage(null);
    try {
      const created = await svc.submitLawyerVerification({
        lawyerId: svc.currentUserId,
        kind,
        fullName,
        barNumber,
        firmName,
        licenseNumber,
        licenseImageUrl,
        specialization: specialization.trim() || null,
        documents: documents.trim() || null,
      });
      setVerification(created);
      setFormMessageOk(true);
      setFormMessage(t("lawyerapply.submittedMessage"));
      notifyAlert(
        t("common.opDone", { action: verification?.status === "rejected" ? t("profile.resubmitButton") : t("profile.submitRegButton") }),
        t("lawyerapply.submittedMessage")
      );
    } catch (e) {
      const message = humanErrorMessage(e, t, t("lawyerapply.submitFail"));
      setFormMessageOk(false);
      setFormMessage(message);
    } finally {
      setSubmitting(false);
    }
  };

  const saveServices = async () => {
    const toPositiveOrNull = (s: string): number | null => {
      const trimmed = s.trim();
      if (trimmed === "") return null;
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) throw new Error(t("lawyerapply.feeInvalid"));
      return n;
    };
    setSavingServices(true);
    setFormMessage(null);
    try {
      await svc.updateLawyerServices({
        lawyerId: svc.currentUserId,
        bio: servicesBio.trim() || null,
        city: servicesCity.trim() || null,
        consultationFee: toPositiveOrNull(servicesConsultation),
        verificationFee: toPositiveOrNull(servicesVerification),
        draftingFee: toPositiveOrNull(servicesDrafting),
      });
      setFormMessageOk(true);
      setFormMessage(t("lawyerapply.servicesSavedMessage"));
      notifyAlert(t("common.opDone", { action: t("lawyerapply.saveServicesButton") }), t("lawyerapply.servicesSavedMessage"));
    } catch (e) {
      setFormMessageOk(false);
      setFormMessage(humanErrorMessage(e, t, t("lawyerapply.saveFail")));
    } finally {
      setSavingServices(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.secondary} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.center}>
        <Text style={styles.loadErrorText}>{loadError}</Text>
        <Pressable style={styles.primaryButton} onPress={load}>
          <Text style={styles.primaryButtonText}>{t("profile.tryAgain")}</Text>
        </Pressable>
      </View>
    );
  }

  const status = verification?.status;
  const statusStyle = status ? STATUS_LABEL[status] : null;
  const showForm = !verification || status === "rejected";
  const isIndividual = kind === "individual";
  const missingRequired =
    !licenseImageUrl ||
    (isIndividual ? !fullName.trim() || !barNumber.trim() : !firmName.trim() || !licenseNumber.trim());

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.header}>{t("lawyerapply.title")}</Text>
      <Text style={styles.lead}>{t("lawyerapply.lead")}</Text>

      {status === "approved" && (
        <View style={[styles.card, { borderColor: colors.secondary }]}>
          <View style={styles.statusHeader}>
            <Ionicons name="shield-checkmark" size={20} color={colors.secondary} />
            <Text style={[styles.statusText, { color: statusStyle!.color }]}>{t("lawyerapply.statusActive")}</Text>
          </View>
          <DetailRow
            label={verification!.kind === "firm" ? t("lawyerapply.firmNameLabel") : t("lawyerapply.fullNameLabel")}
            value={verification!.kind === "firm" ? verification!.firmName ?? "" : verification!.fullName ?? ""}
          />
          <DetailRow
            label={verification!.kind === "firm" ? t("lawyerapply.licenseLabel") : t("lawyerapply.barNumberLabel")}
            value={verification!.kind === "firm" ? verification!.licenseNumber ?? "" : verification!.barNumber ?? ""}
          />
          {verification!.specialization ? <DetailRow label={t("lawyerapply.specializationLabel")} value={verification!.specialization} /> : null}
          {licensePreviewUri ? <LicensePreview uri={licensePreviewUri} /> : null}
          <Text style={styles.hint}>{t("lawyerapply.decidedAt", { date: formatDate(verification!.decidedAt) })}</Text>

          <View style={styles.divider} />
          <Text style={styles.servicesTitle}>{t("lawyerapply.servicesTitle")}</Text>
          <Text style={styles.hint}>{t("lawyerapply.servicesHint")}</Text>

          <Text style={styles.fieldLabel}>{t("lawyerapply.bioLabel")}</Text>
          <TextInput
            style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]}
            multiline
            value={servicesBio}
            onChangeText={setServicesBio}
            placeholder={t("lawyerapply.bioPlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
          />

          <Text style={styles.fieldLabel}>{t("lawyerapply.cityLabel")}</Text>
          <TextInput
            style={styles.input}
            value={servicesCity}
            onChangeText={setServicesCity}
            placeholder={t("lawyerapply.cityPlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
          />

          <Text style={styles.fieldLabel}>{t("lawyerapply.consultationFeeLabel")}</Text>
          <TextInput
            style={styles.input}
            value={servicesConsultation}
            onChangeText={setServicesConsultation}
            keyboardType="numeric"
            placeholder={t("lawyerapply.feePlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
          />

          <Text style={styles.fieldLabel}>{t("lawyerapply.verificationFeeLabel")}</Text>
          <TextInput
            style={styles.input}
            value={servicesVerification}
            onChangeText={setServicesVerification}
            keyboardType="numeric"
            placeholder={t("lawyerapply.feePlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
          />

          <Text style={styles.fieldLabel}>{t("lawyerapply.draftingFeeLabel")}</Text>
          <TextInput
            style={styles.input}
            value={servicesDrafting}
            onChangeText={setServicesDrafting}
            keyboardType="numeric"
            placeholder={t("lawyerapply.feePlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
          />

          {formMessage ? <Text style={[styles.formMessage, formMessageOk && styles.formMessageOk]}>{formMessage}</Text> : null}

          <Pressable style={[styles.primaryButton, savingServices && styles.buttonDisabled]} onPress={saveServices} disabled={savingServices}>
            <Text style={styles.primaryButtonText}>{savingServices ? t("profile.saving") : t("lawyerapply.saveServicesButton")}</Text>
          </Pressable>

          <Pressable style={styles.ghostButton} onPress={() => router.back()}>
            <Text style={styles.ghostButtonText}>{t("lawyerapply.backToProfile")}</Text>
          </Pressable>
        </View>
      )}

      {status === "pending" && (
        <View style={[styles.card, { borderColor: colors.onSurfaceVariant }]}>
          <View style={styles.statusHeader}>
            <Ionicons name="time-outline" size={20} color={colors.onSurfaceVariant} />
            <Text style={[styles.statusText, { color: statusStyle!.color }]}>{t("lawyerapply.pendingTitle")}</Text>
          </View>
          <DetailRow
            label={verification!.kind === "firm" ? t("lawyerapply.firmNameLabel") : t("lawyerapply.fullNameLabel")}
            value={verification!.kind === "firm" ? verification!.firmName ?? "" : verification!.fullName ?? ""}
          />
          <DetailRow
            label={verification!.kind === "firm" ? t("lawyerapply.licenseLabel") : t("lawyerapply.barNumberLabel")}
            value={verification!.kind === "firm" ? verification!.licenseNumber ?? "" : verification!.barNumber ?? ""}
          />
          {licensePreviewUri ? <LicensePreview uri={licensePreviewUri} /> : null}
          <Text style={styles.hint}>{t("lawyerapply.pendingHint")}</Text>
        </View>
      )}

      {showForm && (
        <View style={styles.card}>
          {status === "rejected" && verification?.adminNotes ? (
            <Text style={styles.rejectNotes}>{t("lawyerapply.rejectedNotes", { notes: verification!.adminNotes })}</Text>
          ) : null}

          <Text style={styles.fieldLabel}>{t("lawyerapply.kindLabel")}</Text>
          <View style={styles.kindRow}>
            <Pressable
              style={[styles.kindOption, isIndividual && styles.kindOptionActive]}
              onPress={() => {
                setKind("individual");
                setFormMessage(null);
              }}
            >
              <Ionicons name="person-outline" size={18} color={isIndividual ? colors.onSecondary : colors.onSurfaceVariant} />
              <Text style={[styles.kindOptionText, isIndividual && styles.kindOptionTextActive]}>{t("lawyerapply.kindIndividual")}</Text>
            </Pressable>
            <Pressable
              style={[styles.kindOption, !isIndividual && styles.kindOptionActive]}
              onPress={() => {
                setKind("firm");
                setFormMessage(null);
              }}
            >
              <Ionicons name="business-outline" size={18} color={!isIndividual ? colors.onSecondary : colors.onSurfaceVariant} />
              <Text style={[styles.kindOptionText, !isIndividual && styles.kindOptionTextActive]}>{t("lawyerapply.kindFirm")}</Text>
            </Pressable>
          </View>

          {isIndividual ? (
            <>
              <Text style={styles.fieldLabel}>{t("lawyerapply.fullNameField")}</Text>
              <TextInput
                style={styles.input}
                value={fullName}
                onChangeText={setFullName}
                placeholder={t("lawyerapply.fullNamePlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
              />
              <Text style={styles.fieldLabel}>{t("lawyerapply.barNumberField")}</Text>
              <TextInput
                style={styles.input}
                value={barNumber}
                onChangeText={setBarNumber}
                placeholder={t("lawyerapply.barPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
              />
            </>
          ) : (
            <>
              <Text style={styles.fieldLabel}>{t("lawyerapply.firmNameField")}</Text>
              <TextInput
                style={styles.input}
                value={firmName}
                onChangeText={setFirmName}
                placeholder={t("lawyerapply.firmNamePlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
              />
              <Text style={styles.fieldLabel}>{t("lawyerapply.licenseField")}</Text>
              <TextInput
                style={styles.input}
                value={licenseNumber}
                onChangeText={setLicenseNumber}
                placeholder={t("lawyerapply.licensePlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
              />
            </>
          )}

          <Text style={styles.fieldLabel}>{isIndividual ? t("lawyerapply.proofLabelIndividual") : t("lawyerapply.proofLabelFirm")}</Text>
          {licensePreviewUri ? <LicensePreview uri={licensePreviewUri} forcedPdf={licenseIsPdf} /> : null}
          <Pressable
            style={[styles.uploadButton, licenseImageUrl ? { borderColor: colors.secondary } : null]}
            onPress={pickLicense}
            disabled={picking}
          >
            <Ionicons name={licenseImageUrl ? "image-outline" : "cloud-upload-outline"} size={18} color={colors.secondary} />
            <Text style={styles.uploadButtonText}>
              {picking ? t("profile.uploading") : licenseImageUrl ? t("lawyerapply.reuploadProof") : t("lawyerapply.uploadProof")}
            </Text>
          </Pressable>
          <Text style={styles.hint}>{t("lawyerapply.proofAllowedFormats")}</Text>

          <Text style={styles.fieldLabel}>{t("lawyerapply.specializationField")}</Text>
          <TextInput
            style={styles.input}
            value={specialization}
            onChangeText={setSpecialization}
            placeholder={t("lawyerapply.specializationPlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
          />
          <Text style={styles.fieldLabel}>{t("lawyerapply.documentsLabel")}</Text>
          <TextInput
            style={styles.input}
            value={documents}
            onChangeText={setDocuments}
            placeholder={t("lawyerapply.documentsPlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
          />

          {formMessage ? <Text style={[styles.formMessage, formMessageOk && styles.formMessageOk]}>{formMessage}</Text> : null}

          <Pressable style={[styles.primaryButton, (submitting || missingRequired) && styles.buttonDisabled]} onPress={submit} disabled={submitting || missingRequired}>
            <Text style={styles.primaryButtonText}>
              {submitting ? t("lawyerapply.submitting") : status === "rejected" ? t("profile.resubmitButton") : t("profile.submitRegButton")}
            </Text>
          </Pressable>
          <Text style={styles.hint}>{t("lawyerapply.submitHint")}</Text>
        </View>
      )}

      {showForm && (
        <View style={styles.requirementsCard}>
          <Text style={styles.requirementsTitle}>{t("lawyerapply.requirementsTitle")}</Text>
          <Requirement text={t("lawyerapply.req1")} />
          <Requirement text={t("lawyerapply.req2")} />
          <Requirement text={t("lawyerapply.req3")} />
        </View>
      )}
    </ScrollView>
  );

  function DetailRow({ label, value }: { label: string; value: string }) {
    return (
      <View style={styles.detailRow}>
        <Text style={styles.detailValue}>{value}</Text>
        <Text style={styles.detailLabel}>{label}</Text>
      </View>
    );
  }

  function LicensePreview({ uri, forcedPdf = false }: { uri: string; forcedPdf?: boolean }) {
    if (forcedPdf || uri.startsWith("data:application/pdf") || uri.toLowerCase().endsWith(".pdf")) {
      return (
        <View style={styles.pdfPreview}>
          <Ionicons name="document-text-outline" size={28} color={colors.secondary} />
          <Text style={styles.pdfPreviewText}>{t("lawyerapply.proofPdfLabel")}</Text>
          <Pressable style={styles.pdfPreviewButton} onPress={() => void Linking.openURL(uri).catch(() => undefined)}>
            <Text style={styles.pdfPreviewButtonText}>{t("lawyerapply.openPdf")}</Text>
          </Pressable>
        </View>
      );
    }
    return <Image source={{ uri }} style={styles.licensePreview} resizeMode="cover" />;
  }

  function Requirement({ text }: { text: string }) {
    return (
      <View style={styles.requirementRow}>
        <Ionicons name="checkmark-circle-outline" size={16} color={colors.secondary} />
        <Text style={styles.requirementText}>{text}</Text>
      </View>
    );
  }

  function formatDate(iso?: string | null): string {
    if (!iso) return "";
    return new Date(iso).toLocaleDateString(isArabic ? "ar-SD-u-ca-gregory" : "en-GB", { year: "numeric", month: "long", day: "numeric" });
  }
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: spacing.lg, gap: spacing.md },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
  loadErrorText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center" },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  lead: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 22 },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    padding: spacing.md,
    gap: spacing.sm,
  },
  statusHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
  statusText: { fontWeight: "700", fontSize: typography.bodyLg.fontSize, textAlign: isArabic ? "right" : "left" },
  detailRow: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "center" },
  detailLabel: { fontSize: 13, color: colors.onSurfaceVariant },
  detailValue: { fontWeight: "600", fontSize: typography.bodyMd.fontSize, color: colors.onSurface },
  rejectNotes: {
    backgroundColor: colors.errorContainer,
    color: colors.onErrorContainer,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: 13,
    textAlign: isArabic ? "right" : "left",
  },
  kindRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  kindOption: {
    flex: 1,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  kindOptionActive: { backgroundColor: colors.secondary, borderColor: colors.secondary },
  kindOptionText: { color: colors.onSurfaceVariant, fontWeight: "600", fontSize: typography.bodyMd.fontSize },
  kindOptionTextActive: { color: colors.onSecondary },
  fieldLabel: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: spacing.xs },
  input: {
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.onSurface,
    fontSize: typography.bodyMd.fontSize,
    textAlign: isArabic ? "right" : "left",
  },
  uploadButton: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.secondary,
    borderStyle: "dashed",
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  uploadButtonText: { color: colors.secondary, fontWeight: "600", fontSize: typography.bodyMd.fontSize },
  licensePreview: {
    width: "100%",
    height: 140,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerHigh,
  },
  pdfPreview: {
    width: "100%",
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerHigh,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.outlineVariant,
    alignItems: "center",
    gap: spacing.sm,
  },
  pdfPreviewText: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: "center" },
  pdfPreviewButton: {
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  pdfPreviewButtonText: { color: colors.secondary, fontWeight: "700", fontSize: 12 },
  primaryButton: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
    marginTop: spacing.xs,
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  buttonDisabled: { opacity: 0.45 },
  ghostButton: {
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
    marginTop: spacing.xs,
  },
  ghostButtonText: { color: colors.onSurface, fontWeight: "600", fontSize: typography.bodyMd.fontSize },
  formMessage: { color: colors.error, fontSize: 13, textAlign: isArabic ? "right" : "left" },
  formMessageOk: { color: colors.secondary },
  requirementsCard: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: spacing.md,
    gap: spacing.sm,
  },
  requirementsTitle: { fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  divider: { height: 1, backgroundColor: colors.surfaceContainerHighest, marginVertical: spacing.sm },
  servicesTitle: { fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left", fontSize: typography.bodyLg.fontSize },
  requirementRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "flex-start", gap: spacing.xs },
  requirementText: { flex: 1, fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
  hint: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
  });
}