import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, ActivityIndicator, Image, Platform } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getDataService } from "../../src/lib/dataService";
import { SignaturePad } from "../../src/components/SignaturePad";
import { SignaturePreview } from "../../src/components/SignaturePreview";
import { buildContractText, buildContractPdfHtml, buildContractSignatureBoxes, roleLabel, signatureMethodLabel, formatContractDate, type ContractBuildInput, type ContractSignatureBox, applyServerContractSnapshot, type ServerContractSnapshot } from "../../src/lib/contractBuilder";
import { currencyFullName } from "../../src/lib/format";
import { hasContractExportContent, shareContractPdfWith, downloadContractPdfWith, contractPdfFileName } from "../../src/lib/contractExport";
import { notifyAlert, confirmAndRun } from "../../src/lib/dialogs";
import type { ContractSignature, Deal, DealWitness, ExclusiveListingAgreement, IdentityType, LawyerAssignment, LawyerVerification, Listing, PartyIdentitySlot, Profile, ContractIdentity } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

const ROLE_META: Record<string, { labelKey: string; icon: keyof typeof Ionicons.glyphMap }> = {
  seller: { labelKey: "contract.role.seller", icon: "person-outline" },
  buyer: { labelKey: "contract.role.buyer", icon: "person-add-outline" },
  lawyer: { labelKey: "contract.role.lawyer", icon: "shield-checkmark-outline" },
};

function isWeb(): boolean {
  return typeof document !== "undefined" && typeof navigator !== "undefined";
}

async function fileToDataUrl(uri: string, mime?: string | null): Promise<string> {
  if (uri.startsWith("data:")) return uri;
  // FileReader غير موجود في React Native أصلاً — كان التقاط صور الهوية معطّلًا
  // على الجوال برسالة تقنية دائمًا. على الويب نُبقي طريقة fetch+FileReader؛
  // وعلى الجوال نقرأ الملف محليًا عبر expo-file-system (File.base64).
  if (!isWeb()) {
    const { File } = await import("expo-file-system");
    const base64 = await new File(uri).base64();
    return `data:${mime ?? "image/jpeg"};base64,${base64}`;
  }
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

// مستند العقد HTML (بخانات التواقيع والهويات) يُستخدم للتنزيل/الطباعة/مشاركة
// PDF؛ بناؤه في buildContractHtml بمصدر اشتقاق واحد مع عرض الإمضاءات.
function downloadContractHtml(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `aqari-contract-${Date.now()}.html`;
  a.click();
  URL.revokeObjectURL(url);
}

function printContract(html: string) {
  const win = window.open("", "_blank", "width=900,height=700");
  if (!win) { downloadContractHtml(html); return; }
  win.document.write(`${html}<script>window.print()<\/script>`);
  win.document.close();
}

async function shareContractPdf(html: string): Promise<void> {
  // بلا snapshot المحتوى فارغ، والمشاركة الأصلية غير المتاحة خطأ صريح
  // يُعرض للمستخدم — لا تصدير فارغ ولا نجاح صامت (contractExport).
  await shareContractPdfWith(
    {
      isWeb,
      printWeb: printContract,
      printToFile: (h) => Print.printToFileAsync({ html: h }),
      isSharingAvailable: () => Sharing.isAvailableAsync(),
      shareFile: (uri) => Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: "العقد — سوق العقار الموحد" }),
    },
    html
  );
}

/**
 * تنزيل PDF مباشر: أندرويد يحفظ في مجلد يختاره المستخدم (SAF، يبدأ من
 * التنزيلات) بلا صلاحية تخزين؛ iOS يحفظ في مستندات التطبيق ثم يفتح ورقة
 * النظام لحفظه في «الملفات». لا مكتبة جديدة — expo-file-system/sharing
 * الموجودتان أصلًا، ونفس زر/أسلوب أزرار العقد الحالية بلا تغيير تصميم.
 */
async function downloadContractPdf(html: string, dealId: string | undefined) {
  return downloadContractPdfWith(
    {
      isWeb,
      printWeb: printContract,
      platform: () => Platform.OS,
      printToFile: (h) => Print.printToFileAsync({ html: h }),
      saveToPickedDirectory: async (uri, fileName) => {
        const legacy = await import("expo-file-system/legacy");
        const { StorageAccessFramework, EncodingType } = legacy;
        const initial = StorageAccessFramework.getUriForDirectoryInRoot("Download");
        const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync(initial);
        if (!permissions.granted) return null;
        const targetUri = await StorageAccessFramework.createFileAsync(
          permissions.directoryUri,
          fileName,
          "application/pdf"
        );
        const { File } = await import("expo-file-system");
        const base64 = await new File(uri).base64();
        await StorageAccessFramework.writeAsStringAsync(targetUri, base64, {
          encoding: EncodingType.Base64,
        });
        return targetUri;
      },
      saveToDocuments: async (uri, fileName) => {
        const { File, Paths } = await import("expo-file-system");
        const dest = new File(Paths.document, fileName);
        await new File(uri).copy(dest, { overwrite: true });
        return dest.uri;
      },
      isSharingAvailable: () => Sharing.isAvailableAsync(),
      shareFile: (uri) => Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: "العقد — سوق العقار الموحد" }),
    },
    html,
    contractPdfFileName(dealId)
  );
}

async function handleDownloadContract(
  html: string,
  dealId: string | undefined,
  setBusy: (b: boolean) => void,
  notify: (title: string, msg: string) => void,
  t: (key: string, vars?: Record<string, string | number>) => string
): Promise<void> {
  try {
    setBusy(true);
    const result = await downloadContractPdf(html, dealId);
    // لا ادّعاء نجاح لورقة مشاركة/طباعة قد يلغيها المستخدم؛ التأكيد فقط
    // عندما حُفظ الملف فعلًا (مجلد مختار أو مستندات التطبيق).
    if (result.outcome === "saved") {
      notify(t("common.opDone", { action: t("contract.downloadPdf") }), t("contract.downloadSaved"));
    } else if (result.outcome === "saved-app") {
      notify(t("common.opDone", { action: t("contract.downloadPdf") }), t("contract.downloadSavedApp"));
    }
  } catch (e) {
    notify(t("common.opFail", { action: t("contract.downloadPdf") }), humanErrorMessage(e, t));
  } finally {
    setBusy(false);
  }
}

async function printContractNative(html: string): Promise<void> {
  if (isWeb()) {
    printContract(html);
    return;
  }
  await Print.printAsync({ html });
}

// مشاركة العقد النهائي بصيغة PDF بعد اكتمال الصفقة (زر الطباعة/المشاركة).
async function handleShareContract(html: string, setBusy: (b: boolean) => void, notify: (msg: string) => void, t: (key: string) => string): Promise<void> {
  try {
    setBusy(true);
    await shareContractPdf(html);
  } catch (e) {
    notify(humanErrorMessage(e, t));
  } finally {
    setBusy(false);
  }
}

function copyContract(text: string) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text: string) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
  } finally {
    document.body.removeChild(ta);
  }
}

/**
 * شاشة التوقيع الإلكتروني وتوليد العقد لصفقة بلغت contract_generated.
 * كل مقعد (بائع/مشتري/محامي مُعيَّن) يوقّع لذاته: رسمًا يدويًا على الشاشة أو
 * إقرارًا بكتابة الاسم. الحارس الخادمي contract_signature_guard.sql يضمن
 * مقعد كل توقيع وذاته والمرحلة؛ ثم يظهر نص العقد النهائي قابلًا للنسخ/
 * التنزيل/الطباعة (PDF فعلي — خطوة تحويل لاحقة اختيارية).
 */
export default function ContractScreen() {
  const { dealId } = useLocalSearchParams<{ dealId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [deal, setDeal] = useState<Deal | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [agreement, setAgreement] = useState<ExclusiveListingAgreement | null>(null);
  const [assignment, setAssignment] = useState<LawyerAssignment | null>(null);
  const [lawyerVerification, setLawyerVerification] = useState<LawyerVerification | null>(null);
  const [sellerProfile, setSellerProfile] = useState<Profile | null>(null);
  const [buyerProfile, setBuyerProfile] = useState<Profile | null>(null);
  const [lawyerProfile, setLawyerProfile] = useState<Profile | null>(null);
  const [signatures, setSignatures] = useState<ContractSignature[]>([]);
  const [witnesses, setWitnesses] = useState<DealWitness[]>([]);
  const [witnessSigUrls, setWitnessSigUrls] = useState<Record<string, string>>({});
  const [identities, setIdentities] = useState<ContractIdentity[]>([]);
  const [mySeat, setMySeat] = useState<"seller" | "buyer" | "lawyer" | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [method, setMethod] = useState<"drawing" | "typed">("drawing");
  const [draftPath, setDraftPath] = useState("");
  const [labelText, setLabelText] = useState("");
  const [busy, setBusy] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [showContract, setShowContract] = useState(true);
  const [readAcks, setReadAcks] = useState<{ role: string; contractHash: string; acknowledgedAt: string }[]>([]);
  const [serverContractHash, setServerContractHash] = useState<string | null>(null);
  const [contractSnapshot, setContractSnapshot] = useState<ServerContractSnapshot | null>(null);
  const [readChecked, setReadChecked] = useState(false);
  const [acking, setAcking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [ownId, setOwnId] = useState<{ idType: IdentityType | null; masked: string | null; saved: boolean; verified: boolean } | null>(null);
  const [idSlots, setIdSlots] = useState<PartyIdentitySlot[]>([]);
  const [idType, setIdType] = useState<IdentityType>("national");
  const [idNumber, setIdNumber] = useState("");
  const [idFrontUrl, setIdFrontUrl] = useState<string | null>(null);
  const [idFrontData, setIdFrontData] = useState<string | null>(null);
  const [idBackUrl, setIdBackUrl] = useState<string | null>(null);
  const [idBackData, setIdBackData] = useState<string | null>(null);
  const [pickingId, setPickingId] = useState<"front" | "back" | null>(null);
  const [savingId, setSavingId] = useState(false);

  const load = useCallback(async () => {
    if (dealId == null) return;
    setLoading(true);
    try {
      const d = await svc.getDeal(dealId);
      if (d == null) {
        setError(t("deal.notFound"));
        setLoading(false);
        return;
      }
      const me = await svc.getProfile(svc.currentUserId);
      const [lst, ag, asg, sigs, acks] = await Promise.all([
        svc.getListing(d.listingId),
        svc.getExclusiveAgreement(d.listingId),
        svc.getLawyerAssignment(d.id),
        svc.listContractSignatures(d.id),
        svc.listContractReadAcks(d.id).catch(() => []),
      ]);
      const [sP, bP] = await Promise.all([svc.getProfile(d.sellerId), svc.getProfile(d.buyerId)]);
      let lP: Profile | null = null;
      let lV: LawyerVerification | null = null;
      if (asg?.status === "accepted" && asg.lawyerId) {
        [lP, lV] = await Promise.all([svc.getProfile(asg.lawyerId), svc.getLawyerVerification(asg.lawyerId)]);
      }
      setDeal(d);
      setListing(lst);
      setAgreement(ag);
      setAssignment(asg);
      setSignatures(sigs);
      setReadAcks(acks);
      const ws = await svc.listDealWitnesses(d.id).catch(() => [] as DealWitness[]);
      setWitnesses(ws);
      const sigUrls: Record<string, string> = {};
      await Promise.all(
        ws
          .filter((w) => (w.status === "signed" || w.status === "verified") && w.signaturePath)
          .map(async (w) => {
            try {
              sigUrls[w.id] = await svc.getWitnessFileUrl(w.signaturePath as string, 3600);
            } catch {
              // رابط صورة التوقيع غير متاح — تُعرض خانة الشاهد كنص الاسم.
            }
          })
      );
      setWitnessSigUrls(sigUrls);
      // هوية الأطراف الكاملة (نوع + رقم) لخانات العقد — مقيَّدة خادميًا بأطراف
      // الصفقة/المشغّل؛ غير المخوّل يحصل على قائمة فارغة بلا كشف.
      svc.getDealContractIdentities(d.id).then(setIdentities).catch(() => setIdentities([]));
      svc.getContractSnapshot(d.id).then((snap) => {
        setContractSnapshot(snap?.snapshot ?? null);
        setServerContractHash(snap?.hash ?? null);
      }).catch(() => { setContractSnapshot(null); setServerContractHash(null); });
      setSellerProfile(sP);
      setBuyerProfile(bP);
      setLawyerProfile(lP);
      setLawyerVerification(lV);
      setIsAdmin(Boolean(me?.isAdmin));
      const seat = d.sellerId === svc.currentUserId ? "seller"
        : d.buyerId === svc.currentUserId ? "buyer"
        : asg?.status === "accepted" && asg.lawyerId === svc.currentUserId ? "lawyer"
        : null;
      setMySeat(seat);
      setLabelText(me?.fullName ?? "");
      svc.getOwnIdentityStatus().then(setOwnId).catch(() => setOwnId(null));
      svc.listDealIdentitySlots(d.id).then(setIdSlots).catch(() => setIdSlots([]));
      setError(null);
    } catch (e) {
      setError(humanErrorMessage(e, t, t("contract.loadFail")));
    } finally {
      setLoading(false);
    }
  }, [dealId, svc]);

  useEffect(() => {
    load();
  }, [load]);

  const mySignature = useMemo(
    () => signatures.find((s) => s.role === mySeat),
    [signatures, mySeat]
  );

  const canViewContract =
    Boolean(deal) &&
    (deal?.buyerId === svc.currentUserId ||
      deal?.sellerId === svc.currentUserId ||
      isAdmin ||
      (assignment?.status === "accepted" && assignment.lawyerId === svc.currentUserId));

  const meetingReady = !deal || deal.meetingRequired === false || deal.meetingHeld === true;

  // مصدر اشتقاق واحد للعقد: يُبنى مرة ويُستخرج منه النص (للنسخ) ومستند HTML
  // (للطباعة/المشاركة/التنزيل) فيبقى العرض والمخرجات متطابقين.
  const contractInput = useMemo<ContractBuildInput | null>(() => {
    if (!deal || !listing) return null;
    const liveInput: ContractBuildInput = {
      deal,
      listing,
      seller: sellerProfile,
      buyer: buyerProfile,
      sellerLegalName: sellerProfile?.fullName ?? null,
      buyerLegalName: buyerProfile?.fullName ?? null,
      sellerIdLabel: idSlots.find((s) => s.role === "seller")?.idNumberMasked ?? null,
      buyerIdLabel: idSlots.find((s) => s.role === "buyer")?.idNumberMasked ?? null,
      lawyerLabel: lawyerProfile
        ? `${lawyerProfile.fullName}${
            lawyerVerification
              ? ` (${lawyerVerification.kind === "firm" ? "ترخيص" : "قيد"} ${lawyerVerification.barNumber ?? lawyerVerification.licenseNumber ?? ""})`
              : ""
          }`
        : null,
      lawyerFeePercent: assignment?.feePercent ?? null,
      commissionPercent: agreement?.commissionPercent ?? null,
      signatures,
      identities,
      witnesses: witnesses.map((w) => ({
        witnessId: w.id,
        fullName: w.fullName,
        idType: w.idType ?? null,
        idNumberMasked: w.idNumberMasked ?? null,
        signed: w.status === "signed" || w.status === "verified",
        signatureUrl: witnessSigUrls[w.id] ?? null,
      })),
      // تاريخ إصدار مجمّد خادميًا — لا نسخة جديدة بتاريخ جديد كل عرض.
      generatedAt: deal.contractGeneratedAt ?? deal.updatedAt,
    };
    // parity صارم: العرض من snapshot الخادمي المجمّد فقط؛ بلا snapshot
    // لا عقد يُعرض من بيانات حية (fail-closed، قرار المجلس PR #31).
    return contractSnapshot ? applyServerContractSnapshot(liveInput, contractSnapshot) : null;
  }, [deal, listing, sellerProfile, buyerProfile, lawyerProfile, lawyerVerification, assignment, agreement, signatures, witnesses, witnessSigUrls, identities, idSlots, contractSnapshot]);

  const contractText = useMemo(() => (contractInput ? buildContractText(contractInput) : ""), [contractInput]);
  // بصمة الإقرار/التوقيع خادمية (20261203)؛ بصمة النص المحلية للعرض فقط عند غيابها.
  const contractHash = serverContractHash ?? "";
  const myAck = mySeat ? readAcks.find((a) => a.role === mySeat && a.contractHash === contractHash) : undefined;
  const contractHtml = useMemo(() => (contractInput ? buildContractPdfHtml(contractInput) : ""), [contractInput]);
  // بلا snapshot مجمّد لا عقد للتصدير: الأزرار معطّلة ورسالة واضحة،
  // بدل مشاركة/طباعة/نسخ/تنزيل محتوى فارغ.
  const contractReady = hasContractExportContent(contractText) && hasContractExportContent(contractHtml);
  const notifyContractMissing = (actionKey: string) =>
    notifyAlert(t("common.opFail", { action: t(actionKey) }), t("contract.snapshotMissing"));

  const acknowledgeRead = async () => {
    if (!mySeat || !deal || acking || !readChecked) return;
    setAcking(true);
    try {
      await svc.acknowledgeContractRead(deal.id, mySeat, contractHash);
      await load();
    } catch (e) {
      setFormMessage(humanErrorMessage(e, t, t("contract.readAckFail")));
    } finally {
      setAcking(false);
    }
  };

  const saveSignature = () => {
    if (!mySeat || !deal || busy) return;
    const label = labelText.trim();
    if ((method === "typed" && !label) || (method === "drawing" && !draftPath.trim())) {
      setFormMessage(t("contract.finishSignature"));
      return;
    }
    confirmAndRun(t("ux.signConfirmTitle"), t("ux.signConfirmMsg"), t("contract.signNow"), () => void doSaveSignature(label));
  };

  const doSaveSignature = async (label: string) => {
    if (!mySeat || !deal) return;
    setBusy(true);
    setFormMessage(null);
    try {
      await svc.saveContractSignature({
        dealId: deal.id,
        role: mySeat,
        signatureType: method,
        signatureData: method === "drawing" ? draftPath : label,
        signerLabel: label || (mySeat === "seller" ? sellerProfile?.fullName : mySeat === "buyer" ? buyerProfile?.fullName : lawyerProfile?.fullName) || t("contract.signerFallback"),
        contractHash,
      });
      setFormMessage(t("contract.signedMsg"));
      notifyAlert(t("common.opDone", { action: t("contract.signNow") }), t("contract.signedMsg"));
      await load();
    } catch (e) {
      setFormMessage(humanErrorMessage(e, t, t("contract.saveSignatureFail")));
    } finally {
      setBusy(false);
    }
  };

  const pickIdPhoto = async (side: "front" | "back") => {
    setPickingId(side);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["image/*"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      const lower = (asset.name ?? asset.uri).toLowerCase();
      const mime = asset.mimeType ?? (lower.endsWith(".png") ? "image/png" : "image/jpeg");
      const dataUrl = await fileToDataUrl(asset.uri, mime);
      if (side === "front") {
        setIdFrontUrl(asset.uri);
        setIdFrontData(dataUrl);
      } else {
        setIdBackUrl(asset.uri);
        setIdBackData(dataUrl);
      }
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("identity.pickPhoto") }), humanErrorMessage(e, t, t("identity.pickFail")));
    } finally {
      setPickingId(null);
    }
  };

  const saveIdentity = async () => {
    if (!idNumber.trim() || !idFrontData || !idBackData) {
      notifyAlert(t("identity.fieldsRequired"), t("identity.fieldsRequiredMsg"));
      return;
    }
    setSavingId(true);
    try {
      await svc.saveMyIdentity({ idType, idNumber: idNumber.trim(), front: idFrontData, back: idBackData });
      notifyAlert(t("common.opDone", { action: t("identity.save") }), t("identity.savedMsg"));
      setOwnId(await svc.getOwnIdentityStatus());
      setIdSlots(await svc.listDealIdentitySlots(dealId!));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("identity.save") }), humanErrorMessage(e, t, t("identity.saveFail")));
    } finally {
      setSavingId(false);
    }
  };

  const idLabel = (slot: { idType: IdentityType | null; idNumberMasked: string | null; saved: boolean }): string => {
    if (!slot.saved || !slot.idType) return t("identity.notProved");
    return `${slot.idType === "national" ? t("identity.typeNational") : t("identity.typePassport")} — ${slot.idNumberMasked ?? t("identity.uploaded")}`;
  };

  const Row = ({ label, value }: { label: string; value: string }) => {
    return (
      <View style={styles.row}>
        <Text style={styles.rowValue}>{value}</Text>
        <Text style={styles.rowLabel}>{label}</Text>
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.secondary} />
      </View>
    );
  }

  if (error || !deal || !canViewContract) {
    return (
      <View style={styles.center}>
        <Ionicons name="lock-closed-outline" size={32} color={colors.onSurfaceVariant} />
        <Text style={styles.centerText}>{error || t("deal.notFound")}</Text>
        <Pressable style={styles.primaryButton} onPress={() => load()} accessibilityRole="button">
          <Text style={styles.primaryButtonText}>{t("profile.tryAgain")}</Text>
        </Pressable>
        <Pressable style={styles.ghostButton} onPress={() => router.back()} accessibilityRole="button">
          <Text style={styles.ghostButtonText}>{t("common.back")}</Text>
        </Pressable>
      </View>
    );
  }

  const seats: ("seller" | "buyer" | "lawyer")[] = ["seller", "buyer"];
  if (assignment?.status === "accepted") seats.push("lawyer");

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.header}>{t("contract.screenTitle")}</Text>
      <Text style={styles.lead}>
        {t("contract.lead")}
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t("deal.summaryTitle")}</Text>
        <Row label={t("deal.propertyLabel")} value={listing?.title ?? "—"} />
        <Row
          label={t("deal.valueLabel")}
          value={`${(deal.offerAmount ?? listing?.price ?? 0).toLocaleString("en-US")} ${currencyFullName(listing?.currency ?? "USD", isArabic ? "ar" : "en")}`}
        />
        <Row label={t("deal.agreementDate")} value={formatContractDate(deal.createdAt)} />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t("contract.seatsTitle")}</Text>
        {seats.map((role) => {
          const sig = signatures.find((s) => s.role === role);
          const meta = ROLE_META[role];
          return (
            <View key={role} style={styles.seatRow}>
              <Ionicons
                name={sig ? "checkmark-circle" : "ellipse-outline"}
                size={20}
                color={sig ? colors.secondary : colors.onSurfaceVariant}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.seatLabel}>{t(meta.labelKey)}</Text>
                {sig ? (
                  <Text style={styles.seatDone}>
                    {sig.signerLabel} — {signatureMethodLabel(sig.signatureType)} — {formatContractDate(sig.createdAt)}
                  </Text>
                ) : (
                  <Text style={styles.seatPending}>{role === mySeat ? t("contract.yourSeatPending") : t("contract.waitingSignature")}</Text>
                )}
                {(() => {
                  const slot = idSlots.find((s) => s.role === role);
                  if (!slot) return null;
                  const ok = slot.saved && slot.idType != null;
                  return (
                    <Text style={[styles.seatIdentity, !ok && styles.seatIdentityWarn]}>
                      {ok ? "✓" : "— "} {idLabel(slot)}
                    </Text>
                  );
                })()}
              </View>
              {sig?.signatureType === "drawing" && sig.signatureData.trim().length > 2 ? (
                <View style={styles.miniSig}>
                  <SignaturePreview signature={sig.signatureData} height={40} />
                </View>
              ) : null}
            </View>
          );
        })}
      </View>

      {mySeat && ownId && !ownId.saved && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("identity.proofFor", { role: t(ROLE_META[mySeat].labelKey) })}</Text>
          <Text style={styles.hint}>{t("identity.gateMsg")}</Text>

          <View style={styles.methodTabs}>
            <Pressable style={[styles.methodTab, idType === "national" && styles.methodTabActive]} onPress={() => setIdType("national")}>
              <Ionicons name="card-outline" size={16} color={idType === "national" ? colors.onSecondary : colors.onSurfaceVariant} />
              <Text style={[styles.methodTabText, idType === "national" && styles.methodTabTextActive]}>{t("identity.typeNational")}</Text>
            </Pressable>
            <Pressable style={[styles.methodTab, idType === "passport" && styles.methodTabActive]} onPress={() => setIdType("passport")}>
              <Ionicons name="document-text-outline" size={16} color={idType === "passport" ? colors.onSecondary : colors.onSurfaceVariant} />
              <Text style={[styles.methodTabText, idType === "passport" && styles.methodTabTextActive]}>{t("identity.typePassport")}</Text>
            </Pressable>
          </View>

          <Text style={styles.fieldLabel}>{t("identity.idNumberPlaceholder")} *</Text>
          <TextInput
            style={styles.input}
            value={idNumber}
            onChangeText={setIdNumber}
            placeholder={t("identity.idNumberPlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
            keyboardType="default"
            textAlign={isArabic ? "right" : "left"}
          />

          <View style={styles.methodTabs}>
            <Pressable style={styles.methodTab} onPress={() => pickIdPhoto("front")} disabled={pickingId !== null}>
              <Ionicons name="camera-outline" size={16} color={colors.secondary} />
              <Text style={styles.methodTabText}>{idFrontUrl ? t("identity.retakeFront") : t("identity.pickFront")}</Text>
            </Pressable>
            <Pressable style={styles.methodTab} onPress={() => pickIdPhoto("back")} disabled={pickingId !== null}>
              <Ionicons name="camera-outline" size={16} color={colors.secondary} />
              <Text style={styles.methodTabText}>{idBackUrl ? t("identity.retakeBack") : t("identity.pickBack")}</Text>
            </Pressable>
          </View>

          <View style={styles.idPreviews}>
            {idFrontUrl ? <Image source={{ uri: idFrontUrl }} style={styles.idPreview} resizeMode="contain" /> : null}
            {idBackUrl ? <Image source={{ uri: idBackUrl }} style={styles.idPreview} resizeMode="contain" /> : null}
          </View>

          <Text style={styles.hint}>{t("identity.photosHint")}</Text>

          {pickingId ? <ActivityIndicator color={colors.secondary} /> : null}

          <Pressable
            style={styles.primaryButton}
            onPress={saveIdentity}
            disabled={savingId || !idNumber.trim() || !idFrontData || !idBackData}
          >
            <Text style={styles.primaryButtonText}>{savingId ? t("identity.saving") : t("identity.save")}</Text>
          </Pressable>
        </View>
      )}

      {mySeat && ownId?.saved && !meetingReady && (
        <View style={styles.meetingGate}>
          <Ionicons name="lock-closed" size={16} color={colors.onSurfaceVariant} />
          <Text style={styles.meetingGateText}>
            {t("meeting.notHeld")} — {t("meeting.requiredMsg")}
          </Text>
        </View>
      )}

      {canViewContract && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("contract.finalContractTitle")}</Text>
          <Text style={styles.hint}>{t("contract.readFullBeforeSign")}</Text>
          <Pressable style={styles.contractButton} onPress={() => setShowContract((v) => !v)} disabled={busy}>
            <Ionicons name={showContract ? "eye-off-outline" : "document-text-outline"} size={18} color={colors.onSecondary} />
            <Text style={styles.contractButtonText}>{showContract ? t("contract.hideText") : t("contract.showContractButton")}</Text>
          </Pressable>

          {showContract && (
            <>
              <View style={styles.contractActions}>
                  <Pressable
                    style={[styles.actionBtn, (!contractReady || busy) && styles.actionBtnDisabled]}
                    disabled={busy || !contractReady}
                    onPress={() => contractReady
                      ? handleShareContract(contractHtml, setBusy, (m) => notifyAlert(t("common.opFail", { action: t("contract.sharePdf") }), m), t)
                      : notifyContractMissing("contract.sharePdf")}
                  >
                    <Ionicons name="share-outline" size={15} color={colors.secondary} />
                    <Text style={styles.actionBtnText}>{busy ? t("contract.sharingPdf") : t("contract.sharePdf")}</Text>
                  </Pressable>
                  {!isWeb() && (
                    <Pressable
                      style={[styles.actionBtn, !contractReady && styles.actionBtnDisabled]}
                      disabled={!contractReady}
                      onPress={() => contractReady
                        ? printContractNative(contractHtml).catch((e) => notifyAlert(t("common.opFail", { action: t("contract.print") }), humanErrorMessage(e, t)))
                        : notifyContractMissing("contract.print")}
                    >
                      <Ionicons name="print-outline" size={15} color={colors.secondary} />
                      <Text style={styles.actionBtnText}>{t("contract.print")}</Text>
                    </Pressable>
                  )}
                  {!isWeb() && (
                    <Pressable
                      style={[styles.actionBtn, (!contractReady || busy) && styles.actionBtnDisabled]}
                      disabled={busy || !contractReady}
                      onPress={() => contractReady
                        ? handleDownloadContract(contractHtml, dealId, setBusy, notifyAlert, t)
                        : notifyContractMissing("contract.downloadPdf")}
                    >
                      <Ionicons name="download-outline" size={15} color={colors.secondary} />
                      <Text style={styles.actionBtnText}>{busy ? t("contract.sharingPdf") : t("contract.downloadPdf")}</Text>
                    </Pressable>
                  )}
                  {isWeb() && (
                    <>
                      <Pressable
                        style={[styles.actionBtn, !contractReady && styles.actionBtnDisabled]}
                        disabled={!contractReady}
                        onPress={() => contractReady ? copyContract(contractText) : notifyContractMissing("contract.copyText")}
                      >
                        <Ionicons name="copy-outline" size={15} color={colors.secondary} />
                        <Text style={styles.actionBtnText}>{t("contract.copyText")}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.actionBtn, !contractReady && styles.actionBtnDisabled]}
                        disabled={!contractReady}
                        onPress={() => contractReady ? printContract(contractHtml) : notifyContractMissing("contract.print")}
                      >
                        <Ionicons name="print-outline" size={15} color={colors.secondary} />
                        <Text style={styles.actionBtnText}>{t("contract.print")}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.actionBtn, !contractReady && styles.actionBtnDisabled]}
                        disabled={!contractReady}
                        onPress={() => contractReady ? downloadContractHtml(contractHtml) : notifyContractMissing("contract.downloadHtml")}
                      >
                        <Ionicons name="download-outline" size={15} color={colors.secondary} />
                        <Text style={styles.actionBtnText}>{t("contract.downloadHtml")}</Text>
                      </Pressable>
                    </>
                  )}
              </View>
              {contractReady ? (
                <Text selectable style={styles.contractText}>{contractText}</Text>
              ) : (
                <Text style={styles.hint}>{t("contract.snapshotMissing")}</Text>
              )}
              <Text style={styles.hint}>
                {t("contract.pdfHint")}
              </Text>
              {mySeat && !mySignature && !myAck && (
                <>
                  <Pressable style={styles.methodTab} onPress={() => setReadChecked((v) => !v)}>
                    <Ionicons name={readChecked ? "checkbox" : "square-outline"} size={20} color={colors.secondary} />
                    <Text style={styles.methodTabText}>{t("contract.readAckCheck")}</Text>
                  </Pressable>
                  <Pressable style={styles.primaryButton} onPress={acknowledgeRead} disabled={acking || !readChecked}>
                    <Text style={styles.primaryButtonText}>{acking ? t("contract.saving") : t("contract.readAckButton")}</Text>
                  </Pressable>
                </>
              )}
              {mySeat && myAck && !mySignature && (
                <Text style={styles.seatDone}>{t("contract.readAckDone")}</Text>
              )}
            </>
          )}
        </View>
      )}


      {mySeat && ownId?.saved && meetingReady && (mySignature || myAck) && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {t("contract.yourSignatureTitle", { role: t(ROLE_META[mySeat].labelKey) })}
          </Text>
          {mySignature ? (
            <>
              <Text style={styles.seatDone}>
                {t("contract.registeredMsg", {
                  signer: mySignature.signerLabel,
                  date: formatContractDate(mySignature.createdAt),
                })}
              </Text>
              <Text style={styles.hint}>{t("contract.signatureLocked")}</Text>
            </>
          ) : null}

          {!mySignature && (
          <>
          <View style={styles.methodTabs}>
            <Pressable style={[styles.methodTab, method === "drawing" && styles.methodTabActive]} onPress={() => setMethod("drawing")}>
              <Ionicons name="pencil-outline" size={16} color={method === "drawing" ? colors.onSecondary : colors.onSurfaceVariant} />
              <Text style={[styles.methodTabText, method === "drawing" && styles.methodTabTextActive]}>{t("contract.methodDrawing")}</Text>
            </Pressable>
            <Pressable style={[styles.methodTab, method === "typed" && styles.methodTabActive]} onPress={() => setMethod("typed")}>
              <Ionicons name="text-outline" size={16} color={method === "typed" ? colors.onSecondary : colors.onSurfaceVariant} />
              <Text style={[styles.methodTabText, method === "typed" && styles.methodTabTextActive]}>{t("contract.methodTyped")}</Text>
            </Pressable>
          </View>

          {method === "drawing" ? (
            <SignaturePad onChange={setDraftPath} />
          ) : (
            <View style={styles.typedBox}>
              <Ionicons name="text-outline" size={18} color={colors.secondary} />
              <Text style={styles.typedHelp}>{t("contract.typedHelp")}</Text>
            </View>
          )}

          <Text style={styles.fieldLabel}>
            {method === "drawing" ? t("contract.fieldLabelDrawing") : t("contract.fieldLabelTyped")} *
          </Text>
          <TextInput
            style={styles.input}
            value={labelText}
            onChangeText={setLabelText}
            placeholder={t("contract.namePlaceholder")}
            placeholderTextColor={colors.onSurfaceVariant}
            textAlign={isArabic ? "right" : "left"}
          />

          {formMessage ? <Text style={styles.formMessage}>{formMessage}</Text> : null}

          <Pressable
            style={styles.primaryButton}
            onPress={saveSignature}
            disabled={busy || (method === "drawing" && !draftPath.trim()) || !labelText.trim()}
          >
            <Text style={styles.primaryButtonText}>
              {busy ? t("contract.saving") : t("contract.signNow")}
            </Text>
          </Pressable>
          <Text style={styles.hint}>{t("contract.selfSignatureHint")}</Text>
          </>
          )}
        </View>
      )}

      <Pressable style={styles.ghostButton} onPress={() => router.back()}>
        <Text style={styles.ghostButtonText}>{t("deal.backToDeal")}</Text>
      </Pressable>
    </ScrollView>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, gap: spacing.md, paddingBottom: spacing.xl },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background, gap: spacing.sm, padding: spacing.lg },
  centerText: { color: colors.onSurfaceVariant, textAlign: "center", fontSize: typography.bodyMd.fontSize },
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
  cardTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  row: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "center" },
  rowLabel: { fontSize: 13, color: colors.onSurfaceVariant },
  rowValue: { flex: 1, textAlign: isArabic ? "right" : "left", fontWeight: "600", color: colors.onSurface, fontSize: 13, paddingRight: spacing.sm },
  seatRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xs },
  seatLabel: { fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  seatDone: { fontSize: 12, color: colors.secondary, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  seatPending: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  meetingGate: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  meetingGateText: { flex: 1, color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
  seatIdentity: { fontSize: 11, color: colors.secondary, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  seatIdentityWarn: { color: colors.onSurfaceVariant },
  idPreviews: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  idPreview: {
    width: 92,
    height: 60,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerHighest,
  },
  miniSig: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.sm,
    padding: 2,
    backgroundColor: "#FFFFFF",
  },
  editButton: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  editButtonText: { color: colors.secondary, fontWeight: "600", fontSize: 12 },
  methodTabs: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, marginTop: spacing.xs },
  methodTab: {
    flex: 1,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
  },
  methodTabActive: { backgroundColor: colors.secondary, borderColor: colors.secondary },
  methodTabText: { color: colors.onSurfaceVariant, fontWeight: "600", fontSize: 13 },
  methodTabTextActive: { color: colors.onSecondary },
  typedBox: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  typedHelp: { flex: 1, fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  fieldLabel: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: spacing.xs },
  input: {
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.onSurface,
    fontSize: typography.bodyMd.fontSize,
  },
  primaryButton: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
    marginTop: spacing.xs,
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  contractButton: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  contractButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  contractActions: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.sm },
  actionBtn: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  actionBtnText: { color: colors.secondary, fontWeight: "600", fontSize: 12 },
  actionBtnDisabled: { opacity: 0.45 },
  contractText: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    color: colors.onSurface,
    fontSize: 13,
    lineHeight: 22,
    textAlign: isArabic ? "right" : "left",
  },
  formMessage: { color: colors.error, fontSize: 13, textAlign: isArabic ? "right" : "left" },
  ghostButton: {
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  ghostButtonText: { color: colors.onSurface, fontWeight: "600", fontSize: typography.bodyMd.fontSize },
  hint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left" },
  });
}