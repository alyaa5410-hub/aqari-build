import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet, TextInput, ActivityIndicator, ScrollView, Image, Linking } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getDataService } from "../../src/lib/dataService";
import { SignaturePad } from "../../src/components/SignaturePad";
import { notifyAlert } from "../../src/lib/dialogs";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

/**
 * شاشة ضيف (الشاهد على العقد) — تُفتح عبر رابط الدعوة /witness/{token} دون تسجيل.
 * التسلسل: (1) تأكيد الاسم ورقم الهوية (مطابقة خادمية بالدعوة)، (2) رفع صور
 * البطاقة (وجهان عبر DocumentPicker → base64)، (3) رسم التوقيع (SignaturePad
 * تخرج مسار SVG)، ثم تُسلَّم كاملة لدالة الحافة witness التي ترفع الملفات إلى
 * حاوية witness-docs وتختم خادميًا عبر fn_witness_sign.
 */
export default function WitnessGuestScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [invite, setInvite] = useState<{ id: string; dealId: string; fullName: string; nationality: string | null; idType: "national" | "passport" | null; status: string; meetingLink: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [declaredName, setDeclaredName] = useState("");
  const [declaredId, setDeclaredId] = useState("");
  const [idType, setIdType] = useState<"national" | "passport">("national");
  const [frontUrl, setFrontUrl] = useState<string | null>(null);
  const [backUrl, setBackUrl] = useState<string | null>(null);
  const [frontData, setFrontData] = useState<string | null>(null);
  const [backData, setBackData] = useState<string | null>(null);
  const [signaturePath, setSignaturePath] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState<"front" | "back" | null>(null);

  useEffect(() => {
    if (!token) { setError(t("witness.invalidMsg")); setLoading(false); return; }
    let cancelled = false;
    svc
      .getGuestWitnessInvite(token)
      .then((info) => {
        if (cancelled) return;
        setInvite(info);
        setDeclaredName(info.fullName);
        if (info.idType === "national" || info.idType === "passport") setIdType(info.idType);
        if (info.status === "signed" || info.status === "verified") setStep(4);
        else if (info.status === "rejected" || info.status === "expired" || info.status === "revoked") setError(t("witness.invalidMsg"));
      })
      .catch((e) => {
        if (!cancelled) setError(humanErrorMessage(e, t));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, svc]);

  async function fileToDataUrl(uri: string, mime?: string | null): Promise<string> {
    if (uri.startsWith("data:")) return uri;
    const response = await fetch(uri);
    const blob = await response.blob();
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const r = String(reader.result ?? "");
        resolve(r.includes(",") ? r.slice(r.indexOf(",") + 1) : r);
      };
      reader.onerror = () => reject(new Error("file_read_failed"));
      reader.readAsDataURL(blob);
    });
    return `data:${mime ?? "image/jpeg"};base64,${base64}`;
  }

  const pickPhoto = async (side: "front" | "back") => {
    setPicking(side);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["image/*"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (asset.size != null && asset.size > 5 * 1024 * 1024) throw new Error("file_too_large");
      if (asset.mimeType && !asset.mimeType.startsWith("image/")) throw new Error("not_image");
      const lower = (asset.name ?? asset.uri).toLowerCase();
      const mime = asset.mimeType ?? (lower.endsWith(".png") ? "image/png" : "image/jpeg");
      const dataUrl = await fileToDataUrl(asset.uri, mime);
      if (side === "front") {
        setFrontUrl(asset.uri);
        setFrontData(dataUrl);
      } else {
        setBackUrl(asset.uri);
        setBackData(dataUrl);
      }
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("witness.uploadPhoto") }), humanErrorMessage(e, t, t("witness.pickFail")));
    } finally {
      setPicking(null);
    }
  };

  const confirmIdentity = () => {
    if (!declaredName.trim() || !declaredId.trim()) {
      notifyAlert(t("witness.fieldsRequired"), t("witness.fieldsRequiredMsg"));
      return;
    }
    setStep(2);
  };

  const goPhotos = () => {
    if (!frontData || !backData) {
      notifyAlert(t("witness.photosRequired"), t("witness.photosRequiredMsg"));
      return;
    }
    setStep(3);
  };

  const submit = async () => {
    if (!token || !signaturePath) {
      notifyAlert(t("witness.signatureRequired"), t("witness.signatureRequiredMsg"));
      return;
    }
    setSubmitting(true);
    try {
      await svc.submitGuestWitness({
        token,
        name: declaredName,
        idNumber: declaredId,
        idType,
        photos: { front: frontData ?? undefined, back: backData ?? undefined },
        signature: signaturePath,
      });
      notifyAlert(t("common.opDone", { action: t("witness.submit") }), t("witness.submittedMsg"));
      setStep(4);
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("witness.submit") }), humanErrorMessage(e, t, t("witness.submitFail")));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.screen}>
        <ActivityIndicator size="large" color={colors.secondary} style={{ marginTop: 60 }} />
      </View>
    );
  }

  if (error || !invite) {
    return (
      <View style={styles.screen}>
        <Text style={styles.header}>{t("witness.invalidTitle")}</Text>
        <Text style={styles.hint}>{error ?? t("witness.invalidMsg")}</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text testID="qa-witness-title" style={styles.header}>{t("witness.screenTitle")}</Text>
      <View style={styles.card}>
        <Text style={styles.inviteText}>{t("witness.invitation", { name: invite.fullName })}</Text>
        {invite.nationality ? (
          <Text style={styles.hint}>{t("witness.nationality", { nationality: invite.nationality })}</Text>
        ) : null}
      </View>

      {/* رابط الاجتماع الإلزامي: مجاني، بلا تسجيل ولا برنامج — يفتح في المتصفح مباشرة. */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t("witness.meetingTitle")}</Text>
        {invite.meetingLink ? (
          <>
            <Text style={styles.hint}>{t("witness.meetingReady")}</Text>
            <Pressable
              style={styles.primaryButton}
              onPress={() => {
                const sep = invite.meetingLink!.includes("?") ? "&" : "?";
                Linking.openURL(
                  `${invite.meetingLink}${sep}audio=1&video=1&screen=0&notify=0&name=${encodeURIComponent(invite.fullName)}`
                ).catch(() => notifyAlert(t("witness.meetingTitle"), t("witness.invalidMsg")));
              }}
            >
              <Text style={styles.primaryButtonText}>{t("witness.joinMeeting")}</Text>
            </Pressable>
          </>
        ) : (
          <Text style={styles.hint}>{t("witness.meetingPending")}</Text>
        )}
      </View>

      {step === 1 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("witness.stepIdentity")}</Text>
          <View style={styles.idTypeRow}>
            <Pressable
              style={[styles.idTypePill, idType === "national" && styles.idTypePillActive]}
              onPress={() => setIdType("national")}
              disabled={submitting}
            >
              <Text style={[styles.idTypePillText, idType === "national" && styles.idTypePillTextActive]}>
                {t("identity.typeNational")}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.idTypePill, idType === "passport" && styles.idTypePillActive]}
              onPress={() => setIdType("passport")}
              disabled={submitting}
            >
              <Text style={[styles.idTypePillText, idType === "passport" && styles.idTypePillTextActive]}>
                {t("identity.typePassport")}
              </Text>
            </Pressable>
          </View>
          <Text style={styles.inputLabel}>{t("witness.nameLabel")}</Text>
          <TextInput
            style={styles.input}
            value={declaredName}
            onChangeText={setDeclaredName}
            placeholder={t("witness.fullNamePlaceholder")}
            editable={!submitting}
          />
          <Text style={styles.hint}>{t("witness.nameLabelHint")}</Text>
          <Text style={styles.inputLabel}>{t("witness.idLabel")}</Text>
          <TextInput
            style={styles.input}
            value={declaredId}
            onChangeText={setDeclaredId}
            placeholder={idType === "passport" ? t("witness.idNumberPlaceholderPassport") : t("witness.idNumberPlaceholderNational")}
            keyboardType={idType === "passport" ? "default" : "number-pad"}
            editable={!submitting}
          />
          <Text style={styles.hint}>{t("witness.identityHint")}</Text>
          <Pressable style={styles.primaryButton} onPress={confirmIdentity}>
            <Text style={styles.primaryButtonText}>{t("witness.continue")}</Text>
          </Pressable>
        </View>
      )}

      {step === 2 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("witness.stepPhotos")}</Text>
          <Pressable style={styles.secondaryButton} onPress={() => pickPhoto("front")} disabled={picking != null}>
            <Text style={styles.secondaryButtonText}>
              {picking === "front" ? t("witness.picking") : frontUrl ? t("witness.retakeFront") : t("witness.pickFront")}
            </Text>
          </Pressable>
          {frontUrl ? <Image source={{ uri: frontUrl }} style={styles.photoPreview} resizeMode="contain" /> : null}
          <Pressable style={styles.secondaryButton} onPress={() => pickPhoto("back")} disabled={picking != null}>
            <Text style={styles.secondaryButtonText}>
              {picking === "back" ? t("witness.picking") : backUrl ? t("witness.retakeBack") : t("witness.pickBack")}
            </Text>
          </Pressable>
          {backUrl ? <Image source={{ uri: backUrl }} style={styles.photoPreview} resizeMode="contain" /> : null}
          <Text style={styles.hint}>{t("witness.photosHint")}</Text>
          <Pressable style={styles.secondaryButton} onPress={() => setStep(1)} accessibilityRole="button">
            <Text style={styles.secondaryButtonText}>{t("common.back")}</Text>
          </Pressable>
          <Pressable style={styles.primaryButton} onPress={goPhotos}>
            <Text style={styles.primaryButtonText}>{t("witness.continue")}</Text>
          </Pressable>
        </View>
      )}

      {step === 3 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("witness.stepSignature")}</Text>
          <SignaturePad onChange={setSignaturePath} height={200} />
          <Text style={styles.hint}>{t("witness.signatureHint")}</Text>
          <Pressable style={styles.secondaryButton} onPress={() => setStep(2)} disabled={submitting} accessibilityRole="button">
            <Text style={styles.secondaryButtonText}>{t("common.back")}</Text>
          </Pressable>
          <Pressable style={[styles.primaryButton, submitting && { opacity: 0.5 }]} onPress={submit} disabled={submitting}>
            <Text style={styles.primaryButtonText}>
              {submitting ? t("witness.submitting") : t("witness.submit")}
            </Text>
          </Pressable>
        </View>
      )}

      {step === 4 && (
        <View style={styles.card}>
          <View style={styles.successIcon}>
            <Ionicons name="checkmark-circle" size={40} color={colors.secondary} />
          </View>
          <Text style={styles.cardTitle}>{t("witness.doneTitle")}</Text>
          <Text style={styles.hint}>{t("witness.doneMsg")}</Text>
          <Pressable style={styles.primaryButton} onPress={() => router.replace("/")}>
            <Text style={styles.primaryButtonText}>{t("witness.doneButton")}</Text>
          </Pressable>
        </View>
      )}
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56, paddingHorizontal: spacing.containerMargin },
  content: { gap: spacing.lg, paddingBottom: spacing.xl },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  hint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  inviteText: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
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
  inputLabel: { fontSize: 12, fontWeight: "600", color: colors.onSurfaceVariant, marginTop: spacing.xs, textAlign: isArabic ? "right" : "left" },
  idTypeRow: { flexDirection: "row", gap: spacing.sm },
  idTypePill: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    alignItems: "center",
    backgroundColor: colors.surfaceContainerLowest,
  },
  idTypePillActive: { borderColor: colors.secondary, backgroundColor: colors.secondary },
  idTypePillText: { color: colors.onSurfaceVariant, fontWeight: "600", fontSize: typography.bodyMd.fontSize },
  idTypePillTextActive: { color: colors.onSecondary },
  primaryButton: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  secondaryButton: {
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    alignItems: "center",
  },
  secondaryButtonText: { color: colors.secondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  photoPreview: { width: "100%", height: 140, borderRadius: radius.md, backgroundColor: colors.surfaceContainerHighest },
  successIcon: { alignItems: "center", marginTop: spacing.sm },
  });
}