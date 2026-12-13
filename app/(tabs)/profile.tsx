import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ForwardChevron } from "../../src/components/ui";
import { View, Text, ScrollView, StyleSheet, Pressable, Switch, TextInput, Image } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getDataService } from "../../src/lib/dataService";
import { signOut, deleteAccount, getCurrentSession, onAuthStateChange } from "../../src/lib/authService";
import { confirmAndRun, notifyAlert } from "../../src/lib/dialogs";
import type { Profile, Office, OfficeRegistration, LawyerVerification, BankAccountLite } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { humanErrorMessage } from "../../src/components/humanError";

const ACCOUNT_TYPES: { value: Profile["accountType"]; labelKey: string }[] = [
  { value: "individual", labelKey: "profile.type.individual" },
  { value: "office", labelKey: "type.office" },
  { value: "company", labelKey: "profile.type.company" },
];

export default function ProfileScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [agreed, setAgreed] = useState<boolean | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [office, setOffice] = useState<Office | null>(null);
  const [togglingLawyer, setTogglingLawyer] = useState(false);
  const [savingAccountType, setSavingAccountType] = useState(false);
  const [registration, setRegistration] = useState<OfficeRegistration | null>(null);
  const [regLoading, setRegLoading] = useState(false);
  const [regBusinessName, setRegBusinessName] = useState("");
  const [regCommercialRegNo, setRegCommercialRegNo] = useState("");
  const [regTaxCardNo, setRegTaxCardNo] = useState("");
  const [lawyerVerification, setLawyerVerification] = useState<LawyerVerification | null>(null);
  const [pickingAvatar, setPickingAvatar] = useState(false);
  const [verificationLoading, setVerificationLoading] = useState(false);
  const [editingOffice, setEditingOffice] = useState(false);
  const [officeDescription, setOfficeDescription] = useState("");
  const [officeAddress, setOfficeAddress] = useState("");
  const [officeCity, setOfficeCity] = useState("");
  const [officePhone, setOfficePhone] = useState("");
  const [officeDirector, setOfficeDirector] = useState("");
  const [savingOffice, setSavingOffice] = useState(false);
  // رقم واتساب المعلن — المصدر الوحيد الذي يقرأه fn_staff_contact_phone، فلو
  // خاطئ أو غير موجود عادت رسالة «لا يوجد رقم» لكادر الواتساب عند-pressed.
  const [editingWhatsapp, setEditingWhatsapp] = useState(false);
  const [whatsappDraft, setWhatsappDraft] = useState("");
  const [savingWhatsapp, setSavingWhatsapp] = useState(false);
  // رابط لوحة محادثات واتساب يظهر فقط لمن يملك خدمة 'whatsapp' (نفس بوابة
  // الخادم fn_staff_has_service)؛ امتلاك أي دور كادر فقط لا يكفي.
  const [canWhatsapp, setCanWhatsapp] = useState(false);
  const [uploadingOfficeImage, setUploadingOfficeImage] = useState<"logo" | "cover" | null>(null);
  const [bankAccounts, setBankAccounts] = useState<BankAccountLite[]>([]);
  const [bankError, setBankError] = useState(false);
  const [bankForm, setBankForm] = useState({ account: "", iban: "", bankName: "", holder: "" });
  const [savingBank, setSavingBank] = useState(false);
  // الجلسة الحقيقية (لا isSupabaseConfigured): زائر في بناء مهيأ لا يرى خروج/حذف.
  const [hasRealSession, setHasRealSession] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileFailed, setProfileFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [headerImageFailed, setHeaderImageFailed] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);

  // فشل جلب الحسابات البنكية كان يُترجَم إلى «لا يوجد حساب» — نميّز الفشل
  // عن الفراغ، ونوفّر إعادة محاولة.
  const loadBanks = useCallback(() => {
    getDataService()
      .myBankLast4()
      .then((list) => {
        setBankAccounts(list);
        setBankError(false);
      })
      .catch(() => setBankError(true));
  }, []);

  useEffect(() => {
    getCurrentSession().then((sess) => setHasRealSession(Boolean(sess?.user?.id))).catch(() => setHasRealSession(false));
    return onAuthStateChange((userId) => {
      setHasRealSession(Boolean(userId));
      if (!userId) { setProfile(null); setOffice(null); setRegistration(null); setBankAccounts([]); setCanWhatsapp(false); }
    });
  }, []);

  useEffect(() => {
    const svc = getDataService();
    svc.hasAcceptedCircumventionAgreement(svc.currentUserId).then(setAgreed).catch(() => {});
    // كانت الشاشة تعرض اسمًا ثابتًا "مستخدم عقاري" دومًا، حتى مع Supabase
    // حقيقي — لم تكن تقرأ جدول profiles إطلاقًا. أُصلح هنا.
    setProfileLoading(true);
    svc.getProfile(svc.currentUserId)
      .then((prof) => { setProfile(prof); setProfileFailed(!prof); })
      .catch(() => { setProfile(null); setProfileFailed(true); })
      .finally(() => setProfileLoading(false));
    svc.myStaffServices().then((s) => setCanWhatsapp(s.includes("whatsapp"))).catch(() => {});
    // طلب "اعتماد صفة المحامي" — مفتاح التفعيل الوحيد لصفة المحامي بعد إغلاق
    // التصريح الذاتي (fn_guard_profile_lawyer_claim يرفض التفعيل بلا اعتماد).
    setVerificationLoading(true);
    svc
      .getOwnLawyerVerification(svc.currentUserId)
      .then(setLawyerVerification)
      .catch(() => setLawyerVerification(null))
      .finally(() => setVerificationLoading(false));
    svc
      .getOfficeByOwner(svc.currentUserId)
      .then((found) => {
        setOffice(found);
        if (found) {
          setRegLoading(true);
          return svc.getOwnOfficeRegistration(found.id).then((reg) => {
            setRegistration(reg);
            setRegLoading(false);
          });
        }
        setRegLoading(false);
      })
      .catch(() => setRegLoading(false));
    loadBanks();
  }, [loadBanks, reloadKey]);

  useEffect(() => { setHeaderImageFailed(false); }, [office?.logoUrl, profile?.avatarUrl]);
  useEffect(() => { setCoverFailed(false); }, [office?.coverUrl]);
  const isAdminUser = Boolean(profile?.isAdmin);
  const officePremiumActive =
    isAdminUser ||
    (Boolean(office?.isPremium) &&
      Boolean(office?.premiumUntil && new Date(office.premiumUntil).getTime() >= Date.now()));

  const toggleLawyer = async (value: boolean) => {
    setTogglingLawyer(true);
    try {
      const svc = getDataService();
      const updated = await svc.setIsLawyer(svc.currentUserId, value);
      setProfile(updated);
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("profile.lawyerStatusToggle") }), humanErrorMessage(e, t, t("profile.updateLawyerFail")));
    } finally {
      setTogglingLawyer(false);
    }
  };

  const changeAccountType = async (type: NonNullable<Profile["accountType"]>) => {
    if (!profile || profile.accountType === type || savingAccountType) return;
    setSavingAccountType(true);
    try {
      const svc = getDataService();
      const updated = await svc.setAccountType(svc.currentUserId, type);
      setProfile(updated);
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("profile.accountTypeLabel") }), humanErrorMessage(e, t, t("profile.accountTypeFail")));
    } finally {
      setSavingAccountType(false);
    }
  };

  const submitRegistration = async () => {
    if (!office) return;
    if (!regBusinessName.trim() || !regCommercialRegNo.trim()) {
      notifyAlert(t("profile.error"), t("profile.regBusinessPlaceholder"));
      return;
    }
    setRegLoading(true);
    try {
      const svc = getDataService();
      const reg = await svc.requestOfficeRegistration({
        ownerId: svc.currentUserId,
        officeId: office.id,
        businessName: regBusinessName,
        commercialRegNo: regCommercialRegNo,
        taxCardNo: regTaxCardNo || null,
      });
      setRegistration(reg);
      setRegBusinessName("");
      setRegCommercialRegNo("");
      setRegTaxCardNo("");
      notifyAlert(t("common.opDone", { action: t("profile.submitRegButton") }), t("profile.regSubmittedMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("profile.submitRegButton") }), humanErrorMessage(e, t, t("profile.regSubmitFail")));
    } finally {
      setRegLoading(false);
    }
  };

  const resubmitRegistration = async () => {
    if (!registration) return;
    setRegLoading(true);
    try {
      const svc = getDataService();
      const reopened = await svc.resubmitOfficeRegistration(
        registration.id,
        regBusinessName || regCommercialRegNo || regTaxCardNo
          ? {
              businessName: regBusinessName || undefined,
              commercialRegNo: regCommercialRegNo || undefined,
              taxCardNo: regTaxCardNo || null,
            }
          : undefined
      );
      setRegistration(reopened);
      notifyAlert(t("common.opDone", { action: t("profile.resubmitButton") }), t("profile.regResubmittedMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("profile.resubmitButton") }), humanErrorMessage(e, t, t("profile.regResubmitFail")));
    } finally {
      setRegLoading(false);
    }
  };

  const pickAvatar = async () => {
    if (!profile) return;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notifyAlert(t("profile.permissionTitle"), t("profile.permissionAvatarMsg"));
      return;
    }
    setPickingAvatar(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.4,
        base64: true,
      });
      if (result.canceled) return;
      const svc = getDataService();
      const updated = await svc.uploadProfileAvatar(svc.currentUserId, result.assets[0].uri);
      setProfile(updated);
      notifyAlert(t("common.opDone", { action: t("profile.changeAvatar") }), t("profile.avatarUpdated"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("profile.changeAvatar") }), humanErrorMessage(e, t, t("profile.uploadImageFail")));
    } finally {
      setPickingAvatar(false);
    }
  };

  const handleSignOut = () => {
    confirmAndRun(t("drawer.signOut"), t("profile.signOutConfirm"), t("drawer.signOut"), async () => {
      try {
        await signOut();
        // app/_layout.tsx يلتقط تغيّر الجلسة تلقائيًا (onAuthStateChange)
        // وينقل المستخدم لشاشة الدخول — لا حاجة لتنقّل يدوي هنا.
      } catch (e: any) {
        notifyAlert(t("common.opFail", { action: t("drawer.signOut") }), humanErrorMessage(e, t, t("profile.tryAgain")));
      }
    });
  };

  const handleDeleteAccount = () => {
    confirmAndRun(
      t("profile.deleteAccount"),
      t("profile.deleteAccountMsg"),
      t("profile.deleteAccount"),
      async () => {
        try {
          await deleteAccount();
          // fn_delete_account حذف الحساب خادميًا، ثم signOut يُنهي الجلسة
          // المحلية ويُعيد البوابة لشاشة الدخول.
        } catch (e: any) {
          notifyAlert(t("common.opFail", { action: t("profile.deleteAccount") }), humanErrorMessage(e, t, t("profile.tryAgain")));
        }
      }
    );
  };

  const openWhatsappEditor = () => {
    setWhatsappDraft(profile?.phone ?? "");
    setEditingWhatsapp(true);
  };

  const saveWhatsapp = async () => {
    const svc = getDataService();
    setSavingWhatsapp(true);
    try {
      const updated = await svc.setMyWhatsapp(whatsappDraft);
      setProfile(updated);
      setEditingWhatsapp(false);
      notifyAlert(t("common.opDone", { action: t("profile.whatsappLabel") }), t("profile.whatsappSaved"));
    } catch (e) {
      notifyAlert(
        t("common.opFail", { action: t("profile.whatsappLabel") }),
        humanErrorMessage(e, t, t("profile.tryAgain"))
      );
    } finally {
      setSavingWhatsapp(false);
    }
  };

  const openOfficeManager = () => {
    if (!office) return;
    setOfficeDescription(office.description);
    setOfficeAddress(office.address);
    setOfficeCity(office.city);
    setOfficePhone(office.phone ?? "");
    setOfficeDirector(office.directorName ?? "");
    setEditingOffice(true);
  };

  const saveOffice = async () => {
    if (!office) return;
    setSavingOffice(true);
    try {
      const updated = await getDataService().updateOffice(office.id, {
        description: officeDescription,
        address: officeAddress,
        city: officeCity,
        phone: officePhone.trim() || null,
        directorName: officeDirector.trim() || undefined,
      });
      setOffice(updated);
      setEditingOffice(false);
      notifyAlert(t("common.opDone", { action: t("profile.saveOfficeButton") }), t("profile.officeSaved"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("profile.saveOfficeButton") }), humanErrorMessage(e, t, t("profile.saveOfficeFail")));
    } finally {
      setSavingOffice(false);
    }
  };

  const saveMyBank = async () => {
    const { account, iban, bankName, holder } = bankForm;
    if (!account.trim() || !bankName.trim() || !holder.trim()) {
      notifyAlert(t("profile.error"), t("pays.bankRequired"));
      return;
    }
    setSavingBank(true);
    try {
      await getDataService().saveBankAccount({
        account: account.trim(),
        iban: iban.trim() || null,
        bankName: bankName.trim(),
        holder: holder.trim(),
      });
      setBankAccounts(await getDataService().myBankLast4().catch(() => [] as BankAccountLite[]));
      setBankForm({ account: "", iban: "", bankName: "", holder: "" });
      notifyAlert(t("profile.bankSavedTitle"), t("profile.bankSavedMsg"));
    } catch (e) {
      notifyAlert(t("profile.error"), humanErrorMessage(e, t, t("profile.bankSaveFail")));
    } finally {
      setSavingBank(false);
    }
  };

  const pickOfficeImage = async (kind: "logo" | "cover") => {
    if (!office) return;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notifyAlert(t("profile.permissionTitle"), t("profile.permissionOfficeMsg"));
      return;
    }
    setUploadingOfficeImage(kind);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: kind === "logo" ? [1, 1] : [16, 9],
        quality: 0.5,
        base64: true,
      });
      if (result.canceled) return;
      const updated = await getDataService().uploadOfficeImage(office.id, result.assets[0].uri, kind);
      setOffice(updated);
      notifyAlert(t("common.opDone", { action: kind === "logo" ? t("profile.officeLogoButton") : t("profile.officeCoverButton") }), kind === "logo" ? t("profile.officeLogoUpdated") : t("profile.officeCoverUpdated"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: kind === "logo" ? t("profile.officeLogoButton") : t("profile.officeCoverButton") }), humanErrorMessage(e, t, t("profile.uploadImageFail")));
    } finally {
      setUploadingOfficeImage(null);
    }
  };

  const showRegistrationForm = profile?.accountType === "office" || profile?.accountType === "company";

  const renderLawyerRow = () => {
    // الموثَّق (approval قائمة): المفتاح يعمل لإيقاف/إعادة تفعيل الصفة — إعادة
    // التفعيل ممكنة فقط ما دام قرار الاعتماد قائمًا (القاعدة ترفض أي تفعيل ذاتي
    // بدونه، fn_guard_profile_lawyer_claim)، والتحوّل من غير الموثَّق إلى الموثَّق
    // لا يكون إلا عبر طلب اعتماد يراجعه مدير المنصة.
    if (profile?.isLawyer || lawyerVerification?.status === "approved") {
      return (
        <View style={[styles.row, { borderBottomWidth: 0 }]}>
          <Switch
            value={Boolean(profile?.isLawyer)}
            onValueChange={toggleLawyer}
            disabled={togglingLawyer || !profile}
          />
          <View style={styles.rowLabelGroup}>
            <Text style={styles.rowLabel}>
              {lawyerVerification?.kind === "firm"
                ? t("profile.verifiedLawFirm", {
                    name: lawyerVerification.firmName ?? "",
                    license: lawyerVerification.licenseNumber ?? "",
                  })
                : lawyerVerification?.barNumber
                  ? t("profile.verifiedLawyerBar", { bar: lawyerVerification.barNumber })
                  : t("profile.verifiedLawyer")}
            </Text>
            <Ionicons name="briefcase-outline" size={18} color={colors.secondary} />
          </View>
        </View>
      );
    }
    if (verificationLoading) {
      return (
        <Pressable style={[styles.row, { borderBottomWidth: 0 }]} onPress={() => router.push("/lawyer/apply")}>
          <View style={styles.rowLabelGroup}>
            <Text style={styles.rowLabel}>{t("profile.lawyerApply")}</Text>
            <Ionicons name="briefcase-outline" size={18} color={colors.onSurfaceVariant} />
          </View>
          <Text style={styles.rowValue}>{t("profile.notSubmitted")}</Text>
        </Pressable>
      );
    }
    if (lawyerVerification?.status === "pending") {
      return (
        <Pressable style={[styles.row, { borderBottomWidth: 0 }]} onPress={() => router.push("/lawyer/apply")}>
          <View style={styles.rowLabelGroup}>
            <Text style={styles.rowLabel}>{t("profile.lawyerApprovalRequest")}</Text>
            <Ionicons name="document-text-outline" size={18} color={colors.onSurfaceVariant} />
          </View>
          <Text style={styles.rowValue}>{t("profile.adminReviewPending")}</Text>
        </Pressable>
      );
    }
    if (lawyerVerification?.status === "rejected") {
      return (
        <Pressable style={[styles.row, { borderBottomWidth: 0 }]} onPress={() => router.push("/lawyer/apply")}>
          <View style={styles.rowLabelGroup}>
            <Text style={styles.rowLabel}>{t("profile.lawyerResubmit")}</Text>
            <Ionicons name="alert-circle-outline" size={18} color={colors.error} />
          </View>
          <Text style={styles.rowValue}>{t("profile.rejected")}</Text>
        </Pressable>
      );
    }
    return (
      <Pressable style={[styles.row, { borderBottomWidth: 0 }]} onPress={() => router.push("/lawyer/apply")}>
        <View style={styles.rowLabelGroup}>
          <Text style={styles.rowLabel}>{t("profile.lawyerApply")}</Text>
          <Ionicons name="briefcase-outline" size={18} color={colors.onSurfaceVariant} />
        </View>
        <Text style={styles.rowValue}>{t("profile.notSubmitted")}</Text>
      </Pressable>
    );
  };

  const Row = ({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) => (
    <View style={styles.row}>
      <Text style={styles.rowValue}>{value}</Text>
      <View style={styles.rowLabelGroup}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Ionicons name={icon} size={18} color={colors.onSurfaceVariant} />
      </View>
    </View>
  );

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.header}>{t("tabs.profile")}</Text>

      {profileLoading && !profile ? (
        <Text style={styles.hint}>{t("common.loading")}</Text>
      ) : profileFailed && !profile ? (
        <View style={styles.card}>
          <Text style={styles.hint}>{t("common.loadError")}</Text>
          <Pressable style={styles.retryButton} onPress={() => setReloadKey((k) => k + 1)} accessibilityRole="button" accessibilityLabel={t("common.retry")}>
            <Text style={styles.retryButtonText}>{t("common.retry")}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* غلاف وشعار المكتب/الشركة (offices.cover_url/logo_url) في رأس الحساب كما
          كانا يظهران؛ الرأس كان يقرأ profiles.avatar_url فقط فاختفيا لمن صورته
          على حساب الشركة لا على ملفه الشخصي. */}
      {office?.coverUrl && !coverFailed ? (
        <Image source={{ uri: office.coverUrl }} style={styles.coverBanner} resizeMode="cover" onError={() => setCoverFailed(true)} />
      ) : null}
      <Pressable
          style={[styles.avatarBlock, office?.coverUrl && !coverFailed ? styles.avatarBlockOnCover : null]}
          onPress={pickAvatar}
          disabled={pickingAvatar || !profile}
          accessibilityRole="button"
          accessibilityLabel={t("profile.changeAvatar")}
        >
          {(office?.logoUrl || profile?.avatarUrl) && !headerImageFailed ? (
            <Image source={{ uri: (office?.logoUrl || profile?.avatarUrl) as string }} style={[styles.avatar, styles.avatarRing]} onError={() => setHeaderImageFailed(true)} />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Ionicons name={office ? "business-outline" : "person-outline"} size={36} color={colors.onSurfaceVariant} />
            </View>
          )}
          <Text style={styles.name}>{office?.name || profile?.fullName || t("drawer.defaultName")}</Text>
          {office?.name && profile?.fullName && office.name !== profile.fullName ? (
            <Text style={styles.subName}>{profile.fullName}</Text>
          ) : null}
          <View style={styles.avatarEditBadge}>
            {pickingAvatar ? (
              <Text style={styles.avatarEditText}>{t("profile.uploadingImage")}</Text>
            ) : (
              <>
                <Ionicons name="camera-outline" size={13} color={colors.primary} />
                <Text style={styles.avatarEditText}>{t("profile.changeAvatar")}</Text>
              </>
            )}
          </View>
        </Pressable>

      <View style={styles.card}>
        <View style={[styles.row, { borderBottomWidth: 0 }]}>
          <View style={styles.rowLabelGroup}>
            <Text style={styles.rowLabel}>{t("profile.accountTypeLabel")}</Text>
            <Ionicons name="business-outline" size={18} color={colors.onSurfaceVariant} />
          </View>
          <View style={styles.typeChips}>
            {ACCOUNT_TYPES.map((acct) => {
              const active = profile?.accountType === acct.value;
              return (
                <Pressable
                  key={acct.value}
                  onPress={() => changeAccountType(acct.value!)}
                  disabled={savingAccountType}
                  style={[styles.typeChip, active && styles.typeChipActive]}
                >
                  <Text style={[styles.typeChipText, active && styles.typeChipTextActive]}>{t(acct.labelKey)}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <Row icon="shield-checkmark-outline" label={t("profile.protectionClauseStatus")} value={agreed ? t("profile.signed") : t("profile.notSigned")} />
        { profile?.isLicensedBroker
          ? <Row
              icon="document-text-outline"
              label={t("profile.brokerLicense")}
              value={profile?.brokerVerifiedAt ? t("profile.registered") : t("profile.adminReviewPending")}
            />
          : <Row icon="document-text-outline" label={t("profile.brokerLicense")} value={t("profile.notRegistered")} />}
        {renderLawyerRow()}
      </View>

      <View style={styles.card}>
        <View style={[styles.row, { borderBottomWidth: 0 }]}>
          <View style={styles.rowLabelGroup}>
            <Text style={styles.rowLabel}>{t("profile.trustDetails")}</Text>
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.onSurfaceVariant} />
          </View>
        </View>
        {buildTrustItems({ profile, office }).map((item) => (
          <View key={item.labelKey} style={styles.trustItem}>
            <View style={styles.rowLabelGroup}>
              <Ionicons
                name={item.earned ? "checkmark-circle" : "ellipse-outline"}
                size={16}
                color={item.earned ? colors.secondary : colors.surfaceContainerHighest}
              />
              <Text style={[styles.trustItemLabel, item.earned && styles.trustItemEarned]}>{t(item.labelKey)}</Text>
            </View>
          </View>
        ))}
        <Text style={styles.hint}>{t("profile.trustHint")}</Text>
      </View>

      <View style={styles.card}>
        <View style={[styles.row, { borderBottomWidth: 0 }]}>
          <View style={styles.rowLabelGroup}>
            <Text style={styles.rowLabel}>{t("profile.bankSectionTitle")}</Text>
            <Ionicons name="card-outline" size={18} color={colors.onSurfaceVariant} />
          </View>
        </View>
        <Text style={styles.hint}>{t("profile.bankSectionHint")}</Text>
        {bankError && bankAccounts.length === 0 ? (
          <>
            <Text style={styles.hint}>{t("mylistings.genericError")}</Text>
            <Pressable style={styles.retryButton} onPress={loadBanks}>
              <Text style={styles.retryButtonText}>{t("profile.tryAgain")}</Text>
            </Pressable>
          </>
        ) : bankAccounts.length === 0 ? (
          <Text style={styles.hint}>{t("pays.bankNoAccount")}</Text>
        ) : (
          bankAccounts.map((b, i) => (
            <View key={`${b.bankName}-${b.last4}-${i}`} style={styles.regStatus}>
              <Text style={styles.officeInfoLine}>
                {b.bankName} · {b.accountHolder} · …{b.last4}
                {b.isVerified ? ` (${t("pays.bankVerified")})` : ""}
              </Text>
            </View>
          ))
        )}
        <TextInput
          style={styles.input}
          placeholder={t("pays.bankAccountField")}
          accessibilityLabel={t("pays.bankAccountField")}
          placeholderTextColor={colors.onSurfaceVariant}
          value={bankForm.account}
          onChangeText={(v) => setBankForm((p) => ({ ...p, account: v }))}
        />
        <TextInput
          style={styles.input}
          placeholder={t("pays.bankIbanField")}
          accessibilityLabel={t("pays.bankIbanField")}
          placeholderTextColor={colors.onSurfaceVariant}
          value={bankForm.iban}
          onChangeText={(v) => setBankForm((p) => ({ ...p, iban: v }))}
        />
        <TextInput
          style={styles.input}
          placeholder={t("pays.bankNameField")}
          accessibilityLabel={t("pays.bankNameField")}
          placeholderTextColor={colors.onSurfaceVariant}
          value={bankForm.bankName}
          onChangeText={(v) => setBankForm((p) => ({ ...p, bankName: v }))}
        />
        <TextInput
          style={styles.input}
          placeholder={t("pays.bankHolderField")}
          accessibilityLabel={t("pays.bankHolderField")}
          placeholderTextColor={colors.onSurfaceVariant}
          value={bankForm.holder}
          onChangeText={(v) => setBankForm((p) => ({ ...p, holder: v }))}
        />
        <Pressable style={styles.primaryButton} onPress={saveMyBank} disabled={savingBank}>
          <Text style={styles.primaryButtonText}>{savingBank ? "…" : t("pays.bankSaveButton")}</Text>
        </Pressable>
      </View>

      {/* رقم واتساب المعلن — تعديل ذاتي؛ لا يستطيع أحد سوا المالك تعديله
          (profiles_update_own)، ولا يقرؤه إلا الخادم لكادر واتساب مقابل إعلان. */}
      <View style={styles.card}>
        <View style={[styles.row, { borderBottomWidth: 0 }]}>
          <View style={styles.rowLabelGroup}>
            <Text style={styles.rowLabel}>{t("profile.whatsappLabel")}</Text>
            <Ionicons name="logo-whatsapp" size={18} color={colors.onSurfaceVariant} />
          </View>
          {!editingWhatsapp ? (
            <Pressable onPress={openWhatsappEditor} style={styles.editOfficeButton}>
              <Ionicons name="create-outline" size={14} color={colors.secondary} />
              <Text style={styles.editOfficeText}>{t("profile.edit")}</Text>
            </Pressable>
          ) : null}
        </View>

        {editingWhatsapp ? (
          <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
            <TextInput
              value={whatsappDraft}
              onChangeText={setWhatsappDraft}
              style={styles.input}
              keyboardType="phone-pad"
              placeholder="+000 000 0000"
              placeholderTextColor={colors.outline}
            />
            <View style={[styles.row, { borderBottomWidth: 0, gap: spacing.sm }]}>
              <Pressable style={styles.primaryButton} onPress={saveWhatsapp} disabled={savingWhatsapp}>
                <Text style={styles.primaryButtonText}>
                  {savingWhatsapp ? "…" : t("profile.saveOfficeButton")}
                </Text>
              </Pressable>
              <Pressable
                style={styles.editOfficeButton}
                onPress={() => {
                  setEditingWhatsapp(false);
                  setWhatsappDraft("");
                }}
              >
                <Text style={styles.editOfficeText}>{t("common.back")}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <>
            <Text style={styles.officeInfoLine} numberOfLines={1}>
              {profile?.phone || t("profile.whatsappNotSet")}
            </Text>
            <Text style={styles.officeInfoLine}>{t("profile.whatsappHint")}</Text>
          </>
        )}
      </View>

      {office && (
        <View style={styles.card}>
          <View style={[styles.row, { borderBottomWidth: 0 }]}>
            <View style={styles.rowLabelGroup}>
              <Text style={styles.rowLabel}>{t("profile.officeDataLabel")}</Text>
              <Ionicons name="business-outline" size={18} color={colors.onSurfaceVariant} />
            </View>
            {!editingOffice ? (
              <Pressable onPress={openOfficeManager} style={styles.editOfficeButton}>
                <Ionicons name="create-outline" size={14} color={colors.secondary} />
                <Text style={styles.editOfficeText}>{t("profile.edit")}</Text>
              </Pressable>
            ) : null}
          </View>

          {!editingOffice ? (
            <View style={styles.officeInfo}>
              <Text style={styles.officeInfoLine} numberOfLines={1}>
                {[office.city, office.address].filter(Boolean).join("، ") || t("profile.addressNotSet")}
              </Text>
              {office.phone ? (
                <Text style={styles.officeInfoLine} numberOfLines={1}>
                  {office.phone}
                </Text>
              ) : null}
              {office.directorName ? (
                <Text style={styles.officeInfoLine} numberOfLines={1}>
                  {t("profile.execDirectorLabel", { name: office.directorName })}
                </Text>
              ) : null}
              {office.logoUrl || office.coverUrl ? (
                <View style={styles.officeThumbs}>
                  {office.logoUrl ? (
                    <Image source={{ uri: office.logoUrl }} style={styles.officeThumbLogo} />
                  ) : null}
                  {office.coverUrl ? (
                    <Image source={{ uri: office.coverUrl }} style={styles.officeThumbCover} />
                  ) : null}
                </View>
              ) : null}
              <View style={styles.officeImageActions}>
                <Pressable
                  style={styles.officeImageButton}
                  onPress={() => pickOfficeImage("logo")}
                  disabled={!!uploadingOfficeImage}
                >
                  <Ionicons name="image-outline" size={15} color={colors.secondary} />
                  <Text style={styles.officeImageText}>
                    {uploadingOfficeImage === "logo"
                      ? t("profile.uploading")
                      : office.logoUrl
                        ? t("profile.changeLogo")
                        : t("profile.uploadLogo")}
                  </Text>
                </Pressable>
                {officePremiumActive ? (
                  <Pressable
                    style={styles.officeImageButton}
                    onPress={() => pickOfficeImage("cover")}
                    disabled={!!uploadingOfficeImage}
                  >
                    <Ionicons name="image-outline" size={15} color={colors.secondary} />
                    <Text style={styles.officeImageText}>
                      {uploadingOfficeImage === "cover"
                        ? t("profile.uploading")
                        : office.coverUrl
                          ? t("profile.changeCover")
                          : t("profile.uploadCover")}
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.officeImageButtonLocked}>
                    <Ionicons name="lock-closed" size={15} color={colors.onSurfaceVariant} />
                    <Text style={styles.officeImageText}>{t("profile.coverPremiumOnly")}</Text>
                  </View>
                )}
              </View>
            </View>
          ) : (
            <View>
              <TextInput
                style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]}
                placeholder={t("profile.officeDescPlaceholder")}
          accessibilityLabel={t("profile.officeDescPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={officeDescription}
                onChangeText={setOfficeDescription}
                multiline
              />
              <TextInput
                style={styles.input}
                placeholder={t("profile.officeAddressPlaceholder")}
          accessibilityLabel={t("profile.officeAddressPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={officeAddress}
                onChangeText={setOfficeAddress}
              />
              <TextInput
                style={styles.input}
                placeholder={t("profile.officeCityPlaceholder")}
          accessibilityLabel={t("profile.officeCityPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={officeCity}
                onChangeText={setOfficeCity}
              />
              <TextInput
                style={styles.input}
                placeholder={t("profile.officePhonePlaceholder")}
          accessibilityLabel={t("profile.officePhonePlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={officePhone}
                onChangeText={setOfficePhone}
                keyboardType="phone-pad"
              />
              <TextInput
                style={styles.input}
                placeholder={t("profile.officeDirectorPlaceholder")}
          accessibilityLabel={t("profile.officeDirectorPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={officeDirector}
                onChangeText={setOfficeDirector}
              />
              <View style={styles.officeImageActions}>
                <Pressable
                  style={styles.officeImageButton}
                  onPress={() => pickOfficeImage("logo")}
                  disabled={!!uploadingOfficeImage}
                >
                  <Ionicons name="image-outline" size={15} color={colors.secondary} />
                  <Text style={styles.officeImageText}>
                    {uploadingOfficeImage === "logo"
                      ? t("profile.uploading")
                      : office.logoUrl
                        ? t("profile.changeLogo")
                        : t("profile.uploadLogo")}
                  </Text>
                </Pressable>
                {officePremiumActive ? (
                  <Pressable
                    style={styles.officeImageButton}
                    onPress={() => pickOfficeImage("cover")}
                    disabled={!!uploadingOfficeImage}
                  >
                    <Ionicons name="image-outline" size={15} color={colors.secondary} />
                    <Text style={styles.officeImageText}>
                      {uploadingOfficeImage === "cover"
                        ? t("profile.uploading")
                        : office.coverUrl
                          ? t("profile.changeCover")
                          : t("profile.uploadCover")}
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.officeImageButtonLocked}>
                    <Ionicons name="lock-closed" size={15} color={colors.onSurfaceVariant} />
                    <Text style={styles.officeImageText}>{t("profile.coverPremiumOnly")}</Text>
                  </View>
                )}
              </View>
              <Pressable style={styles.primaryButton} onPress={saveOffice} disabled={savingOffice}>
                <Text style={styles.primaryButtonText}>
                  {savingOffice ? t("profile.saving") : t("profile.saveOfficeButton")}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {showRegistrationForm && (
        <View style={styles.card}>
          <View style={[styles.row, { borderBottomWidth: 0 }]}>
            <View style={styles.rowLabelGroup}>
              <Text style={styles.rowLabel}>{t("profile.officeRegistrationTitle")}</Text>
              <Ionicons name="ribbon-outline" size={18} color={colors.onSurfaceVariant} />
            </View>
          </View>
          {!office ? (
            <Text style={styles.hint}>{t("profile.createOfficeFirstHint")}</Text>
          ) : registration && registration.status !== "pending" ? (
            <View style={styles.regStatus}>
              <Text style={styles.regStatusText}>
                {t("profile.statusLabel")}: {registration.status === "approved" ? t("profile.statusApproved") : t("profile.statusRejected")}
              </Text>
              <Text style={styles.hint}>{t("profile.approvalHint")}</Text>
              {registration.adminNotes ? (
                <Text style={styles.hint}>{t("profile.adminNotes", { notes: registration.adminNotes })}</Text>
              ) : null}
              {registration.status === "rejected" && (
                <>
                  <TextInput
                    style={styles.input}
                    placeholder={t("profile.regBusinessPlaceholderResubmit")}
          accessibilityLabel={t("profile.regBusinessPlaceholderResubmit")}
                    placeholderTextColor={colors.onSurfaceVariant}
                    value={regBusinessName}
                    onChangeText={setRegBusinessName}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder={t("profile.regCommercialNoPlaceholder")}
          accessibilityLabel={t("profile.regCommercialNoPlaceholder")}
                    placeholderTextColor={colors.onSurfaceVariant}
                    value={regCommercialRegNo}
                    onChangeText={setRegCommercialRegNo}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder={t("profile.regTaxNoPlaceholder")}
          accessibilityLabel={t("profile.regTaxNoPlaceholder")}
                    placeholderTextColor={colors.onSurfaceVariant}
                    value={regTaxCardNo}
                    onChangeText={setRegTaxCardNo}
                  />
                  <Pressable style={styles.primaryButton} onPress={resubmitRegistration} disabled={regLoading}>
                    <Text style={styles.primaryButtonText}>{t("profile.resubmitButton")}</Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : registration?.status === "pending" ? (
            <Text style={styles.hint}>{t("profile.regPendingHint")}</Text>
          ) : (
            <>
              <TextInput
                style={styles.input}
                placeholder={t("profile.regBusinessPlaceholder")}
          accessibilityLabel={t("profile.regBusinessPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={regBusinessName}
                onChangeText={setRegBusinessName}
              />
              <TextInput
                style={styles.input}
                placeholder={t("profile.regCommercialNoPlaceholder")}
          accessibilityLabel={t("profile.regCommercialNoPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={regCommercialRegNo}
                onChangeText={setRegCommercialRegNo}
              />
              <TextInput
                style={styles.input}
                placeholder={t("profile.regTaxNoPlaceholder")}
          accessibilityLabel={t("profile.regTaxNoPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={regTaxCardNo}
                onChangeText={setRegTaxCardNo}
              />
              <Pressable style={styles.primaryButton} onPress={submitRegistration} disabled={regLoading}>
                <Text style={styles.primaryButtonText}>{t("profile.submitRegButton")}</Text>
              </Pressable>
            </>
          )}
        </View>
      )}

      {profile?.isAdmin && (
        <Pressable style={styles.linkRow} onPress={() => router.push("/admin")}>
          <Text style={styles.linkText}>{t("profile.adminPanel")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
        </Pressable>
      )}

      {canWhatsapp && (
        <Pressable style={styles.linkRow} onPress={() => router.push("/staff/whatsapp")}>
          <Text style={styles.linkText}>{t("profile.whatsAppConsole")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
        </Pressable>
      )}

      <Pressable style={styles.linkRow} onPress={() => router.push("/my-listings")}>
          <Text style={styles.linkText}>{t("profile.myListings")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
      </Pressable>

      <Pressable style={styles.linkRow} onPress={() => router.push("/deals")}>
          <Text style={styles.linkText}>{t("profile.myDeals")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
      </Pressable>

      {profile?.isLawyer && (
        <Pressable style={styles.linkRow} onPress={() => router.push("/lawyer/dashboard")}>
          <Text style={styles.linkText}>{t("profile.lawyerDashboard")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
        </Pressable>
      )}

      {office && (
        <Pressable style={styles.linkRow} onPress={() => router.push(`/office/${office.id}`)}>
          <Text style={styles.linkText}>{t("profile.viewMyOffice")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
        </Pressable>
      )}

      <Pressable style={styles.linkRow} onPress={() => router.push("/agreement")}>
          <Text style={styles.linkText}>{t("profile.exclusiveAgreement")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
      </Pressable>

      <Pressable style={styles.linkRow} onPress={() => router.push("/legal/privacy")}>
          <Text style={styles.linkText}>{t("profile.privacyPolicy")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
      </Pressable>

      <Pressable style={styles.linkRow} onPress={() => router.push("/legal/terms")}>
          <Text style={styles.linkText}>{t("profile.terms")}</Text>
          <ForwardChevron size={18} color={colors.onSurfaceVariant} />
      </Pressable>

      <Pressable style={styles.premiumRow} onPress={() => router.push("/premium")}>
        <Ionicons name="diamond" size={22} color={officePremiumActive ? colors.success : colors.secondary} />
        <Text style={[styles.premiumText, officePremiumActive && { color: colors.success }]}>
          {isAdminUser
            ? t("profile.premiumAdmin")
            : officePremiumActive
            ? t("profile.premiumActive")
            : t("profile.premium")}
        </Text>
        <ForwardChevron size={16} color={colors.onSurfaceVariant} />
      </Pressable>

      {hasRealSession && (
        <Pressable style={styles.signOutRow} onPress={handleSignOut}>
          <Ionicons name="log-out-outline" size={16} color={colors.error} />
          <Text style={styles.signOutText}>{t("drawer.signOut")}</Text>
        </Pressable>
      )}

      {hasRealSession && (
        <Pressable style={styles.deleteRow} onPress={handleDeleteAccount}>
          <Ionicons name="trash-outline" size={15} color={colors.error} />
          <Text style={styles.deleteText}>{t("profile.deleteAccount")}</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

function buildTrustItems(deps: {
  profile: Profile | null;
  office: Office | null;
}): { labelKey: string; earned: boolean }[] {
  const premiumActive =
    Boolean(deps.office?.isPremium) &&
    Boolean(deps.office?.premiumUntil && new Date(deps.office.premiumUntil).getTime() >= Date.now());
  return [
    { labelKey: "profile.trustIdentity", earned: Boolean(deps.profile?.fullName?.trim()) },
    { labelKey: "profile.trustLicensedBroker", earned: Boolean(deps.profile?.isLicensedBroker && deps.profile?.brokerVerifiedAt) },
    { labelKey: "profile.verifiedLawyer", earned: Boolean(deps.profile?.isLawyer) },
    { labelKey: "profile.trustPremiumOffice", earned: premiumActive },
  ];
}

function createStyles(isArabic: boolean) {
    return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    paddingTop: 56,
    paddingHorizontal: spacing.containerMargin,
    gap: spacing.lg,
    paddingBottom: spacing.xl,
  },
  header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
  avatarBlock: { alignItems: "center", gap: spacing.sm },
  avatarBlockOnCover: { marginTop: -56 },
  coverBanner: { width: "100%", height: 140, borderRadius: radius.lg, backgroundColor: colors.surfaceContainerHigh },
  avatarRing: { borderWidth: 3, borderColor: colors.background },
  avatarFallback: { alignItems: "center", justifyContent: "center" },
  subName: { fontSize: 14, color: colors.onSurfaceVariant, textAlign: "center" },
  avatar: { width: 84, height: 84, borderRadius: 42, backgroundColor: colors.surfaceContainerHigh },
  avatarEditBadge: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.secondaryContainer,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  avatarEditText: { fontSize: 12, fontWeight: "700", color: colors.primary },
  name: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSurface },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
  },
  row: {
    flexDirection: isArabic ? "row-reverse" : "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceContainerHighest,
  },
  rowLabelGroup: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 8 },
  rowLabel: { fontSize: typography.bodyMd.fontSize, color: colors.onSurface },
  rowValue: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant },
  trustItem: {
    flexDirection: isArabic ? "row-reverse" : "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  trustItemLabel: { fontSize: 13, color: colors.onSurfaceVariant },
  trustItemEarned: { color: colors.onSurface, fontWeight: "600" },
  linkRow: { minHeight: 56, flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.surfaceContainerHighest, backgroundColor: colors.surfaceContainerLowest },
  linkText: { flex: 1, color: colors.onSurface, fontWeight: "600", fontSize: typography.bodyMd.fontSize, textAlign: isArabic ? "right" : "left" },
  signOutRow: { minHeight: 52, flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "center", gap: 6 },
  signOutText: { color: colors.error, fontWeight: "600", fontSize: typography.bodyMd.fontSize },
  deleteRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.error,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    marginBottom: spacing.xl,
  },
  deleteText: { color: colors.error, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  premiumRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderWidth: 1,
    borderColor: colors.secondary,
    borderStyle: "dashed",
  },
  premiumText: {
    flex: 1,
    color: colors.onSecondaryContainer,
    fontWeight: "600",
    fontSize: typography.bodyMd.fontSize,
    textAlign: "center",
  },
  typeChips: {
    flex: 1,
    flexDirection: isArabic ? "row-reverse" : "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 6,
    rowGap: 6,
  },
  typeChip: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    backgroundColor: colors.surfaceContainerLowest,
  },
  typeChipActive: {
    backgroundColor: colors.secondaryContainer,
    borderColor: colors.secondary,
  },
  typeChipText: { color: colors.onSurfaceVariant, fontSize: 13, fontWeight: "600" },
  typeChipTextActive: { color: colors.onSecondaryContainer },
  input: {
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    color: colors.onSurface,
    fontSize: typography.bodyMd.fontSize,
    textAlign: isArabic ? "right" : "left",
  },
  hint: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
    color: colors.onSurfaceVariant,
    fontSize: 13,
    textAlign: isArabic ? "right" : "left",
  },
  regStatus: { paddingBottom: spacing.md },
  regStatusText: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    fontWeight: "700",
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    textAlign: isArabic ? "right" : "left",
  },
  primaryButton: {
    minHeight: 52,
    justifyContent: "center",
    marginHorizontal: spacing.md,
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  retryButton: {
    minHeight: 48, justifyContent: "center", alignItems: "center", alignSelf: "flex-start",
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  retryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: 13 },
  secondaryButton: {
    marginHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    alignItems: "center",
  },
  secondaryButtonText: { color: colors.secondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  editOfficeButton: {
    minHeight: 44,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.secondary,
  },
  editOfficeText: { fontSize: 12, fontWeight: "700", color: colors.secondary },
  officeInfo: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: 4 },
  officeInfoLine: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  officeThumbs: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, marginTop: spacing.sm },
  officeThumbLogo: { width: 48, height: 48, borderRadius: radius.sm, backgroundColor: colors.surfaceContainerHigh },
  officeThumbCover: {
    width: 96,
    height: 48,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceContainerHigh,
  },
  officeImageActions: {
    flexDirection: isArabic ? "row-reverse" : "row",
    justifyContent: "flex-end",
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  officeImageButton: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    minHeight: 44,
    paddingVertical: 8,
  },
  officeImageButtonLocked: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
  },
  officeImageText: { fontSize: 12, fontWeight: "600", color: colors.onSurfaceVariant },
    });
}

