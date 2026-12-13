import React, { useMemo, useState, useEffect, useCallback } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable, Linking, TextInput, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { getDataService } from "../src/lib/dataService";
import {
  PLAN_PRICE_USD,
  PLAN_DURATION_OPTIONS_DAYS,
  FREE_ACTIVE_LISTING_LIMIT,
  type PremiumPlanId,
} from "../src/lib/freeLimits";
import { isLifetimePremium, isCurrentlyFeatured } from "../src/lib/featured";
import { PLATFORM_NAME, toWhatsAppNumber } from "../src/lib/platformContact";
import type { LawyerVerification, Office, PlatformBankAccount, PremiumRequest, Profile } from "../src/lib/types";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import { humanErrorMessage } from "../src/components/humanError";

/**
 * شاشة الحساب المميز — قراءتها مبنية على ما يفعله النظام فعلًا لا على وعود:
 *  • لا بوابة دفع موصولة: الزر يرسل طلب تفعيل يراجعه مدير المنصة
 *    (premium_requests → fn_apply_premium_on_approval).
 *  • المدة يختارها المستخدم: شهر واحد / 6 أشهر / سنة واحدة لكل الفئات؛
 *    «مدى الحياة» منحة يدوية من لوحة الإدارة فقط ولا تظهر في هذه الشاشة.
 *  • المزايا الست (دعم أولوية/مخصص، فريق حتى 10، تحليلات 90 يومًا، رابط
 *    مخصص) مفعَّلة خادميًا (مرحلة 12) وتظهر كمزمايا قائمة لا «قريبًا»؛
 *    أي ميزة مستقبلية غير مفعَّلة تذهب إلى soonKeys بوسم «قريبًا».
 *  • باقة المحامي مقيّدة باعتماد المحامي (lawyer_verifications) بثلاث حالات.
 */

type Audience = "individual" | "office" | "lawyer";

interface Plan {
  id: "free" | "pro" | "office" | "lawyer";
  nameKey: string;
  audience: Audience;
  targetKey: string;
  icon: keyof typeof Ionicons.glyphMap;
  /** لون تمييز الباقة (شريط علوي + أيقونة) من توكينز التصميم الحالية. */
  accent: string;
  featureKeys: string[];
  /** مزايا لم تُفعَّل بعد في النظام — تظهر بوسم «قريبًا» ولا تُعدّ وفاءً. */
  soonKeys: string[];
}

/** وصف المدة المعروض بجانب السعر (شهر واحد / 6 أشهر / سنة واحدة). */
const DURATION_PERIOD_KEY: Record<number, string> = {
  30: "premium.perMonth",
  180: "premium.perSixMonths",
  365: "premium.perYear",
};

/** تسمية خيار المدة داخل شريحة السعر. */
const DURATION_LABEL_KEY: Record<number, string> = {
  30: "premium.durMonth",
  180: "premium.durSix",
  365: "premium.durYear",
};

/**
 * سلّم الباقات التراكمي: كل مرتبة أعلى تشمل ميزات كل المراتب التي قبلها.
 * المجاني ضمن المميز والمؤسسي؛ المحامي مسار حسابي خاص يشمل الأساسيات فقط.
 */
const TOWER_CHAIN: Record<Plan["id"], Plan["id"][]> = {
  free: ["free"],
  pro: ["free", "pro"],
  office: ["free", "pro", "office"],
  lawyer: ["free", "lawyer"],
};

/** الباقة المُعلِنة عن ميزة معيّنة (أول من يذكرها في featureKeys). */
const declaringPlan = (featureKey: string): Plan | undefined =>
  PLANS.find((p) => p.featureKeys.includes(featureKey));

const PLANS: Plan[] = [
  {
    id: "free",
    nameKey: "premium.planFreeName",
    audience: "individual",
    targetKey: "premium.targetFree",
    icon: "person-outline",
    accent: colors.outlineVariant,
    featureKeys: ["premium.featureFree1", "premium.featureFree2", "premium.featureFree3", "premium.featureFree4"],
    soonKeys: [],
  },
  {
    id: "pro",
    nameKey: "premium.planProName",
    audience: "office",
    targetKey: "premium.targetPro",
    icon: "star",
    accent: colors.secondary,
    featureKeys: [
      "premium.featurePro1",
      "premium.featurePro2",
      "premium.featurePro3",
      "premium.featurePro4",
      "premium.featurePro5",
      "premium.featurePro6",
    ],
    soonKeys: [],
  },
  {
    id: "office",
    nameKey: "premium.planOfficeName",
    audience: "office",
    targetKey: "premium.targetOffice",
    icon: "business",
    accent: colors.success,
    featureKeys: [
      "premium.featureOffice1",
      "premium.featureOffice2",
      "premium.featureOffice3",
      "premium.featureOffice4",
      "premium.featureOffice5",
      "premium.featureOffice6",
    ],
    soonKeys: [],
  },
  {
    id: "lawyer",
    nameKey: "premium.planLawyerName",
    audience: "lawyer",
    targetKey: "premium.targetLawyer",
    icon: "shield-checkmark",
    accent: colors.primary,
    featureKeys: [
      "premium.featureLawyer1",
      "premium.featureLawyer2",
      "premium.featureLawyer3",
      "premium.featureLawyer4",
      "premium.featureLawyer5",
    ],
    soonKeys: [],
  },
];

const SECTIONS: { key: Audience; titleKey: string; planIds: Plan["id"][] }[] = [
  { key: "individual", titleKey: "premium.audienceIndividual", planIds: ["free"] },
  { key: "office", titleKey: "premium.audienceOffice", planIds: ["pro", "office"] },
  { key: "lawyer", titleKey: "premium.audienceLawyer", planIds: ["lawyer"] },
];

export default function PremiumScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(isArabic, insets.bottom), [isArabic, insets.bottom]);
  const [selectedPlan, setSelectedPlan] = useState<string>("pro");
  const [selectedDurationDays, setSelectedDurationDays] = useState<number>(PLAN_DURATION_OPTIONS_DAYS[0]);
  const [office, setOffice] = useState<Office | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [myRequest, setMyRequest] = useState<PremiumRequest | null>(null);
  const [lawyerVerification, setLawyerVerification] = useState<LawyerVerification | null>(null);
  const [supportNumber, setSupportNumber] = useState("");
  const [platformBank, setPlatformBank] = useState<PlatformBankAccount | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentProof, setPaymentProof] = useState<{ name: string; mime: string; base64: string } | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reqError, setReqError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [flash, setFlash] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const fmtDate = useCallback(
    (iso: string | null | undefined) => {
      const d = iso ? new Date(iso) : null;
      if (!d || Number.isNaN(d.getTime())) return "";
      return d.toLocaleDateString(isArabic ? "ar-SD" : "en-US");
    },
    [isArabic]
  );

  const loadRequest = useCallback(() => {
    const svc = getDataService();
    svc
      .getMyPremiumRequest()
      .then((r) => {
        setMyRequest(r);
        setReqError(false);
      })
      .catch(() => setReqError(true));
  }, []);

  useEffect(() => {
    const svc = getDataService();
    Promise.all([
      svc.getOfficeByOwner(svc.currentUserId).catch(() => null),
      svc.getProfile(svc.currentUserId).catch(() => null),
      svc.getOwnLawyerVerification(svc.currentUserId).catch(() => null),
      svc.getMyPremiumRequest().catch(() => {
        setReqError(true);
        return null;
      }),
      svc.getWhatsappLeadNumber().catch(() => ""),
      svc.platformBankAccount().catch(() => null),
    ])
      .then(([o, p, v, req, support, bank]) => {
        setOffice(o);
        setProfile(p);
        setLawyerVerification(v);
        setMyRequest(req);
        setSupportNumber(support ?? "");
        setPlatformBank(bank);
      })
      .finally(() => setLoading(false));
  }, []);

  // المبلغ الافتراضي = قيمة (الباقة × المدة) المختارة؛ ويتصفر عند تغييرهما.
  useEffect(() => {
    const price = PLAN_PRICE_USD[selectedPlan as PremiumPlanId]?.[selectedDurationDays];
    setPaymentAmount(price != null ? String(price) : "");
    setPaymentProof(null);
  }, [selectedPlan, selectedDurationDays]);

  // مدير المنصة يحمل كل مزايا الحساب المميز تلقائيًا (قرار منتج) — يعامل مثل
  // مميز دائم بدل الاشتراك. تمييز المحامي (باقة المحامي) يعمل على الحساب لا
  // المكتب — أيُّهما مفعَّل يجعلك "حسابًا مميزًا" في هذه الشاشة.
  const isAdminUser = Boolean(profile?.isAdmin);
  const isSignedIn = Boolean(getDataService().currentUserId);
  const officePremium = Boolean(office?.isPremium && isCurrentlyFeatured(office.premiumUntil ?? null));
  const profilePremium = Boolean(
    profile?.isLawyer && profile?.isPremium && isCurrentlyFeatured(profile.premiumUntil ?? null)
  );
  const isPremium = isAdminUser || officePremium || profilePremium;
  const effectiveUntil = profilePremium ? (profile?.premiumUntil ?? null) : (office?.premiumUntil ?? null);
  const isLifetime = isAdminUser || (isLifetimePremium(effectiveUntil ?? "") && (officePremium || profilePremium));
  const selectedPlanPrice = String(PLAN_PRICE_USD[selectedPlan as PremiumPlanId]?.[selectedDurationDays] ?? 0);

  // ── حالة طلب الاعتماد كمحامي: ثلاث حالات حقيقية لا نص واحد ──
  const lawyerAccredited = Boolean(profile?.isLawyer) || lawyerVerification?.status === "approved";
  const lawyerAccredPending = !lawyerAccredited && lawyerVerification?.status === "pending";
  const showLawyerSection = lawyerAccredited || lawyerVerification != null;

  // ── حالة طلب التفعيل المرسل (pending / rejected) ──
  const requestPending = !isPremium && myRequest?.status === "pending";
  const requestRejected = !isPremium && myRequest?.status === "rejected";
  const planOfRequest = myRequest ? PLANS.find((p) => p.id === myRequest.planId) : null;

  const canSubmit =
    !loading &&
    isSignedIn &&
    !isPremium &&
    !requestPending &&
    selectedPlan !== "free" &&
    Boolean(platformBank) &&
    (selectedPlan === "lawyer" ? lawyerAccredited : Boolean(office));

  const visiblePlanIds = useCallback(
    (ids: Plan["id"][]) => ids.filter((id) => id !== "lawyer" || showLawyerSection),
    [showLawyerSection]
  );

  const handleSubscribe = async () => {
    const plan = PLANS.find((p) => p.id === selectedPlan);
    if (!plan || plan.id === "free") {
      setFlash({ kind: "error", text: t("premium.freeCurrently") });
      return;
    }
    // المبلغ المُدخل فعليًا (الحقل قابل للتحرير كما يعد التلميح) لا سعر
    // الباقة وحده — وإلا راجع المدير مبلغًا لم يحوّله المستخدم.
    const amountNum = Number(paymentAmount.replace(/[^0-9.]/g, ""));
    if (!platformBank) {
      setFlash({ kind: "error", text: t("premium.noBankSubmit") });
      return;
    }
    if (!(amountNum > 0) || !paymentProof?.base64) {
      setFlash({
        kind: "error",
        text: paymentProof?.base64 ? t("premium.payAmountRequired") : t("premium.payApproveRequired"),
      });
      return;
    }
    const payment = {
      paymentAmount: amountNum,
      paymentProof: { base64: paymentProof.base64, mime: paymentProof.mime },
      requestedDurationDays: selectedDurationDays,
    };
    const svc = getDataService();
    setSubmitting(true);
    setFlash(null);
    // باقة المحامي تُطبَّق على الحساب (profiles.is_premium) بعد قرار المدير — لا
    // تحتاج مكتبًا، لكنها لمحامٍ معتمد فقط (يفرضه الخادم أيضًا عبر
    // fn_guard_premium_request_insert؛ هذا فحص مبكر ودود فقط).
    if (plan.id === "lawyer") {
      if (!lawyerAccredited) {
        setSubmitting(false);
        setFlash({ kind: "error", text: t("premium.lawyerOnly") });
        return;
      }
      try {
        // طلب بمراجعة المدير (نفس مسار المكاتب) — لم يعد تفعيلًا فوريًا.
        await svc.requestPremium({
          requesterId: svc.currentUserId,
          officeId: null,
          planId: "lawyer",
          ...payment,
        });
        setFlash({ kind: "success", text: t("premium.requestSent") });
        loadRequest();
      } catch (e) {
        setFlash({ kind: "error", text: humanErrorMessage(e, t, t("premium.planActivateFail")) });
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (!office) {
      setSubmitting(false);
      setFlash({ kind: "error", text: t("premium.officeOnly") });
      return;
    }
    // التفعيل المباشر (fn_purchase_office_premium) مقفول نهائيًا عن العميل
    // (إصلاح "تفعيل مجاني") — مزايا المكاتب وباقة المحامي تمران معًا بطلب
    // مراجعة إدارية (premium_requests → قرار المدير).
    try {
      await svc.requestPremium({
        requesterId: svc.currentUserId,
        officeId: office.id,
        planId: plan.id as "pro" | "office",
        ...payment,
      });
      setFlash({ kind: "success", text: t("premium.requestSent") });
      loadRequest();
    } catch (e) {
      setFlash({ kind: "error", text: humanErrorMessage(e, t, t("premium.planActivateFail")) });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResubmit = async () => {
    if (!myRequest) return;
    setSubmitting(true);
    setFlash(null);
    try {
      await getDataService().resubmitPremiumRequest(myRequest.id);
      setFlash({ kind: "success", text: t("premium.requestSent") });
      loadRequest();
    } catch (e) {
      setFlash({ kind: "error", text: humanErrorMessage(e, t, t("premium.planActivateFail")) });
    } finally {
      setSubmitting(false);
    }
  };

  /** تذكير الدعم بمراجعة وثائق اعتماد المحامي عند طول فترة المراجعة (واتساب). */
  const contactSupport = useCallback(async () => {
    const num = supportNumber ? toWhatsAppNumber(supportNumber) : "";
    if (!num) { setFlash({ kind: "error", text: t("premium.supportUnavailable") }); return; }
    const lines = (isArabic
      ? [
          "طلب دعم — مراجعة اعتماد محامٍ",
          PLATFORM_NAME,
          "",
          profile?.fullName ? `الاسم: ${profile.fullName}` : "",
          "وثائق طلب اعتماد المحامي الخاص بي قيد المراجعة منذ فترة. أرجو سرعة مراجعتها (قبول أو رفض).",
        ]
      : [
          "Support request — lawyer accreditation review",
          PLATFORM_NAME,
          "",
          profile?.fullName ? `Name: ${profile.fullName}` : "",
          "My lawyer accreditation documents have been under review for a while. Please review them soon (approve or reject).",
        ]
    ).filter(Boolean).join("\n");
    Linking.openURL(`https://wa.me/${num}?text=${encodeURIComponent(lines)}`).catch(() => setFlash({ kind: "error", text: t("premium.supportUnavailable") }));
  }, [supportNumber, profile, isArabic, t]);

  const pickProof = async () => {
    setUploadingProof(true);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setFlash({ kind: "error", text: t("profile.permissionOfficeMsg") });
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.5,
        base64: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset?.base64) {
        setFlash({ kind: "error", text: t("premium.proofInvalid") });
        return;
      }
      setPaymentProof({
        name: asset.fileName ?? "proof.jpg",
        mime: asset.mimeType ?? "image/jpeg",
        base64: asset.base64,
      });
      setFlash(null);
    } catch (e) {
      setFlash({ kind: "error", text: humanErrorMessage(e, t, t("premium.proofInvalid")) });
    } finally {
      setUploadingProof(false);
    }
  };

  const PaymentBox = () => {
    if (selectedPlan === "free") return null;
    return (
      <View style={styles.payBox}>
        <Text style={styles.payBoxTitle}>{t("premium.paySectionTitle")}</Text>
        <Text style={styles.payBoxSub}>{t("premium.paySectionSub")}</Text>

        {platformBank ? (
          <View style={styles.bankCard}>
            <Text style={styles.bankLine} selectable>{t("premium.payAccountBank", { name: platformBank.bankName })}</Text>
            <Text style={styles.bankLine} selectable>{t("premium.payAccountHolder", { holder: platformBank.accountHolder })}</Text>
            <Text style={styles.bankLine} selectable>{t("premium.payAccountFull", { account: platformBank.accountFull })}</Text>
            {platformBank.ibanFull ? (
              <Text style={styles.bankLine} selectable>{t("premium.payAccountIban", { iban: platformBank.ibanFull })}</Text>
            ) : null}
            {platformBank.shortRef ? (
              <Text style={styles.bankLine} selectable>{t("premium.payAccountRef", { ref: platformBank.shortRef })}</Text>
            ) : null}
          </View>
        ) : (
          <View style={styles.bankCard}>
            <Text style={styles.bankNone}>{t("premium.payAccountNone")}</Text>
          </View>
        )}

        <Text style={styles.payAmountLabel}>{t("premium.payAmountLabel")}</Text>
        <TextInput
          style={styles.amountInput}
          keyboardType="decimal-pad"
          value={paymentAmount}
          onChangeText={setPaymentAmount}
          textAlign="left"
          placeholder="0"
          placeholderTextColor={colors.onSurfaceVariant}
        />
        <Text style={styles.payAmountHint}>{t("premium.payAmountHint")}</Text>

        <Text style={styles.payMethod}>{t("premium.payMethodBank")}</Text>

        {paymentProof ? (
          <View style={styles.proofRow}>
            <Ionicons name="document-attach-outline" size={16} color={colors.secondary} />
            <Text style={[styles.proofName, { textAlign: isArabic ? "right" : "left" }]} numberOfLines={1}>{t("premium.payAttached", { name: paymentProof.name })}</Text>
            <Pressable onPress={() => setPaymentProof(null)} hitSlop={12} accessibilityRole="button" accessibilityLabel={t("premium.payAttachRemove")} style={{ minHeight: 44, justifyContent: "center" }}>
              <Text style={styles.proofRemove}>{t("premium.payAttachRemove")}</Text>
            </Pressable>
          </View>
        ) : (
          <PrimaryButton
            label={t("premium.payAttachProof")}
            variant="outline"
            onPress={pickProof}
            loading={uploadingProof}
            style={{ marginTop: spacing.md }}
          />
        )}
      </View>
    );
  };

  const BenefitRow = ({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) => {
    return (
      <View style={styles.benefitRow}>
        <Ionicons name={icon} size={18} color={colors.secondary} />
        <Text style={styles.benefitText}>{text}</Text>
      </View>
    );
  };

  /** ميزة واحدة: المفعّلة تظهر عادية/أبرز، وغير المفعَّلة بوسم «قريبًا». */
  const FeatureRow = ({ planKey, index, soon }: { planKey: string; index: number; soon: boolean }) => {
    return (
      <View style={styles.featureRow}>
        <Ionicons name={soon ? "time-outline" : "checkmark"} size={14} color={soon ? colors.outlineVariant : colors.success} />
        <Text style={[styles.featureText, index === 0 && styles.featureTextLead, soon && styles.featureTextSoon]}>
          {t(planKey)}
        </Text>
        {soon ? (
          <View style={styles.soonChip}>
            <Text style={styles.soonChipText}>{t("premium.soon")}</Text>
          </View>
        ) : null}
      </View>
    );
  };

  const PlanCard = ({ plan }: { plan: Plan }) => {
    const isSelected = selectedPlan === plan.id;
    const isFree = plan.id === "free";
    const selectDisabled = plan.id === "lawyer" && (lawyerAccredPending || !lawyerAccredited);
    return (
      <View style={[styles.planCard, isSelected && !isFree && styles.planCardActive]}>
        {/* شريط لون الباقة: تمييز بصري بلا ادعاء «الأكثر شيوعًا» (لا بيانات تدعمه). */}
        <View style={[styles.accentBar, { backgroundColor: plan.accent }]} />

        {/* ١) الاسم  ٢) السعر حسب المدة المختارة */}
        <View style={styles.planHeader}>
          <Ionicons name={plan.icon} size={26} color={plan.accent} />
          <View style={styles.planHeadText}>
            <Text style={styles.planName}>{t(plan.nameKey)}</Text>
            <View style={styles.priceRow}>
              {isFree ? (
                <>
                  <Text style={styles.priceFree}>{t("premium.freePrice")}</Text>
                  <Text style={styles.pricePeriod}>{t("premium.noSubscription")}</Text>
                </>
              ) : (
                <>
                  <Text style={styles.priceAmount}>
                    {String(PLAN_PRICE_USD[plan.id as PremiumPlanId][selectedDurationDays])}
                  </Text>
                  <Text style={styles.priceCurrency}>{t("premium.currencyUsd")}</Text>
                  <Text style={styles.pricePeriod}>{t(DURATION_PERIOD_KEY[selectedDurationDays])}</Text>
                </>
              )}
            </View>
          </View>
        </View>

        {/* ٢.٥) خيارات المدة الموحّدة لكل الفئات: شهر / 6 أشهر / سنة (مدى الحياة إدارة فقط). */}
        {!isFree ? (
          <View style={styles.durRow}>
            {PLAN_DURATION_OPTIONS_DAYS.map((days) => {
              const active = !selectDisabled && selectedPlan === plan.id && selectedDurationDays === days;
              return (
                <Pressable
                  key={days}
                  accessibilityRole="button"
                  accessibilityLabel={t(DURATION_LABEL_KEY[days])}
                  accessibilityState={{ selected: active, disabled: selectDisabled }}
                  style={[styles.durChip, active && styles.durChipActive]}
                  onPress={() => {
                    if (selectDisabled) return;
                    setSelectedPlan(plan.id);
                    setSelectedDurationDays(days);
                    setFlash(null);
                  }}
                >
                  <Text style={[styles.durChipText, active && styles.durChipTextActive]}>
                    {t(DURATION_LABEL_KEY[days])} — ${PLAN_PRICE_USD[plan.id as PremiumPlanId][days]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {/* ٣) لمن تناسب */}
        <View style={styles.targetRow}>
          <Text style={styles.targetLabel}>{t("premium.targetLabel")}:</Text>
          <Text style={styles.targetText}>{t(plan.targetKey)}</Text>
        </View>

        {/* المدة المختارة التي يمنحها مدير المنصة عند الاعتماد — الحقائق لا الوعود. */}
        {!isFree && isSelected ? <Text style={styles.grantedText}>{t("premium.grantedForDays", { days: selectedDurationDays })}</Text> : null}

        {/* حد الإعلانات الفعلي حين تخصّه الباقة (المجاني من freeLimits، والمميز/المؤسسي غير محدود). */}
        {plan.id !== "lawyer" ? (
          <View style={styles.limitRow}>
            <Ionicons name="layers-outline" size={14} color={colors.onSurfaceVariant} />
            <Text style={styles.limitLabel}>{t("premium.limitLabel")}:</Text>
            <Text style={styles.limitValue}>
              {plan.id === "free"
                ? t("premium.limitFreeValue", { count: String(FREE_ACTIVE_LISTING_LIMIT) })
                : t("premium.limitUnlimited")}
            </Text>
          </View>
        ) : null}

        {/* ٤) أهم المزايا ثم البقية (غير المفعَّلة بوسم «قريبًا») */}
        <View style={styles.planFeatures}>
          {plan.featureKeys.map((f, i) => (
            <FeatureRow key={f} planKey={f} index={i} soon={plan.soonKeys.includes(f)} />
          ))}
        </View>

        {/* ٥) الحالة/الزر */}
        {isFree ? (
          <View style={styles.freePill}>
            <Text style={styles.freePillText}>{isPremium ? t("premium.freePlanDisabled") : t("premium.freePlanLabel")}</Text>
          </View>
) : plan.id === "lawyer" && !lawyerAccredited ? (
            lawyerAccredPending ? (
              <View style={styles.pendingBox}>
                <Ionicons name="hourglass-outline" size={16} color={colors.onSecondaryContainer} />
                <Text style={styles.pendingBoxText}>{t("premium.lawyerAccredPending")}</Text>
                <Text style={styles.pendingBoxHint}>{t("premium.lawyerSupportHint")}</Text>
                <PrimaryButton
                  label={t("premium.lawyerSupportRemind")}
                  variant="outline"
                  onPress={contactSupport}
                  style={{ marginTop: spacing.sm }}
                />
              </View>
            ) : (
            <View style={styles.pendingBox}>
              <Ionicons name="shield-outline" size={16} color={colors.onSecondaryContainer} />
              <Text style={styles.pendingBoxText}>{t("premium.lawyerOnlyShort")}</Text>
              <PrimaryButton
                label={t("premium.lawyerApply")}
                variant="outline"
                onPress={() => router.push("/lawyer/apply")}
                style={{ marginTop: spacing.sm }}
              />
            </View>
          )
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            style={[styles.selectBtn, isSelected && styles.selectBtnActive]}
            onPress={() => {
              setSelectedPlan(plan.id);
              setFlash(null);
            }}
          >
            <Ionicons
              name={isSelected ? "checkmark-circle" : "ellipse-outline"}
              size={16}
              color={isSelected ? colors.onSecondary : colors.outlineVariant}
            />
            <Text style={[styles.selectBtnText, isSelected && styles.selectBtnTextActive]}>
              {isSelected ? t("premium.planSelected") : t("premium.selectPlan", { plan: t(plan.nameKey) })}
            </Text>
          </Pressable>
        )}
      </View>
    );
  };

  /**
   * جدول مقارنة تراكمي: صفوفه تُشتق تلقائيًا من مزايا الباقات الفعلية
   * (PLANS + freeLimits)، وتُرتب أساسيات ثم مزايا تمييز ثم أدوات متقدمة.
   * كل عمود أعلى يشمل مزايا كل عمود يسبقه (TOWER_CHAIN): الخلايا ✓ مشمول،
   * «قريبًا» ميزة غير مفعَّلة، — غير مشمول، ونص عند ميزة محدودة (حد الإعلانات).
   * «كل مزايا المميز» لا تُكرَّر صفًا لأن مزايا المميز نفسها تُعرض ضمن عمود
   * المؤسسي دون منتجات مضاعفة.
   */
  const CompareTable = () => {
    const plans = PLANS.filter((p) => visiblePlanIds([p.id]).length > 0);
    const featureOrder: string[] = [];
    for (const p of PLANS)
      for (const f of p.featureKeys)
        if (f !== "premium.featureOffice1" && !featureOrder.includes(f)) featureOrder.push(f);
    const cellFor = (plan: Plan, decl: Plan | undefined, f: string): { text: string; soon?: boolean } => {
      if (!decl || !TOWER_CHAIN[plan.id].includes(decl.id)) return { text: "—" };
      if (f === "premium.featureFree1")
        return plan.id === "pro" || plan.id === "office"
          ? { text: t("premium.limitUnlimited") }
          : { text: "✓" };
      return decl.soonKeys.includes(f) ? { text: t("premium.soon"), soon: true } : { text: "✓" };
    };
    return (
      <View style={styles.compareCard}>
        <Text style={styles.compareTitle}>{t("premium.compare")}</Text>
        <View style={styles.compareBlock}>
            <View style={[styles.compareRow, styles.compareHeadRow]}>
              <Text style={[styles.compareCell, styles.compareCellFeature, styles.compareHeadCell]}>
                {t("premium.compareFeature")}
              </Text>
              {plans.map((p) => (
                <Text key={p.id} style={[styles.compareCell, styles.compareCellPlan, styles.compareHeadCell]}>
                  {t(p.nameKey)}
                </Text>
              ))}
            </View>
            {featureOrder.map((f) => {
              const decl = declaringPlan(f);
              return (
                <View key={f} style={styles.compareRow}>
                  <Text style={[styles.compareCell, styles.compareCellFeature]}>{t(f)}</Text>
                  {plans.map((p) => {
                    const cell = cellFor(p, decl, f);
                    return (
                      <Text
                        key={p.id}
                        style={[
                          styles.compareCell,
                          styles.compareCellPlan,
                          cell.soon && styles.compareSoon,
                          cell.text === "—" && styles.compareExcluded,
                        ]}
                      >
                        {cell.text}
                      </Text>
                    );
                  })}
                </View>
              );
            })}
        </View>
        <Text style={styles.compareNote}>{t("premium.compareInclusive")}</Text>
        <Text style={styles.compareNote}>{t("premium.soonHint")}</Text>
      </View>
    );
  };

  const StatusCard = () => {
    if (reqError && !isPremium) {
      return (
        <View style={[styles.statusCard, styles.statusCardError]}>
          <Ionicons name="cloud-offline-outline" size={20} color={colors.error} />
          <View style={styles.statusBody}>
            <Text style={styles.statusText}>{t("mylistings.genericError")}</Text>
            <PrimaryButton
              label={t("profile.tryAgain")}
              variant="outline"
              onPress={loadRequest}
              style={{ marginTop: spacing.sm }}
            />
          </View>
        </View>
      );
    }
    if (requestPending && planOfRequest) {
      return (
        <View style={styles.statusCard}>
          <Ionicons name="hourglass-outline" size={20} color={colors.secondary} />
          <View style={styles.statusBody}>
            <Text style={styles.statusTitle}>{t("premium.statusPending")}</Text>
            <Text style={styles.statusText}>
              {t("premium.statusPendingSub", {
                plan: t(planOfRequest.nameKey),
                date: fmtDate(myRequest?.requestedAt),
              })}
            </Text>
          </View>
        </View>
      );
    }
    if (requestRejected) {
      return (
        <View style={[styles.statusCard, styles.statusCardError]}>
          <Ionicons name="close-circle-outline" size={20} color={colors.error} />
          <View style={styles.statusBody}>
            <Text style={[styles.statusTitle, styles.statusTitleError]}>{t("premium.statusRejected")}</Text>
            {myRequest?.adminNotes ? (
              <Text style={styles.statusText}>{t("premium.statusRejectedNote", { notes: myRequest.adminNotes })}</Text>
            ) : null}
            <PrimaryButton
              label={t("premium.resubmit")}
              variant="outline"
              onPress={handleResubmit}
              loading={submitting}
              style={{ marginTop: spacing.sm }}
            />
          </View>
        </View>
      );
    }
    return null;
  };

  const HowCard = () => (
    <View style={styles.howCard}>
      <Text style={styles.howTitle}>{t("premium.howTitle")}</Text>
      {["premium.howStep1", "premium.howStep2", "premium.howStep3", "premium.howStep4", "premium.howStep5"].map((k, i) => (
        <View key={k} style={styles.howRow}>
          <View style={styles.howNum}>
            <Text style={styles.howNumText}>{i + 1}</Text>
          </View>
          <Text style={styles.howText}>{t(k)}</Text>
        </View>
      ))}
    </View>
  );

  const FaqItem = ({ q, a }: { q: string; a: string }) => (
    <View style={styles.faqItem}>
      <Text style={styles.faqQ}>{q}</Text>
      <Text style={styles.faqA}>{a}</Text>
    </View>
  );

  /** قسم معلومات إضافية: إجابات مطابقة لسياسة النظام الفعلية فقط. */
  const FaqCard = () => (
    <View style={styles.howCard}>
      <Text style={styles.howTitle}>{t("premium.faqTitle")}</Text>
      <FaqItem q={t("premium.faqDurQ")} a={t("premium.faqDurA")} />
      <FaqItem q={t("premium.faqRenewQ")} a={t("premium.faqRenewA")} />
      <FaqItem q={t("premium.faqExpireQ")} a={t("premium.faqExpireA", { count: String(FREE_ACTIVE_LISTING_LIMIT) })} />
      <FaqItem q={t("premium.faqPayQ")} a={t("premium.faqPayA")} />
      <FaqItem q={t("premium.faqSupportQ")} a={t("premium.faqSupportA")} />
    </View>
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <Ionicons name="diamond" size={48} color={colors.secondary} />
        <Text style={styles.title}>{t("premium.compare")}</Text>
        <Text style={styles.subtitle}>{t("premium.subtitle")}</Text>
      </View>

      <View style={styles.benefitsCard}>
        <Text style={styles.benefitsTitle}>{t("premium.whyTitle")}</Text>
        <BenefitRow icon="trending-up" text={t("premium.benefit1")} />
        <BenefitRow icon="checkmark-circle" text={t("premium.benefit2")} />
        <BenefitRow icon="infinite" text={t("premium.benefit3")} />
      </View>

      {loading ? (
        <View style={styles.activeCard}>
          <ActivityIndicator color={colors.secondary} />
          <Text style={styles.activeSub}>{t("common.loading")}</Text>
        </View>
      ) : isPremium ? (
        <View style={styles.activeCard}>
          <Ionicons name="checkmark-circle" size={32} color={colors.success} />
          <Text style={styles.activeText}>{isLifetime ? t("premium.activeLifetime") : t("premium.activeNow")}</Text>
          {isLifetime ? null : (
            <Text style={styles.activeSub}>{t("premium.expiresIn", { date: fmtDate(effectiveUntil) })}</Text>
          )}
          {isAdminUser ? <Text style={styles.activeSub}>{t("premium.adminNote")}</Text> : null}
        </View>
      ) : null}

      {!loading && !isPremium ? <StatusCard /> : null}

      {/* مداخل مزايا مرحلة 12 — ظاهرة للمستخدم المسجل أيًا كانت باقته:
          الدعم متاح للجميع (الأولوية بالباقة) وأدوات المكتب تعرض رسالة
          ترقية لغير باقة المكتب المؤسسي بدل أدوات شكلية. */}
      {!loading && isSignedIn ? (
        <View style={styles.entryCard}>
          <Pressable style={styles.entryRow} onPress={() => router.push("/support")} accessibilityRole="button" accessibilityLabel={t("premium.supportEntry")}>
            <Ionicons name="chatbubbles-outline" size={22} color={colors.secondary} />
            <View style={styles.entryText}>
              <Text style={styles.entryTitle}>{t("premium.supportEntry")}</Text>
              <Text style={styles.entrySub}>{t("premium.supportEntrySub")}</Text>
            </View>
            <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={18} color={colors.outlineVariant} />
          </Pressable>
          <Pressable style={styles.entryRow} onPress={() => router.push("/office-tools")} accessibilityRole="button" accessibilityLabel={t("premium.officeToolsEntry")}>
            <Ionicons name="briefcase-outline" size={22} color={colors.secondary} />
            <View style={styles.entryText}>
              <Text style={styles.entryTitle}>{t("premium.officeToolsEntry")}</Text>
              <Text style={styles.entrySub}>{t("premium.officeToolsEntrySub")}</Text>
            </View>
            <Ionicons name={isArabic ? "chevron-back" : "chevron-forward"} size={18} color={colors.outlineVariant} />
          </Pressable>
        </View>
      ) : null}

      {/* الباقات مرتّبة حسب الجمهور حتى لا يرى المستخدم ما لا يخصه. */}
      {SECTIONS.map((section) => {
        const ids = visiblePlanIds(section.planIds);
        if (ids.length === 0) return null;
        return (
          <View key={section.key} style={styles.section}>
            <Text style={styles.sectionTitle}>{t(section.titleKey)}</Text>
            {ids.map((id) => {
              const plan = PLANS.find((p) => p.id === id);
              return plan ? <PlanCard key={plan.id} plan={plan} /> : null;
            })}
          </View>
        );
      })}

      <Pressable style={styles.compareToggle} onPress={() => setShowCompare((s) => !s)} accessibilityRole="button" accessibilityState={{ expanded: showCompare }} accessibilityLabel={showCompare ? t("premium.compareHide") : t("premium.compareShow")}>
        <Ionicons name="git-compare-outline" size={16} color={colors.secondary} />
        <Text style={styles.compareToggleText}>{showCompare ? t("premium.compareHide") : t("premium.compareShow")}</Text>
      </Pressable>
      {showCompare ? <CompareTable /> : null}

      <HowCard />
      <FaqCard />

      {!loading && !isPremium && !requestPending ? (
        <>
          <PaymentBox />
          {flash ? (
            <View style={[styles.flashCard, flash.kind === "error" ? styles.flashError : styles.flashSuccess]}>
              <Ionicons
                name={flash.kind === "error" ? "close-circle-outline" : "checkmark-circle-outline"}
                size={22}
                color={flash.kind === "error" ? colors.error : colors.success}
              />
              <Text style={styles.flashText}>{flash.text}</Text>
            </View>
          ) : null}
          <PrimaryButton
            label={selectedPlan === "free" ? t("premium.freePlanLabel") : t("premium.payLabel", { price: selectedPlanPrice })}
            onPress={handleSubscribe}
            loading={submitting}
            disabled={!canSubmit}
            style={{ marginTop: spacing.md }}
          />
        </>
      ) : null}

      <Text style={styles.note}>{t("premium.note")}</Text>
    </ScrollView>
  );
}

function createStyles(isArabic: boolean, bottomInset: number) {
  const dir = isArabic ? "row-reverse" : "row";
  const align = isArabic ? "right" : "left";
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    // أسفل الشاشة: يُضاف inset شريط النظام حتى لا يُقتطع آخر عنصر ( safezone ).
    content: { padding: spacing.containerMargin, paddingBottom: bottomInset + spacing.lg },
    header: { alignItems: "center", marginTop: spacing.lg, marginBottom: spacing.lg, gap: spacing.sm },
    title: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
    subtitle: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center" },
    benefitsCard: {
      backgroundColor: colors.secondaryContainer,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.lg,
      gap: spacing.sm,
    },
    benefitsTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSecondaryContainer, textAlign: align },
    benefitRow: { flexDirection: dir, alignItems: "center", gap: spacing.sm },
    benefitText: { fontSize: typography.bodyMd.fontSize, color: colors.onSecondaryContainer, flex: 1, textAlign: align },

    entryCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.lg,
      paddingHorizontal: spacing.md,
      marginBottom: spacing.lg,
    },
    entryRow: { flexDirection: dir, alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
    entryText: { flex: 1 },
    entryTitle: { fontSize: typography.bodyLg.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: align },
    entrySub: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: align, marginTop: 2 },

    section: { marginBottom: spacing.lg },
    sectionTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.onSurfaceVariant,
      textAlign: align,
      marginBottom: spacing.sm,
    },

    planCard: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.md,
      backgroundColor: colors.surfaceContainerLowest,
      position: "relative",
      overflow: "hidden",
      gap: spacing.sm,
    },
    planCardActive: { borderColor: colors.secondary, borderWidth: 2 },
    accentBar: { position: "absolute", top: 0, left: 0, right: 0, height: 4 },

    planHeader: { flexDirection: dir, alignItems: "center", gap: spacing.md, marginTop: spacing.xs },
    planHeadText: { flex: 1 },
    planName: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: align },
    priceRow: { flexDirection: dir, alignItems: "baseline", gap: 4, marginTop: 2, flexWrap: "wrap" },
    priceFree: { fontSize: typography.priceLg.fontSize, fontWeight: "700", color: colors.success },
    priceAmount: { fontSize: typography.priceLg.fontSize, fontWeight: "700", color: colors.onSurface },
    priceCurrency: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurfaceVariant },
    pricePeriod: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant },

    durRow: { flexDirection: dir, flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
    durChip: {
      minHeight: 44,
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.full,
      paddingVertical: 6,
      paddingHorizontal: spacing.sm,
      backgroundColor: colors.surfaceContainerLowest,
    },
    durChipActive: { borderColor: colors.secondary, backgroundColor: colors.secondaryContainer },
    durChipText: { fontSize: 12, fontWeight: "600", color: colors.onSurfaceVariant },
    durChipTextActive: { color: colors.onSecondaryContainer },

    targetRow: {
      flexDirection: dir,
      gap: spacing.xs,
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.sm,
      padding: spacing.sm,
    },
    targetLabel: { fontSize: 12, fontWeight: "700", color: colors.onSurfaceVariant },
    targetText: { fontSize: 12, color: colors.onSurface, flex: 1, textAlign: align, lineHeight: 18 },
    grantedText: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: align, lineHeight: 18 },
    limitRow: { flexDirection: dir, alignItems: "center", gap: spacing.xs },
    limitLabel: { fontSize: 12, fontWeight: "700", color: colors.onSurfaceVariant },
    limitValue: { fontSize: 12, color: colors.onSurface, flex: 1, textAlign: align },

    planFeatures: { gap: spacing.xs },
    featureRow: { flexDirection: dir, alignItems: "center", gap: spacing.sm },
    featureText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, flex: 1, textAlign: align },
    featureTextLead: { color: colors.onSurface, fontWeight: "700" },
    featureTextSoon: { color: colors.outline },
    soonChip: {
      borderRadius: radius.full,
      backgroundColor: colors.surfaceContainerHigh,
      paddingHorizontal: 6,
      paddingVertical: 1,
    },
    soonChipText: { fontSize: 12, fontWeight: "700", color: colors.onSurfaceVariant },

    freePill: {
      borderRadius: radius.full,
      backgroundColor: colors.surfaceContainerHigh,
      paddingVertical: spacing.sm,
      alignItems: "center",
      marginTop: spacing.xs,
    },
    freePillText: { fontSize: 13, fontWeight: "700", color: colors.onSurfaceVariant },

    pendingBox: {
      borderRadius: radius.md,
      backgroundColor: colors.secondaryContainer,
      padding: spacing.sm,
      gap: 4,
      marginTop: spacing.xs,
    },
    pendingBoxText: { fontSize: 13, color: colors.onSecondaryContainer, textAlign: align, flex: 1, lineHeight: 20 },
    pendingBoxHint: { fontSize: 12, color: colors.onSecondaryContainer, textAlign: align, lineHeight: 17 },

    payBox: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.lg,
      padding: spacing.md,
      backgroundColor: colors.surfaceContainerLowest,
      gap: spacing.sm,
      marginBottom: spacing.md,
    },
    payBoxTitle: { fontSize: 14, fontWeight: "700", color: colors.onSurface, textAlign: align },
    payBoxSub: { fontSize: 12, color: colors.onSurfaceVariant, lineHeight: 18, textAlign: align },
    bankCard: {
      backgroundColor: colors.secondaryContainer,
      borderRadius: radius.md,
      padding: spacing.sm,
      gap: 4,
    },
    bankLine: { fontSize: 13, color: colors.onSecondaryContainer, textAlign: align },
    bankNone: { fontSize: 12, color: colors.onSecondaryContainer, textAlign: align, lineHeight: 18 },
    payAmountLabel: { fontSize: 13, color: colors.onSurface, textAlign: align, fontWeight: "600" },
    amountInput: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.md,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs,
      fontSize: 15,
      color: colors.onSurface,
      backgroundColor: colors.surface,
    },
    payAmountHint: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: align, lineHeight: 17 },
    payMethod: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: align },
    proofRow: {
      flexDirection: dir,
      alignItems: "center",
      gap: spacing.sm,
      borderRadius: radius.md,
      backgroundColor: colors.surfaceContainerLow,
      padding: spacing.sm,
    },
    proofName: { fontSize: 12, color: colors.onSurface, flex: 1 },
    proofRemove: { fontSize: 12, color: colors.error, fontWeight: "600" },

    selectBtn: {
      minHeight: 48,
      flexDirection: dir,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      paddingVertical: spacing.sm + 2,
      marginTop: spacing.xs,
      backgroundColor: colors.surface,
    },
    selectBtnActive: { backgroundColor: colors.secondary, borderColor: colors.secondary },
    selectBtnText: { fontSize: 14, fontWeight: "700", color: colors.onSurfaceVariant },
    selectBtnTextActive: { color: colors.onSecondary },

    compareToggle: {
      minHeight: 48,
      flexDirection: dir,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: colors.secondary,
      paddingVertical: spacing.sm,
      marginBottom: spacing.md,
    },
    compareToggleText: { fontSize: 14, fontWeight: "700", color: colors.secondary },
    compareCard: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.lg,
      padding: spacing.sm,
      marginBottom: spacing.md,
      backgroundColor: colors.surfaceContainerLowest,
    },
    compareTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: align, marginBottom: spacing.xs },
    compareRow: { flexDirection: dir, alignItems: "center", borderBottomWidth: 1, borderBottomColor: colors.surfaceContainerHigh, paddingVertical: 6 },
    compareCell: { fontSize: 12, lineHeight: 17, textAlign: "center" },
    compareCellFeature: { flex: 1, textAlign: align, color: colors.onSurface, paddingRight: isArabic ? 0 : 4, paddingLeft: isArabic ? 4 : 0 },
    compareCellPlan: { width: 58, color: colors.onSurfaceVariant, fontWeight: "700" },
    compareSoon: { color: colors.outline, fontWeight: "600" },
    compareExcluded: { color: colors.outline },
    compareHeadCell: { fontWeight: "700", color: colors.onSurface },
    compareHeadRow: { borderBottomWidth: 1, borderBottomColor: colors.outlineVariant },
    compareBlock: { width: "100%" },
    compareNote: { fontSize: 13, lineHeight: 19, color: colors.onSurfaceVariant, textAlign: "center", marginTop: spacing.sm },

    howCard: {
      borderRadius: radius.lg,
      backgroundColor: colors.surfaceContainerLow,
      padding: spacing.md,
      marginBottom: spacing.md,
      gap: spacing.sm,
    },
    howTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: align },
    howRow: { flexDirection: dir, alignItems: "flex-start", gap: spacing.sm },
    howNum: {
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: colors.secondaryContainer,
      alignItems: "center",
      justifyContent: "center",
    },
    howNumText: { fontSize: 12, fontWeight: "700", color: colors.onSecondaryContainer },
    howText: { fontSize: 13, color: colors.onSurface, flex: 1, textAlign: align, lineHeight: 20 },
    faqItem: { gap: 2 },
    faqQ: { fontSize: 13, fontWeight: "700", color: colors.onSurface, textAlign: align },
    faqA: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: align, lineHeight: 18 },

    statusCard: {
      flexDirection: dir,
      alignItems: "flex-start",
      gap: spacing.sm,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.md,
      backgroundColor: colors.secondaryContainer,
    },
    statusCardError: { backgroundColor: colors.errorContainer },
    statusBody: { flex: 1, gap: 4 },
    statusTitle: { fontSize: 14, fontWeight: "700", color: colors.onSecondaryContainer, textAlign: align },
    statusTitleError: { color: colors.onErrorContainer },
    statusText: { fontSize: 13, color: colors.onSecondaryContainer, textAlign: align, lineHeight: 20 },

    activeCard: {
      flexDirection: dir,
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.sm,
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginBottom: spacing.md,
      flexWrap: "wrap",
    },
    activeText: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.success },
    activeSub: { fontSize: 12, color: colors.onSurfaceVariant, marginTop: 2 },

    flashCard: {
      flexDirection: dir,
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.sm,
      borderRadius: radius.lg,
      padding: spacing.md,
      marginTop: spacing.md,
    },
    flashError: { backgroundColor: colors.errorContainer },
    flashSuccess: { backgroundColor: colors.surfaceContainerLow },
    flashText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, flexShrink: 1, textAlign: "center" },
    note: { fontSize: 12, color: colors.outline, textAlign: "center", marginTop: spacing.md },
  });
}
