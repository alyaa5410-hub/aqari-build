import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, FlatList, Pressable, StyleSheet, ActivityIndicator, TextInput, Switch, ScrollView, Modal, Image, Linking } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { Chip } from "../../src/components/Chip";
import { SignaturePreview } from "../../src/components/SignaturePreview";
import { getDataService, toLegalDocsPath } from "../../src/lib/dataService";
import { isCurrentlyFeatured, isLifetimePremium, LIFETIME_PREMIUM_UNTIL, ROYA_OFFICE_EMAIL } from "../../src/lib/featured";
import {
  LIFETIME_DURATION_DAYS,
  PLAN_PRICE_USD,
  PLAN_MONTHLY_PRICE_USD,
  PLAN_DURATION_OPTIONS_DAYS,
  PLAN_DEFAULT_DURATION_DAYS,
  type PremiumPlanId,
  ESCROW_COMMISSION_PERCENT,
} from "../../src/lib/freeLimits";
import { STAGE_ORDER, canHaveTransactions } from "../../src/lib/gating";
import { formatPrice } from "../../src/lib/format";
import { sumByCurrency } from "../../src/lib/currencyTotals";
import { toWhatsAppNumber } from "../../src/lib/platformContact";
import { scoreFlagAnomaly, describeFlagAnomaly } from "../../src/lib/anomaly";
import { notifyAlert, confirmAndRun } from "../../src/lib/dialogs";
import type { Deal, Listing, Office, OfficeRegistration, PremiumRequest, Profile, CircumventionFlag, LawyerVerification, ReportedAccount, PlatformStaffMember, PlatformStaffRole, PlatformStaffService, FinancialTransaction, PlatformBankAccount, DealWitness, PendingApprovalCounts, Currency, EscrowPayoutReceipt, PayoutPayee, SupportTicket, SupportTicketReply } from "../../src/lib/types";
import { SUPPORT_CATEGORY_LABEL_KEY, SUPPORT_STATUS_LABEL_KEY, SupportPriorityBadge } from "../../src/components/supportTicketUi";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { sectionToApply } from "../../src/lib/adminSection";
import { humanErrorMessage } from "../../src/components/humanError";
import { normalizeBankReference } from "../../src/lib/payments";
import type { PayoutTransferConfirmation } from "../../src/lib/types";

// فقط الأدوار ذات مدخل فعلي في اللوحة؛ منح admin/auditor/support كان
// «منظرًا» إذ لا قسم يفتح لها (الأدمن الكامل عبر profiles.is_admin).
const STAFF_ROLES: PlatformStaffRole[] = ["verifier"];
const ADMIN_SECTION_KEY = "aqari:adminSection";

const ROLE_LABELS: Record<PlatformStaffRole, string> = {
  admin: "admin.roleAdmin",
  verifier: "admin.roleVerifier",
  auditor: "admin.roleAuditor",
  support: "admin.roleSupport",
};

const STAGE_LABELS: Record<Deal["stage"], string> = {
  browsing: "deals.stage.browsing",
  interested: "deals.stage.interested",
  viewing_requested: "deals.stage.viewingRequested",
  offer_submitted: "deals.stage.offerSubmitted",
  offer_rejected: "deals.stage.offerRejected",
  offer_accepted: "deals.stage.offerAccepted",
  deposit_paid: "deals.stage.depositPaid",
  contract_generated: "deals.stage.contractGenerated",
  cancelled: "deals.stage.cancelled",
};

// فقط الخدمات ذات قسم فعلي؛ listings/users/whatsapp بلا واجهة كادر.
const STAFF_SERVICES: PlatformStaffService[] = ["meetings", "financial"];

// سبب إغلاق الإعلان يُميَّز في اللوحة (بيع عبر المنصة / إغلاق إداري / إشراف /
// المالك / أرشفة) بدل حشده كله في كلمة "closed".
const CLOSE_REASON_LABELS: Record<NonNullable<Listing["closedReason"]>, string> = {
  sold: "admin.reasonSold",
  admin: "admin.reasonAdmin",
  owner: "admin.reasonOwner",
  moderation: "admin.reasonModeration",
  archived: "admin.reasonArchived",
};

const SERVICE_LABELS: Record<PlatformStaffService, string> = {
  meetings: "admin.svcMeetings",
  whatsapp: "admin.svcWhatsapp",
  financial: "admin.svcFinancial",
  listings: "admin.svcListings",
  users: "admin.svcUsers",
};

const TXN_KIND_LABELS: Record<FinancialTransaction["kind"], string> = {
  deposit: "admin.txnKind.deposit",
  purchase_price: "admin.txnKind.purchase_price",
  rent_security_deposit: "admin.txnKind.rent_security_deposit",
  rent_advance: "admin.txnKind.rent_advance",
  commission: "admin.txnKind.commission",
  lawyer_fee: "admin.txnKind.lawyer_fee",
  refund: "admin.txnKind.refund",
  correction: "admin.txnKind.correction",
};

const TXN_STATUS_LABELS: Record<FinancialTransaction["status"], string> = {
  pending: "admin.txnStatus.pending",
  proof_uploaded: "admin.txnStatus.proof_uploaded",
  under_verification: "admin.txnStatus.under_verification",
  verified: "admin.txnStatus.verified",
  approved_for_release: "admin.txnStatus.approved_for_release",
  released: "admin.txnStatus.released",
  rejected: "admin.txnStatus.rejected",
  expired: "admin.txnStatus.expired",
  cancelled: "admin.txnStatus.cancelled",
  refund_pending: "admin.txnStatus.refund_pending",
  refunded: "admin.txnStatus.refunded",
  // حالتان تاريخيتان قبل سياسة الاسترداد الدائم تُعرضان بمعنى صادق،
  // لا «تم التحقق» أبدًا (شرط مجلس 2026-12-23): المعلّقة بانتظار
  // الاسترداد، والمنفذة مصادرة تاريخية صريحة.
  forfeit_pending: "admin.txnStatus.forfeit_pending",
  forfeited: "admin.txnStatus.forfeited",
};

async function fileToBase64(uri: string): Promise<string> {
  if (uri.startsWith("data:")) {
    return uri.slice(uri.indexOf(",") + 1);
  }
  const response = await fetch(uri);
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.includes(",") ? result.slice(result.indexOf(",") + 1) : result);
    };
    reader.onerror = () => reject(new Error("file_read_failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * لوحة إدارة المنصة — لم تكن موجودة إطلاقًا. تحتاجها لإدارة المنصة عمومًا،
 * وتحديدًا: تفعيل "حساب/مكتب مميز" وتمييز أي إعلان يدويًا حسب رؤيتك، دون
 * انتظار بوابة دفع فعلية (غير مربوطة بعد). الحقول المعنية (offices.is_premium/
 * premium_until، listings.featured_until) كانت مقفلة على service_role فقط؛
 * أضفنا مسارًا موازيًا آمنًا: أي مستخدم authenticated مُعلَّم is_admin=true في
 * profiles يُعامَل بنفس الثقة لهذه الحقول تحديدًا (انظر offices_guard.sql
 * وlisting_guard.sql). الخادم يفرض هذا فعليًا (RLS + triggers) — هذه الشاشة
 * تُخفى فقط عن غير المديرين، ولا تُمنح الصلاحية بنفسها.
 *
 * ⚠️ تفعيل is_admin نفسه لا يمكن أن يتم من هذه الشاشة أو أي شاشة أخرى في
 * التطبيق عمدًا — يُفعَّل فقط يدويًا عبر SQL مباشر من صاحب المشروع (Supabase
 * Studio أو أداة SQL)، لأن السماح بتفعيله ذاتيًا من داخل التطبيق يعني أن أي
 * مستخدم يمكنه منح نفسه صلاحيات المدير الكاملة.
 */
export default function AdminScreen() {
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  // حشوة سفلية تُحسب من آلة الجهاز: بدونها تختفي آخر صفوف كل قسم (بما فيها
  // «الموظفون») خلف شريط التنقل السفلي فيُصبح آخر زر غير قابل للضغط.
  const insets = useSafeAreaInsets();
  const dateLocale = isArabic ? "ar-SD-u-ca-gregory" : "en-US";
  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(dateLocale);
  const fmtDateTime = (iso: string) => new Date(iso).toLocaleString(dateLocale);
  // تأكيد موحّد للإجراءات الحساسة التي كانت تُنفَّذ بضغطة واحدة.
  const confirmAction = (title: string, label: string, fn: () => void, destructive = true) =>
    confirmAndRun(title, t("admin.confirmGenericMsg"), label, fn, destructive);
  const listContentStyle = useMemo(
    () => [styles.content, { paddingBottom: insets.bottom + 120 }],
    [styles, insets.bottom]
  );

  const [profile, setProfile] = useState<Profile | null>(null);
  // قسم الإدارة واحد من قائمة ثابتة — نتحقق من القيمة القادمة من الرابط قبل قبولها،
  // لأن useLocalSearchParams يأتي من نص يمرره الإشعار (nav.params) لا من مصادقة.
  const SECTIONS = [
    "flags", "reported", "listings", "offices", "registrations",
    "lawyers", "premium", "support", "financial", "payouts", "staff", "users", "meetings", "requests",
  ] as const;
  type AdminSection = (typeof SECTIONS)[number];
  const { section: sectionParam } = useLocalSearchParams<{ section?: string }>();
  const requestedSection = (
    SECTIONS as readonly string[]
  ).includes(String(sectionParam ?? ""))
    ? (String(sectionParam) as AdminSection)
    : null;
  const [section, setSection] = useState<AdminSection>("flags");
  // آخر قسم قادم من الرابط طبّقناه فعليًا. نطبّق قسم الإشعار مرّة واحدة فقط
  // (أو عند تغيّر قيمته)، فلا يُعاد فرضه على كل إعادة تحميل/تركيز ويفقد الأدمن
  // القسم الذي انتقل إليه يدويًا. القرار في دالة نقية مُختبَرة (adminSection).
  const appliedSectionParam = useRef<string | null>(null);
  // نستعيد آخر قسم اختاره الأدمن، لكن قسم الإشعار (requestedSection) له الأولوية
  // ويُطبَّق في load بعد اجتياز بوابة الصلاحية.
  const [sectionRestored, setSectionRestored] = useState(false);
  const sectionRestoreStarted = useRef(false);
  useEffect(() => {
    if (sectionRestoreStarted.current) return;
    sectionRestoreStarted.current = true;
    AsyncStorage.getItem(ADMIN_SECTION_KEY)
      .then((raw) => {
        if (!raw || requestedSection) return;
        if ((SECTIONS as readonly string[]).includes(raw)) {
          setSection(raw as AdminSection);
        }
      })
      .catch(() => {})
      .finally(() => setSectionRestored(true));
  }, [requestedSection]);
  useEffect(() => {
    if (!sectionRestored) return;
    AsyncStorage.setItem(ADMIN_SECTION_KEY, section).catch(() => {});
  }, [section, sectionRestored]);
  // عدّاد الطوابير المعلّقة. مصدره استعلام منفصل عن تحميل الصفوف، ويُعاد
  // تحميله مع كل تركيز للشاشة حتى ينقص الرقم فور اعتماد الأدمن لطلب.
  const [counts, setCounts] = useState<PendingApprovalCounts>({
    lawyerVerifications: 0,
    officeRegistrations: 0,
    premiumRequests: 0,
    openFlags: 0,
    cancellationContested: 0,
    total: 0,
  });
  const [listings, setListings] = useState<Listing[]>([]);
  const [offices, setOffices] = useState<Office[]>([]);
  const [users, setUsers] = useState<Profile[]>([]);
  const [registrations, setRegistrations] = useState<OfficeRegistration[]>([]);
  const [lawyerVerifications, setLawyerVerifications] = useState<LawyerVerification[]>([]);
  const [premiumRequests, setPremiumRequests] = useState<PremiumRequest[]>([]);
  // مرحلة 12: طابور الدعم مرتب خادميًا بالأولوية + خيط التذكرة المفتوحة.
  const [supportQueue, setSupportQueue] = useState<SupportTicket[]>([]);
  const [openSupportTicketId, setOpenSupportTicketId] = useState<string | null>(null);
  const [supportReplies, setSupportReplies] = useState<SupportTicketReply[]>([]);
  const [supportReplyText, setSupportReplyText] = useState("");
  const [propertyRequests, setPropertyRequests] = useState<import("../../src/lib/types").PropertyRequest[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [staff, setStaff] = useState<PlatformStaffMember[]>([]);
  const [txns, setTxns] = useState<FinancialTransaction[]>([]);
  const [staffTarget, setStaffTarget] = useState<string | null>(null);
  const [staffRole, setStaffRole] = useState<PlatformStaffRole>("verifier");
  const [staffService, setStaffService] = useState<string>("");
  const [staffQuery, setStaffQuery] = useState("");
  const [flags, setFlags] = useState<CircumventionFlag[]>([]);
  const [contested, setContested] = useState<import("../../src/lib/types").DealCancellationRequest[]>([]);
  const [reportedAccounts, setReportedAccounts] = useState<ReportedAccount[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [warningNotes, setWarningNotes] = useState<Record<string, string>>({});
  const [listingCloseNotes, setListingCloseNotes] = useState<Record<string, string>>({});
  /** عدد بلاغات كل مبلِّغ سابقة للبلاغ قيد العرض — يُمرَّر للكشف الآلي للشذوذ. */
  const [flagCountsByReporter, setFlagCountsByReporter] = useState<Record<string, number>>({});
  const [flagDealTitles, setFlagDealTitles] = useState<Record<string, string>>({});
  const [regNotes, setRegNotes] = useState<Record<string, string>>({});
  const [lawNotes, setLawNotes] = useState<Record<string, string>>({});
  const [premiumNotes, setPremiumNotes] = useState<Record<string, string>>({});
  const [premiumDuration, setPremiumDuration] = useState<Record<string, number>>({});
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  const [userNotes, setUserNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [royaPremiumEnabled, setRoyaPremiumEnabled] = useState(true);
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [savingWhatsapp, setSavingWhatsapp] = useState(false);
  const [platformBank, setPlatformBank] = useState<PlatformBankAccount | null>(null);
  const [platformBankForm, setPlatformBankForm] = useState({ account: "", iban: "", bankName: "", holder: "", shortRef: "" });
  const [savingPlatformBank, setSavingPlatformBank] = useState(false);
  const [isVerifier, setIsVerifier] = useState(false);
  // كادر خدمة (مثل 'meetings') ليس مديرًا ولا «verifier»: يُمنح مدخلًا محدودًا
  // لقسم خدمته فقط بدل الحجب الكامل (الخادم يسمح له بعملياته عبر fn_staff_has_service).
  const [limitedStaff, setLimitedStaff] = useState(false);
  const [verifyNotes, setVerifyNotes] = useState<Record<string, string>>({});
  const [verifyChecks, setVerifyChecks] = useState<Record<string, { amountMatches: boolean; referenceMatches: boolean; accountMatches: boolean }>>({});
  const [refundModes, setRefundModes] = useState<Record<string, boolean>>({});
  const [refundReasons, setRefundReasons] = useState<Record<string, string>>({});
  const [voidModes, setVoidModes] = useState<Record<string, boolean>>({});
  const [voidReasons, setVoidReasons] = useState<Record<string, string>>({});
  const [proofUrls, setProofUrls] = useState<Record<string, string | null>>({});
  const [openProof, setOpenProof] = useState<string | null>(null);
  const [lawyerDocPreview, setLawyerDocPreview] = useState<string | null>(null);
  // bucket legal-docs is private (20260929_legal_docs_private.sql), so the stored
  // license_image_url is a storage path. Resolve a short-lived signed URL per
  // verification so the admin can still see the proof. Admins are entitled by
  // legal_docs_select_privileged.
  const [lawyerDocUrls, setLawyerDocUrls] = useState<Record<string, string>>({});
  const [meetingWitnesses, setMeetingWitnesses] = useState<Record<string, DealWitness[]>>({});
  const [meetingLinkInputs, setMeetingLinkInputs] = useState<Record<string, string>>({});
  const [meetingConfirmRequest, setMeetingConfirmRequest] = useState<Record<string, boolean>>({});
  const [payoutReceipts, setPayoutReceipts] = useState<Record<string, any[]>>({});
  const [payoutNote, setPayoutNote] = useState<Record<string, string>>({});
  // SR-01: مرجع التحويل البنكي ومبلغه وعملته المؤكدة عند تسجيل التحويل.
  const [payoutBankRef, setPayoutBankRef] = useState<Record<string, string>>({});
  const [payoutAmountConfirmed, setPayoutAmountConfirmed] = useState<Record<string, string>>({});
  const [payoutCurrencyConfirmed, setPayoutCurrencyConfirmed] = useState<Record<string, string>>({});
  const [payoutProofUri, setPayoutProofUri] = useState<Record<string, string>>({});
  const [payoutLoading, setPayoutLoading] = useState<Record<string, boolean>>({});

  const collectTxns = useCallback(
    async (dls: Deal[]) => {
      // نُحمّل المعاملات لكل صفقة يمكن أن تحمل دفعة (من offer_accepted وما بعدها،
      // أو ملغاة) — كانت مقيّدة بـ deposit_paid فيتعذّر على المشغّل رؤية الدفعات
      // المعلّقة عند offer_accepted التي لا تبلغ deposit_paid إلا باعتماده (جمود).
      const escrowDlts = dls.filter((d) => canHaveTransactions(d.stage));
      const allTxns = await Promise.all(
        escrowDlts.map((d) => svc.listTransactionsForDeal(d.id).catch(() => [] as FinancialTransaction[]))
      );
      setTxns(allTxns.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    },
    [svc]
  );

  const seedMeetings = useCallback(
    async (dls: Deal[]) => {
      const md = dls.filter(
        (d) => d.meetingRequired !== false && d.stage !== "cancelled" && STAGE_ORDER.indexOf(d.stage) >= STAGE_ORDER.indexOf("deposit_paid")
      );
      setMeetingLinkInputs(Object.fromEntries(md.map((d) => [d.id, d.meetingLink ?? ""])));
      const witRows = await Promise.all(
        md.map((d) => svc.listDealWitnesses(d.id).catch(() => [] as DealWitness[]))
      );
      setMeetingWitnesses(Object.fromEntries(md.map((d, i) => [d.id, witRows[i]])));
    },
    [svc]
  );

  const loadData = useCallback(async () => {
    const p = await svc.getProfile(svc.currentUserId);
    setProfile(p);
    const myRoles = await svc.myStaffRoles().catch(() => [] as PlatformStaffRole[]);
    const myServices = await svc.myStaffServices().catch(() => [] as string[]);
    const verifierFinancial = !p?.isAdmin && myRoles.includes("verifier") &&
      (myServices.length === 0 || myServices.includes("financial"));
    const verifierOnly = verifierFinancial;
    // كادر الخدمات: 'meetings' يفتح قسم الاجتماعات، و'financial' يفتح المالي —
    // بمدخل محدود. هذا يطابق ما يسمح به الخادم (fn_user_is_staff /
    // fn_staff_has_service) بدل حجب كادر فعّال تمامًا عن لوحة إدارته.
    const meetingsOnly = !p?.isAdmin && !verifierOnly && myServices.includes("meetings");
    const financialOnly = !p?.isAdmin && !verifierOnly && !meetingsOnly && myServices.includes("financial");
    const staffLimited = verifierOnly || meetingsOnly || financialOnly;
    setIsVerifier(verifierOnly);
    setLimitedStaff(meetingsOnly || financialOnly);
    if (!p?.isAdmin && !staffLimited) {
      setLoading(false);
      return;
    }
    // قسم مضمّن في الرابط (من إشعار «طلب بانتظار الاعتماد»): يُطبَّق بعد
    // اجتياز بوابة الصلاحية فقط، فلا يفتح قسماً لمستخدم لم يجتز البوابة.
    if (requestedSection) {
    const toApply = sectionToApply(sectionParam, SECTIONS, appliedSectionParam.current);
    if (toApply) {
      setSection(toApply as AdminSection);
      appliedSectionParam.current = toApply;
    }
  }
    if (staffLimited) {
      // مدخل محدود: verifier → المالي، كادر meetings → الاجتماعات، كادر
      // financial → المالي. يقرأ الصفقات ضمن ما تسمح به RLS تمامًا كما كان.
      const limitedSection: AdminSection = meetingsOnly ? "meetings" : "financial";
      setSection(limitedSection);
      try {
        const [dls, profiles, pending] = await Promise.all([
          svc.listAllDeals(),
          svc.listAllProfiles().catch(() => [] as Profile[]),
          svc.pendingApprovalCounts(),
        ]);
        setDeals(dls);
        // الكادر يرى طابوره فقط؛ بقية الأرقام صفر عمداً حتى لا يظن أن هناك
        // طلبات في أقسام لا يستطيع فتحها أصلاً.
        setCounts({ ...pending, lawyerVerifications: 0, officeRegistrations: 0, premiumRequests: 0, openFlags: 0 });
        setOwnerNames(Object.fromEntries(profiles.map((pr) => [pr.id, pr.fullName])));
        if (!meetingsOnly) await collectTxns(dls);
        await seedMeetings(dls);
      } catch (e) {
        notifyAlert(
          t("common.opFail", { action: meetingsOnly ? t("admin.tabMeetings") : t("admin.tabFinancial") }),
          humanErrorMessage(e, t, t("admin.decisionFail"))
        );
      } finally {
        setLoading(false);
      }
      return;
    }
    const [l, o, regs, lvs, prs, profiles, dls, fls, reported, st, pending] = await Promise.all([
      svc.listAllListingsForAdmin(),
      svc.listAllOffices(),
      svc.listAllOfficeRegistrations(),
      svc.listAllLawyerVerifications(),
      svc.listAllPremiumRequests(),
      svc.listAllProfiles(),
      svc.listAllDeals(),
      svc.listCircumventionFlags(),
      svc.listReportedAccounts(),
      svc.listStaff(),
      svc.pendingApprovalCounts(),
    ]);
    setContested(await svc.listContestedCancellations().catch(() => []));
    setPropertyRequests(await svc.listOpenPropertyRequests().catch(() => []));
    setSupportQueue(await svc.adminSupportQueue().catch(() => [] as SupportTicket[]));
    setListings(l);
    setOffices(o);
    setRegistrations(regs);
    setLawyerVerifications(lvs);
    setCounts(pending);
    // Sign each uploaded proof so the admin thumbnails/modal can render it.
    const signed: Record<string, string> = {};
    await Promise.all(
      lvs.map(async (v) => {
        const path = toLegalDocsPath(v.licenseImageUrl);
        if (!path) return;
        try {
          signed[v.id] = await svc.getLawyerDocumentSignedUrl(path, 900);
        } catch {
          // No entitlement or object missing — leave it unsigned; the UI shows
          // the "proof missing" state rather than a broken image.
        }
      })
    );
    setLawyerDocUrls(signed);
    setPremiumRequests(prs);
    setOwnerNames(Object.fromEntries(profiles.map((pr) => [pr.id, pr.fullName])));
    setUsers(profiles);
    setDeals(dls);
    setStaff(st);
    await collectTxns(dls);
    await seedMeetings(dls);
    setFlags(fls);
    setReportedAccounts(reported);
    const dealTitles: Record<string, string> = {};
    for (const f of fls) {
      if (!f.dealId) continue;
      const deal = dls.find((d) => d.id === f.dealId);
      if (deal) {
        const listing = await svc.getListing(deal.listingId);
        if (listing) dealTitles[f.id] = listing.title;
      }
    }
    setFlagDealTitles(dealTitles);
    setRoyaPremiumEnabled(await svc.getRoyaPremiumEnabled());
    setWhatsappNumber(await svc.getWhatsappLeadNumber());
    setPlatformBank(await svc.platformBankAccount());
    // عدّاد بلاغات كل مبلِّغ السابقة (لاتجاه شذوذ التضخيم). مُسمّى باسم مختلف
    // عن counts (عدّاد الطوابير في الحالة) حتى لا يظنّ أحد أن هذا يملأ نفسه.
    const perReporter: Record<string, number> = {};
    for (const f of fls) {
      if (!perReporter[f.reportedBy]) perReporter[f.reportedBy] = 0;
      perReporter[f.reportedBy] += 1;
    }
    setFlagCountsByReporter(perReporter);
    setLoading(false);
  }, [collectTxns, requestedSection]);

  // غلاف واحد لكل مسارات التحميل: كان setLoading(false) في نهاية النجاح فقط،
  // فأي رفض من أي استعلام ضمن Promise.all العشرة يعني دوّارة لا تنتهي.
  // الآن الإمساك في finally دائمًا، مع حالة خطأ + زر إعادة تحميل.
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      await loadData();
    } catch (e) {
      setLoadError(t("mylistings.genericError"));
      notifyAlert(t("admin.error"), humanErrorMessage(e, t, t("mylistings.genericError")));
    } finally {
      setLoading(false);
    }
  }, [loadData, t]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  useEffect(() => {
    if (section !== "payouts") return;
    deals
      .filter((d) => d.stage === "contract_generated")
      .slice(0, 40)
      .forEach((d) => { void loadPayoutReceipts(d.id); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const featureListing = (listingId: string, days: number | null) =>
    confirmAction(t("admin.featureAction"), t("admin.featureAction"), () => void featureListingRun(listingId, days), days !== null);
  const featureListingRun = async (listingId: string, days: number | null) => {
    setBusyId(listingId);
    try {
      const featuredUntil = days ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString() : null;
      const updated = await svc.setListingFeatured(listingId, featuredUntil);
      setListings((prev) => prev.map((l) => (l.id === listingId ? updated : l)));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.featureAction") }), humanErrorMessage(e, t, t("admin.updateFail")));
    } finally {
      setBusyId(null);
    }
  };

  const premiumOffice = (officeId: string, premiumUntil: string | null) =>
    confirmAction(t("admin.premiumAction"), t("admin.premiumAction"), () => void premiumOfficeRun(officeId, premiumUntil), premiumUntil === null);
  const premiumOfficeRun = async (officeId: string, premiumUntil: string | null) => {
    setBusyId(officeId);
    try {
      const updated = await svc.setOfficePremium(officeId, premiumUntil !== null, premiumUntil);
      setOffices((prev) => prev.map((o) => (o.id === officeId ? updated : o)));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.premiumAction") }), humanErrorMessage(e, t, t("admin.updateFail")));
    } finally {
      setBusyId(null);
    }
  };

  const toggleRoyaPremium = async (value: boolean) => {
    setBusyId("roya");
    try {
      await svc.setRoyaPremiumEnabled(value);
      setRoyaPremiumEnabled(value);
      const fresh = await svc.listAllOffices();
      setOffices(fresh);
      notifyAlert(t("common.opDone", { action: t("admin.royaAction") }), value ? t("admin.royaEnabled") : t("admin.royaDisabled"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.royaAction") }), humanErrorMessage(e, t, t("admin.updateFail")));
    } finally {
      setBusyId(null);
    }
  };

  const grantStaffRole = () => {
    if (!staffTarget) {
      notifyAlert(t("admin.selectUser"), t("admin.selectUser"));
      return;
    }
    confirmAction(t("admin.grantButton"), t("admin.grantButton"), () => void grantStaffRoleRun(), false);
  };
  const grantStaffRoleRun = async () => {
    if (!staffTarget) return;
    setBusyId(`grant:${staffTarget}:${staffRole}`);
    try {
      await svc.grantStaff(staffTarget, staffRole, staffService);
      const fresh = await svc.listStaff();
      setStaff(fresh);
      notifyAlert(t("common.opDone", { action: t("admin.grantRoleAction") }), t("admin.grantDoneMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.grantRoleAction") }), humanErrorMessage(e, t, t("admin.updateFail")));
    } finally {
      setBusyId(null);
    }
  };

  const revokeStaffRole = (userId: string, role: PlatformStaffRole) =>
    confirmAction(t("admin.revokeRole"), t("admin.revokeRole"), () => void revokeStaffRoleRun(userId, role));
  const revokeStaffRoleRun = async (userId: string, role: PlatformStaffRole) => {
    setBusyId(`revoke:${userId}:${role}`);
    try {
      await svc.revokeStaff(userId, role);
      const fresh = await svc.listStaff();
      setStaff(fresh);
      notifyAlert(t("common.opDone", { action: t("admin.revokeRoleAction") }), t("admin.revokeDoneMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.revokeRoleAction") }), humanErrorMessage(e, t, t("admin.updateFail")));
    } finally {
      setBusyId(null);
    }
  };

  const saveWhatsappNumber = async () => {
    // الفارغ = تعطيل الزر. غير الفارغ: يُطبَّع إلى صيغة دولية بلا + ولا أصفار.
    const raw = whatsappNumber.trim();
    const normalized = raw ? toWhatsAppNumber(raw) : "";
    if (raw && normalized.length < 9) {
      notifyAlert(t("admin.error"), t("admin.whatsappInvalid"));
      return;
    }
    setSavingWhatsapp(true);
    try {
      await svc.setWhatsappLeadNumber(normalized);
      setWhatsappNumber(normalized);
      notifyAlert(t("common.opDone", { action: t("admin.whatsappAction") }), t("admin.whatsappSavedMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.whatsappAction") }), humanErrorMessage(e, t, t("admin.whatsappSaveFail")));
    } finally {
      setSavingWhatsapp(false);
    }
  };


  const loadPayoutReceipts = async (dealId: string) => {
    setPayoutLoading((p) => ({ ...p, [dealId]: true }));
    try {
      const svc = getDataService();
      const list = await svc.listPayoutReceipts(dealId);
      setPayoutReceipts((prev) => ({ ...prev, [dealId]: list }));
    } catch (e) {
      notifyAlert(t('admin.opFailedTitle'), humanErrorMessage(e, t));
    } finally {
      setPayoutLoading((p) => ({ ...p, [dealId]: false }));
    }
  };

  const pickPayoutProof = async (dealId: string) => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'], copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const mime = asset.mimeType ?? (asset.uri.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg");
      setPayoutProofUri((p) => ({ ...p, [dealId]: `${asset.uri}|${mime}` }));
    } catch (e) {
      notifyAlert(t('admin.opFailedTitle'), humanErrorMessage(e, t));
    }
  };

  // SR-01: حقول التحويل المؤكدة (مرجع/مبلغ/عملة) — تُتحقق قبل التأكيد والرفع.
  const payoutTransferFor = (dealId: string, payee: PayoutPayee): PayoutTransferConfirmation | null => {
    const key = `${dealId}:${payee}`;
    const bankReference = (payoutBankRef[key] ?? "").trim();
    const amountConfirmed = Number(
      (payoutAmountConfirmed[key] ?? "")
        .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
        .replace(/٫/g, ".")
        .replace(/,/g, ""),
    );
    const deal = deals.find((d) => d.id === dealId);
    const listingCurrency = listings.find((l) => l.id === deal?.listingId)?.currency ?? "";
    const currency = (payoutCurrencyConfirmed[key] ?? listingCurrency).trim();
    if (!normalizeBankReference(bankReference) || !Number.isFinite(amountConfirmed) || amountConfirmed <= 0 || !currency) {
      notifyAlert(t('admin.opFailedTitle'), t("pays.payoutTransferFieldsRequired"));
      return null;
    }
    return { bankReference, amountConfirmed, currency };
  };

  const sendPayout = (dealId: string, payee: PayoutPayee) => {
    if (!payoutTransferFor(dealId, payee)) return;
    confirmAction(t("admin.payoutRecordTransfer"), t("admin.payoutRecordTransfer"), () => void sendPayoutRun(dealId, payee), false);
  };
  const sendPayoutRun = async (dealId: string, payee: PayoutPayee) => {
    try {
      setBusyId(`payout:${dealId}:${payee}`);
      const svc = getDataService();
      const note = payoutNote[`${dealId}:${payee}`] ?? '';
      if (!payoutProofUri[`${dealId}:${payee}`]) {
        notifyAlert(t('admin.opFailedTitle'), t('pays.proofRequired') || 'يرجى إرفاق إيصال التحويل');
        return;
      }
      const transfer = payoutTransferFor(dealId, payee);
      if (!transfer) return;
      const [proofUri, proofMime] = payoutProofUri[`${dealId}:${payee}`].split("|");
      const base64 = await fileToBase64(proofUri);
      await svc.storePayoutProof(dealId, payee, base64, note || null, proofMime || "image/jpeg", transfer);
      setPayoutProofUri((prev) => ({ ...prev, [`${dealId}:${payee}`]: "" }));
      await loadPayoutReceipts(dealId);
      notifyAlert(t('admin.opDoneTitle'), t('admin.opDoneMsg') || 'تم');
    } catch (e) {
      notifyAlert(t('admin.opFailedTitle'), humanErrorMessage(e, t));
    } finally {
      setBusyId(null);
    }
  };


  const resendPayout = async (dealId: string, payee: PayoutPayee) => {
    try {
      setBusyId(`payoutRes:${dealId}:${payee}`);
      const svc = getDataService();
      await svc.resendPayoutNotification(dealId, payee);
      notifyAlert(t('admin.opDoneTitle'), t('admin.opDoneMsg') || 'تم');
    } catch (e) {
      notifyAlert(t('admin.opFailedTitle'), humanErrorMessage(e, t));
    } finally {
      setBusyId(null);
    }
  };

  const savePlatformBank = async () => {
    const { account, iban, bankName, holder, shortRef } = platformBankForm;
    if (!account.trim() || !bankName.trim() || !holder.trim()) {
      notifyAlert(t("admin.error"), t("pays.bankRequired"));
      return;
    }
    setSavingPlatformBank(true);
    try {
      await svc.savePlatformBankAccount({
        account: account.trim(),
        iban: iban.trim() || null,
        bankName: bankName.trim(),
        holder: holder.trim(),
        shortRef: shortRef.trim() || null,
      });
setPlatformBank(await svc.platformBankAccount().catch(() => null));
      setPlatformBankForm({ account: "", iban: "", bankName: "", holder: "", shortRef: "" });
      notifyAlert(t("common.opDone", { action: t("admin.platformBankAction") }), t("admin.platformBankSavedMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.platformBankAction") }), humanErrorMessage(e, t, t("admin.whatsappSaveFail")));
    } finally {
      setSavingPlatformBank(false);
    }
  };

  const moderateUser = (userId: string, action: "active" | "suspended" | "banned") => {
    const label = t(action === "banned" ? "admin.ban" : action === "suspended" ? "admin.suspend" : "admin.restore");
    confirmAction(label, label, () => void moderateUserRun(userId, action), action !== "active");
  };
  const moderateUserRun = async (userId: string, action: "active" | "suspended" | "banned") => {
    setBusyId(userId);
    try {
      await svc.setUserStatus(userId, action, userNotes[userId] ?? "");
      setUserNotes((prev) => ({ ...prev, [userId]: "" }));
      const feedback =
        action === "banned"
          ? t("admin.modBanned")
          : action === "suspended"
            ? t("admin.modSuspended")
            : t("admin.modRestored");
      notifyAlert(t("common.opDone", { action: t("admin.moderateAction") }), feedback);
      // إعادة تحميل كل الأقسام لعرض الحقائق المحدّثة (الحالة/الإعلانات/المكاتب).
      load();
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.moderateAction") }), humanErrorMessage(e, t, t("admin.modFail")));
    } finally {
      setBusyId(null);
    }
  };

  const warnUser = async (userId: string) => {
    const message = warningNotes[userId] ?? "";
    if (!message.trim()) {
      notifyAlert(t("admin.warnRequired"), t("admin.warnRequiredMsg"));
      return;
    }
    setBusyId(`warn:${userId}`);
    try {
      await svc.sendAdminWarning(userId, message);
      setWarningNotes((prev) => ({ ...prev, [userId]: "" }));
      notifyAlert(t("common.opDone", { action: t("admin.warnAction") }), t("admin.warnSent"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.warnAction") }), humanErrorMessage(e, t, t("admin.warnSendFail")));
    } finally {
      setBusyId(null);
    }
  };

  const adjustTrust = (userId: string, delta: number, nextScore: number) =>
    confirmAction(t("admin.trustAction"), t("admin.trustAction"), () => void adjustTrustRun(userId, delta, Math.max(0, Math.min(100, nextScore))), delta < 0);
  const adjustTrustRun = async (userId: string, delta: number, nextScore: number) => {
    setBusyId(`trust:${userId}`);
    try {
      const updated = await svc.setTrustScore(userId, nextScore);
      setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)));
      notifyAlert(t("common.opDone", { action: t("admin.trustAction") }), t("admin.trustRotated", { score: updated.trustScore }));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("admin.trustAction") }), humanErrorMessage(e, t, t("admin.trustEditFail")));
    } finally {
      setBusyId(null);
    }
  };

  const confirmBrokerToggle = (user: Profile) => {
    const next = !user.isLicensedBroker;
    const action = t(next ? "admin.brokerGrant" : "admin.brokerRevoke");
    confirmAndRun(action, t(next ? "admin.brokerGrantMsg" : "admin.brokerRevokeMsg"), action, async () => {
      setBusyId(`broker:${user.id}`);
      try {
        const updated = await svc.setBrokerLicense(user.id, next);
        setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      } catch (e) {
        notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("admin.trustEditFail")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const confirmRevokeLawyer = (user: Profile) => {
    const action = t("admin.revokeLawyerAction");
    confirmAndRun(t("admin.revokeLawyer"), t("admin.revokeLawyerMsg"), action, async () => {
      setBusyId(`lawyer:${user.id}`);
      try {
        const updated = await svc.revokeLawyer(user.id);
        setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
        notifyAlert(t("common.opDone", { action }), "");
      } catch (e) {
        notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("admin.revokeFail")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const confirmCloseListing = (listingId: string) => {
    const reason = listingCloseNotes[listingId] ?? "";
    const action = t("admin.close");
    confirmAndRun(t("admin.closeListing"), t("admin.closeListingMsg"), action, async () => {
      setBusyId(`close:${listingId}`);
      try {
        const updated = await svc.adminCloseListing(listingId, reason);
        setListings((prev) => prev.map((l) => (l.id === listingId ? updated : l)));
        setListingCloseNotes((prev) => ({ ...prev, [listingId]: "" }));
        notifyAlert(t("common.opDone", { action }), t("admin.closeSuccess"));
      } catch (e) {
        notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("admin.closeFail")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const confirmMarkListingSold = (listingId: string) => {
    const note = (listingCloseNotes[listingId] ?? "").trim() || t("admin.markSoldDefaultNote");
    const action = t("admin.markSoldButton");
    confirmAndRun(action, t("admin.markSoldMsg"), action, async () => {
      setBusyId(`sold:${listingId}`);
      try {
        const updated = await svc.markListingSold(listingId, note);
        setListings((prev) => prev.map((l) => (l.id === listingId ? updated : l)));
        setListingCloseNotes((prev) => ({ ...prev, [listingId]: "" }));
        notifyAlert(t("common.opDone", { action }), t("admin.markSoldSuccess"));
      } catch (e) {
        notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("admin.markSoldFail")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const confirmRestoreListing = (listingId: string) => {
    const action = t("admin.restoreListingButton");
    confirmAndRun(t("admin.restoreListing"), t("admin.restoreListingMsg"), action, async () => {
      setBusyId(`restore:${listingId}`);
      try {
        const updated = await svc.adminRestoreListing(listingId);
        setListings((prev) => prev.map((l) => (l.id === listingId ? updated : l)));
        notifyAlert(t("common.opDone", { action }), t("admin.restoreSuccess"));
      } catch (e) {
        notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("admin.restoreFail")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const confirmDeleteListing = (listingId: string) => {
    const action = t("admin.deleteListing");
    confirmAndRun(t("admin.deleteListing"), t("admin.deleteListingMsg"), action, async () => {
      setBusyId(`delete:${listingId}`);
      try {
        const result = await svc.adminDeleteListing(listingId);
        if (result === "deleted") {
          setListings((prev) => prev.filter((l) => l.id !== listingId));
          notifyAlert(t("common.opDone", { action }), t("admin.deleteSuccess"));
        } else {
          setListings((prev) =>
            prev.map((l) =>
              l.id === listingId
                ? { ...l, status: "closed", closedReason: l.closedReason === "sold" ? "sold" : "admin" }
                : l
            )
          );
          notifyAlert(t("common.opDone", { action }), t("admin.deleteArchivedMsg"));
        }
      } catch (e) {
        notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("admin.deleteFail")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const confirmToggleOfficeHidden = (office: Office) => {
    const next = !office.isHidden;
    const action = t(next ? "admin.hide" : "admin.show");
    confirmAndRun(t(next ? "admin.hideOffice" : "admin.showOffice"), t(next ? "admin.hideOfficeMsg" : "admin.showOfficeMsg"), action, async () => {
      setBusyId(`hide:${office.id}`);
      try {
        const updated = await svc.setOfficeHidden(office.id, next);
        setOffices((prev) => prev.map((o) => (o.id === office.id ? updated : o)));
        notifyAlert(t("common.opDone", { action }), "");
      } catch (e) {
        notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("admin.officeVisibilityFail")));
      } finally {
        setBusyId(null);
      }
    });
  };

  const decideRegistration = (registrationId: string, decision: "approved" | "rejected") => {
    const label = t(decision === "approved" ? "admin.approve" : "admin.reject");
    confirmAction(label, label, () => void decideRegistrationRun(registrationId, decision), decision !== "approved");
  };
  const decideRegistrationRun = async (registrationId: string, decision: "approved" | "rejected") => {
    setBusyId(registrationId);
    try {
      const updated = await svc.decideOfficeRegistration(registrationId, decision, regNotes[registrationId] ?? "");
      setRegistrations((prev) => prev.map((r) => (r.id === registrationId ? updated : r)));
      setRegNotes((prev) => ({ ...prev, [registrationId]: "" }));
      notifyAlert(t("common.opDone", { action: t(decision === "approved" ? "admin.approve" : "admin.reject") }), "");
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t(decision === "approved" ? "admin.approve" : "admin.reject") }), humanErrorMessage(e, t, t("admin.decisionFail")));
    } finally {
      setBusyId(null);
    }
  };

  const decideLawyer = (verificationId: string, decision: "approved" | "rejected") => {
    const label = t(decision === "approved" ? "admin.approve" : "admin.reject");
    confirmAction(label, label, () => void decideLawyerRun(verificationId, decision), decision !== "approved");
  };
  const decideLawyerRun = async (verificationId: string, decision: "approved" | "rejected") => {
    setBusyId(verificationId);
    try {
      const updated = await svc.decideLawyerVerification(verificationId, decision, lawNotes[verificationId] ?? "");
      setLawyerVerifications((prev) => prev.map((v) => (v.id === verificationId ? updated : v)));
      setLawNotes((prev) => ({ ...prev, [verificationId]: "" }));
      notifyAlert(t("common.opDone", { action: t(decision === "approved" ? "admin.approve" : "admin.reject") }), "");
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t(decision === "approved" ? "admin.approve" : "admin.reject") }), humanErrorMessage(e, t, t("admin.decisionFail")));
    } finally {
      setBusyId(null);
    }
  };

  const openPremiumProof = async (requestId: string, path: string | null) => {
    if (!path) return;
    setBusyId(`proof-${requestId}`);
    try {
      const url = await svc.getPremiumProofUrl(path);
      if (!url) {
        notifyAlert(t("admin.premiumProofMissing"), "");
        return;
      }
      await Linking.openURL(url);
    } catch {
      notifyAlert(t("common.opFail", { action: t("admin.premiumProofView") }), t("admin.decisionFail"));
    } finally {
      setBusyId(null);
    }
  };

  const decidePremium = (requestId: string, decision: "approved" | "rejected") => {
    const label = t(decision === "approved" ? "admin.approve" : "admin.reject");
    confirmAction(label, label, () => void decidePremiumRun(requestId, decision), decision !== "approved");
  };
  const decidePremiumRun = async (requestId: string, decision: "approved" | "rejected") => {
    setBusyId(requestId);
    try {
      // الافتراضي = المدة التي اختارها صاحب الطلب في شاشة الترقية (شهر / 6
      // أشهر / سنة) — ويمكن للمدير تجاوزها (مدى الحياة منحة يدوية إدارية فقط).
      const fallbackDays =
        premiumRequests.find((r) => r.id === requestId)?.requestedDurationDays ??
        PLAN_DEFAULT_DURATION_DAYS.pro;
      const durationDays = decision === "approved" ? (premiumDuration[requestId] ?? fallbackDays) : null;
      const updated = await svc.decidePremiumRequest(
        requestId,
        decision,
        durationDays,
        premiumNotes[requestId] ?? ""
      );
      setPremiumRequests((prev) => prev.map((r) => (r.id === requestId ? updated : r)));
      setPremiumNotes((prev) => ({ ...prev, [requestId]: "" }));
      notifyAlert(t("common.opDone", { action: t(decision === "approved" ? "admin.approve" : "admin.reject") }), "");
      // التفعيل يطبَّق خادميًا على المكتب وإعلاناته (fn_apply_premium_on_approval)
      // — نعيد تحميل المكاتب لعرض الحقائق المحدّثة.
      if (decision === "approved") {
        const fresh = await svc.listAllOffices();
        setOffices(fresh);
      }
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t(decision === "approved" ? "admin.approve" : "admin.reject") }), humanErrorMessage(e, t, t("admin.decisionFail")));
    } finally {
      setBusyId(null);
    }
  };

  // مرحلة 12: فتح تذكرة دعم من الطابور والرد عليها وإغلاقها.
  const openSupportOp = async (ticket: SupportTicket) => {
    setBusyId(`supportOpen:${ticket.id}`);
    try {
      const thread = await svc.getSupportTicketThread(ticket.id);
      setOpenSupportTicketId(ticket.id);
      setSupportReplies(thread.replies);
      setSupportReplyText("");
    } catch (e) {
      notifyAlert(t("admin.supportTitle"), humanErrorMessage(e, t, t("support.loadFail")));
    } finally {
      setBusyId(null);
    }
  };

  const replySupportOp = async (ticket: SupportTicket) => {
    if (!supportReplyText.trim()) return;
    setBusyId(`supportReply:${ticket.id}`);
    try {
      const reply = await svc.replySupportTicket(ticket.id, supportReplyText);
      setSupportReplies((prev) => [...prev, reply]);
      setSupportReplyText("");
      setSupportQueue((prev) => prev.map((x) => (x.id === ticket.id ? { ...x, status: "answered" as const } : x)));
    } catch (e) {
      notifyAlert(t("admin.supportTitle"), humanErrorMessage(e, t, t("support.replyFail")));
    } finally {
      setBusyId(null);
    }
  };

  const closeSupportOp = (ticket: SupportTicket) =>
    confirmAction(t("support.closeTicket"), t("support.closeTicket"), () => void closeSupportOpRun(ticket));
  const closeSupportOpRun = async (ticket: SupportTicket) => {
    setBusyId(`supportClose:${ticket.id}`);
    try {
      await svc.closeSupportTicket(ticket.id);
      setSupportQueue((prev) => prev.filter((x) => x.id !== ticket.id));
      setOpenSupportTicketId(null);
      setSupportReplies([]);
    } catch (e) {
      notifyAlert(t("admin.supportTitle"), humanErrorMessage(e, t, t("support.closeFail")));
    } finally {
      setBusyId(null);
    }
  };

  const decideFlag = (flagId: string, decision: "confirmed" | "dismissed") => {
    confirmAndRun(
      t("admin.confirmDecision"),
      decision === "confirmed" ? t("admin.confirmFlagMsg") : t("admin.dismissFlagMsg"),
      t("admin.ok"),
      async () => {
        setBusyId(flagId);
        try {
          const updated = await svc.decideCircumventionFlag(flagId, decision);
          setFlags((prev) => prev.map((f) => (f.id === flagId ? updated : f)));
          setCounts(await svc.pendingApprovalCounts().catch(() => counts));
          notifyAlert(t("common.opDone", { action: t(decision === "confirmed" ? "admin.confirmFlag" : "admin.dismissFlag") }), "");
        } catch (e) {
          notifyAlert(t("common.opFail", { action: t(decision === "confirmed" ? "admin.confirmFlag" : "admin.dismissFlag") }), humanErrorMessage(e, t, t("admin.decisionFail")));
        } finally {
          setBusyId(null);
        }
      }
    );
  };

  const runOp = async (key: string, actionLabel: string, fn: () => Promise<unknown>) => {
    setBusyId(key);
    try {
      await fn();
      await collectTxns(deals);
      setCounts(await svc.pendingApprovalCounts().catch(() => counts));
      setContested(await svc.listContestedCancellations().catch(() => contested));
      notifyAlert(t("common.opDone", { action: actionLabel }), undefined);
    } catch (e) {
      notifyAlert(t("common.opFail", { action: actionLabel }), humanErrorMessage(e, t, t("admin.decisionFail")));
    } finally {
      setBusyId(null);
    }
  };

  const meetingDeals = useMemo(
    () =>
      deals.filter(
        (d) =>
          d.meetingRequired &&
          STAGE_ORDER.indexOf(d.stage) >= STAGE_ORDER.indexOf("deposit_paid")
      ),
    [deals]
  );

  // خريطة عملة الإعلان لكل صفقة — تُجمع المبالغ حسب العملة بلا تحويل.
  const listingCurrencyById = useMemo(() => {
    const map = new Map<string, Currency>();
    for (const l of listings) map.set(l.id, l.currency);
    return map;
  }, [listings]);

  const refreshMeetingWitnesses = useCallback(
    async (dealId?: string) => {
      const targets = dealId ? meetingDeals.filter((d) => d.id === dealId) : meetingDeals;
      const rows = await Promise.all(
        targets.map((d) => svc.listDealWitnesses(d.id).catch(() => [] as DealWitness[]))
      );
      setMeetingWitnesses((prev) => {
        const next = { ...prev };
        targets.forEach((d, i) => {
          next[d.id] = rows[i];
        });
        return next;
      });
    },
    [meetingDeals, svc]
  );

  const saveMeetingLinkOp = (deal: Deal) =>
    void runOp(`meetingLink:${deal.id}`, t("admin.meetingsSave"), async () => {
      await svc.setDealMeetingLink(deal.id, meetingLinkInputs[deal.id] ?? "");
    });

  // توليد رابط اجتماع مجاني بلا تسجيل تلقائيًا (بدل كتابة رابط Google Meet يدويًا)؛ يصل الأطراف بإشعار
  // ويستلمه الشاهد في صفحته. يمكن بعده استبداله يدويًا بالحفظ أدناه إن لزم مزوّد آخر.
  const generateMeetingLinkOp = (deal: Deal) =>
    void runOp(`meetingGen:${deal.id}`, t("admin.meetingsGenerate"), async () => {
      const link = await svc.ensureDealMeeting(deal.id);
      setMeetingLinkInputs((prev) => ({ ...prev, [deal.id]: link }));
      setDeals((prev) => prev.map((d) => (d.id === deal.id ? { ...d, meetingLink: link } : d)));
    });

  const markPresentOp = (dealId: string, wit: DealWitness) =>
    void runOp(`markPresent:${wit.id}`, t("meeting.markPresent"), async () => {
      await svc.markWitnessPresent(wit.id);
      await refreshMeetingWitnesses(dealId);
    });

  const confirmMeetingOp = (deal: Deal) =>
    confirmAndRun(
      t("admin.meetingsConfirmMeeting"),
      t("admin.meetingsStatusPending"),
      t("admin.meetingsConfirmMeeting"),
      () =>
        runOp(`confirmMeeting:${deal.id}`, t("admin.meetingsConfirmMeeting"), async () => {
          await svc.confirmMeetingHeld(deal.id);
        })
    );

  const txnDealTitle = (dealId: string) =>
    t("admin.txnDeal", {
      title: (() => {
        const dl = deals.find((d) => d.id === dealId);
        return dl != null
          ? (listings.find((ls) => ls.id === dl.listingId)?.title ?? "—")
          : "—";
      })(),
    });

  const viewTxnProof = async (txn: FinancialTransaction) => {
    const path = txn.sellerReceiptPath ?? txn.proofPath;
    if (!path) return;
    setBusyId(`proof:${txn.id}`);
    try {
      const url = await svc.getTransactionProofUrl(path);
      setProofUrls((prev) => ({ ...prev, [txn.id]: url }));
      if (url) setOpenProof(txn.id);
      else notifyAlert(t("admin.opProofOpenFail"), t("pays.proofViewUnavailable"));
    } catch (e) {
      notifyAlert(t("admin.opProofOpenFail"), humanErrorMessage(e, t, t("pays.proofViewUnavailable")));
    } finally {
      setBusyId(null);
    }
  };

  const verifyOp = (txn: FinancialTransaction, accept: boolean) => {
    const checks = verifyChecks[txn.id] ?? { amountMatches: false, referenceMatches: false, accountMatches: false };
    if (accept && !(checks.amountMatches && checks.referenceMatches && checks.accountMatches)) {
      notifyAlert(t("pays.createFail"), t("pays.checklistRequired"));
      return;
    }
    if (!accept && !(verifyNotes[txn.id] ?? "").trim()) {
      notifyAlert(t("pays.createFail"), t("pays.rejectReasonRequired"));
      return;
    }
    const label = t(accept ? "pays.verifyAccept" : "pays.verifyReject");
    confirmAction(label, label, () =>
      void runOp(`${accept ? "verify" : "reject"}:${txn.id}`, label, () =>
        svc.verifyTransaction(txn.id, accept, verifyNotes[txn.id] ?? null, checks)
      ), !accept);
  };

  const releaseOp = (txn: FinancialTransaction) =>
    confirmAndRun(
      t("pays.releaseButton"),
      t("pays.releaseConfirm"),
      t("pays.releaseButton"),
      () => runOp(`release:${txn.id}`, t("pays.releaseButton"), () => svc.releaseTransaction(txn.id, verifyNotes[txn.id] ?? null))
    );

  const refundOp = (txn: FinancialTransaction) => {
    const reason = (refundReasons[txn.id] ?? "").trim();
    if (!reason) {
      notifyAlert(t("pays.createFail"), t("pays.refundReason"));
      return;
    }
    confirmAction(t("pays.refundButton"), t("pays.refundConfirm"), () =>
      void runOp(`refund:${txn.id}`, t("pays.refundButton"), () => svc.refundTransaction(txn.id, reason))
    );
  };

  const pickRefundProof = async (txnId: string) => {
    try {
      setBusyId(`refundProof:${txnId}`);
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/*"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return; // إلغاء المستخدم ليس فشلًا
      const asset = result.assets[0];
      const lower = (asset.name ?? asset.uri).toLowerCase();
      const mime = asset.mimeType ?? (lower.endsWith(".pdf") ? "application/pdf" : "image/jpeg");
      const base64 = await fileToBase64(asset.uri);
      await svc.storeRefundProof(txnId, base64, mime);
      await collectTxns(deals);
      notifyAlert(t("common.opDone", { action: t("pays.refundProofButton") }), t("pays.refundProofDoneMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("pays.refundProofButton") }), humanErrorMessage(e, t, t("pays.pickFail")));
    } finally {
      setBusyId(null);
    }
  };

  const voidOp = (txn: FinancialTransaction) => {
    const reason = (voidReasons[txn.id] ?? "").trim();
    if (!reason) {
      notifyAlert(t("pays.createFail"), t("pays.voidReason"));
      return;
    }
    confirmAction(t("pays.voidButton"), t("pays.voidConfirm"), () =>
      void runOp(`void:${txn.id}`, t("pays.voidButton"), () => svc.voidTransaction(txn.id, reason))
    );
  };

  if (loading) {
    return (
      <View testID="qa-admin-screen" style={styles.centered}>
        <ActivityIndicator testID="qa-admin-loading" color={colors.primary} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View testID="qa-admin-screen" style={styles.centered}>
        <Ionicons name="cloud-offline-outline" size={32} color={colors.onSurfaceVariant} />
        <Text style={styles.emptyText}>{loadError}</Text>
        <Pressable style={styles.retryButton} onPress={load}>
          <Text style={styles.retryButtonText}>{t("profile.tryAgain")}</Text>
        </Pressable>
      </View>
    );
  }

  if (!profile?.isAdmin && !isVerifier && !limitedStaff) {
    return (
      <View testID="qa-admin-screen" style={styles.centered}>
        <Ionicons name="lock-closed-outline" size={32} color={colors.onSurfaceVariant} />
        <Text style={styles.emptyText}>{t("admin.adminOnly")}</Text>
      </View>
    );
  }

  const StatRow = ({ label, value }: { label: string; value: string }) => (
    <View style={styles.statRow}>
      <Text style={styles.statRowValue}>{value}</Text>
      <Text style={styles.statRowLabel}>{label}</Text>
    </View>
  );

  return (
    <View testID="qa-admin-screen" style={styles.screen}>
      {profile?.isAdmin ? (
      <ScrollView
        testID="qa-admin-ready"
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.segmentRow}
        style={[styles.segmentScroll, { paddingTop: insets.top + spacing.sm }]}
      >
        <Chip testID="qa-admin-tab-flags" label={t("admin.tabFlags")} active={section === "flags"} onPress={() => setSection("flags")} badge={counts.openFlags} />
        <Chip testID="qa-admin-tab-reported" label={t("admin.tabReported")} active={section === "reported"} onPress={() => setSection("reported")} />
        <Chip testID="qa-admin-tab-users" label={t("admin.tabUsers")} active={section === "users"} onPress={() => setSection("users")} />
        <Chip testID="qa-admin-tab-offices" label={t("admin.tabOffices")} active={section === "offices"} onPress={() => setSection("offices")} />
        <Chip testID="qa-admin-tab-listings" label={t("admin.tabListings")} active={section === "listings"} onPress={() => setSection("listings")} />
        <Chip testID="qa-admin-tab-registrations" label={t("admin.tabRegistrations")} active={section === "registrations"} onPress={() => setSection("registrations")} badge={counts.officeRegistrations} />
        <Chip testID="qa-admin-tab-lawyers" label={t("admin.tabLawyers")} active={section === "lawyers"} onPress={() => setSection("lawyers")} badge={counts.lawyerVerifications} />
        <Chip testID="qa-admin-tab-premium" label={t("admin.tabPremium")} active={section === "premium"} onPress={() => setSection("premium")} badge={counts.premiumRequests} />
        <Chip testID="qa-admin-tab-financial" label={t("admin.tabFinancial")} active={section === "financial"} onPress={() => setSection("financial")} badge={counts.cancellationContested} />
        <Chip testID="qa-admin-tab-payouts" label={t("admin.tabPayouts") || t("admin.svcFinancial")} active={section === "payouts"} onPress={() => setSection("payouts")} />
        <Chip testID="qa-admin-tab-staff" label={t("admin.tabStaff")} active={section === "staff"} onPress={() => setSection("staff")} />
        <Chip testID="qa-admin-tab-meetings" label={t("admin.tabMeetings")} active={section === "meetings"} onPress={() => setSection("meetings")} />
        <Chip testID="qa-admin-tab-support" label={t("admin.tabSupport")} active={section === "support"} onPress={() => setSection("support")} badge={supportQueue.length} />
        <Chip testID="qa-admin-tab-requests" label={t("drawer.requestProperty")} active={section === "requests"} onPress={() => setSection("requests")} badge={propertyRequests.length} />
      </ScrollView>
      ) : null}

      {section === "flags" ? (
        <FlatList
          contentContainerStyle={listContentStyle}
          data={flags}
          keyExtractor={(f) => f.id}
          renderItem={({ item }) => {
            const open = item.status === "open" || item.status === "reviewing";
            const statusLabel: Record<string, string> = {
              open: "admin.flagOpen",
              reviewing: "admin.flagReviewing",
              confirmed: "admin.flagConfirmed",
              dismissed: "admin.flagDismissed",
            };
            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.title} numberOfLines={2}>{item.reason}</Text>
<View style={[styles.featuredBadge, !open && styles.flagBadgeDone]}>
    <Text style={[styles.featuredBadgeText, !open && styles.flagBadgeDoneText]}>{t(statusLabel[item.status])}</Text>
  </View>
                </View>
                <Text style={styles.meta}>
                  {fmtDate(item.createdAt)} · {t("admin.reportedBy", { name: ownerNames[item.reportedBy] ?? item.reportedBy.slice(0, 8) })}
                  {item.conversationId ? t("admin.fromConversation") : ""}
                  {flagDealTitles[item.id] ? t("admin.dealTitle", { title: flagDealTitles[item.id] }) : ""}
                </Text>
                {(() => {
                  const score = scoreFlagAnomaly({
                    reason: item.reason,
                    sameReporterPreviousFlags: flags.filter((f) => f.reportedBy === item.reportedBy && f.createdAt < item.createdAt).length,
                    hasConversation: Boolean(item.conversationId),
                  });
                  const label = describeFlagAnomaly(score, Boolean(item.conversationId));
                  return (
                    <Text style={[styles.meta, score >= 60 && styles.anomalyHigh]}>
                      {t("admin.anomalyScore", { score, label })}{item.conversationId ? "" : t("admin.noConversation")}
                    </Text>
                  );
                })()}
                {open && (
                  <View style={styles.actionsRow}>
                    <Pressable
                      style={styles.flagConfirmBtn}
                      onPress={() => decideFlag(item.id, "confirmed")}
                      disabled={busyId === item.id}
                    >
                      <Text style={styles.flagConfirmBtnText}>{t("admin.confirmFlagAction")}</Text>
                    </Pressable>
                    <Pressable
                      style={styles.unfeatureBtn}
                      onPress={() => decideFlag(item.id, "dismissed")}
                      disabled={busyId === item.id}
                    >
                      <Text style={styles.unfeatureBtnText}>{t("admin.dismissFlagAction")}</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>{t("admin.flagsEmpty")}</Text>}
        />
      ) : section === "reported" ? (
        <FlatList
          contentContainerStyle={listContentStyle}
          data={reportedAccounts}
          keyExtractor={(a) => a.accountId}
          ListHeaderComponent={
            <Text style={styles.hint}>
              {t("admin.reportedHint")}
            </Text>
          }
          renderItem={({ item }) => {
            const profile = users.find((u) => u.id === item.accountId);
            const status = profile?.moderationStatus ?? "active";
            const statusLabel: Record<string, string> = { active: "admin.statusActive", suspended: "admin.statusSuspended", banned: "admin.statusBanned" };
            const flagged =
              item.flagsConfirmed > 0
                ? "admin.flaggedConfirmed"
                : item.flagsOpen > 0
                  ? "admin.flaggedReviewing"
                  : "admin.flaggedPrevious";
            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  <View
                    style={[
                      styles.featuredBadge,
                      item.flagsConfirmed > 0
                        ? styles.rejectedBadge
                        : item.flagsOpen > 0
                          ? styles.flagBadgeReviewing
                          : styles.flagBadgeDone,
                    ]}
                  >
                    <Text
                      style={[
                        styles.featuredBadgeText,
                        item.flagsConfirmed > 0 && styles.rejectBtnText,
                      ]}
                    >
                      {t(flagged)}
                    </Text>
                  </View>
                  <Text style={styles.title} numberOfLines={1}>
                    {profile?.fullName || t("admin.deletedAccount", { id: item.accountId.slice(0, 8) })}
                  </Text>
                </View>
                <Text style={styles.meta}>
                  {t("admin.moderationStatus", { status: t(statusLabel[status]) })}
                  {profile?.accountType === "office"
                    ? t("admin.suffixTypeOffice")
                    : profile?.accountType === "company"
                      ? t("admin.suffixTypeCompany")
                      : t("admin.suffixTypeIndividual")}
                </Text>
                <Text style={[styles.meta, item.flagsTotal >= 2 && styles.anomalyHigh]}>
                  {t("admin.flagsSummary", { total: item.flagsTotal, open: item.flagsOpen, confirmed: item.flagsConfirmed, dismissed: item.flagsDismissed })}
                </Text>
                {item.lastReportedAt ? (
                  <Text style={styles.meta}>
                    {t("admin.lastReported", { date: new Date(item.lastReportedAt).toLocaleString(dateLocale, { dateStyle: "medium", timeStyle: "short" }) })}
                  </Text>
                ) : null}
                {item.sampleReasons.length > 0 ? (
                  <Text style={styles.meta} numberOfLines={3}>
                    {t("admin.topReasons", { reasons: item.sampleReasons.join(" · ") })}
                  </Text>
                ) : null}
                <TextInput
                  style={styles.regNotesInput}
                  placeholder={t("admin.warnPlaceholder")}
                  placeholderTextColor={colors.onSurfaceVariant}
                  value={warningNotes[item.accountId] ?? ""}
                  onChangeText={(t) => setWarningNotes((prev) => ({ ...prev, [item.accountId]: t }))}
                />
                <View style={styles.actionsRow}>
                  <Pressable
                    style={[styles.decideBtn, styles.approveBtn]}
                    onPress={() => warnUser(item.accountId)}
                    disabled={busyId === `warn:${item.accountId}`}
                  >
                    <Text style={styles.decideBtnText}>{t("admin.warnButton")}</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.decideBtn, styles.rejectBtn]}
                    onPress={() => moderateUser(item.accountId, "banned")}
                    disabled={busyId === item.accountId}
                  >
                    <Text style={styles.rejectBtnText}>{t("admin.ban")}</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.decideBtn, styles.rejectBtn]}
                    onPress={() => moderateUser(item.accountId, "suspended")}
                    disabled={busyId === item.accountId}
                  >
                    <Text style={styles.rejectBtnText}>{t("admin.suspend")}</Text>
                  </Pressable>
                  {status !== "active" && (
                    <Pressable
                      style={[styles.decideBtn, styles.approveBtn]}
                      onPress={() => moderateUser(item.accountId, "active")}
                      disabled={busyId === item.accountId}
                    >
                      <Text style={styles.decideBtnText}>{t("admin.restore")}</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>{t("admin.reportedEmpty")}</Text>}
        />
      ) : section === "financial" ? (
        <ScrollView contentContainerStyle={listContentStyle}>
          {contested.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.regStatusLabel}>{t("admin.contestedHeader")}</Text>
              <Text style={styles.hint}>{t("admin.contestedHint")}</Text>
              {contested.map((req) => (
                <View key={req.id} style={styles.card}>
                  <Text style={styles.txnTitle} numberOfLines={1}>{txnDealTitle(req.dealId)}</Text>
                  <Text style={styles.txnMeta}>{req.cause} — {req.reason}</Text>
                  <Text style={styles.txnMeta}>{t("admin.reportedBy", { name: ownerNames[req.requestedBy] ?? req.requestedBy.slice(0, 8) })}</Text>
                  <View style={styles.actionsRow}>
                    <Pressable style={[styles.decideBtn, styles.approveBtn]} disabled={busyId != null}
                      onPress={() => confirmAction(t("admin.contestedRefund"), t("admin.contestedRefund"), () => void runOp(`cancelDecide:${req.id}`, t("admin.contestedRefund"), () => svc.decideCancellationRequest(req.id, "refund")), false)}>
                      <Text style={styles.decideBtnText}>{t("admin.contestedRefund")}</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}
          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("admin.opWorkTitle")}</Text>
            <Text style={styles.hint}>{t("admin.opWorkHint")}</Text>
          </View>

          {(() => {
            const q = txns.filter(
              (txn) => !txn.isVoid && !txn.correctionOf && ["pending", "proof_uploaded", "under_verification"].includes(txn.status)
            );
            if (q.length === 0) return null;
            return (
              <View style={styles.card}>
                <Text style={styles.regStatusLabel}>{t("admin.opVerifyHeader")}</Text>
                {q.map((txn) => (
                  <View key={txn.id} style={styles.card}>
                    <View style={styles.txnHead}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {(txn.txnRef ?? txn.id.slice(0, 8))} — {t(TXN_KIND_LABELS[txn.kind])}
                      </Text>
                      <View style={styles.txnStatusBox}>
                        <Text style={styles.txnStatus}>{t(TXN_STATUS_LABELS[txn.status])}</Text>
                      </View>
                    </View>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {txnDealTitle(txn.dealId)} — {t("admin.txnBy", { who: ownerNames[txn.createdBy ?? ""] ?? (txn.createdBy ? txn.createdBy.slice(0, 8) : "—") })}
                    </Text>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {(txn.amount ?? 0).toLocaleString("en-US")} {txn.currency} ·{" "}
                      {txn.direction === "in" ? t("pays.directionIn") : t("pays.directionOut")} ·{" "}
                      {fmtDateTime(txn.createdAt)}
                    </Text>
                    {txn.sellerReceiptPath != null && (
                      <View style={styles.sellerAckBox}>
                        <Text style={styles.txnMeta}>
                          {t("admin.sellerAckLabel")}
                          {txn.sellerAckAt != null ? ` · ${fmtDateTime(txn.sellerAckAt)}` : ""}
                        </Text>
                        {txn.sellerAckText != null && txn.sellerAckText !== "" && (
                          <Text style={styles.txnMeta}>{txn.sellerAckText}</Text>
                        )}
                        {txn.sellerAckSignature != null && txn.sellerAckSignature !== "" ? (
                          <SignaturePreview signature={txn.sellerAckSignature} />
                        ) : (
                          <Text style={styles.txnMeta}>{t("admin.sellerUnsigned")}</Text>
                        )}
                      </View>
                    )}
                    {(txn.proofPath != null || txn.sellerReceiptPath != null) && (
                      <Pressable style={styles.flagConfirmBtn} onPress={() => void viewTxnProof(txn)} disabled={busyId != null}>
                        <Text style={styles.flagConfirmBtnText}>
                          {busyId === `proof:${txn.id}` ? t("admin.opProofOpening") : t("pays.viewProof")}
                        </Text>
                      </Pressable>
                    )}
                    {txn.paymentReference ? (
                      <Text style={styles.txnMeta}>{t("pays.paymentReference", { ref: txn.paymentReference })}{txn.bankReference ? ` · ${txn.bankReference}` : ""}</Text>
                    ) : null}
                    {(["amountMatches", "referenceMatches", "accountMatches"] as const).map((key) => {
                      const checks = verifyChecks[txn.id] ?? { amountMatches: false, referenceMatches: false, accountMatches: false };
                      const label = key === "amountMatches" ? t("pays.checkAmount") : key === "referenceMatches" ? t("pays.checkReference") : t("pays.checkAccount");
                      return (
                        <Pressable
                          key={key}
                          style={styles.flagConfirmBtn}
                          onPress={() => setVerifyChecks((prev) => ({ ...prev, [txn.id]: { ...checks, [key]: !checks[key] } }))}
                        >
                          <Text style={styles.flagConfirmBtnText}>{checks[key] ? "✓ " : "○ "}{label}</Text>
                        </Pressable>
                      );
                    })}
                    <TextInput
                      style={styles.regNotesInput}
                      placeholder={t("pays.notePlaceholder")}
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={verifyNotes[txn.id] ?? ""}
                      onChangeText={(v) => setVerifyNotes((prev) => ({ ...prev, [txn.id]: v }))}
                    />
                    <View style={styles.actionsRow}>
                      <Pressable style={[styles.decideBtn, styles.approveBtn]} onPress={() => verifyOp(txn, true)} disabled={busyId != null}>
                        <Text style={styles.decideBtnText}>{t("pays.verifyAccept")}</Text>
                      </Pressable>
                      <Pressable style={[styles.decideBtn, styles.rejectBtn]} onPress={() => verifyOp(txn, false)} disabled={busyId != null}>
                        <Text style={styles.rejectBtnText}>{t("pays.verifyReject")}</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            );
          })()}

          {(() => {
            const q = txns.filter(
              (txn) => !txn.isVoid && !txn.correctionOf && txn.direction === "out" && txn.status === "approved_for_release"
            );
            if (q.length === 0) return null;
            return (
              <View style={styles.card}>
                <Text style={styles.regStatusLabel}>{t("admin.opReleaseHeader")}</Text>
                {q.map((txn) => (
                  <View key={txn.id} style={styles.card}>
                    <View style={styles.txnHead}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {(txn.txnRef ?? txn.id.slice(0, 8))} — {t(TXN_KIND_LABELS[txn.kind])}
                      </Text>
                      <View style={styles.txnStatusBox}>
                        <Text style={styles.txnStatus}>{t(TXN_STATUS_LABELS[txn.status])}</Text>
                      </View>
                    </View>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {txnDealTitle(txn.dealId)} — {t("admin.txnBy", { who: ownerNames[txn.createdBy ?? ""] ?? (txn.createdBy ? txn.createdBy.slice(0, 8) : "—") })}
                    </Text>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {(txn.amount ?? 0).toLocaleString("en-US")} {txn.currency} · {t("pays.directionOut")} ·{" "}
                      {fmtDateTime(txn.createdAt)}
                    </Text>
                    <TextInput
                      style={styles.regNotesInput}
                      placeholder={t("pays.notePlaceholder")}
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={verifyNotes[txn.id] ?? ""}
                      onChangeText={(v) => setVerifyNotes((prev) => ({ ...prev, [txn.id]: v }))}
                    />
                    <View style={styles.actionsRow}>
                      <Pressable style={[styles.decideBtn, styles.approveBtn]} onPress={() => releaseOp(txn)} disabled={busyId != null}>
                        <Text style={styles.decideBtnText}>{t("pays.releaseButton")}</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </View>
            );
          })()}

          {(() => {
            const refundPending = txns.filter((txn) => !txn.isVoid && !txn.correctionOf && txn.status === "refund_pending");
            const refundable = txns.filter(
              (txn) => !txn.isVoid && !txn.correctionOf && (txn.status === "verified" || txn.status === "approved_for_release") &&
                deals.find((d) => d.id === txn.dealId)?.stage !== "contract_generated"
            );
            if (refundPending.length === 0 && refundable.length === 0) return null;
            return (
              <View style={styles.card}>
                <Text style={styles.regStatusLabel}>{t("admin.opRefundHeader")}</Text>
                {refundPending.map((txn) => (
                  <View key={txn.id} style={styles.card}>
                    <View style={styles.txnHead}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {(txn.txnRef ?? txn.id.slice(0, 8))} — {t(TXN_KIND_LABELS[txn.kind])}
                      </Text>
                      <View style={styles.txnStatusBox}>
                        <Text style={styles.txnStatus}>{t(TXN_STATUS_LABELS[txn.status])}</Text>
                      </View>
                    </View>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {txnDealTitle(txn.dealId)} — {t("admin.txnBy", { who: ownerNames[txn.createdBy ?? ""] ?? (txn.createdBy ? txn.createdBy.slice(0, 8) : "—") })}
                    </Text>
                    {txn.rejectedReason || txn.releaseNote ? (
                      <Text style={styles.hint} numberOfLines={2}>{txn.rejectedReason ?? txn.releaseNote}</Text>
                    ) : null}
                    <Text style={styles.hint} numberOfLines={2}>{t("admin.opRefundProofHint")}</Text>
                    <Pressable style={styles.flagConfirmBtn} onPress={() => void pickRefundProof(txn.id)} disabled={busyId != null}>
                      <Text style={styles.flagConfirmBtnText}>
                        {busyId === `refundProof:${txn.id}` ? t("pays.refundProofUp") : t("pays.refundProofButton")}
                      </Text>
                    </Pressable>
                  </View>
                ))}
                {refundable.map((txn) => (
                  <View key={txn.id} style={styles.card}>
                    <View style={styles.txnHead}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {(txn.txnRef ?? txn.id.slice(0, 8))} — {t(TXN_KIND_LABELS[txn.kind])}
                      </Text>
                      <View style={styles.txnStatusBox}>
                        <Text style={styles.txnStatus}>{t(TXN_STATUS_LABELS[txn.status])}</Text>
                      </View>
                    </View>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {txnDealTitle(txn.dealId)} — {t("admin.txnBy", { who: ownerNames[txn.createdBy ?? ""] ?? (txn.createdBy ? txn.createdBy.slice(0, 8) : "—") })}
                    </Text>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {(txn.amount ?? 0).toLocaleString("en-US")} {txn.currency} ·{" "}
                      {txn.direction === "in" ? t("pays.directionIn") : t("pays.directionOut")} ·{" "}
                      {fmtDateTime(txn.createdAt)}
                    </Text>
                    {refundModes[txn.id] ? (
                      <>
                        <TextInput
                          style={styles.regNotesInput}
                          placeholder={t("pays.refundReason")}
                          placeholderTextColor={colors.onSurfaceVariant}
                          value={refundReasons[txn.id] ?? ""}
                          onChangeText={(v) => setRefundReasons((prev) => ({ ...prev, [txn.id]: v }))}
                        />
                        <Pressable style={[styles.decideBtn, styles.approveBtn]} onPress={() => refundOp(txn)} disabled={busyId != null}>
                          <Text style={styles.decideBtnText}>{t("pays.refundConfirm")}</Text>
                        </Pressable>
                      </>
                    ) : (
                      <Pressable style={styles.flagConfirmBtn} onPress={() => setRefundModes((prev) => ({ ...prev, [txn.id]: true }))}>
                        <Text style={styles.flagConfirmBtnText}>{t("pays.refundButton")}</Text>
                      </Pressable>
                    )}
                  </View>
                ))}
              </View>
            );
          })()}

          {profile?.isAdmin && (() => {
            const q = txns.filter((txn) => !txn.isVoid && !txn.correctionOf && !["released", "refunded", "forfeited", "rejected", "expired"].includes(txn.status));
            if (q.length === 0) return null;
            return (
              <View style={styles.card}>
                <Text style={styles.regStatusLabel}>{t("admin.opVoidHeader")}</Text>
                {q.map((txn) => (
                  <View key={txn.id} style={styles.card}>
                    <View style={styles.txnHead}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {(txn.txnRef ?? txn.id.slice(0, 8))} — {t(TXN_KIND_LABELS[txn.kind])}
                      </Text>
                      <View style={styles.txnStatusBox}>
                        <Text style={styles.txnStatus}>{t(TXN_STATUS_LABELS[txn.status])}</Text>
                      </View>
                    </View>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {txnDealTitle(txn.dealId)} — {t("admin.txnBy", { who: ownerNames[txn.createdBy ?? ""] ?? (txn.createdBy ? txn.createdBy.slice(0, 8) : "—") })}
                    </Text>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {(txn.amount ?? 0).toLocaleString("en-US")} {txn.currency} ·{" "}
                      {txn.direction === "in" ? t("pays.directionIn") : t("pays.directionOut")} ·{" "}
                      {fmtDateTime(txn.createdAt)}
                    </Text>
                    {voidModes[txn.id] ? (
                      <>
                        <TextInput
                          style={styles.regNotesInput}
                          placeholder={t("pays.voidReason")}
                          placeholderTextColor={colors.onSurfaceVariant}
                          value={voidReasons[txn.id] ?? ""}
                          onChangeText={(v) => setVoidReasons((prev) => ({ ...prev, [txn.id]: v }))}
                        />
                        <Pressable style={[styles.decideBtn, styles.rejectBtn]} onPress={() => voidOp(txn)} disabled={busyId != null}>
                          <Text style={styles.rejectBtnText}>{t("pays.voidConfirm")}</Text>
                        </Pressable>
                      </>
                    ) : (
                      <Pressable style={styles.unfeatureBtn} onPress={() => setVoidModes((prev) => ({ ...prev, [txn.id]: true }))}>
                        <Text style={styles.unfeatureBtnText}>{t("pays.voidButton")}</Text>
                      </Pressable>
                    )}
                  </View>
                ))}
              </View>
            );
          })()}

          {profile?.isAdmin && (
            <>
          {(() => {
            const approved = premiumRequests.filter(
              (r) => r.status === "approved" &&
                offices.some((o) => o.id === r.officeId && o.isPremium && o.premiumUntil && new Date(o.premiumUntil).getTime() >= Date.now())
            );
            // القيمة الشهرية لكل اشتراك = سعر (خطة × مدة معلنة) مقسومًا على يومه
            // × 30؛ منحة «مدى الحياة» تحتسب كقيمة سنة كاملة من سعر الشهر.
            const monthlyValue = approved.reduce((sum, r) => {
              const days = r.durationDays ?? PLAN_DEFAULT_DURATION_DAYS[r.planId];
              if (days >= LIFETIME_DURATION_DAYS) return sum + PLAN_MONTHLY_PRICE_USD[r.planId];
              const price = PLAN_PRICE_USD[r.planId][days] ?? PLAN_MONTHLY_PRICE_USD[r.planId];
              return sum + Math.round((price / Math.max(days, 1)) * 30);
            }, 0);
            const activePremiumOffices = offices.filter(
              (o) => o.isPremium && o.premiumUntil && new Date(o.premiumUntil).getTime() >= Date.now()
            ).length;
            const depositIdx = STAGE_ORDER.indexOf("deposit_paid");
            const escrowDeals = deals.filter((d) => STAGE_ORDER.indexOf(d.stage) >= depositIdx);
            const verifiedIn = txns.filter((txn) => !txn.isVoid && txn.direction === "in" && ["verified", "approved_for_release"].includes(txn.status));
            const escrowTotals = sumByCurrency(verifiedIn, (txn) => txn.currency, (txn) => txn.amount ?? 0);
            const feeTotals = escrowTotals.map((t) => ({
              currency: t.currency,
              amount: (t.amount * ESCROW_COMMISSION_PERCENT) / 100,
            }));
            const renderTotals = (totals: { currency: string; amount: number }[]) =>
              totals.length === 0
                ? formatPrice(0, "USD")
                : totals
                    .map((t) =>
                      t.currency
                        ? formatPrice(t.amount, t.currency as Currency)
                        : `${t.amount.toLocaleString("en-US")} (?)`
                    )
                    .join(" · ");
            return (
              <View style={styles.card}>
                <Text style={styles.regStatusLabel}>{t("admin.premiumSubscriptions")}</Text>
                <StatRow label={t("admin.approvedRequests")} value={String(approved.length)} />
                <StatRow label={t("admin.estimatedMonthlyValue")} value={`$${monthlyValue}`} />
                <StatRow label={t("admin.activePremiumOffices")} value={String(activePremiumOffices)} />
                <StatRow
                  label={t("admin.manualActivationCount")}
                  value={String(
                    offices.filter(
                      (o) => o.isPremium && !premiumRequests.some((r) => r.officeId === o.id && r.status === "approved")
                    ).length
                  )}
                />
                <View style={styles.divider} />
                <Text style={styles.regStatusLabel}>{t("admin.escrowDeals")}</Text>
                <StatRow label={t("admin.escrowPaidCount")} value={String(escrowDeals.length)} />
                <StatRow label={t("admin.escrowTotalValue")} value={renderTotals(escrowTotals)} />
                <StatRow
                  label={t("admin.platformFee", { pct: ESCROW_COMMISSION_PERCENT })}
                  value={renderTotals(feeTotals)}
                />
                <Text style={styles.hint}>{t("admin.financialHint")}</Text>
              </View>
            );
          })()}
          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("admin.platformBankSection")}</Text>
            <Text style={styles.hint}>{t("admin.platformBankHint")}</Text>
            {platformBank && (
              <View style={styles.bankDetailCard}>
                <Text style={styles.regStatusLabel}>{t("admin.platformBankCurrentTitle")}</Text>
                <View style={styles.bankDetailRow}>
                  <Text style={styles.bankDetailLabel}>{t("pays.bankNameField")}</Text>
                  <Text style={styles.bankDetailValue}>{platformBank.bankName}</Text>
                </View>
                <View style={styles.bankDetailRow}>
                  <Text style={styles.bankDetailLabel}>{t("pays.bankHolderField")}</Text>
                  <Text style={styles.bankDetailValue}>{platformBank.accountHolder}</Text>
                </View>
                <View style={styles.bankDetailRow}>
                  <Text style={styles.bankDetailLabel}>{t("pays.bankAccountField")}</Text>
                  <Text style={styles.bankDetailValue}>{platformBank.accountFull}</Text>
                </View>
                {platformBank.ibanFull ? (
                  <View style={styles.bankDetailRow}>
                    <Text style={styles.bankDetailLabel}>{t("pays.bankIbanField")}</Text>
                    <Text style={styles.bankDetailValue}>{platformBank.ibanFull}</Text>
                  </View>
                ) : null}
                {platformBank.shortRef ? (
                  <View style={styles.bankDetailRow}>
                    <Text style={styles.bankDetailLabel}>{t("pays.platformShortRef", { ref: "" })}</Text>
                    <Text style={styles.bankDetailValue}>{platformBank.shortRef}</Text>
                  </View>
                ) : null}
              </View>
            )}
            <TextInput
              style={styles.whatsappInput}
              placeholder={t("pays.bankNameField")}
              placeholderTextColor={colors.onSurfaceVariant}
              value={platformBankForm.bankName}
              onChangeText={(v) => setPlatformBankForm((p) => ({ ...p, bankName: v }))}
            />
            <TextInput
              style={styles.whatsappInput}
              placeholder={t("pays.bankHolderField")}
              placeholderTextColor={colors.onSurfaceVariant}
              value={platformBankForm.holder}
              onChangeText={(v) => setPlatformBankForm((p) => ({ ...p, holder: v }))}
            />
            <TextInput
              style={styles.whatsappInput}
              placeholder={t("pays.bankAccountField")}
              placeholderTextColor={colors.onSurfaceVariant}
              value={platformBankForm.account}
              onChangeText={(v) => setPlatformBankForm((p) => ({ ...p, account: v }))}
            />
            <TextInput
              style={styles.whatsappInput}
              placeholder={t("pays.bankIbanField")}
              placeholderTextColor={colors.onSurfaceVariant}
              value={platformBankForm.iban}
              onChangeText={(v) => setPlatformBankForm((p) => ({ ...p, iban: v }))}
            />
            <TextInput
              style={styles.whatsappInput}
              placeholder={t("admin.platformBankShortRefLabel")}
              placeholderTextColor={colors.onSurfaceVariant}
              value={platformBankForm.shortRef}
              onChangeText={(v) => setPlatformBankForm((p) => ({ ...p, shortRef: v }))}
            />
            <Pressable
              style={styles.whatsappSave}
              onPress={savePlatformBank}
              disabled={savingPlatformBank}
            >
              <Text style={styles.whatsappSaveText}>
                {savingPlatformBank ? t("admin.saving") : t("admin.platformBankSaveButton")}
              </Text>
            </Pressable>
          </View>
          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("admin.ledgerTitle")}</Text>
            <Text style={styles.hint}>{t("admin.ledgerHint")}</Text>
            {txns.length === 0 ? (
              <Text style={styles.hint}>{t("admin.ledgerEmpty")}</Text>
            ) : (
              <>
              {txns.length > 50 && <Text style={styles.hint}>{t("admin.truncatedNote", { n: 50 })}</Text>}
              {txns.slice(0, 50).map((txn) => {
                const deal = deals.find((dl) => dl.id === txn.dealId);
                const dealTitle =
                  deal != null
                    ? t("admin.txnDeal", { title: (listings.find((ls) => ls.id === deal.listingId)?.title ?? "—") })
                    : t("admin.txnDeal", { title: "—" });
                const who = ownerNames[txn.createdBy ?? ""] ?? (txn.createdBy ? txn.createdBy.slice(0, 8) : "—");
                return (
                  <View key={txn.id} style={styles.statRow}>
                    <View style={styles.txnHead}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {t("admin.txnLine", { amount: (txn.amount ?? 0).toLocaleString("en-US"), currency: txn.currency ?? "USD" })}{" "}
                        · {t(TXN_KIND_LABELS[txn.kind])}
                      </Text>
                      <View style={styles.txnStatusBox}>
                        <Text style={styles.txnStatus}>{t(TXN_STATUS_LABELS[txn.status])}</Text>
                      </View>
                    </View>
                    <Text style={styles.txnMeta} numberOfLines={1}>
                      {dealTitle} — {t("admin.txnBy", { who })} · {fmtDateTime(txn.createdAt)}
                    </Text>
                    {txn.releaseNote ? <Text style={styles.hint} numberOfLines={2}>{txn.releaseNote}</Text> : null}
                  </View>
                );
              })}
              </>
            )}
          </View>
            </>
          )}
        </ScrollView>
      ) : section === "staff" ? (
        <ScrollView
          contentContainerStyle={[listContentStyle, { paddingBottom: insets.bottom + 120 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={true}
        >
          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("admin.tabStaff")}</Text>
            <Text style={styles.hint}>{t("admin.staffHint")}</Text>
            {staff.filter((s) => !s.revokedAt).length === 0 ? (
              <Text style={styles.hint}>{t("admin.staffEmpty")}</Text>
            ) : (
              staff
                .filter((s) => !s.revokedAt)
                .map((member) => (
                  <View key={`${member.userId}:${member.role}`} style={styles.card}>
                    <View style={styles.txnHead}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {member.fullName || member.email}
                      </Text>
                      <Text style={styles.txnMeta}>{t(ROLE_LABELS[member.role])}</Text>
                    </View>
                    <Text style={styles.txnMeta} numberOfLines={1}>{member.email}</Text>
                    <Text style={styles.txnMeta}>
                      {t(member.service ? "admin.staffServiceLine" : "admin.staffServiceAll", {
                        svc: member.service ? t(SERVICE_LABELS[member.service as PlatformStaffService] ?? "admin.svcAll") : "",
                      })}
                    </Text>
                    <Text style={styles.txnMeta}>
                      {t("admin.grantedOn", { date: fmtDateTime(member.grantedAt) })}
                    </Text>
                    <Pressable
                      style={styles.smallDangerButton}
                      onPress={() => revokeStaffRole(member.userId, member.role)}
                      disabled={busyId === `revoke:${member.userId}:${member.role}`}
                    >
                      <Text style={styles.smallDangerButtonText}>{t("admin.revokeRole")}</Text>
                    </Pressable>
                  </View>
                ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("admin.grantButton")}</Text>
            <TextInput
              style={styles.input}
              placeholder={t("admin.userFilterPlaceholder")}
              placeholderTextColor={colors.onSurfaceVariant}
              value={staffQuery}
              onChangeText={setStaffQuery}
            />
            {users
              .filter((u) => {
                const q = staffQuery.trim().toLowerCase();
                if (!q) return true;
                return u.fullName.toLowerCase().includes(q) || (u.email ?? "").toLowerCase().includes(q);
              })
              .slice(0, 8)
              .map((u) => {
                const active = staffTarget === u.id;
                return (
                  <Chip
                    key={u.id}
                    label={`${u.fullName} — ${u.email}`}
                    active={active}
                    onPress={() => setStaffTarget(u.id)}
                  />
                );
              })}
            <View style={styles.actionsRow}>
              {STAFF_ROLES.map((role) => (
                <Chip
                  key={role}
                  label={t(ROLE_LABELS[role])}
                  active={staffRole === role}
                  onPress={() => setStaffRole(role)}
                />
              ))}
            </View>
            <Text style={styles.txnMeta}>{t("admin.staffServiceLabel")}</Text>
            <View style={styles.actionsRow}>
              <Chip label={t("admin.svcAll")} active={staffService === ""} onPress={() => setStaffService("")} />
              {STAFF_SERVICES.map((s) => (
                <Chip
                  key={s}
                  label={t(SERVICE_LABELS[s])}
                  active={staffService === s}
                  onPress={() => setStaffService(s)}
                />
              ))}
            </View>
            <Pressable
              style={styles.primaryButton}
              onPress={grantStaffRole}
              disabled={!staffTarget || busyId != null}
            >
              <Text style={styles.primaryButtonText}>
                {staffTarget ? t("admin.grantFor", { role: t(ROLE_LABELS[staffRole]), name: ownerNames[staffTarget] ?? staffTarget.slice(0, 8) }) : t("admin.selectUser")}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : section === "payouts" ? (
        <ScrollView contentContainerStyle={listContentStyle}>
          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("admin.payoutsTitle")}</Text>
            <Text style={styles.hint}>{t("admin.payoutsHint")}</Text>
          </View>
          {deals.filter((d) => d.stage === "contract_generated").length === 0 && (
            <Text style={styles.emptyText}>{t("admin.payoutsHint")}</Text>
          )}
          {deals.filter((d) => d.stage === "contract_generated").length > 40 && (
            <Text style={styles.hint}>{t("admin.truncatedNote", { n: 40 })}</Text>
          )}
          {deals.filter((d) => d.stage === "contract_generated").slice(0, 40).map((deal) => {
            const listing = listings.find((l) => l.id === deal.listingId);
            const receipts = payoutReceipts[deal.id] || [];
            return (
              <View key={deal.id} style={styles.card}>
                <Text style={styles.title} numberOfLines={1}>{listing?.title || deal.id.slice(0, 8)}</Text>
                <Text style={styles.meta}>{t("admin.dealValue")}: {deal.offerAmount ? deal.offerAmount.toLocaleString("en-US") : "-"} {listing?.currency || ""}</Text>
                {(["seller", "lawyer"] as PayoutPayee[]).map((payee) => {
                  const rec = receipts.find((r: any) => r.payee === payee);
                  // المحامي يظهر دائمًا حتى يمكن تسجيل تحويله أول مرة.
                  const status = rec?.receivedAt ? t("admin.payoutReceived") : rec?.disputedAt ? t("admin.payoutDisputed") : rec?.sentAt ? t("admin.payoutAwaitingReceipt") : t("admin.payoutNotSent");
                  return (
                    <View key={payee}>
                      <View style={styles.divider} />
                      <Text style={styles.regStatusLabel}>{payee === "seller" ? t("admin.payoutSeller") : t("admin.payoutLawyer")}</Text>
                      <Text style={styles.meta}>{t("admin.payoutStatus")}: {status}{rec?.amount != null ? ` — ${rec.amount.toLocaleString("en-US")} ${listing?.currency || ""}` : ""}</Text>
                      {rec?.bankReference ? <Text style={styles.meta}>{t("pays.payoutBankReference", { ref: rec.bankReference })}</Text> : null}
                      {rec?.disputedAt ? <Text style={styles.meta}>{t("pays.payoutDisputedLine", { reason: rec.disputeReason ?? "" })}</Text> : null}
                      {rec?.ackRemindedAt ? <Text style={styles.meta}>{t("admin.payoutAckReminded")}</Text> : null}
                      {rec?.ackEscalatedAt ? <Text style={styles.meta}>{t("admin.payoutAckEscalated")}</Text> : null}
                      {rec?.ackText ? <Text style={styles.meta}>{t("admin.payoutAckTextLine", { text: rec.ackText })}</Text> : null}
                      <TextInput style={styles.regNotesInput} placeholder={t("pays.payoutBankReferencePlaceholder")} placeholderTextColor={colors.onSurfaceVariant} value={payoutBankRef[`${deal.id}:${payee}`] || ""} onChangeText={(v) => setPayoutBankRef((p) => ({ ...p, [`${deal.id}:${payee}`]: v }))} />
                      <TextInput style={styles.regNotesInput} keyboardType="numeric" placeholder={t("pays.payoutAmountConfirmedPlaceholder")} placeholderTextColor={colors.onSurfaceVariant} value={payoutAmountConfirmed[`${deal.id}:${payee}`] || ""} onChangeText={(v) => setPayoutAmountConfirmed((p) => ({ ...p, [`${deal.id}:${payee}`]: v }))} />
                      <TextInput style={styles.regNotesInput} placeholder={t("pays.payoutCurrencyPlaceholder")} placeholderTextColor={colors.onSurfaceVariant} value={payoutCurrencyConfirmed[`${deal.id}:${payee}`] ?? listing?.currency ?? ""} onChangeText={(v) => setPayoutCurrencyConfirmed((p) => ({ ...p, [`${deal.id}:${payee}`]: v }))} />
                      <TextInput style={styles.regNotesInput} placeholder={t("pays.notePlaceholder")} placeholderTextColor={colors.onSurfaceVariant} value={payoutNote[`${deal.id}:${payee}`] || ""} onChangeText={(v) => setPayoutNote((p) => ({ ...p, [`${deal.id}:${payee}`]: v }))} />
                      <View style={styles.actionsRow}>
                        <Pressable style={styles.decideBtn} onPress={() => pickPayoutProof(`${deal.id}:${payee}`)} disabled={busyId != null} accessibilityRole="button"><Text style={styles.txnStatus}>{payoutProofUri[`${deal.id}:${payee}`] ? "✓ " : ""}{t("admin.payoutAttachProof")}</Text></Pressable>
                        <Pressable style={[styles.decideBtn, styles.approveBtn]} onPress={() => sendPayout(deal.id, payee)} disabled={busyId === `payout:${deal.id}:${payee}`}><Text style={styles.decideBtnText}>{t("admin.payoutRecordTransfer")}</Text></Pressable>
                        {rec?.sentAt && !rec?.receivedAt ? <Pressable style={styles.decideBtn} onPress={() => resendPayout(deal.id, payee)} disabled={busyId === `payoutRes:${deal.id}:${payee}`}><Text style={styles.txnStatus}>{t("admin.payoutResend")}</Text></Pressable> : null}
                      </View>
                    </View>
                  );
                })}
                <Pressable style={styles.flagConfirmBtn} onPress={() => loadPayoutReceipts(deal.id)}><Text style={styles.flagConfirmBtnText}>{t("admin.payoutRefresh")}</Text></Pressable>
              </View>
            );
          })}
        </ScrollView>
      ) : section === "premium" ? (
        <FlatList
          contentContainerStyle={listContentStyle}
          data={premiumRequests}
          keyExtractor={(r) => r.id}
          renderItem={({ item }) => {
            const office = offices.find((o) => o.id === item.officeId);
            const planLabelKey =
              item.planId === "office"
                ? "admin.planOffice"
                : item.planId === "lawyer"
                  ? "admin.planLawyer"
                  : "admin.planPro";
            const ownerLabel = ownerNames[item.requesterId] ?? item.requesterId.slice(0, 8);
            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  {item.status !== "pending" && (
                    <View style={[styles.featuredBadge, item.status === "rejected" && styles.rejectedBadge]}>
                      <Text style={styles.featuredBadgeText}>
                        {item.status === "approved" ? t("admin.approved") : t("admin.rejected")}
                      </Text>
                    </View>
                  )}
                  <Text style={styles.title} numberOfLines={1}>{t("admin.planUpdate", { plan: t(planLabelKey) })}</Text>
                </View>
                <Text style={styles.meta}>
                  {item.planId === "lawyer"
                    ? t("admin.lawyerRequester", { owner: ownerLabel })
                    : t("admin.officeOwner", { name: office?.name ?? (item.officeId ? item.officeId.slice(0, 8) : ""), owner: ownerLabel })}
                </Text>
                {/* ar-SD (ميلادي) لا ar-SD-u-ca-gregory (هجري) — يطابق عرض تواريخ شاشة الباقات. */}
                <Text style={styles.meta}>{t("admin.requestedOn", { date: fmtDate(item.requestedAt) })}</Text>

                {item.paymentAmount != null ? (
                  <Text style={styles.meta}>{t("admin.premiumPaymentAmount", { amount: item.paymentAmount })}</Text>
                ) : null}
                <Text style={styles.meta}>{t("admin.premiumPaymentBank")}</Text>
                {item.paymentProofPath ? (
                  <Pressable
                    style={[styles.decideBtn, { alignSelf: "flex-start" }]}
                    onPress={() => openPremiumProof(item.id, item.paymentProofPath)}
                    disabled={busyId != null}
                  >
                    <Text style={styles.decideBtnText}>{t("admin.premiumProofView")}</Text>
                  </Pressable>
                ) : (
                  <Text style={styles.meta}>{t("admin.premiumProofMissing")}</Text>
                )}

                {item.status === "pending" && (
                  <>
                    <Text style={styles.meta}>{t("admin.premiumVerifyHint")}</Text>
                    {item.requestedDurationDays != null ? (
                      <Text style={styles.meta}>
                        {t("admin.requestedDuration", { days: item.requestedDurationDays })}
                      </Text>
                    ) : null}
                    <View style={styles.actionsRow}>
                      {[...PLAN_DURATION_OPTIONS_DAYS, LIFETIME_DURATION_DAYS].map((days) => {
                        const selected =
                          (premiumDuration[item.id] ??
                            (item.requestedDurationDays ?? PLAN_DEFAULT_DURATION_DAYS.pro)) === days;
                        return (
                          <Chip
                            key={days}
                            label={
                              days >= LIFETIME_DURATION_DAYS
                                ? t("admin.lifetime")
                                : days === 180
                                  ? t("admin.days180")
                                  : days === 365
                                    ? t("admin.days365")
                                    : t("admin.days30")
                            }
                            active={selected}
                            onPress={() =>
                              setPremiumDuration((prev) => ({ ...prev, [item.id]: days }))
                            }
                          />
                        );
                      })}
                    </View>
                    <TextInput
                      style={styles.regNotesInput}
                      placeholder={t("admin.decisionNotesPlaceholder")}
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={premiumNotes[item.id] ?? ""}
                      onChangeText={(t) => setPremiumNotes((prev) => ({ ...prev, [item.id]: t }))}
                    />
                    <View style={styles.actionsRow}>
                      <Pressable
                        style={[styles.decideBtn, styles.approveBtn]}
                        onPress={() => decidePremium(item.id, "approved")}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.decideBtnText}>{t("admin.approve")}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.decideBtn, styles.rejectBtn]}
                        onPress={() => decidePremium(item.id, "rejected")}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.rejectBtnText}>{t("admin.reject")}</Text>
                      </Pressable>
                    </View>
                  </>
                )}
                {item.status === "rejected" && item.adminNotes ? (
                  <Text style={styles.meta}>{t("admin.rejectReason", { notes: item.adminNotes })}</Text>
                ) : null}
                {item.status === "approved" && item.durationDays
                  ? (() => {
                      const days = item.durationDays!;
                      const label =
                        days >= LIFETIME_DURATION_DAYS
                          ? t("admin.lifetime")
                          : days === 180
                            ? t("admin.days180")
                            : days === 365
                              ? t("admin.days365")
                              : t("admin.durationDays", { days });
                      return <Text style={styles.meta}>{t("admin.durationLabel", { label })}</Text>;
                    })()
                  : null}
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>{t("admin.premiumEmpty")}</Text>}
        />
      ) : section === "lawyers" ? (
        <FlatList
          contentContainerStyle={listContentStyle}
          data={lawyerVerifications}
          keyExtractor={(v) => v.id}
          renderItem={({ item }) => {
            const isVerified = item.status === "approved";
            const pending = item.status === "pending";
            const isFirm = item.kind === "firm";
            const title = isFirm ? (item.firmName ?? t("admin.lawFirm")) : (item.fullName ?? t("admin.lawyer"));
            const credential = isFirm
              ? t("admin.firmLicense", { no: item.licenseNumber ?? "—" })
              : t("admin.barNumber", { no: item.barNumber ?? "—" });
            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  {item.status !== "pending" && (
                    <View style={[styles.featuredBadge, item.status === "rejected" && styles.rejectedBadge]}>
                      <Text style={[styles.featuredBadgeText, item.status === "rejected" && styles.rejectBtnText]}>
                        {isVerified ? t("admin.trusted") : t("admin.rejected")}
                      </Text>
                    </View>
                  )}
                  <Text style={styles.title} numberOfLines={1}>{title}</Text>
                </View>
                <Text style={styles.meta}>
                  {credential}
                  {item.specialization ? t("admin.specialization", { spec: item.specialization }) : ""}
                </Text>
                <Text style={styles.meta}>
                  {t("admin.patternLabel", { pattern: t(isFirm ? "admin.patternFirm" : "admin.patternIndividual") })}
                </Text>
                <Text style={styles.meta}>
                  {t("admin.submittedBy", { name: ownerNames[item.lawyerId] ?? item.lawyerId.slice(0, 8), date: fmtDate(item.createdAt) })}
                </Text>
                {lawyerDocUrls[item.id] ? (
                  <Pressable onPress={() => setLawyerDocPreview(lawyerDocUrls[item.id])} style={styles.lawyerDocThumbWrap}>
                    <Image source={{ uri: lawyerDocUrls[item.id] }} style={styles.lawyerDocThumb} resizeMode="cover" />
                    <Text style={styles.lawyerDocThumbLabel}>{t("admin.proofUploaded")} — {t("admin.viewProof")}</Text>
                  </Pressable>
                ) : item.licenseImageUrl ? (
                  <Text style={[styles.meta, styles.rejectBtnText]}>{t("admin.proofMissing")}</Text>
                ) : (
                  <Text style={[styles.meta, styles.rejectBtnText]}>{t("admin.proofMissing")}</Text>
                )}

                {pending && (
                  <>
                    <TextInput
                      style={styles.regNotesInput}
                      placeholder={t("admin.decisionNotesPlaceholder")}
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={lawNotes[item.id] ?? ""}
                      onChangeText={(t) => setLawNotes((prev) => ({ ...prev, [item.id]: t }))}
                    />
                    <View style={styles.actionsRow}>
                      <Pressable
                        style={[styles.decideBtn, styles.approveBtn]}
                        onPress={() => decideLawyer(item.id, "approved")}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.decideBtnText}>{t("admin.approveLawyer")}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.decideBtn, styles.rejectBtn]}
                        onPress={() => decideLawyer(item.id, "rejected")}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.rejectBtnText}>{t("admin.reject")}</Text>
                      </Pressable>
                    </View>
                  </>
                )}

                {isVerified && (
                  <>
                    {item.status === "approved" && item.adminNotes ? (
                      <Text style={styles.meta}>{t("admin.notes", { notes: item.adminNotes })}</Text>
                    ) : null}
                    <View style={styles.actionsRow}>
                      <Pressable
                        style={[styles.decideBtn, styles.rejectBtn]}
                        onPress={() => decideLawyer(item.id, "rejected")}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.rejectBtnText}>{t("admin.revokeLawyerButton")}</Text>
                      </Pressable>
                    </View>
                  </>
                )}

                {item.status === "rejected" && (
                  <>
                    {item.adminNotes ? <Text style={styles.meta}>{t("admin.rejectReason", { notes: item.adminNotes })}</Text> : null}
                    <Text style={styles.hint}>{t("admin.lawyerRejectedHint")}</Text>
                  </>
                )}
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>{t("admin.lawyersEmpty")}</Text>}
        />
      ) : section === "registrations" ? (
        <FlatList
          contentContainerStyle={listContentStyle}
          data={registrations}
          keyExtractor={(r) => r.id}
          renderItem={({ item }) => {
            const office = offices.find((o) => o.id === item.officeId);
            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  {item.status !== "pending" && (
                    <View style={[styles.featuredBadge, item.status === "rejected" && styles.rejectedBadge]}>
                      <Text style={styles.featuredBadgeText}>
                        {item.status === "approved" ? t("admin.trustedF") : t("admin.rejectedF")}
                      </Text>
                    </View>
                  )}
                  <Text style={styles.title} numberOfLines={1}>{item.businessName}</Text>
                </View>
                <Text style={styles.meta}>
                  {t("admin.regOffice", { name: office?.name ?? item.officeId.slice(0, 8), regNo: item.commercialRegNo })}
                  {item.taxCardNo ? t("admin.taxNo", { no: item.taxCardNo }) : ""}
                </Text>
                <Text style={styles.meta}>
                  {t("admin.regOwner", { name: ownerNames[item.ownerId] ?? item.ownerId.slice(0, 8), date: fmtDate(item.requestedAt) })}
                </Text>
                {item.status === "pending" && (
                  <>
                    <TextInput
                      style={styles.regNotesInput}
                      placeholder={t("admin.decisionNotesPlaceholder")}
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={regNotes[item.id] ?? ""}
                      onChangeText={(t) => setRegNotes((prev) => ({ ...prev, [item.id]: t }))}
                    />
                    <View style={styles.actionsRow}>
                      <Pressable
                        style={[styles.decideBtn, styles.approveBtn]}
                        onPress={() => decideRegistration(item.id, "approved")}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.decideBtnText}>{t("admin.approve")}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.decideBtn, styles.rejectBtn]}
                        onPress={() => decideRegistration(item.id, "rejected")}
                        disabled={busyId === item.id}
                      >
                        <Text style={styles.rejectBtnText}>{t("admin.reject")}</Text>
                      </Pressable>
                    </View>
                  </>
                )}
                {item.status === "rejected" && item.adminNotes ? (
                  <Text style={styles.meta}>{t("admin.rejectReason", { notes: item.adminNotes })}</Text>
                ) : null}
                {item.status === "approved" && item.adminNotes ? (
                  <Text style={styles.meta}>{t("admin.notes", { notes: item.adminNotes })}</Text>
                ) : null}
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>{t("admin.registrationsEmpty")}</Text>}
        />
      ) : section === "listings" ? (
        <FlatList
          contentContainerStyle={listContentStyle}
          data={listings}
          keyExtractor={(l) => l.id}
          renderItem={({ item }) => {
            const featured = isCurrentlyFeatured(item.featuredUntil ?? null);
            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  {featured && (
                    <View style={styles.featuredBadge}>
                      <Text style={styles.featuredBadgeText}>{t("card.featured")}</Text>
                    </View>
                  )}
                  <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
                </View>
                <Text style={styles.meta}>
                  {formatPrice(item.price, item.currency)} · {t(item.status === "active" ? "mylistings.statusActive" : item.status === "draft" ? "mylistings.statusDraft" : item.status === "closed" ? "requestproperty.statusClosed" : "mylistings.statusExpired")}
                  {item.status === "closed" && item.closedReason ? ` (${t(CLOSE_REASON_LABELS[item.closedReason])})` : ""}
                  {" · "}{item.city}
                </Text>
                <View style={styles.actionsRow}>
                  <Chip label={t("admin.days30")} onPress={() => featureListing(item.id, 30)} />
                  <Chip label={t("admin.days7")} onPress={() => featureListing(item.id, 7)} />
                  {featured && (
                    <Pressable
                      style={styles.unfeatureBtn}
                      onPress={() => featureListing(item.id, null)}
                      disabled={busyId === item.id}
                    >
                      <Text style={styles.unfeatureBtnText}>{t("admin.unfeature")}</Text>
                    </Pressable>
                  )}
                </View>
                {/* الإغلاق الإداري متاح لأي إعلان غير مغلق (نشط/عرض معلّق/مسودة). */}
                {item.status !== "closed" && (
                  <>
                    <TextInput
                      style={styles.regNotesInput}
                      placeholder={t("admin.closeReasonPlaceholder")}
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={listingCloseNotes[item.id] ?? ""}
                      onChangeText={(t) => setListingCloseNotes((prev) => ({ ...prev, [item.id]: t }))}
                    />
                    <View style={styles.actionsRow}>
                      <Pressable
                        style={[styles.decideBtn, styles.rejectBtn]}
                        onPress={() => confirmCloseListing(item.id)}
                        disabled={busyId === `close:${item.id}`}
                      >
                        <Text style={styles.rejectBtnText}>{t("admin.closeListingButton")}</Text>
                      </Pressable>
                      {/* وسم «مباع عبر المنصة» للإعلان المحجوز بعقد بعد صرف موثّق
                          (الخادم يرفض إن لم يوجد صرف) — كان fn_mark_listing_sold
                          بلا أي زر، فيبقى المباع محجوزًا للأبد. */}
                      {item.status === "under_offer" && (
                        <Pressable
                          style={[styles.decideBtn, styles.approveBtn]}
                          onPress={() => confirmMarkListingSold(item.id)}
                          disabled={busyId === `sold:${item.id}`}
                        >
                          <Text style={styles.decideBtnText}>{t("admin.markSoldButton")}</Text>
                        </Pressable>
                      )}
                    </View>
                  </>
                )}
                {/* إعلان مغلق: نُميّز «مباع عبر المنصة» (لا استعادة) عن الإغلاق
                    الإداري/الإشرافي/الأرشفة (قابل للاستعادة). */}
                {item.status === "closed" && item.closedReason !== "sold" && (
                  <View style={styles.actionsRow}>
                    <Pressable
                      style={[styles.decideBtn, styles.approveBtn]}
                      onPress={() => confirmRestoreListing(item.id)}
                      disabled={busyId === `restore:${item.id}`}
                    >
                      <Text style={styles.decideBtnText}>{t("admin.restoreListingButton")}</Text>
                    </Pressable>
                  </View>
                )}
                {/* الحذف الإداري الآمن متاح لأي إعلان (يُؤرشف تلقائيًا عند وجود
                    صفقات/مستندات بدل الحذف النهائي — فلا تُتلف السجلات). */}
                <View style={styles.actionsRow}>
                  <Pressable
                    style={[styles.decideBtn, styles.rejectBtn]}
                    onPress={() => confirmDeleteListing(item.id)}
                    disabled={busyId === `delete:${item.id}`}
                  >
                    <Text style={styles.rejectBtnText}>{t("admin.deleteListing")}</Text>
                  </Pressable>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>{t("admin.listingsEmpty")}</Text>}
        />
      ) : section === "users" ? (
        <FlatList
          contentContainerStyle={listContentStyle}
          data={users.filter((u) => {
            const q = userQuery.trim().toLowerCase();
            if (!q) return true;
            const needle = `${u.fullName ?? ""} ${u.email ?? ""} ${u.moderationStatus ?? "active"} ${u.accountType ?? ""} ${u.id}`.toLowerCase();
            return needle.includes(q);
          })}
          keyExtractor={(u) => u.id}
          ListHeaderComponent={
            <TextInput
              style={styles.searchInput}
              placeholder={t("admin.userSearchPlaceholder")}
              placeholderTextColor={colors.onSurfaceVariant}
              value={userQuery}
              onChangeText={setUserQuery}
            />
          }
          renderItem={({ item }) => {
            const office = offices.find((o) => o.ownerId === item.id);
            const activeListings = listings.filter(
              (l) => l.ownerId === item.id && l.status === "active"
            ).length;
            const modStatus = item.moderationStatus ?? "active";
            const modStatusLabel: Record<string, string> = {
              active: "admin.statusActive",
              suspended: "admin.statusSuspended",
              banned: "admin.statusBanned",
            };
            const isAdmin = Boolean(item.isAdmin);
            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  <View
                    style={[
                      styles.featuredBadge,
                      modStatus === "banned"
                        ? styles.rejectedBadge
                        : modStatus === "suspended"
                          ? styles.flagBadgeDone
                          : null,
                    ]}
                  >
                    <Text style={[styles.featuredBadgeText, modStatus === "banned" && styles.rejectBtnText]}>
                      {t(modStatusLabel[modStatus])}
                    </Text>
                  </View>
                  <Text style={styles.title} numberOfLines={1}>{item.fullName || "—"}</Text>
                </View>
                <Text style={styles.meta}>
                  {t("admin.emailTypeLine", { email: item.email ?? t("admin.emailNotSynced"), type: t(item.accountType === "office" ? "profile.type.office" : item.accountType === "company" ? "profile.type.company" : "profile.type.individual") })}
                  {isAdmin ? t("admin.suffixPlatformAdmin") : ""}
                </Text>
                <Text style={styles.meta}>
                  {t("admin.trustAndListings", { score: item.trustScore, count: activeListings })}
                  {item.isLicensedBroker ? t("admin.suffixBroker") : ""}
                  {item.isLawyer ? t("admin.suffixLawyer") : ""}
                  {office ? t("admin.suffixOffice", { name: office.name }) : ""}
                </Text>
                {item.moderatedAt ? (
                  <Text style={styles.meta}>
                    {t("admin.lastModeration", { date: fmtDate(item.moderatedAt) })}
                  </Text>
                ) : null}
                {modStatus !== "active" && item.moderationNote ? (
                  <Text style={styles.meta}>{t("admin.reason", { note: item.moderationNote })}</Text>
                ) : null}
                {!isAdmin && (
                  <>
                    <TextInput
                      style={styles.regNotesInput}
                      placeholder={
                        modStatus === "active"
                          ? t("admin.banReasonPlaceholder")
                          : t("admin.updateReasonPlaceholder")
                      }
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={userNotes[item.id] ?? ""}
                      onChangeText={(t) => setUserNotes((prev) => ({ ...prev, [item.id]: t }))}
                    />
                    <View style={styles.actionsRow}>
                      <Pressable
                        style={[styles.decideBtn, styles.rejectBtn]}
                        onPress={() => moderateUser(item.id, "banned")}
                        disabled={busyId === item.id}
                      >
<Text style={styles.rejectBtnText}>{t("admin.ban")}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.decideBtn, styles.rejectBtn]}
                        onPress={() => moderateUser(item.id, "suspended")}
                        disabled={busyId === item.id}
                      >
<Text style={styles.rejectBtnText}>{t("admin.suspend")}</Text>
                      </Pressable>
                      {modStatus !== "active" && (
                        <Pressable
                          style={[styles.decideBtn, styles.approveBtn]}
                          onPress={() => moderateUser(item.id, "active")}
                          disabled={busyId === item.id}
                        >
<Text style={styles.decideBtnText}>{t("admin.restore")}</Text>
                        </Pressable>
                      )}
                    </View>
                    <View style={styles.divider} />
                    <Text style={styles.meta}>{t("admin.positiveActions")}</Text>
                    <TextInput
                      style={styles.regNotesInput}
                      placeholder={t("admin.warnPlaceholderPlain")}
                      placeholderTextColor={colors.onSurfaceVariant}
                      value={warningNotes[item.id] ?? ""}
                      onChangeText={(t) => setWarningNotes((prev) => ({ ...prev, [item.id]: t }))}
                    />
                    <View style={styles.actionsRow}>
                      <Pressable
                        style={[styles.decideBtn, styles.approveBtn]}
                        onPress={() => warnUser(item.id)}
                        disabled={busyId === `warn:${item.id}`}
                      >
<Text style={styles.decideBtnText}>{t("admin.warnButton")}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.decideBtn, styles.rejectBtn]}
                        onPress={() => adjustTrust(item.id, -10, item.trustScore - 10)}
                        disabled={busyId === `trust:${item.id}`}
                      >
                        <Text style={styles.rejectBtnText}>{t("admin.lowerTrust")}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.decideBtn, styles.approveBtn]}
                        onPress={() => adjustTrust(item.id, +10, item.trustScore + 10)}
                        disabled={busyId === `trust:${item.id}`}
                      >
                        <Text style={styles.decideBtnText}>{t("admin.raiseTrust")}</Text>
                      </Pressable>
                    </View>
                    <View style={styles.actionsRow}>
                      <Pressable
                        style={[styles.decideBtn, styles.approveBtn]}
                        onPress={() => confirmBrokerToggle(item)}
                        disabled={busyId === `broker:${item.id}`}
                      >
                        <Text style={styles.decideBtnText}>{t(item.isLicensedBroker ? "admin.brokerRevoke" : "admin.brokerGrant")}</Text>
                      </Pressable>
                      {item.isLawyer && (
                        <Pressable
                          style={[styles.decideBtn, styles.rejectBtn]}
                          onPress={() => confirmRevokeLawyer(item)}
                          disabled={busyId === `lawyer:${item.id}`}
                        >
                          <Text style={styles.rejectBtnText}>{t("admin.revokeLawyerShort")}</Text>
                        </Pressable>
                      )}
                      {office && (
                        <Pressable
                          style={[styles.decideBtn, styles.rejectBtn]}
                          onPress={() => confirmToggleOfficeHidden(office)}
                          disabled={busyId === `hide:${office.id}`}
                        >
                          <Text style={styles.rejectBtnText}>{t(office.isHidden ? "admin.showOffice" : "admin.hideOffice")}</Text>
                        </Pressable>
                      )}
                    </View>
                  </>
                )}
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>{t("admin.usersEmpty")}</Text>}
        />
      ) : section === "requests" ? (
        <ScrollView contentContainerStyle={listContentStyle}>
          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("drawer.requestProperty")}</Text>
            <Text style={styles.hint}>{t("requestproperty.noMatches")}</Text>
          </View>
          {propertyRequests.length === 0 && <Text style={styles.emptyText}>{t("requestproperty.myRequests")}: 0</Text>}
          {propertyRequests.map((r) => (
            <View key={r.id} style={styles.card}>
              <Text style={styles.title}>{r.propertyType} — {r.city}{r.district ? ` / ${r.district}` : ""}</Text>
              <Text style={styles.meta}>{r.purpose} · {r.minBudget ?? "—"}–{r.maxBudget ?? "—"} {r.currency}{r.bedroomsMin ? ` · ${r.bedroomsMin}+` : ""}</Text>
              <Pressable style={[styles.decideBtn, styles.rejectBtn]} disabled={busyId === `req:${r.id}`} onPress={() => confirmAction(t("requestproperty.closeRequest"), t("requestproperty.closeRequest"), async () => {
                setBusyId(`req:${r.id}`);
                try { await svc.closePropertyRequest(r.id); setPropertyRequests((prev) => prev.filter((x) => x.id !== r.id)); }
                catch (e) { notifyAlert(t("admin.error"), humanErrorMessage(e, t, t("admin.decisionFail"))); }
                finally { setBusyId(null); }
              })}>
                <Text style={styles.rejectBtnText}>{t("requestproperty.closeRequest")}</Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : section === "meetings" ? (
        <ScrollView contentContainerStyle={listContentStyle}>
          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("admin.meetingsTitle")}</Text>
            <Text style={styles.hint}>{t("admin.meetingsHint")}</Text>
          </View>
          {meetingDeals.length === 0 && <Text style={styles.emptyText}>{t("admin.meetingsEmpty")}</Text>}
          {meetingDeals.map((deal) => {
            const wits = meetingWitnesses[deal.id] ?? [];
            const present = wits.filter((w) => w.presentAtMeeting === true).length;
            return (
              <View key={deal.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.title} numberOfLines={1}>
                    {t("admin.meetingsDeal", { title: listings.find((ls) => ls.id === deal.listingId)?.title ?? deal.id.slice(0, 8) })}
                  </Text>
                  <Text style={styles.txnStatus}>{t(STAGE_LABELS[deal.stage] ?? "deals.stage.browsing")}</Text>
                </View>
                <Text style={styles.meta}>
                  {t("admin.meetingsParties", {
                    buyer: ownerNames[deal.buyerId] ?? deal.buyerId?.slice(0, 8) ?? "—",
                    seller: ownerNames[deal.sellerId] ?? deal.sellerId?.slice(0, 8) ?? "—",
                  })}
                </Text>
                <Text style={styles.meta}>
                  {t("deal.valueLabel")}:{" "}
                  {formatPrice(
                    deal.offerAmount ?? 0,
                    listings.find((ls) => ls.id === deal.listingId)?.currency ?? "USD"
                  )}
                </Text>
                <View style={styles.divider} />
                <Text style={[styles.regStatusLabel, { color: deal.meetingHeld ? colors.secondary : colors.onSurfaceVariant }]}>
                  {deal.meetingHeld ? t("admin.meetingsStatusHeld") : t("admin.meetingsStatusPending")}
                </Text>
                <Text style={styles.meta}>{t("meeting.linkLabel")}</Text>
                <TextInput
                  style={styles.input}
                  value={meetingLinkInputs[deal.id] ?? ""}
                  onChangeText={(v) => setMeetingLinkInputs((prev) => ({ ...prev, [deal.id]: v }))}
                  placeholder={t("meeting.linkPlaceholder")}
                  placeholderTextColor={colors.onSurfaceVariant}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!deal.meetingHeld}
                />
                <View style={styles.actionsRow}>
                  <Pressable
                    style={[styles.decideBtn, styles.approveBtn]}
                    onPress={() => saveMeetingLinkOp(deal)}
                    disabled={busyId === `meetingLink:${deal.id}` || !(meetingLinkInputs[deal.id] ?? "").trim() || deal.meetingHeld}
                  >
                    <Text style={styles.decideBtnText}>
                      {busyId === `meetingLink:${deal.id}` ? t("meeting.linkSaving") : t("admin.meetingsSave")}
                    </Text>
                  </Pressable>
                  {deal.meetingLink == null && !deal.meetingHeld && (
                    <Pressable
                      style={[styles.decideBtn, styles.approveBtn]}
                      onPress={() => generateMeetingLinkOp(deal)}
                      disabled={busyId === `meetingGen:${deal.id}`}
                    >
                      <Text style={styles.decideBtnText}>{t("admin.meetingsGenerate")}</Text>
                    </Pressable>
                  )}
                  {deal.meetingLink != null && (
                    <Pressable style={[styles.decideBtn]} onPress={() => Linking.openURL(deal.meetingLink!)}>
                      <Text style={styles.txnStatus}>{t("admin.meetingsOpened")}</Text>
                    </Pressable>
                  )}
                  {!deal.meetingHeld && (
                    <Pressable
                      style={[styles.decideBtn, styles.rejectBtn]}
                      onPress={() => confirmMeetingOp(deal)}
                      disabled={busyId === `confirmMeeting:${deal.id}`}
                    >
                      <Text style={styles.rejectBtnText}>
                        {busyId === `confirmMeeting:${deal.id}` ? t("meeting.linkSaving") : t("admin.meetingsConfirmMeeting")}
                      </Text>
                    </Pressable>
                  )}
                </View>
                {wits.length > 0 ? (
                  <View style={{ marginTop: spacing.xs }}>
                    <Text style={styles.regStatusLabel}>{t("meeting.witnessesCount", { present, total: wits.length })}</Text>
                    {wits.map((w) => (
                      <View key={w.id} style={styles.statRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.meta} numberOfLines={1}>{w.fullName}</Text>
                          <Text style={styles.txnMeta} numberOfLines={1}>
                            {w.status}
                            {w.presentAtMeeting === true ? " · " + t("meeting.present") : ""}
                          </Text>
                        </View>
                        {w.status !== "rejected" && w.presentAtMeeting !== true && (
                          <Pressable
                            style={[styles.decideBtn, styles.approveBtn]}
                            onPress={() => markPresentOp(deal.id, w)}
                            disabled={busyId === `markPresent:${w.id}`}
                          >
                            <Text style={styles.decideBtnText}>
                              {busyId === `markPresent:${w.id}` ? t("meeting.linkSaving") : t("meeting.markPresent")}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.hint}>{t("witness.empty")}</Text>
                )}
              </View>
            );
          })}
        </ScrollView>
      ) : section === "support" ? (
        <ScrollView contentContainerStyle={listContentStyle}>
          <View style={styles.card}>
            <Text style={styles.regStatusLabel}>{t("admin.supportTitle")}</Text>
            <Text style={styles.hint}>{t("admin.supportHint")}</Text>
          </View>
          {supportQueue.length === 0 && <Text style={styles.emptyText}>{t("admin.supportEmpty")}</Text>}
          {supportQueue.map((ticket) => (
            <View key={ticket.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.title} numberOfLines={2}>{ticket.subject}</Text>
                <SupportPriorityBadge priority={ticket.priority} />
              </View>
              <Text style={styles.meta}>
                {t("admin.supportFrom", { name: ticket.userName ?? ownerNames[ticket.userId] ?? ticket.userId.slice(0, 8) })}
                {" · "}
                {t(SUPPORT_CATEGORY_LABEL_KEY[ticket.category] ?? "support.catGeneral")}
                {" · "}
                {t(SUPPORT_STATUS_LABEL_KEY[ticket.status])}
                {" · "}
                {t("support.sla", { hours: ticket.slaHours })}
              </Text>
              <Text style={styles.meta}>{ticket.body}</Text>
              {openSupportTicketId === ticket.id ? (
                <>
                  {supportReplies.map((r) => (
                    <Text key={r.id} style={styles.meta}>
                      {r.isAdmin ? t("support.team") : (ticket.userName ?? t("support.you"))}: {r.body}
                    </Text>
                  ))}
                  <TextInput
                    style={styles.input}
                    value={supportReplyText}
                    onChangeText={setSupportReplyText}
                    placeholder={t("support.replyPlaceholder")}
                    placeholderTextColor={colors.onSurfaceVariant}
                    multiline
                  />
                  <View style={styles.actionsRow}>
                    <Pressable
                      style={[styles.decideBtn, styles.approveBtn]}
                      onPress={() => replySupportOp(ticket)}
                      disabled={busyId === `supportReply:${ticket.id}` || !supportReplyText.trim()}
                    >
                      <Text style={styles.decideBtnText}>{t("support.reply")}</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.decideBtn, styles.rejectBtn]}
                      onPress={() => closeSupportOp(ticket)}
                      disabled={busyId === `supportClose:${ticket.id}`}
                    >
                      <Text style={styles.rejectBtnText}>{t("support.closeTicket")}</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <View style={styles.actionsRow}>
                  <Pressable
                    style={[styles.decideBtn, styles.approveBtn]}
                    onPress={() => openSupportOp(ticket)}
                    disabled={busyId === `supportOpen:${ticket.id}`}
                  >
                    <Text style={styles.decideBtnText}>{t("support.openTicket")}</Text>
                  </Pressable>
                </View>
              )}
            </View>
          ))}
        </ScrollView>
      ) : (
        <FlatList
          contentContainerStyle={listContentStyle}
          data={offices}
          ListHeaderComponent={
            <>
              <View style={styles.royaCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.title}>{t("admin.autoInstitutionalFlag")}</Text>
                  <Text style={styles.meta}>
                    {t("admin.royaCardMsg", { email: ROYA_OFFICE_EMAIL })}
                  </Text>
                </View>
                <Switch
                  value={royaPremiumEnabled}
                  onValueChange={toggleRoyaPremium}
                  disabled={busyId === "roya"}
                />
              </View>
              <View style={styles.whatsappCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>{t("admin.platformWhatsapp")}</Text>
                <Text style={styles.meta}>
                  {t("admin.whatsappHint")}
                </Text>
              </View>
              <TextInput
                style={styles.whatsappInput}
                textAlign="left"
                keyboardType="phone-pad"
                placeholder="9665XXXXXXXX"
                placeholderTextColor={colors.onSurfaceVariant}
                value={whatsappNumber}
                onChangeText={setWhatsappNumber}
              />
              <Pressable
                style={styles.whatsappSave}
                onPress={saveWhatsappNumber}
                disabled={savingWhatsapp}
              >
                <Text style={styles.whatsappSaveText}>
                  {savingWhatsapp ? t("admin.saving") : t("admin.saveNumber")}
                </Text>
              </Pressable>
            </View>
            </>
          }
          keyExtractor={(o) => o.id}
          renderItem={({ item }) => {
            const lifetime = isLifetimePremium(item.premiumUntil ?? null);
            const premium = item.isPremium && isCurrentlyFeatured(item.premiumUntil ?? null);
            const daysLeft =
              premium && item.premiumUntil
                ? (new Date(item.premiumUntil).getTime() - Date.now()) / (24 * 60 * 60 * 1000)
                : null;
            const activeTier = !premium
              ? null
              : lifetime
                ? "lifetime"
                : daysLeft !== null && daysLeft > 270
                  ? "365"
                  : daysLeft !== null && daysLeft > 150
                    ? "180"
                    : "30";
            const daysUntil = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  {premium && (
                    <View style={styles.featuredBadge}>
                      <Text style={styles.featuredBadgeText}>{lifetime ? t("admin.premiumLifetime") : t("card.featured")}</Text>
                    </View>
                  )}
                  <Text style={styles.title} numberOfLines={1}>{item.name}</Text>
                </View>
                <Text style={styles.meta}>
                  {ownerNames[item.ownerId] ?? t("admin.ownerFallback", { ownerId: item.ownerId })}
                  {premium && t("admin.expiresIn", { date: fmtDate(item.premiumUntil ?? "") })}
                </Text>
                <View style={styles.actionsRow}>
                  <Chip label={t("admin.lifetime")} active={activeTier === "lifetime"} onPress={() => premiumOffice(item.id, LIFETIME_PREMIUM_UNTIL)} />
                  <Chip label={t("admin.days365")} active={activeTier === "365"} onPress={() => premiumOffice(item.id, daysUntil(365))} />
                  <Chip label={t("admin.days180")} active={activeTier === "180"} onPress={() => premiumOffice(item.id, daysUntil(180))} />
                  <Chip label={t("admin.days30")} active={activeTier === "30"} onPress={() => premiumOffice(item.id, daysUntil(30))} />
                  {premium && (
                    <Pressable
                      style={styles.unfeatureBtn}
                      onPress={() => premiumOffice(item.id, null)}
                      disabled={busyId === item.id}
                    >
                      <Text style={styles.unfeatureBtnText}>{t("admin.unfeature")}</Text>
                    </Pressable>
                  )}
                </View>
                <View style={styles.actionsRow}>
                  <Pressable
                    style={[styles.decideBtn, item.isHidden ? styles.approveBtn : styles.rejectBtn]}
                    onPress={() => confirmToggleOfficeHidden(item)}
                    disabled={busyId === `hide:${item.id}`}
                  >
                    <Text style={item.isHidden ? styles.decideBtnText : styles.rejectBtnText}>
                      {t(item.isHidden ? "admin.showOffice" : "admin.hideOffice")}
                    </Text>
                  </Pressable>
                </View>
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>{t("admin.officesEmpty")}</Text>}
        />
      )}

      <Modal visible={openProof != null} transparent animationType="fade" onRequestClose={() => setOpenProof(null)}>
        {openProof != null && (() => {
          const url = proofUrls[openProof] ?? "";
          const txn = txns.find((x) => x.id === openProof);
          const proofPath = txn?.sellerReceiptPath ?? txn?.proofPath ?? "";
          const isPdf = proofPath.toLowerCase().endsWith(".pdf");
          return (
            <View style={styles.modalWrap}>
              <View style={styles.modalCard}>
                <Text style={styles.regStatusLabel}>{t("pays.viewProofTitle")}</Text>
                {txn ? (
                  <Text style={styles.meta}>
                    {t(TXN_KIND_LABELS[txn.kind])} — {(txn.amount ?? 0).toLocaleString("en-US")} {txn.currency}
                  </Text>
                ) : null}
                {url && isPdf ? (
                  <>
                    <Pressable
                      style={styles.whatsappSave}
                      onPress={() => {
                        void Linking.openURL(url).catch(() => notifyAlert(t("admin.opProofOpenFail"), t("pays.proofOpenFail")));
                      }}
                    >
                      <Text style={styles.whatsappSaveText}>{t("pays.proofOpenExternal")}</Text>
                    </Pressable>
                    <Text style={styles.hint}>{t("pays.proofPdfHint")}</Text>
                  </>
                ) : url ? (
                  <Image source={{ uri: url }} style={styles.proofImage} resizeMode="contain" />
                ) : (
                  <Text style={styles.hint}>{t("pays.proofViewUnavailable")}</Text>
                )}
                <Pressable style={styles.whatsappSave} onPress={() => setOpenProof(null)}>
                  <Text style={styles.whatsappSaveText}>{t("deal.cancel")}</Text>
                </Pressable>
              </View>
            </View>
          );
        })()}
      </Modal>

      <Modal visible={lawyerDocPreview != null} transparent animationType="fade" onRequestClose={() => setLawyerDocPreview(null)}>
        <View style={styles.modalWrap}>
          <View style={styles.modalCard}>
            <Text style={styles.regStatusLabel}>{t("admin.lawyerLicenseDoc")}</Text>
            {lawyerDocPreview ? (
              <Image source={{ uri: lawyerDocPreview }} style={styles.proofImage} resizeMode="contain" />
            ) : null}
            <Pressable style={styles.whatsappSave} onPress={() => setLawyerDocPreview(null)}>
              <Text style={styles.whatsappSaveText}>{t("deal.cancel")}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm, backgroundColor: colors.background, padding: spacing.lg },
  segmentRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, padding: spacing.containerMargin, paddingBottom: 0 },
  segmentScroll: { flexGrow: 0, flexShrink: 0 },
  content: { padding: spacing.containerMargin, paddingBottom: spacing.containerMargin + 80, gap: spacing.sm },
  card: {
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: spacing.md,
    gap: 4,
  },
  cardHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
  royaCard: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.secondaryContainer,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  whatsappCard: {
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    gap: spacing.sm,
  },
  whatsappInput: {
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.onSurface,
    fontSize: typography.bodyMd.fontSize,
    textAlign: isArabic ? "right" : "left",
  },
  whatsappSave: {
    alignSelf: isArabic ? "flex-end" : "flex-start",
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  whatsappSaveText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  bankDetailCard: {
    borderLeftWidth: 3,
    borderLeftColor: colors.secondary,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  bankDetailRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    gap: spacing.sm,
    marginTop: spacing.xs,
    alignItems: "flex-start",
  },
  bankDetailLabel: {
    fontSize: typography.labelSm.fontSize,
    fontWeight: "600",
    color: colors.primary,
    flexShrink: 0,
    textAlign: isArabic ? "right" : "left",
  },
  bankDetailValue: {
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    flexShrink: 1,
    textAlign: "left",
    letterSpacing: 0.5,
  },
  title: { flex: 1, fontSize: typography.bodyLg.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  meta: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  featuredBadge: { backgroundColor: colors.secondaryContainer, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full },
  featuredBadgeText: { fontSize: 11, fontWeight: "700", color: colors.onSecondaryContainer },
  actionsRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.xs, flexWrap: "wrap" },
  unfeatureBtn: { paddingHorizontal: spacing.sm, paddingVertical: 6 },
  unfeatureBtnText: { fontSize: 12, color: colors.error, fontWeight: "600" },
  flagConfirmBtn: { paddingHorizontal: spacing.sm, paddingVertical: 6 },
  flagConfirmBtnText: { fontSize: 12, color: colors.secondary, fontWeight: "700" },
  flagBadgeDone: { backgroundColor: colors.surfaceContainerHigh },
  flagBadgeDoneText: { fontSize: 11, fontWeight: "700", color: colors.onSurfaceVariant },
  flagBadgeReviewing: { backgroundColor: colors.primaryContainer },
  searchInput: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
    color: colors.onSurface,
    fontSize: 13,
    textAlign: isArabic ? "right" : "left",
  },
  emptyText: { textAlign: "center", color: colors.onSurfaceVariant },
  retryButton: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  anomalyHigh: { fontWeight: "700", color: colors.error },
  rejectedBadge: { backgroundColor: colors.errorContainer, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full },
  regNotesInput: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    marginTop: spacing.xs,
    color: colors.onSurface,
    fontSize: 13,
    textAlign: isArabic ? "right" : "left",
  },
  decideBtn: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.full },
  approveBtn: { backgroundColor: colors.secondary },
  rejectBtn: { backgroundColor: colors.errorContainer },
  decideBtnText: { fontSize: 13, fontWeight: "700", color: colors.onSecondary },
  rejectBtnText: { fontSize: 13, fontWeight: "700", color: colors.onErrorContainer },
  divider: { height: 1, backgroundColor: colors.outlineVariant, marginVertical: spacing.sm },
  regStatusLabel: { fontSize: 13, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left", marginBottom: spacing.xs },
  statRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: spacing.xs,
  },
  statRowLabel: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", flex: 1 },
  statRowValue: { fontSize: 13, fontWeight: "700", color: colors.onSurface },
  hint: { fontSize: 12, color: colors.outline, textAlign: isArabic ? "right" : "left", marginTop: spacing.sm },
  txnHead: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  txnTitle: { flex: 1, fontSize: 13, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  txnMeta: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", marginTop: 2 },
  sellerAckBox: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: radius.md, padding: spacing.sm, marginTop: spacing.xs, gap: spacing.xs },
  txnStatusBox: { backgroundColor: colors.surfaceContainerHigh, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full },
  txnStatus: { fontSize: 11, fontWeight: "700", color: colors.onSurfaceVariant },
  input: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    marginVertical: spacing.xs,
    backgroundColor: colors.surfaceContainerLowest,
    color: colors.onSurface,
    fontSize: 13,
    textAlign: isArabic ? "right" : "left",
  },
  primaryButton: {
    marginTop: spacing.xs,
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  smallDangerButton: {
    marginTop: spacing.xs,
    alignSelf: isArabic ? "flex-start" : "flex-end",
    borderWidth: 1,
    borderColor: colors.error,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  smallDangerButtonText: { fontSize: 12, color: colors.error, fontWeight: "700" },
  modalWrap: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center", padding: spacing.containerMargin },
  modalCard: { backgroundColor: colors.surfaceContainerLowest, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm, width: "100%", maxWidth: 420 },
  proofImage: { width: "100%", height: 320, borderRadius: radius.sm, backgroundColor: colors.surfaceContainerLow },
  lawyerDocThumbWrap: { marginTop: spacing.xs, gap: spacing.xs },
  lawyerDocThumb: { width: "100%", height: 140, borderRadius: radius.sm, backgroundColor: colors.surfaceContainerLow },
  lawyerDocThumbLabel: { fontSize: typography.labelSm.fontSize, color: colors.secondary },
  });
}
