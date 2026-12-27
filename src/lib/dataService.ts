/**
 * dataService.ts
 * ----------------------------------------------------------------------------
 * طبقة وسيطة واحدة بين الواجهات وأي مصدر بيانات. الهدف: أن تعمل الشاشات مع
 * بيانات وهمية محليًا فور تشغيل `expo start` بدون أي إعداد، وأن يتحول التطبيق
 * تلقائيًا لاستخدام Supabase الحقيقي بمجرد ضبط متغيرات البيئة (.env) — دون أي
 * تعديل في كود الشاشات نفسها.
 *
 * **مهم جدًا:** هذه الطبقة تُشغّل فحص `scanMessageForCircumvention` وتتحقق من
 * `isValidTransition` قبل أي عملية كتابة، لكن هذا التطبيق (Expo) هو "العميل"
 * فقط. أي تحقق يحدث هنا **يجب تكراره أيضًا على الخادم** (RLS + Triggers في
 * supabase/schema.sql) لأن أي شخص يمكنه استدعاء Supabase API مباشرة متجاوزًا
 * هذا التطبيق بالكامل. هذه الطبقة تمنع الأخطاء والتلاعب البسيط وتحسّن تجربة
 * المستخدم (رفض فوري)، وليست خط الدفاع الوحيد أو الأخير.
 * ----------------------------------------------------------------------------
 */

import { scanMessageForCircumvention } from "./contactFilter";
import { isValidTransition, STAGE_ORDER } from "./gating";
import { computeEndDate, isAgreementExpired } from "./exclusiveAgreement";
import { splitEscrowDisbursement, splitRentEscrowDisbursement } from "./escrowSplit";
import { hasCompleteLeaseTerms, leaseEndDate, rentRequiredHeld, rentSecurityAmount, validateLeaseTerms, type LeaseTerms } from "./rentTerms";
import { supabase, supabaseUrl } from "./supabaseClient";
import { CONFIG_ERROR_MESSAGE, DATA_MODE } from "./appConfig";
import { DEV_BYPASS_AUTH, DEV_USER_ID } from "./devBypass";
import { FREE_ACTIVE_LISTING_LIMIT, LIFETIME_DURATION_DAYS, PLATFORM_FEES_FALLBACK } from "./freeLimits";
import { resolveEffectivePremium } from "./featured";
import {
  normalizeListingFilters,
  normalizePage,
  paginateListings,
  type ListingFilters,
  type ListingPage,
} from "./search";
import { PLATFORM_WHATSAPP_NUMBER } from "./platformContact";
import { rankOffices, type OfficeDirectoryItem } from "./officeRanking";
import { localGet, localSet } from "./localStore";
import { thumbnailStoragePath } from "./offlineCore";
import { normalizeBankReference, sha256Hex, verificationChecklistComplete } from "./payments";
import { sniffDocumentMime, validateDocumentFile } from "./documentUpload";
import {
  listMockNotifications,
  markAllMockNotificationsRead,
  markMockNotificationRead,
  mockUnreadNotificationCount,
  pushMockNotification,
  seedMockNotification,
} from "./mockNotifications";
import {
  mockListings,
  mockConversations,
  mockMessages,
  mockDeals,
  mockExclusiveAgreements,
  mockOffices,
  mockFavorites,
  mockLawyerAssignments,
  mockLawyerVerifications,
  mockLawFirms,
  mockContractSignatures,
  mockPropertyVerifications,
  mockOfficeReviews,
  mockLawyerReviews,
  mockProfiles,
  mockOfficeRegistrations,
  mockPremiumRequests,
  mockEscrowDisbursements,
  mockPayoutReceipts,
  mockPayoutReceiptHistory,
  mockCircumventionFlags,
  mockPropertyRequests,
  MOCK_CURRENT_USER_ID,
  MOCK_USER_EMAILS,
  mockProfileIdentities,
  mockListingViews,
} from "./mockData";
import type {
  Listing,
  ListingViewStats,
  DeedStatus,
  Conversation,
  Message,
  Deal,
  DealStage,
  AuditEvent,
  EscrowDisbursement,
  EscrowPayoutReceipt,
  PayoutPayee,
  PayoutTransferConfirmation,
  ExclusiveListingAgreement,
  Office,
  Profile,
  OfficeReview,
  LawyerReview,
  LawyerDirectoryItem,
  PropertyVerification,
  LawyerAssignment,
  LawyerVerification,
  LawFirm,
  ContractSignature,
  ContractSignatureRole,
  ContractSignatureType,
  OfficeRegistration,
  PlatformFees,
  PremiumRequest,
  CircumventionFlag,
  ReportedAccount,
  AppNotification,
  PropertyRequest,
  PropertyRequestMatch,
  PropertyDocument,
  PropertyDocumentKind,
  DocumentViewSession,
  PlatformStaffRole,
  PlatformStaffMember,
  WhatsAppLead,
  FinancialTransaction,
  FinancialTxnKind,
  FinancialTxnDirection,
  DealApproval,
  DealApprovalRole,
  BankAccountLite,
  BankAccountFull,
  BankAccountForDeal,
  BankAccountFullForDeal,
  PlatformBankAccount,
  DealCancelCause,
  DealCancellationRequest,
  FinancialDealLedgerRow,
  DealWitness,
  IdentityType,
  PartyIdentitySlot,
  ContractIdentity,
  PendingApprovalCounts,
  PremiumTier,
  SupportTicket,
  SupportTicketPriority,
  SupportTicketReply,
  OfficeTeamMember,
  OfficeAdvancedAnalytics,
} from "./types";

export class CircumventionBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CircumventionBlockedError";
  }
}

export class InvalidStageTransitionError extends Error {
  constructor(from: DealStage, to: DealStage) {
    super(`انتقال غير مسموح من "${from}" إلى "${to}"`);
    this.name = "InvalidStageTransitionError";
  }
}

export class MissingExclusiveAgreementError extends Error {
  constructor() {
    super("لا يمكن نشر الإعلان قبل توقيع عقد الإدراج الحصري.");
    this.name = "MissingExclusiveAgreementError";
  }
}

/** رابط مشاركة دعوة الشاهد — على الويب يُبنى من أصل الصفحة الحقيقية (يُفتح
 *  مباشرة)، وعلى الأجهزة يُدوَّر بوصلة إطار غير عميقة حتى تتعامل لوحة
 *  المطورين/المتصفح مع إعادة التوجيه. بلا اعتماد على وحدات expo في هذه
 *  الطبقة (اختبارات node لا حمولات أصلية). */
function witnessInviteUrl(token: string): string {
  const anyWin = globalThis as { window?: { location?: { origin?: string } } };
  const origin = anyWin.window?.location?.origin;
  if (origin && origin.startsWith("http")) return `${origin}/witness/${token}`;
  return `aqari://witness/${token}`;
}

/** امتداد الملف من نوعه للمستندات القانونية المرافقة (صورة أو PDF). */
function witnessDocExtension(mime?: string | null): string {
  const m = (mime ?? "").toLowerCase();
  if (m.includes("pdf")) return "pdf";
  if (m.includes("png")) return "png";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("heic") || m.includes("heif")) return "heic";
  return "img";
}

/** رمز دعوة عشوائي طويل (مرآة 128-bit في الخادم). */
function makeInviteToken(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
  const cryptoGlobal = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoGlobal?.getRandomValues) {
    const bytes = new Uint8Array(24);
    cryptoGlobal.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  }
  return Array.from({ length: 24 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}

/** إعادة ضبط ملفات الشهود في وضع المحاكاة (لاختبارات الوحدة فقط). */
export function clearMockWitnessRows(): void {
  mockWitnessRows.splice(0, mockWitnessRows.length);
}

/** مرآة fn_server_contract_hash (20261204 v2): بصمة كل حقل قانوني معروض
 *  في بنود العقد (الصفقة/العقار/الأطراف بهوياتهم المقنّعة/العمولة/المحامي
 *  واعتماده) — خانات التنفيذ (التواقيع والشهود) ربطها مستقل. */
function mockServerContractHash(dealId: string): string | null {
  const deal = mockDeals.find((d) => d.id === dealId);
  if (!deal || deal.stage !== "contract_generated") return null;
  const listing = mockListings.find((l) => l.id === deal.listingId) ?? null;
  const agreement = mockExclusiveAgreements.find((a) => a.listingId === deal.listingId) ?? null;
  const lawyer = mockLawyerAssignments.filter((a) => a.dealId === dealId && a.status === "accepted").pop() ?? null;
  const party = (uid: string) => ({
    id: uid,
    fullName: mockProfiles[uid]?.fullName ?? null,
    idType: mockProfileIdentities[uid]?.idType ?? null,
    idNumberMasked: mockProfileIdentities[uid]?.idNumberMasked ?? null,
    idNumber: mockProfileIdentities[uid]?.idNumber?.trim().toLowerCase() ?? null,
  });
  const content = JSON.stringify({
    template: "aqari-contract-v2",
    deal: {
      id: deal.id, listingId: deal.listingId, buyerId: deal.buyerId, sellerId: deal.sellerId,
      dealType: deal.dealType ?? null, offerAmount: deal.offerAmount ?? null,
      createdAt: deal.createdAt, contractGeneratedAt: deal.contractGeneratedAt ?? null,
      rentMonths: deal.rentMonths ?? null, leaseStart: deal.leaseStart ?? null,
      leaseEnd: deal.leaseEnd ?? null, depositMonths: deal.depositMonths ?? null,
      noticeDays: deal.noticeDays ?? null,
    },
    listing: listing && {
      id: listing.id, ownerId: listing.ownerId, title: listing.title, price: listing.price,
      currency: listing.currency, purpose: listing.purpose, propertyType: listing.propertyType,
      city: listing.city, district: listing.district, bedrooms: listing.bedrooms,
      bathrooms: listing.bathrooms, areaSqm: listing.areaSqm,
    },
    seller: party(deal.sellerId), buyer: party(deal.buyerId),
    commissionPercent: agreement?.commissionPercent ?? null,
    lawyer: lawyer && { assignmentId: lawyer.id, lawyerId: lawyer.lawyerId, feePercent: lawyer.feePercent },
  });
  return sha256Hex(new TextEncoder().encode(content));
}

/** مرآة fn_deal_final_contract_hash (20261203): البصمة الخادمية وحدها؛
 *  undefined إن وقّع طرف على بصمة مختلفة عنها. */
function mockFinalContractHash(dealId: string): string | null | undefined {
  const deal = mockDeals.find((d) => d.id === dealId);
  if (!deal) return null;
  const server = mockServerContractHash(dealId);
  const sig = (role: string, signerId: string) =>
    mockContractSignatures.find((x) => x.dealId === dealId && x.role === role && x.signerId === signerId);
  const buyer = sig("buyer", deal.buyerId);
  const seller = sig("seller", deal.sellerId);
  if (!buyer || !seller) return null;
  if (!server || (buyer.contractHash ?? null) !== server || (seller.contractHash ?? null) !== server) return undefined;
  const lawyer = mockLawyerAssignments.filter((a) => a.dealId === dealId && a.status === "accepted").pop();
  if (lawyer) {
    const ls = sig("lawyer", lawyer.lawyerId);
    if (!ls || (ls.contractHash ?? null) !== server) return undefined;
  }
  return server;
}

/** مرآة fn_deal_agreed_contract_hash (20261203): البصمة الخادمية متى تولّد العقد. */
function mockAgreedContractHash(dealId: string): string | null {
  return mockServerContractHash(dealId);
}

/** مرآة fn_witness_identity_excluded (20261205، قرار المجلس): هوية الشاهد
 *  تطابق طرفًا أو المحامي أو أي حساب حساس موثّق الهوية أو المتحقق نفسه =
 *  غير مستقل (مطابقة عالمية للموثّقين)؛ وحساب حساس بلا هوية يحظر فقط
 *  الصفقة المرتبط بها فعليًا (فاعل حالي/متحقق/مشغّل اجتماع/داعٍ/طرف). */
function mockWitnessExcluded(dealId: string, idNumber: string, verifiedBy?: string | null, actorId?: string | null): boolean {
  const deal = mockDeals.find((d) => d.id === dealId);
  if (!deal) return false;
  const norm = idNumber.trim().toLowerCase();
  if (!norm) return false;
  const excludedIds = new Set<string>([deal.buyerId, deal.sellerId]);
  for (const a of mockLawyerAssignments) {
    if (a.dealId === dealId && (a.status === "accepted" || a.status === "pending")) excludedIds.add(a.lawyerId);
  }
  for (const prof of Object.values(mockProfiles)) if (prof.isAdmin) excludedIds.add(prof.id);
  for (const m of mockStaffRows.values()) {
    if (!m.revokedAt && (m.service === "" || m.service === "financial" || m.service === "meetings" || m.role === "verifier")) excludedIds.add(m.userId);
  }
  if (deal.meetingHeldBy) excludedIds.add(deal.meetingHeldBy);
  if (verifiedBy) excludedIds.add(verifiedBy);
  const sensitiveIds = new Set<string>();
  for (const prof of Object.values(mockProfiles)) if (prof.isAdmin) sensitiveIds.add(prof.id);
  for (const m of mockStaffRows.values()) {
    if (!m.revokedAt && (m.service === "" || m.service === "financial" || m.service === "meetings" || m.role === "admin" || m.role === "verifier")) sensitiveIds.add(m.userId);
  }
  const linkedIds = new Set<string>([deal.buyerId, deal.sellerId]);
  for (const a of mockLawyerAssignments) {
    if (a.dealId === dealId && (a.status === "accepted" || a.status === "pending")) linkedIds.add(a.lawyerId);
  }
  if (deal.meetingHeldBy) linkedIds.add(deal.meetingHeldBy);
  if (verifiedBy) linkedIds.add(verifiedBy);
  if (actorId) linkedIds.add(actorId);
  for (const w of mockWitnessRows) {
    if (w.dealId === dealId) {
      linkedIds.add(w.invitedBy);
      if (w.verifiedBy) linkedIds.add(w.verifiedBy);
    }
  }
  for (const uid of linkedIds) {
    if (sensitiveIds.has(uid) && !mockProfileIdentities[uid]?.idNumber?.trim()) return true;
  }
  for (const uid of excludedIds) {
    const ident = mockProfileIdentities[uid];
    if (ident && ident.idNumber.trim().toLowerCase() === norm) return true;
  }
  return false;
}

/** بذر شاهدين موقّعين حاضرين في وضع المحاكاة (لاختبارات الوحدة فقط) —
 *  تجهيزات الصرف التي لا تختبر الشهود نفسهم تمر بوابة الشهود بهذا البذر. */
export function seedMockSignedPresentWitnesses(dealId: string): void {
  const boundHash = mockServerContractHash(dealId);
  for (const sig of mockContractSignatures) {
    if (sig.dealId === dealId) sig.contractHash = boundHash;
  }
  for (const [name, idNumber] of [["شاهد أول", "wit-id-1"], ["شاهد ثانٍ", "wit-id-2"]] as const) {
    mockWitnessRows.push({
      id: nextId("witn"),
      dealId,
      fullName: name,
      nationality: null,
      idType: "national",
      idNumber,
      idNumberMasked: "••••",
      status: "signed",
      idPhotoFrontPath: "witness/mock/front.png",
      idPhotoBackPath: "witness/mock/back.png",
      signaturePath: `witness/mock/${idNumber}/signature.png`,
      signatureContentHash: sha256Hex(new TextEncoder().encode(`mock-signature:${dealId}:${idNumber}`)),
      contractHash: boundHash,
      presentAtMeeting: true,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
      invitedBy: "mock",
      inviteToken: makeInviteToken(),
    });
  }
}

export type { ListingFilters, ListingPage };

/** صفحة رسائل شات: الأحدث أولًا عند الجلب، لكن `messages` مرتبة تصاعديًا
 *  للعرض كما كانت. `nextBefore` مؤشر تمريره في الطلب التالي لجلب الأقدم. */
export interface MessagePage {
  messages: Message[];
  hasMoreOlder: boolean;
  nextBefore: string | null;
}

export const DEFAULT_MESSAGE_PAGE_SIZE = 50;

export function encodeMessageCursor(m: Pick<Message, "createdAt" | "id">): string {
  return `${m.createdAt}|${m.id}`;
}

export function decodeMessageCursor(cursor: string): { createdAt: string; id: string } | null {
  const i = cursor.lastIndexOf("|");
  if (i <= 0 || i === cursor.length - 1) return null;
  return { createdAt: cursor.slice(0, i), id: cursor.slice(i + 1) };
}

function compareMessages(a: Message, b: Message): number {
  const byDate = a.createdAt.localeCompare(b.createdAt);
  return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
}

/** مرآة Mock/اختبارات لصفحات الرسائل الخادمية. */
export function paginateMessages(
  all: Message[],
  limit: number = DEFAULT_MESSAGE_PAGE_SIZE,
  before?: string | null
): MessagePage {
  const size = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.floor(limit))) : DEFAULT_MESSAGE_PAGE_SIZE;
  const cursor = before ? decodeMessageCursor(before) : null;
  const sorted = all.slice().sort(compareMessages);
  const eligible = cursor
    ? sorted.filter((m) => compareMessages(m, { createdAt: cursor.createdAt, id: cursor.id } as Message) < 0)
    : sorted;
  const page = eligible.slice(-size);
  const hasMoreOlder = eligible.length > page.length;
  return {
    messages: page,
    hasMoreOlder,
    nextBefore: hasMoreOlder && page.length > 0 ? encodeMessageCursor(page[0]) : null,
  };
}

export interface DataService {
  currentUserId: string;
  createOffice(input: {
    ownerId: string;
    name: string;
    description?: string;
    address?: string;
    city?: string;
    phone?: string;
    directorName?: string;
  }): Promise<Office>;
  /** تحديث بيانات صفحة المكتب (المالك أو الأدمن — offices_update_own_or_admin).
   *  الحقول المالية (is_premium/premium_until) ليست ضمن هذا التحديث. */
  updateOffice(
    officeId: string,
    input: { description?: string; address?: string; city?: string; phone?: string | null; logoUrl?: string; directorName?: string }
  ): Promise<Office>;
  /** رقم واتساب الوسيط (صاحب المنصة) لزر "تواصل عبر واتساب" في صفحات
   *  العقارات. يُقرأ من app_settings (whatsapp_lead_number) أولًا — يضبطه
   *  الأدمن بلا إعادة بناء — ويعود للثابت الاحتياطي إن خلا. الفارغ = الزر
   *  لا يظهر. انظر platformContact.ts. */
  getWhatsappLeadNumber(): Promise<string>;
  /** يضبط رقم واتساب الوسيط (صاحب المنصة) في app_settings — للأدمن من لوحة
   *  الإدارة فقط (سياسة الكتابة)، فيرقى التغيير فوريًا بلا إعادة بناء. */
  setWhatsappLeadNumber(value: string): Promise<void>;
  /** null إن لم يملك المستخدم مكتبًا — يُستخدم في add-listing.tsx لربط الإعلان تلقائيًا. */
  getOfficeByOwner(ownerId: string): Promise<Office | null>;
  /** كان غائبًا تمامًا — شاشة "حسابي" كانت تعرض اسمًا ثابتًا لا صلة له بالمستخدم الحقيقي. */
  getProfile(userId: string): Promise<Profile | null>;
  /** يبدّل حالة المفضلة (يضيف إن لم تكن مضافة، يحذف إن كانت) — يُرجع الحالة الجديدة. */
  toggleFavorite(userId: string, listingId: string): Promise<boolean>;
  /** أسرع من جلب Listing كاملة — يُستخدم لتلوين قلوب البطاقات في شاشة كاملة دفعة واحدة. */
  listFavoriteListingIds(userId: string): Promise<string[]>;
  listFavoriteListings(userId: string): Promise<Listing[]>;
  /** @deprecated للتوافق فقط — الشاشات تستخدم searchListingsPage بصفحات. */
  listListings(): Promise<Listing[]>;
  /** بحث/تصفح خادمي بصفحات: فلاتر + صفحة، بلا تحميل كل الإعلانات للجهاز. */
  searchListingsPage(filters: ListingFilters, page?: number, pageSize?: number): Promise<ListingPage>;
  getListing(id: string): Promise<Listing | null>;
  /**
   * يرفع صورة من الجهاز إلى تخزين المنصة (Supabase Storage bucket
   * "listing-images") ويعيد رابطها العام. في وضع المحاكاة (بلا Supabase)
   * يُرجع المسار المحلي كما هو — لا شبكة إطلاقًا.
   */
  uploadListingImage(localUri: string, thumbLocalUri?: string | null): Promise<string>;
  /** يحذف ملف صورة إعلان من التخزين (يُستخرج مسار الباكت من رابطها العام).
   *  لا يُمانع إن فشل الحذف (لا يكسر الواجهة) — تنظيف البقايا منفصل لاحقًا. */
  removeListingImage(publicUrl: string): Promise<void>;
  /**
   * يرفع صورة البروفايل (شخص أو شعار شركة/مكتب) إلى تخزين المنصة (bucket
   * "avatars")، يحدّث عمود avatar_url في profiles، ويعيد الملف الشخصي المحدَّث.
   * في وضع المحاكاة يُحفظ المسار المحلي مباشرة لتُعرض فورًا.
   */
  uploadProfileAvatar(userId: string, localUri: string): Promise<Profile>;
  /** يرفع شعار/غلاف المكتب إلى تخزين المنصة (الحاوية avatars — بوليصة
   *  select عامة وكتابة كمالكها فقط) ويحدّث offices.logo_url/cover_url،
   *  ويعيد المكتب المحدَّث. في وضع المحاكاة يُحفظ المسار المحلي مباشرة. */
  uploadOfficeImage(officeId: string, localUri: string, kind: "logo" | "cover"): Promise<Office>;
  /** إشعارات المستخدم داخل التطبيق (أحدثها أولًا). */
  listNotifications(): Promise<AppNotification[]>;
  markNotificationRead(id: string): Promise<void>;
  markAllNotificationsRead(): Promise<void>;
  unreadNotificationCount(): Promise<number>;
  createListing(input: Omit<Listing, "id" | "createdAt" | "status">): Promise<Listing>;
  /**
   * تحرير إعلان قائم — يُستخدم من شاشة edit-listing (وقائمة "⋮" في إعلاناتي).
   * لا يسمح تعديل الحقول المحكومة خادميًا (ownerId/officeId/status).
   */
  updateListing(
    id: string,
    patch: Partial<
      Pick<
        Listing,
        | "title"
        | "price"
        | "currency"
        | "purpose"
        | "propertyType"
        | "city"
        | "district"
        | "exactLocation"
        | "bedrooms"
        | "bathrooms"
        | "areaSqm"
        | "condition"
        | "images"
        | "coverImage"
        | "officialAdReference"
        | "utilities"
        | "deedStatus"
        | "deedNumber"
      >
    >
  ): Promise<Listing>;
  /** حذف نهائي للإعلان — مسموح للصاحب أو المدير (RLS listings_delete_own). */
  /** حذف الإعلان — إن وُجدت صفقات/مستندات مرتبطة يُؤرشف بدل الحذف النهائي. */
  deleteListing(id: string): Promise<"deleted" | "archived">;
  /**
   * تغيير حالة الإعلان (إيقاف/إعادة تفعيل/إغلاق كبيع). منفصلة عن updateListing
   * لأن status محكوم خادميًا (fn_guard_listing_activation) عند إعادة التفعيل.
   */
  setListingStatus(id: string, status: Listing["status"]): Promise<Listing>;
  /** إنشاء طلب عقار "اطلب عقارك" — باحث يصف ما يريده بدل تصفح الإعلانات. */
  createPropertyRequest(input: Omit<PropertyRequest, "id" | "createdAt" | "status">): Promise<PropertyRequest>;
  /** كل الطلبات المفتوحة (استعراض عام/ملاصقة للمكاتب في النطاق الحالي). */
  listOpenPropertyRequests(): Promise<PropertyRequest[]>;
  /** طلبات مستخدم مُعيَّن (إدارة ذاتية) — للباحث نفسه أو للمدير. */
  listMyPropertyRequests(userId: string): Promise<PropertyRequest[]>;
  closePropertyRequest(id: string): Promise<void>;
  deletePropertyRequest(id: string): Promise<void>;
  listMyPropertyRequestMatches(): Promise<PropertyRequestMatch[]>;
  /** بلاغ عام عن إعلان (ينفصل عن /report الذي يخص محاولات الالتفاف داخل صفقة). */
  reportListing(input: {
    listingId: string;
    reportedBy: string;
    reason: "fake" | "inappropriate" | "duplicate" | "wrong_info" | "already_sold" | "other";
    details?: string;
  }): Promise<void>;
  /**
   * يوقّع عقد الإدراج الحصري لهذا الإعلان (لا يُنشر الإعلان بعد — انظر activateListing).
   */
  signExclusiveAgreement(input: {
    listingId: string;
    sellerId: string;
    durationDays: number;
    commissionPercent: number;
    excludedParties: string[];
  }): Promise<ExclusiveListingAgreement>;
  /** التفاصيل الكاملة لعقد الإدراج الحصري لإعلان مُعيَّن — للمالك فقط (RLS). */
  getExclusiveAgreement(listingId: string): Promise<ExclusiveListingAgreement | null>;
  /**
   * تاريخ (end_date) انتهاء فترة عرض كل إعلان من القائمة — معلومة عامة غير
   * حساسة (بخلاف بقية تفاصيل العقد)، تُستخدم لإخفاء "الإعلانات الشبح" (بيعت
   * خارج المنصة لكنها تبقى ظاهرة داخلها) من التصفح العام تلقائيًا بعد
   * الانتهاء، ولعرض حالة الإعلان في شاشة تفاصيله ولوحة "إعلاناتي".
   */
  getListingExpiry(listingIds: string[]): Promise<Record<string, string>>;
  /**
   * "إعادة نشر" إعلان انتهت فترة عرضه: يُمدِّد نفس عقد الإدراج الحصري (تاريخ
   * بداية/نهاية جديدين) بدل عقد جديد (قيد فريد unique(listing_id) يمنع عقدين).
   * يُلقي خطأ الخادم كما هو إن كان الإعلان قد أُغلق فعلاً ببيع مكتمل عبر
   * المنصة (fn_guard_agreement_republish) — إعادة النشر لا تصلح لتلك الحالة.
   */
  republishListing(listingId: string, durationDays: number): Promise<ExclusiveListingAgreement>;
  /** كل إعلانات مستخدم (كل الحالات، لا 'active' فقط) — للوحة "إعلاناتي". */
  listListingsByOwner(ownerId: string): Promise<Listing[]>;
  /**
   * تسجيل مشاهدة دلالية لإعلان (يُستدعى بعد بقاء 10 ثوانٍ على شاشة التفاصيل).
   * الفحوصات كلها خادمية: إعلان نشط فقط، لا مشاهدات ذاتية، ومنع تكرار نفس
   * الزائر خلال 60 دقيقة — ولا يُلقي خطأ إن لم تُحتسب المشاهدة.
   */
  recordListingView(listingId: string): Promise<void>;
  /**
   * إحصاءات مشاهدات إعلانات المالك الحالي فقط («إحصائيات المشاهدات») — آخر
   * p_days يومًا (يُقصّ إلى 1..90). ميزة خطط المميز؛ تُفرض في واجهة القسم.
   */
  getListingViewStats(days?: number): Promise<ListingViewStats>;
  /**
   * ينشر الإعلان فعليًا (draft → active). يُلقي MissingExclusiveAgreementError
   * إن لم يوجد عقد إدراج حصري موقَّع لهذا الإعلان — هذا التحقق مكرَّر أيضًا
   * على الخادم (fn_guard_listing_activation في listing_guard.sql).
   */
  activateListing(listingId: string): Promise<Listing>;
  getConversation(id: string): Promise<Conversation | null>;
  /** محادثة الصفقة (deal_id) — لازمة لتوجيه خطوات تُنفَّذ من الشات فقط. */
  getConversationForDeal(dealId: string): Promise<Conversation | null>;
  getOrCreateConversation(listingId: string, buyerId: string, sellerId: string): Promise<Conversation>;
  /** أحدث صفحة رسائل فقط (توافق) — الشاشة تستخدم listMessagesPage. */
  listMessages(conversationId: string): Promise<Message[]>;
  /** صفحة رسائل: بلا `before` الأحدث، وبـ `before` الأقدم منها. */
  listMessagesPage(
    conversationId: string,
    options?: { limit?: number; before?: string | null }
  ): Promise<MessagePage>;
  /** يُلقي CircumventionBlockedError إن حوت الرسالة معلومة تواصل محظورة. */
  sendMessage(conversationId: string, senderId: string, body: string): Promise<Message>;
  getDeal(dealId: string): Promise<Deal | null>;
  /**
   * يبحث عن صفقة موجودة فعلاً لهذا التركيب (إعلان × مشترٍ × بائع) دون إنشاء
   * أي شيء جديد — يُستخدم في شاشة تفاصيل الإعلان لعرض سياسة الكشف الصحيحة
   * (هوية المعلن) بناءً على التقدّم الفعلي للصفقة، لا افتراض "تصفح" دومًا
   * عند كل زيارة جديدة للشاشة. كان هذا غائبًا: الشاشة كانت تُعيد تعيين deal
   * إلى null عند كل تحميل، فتُظهر دومًا أكثر سياسة تقييدًا حتى لو كانت
   * الصفقة الفعلية متقدمة (بعد دفع العربون مثلاً).
   */
  findDealForListingAndUser(listingId: string, buyerId: string, sellerId: string): Promise<Deal | null>;
  /**
   * ينشئ صفقة جديدة إن لم توجد بعد لهذه المحادثة، ويربطها بها (conversation.dealId)،
   * أو يعيد الصفقة الموجودة إن كانت موجودة أصلاً. هذا هو المسار الوحيد الصحيح
   * لإنشاء صفقة — لضمان أن كل محادثة ترتبط بصفقة واحدة فقط ولا تُنشأ صفقات يتيمة.
   */
  getOrCreateDealForConversation(
    conversationId: string,
    listingId: string,
    buyerId: string,
    sellerId: string
  ): Promise<Deal>;
  /** يُلقي InvalidStageTransitionError إن كان الانتقال غير متسلسل.
   * offerAmount مطلوب فعليًا عند to === 'offer_submitted' فقط (تسجَّل قيمة
   * العرض في deal.offerAmount — كانت تُدخَل في الواجهة وتُهمَل بالكامل قبل
   * هذا الإصلاح، خلل حقيقي تم اكتشافه أثناء المراجعة).
   */
  advanceDealStage(dealId: string, to: DealStage, offerAmount?: number): Promise<Deal>;
  /** البائع وحده يؤكد حجز المعاينة (fn_deal_confirm_viewing) — عندها فقط
   *  يُفتح الموقع الدقيق للمشتري؛ طلب المشتري وحده لا يفتحه. */
  confirmViewing(dealId: string): Promise<Deal>;
  /** شروط إيجار حقيقية يدخلها المستأجر مع عرضه (fn_deal_set_lease_terms):
   *  بدء/مدة/أشهر تأمين/إشعار — قبل تقديم العرض فقط، وتُقفل بعده. */
  setLeaseTerms(dealId: string, terms: LeaseTerms): Promise<Deal>;
  recordAuditEvent(event: { actorId: string; type: string; metadata: Record<string, unknown> }): Promise<void>;
  listAuditEventsForUser(userId: string): Promise<AuditEvent[]>;
  /** سجل زمني للصفقة من deal_events (append-only، قراءة فقط): RLS يسمح للأطراف
   *  والمشغّلين فقط. قد تكون [] في الصفقات القديمة (لا تاريخ مرحلات سابق). */
  listDealEvents(dealId: string): Promise<AuditEvent[]>;
  /** اكتساح كسول للتذكيرات المتأخرة — استدعاء واحد عند فتح شاشة الصفقة.
   *  fn_deal_send_late_reminders يتحقق من صلاحية المشاهد ثم يرسل ما يستحقه
   *  فقط (مهلة تعيين المحامي المنتهية، ورابط شاهد منتهٍ) ويسجّل التذكير في
   *  deal_events حتى يظهر في السجل الزمني. لا مهل جديدة ولا تكرار. */
  sendDealLateReminders(dealId: string): Promise<{ sent: number }>;
  /** تذكير يدوي من طرف لطرف آخر (AQ-028.D): يرسل إشعارًا داخل التطبيق إلى
   *  المستخدم المستهدَف داخل الصفقة، بعد تحقق خادمي من أن المُرسل طرف/مشغّل
   *  وأن الهدف مشارك فعلي وأنه لكل هدف تذكير واحد داخل نافذة زمنية (منع التكرار).
   *  لا يُنشئ حالة مالية/توقيعًا، ولا يذكّر المستخدم نفسه. */
  sendDealPartyReminder(dealId: string, targetUserId: string): Promise<{ sent: boolean; reason?: string }>;
  acceptCircumventionAgreement(userId: string): Promise<void>;
  hasAcceptedCircumventionAgreement(userId: string): Promise<boolean>;

  // --------------------------------------------------------------------------
  // الطبقة 5 — الرصد: بلاغات محاولات الالتفاف (circumvention_flags).
  // يُنشئ البلاغ الموقَّع، وترى الإدارة القائمة وتصرف كل بلاغ (تأكيد/صرف).
  // الخادم يجبر المبلِّغ = auth.uid() ويفتح بالحالة open (circumvention_guard.sql).
  // --------------------------------------------------------------------------
  reportCircumvention(input: {
    dealId?: string | null;
    conversationId?: string | null;
    reason: string;
  }): Promise<CircumventionFlag>;
  /** القراءة للإدارة فقط (RLS) — تعيد [] لغير المدير بدل رفض. */
  listCircumventionFlags(): Promise<CircumventionFlag[]>;
/**
   * عدّاد طلبات الاعتماد المعلّقة لكل طابور (بدون تحميل الصفوف).
   *
   * لِمَ لا نكتفي بـ listAll*؟ لأنها تُرجع الصفوف كاملة، والعدّاد يحتاج
   * status فقط. وفصل العدّ عن التحميل مقصود هنا: الرقم يظهر على أيقونة
   * تبويب لمن قد لا يفتح /admin أصلاً، فلا داعي أن يُنقل معه سجلّ توثيق
   * يحوي مستندات أو بيانات شخصية.
   */
  pendingApprovalCounts(): Promise<PendingApprovalCounts>;
  /** قرار الإدارة: تمام (confirmed) أو صَرف الشك (dismissed) — قرارات نهائية. */
  decideCircumventionFlag(flagId: string, decision: "confirmed" | "dismissed"): Promise<CircumventionFlag>;

  // --------------------------------------------------------------------------
  // إضافات: محامٍ ← توثيق عقاري ← دفع عربون ← عقد ← تقييم مكتب.
  // كانت هذه الدوال غائبة بالكامل رغم وجود الجداول الخمسة المقابلة كاملة في
  // القاعدة (lawyer_assignments, property_verifications, offices, office_reviews)
  // ما يعني عمليًا أن الصفقة لا يمكن أن تتقدم أبدًا لما بعد offer_accepted من
  // أي واجهة — الخادم يرفض deposit_paid دون توثيق عقار مُعتمَد (missing_property
  // _verification)، ولا توجد أي شاشة لإنشاء ذلك التوثيق أصلاً.
  // --------------------------------------------------------------------------

  /** كل المستخدمين المسجَّلين كمحامين (profiles.is_lawyer = true) — لقائمة الاختيار عند التعيين. */
  listLawyers(): Promise<Profile[]>;
  /** إعداد المنصة المالي: نسبة العمولة وسقف الأتعاب وسقف السعر المعلن ومهلة الدعوة. */
  getPlatformFees(): Promise<PlatformFees>;
  /** يعيّن محاميًا لصفقة، بأتعابه كنسبة من سعر البيع. التعيين يولد طلبًا بانتظار قبول المحامي (pending). */
  assignLawyer(dealId: string, lawyerId: string, feePercent: number): Promise<LawyerAssignment>;
  getLawyerAssignment(dealId: string): Promise<LawyerAssignment | null>;
  /** كل الصفقات المُسنَدة لمحامٍ مُعيَّن — للوحة تحكّم المحامي (المقبولة فقط). */
  listDealsAssignedToLawyer(lawyerId: string): Promise<Deal[]>;
  /** طلبات تعيين بانتظار قبول/رفض المحامي (status = pending) — صدرت له فقط. */
  listPendingLawyerAssignments(lawyerId: string): Promise<LawyerAssignment[]>;
  /** استجابة المحامي لطلب التعيين (قبول/رفض) — الرفض يحرر الصفقة لإعادة التعيين لمحامٍ آخر. */
  respondToLawyerAssignment(assignmentId: string, decision: "accepted" | "rejected"): Promise<LawyerAssignment>;
  /** يُسجِّل قرار المحامي (اعتماد/رفض) بخصوص مستندات ملكية عقار مُعيَّن. */
  submitPropertyVerification(input: {
    listingId: string;
    lawyerId: string;
    status: "verified" | "rejected";
    notes: string;
  }): Promise<PropertyVerification>;
  /** آخر توثيق مُسجَّل لهذا الإعلان (إن وُجد) — لعرض حالته في شاشة الشات. */
  getLatestPropertyVerification(listingId: string): Promise<PropertyVerification | null>;
  getOffice(officeId: string): Promise<Office | null>;
  listOfficeListings(officeId: string): Promise<Listing[]>;
  listOfficeReviews(officeId: string): Promise<OfficeReview[]>;
  getOfficeReviewForDeal(dealId: string): Promise<OfficeReview | null>;
  /** يُلقى خطأ الخادم (office_mismatch / deal_not_advanced_enough) كما هو — انظر office_review_guard.sql. */
  submitOfficeReview(input: {
    officeId: string;
    dealId: string;
    reviewerId: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
  }): Promise<OfficeReview>;
  /**
   * يتيح للمستخدم الإعلان عن نفسه كمحامٍ مسجَّل — لا توجد حاليًا أي وسيلة أخرى
   * لتفعيل is_lawyer (لا في نموذج التسجيل ولا في أي شاشة)، ما كان يجعل تعيين
   * محامٍ لصفقة مستحيلاً عمليًا لغياب أي محامٍ يمكن اختياره أصلاً.
   */
  setIsLawyer(userId: string, isLawyer: boolean): Promise<Profile>;

  // --------------------------------------------------------------------------
  // إضافات خطة سير عمل الصفقة (المرحلة 6): الضمان (Escrow) hold/disburse،
  // رفع مرجع العقد، وملاحظات التقييم. الخادم يفرض كل القيود (escrow_guard.sql):
  // hold تلقائي بعد دفع العربون، التوزيع يُحسب خادميًا عند توليد العقد،
  // البائع/المدير فقط يمكنه فتح التوزيع، والصفقة الواحدة تُوزَّع مرة واحدة فقط.
  // --------------------------------------------------------------------------

  /** كل صفقات المستخدم (كمشترٍ أو بائع) — لشاشة صفقاتي/تفاصيل الصفقة. */
  listDealsForUser(userId: string): Promise<Deal[]>;
  /** سجل توزيع الضمان للصفقة (إن وُجد) — القراءة يسمح بها الخادم للأطراف/المدير/المحامي المكلف. */
  getEscrowDisbursement(dealId: string): Promise<EscrowDisbursement | null>;
  /**
   * يفتح توزيع مبلغ الضمان بعد توليد العقد (البائع/المدير فقط — يفرض الخادم).
   * البنود تُحسب خادميًا من deal.offer_amount + عمولة عقد الإدراج + أتعاب
   * المحامي المكلف؛ لا تقبل هذه الدالة أي أرقام من المتصل أصلًا.
   */
  payoutEscrow(dealId: string): Promise<EscrowDisbursement>;
  /** يسجّل مرجع مستند العقد (توقيع صفقي رافع، بعد دفع العربون على الأقل). */
  setContractDocumentRef(dealId: string, documentRef: string): Promise<Deal>;
  /** سجل تأكيد تحويل حصص المستلمين (بائع/محامٍ) في الضمان لهذه الصفقة. */
  listPayoutReceipts(dealId: string): Promise<EscrowPayoutReceipt[]>;
  /** المشغّل يسجّل إرسال حصة مستلم (بائع/محامٍ) مع مسار إثبات التحويل ومرجعه
   * البنكي ومبلغه وعملته المؤكدة (SR-01) — يفرض الخادم المطابقة وعدم التكرار. */
  markPayoutSent(dealId: string, payee: PayoutPayee, proofPath: string, note?: string | null, transfer?: PayoutTransferConfirmation): Promise<void>;
  /** يرفع إثبات التحويل (base64) إلى "transaction-proofs" ثم يسجّل الإرسال. */
  storePayoutProof(dealId: string, payee: PayoutPayee, base64: string, note?: string | null, mime?: string, transfer?: PayoutTransferConfirmation): Promise<void>;
  /** المستلم نفسه (البائع/المحامي) يؤكد استلام حصته بنص الإقرار المعروض عليه
   * (يُحفظ كما وافق) — بعد تسجيل المشغّل للإرسال. */
  confirmPayoutReceipt(dealId: string, payee: PayoutPayee, ackText: string): Promise<void>;
  /** المستلم نفسه يفتح نزاع استلام («لم يصلني/المبلغ مختلف») بسبب إلزامي،
   * بعد تسجيل الإرسال وقبل إقرار صالح؛ تكرار الضغط لا يكرر النزاع (SR-01). */
  disputePayoutReceipt(dealId: string, payee: PayoutPayee, reason: string): Promise<void>;
  /** المشغّل يعيد إرسال إشعار إيصال التحويل للمستلم (دون تغيير السجل أو الملف). */
  resendPayoutNotification(dealId: string, payee: PayoutPayee): Promise<void>;

  // --------------------------------------------------------------------------
  // إضافات خطة الهوية (المرحلة 2): تسجيل المنشآت (مكاتب/شركات) عبر جدول
  // office_registrations بمراجعة إدارية. يفرض الخادم كل القيود فعليًا
  // (office_registration_guard.sql + منع نشر إعلان شركة غير معتمدة في
  // listing_guard.sql — fn_guard_listing_activation).
  // --------------------------------------------------------------------------

  /** يُحدِّث نوع الحساب (individual/office/company) — عبر profiles_update_own. */
  setAccountType(userId: string, accountType: "individual" | "office" | "company"): Promise<Profile>;
  /**
   * يُقدِّم طلب تسجيل منشأة للمكتب المعطى (إن لم يوجد طلب سابق — قيد فريد).
   * يبدأ دائمًا بحالة pending (يفرض المكتب_inserts ذلك خادميًا في
   * fn_guard_office_registration_insert).
   */
  requestOfficeRegistration(input: {
    ownerId: string;
    officeId: string;
    businessName: string;
    commercialRegNo: string;
    taxCardNo?: string | null;
    documents?: string[];
  }): Promise<OfficeRegistration>;
  /** أحدث/وحيد طلب تسجيل لمكتب مُعيَّن (إن وُجد) — المنظر العام (بلا أرقام حساسة). */
  getOfficeRegistration(officeId: string): Promise<OfficeRegistration | null>;
  /**
   * نسخة الاستقرار الكاملة لطلب تسجيل مكتب يملكه المستخدم الحالي (بما فيها
   * أعمدة PII: السجل التجاري/البطاقة الضريبية/المستندات) — للتحرير/إعادة
   * الإرسال. لا تُقرأ أرقام الغير (RLS: الصاحب/المشغّل = self-only).
   */
  getOwnOfficeRegistration(officeId: string): Promise<OfficeRegistration | null>;
  /** كل طلبات تسجيل المنشآت بكل حالاتها — للوحة الإدارة. */
  listAllOfficeRegistrations(): Promise<OfficeRegistration[]>;
  /**
   * قرار إداري: اعتماد/رفض طلب تسجيل (pending → approved/rejected) مع ملاحظات.
   * يُلقي خطأ الخادم كما هو (registration_decision_admin_only) إن لم يكن الفاعل
   * مديرًا — يفرض المحدَّث ذلك خادميًا (fn_guard_office_registration_update).
   */
  decideOfficeRegistration(
    registrationId: string,
    decision: "approved" | "rejected",
    adminNotes?: string
  ): Promise<OfficeRegistration>;
  /** إعادة فتح طلب مرفوض (إعادة إرسال) — لصاحب الطلب. */
  resubmitOfficeRegistration(
    registrationId: string,
    input?: { businessName?: string; commercialRegNo?: string; taxCardNo?: string | null }
  ): Promise<OfficeRegistration>;

  // --------------------------------------------------------------------------
  // اعتماد صفة المحامي (lawyer_verifications) — إصلاح أغلق التصريح الذاتي:
  // is_lawyer=true حاليًا لا يُقبل إلا بطلب lawyer_verifications بحالة approved
  // (قاعدة fn_guard_profile_lawyer_claim)، والقرار إداري فقط (lawyer_guard.sql).
  // --------------------------------------------------------------------------

  /**
   * يقدّم/يعيد إرسال طلب اعتماد صفة المحامي — بالنمط الذي اختاره المقدِّم عند
   * التسجيل: فرد (الاسم الكامل + رقم قيد النقابة) أو مكتب محاماة (اسم المكتب +
   * رقم الترخيص). يبدأ دائمًا pending؛ إن وُجد طلب مرفوض لنفس المستخدم يُعاد
   * فتحه بالبيانات الجديدة (وإلا يُرفض التكرار).
   */
  submitLawyerVerification(input: {
    lawyerId: string;
    kind: "individual" | "firm";
    fullName?: string | null;
    barNumber?: string | null;
    firmName?: string | null;
    licenseNumber?: string | null;
    licenseImageUrl?: string | null;
    specialization?: string | null;
    documents?: string | null;
    bio?: string | null;
    city?: string | null;
    consultationFee?: number | null;
    verificationFee?: number | null;
    draftingFee?: number | null;
  }): Promise<LawyerVerification>;
  /** أحدث/وحيد طلب اعتماد لمستخدم مُعيَّن (إن وُجد) — المنظر العام (بلا أرقام قيد/ترخيص). */
  getLawyerVerification(lawyerId: string): Promise<LawyerVerification | null>;
  /**
   * نسخة الاستقرار الكاملة لطلب اعتماد المستخدم الحالي نفسه (بما فيها
   * رقم القيد/الترخيص/الصور/ملاحظات الإدارة) — للتحرير/إعادة الإرسال.
   * لا تُقرأ أرقام الغير (RLS: الصاحب/المشغّل = self-only).
   */
  getOwnLawyerVerification(lawyerId: string): Promise<LawyerVerification | null>;
  /**
   * كود غرفة فيديو هذه الصفقة — يُنشأ عشوائيًا 128-bit عند أول طلب من أي
   * طرف/محامٍ معيَّن/مشغّل ويُعاد للمشاركين (fn_deal_video_room خادميًا)،
   * بدل غرفة تنبؤية مشتقة من dealId.
   */
  getDealVideoRoom(dealId: string): Promise<string>;
  /** كل طلبات اعتماد المحامين بكل حالاتها — للوحة الإدارة. */
  listAllLawyerVerifications(): Promise<LawyerVerification[]>;
  /**
   * قرار إداري: اعتماد (pending → approved) أو رفض (pending → rejected) أو
   * سحب اعتماد (approved → rejected). الأولان من pending تحديدًا، والسحب من
   * approved — القرار يسجَّل ويقلب profiles.is_lawyer تلقائيًا.
   */
  decideLawyerVerification(
    verificationId: string,
    decision: "approved" | "rejected",
    adminNotes?: string
  ): Promise<LawyerVerification>;
  /**
   * يرفع صورة إجازة المحاماة (فرد) أو ترخيص مكتب المحاماة (مكتب) إلى bucket legal-docs
   * ويعيد المسار (path) لا رابطًا عامًا.
   *
   * security: الـ bucket خاصة (غير public) بعد 20260929_legal_docs_private.sql،
   * والقراءة مقصورة على صاحب الملف/الإدارة/موظف verifier عبر
   * legal_docs_select_privileged. لذلك يجب عرض المستند عبر
   * getLawyerDocumentSignedUrl() برابط موقَّت قصير العمر بدل getPublicUrl.
   */
  uploadLawyerDocument(localUri: string, mime?: string): Promise<string>;
  /** رابط موقَّت (ttl ثانية) لعرض مستند محامٍ — مالك الملف أو الإدارة أو موظف. */
  getLawyerDocumentSignedUrl(filePath: string, ttlSeconds: number): Promise<string>;
  /** كل مكاتب المحاماة المسجَّلة (معتمدة/مبطلة) — للوحة الإدارة وملفات العرض. */
  listLawFirms(): Promise<LawFirm[]>;

  // --------------------------------------------------------------------------
  // ملف المحامي المعروض والتقييمات والدليل (lawyer_services.sql):
  // بروفايل محامٍ عام (اسم/نقابة/مدينة/نبذة/رسوم خدمات)، وتقييمات مرتبطة
  // بصفقات حقيقية، ودليل بمتوسطات وعدد صفقات منجزة. تقرير مخطط المرحلة:
  //   * "ظهور افضل سعر" = أدنى رسوم خدمة معلنة (bestPrice) في الدليل والبروفايل.
  //   * "عدد المعاملات المنجزة" = الصفقات المنتهية بتوثيق المحامي (contract_generated).
  // --------------------------------------------------------------------------

  /**
   * دليل المحامين العام — المحامون ذوو الاعتماد الساري فقط (approved)، مع
   * إحصاءات موثوقة: متوسط/عدد التقييمات (lawyer_reviews المرتبطة بصفقات)،
   * عدد الصفقات المنجزة في مسار توثيق المحامي (بلغت contract_generated)،
   * وأفضل سعر خدمة معلن (أدنى رسوم غير فارغة). تُرتَّب افتراضيًا بالأعلى
   * تقييمًا ثم الأكثر تقييدًا ثم الأكثر صفقات منجزة ثم الاسم.
   */
  listLawyerDirectory(): Promise<LawyerDirectoryItem[]>;
  /** بيانات بروفايل محامٍ معيّن للعرض العام — null إن لم يكن معتمدًا أو غير موجود. */
  getLawyerPublicProfile(lawyerId: string): Promise<LawyerDirectoryItem | null>;
  /**
   * يحفظ ملف الخدمات المعروض للمحامي (نبذة/مدينة/رسوم الخدمات الثلاث). لا يغيّر
   * حالة الاعتماد ولا حقول الهوية (خادميًا مسموح فقط لهذه الأعمدة على صف معتمد).
   */
  updateLawyerServices(input: {
    lawyerId: string;
    bio?: string | null;
    city?: string | null;
    consultationFee?: number | null;
    verificationFee?: number | null;
    draftingFee?: number | null;
  }): Promise<LawyerVerification>;
  /** تقييمات محامٍ معيّن (الأحدث أولًا). */
  listLawyerReviews(lawyerId: string): Promise<LawyerReview[]>;
  /** تقييم المحامي لصفقة محددة (إن وُجد) — لمنع الازدواج في الواجهة. */
  getLawyerReviewForDeal(dealId: string): Promise<LawyerReview | null>;
  /** المُعيَّن المقبول لصفقة (إن وُجد) — لإظهار زر تقييم المحامي في المحادثة. */
  getAssignedLawyerForDeal(dealId: string): Promise<{ lawyerId: string; assignment: LawyerAssignment } | null>;
  /**
   * يُلقى خطأ الخادم (lawyer_mismatch / deal_not_advanced_enough / not_a_deal_participant)
   * كما هو — يفرض fn_guard_lawyer_review كل شروط الأهلية خادميًا.
   */
  submitLawyerReview(input: {
    lawyerId: string;
    dealId: string;
    reviewerId: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
  }): Promise<LawyerReview>;
  /**
   * يحفظ/يصحّح توقيع المستخدم لمقعد في صفقة (upsert على (deal_id, role)).
   * مقعد التوقيع يُتحقق منه خادميًا (contract_signature_guard.sql): لا توقيع
   * قبل contract_generated، والموقّع في مقعده فقط وذاتيًا.
   */
  saveContractSignature(input: {
    dealId: string;
    role: ContractSignatureRole;
    signatureType: ContractSignatureType;
    signatureData: string;
    signerLabel: string;
    /** بصمة نص العقد الكامل الذي قرأه الموقّع — الخادم يرفض التوقيع دونها. */
    contractHash: string;
  }): Promise<ContractSignature>;
  /** إقرار قراءة نص العقد الكامل (خادمي) — شرط قبل التوقيع، لا يُستبدل. */
  acknowledgeContractRead(dealId: string, role: ContractSignatureRole, contractHash: string): Promise<string>;
  /** بصمة محتوى العقد المحسوبة خادميًا (20261203) — مصدر الحقيقة للإقرار والتوقيع. */
  getServerContractHash(dealId: string): Promise<string | null>;
  /** snapshot العقد الخادمي المجمّد (20261207) — مصدر عرض العقد. */
  getContractSnapshot(dealId: string): Promise<{ snapshot: import("./contractBuilder").ServerContractSnapshot; hash: string } | null>;
  /** إقرارات قراءة العقد المسجلة لصفقة (دور ← بصمة/وقت). */
  listContractReadAcks(dealId: string): Promise<{ role: ContractSignatureRole; contractHash: string; acknowledgedAt: string }[]>;
  /** إنهاء تعيين محامٍ انتهت مهلته (مخرج جمود) — يعيد عدد المنتهية. */
  expireLawyerAssignment(dealId: string): Promise<number>;
  /** إلغاء طلب دفع معلّق بلا إثبات بيد منشئه (مخرج جمود). */
  cancelPendingTransaction(txnId: string): Promise<void>;
  /** كنس طلبات دفع المنشئ المنتهية على صفقة — يعيد العدد. */
  expireMyStaleTransactions(dealId: string): Promise<number>;
  /** الموقع الدقيق لمن يستحقه فقط (مالك/إدارة/مشترٍ حجز معاينة) وإلا null. */
  getListingExactLocation(listingId: string): Promise<{ lat: number; lng: number } | null>;
  /** تواقيع صفقة مُعيَّنة — لأطرافها والمحامي المُعيَّن والإدارة. */
  listContractSignatures(dealId: string): Promise<ContractSignature[]>;

  // --------------------------------------------------------------------------
  // إضافات خطة الحساب المميز (المرحلة 3): طلبات التفعيل premium_requests
  // بمراجعة إدارية + سقف المجاني. الخادم هو الملزم فعليًا (premium_guard.sql
  // + fn_guard_free_listing_limit في listing_guard.sql) — هذه الطبقة تمنح
  // رسائل ودية فورية وتطبيق نفس القيود في وضع المحاكاة.
  // --------------------------------------------------------------------------

  /** يُقدِّم طلبًا لتفعيل الحساب المميز — يبدأ pending دائمًا. باقة المحامي
   *  (planId="lawyer") تعمل على الحساب بلا مكتب، فتكون officeId فارغة. */
  requestPremium(input: {
    requesterId: string;
    officeId: string | null;
    planId: "pro" | "office" | "lawyer";
    /** المبلغ المُحوَّل لحساب المنصة (دولار أمريكي) كما يُقرّه صاحب الطلب. */
    paymentAmount?: number | null;
    /** إثبات التحويل (صورة base64) — يُرفع لنطاق "premium-proofs" ويُسجَّل مساره. */
    paymentProof?: { base64: string; mime?: string } | null;
    /** المدة التي اختارها صاحب الطلب (30/180/365 يومًا) — توجه القرار الإداري. */
    requestedDurationDays?: number | null;
  }): Promise<PremiumRequest>;
  /** أحدث/وحيد طلب مفتوح لمكتب مُعيَّن (إن وُجد). */
  getPremiumRequest(officeId: string): Promise<PremiumRequest | null>;
  /** أحدث طلب تفعيل للحساب الحالي مهما كانت حالته — لعرضها في شاشة الاشتراك
   *  (قيد المراجعة / مرفوض مع سببه وإعادة الإرسال). يقرأ صفوف طلباتي فقط
   *  (RLS: premium_requests_select_own_or_admin). */
  getMyPremiumRequest(): Promise<PremiumRequest | null>;
  /** رابط مراجعة إثبات دفع الاشتراك (نطاق "premium-proofs") — يملكه المقدِّم
   *  والإدارة/الكادر (policy owner-upload + owner-or-staff select). */
  getPremiumProofUrl(filePath: string | null, ttlSeconds?: number): Promise<string | null>;
  /** كل طلبات التفعيل — للوحة الإدارة. */
  listAllPremiumRequests(): Promise<PremiumRequest[]>;
  /**
   * قرار إداري: اعتماد (بمدة بالأيام — مدى الحياة = LIFETIME_DURATION_DAYS) أو
   * رفض. عند الاعتماد يُفعَّل المكتب وتُبرَز إعلاناته النشطة (تطابق
   * fn_apply_premium_on_approval في premium_guard.sql).
   */
  decidePremiumRequest(
    requestId: string,
    decision: "approved" | "rejected",
    durationDays?: number | null,
    adminNotes?: string
  ): Promise<PremiumRequest>;
  /** إعادة فتح طلب مرفوض (إعادة إرسال) — لصاحب الطلب. */
  resubmitPremiumRequest(requestId: string): Promise<PremiumRequest>;
  /**
   * الشراء المباشر للترقية من واجهة الترقية: بعد دفع القيمة تُفتح مزايا
   * التميز فورًا ويُوسم الحساب "مميز". mock: يفعّل المكتب ويُبرز إعلاناته
   * النشطة فورًا. Supabase: RPC خادمي fn_purchase_office_premium (مدة 30
   * يومًا "مميز" / 180 يومًا "مكتب مؤسسي"). لا يمر بأي مراجعة إدارية.
   */
  purchasePremium(planId: "pro" | "office"): Promise<Office>;

  /**
   * شراء باقة المحامي المميز (lawyer_premium.sql) — تعمل على حساب المحامي لا
   * مكتبه: تُفعل profiles.is_premium بتمديد premium_until فوق الاشتراك الفاعل.
   * الخادم يرفض إلا المحامي المعتمد (lawyer_verifications approved) أو
   * الإدارة، ومدة صالحة {30, 180}. يظهر أثرها: شارة مميز + أولوية الترتيب في
   * دليل المحامين وقائمة التعيين.
   */
  purchaseLawyerPremium(days: 30 | 180): Promise<Profile>;

  // --------------------------------------------------------------------------
  // لوحة إدارة المنصة (app/admin) — لا تتحقق هذه الدوال من صلاحية المدير
  // بنفسها؛ الخادم هو من يفرضها فعليًا (RLS + fn_guard_office_premium_fields/
  // fn_guard_listing_featured_field تتحقق من profiles.is_admin=true)، وواجهة
  // التطبيق تُخفي شاشة الإدارة عن أي مستخدم ليس is_admin أصلاً.
  // --------------------------------------------------------------------------

  /** كل الإعلانات بكل حالاتها (لا 'active' فقط) — للوحة الإدارة، لا للتصفح العام. */
  listAllListingsForAdmin(): Promise<Listing[]>;
  /** كل المكاتب — عامة أصلاً (offices_select_all)، لكن لا دالة كانت تجلبها كلها دفعة واحدة. */
  listAllOffices(): Promise<Office[]>;
  /** دليل المكاتب العام (للجميع): كل المكاتب مع التقييم وعدد الآراء، مرتّبة
   *  وفق قاعدة الترتيب (مميز أولًا، ثم فداحة الاشتراك، ثم التقييم والآراء) —
   *  انظر officeRanking.ts. */
  listOfficesDirectory(): Promise<OfficeDirectoryItem[]>;
  /** خريطة officeId → "التمييز الفعلي المحلول" (مكتب مميز؟) — يُغذي شارة
   *  "مكتب موثّق" على بطاقات الإعلانات وصفحة الإعلان. */
  getOfficePremiumMap(): Promise<Record<string, boolean>>;
  /** كل الملفات الشخصية (profiles_select_all عامة للقراءة) — لإظهار اسم صاحب كل مكتب في لوحة الإدارة. */
  listAllProfiles(): Promise<Profile[]>;
  /** كل الصفقات — للنظرة المالية في لوحة الإدارة. قراءة كل الصفقات مسموحة
   *  خادميًا للمدير فقط (deals_select_participant_lawyer_or_admin). */
  listAllDeals(): Promise<Deal[]>;
  /** يُلقي خطأ الخادم كما هو (featured_field_locked) إن لم يكن الفاعل مديرًا. */
  setListingFeatured(listingId: string, featuredUntil: string | null): Promise<Listing>;
  /** يُلقي خطأ الخادم كما هو (premium_fields_locked) إن لم يكن الفاعل مديرًا. */
  setOfficePremium(officeId: string, isPremium: boolean, premiumUntil: string | null): Promise<Office>;
  /**
   * حالة "التمييز المؤسسي التلقائي" لحساب شركة رؤية (مفعَّل افتراضيًا) —
   * يَغيّرها الأدمن من لوحة الإدارة، ويظهر أثرها على كل القراءات.
   */
  getRoyaPremiumEnabled(): Promise<boolean>;
  setRoyaPremiumEnabled(enabled: boolean): Promise<void>;
  /** بريد مالك المكتب — يُغذي قاعدة تمييز رؤية حتى عند عرض مكتب يملكه مستخدم آخر. */
  getOfficeOwnerEmail(officeId: string): Promise<string | null>;
  /** كل المستخدمين مع تفاصيل الإشراف (البريد/الحالة/الملاحظة) — لوحة الإدارة.
   *  قراءة كل الملفات مسموحة عامةً (profiles_select_all)، والبريد خادمي
   *  مُزامَن. */
  listAllUsers(): Promise<Profile[]>;
  /** فرض حالة إشراف على مستخدم (active/suspended/banned) بملاحظة، عبر
   *  fn_moderate_user (خادميًا: الأدمن فقط، ويغلّق الإعلانات ويخفي المكتب
   *  تلقائيًا + يُرسل إشعارًا للمستخدم). يرمي خطأ الخادم عند عدم الصلاحية. */
  setUserStatus(targetUserId: string, action: "active" | "suspended" | "banned", note?: string): Promise<void>;
  /**
   * قائمة الحسابات المُبلَّغ عنها — تجميع صفوف circumvention_flags حسب
   * reported_user_id (يُحتسب خادميًا في fn_guard_flag_insert). خادميًا عبر
   * fn_reported_accounts (للأدمن فقط)؛ mock: تجميع مباشر. تُرتب بالعدد تنازليًا.
   */
  listReportedAccounts(): Promise<ReportedAccount[]>;
  /**
   * الإجراءات الحميدة/الصارمة الإضافية (admin_actions.sql): كلها تعمل
   * خادميًا عبر RPC تتحقق من is_admin (أو service_role)، مع إشعار تلقائي
   * للمستخدم المعني — مرآة mock مطابقة.
   */
  sendAdminWarning(targetUserId: string, message: string): Promise<void>;
  /** تعديل درجة الثقة (0..100) — يُضبط ويعلم المستخدم بإشعار. */
  setTrustScore(targetUserId: string, score: number): Promise<Profile>;
  /** إلغاء التجاوز الإداري لدرجة الثقة — عودة للدرجة المشتقة. */
  clearTrustOverride(targetUserId: string): Promise<Profile>;
  /** منح/سحب رخصة الوساطة (is_licensed_broker). */
  setBrokerLicense(targetUserId: string, licensed: boolean): Promise<Profile>;
  /** سحب صفة المحامي الموثق (is_lawyer=false) — لا يمنحها إلا مسار الاعتماد. */
  revokeLawyer(targetUserId: string): Promise<Profile>;
  /** إغلاق إعلان محدد (بدون حظر صاحبه) مع إشعار للمالك — إعادة الفتح للمالك. */
  adminCloseListing(listingId: string, reason?: string): Promise<Listing>;
  /** وسم إعلان محجوز (under_offer) كمباع عبر المنصة بعد صرف موثّق — إداري فقط. */
  markListingSold(listingId: string, note: string): Promise<Listing>;
  /** استعادة إعلان أغلقتْه الإدارة/الإشراف (لا استعادة لإعلان مباع). */
  adminRestoreListing(listingId: string): Promise<Listing>;
  /** حذف إداري آمن: حذف إن لا تبعيات، وإلا أرشفة — يرجع ما حدث. */
  adminDeleteListing(listingId: string): Promise<"deleted" | "archived">;
  /** إخفاء/إظهار مكتب محدد عن العرض العام (لا يمس الاشتراك المميز). */
  setOfficeHidden(officeId: string, hidden: boolean): Promise<Office>;
  /** يُناديه authService بعد كل جلسة ليضمن أن profiles.email مطابق لبريد
   *  حساب المصادقة (خادميًا للأدمن/الخدمة فقط). */
  syncProfileEmail(email: string): Promise<void>;

  // --------------------------------------------------------------------------
  // المستندات الآمنة (secure_docs.sql): حقول property-docs خاص + جلسات
  // مشاهدة + رابط موقّع من Storage REST. كل الاستحقاقات تُفحص خادميًا.
  // --------------------------------------------------------------------------

  /** يسجّل سطر وصف مستند ملكية جديد (البائع/المالك) ويعيد id المستند —
   *  الملف الفعلي يُرفع بعده عبر Storage بمسار {owner}/{doc}/{file}. */
  registerPropertyDocument(input: {
    listingId: string;
    kind: PropertyDocumentKind;
    fileName: string;
    mime: string;
    sha256?: string | null;
    sizeBytes?: number;
  }): Promise<string>;
  /** يربط مستنداً بصفقة (بعد توليد العقد/القبول) — المالك أو مشغّل. */
  linkDocumentToDeal(docId: string, dealId: string): Promise<void>;
  /** المستندات التي يحق لي مشاهدتها (للواجهة). */
  myViewableDocuments(): Promise<PropertyDocument[]>;
  /** يبدأ جلسة مشاهدة (يفحص الاستحقاق خادميًا) ويعيد إعدادات العرض — ثم
   *  يُستدعى getDocumentSignedUrl لطلب الرابط الموقّع من Storage REST. */
  startDocumentView(docId: string, ttlSeconds?: number): Promise<DocumentViewSession>;
  /** إنهاء جلسة المشاهدة وتسجيل المدة في سجل التدقيق. */
  endDocumentView(sessionId: string): Promise<void>;
  /** إبطال كل جلسات صفقة (عند الإغلاق/الإلغاء/الشك). */
  closeDealSessions(dealId: string): Promise<void>;
  /** رابط موقّع قصير الأجل من Storage REST — يُسمح به فقط لصاحب جلسة نشطة
   *  (سياسة property_docs_sign_session_entitled) أو للمالك. */
  getDocumentSignedUrl(filePath: string, ttlSeconds: number): Promise<string>;

  // --------------------------------------------------------------------------
  // وثائق الملكية (deed_docs.sql): حالة الصك + الرفع + عرض الكليشيه الخادمي.
  // --------------------------------------------------------------------------

  /** يحدّث حالة الصك على إعلان (المالك أو وسيط مرخّص بعقد إدراج) — has_deed
   *  يلزم برقم صك (fn_set_listing_deed). */
  setListingDeed(listingId: string, deedStatus: DeedStatus, deedNumber?: string | null): Promise<Listing>;
  /** يرفع ملفاً (صورة) كوثيقة ملكية ويسجّله خادميًا — مالك/وسيط مرخّص؛
   *  kind='authorization' للوسيط المرخّص حصراً. يعيد كائن المستند. */
  uploadPropertyDocument(input: {
    listingId: string;
    kind: PropertyDocumentKind;
    localUri: string;
    fileName?: string;
    mime?: string;
  }): Promise<PropertyDocument>;
  /** رابط دالة render-doc (الكليشيه الخادمي: PDF بنصوص عربية مرسومة + علامة
   *  مائية) — يُمرَّر إليه توكن الجلسة كمعامل query ويُفتح في WebView مكان
   *  الرابط الموقّع للـ PDF. */
  renderDocumentUrl(docId: string, sessionToken: string): string;

  // --------------------------------------------------------------------------
  // شهود العقد (deal_witnesses.sql): ضيوف بلا حساب، دعوة برابط مشوَّر بالرمز،
  // توثيق بطاقة + توقيع رقمي، وتحقق المشغّل — كلها عبر RPCs خادمية.
  // --------------------------------------------------------------------------

  /** دعوة شاهد (طرف/مشغّل) — يحدد الاسم والجنسية ورقم الهوية ونوعها، ويعيد الروابط.
   *  المستندان (وجهَا الهوية: صورة أو PDF) إلزاميان لإثبات شخصية الشاهد وقت الدعوة. */
  inviteDealWitness(
    dealId: string,
    input: {
      fullName: string;
      nationality?: string;
      idNumber: string;
      idType?: IdentityType | null;
      photos?: { front?: { uri: string; mime?: string }; back?: { uri: string; mime?: string } };
    }
  ): Promise<{ witnessId: string; inviteToken: string; inviteUrl: string }>;
  /** شهود الصفقة كما يراهم الطرف/المشغّل (رقم الهوية مقنَّع خادميًا). */
  listDealWitnesses(dealId: string): Promise<DealWitness[]>;
  /** تحقق المشغّل من شاهد (signed → verified). */
  verifyDealWitness(witnessId: string): Promise<void>;
  /** إزالة دعوة/شاهد — الداعي أو طرف أو مشغّل. */
  removeDealWitness(witnessId: string): Promise<void>;
  /** رابط موقّع قصير الأجل لملف شهود من حاوية witness-docs (طرف/مشغّل). */
  getWitnessFileUrl(filePath: string, ttlSeconds: number): Promise<string>;
  /** إرسال توقيع الضيف (الاسم + الهوية + البطاقتان + التوقيع الحرفي) — عبر
   *  دالة الحافة witness التي ترفع الملفات وتختم خادميًا. */
  submitGuestWitness(input: {
    token: string;
    name: string;
    idNumber: string;
    idType: IdentityType | null;
    photos: { front?: string; back?: string };
    signature: string;
  }): Promise<void>;
  /** قراءة الدعوة بالرمز (ضيف بلا حساب) — اسم الشاهد وحالته فقط. */
  getGuestWitnessInvite(token: string): Promise<{ id: string; dealId: string; fullName: string; nationality: string | null; idType: IdentityType | null; status: string; meetingLink: string | null }>;
  /** حدث جلسة الفيديو (started/ended) — طرف/محامٍ/مشغّل، يحفظ في audit. */
  videoCallEvent(dealId: string, event: "started" | "ended"): Promise<void>;

  // --------------------------------------------------------------------------
  // الاجتماع الإلزامي قبل التوقيع (Zoom/Google Meet): أدمن المنصة فقط يضع
  // رابط الاجتماع (من لوحة الإدارة)، ويظهر للطرفين داخل التطبيق (WebView) أو
  // المتصفح، وبعد انتهائه يثبت المشغّل حضور الشاهدين ثم يؤكد إقامة الاجتماع —
  // والتوقيع مقيد به.
  // --------------------------------------------------------------------------

  /** يعيّن رابط الاجتماع الإلزامي للصفقة (أدمن المنصة فقط) — http(s) حصرًا. */
  setDealMeetingLink(dealId: string, link: string): Promise<void>;
  /** يولّد رابط اجتماع مجاني بلا تسجيل (غرفة عشوائية) إن لم يوجد، ويُعيده للطرف/المحامي/الموظف.
   *  الرابط نفسه لكل المعنيّين؛ وتصلهم إشعارات، ويستلمه الشاهد في صفحة دعوته. */
  ensureDealMeeting(dealId: string): Promise<string>;
  /** يثبت حضور شاهد لاجتماع الفيديو — أدمن فقط (fn_witness_mark_present). */
  markWitnessPresent(witnessId: string): Promise<void>;
  /** يؤكد إقامة الاجتماع — أدمن فقط؛ يشترط رابط مُعدّ+حضور شاهدين على الأقل. */
  confirmMeetingHeld(dealId: string): Promise<void>;

  // --------------------------------------------------------------------------
  // إثبات هوية الأطراف (بطاقة قومية/جواز سفر) — نفس متطلبات الشهود: نوع الهوية
  // + رقمها + صورة الوجهين في حاوية identity-docs. تُلازم ملف الطرف (profiles)
  // وتُعرض في شاشة التوقيع وصندوق الإمضاءات. التوقيع محجوب حتى يثبت الطرف هويته.
  // --------------------------------------------------------------------------

  /** يحفظ هويتي (نوع + رقم + صورتان base64) — يرفع الوجهين ويسجّل خادميًا. */
  saveMyIdentity(input: { idType: IdentityType; idNumber: string; front: string; back: string }): Promise<void>;
  /** حالة توثيق هويتي أنا (لمقعدي في شاشة التوقيع). */
  getOwnIdentityStatus(): Promise<{ idType: IdentityType | null; masked: string | null; saved: boolean; verified: boolean }>;
  /** حالات إثبات هوية مقاعد صفقة (بائع/مشتري/محامٍ) — تظهر في شاشة التوقيع. */
  listDealIdentitySlots(dealId: string): Promise<PartyIdentitySlot[]>;
  /** بيانات هوية أطراف العقد (نوع + رقم كامل) لخانات التواقيع — أطراف/مشغّل فقط.
   *  الرقم null لمقعد لم يُثبت هويته بعد. */
  getDealContractIdentities(dealId: string): Promise<ContractIdentity[]>;

  // --------------------------------------------------------------------------
  // أدوار الموظفين/المشغّلين (platform_staff.sql): admin/verifier/auditor/
  // support. كل الوصول عبر RPCs خادمية تتحقق من الصلاحية.
  // --------------------------------------------------------------------------

  /** أدواري الحالية (لعرض الشارات في الواجهة). */
  myStaffRoles(): Promise<PlatformStaffRole[]>;
  /** خدماتي الممنوحة ('' = كل الخدمات): blueprint لبيان الأذونات المحدودة. */
  myStaffServices(): Promise<string[]>;
  /** كل المشغّلين — للأدمن/المدقق. */
  listStaff(): Promise<PlatformStaffMember[]>;
  /** منح صلاحية (اختياريًا بمجال خدمة) — للأدمن. */
  grantStaff(userId: string, role: PlatformStaffRole, service?: string): Promise<void>;
  /** سحب صلاحية (تعطيل) — للأدمن. */
  revokeStaff(userId: string, role: PlatformStaffRole): Promise<void>;
  /** يسجّل ضغطة زر واتساب مرتبطة بإعلان (محادثة واتساب ↔ الإعلان). */
  recordWhatsAppLead(listingId: string, channel: WhatsAppLead["channel"]): Promise<WhatsAppLead>;
  /** سجل اتصالات واتساب — للكادر المأذون فقط (لوحة staff/whatsapp). */
  listWhatsAppLeads(): Promise<WhatsAppLead[]>;
  /**
   * رقم صاحب الإعلان لكن **كادر واتساب فقط**، عبر fn_staff_contact_phone.
   *
   * لا تقرأ هذا الرقم من getProfile:profiles_public لا يحمل phone عمدًا،
   * فجلب المالك من هناك كان يجعل زر «واتساب صاحب الإعلان» معطّلًا تمامًا.
   * الخادم يربط الكشف بإعلان معرّف ويسجّله في contact_disclosures.
   * يُعيد null إن لم يكن الرقم مسجّلًا أو لم يكن للمتصل صلاحية.
   */
  getAdvertiserContactPhone(listingId: string): Promise<string | null>;
  /**
   * رقم واتساب المعلن الخاص به (يعدّله صاحبه فقط).
   *
   * هذا هو المصدر الذي يغذّي fn_staff_contact_phone: دون رقم صحيح لا تستطيع
   * المنصة العودة إلى صاحب الإعلان عندما يتصل عميل بها بخصوص إعلانه، ولا
   * تظهر رسالة «لا يوجد رقم» لكادر الواتساب..policy profiles_update_own
   * تسمح بالكتابة على الصف Self فقط، فلا يستطيع أحد تعديل رقم غيره.
   */
  setMyWhatsapp(phone: string): Promise<Profile>;

  // --------------------------------------------------------------------------
  // السجل المالي / Escrow-Ledger (financial_ledger.sql): WORM لا حذف،
  // تصحيح عبر معاملات معكوسة. الأموال لا يحوزها المنصة — الارتباط توثيقي.
  // --------------------------------------------------------------------------

  /** يحفظ/يحدّث حسابي البنكي (مشفّر خادميًا؛ لا يكشف رقمًا للواجهة). */
  saveBankAccount(input: {
    account: string;
    iban?: string | null;
    bankName: string;
    holder: string;
  }): Promise<string>;
  /** آخر 4 أرقام لحساباتي (أمان للواجهة). */
  myBankLast4(): Promise<BankAccountLite[]>;
  /** حسابات الاستقبال لصفقة (مقنّع) — البائع والمحامي المكلَّف المقبول؛ للأطراف والمشغّلين. */
  dealReceivingAccounts(dealId: string): Promise<BankAccountForDeal[]>;
  /** حسابات الاستقبال الكاملة (لإتمام التحويل الفعلي) — الأدمن/مُصدِّر الصرف فقط. */
  dealReceivingAccountsFull(dealId: string): Promise<BankAccountFullForDeal[]>;
  /** تسجيل/تحديث حساب أمانة المنصة المركزي — أدمن فقط (fn_bank_platform_save).
   *  المشتري يحوّل إليه؛ يظهر لكل الأطراف عند الدفع (العربون/المبلغ الكامل).
   *  كل طرف مسؤول عن حسابه فقط — حساب المنصة يُدار من لوحة الإدارة. */
  savePlatformBankAccount(input: {
    account: string;
    iban?: string | null;
    bankName: string;
    holder: string;
    shortRef?: string | null;
    qrPayload?: string | null;
  }): Promise<string>;
  /** حساب أمانة المنصة المركزي (كامل) — للأطراف والمشغّلين عند الدفع. */
  platformBankAccount(): Promise<PlatformBankAccount | null>;
  /** إنشاء معاملة (مشتري على أموال داخلية للأمانة؛ كلف/ردود للمشغّل). */
  createTransaction(input: {
    dealId: string;
    kind: FinancialTxnKind;
    direction: FinancialTxnDirection;
    amount: number;
    purpose?: string | null;
    currency?: string;
  }): Promise<string>;
  /** رفع إثبات التحويل (المستند) — منشئ السطر فقط وهو pending. */
  uploadTransactionProof(txnId: string, proofPath: string, sha: string, bankReference: string): Promise<void>;
  /** رابط مراجعة/عرض مستند إثبات تحويل من "transaction-proofs" (HTTPS مؤقت عبر
   *  createSignedUrl) — null إن لم يُرفع بعد أو لم يُسمح بالعرض. */
  getTransactionProofUrl(filePath: string | null, ttlSeconds?: number): Promise<string | null>;
  /** يرفع صورة الإثبات (base64) إلى نطاق "transaction-proofs" الخاص ثم يسجّل
   *  المسار عبر uploadTransactionProof — في وضع المحاكاة يعمل فورًا. */
  storeTransactionProof(txnId: string, base64: string, mime: string | undefined, bankReference: string): Promise<void>;
  /** تسجيل مسار إثبات استلام البائع للمبلغ (كشف/صورة) + نص إقرار قانوني
   *  **موقَّع** — البائع فقط، وللحالات المحفوظة قبل العقد النهائي. */
  uploadSellerReceipt(txnId: string, receiptPath: string, ackText: string, sha?: string | null, ackSignature?: string | null): Promise<void>;
  /** يرفع صورة إثبات استلام البائع (base64) إلى "transaction-proofs" ثم يسجّل
   *  المسار والإقرار والتوقيع — إلزامي قبل تحرير العقد النهائي. */
  storeSellerReceipt(txnId: string, base64: string, ackText: string, mime?: string, ackSignature?: string | null): Promise<void>;
  /** يسجّل المشغّل أنه حوّل العربون للبائع (وصفي: لا يُخرج المال من الأمانة). */
  markDepositSent(txnId: string, proofPath: string, note?: string | null, allowResend?: boolean): Promise<void>;
  /** يرفع إثبات التحويل الخارجي (base64) إلى "transaction-proofs" ثم يسجّل الإرسال. */
  storeDepositSent(txnId: string, base64: string, note?: string | null, mime?: string): Promise<void>;
  /** تحقق المشغّل (قبول أو رفض بالإثبات). */
  verifyTransaction(txnId: string, accept: boolean, note?: string | null, checklist?: { amountMatches: boolean; referenceMatches: boolean; accountMatches: boolean }): Promise<void>;
  /** موافقة الدور (مشتري/بائع/محامٍ/أدمن) — عند اكتمال الأدوار → approved_for_release. */
  approveRelease(txnId: string, role: DealApprovalRole, note?: string | null): Promise<void>;
  /** الإفراج الفعلي (خارج المنصة) — الأدمن/verifier. */
  releaseTransaction(txnId: string, note?: string | null): Promise<void>;
  /** طلب استرداد (مثل شرط الإيجار/الإلغاء) — الأدمن/verifier. */
  refundTransaction(txnId: string, reason: string): Promise<void>;
  /** تأكيد تنفيذ الاسترداد — يتطلب إثبات التحويل الخارجي (fn_txn_mark_refunded)؛
   *  السجل برهاني لا يُغلق سطر استرداد بلا دليل. */
  markRefunded(txnId: string, proofPath: string): Promise<void>;
  /** ملغي بسياسة الاسترداد: العربون يرجع للمشتري دائمًا — fn_txn_mark_forfeited يرفض خادميًا. */
  markTxnForfeited(txnId: string, note?: string): Promise<void>;
  /** يرفع صورة إثبات تنفيذ الاسترداد (base64) إلى نطاق "transaction-proofs" ثم
   *  يستدعي markRefunded بالمسار (استرداد → refunded مع إثبات معلّق). */
  storeRefundProof(txnId: string, base64: string, mime?: string): Promise<void>;
  /** إبطال مع تصحيح معكوس (لا حذف) — الأدمن فقط. */
  voidTransaction(txnId: string, reason: string): Promise<string>;
  /** رفع شك (dispute) على الصفقة — المشغّل أو البائع/المشتري. */
  raiseDealDispute(dealId: string, reason: string): Promise<void>;
  /** حل الشك — مشغّل. */
  resolveDealDispute(dealId: string, resolution: string): Promise<void>;
  /** إلغاء الصفقة (fn_deal_cancel): طرف أو مشغّل بشرط سبب — يغلق الصفقة ويحوّل
   *  المحفوظ/المعتمد إلى بانتظار الاسترداد تلقائيًا. */
  cancelDeal(dealId: string, reason: string): Promise<void>;
  /** طلب إلغاء بسبب محدد (5 حالات استرداد العربون) — ينفَّذ فورًا إن كان السبب
   * يحسمه صاحبه (انسحاب/تقصير المشتري) أو لا توجد أموال محجوزة، وإلا ينتظر رد
   * الطرف الآخر أو حسم موظف المنصة عند التنازع. */
  requestDealCancellation(dealId: string, cause: DealCancelCause, reason: string): Promise<string>;
  /** الطرف الآخر يقبل أو يعترض على طلب إلغاء مُقدَّم. */
  respondToCancellationRequest(requestId: string, accept: boolean, note?: string): Promise<void>;
  /** طلب الإلغاء المفتوح (pending/contested) لهذه الصفقة إن وُجد. */
  getOpenCancellationRequest(dealId: string): Promise<DealCancellationRequest | null>;
  /** موظف المنصة يحسم طلبًا متنازَعًا عليه — النتيجة دائمًا استرداد للمشتري. */
  decideCancellationRequest(requestId: string, outcome: "refund" | "forfeit", note?: string): Promise<void>;
  /** كل طلبات الإلغاء المتنازعة بانتظار حسم المنصة (للوحة الإدارة). */
  listContestedCancellations(): Promise<DealCancellationRequest[]>;
  /** سجل الصفقة الكامل — للمشغّل والمشتري. */
  dealLedger(dealId: string): Promise<FinancialDealLedgerRow[]>;
  /** كل عوامل الصفقة (للواجهة المالية). */
  listTransactionsForDeal(dealId: string): Promise<FinancialTransaction[]>;
  /** موافقات سطر معيّن — للأطراف والمشغّلين. */
  listApprovalsForTxn(txnId: string): Promise<DealApproval[]>;

  // --------------------------------------------------------------------------
  // مرحلة 12: مزايا بريميوم الست — دعم بالأولوية، فريق مكتب، تحليلات متقدمة،
  // رابط مخصص. كلها RPC خادمية (fn_*) تفرض الباقة فعليًا؛ هذه الطبقة تمرر
  // العقد حرفيًا ولا تستنتج الأولوية/الصلاحية من الواجهة.
  // --------------------------------------------------------------------------

  /** باقة التميز الفعّالة للحساب الحالي (fn_my_premium_tier) — null = مجاني. */
  getMyPremiumTier(): Promise<PremiumTier | null>;
  /** إنشاء تذكرة دعم — الأولوية وهدف الرد يُشتقان خادميًا من الباقة. */
  createSupportTicket(input: { subject: string; body: string; category: string }): Promise<SupportTicket>;
  /** تذاكر الحساب الحالي (fn_my_support_tickets). */
  listMySupportTickets(): Promise<SupportTicket[]>;
  /** خيط تذكرة: التذكرة + ردودها (لصاحبها أو الإدارة). */
  getSupportTicketThread(ticketId: string): Promise<{ ticket: SupportTicket; replies: SupportTicketReply[] }>;
  /** رد على تذكرة — رد الإدارة يجعلها answered ورد صاحبها يعيدها open. */
  replySupportTicket(ticketId: string, body: string): Promise<SupportTicketReply>;
  /** إغلاق تذكرة (صاحبها أو الإدارة). */
  closeSupportTicket(ticketId: string): Promise<SupportTicket>;
  /** طابور الإدارة مرتبًا خادميًا بالأولوية، مع userName لكل تذكرة. */
  adminSupportQueue(): Promise<SupportTicket[]>;
  /** فريق مكتب (المالك + الأعضاء). */
  listOfficeTeam(officeId: string): Promise<OfficeTeamMember[]>;
  /** إضافة عضو ببريده المسجل — أخطاء premium_required:/team_limit_reached:. */
  addOfficeTeamMember(officeId: string, email: string): Promise<OfficeTeamMember>;
  /** إزالة عضو فريق (لا المالك). */
  removeOfficeTeamMember(officeId: string, userId: string): Promise<boolean>;
  /** تحليلات متقدمة لآخر `days` يومًا (الافتراضي 90) — باقة مكتب مؤسسي. */
  getOfficeAdvancedAnalytics(officeId: string, days?: number): Promise<OfficeAdvancedAnalytics>;
  /** ضبط رابط المكتب المخصص — أخطاء slug_invalid:/slug_taken:/premium_required:. */
  setOfficeSlug(officeId: string, slug: string): Promise<string>;
  /** حلّ رابط مخصص إلى معرّف مكتب (fn_office_by_slug) — null إن لم يوجد. */
  resolveOfficeSlug(slug: string): Promise<string | null>;
}

// ----------------------------------------------------------------------------
// تنفيذ محلي (Mock) — يعمل فورًا بلا إعداد
// ----------------------------------------------------------------------------

const localAuditLog: AuditEvent[] = [];
const acceptedAgreements = new Set<string>();
let idCounter = 1;
const nextId = (prefix: string) => `${prefix}_${idCounter++}`;

/** منع تكرار «تذكير الطرف الآخر» في وضع المحاكاة (dealId:targetUserId → آخر إرسال). */
const mockPartyReminders = new Map<string, number>();
const PARTY_REMINDER_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 ساعات
/** إعادة ضبط نافذة تذكير الطرف الآخر (لاختبارات وضع المحاكاة فقط). */
export function __resetMockPartyReminders(): void {
  mockPartyReminders.clear();
}

// حالة المكوّنات الجديدة في وضع المحاكاة (سجل مالي + أدوار + مستندات آمنة).
const mockStaffRows = new Map<string, PlatformStaffMember>();
/** سجل اتصالات واتساب المرتبطة بإعلان (وضع المحاكاة). */
export const mockWhatsAppLeads: WhatsAppLead[] = [];
export const mockCancellationRequests: DealCancellationRequest[] = [];
export const mockTxns: FinancialTransaction[] = [];
const mockApprovals: DealApproval[] = [];
const mockBankAccounts = new Map<string, BankAccountLite>();
const mockBankFull = new Map<string, string>(); // dealId → account رقم كامل (محاكاة)
/** حساب أمانة المنصة المركزي في وضع المحاكاة (يُدار من لوحة الإدارة). */
let mockPlatformBank: PlatformBankAccount | null = {
  bankName: "Aqari Escrow Bank",
  accountHolder: "Aqari Platform Escrow",
  accountFull: "0070000000000006429",
  ibanFull: null,
  last4: "6429",
  shortRef: "AQ-ESCROW",
  qrPayload: null,
};

// ملاحظة أمنية/مالية: لا يوجد «احتياطي مكتوب في الكود» لحساب المنصة في وضع
// live. عند تعذّر قراءة الحساب الرسمي من fn_bank_platform_view نُعيد null
// (فشل مغلق) بدل توجيه المشتري إلى حساب قد يكون قديمًا/خاطئًا. المصدر الوحيد
// للحساب هو جدول platform_bank_account عبر الدالة — انظر platformBankAccount().
const mockDocuments: PropertyDocument[] = [];
const mockViewSessions: (DocumentViewSession & { docId: string })[] = [];

/** صف شاهد في وضع المحاكاة — يرث DealWitness ويحتفظ بالرموز الكاملة للفحص. */
interface MockWitnessRow extends DealWitness {
  idNumber: string;
  invitedBy: string;
  inviteToken: string;
  verifiedBy?: string | null;
}
const mockWitnessRows: MockWitnessRow[] = [];

/**
 * مرآة fn_compute_trust_score (trust_score.sql) في وضع المحاكاة: درجة الثقة تُشتق
 * من حقائق موثّقة في البيانات الوهمية، لا من تصريح المستخدم. مقيّدة بسقف 200.
 */
function computeMockTrustScore(userId: string): number {
  let score = 100;
  const profile = mockProfiles[userId];
  if (profile) {
    if (profile.fullName?.trim()) score += 5;
    if (profile.isLicensedBroker && profile.brokerVerifiedAt) score += 10;
    if (profile.isLawyer) score += 15;
  }
  if (
    mockOffices.some(
      (o) => o.ownerId === userId && o.isPremium && o.premiumUntil && new Date(o.premiumUntil).getTime() >= Date.now()
    )
  ) {
    score += 25;
  }
  if (
    mockDeals.some(
      (d) => (d.buyerId === userId || d.sellerId === userId) && d.stage === "contract_generated"
    )
  ) {
    score += 30;
  }
  const verifiedListings = new Set(
    mockPropertyVerifications.filter((v) => v.status === "verified").map((v) => v.listingId)
  );
  if (mockListings.some((l) => l.ownerId === userId && verifiedListings.has(l.id))) score += 15;
  // سقف 100 اتساقًا مع عروض «/100» (مرآة fn_compute_trust_score).
  return Math.min(score, 100);
}

/** يطبّق إعادة حساب درجة الثقة على ملف المستخدم (إن وُجد). */
function applyMockTrustScore(userId: string): void {
  const profile = mockProfiles[userId];
  if (profile) {
    // التجاوز الإداري الصريح يغلب الاشتقاق ولا تمحوه إعادة الحساب.
    profile.trustScore = profile.trustScoreOverride ?? computeMockTrustScore(userId);
  }
}


// ----------------------------------------------------------------------------
// مرحلة 12 (mock): تذاكر دعم + فرق مكاتب. مرآة عقد RPC الخادمي حرفيًا.
// باقة المكتب في mock: offices.premiumPlan إن ضُبطت ('office'|'pro')؛ والمكتب
// المميز الفعّال بلا premiumPlan (بيانات قديمة/منحة إدارية) يُعامل 'pro'
// افتراضيًا — لا تُمنح مزايا المؤسسي (فريق/تحليلات/رابط/دعم مخصص) إلا بباقة
// 'office' صريحة. المحامي المميز الفعّال على حسابه = 'lawyer'، ومدير المنصة
// يُعامل 'office' اتساقًا مع معاملته مميزًا في بقية الشاشات.
// ----------------------------------------------------------------------------

const mockSupportTickets: SupportTicket[] = [];
const mockSupportReplies: SupportTicketReply[] = [];
const mockOfficeTeams = new Map<string, OfficeTeamMember[]>();
export const OFFICE_TEAM_LIMIT = 10;

/** تصفير حالة مرحلة 12 في mock — للاختبارات (نمط __resetMockPartyReminders). */
export function __resetMockPremiumFeatures(): void {
  mockSupportTickets.length = 0;
  mockSupportReplies.length = 0;
  mockOfficeTeams.clear();
}

function mockPremiumActive(isPremium: boolean | undefined, premiumUntil: string | null | undefined): boolean {
  return Boolean(isPremium && premiumUntil && new Date(premiumUntil).getTime() >= Date.now());
}

/** باقة مكتب واحد الفعّالة في mock (انظر تعليق القسم أعلاه). */
function mockOfficePlan(office: Office): "office" | "pro" | null {
  if (!mockPremiumActive(office.isPremium, office.premiumUntil)) return null;
  return office.premiumPlan === "office" ? "office" : "pro";
}

function mockTierFor(userId: string): PremiumTier | null {
  if (mockProfiles[userId]?.isAdmin) return "office";
  let tier: PremiumTier | null = null;
  for (const office of mockOffices) {
    const plan = mockOfficePlan(office);
    if (!plan) continue;
    if (office.ownerId === userId) {
      if (plan === "office") return "office";
      tier = "pro";
    } else if (plan === "office" && (mockOfficeTeams.get(office.id) ?? []).some((m) => m.userId === userId)) {
      // عضو فريق مكتب مؤسسي يشارك لوحته وتحليلاته ودعمه المخصص.
      return "office";
    }
  }
  if (tier) return tier;
  const me = mockProfiles[userId];
  if (me?.isLawyer && mockPremiumActive(me.isPremium, me.premiumUntil)) return "lawyer";
  return null;
}

/** أولوية/هدف رد التذكرة من الباقة — نفس اشتقاق الخادم. */
function mockTicketPriority(tier: PremiumTier | null): { priority: SupportTicketPriority; slaHours: number } {
  if (tier === "office") return { priority: "dedicated", slaHours: 4 };
  if (tier === "pro" || tier === "lawyer") return { priority: "priority", slaHours: 12 };
  return { priority: "standard", slaHours: 72 };
}

const OFFICE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const RESERVED_OFFICE_SLUGS = new Set([
  "admin", "premium", "support", "office", "offices", "office-tools", "api",
  "auth", "login", "settings", "lawyers", "deals", "notifications", "aqari",
]);

function mockRequireOfficePlan(office: Office): void {
  if (mockOfficePlan(office) !== "office") {
    throw new Error("premium_required: هذه الميزة لباقة المكتب المؤسسي — رقِّ مكتبك أولًا");
  }
}

/** نسخة عامة من إعلان المحاكاة: بلا موقع دقيق، بمنطقة تقريبية فقط. */
function mockPublicListing(l: Listing): Listing {
  const approx = l.exactLocation
    ? { lat: Math.floor(l.exactLocation.lat / 0.02) * 0.02 + 0.01, lng: Math.floor(l.exactLocation.lng / 0.02) * 0.02 + 0.01 }
    : null;
  return { ...l, exactLocation: undefined, approxLocation: approx };
}

const mockContractReadAcks: { dealId: string; userId: string; role: ContractSignatureRole; contractHash: string; acknowledgedAt: string }[] = [];

class MockDataService implements DataService {
  /**
   * هوية المستخدم في وضع المحاكاة. كانت سابقًا ثابتة دائمًا على
   * MOCK_CURRENT_USER_ID (user_buyer_1) حتى بعد "تسجيل الدخول" بمستخدم آخر
   * في mockSignIn/mockSignOut — أي أن أي شاشة كانت تتعامل مع "الداخل" وكأنه
   * user_buyer_1 دائمًا، فيصبح تسجيل الدخول الثاني مجرد خداع بصري. الحل:
   * نفس القراءة الحية المستخدمة في تنفيذ Supabase (liveSupabaseUserId — يحضر
   * القيمة authService.onAuthStateChange وmockSignIn/mockSignOut)، مع بديل
   * افتراضي للمستخدم التجريبي قبل أي تسجيل دخول.
   */
  get currentUserId(): string {
    return liveSupabaseUserId || MOCK_CURRENT_USER_ID;
  }

  async createOffice(input: {
    ownerId: string;
    name: string;
    description?: string;
    address?: string;
    city?: string;
    phone?: string;
    directorName?: string;
  }): Promise<Office> {
    const office: Office = {
      id: nextId("office"),
      ownerId: input.ownerId,
      name: input.name,
      description: input.description ?? "",
      logoUrl: null,
      address: input.address ?? "",
      city: input.city ?? "",
      phone: input.phone ?? null,
      directorName: input.directorName ?? null,
      coverUrl: null,
      isPremium: false,
      premiumUntil: null,
      createdAt: new Date().toISOString(),
    };
    mockOffices.push(office);
    return office;
  }

  async updateOffice(
    officeId: string,
    input: { description?: string; address?: string; city?: string; phone?: string | null; logoUrl?: string; directorName?: string }
  ): Promise<Office> {
    const office = mockOffices.find((o) => o.id === officeId);
    if (!office) throw new Error("المكتب غير موجود");
    if (input.description !== undefined) office.description = input.description;
    if (input.address !== undefined) office.address = input.address;
    if (input.city !== undefined) office.city = input.city;
    if (input.phone !== undefined) office.phone = input.phone;
    if (input.logoUrl !== undefined) office.logoUrl = input.logoUrl;
    if (input.directorName !== undefined) office.directorName = input.directorName;
    return office;
  }

  async getWhatsappLeadNumber(): Promise<string> {
    return PLATFORM_WHATSAPP_NUMBER;
  }

  async setWhatsappLeadNumber(): Promise<void> {
    // وضع المحاكاة: لا يُخزَّن — يبقى الثابت الاحتياطي كما هو.
  }

  async getOfficeByOwner(ownerId: string): Promise<Office | null> {
    const office = mockOffices.find((o) => o.ownerId === ownerId) ?? null;
    return office ? this.resolveMockOfficePremium(office) : null;
  }

  async getProfile(userId: string): Promise<Profile | null> {
    // مرآة الحالة الطبقى في القاعدة (trigger trust_score.sql): درجة الثقة تُقرأ
    // دائمًا مشتقة من آخر الحقائق — أي قيمة قديمة في mockProfiles تُحدَّث عند
    // القراءة مثلما يحافظ عليها الخادم في كل كتابة.
    const profile = mockProfiles[userId];
    if (!profile) return null;
    applyMockTrustScore(userId);
    return mockProfiles[userId];
  }

  async toggleFavorite(userId: string, listingId: string): Promise<boolean> {
    const key = `${userId}:${listingId}`;
    if (mockFavorites.has(key)) {
      mockFavorites.delete(key);
      return false;
    }
    mockFavorites.add(key);
    return true;
  }

  async listFavoriteListingIds(userId: string): Promise<string[]> {
    const prefix = `${userId}:`;
    return [...mockFavorites].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  }

  async listFavoriteListings(userId: string): Promise<Listing[]> {
    const ids = await this.listFavoriteListingIds(userId);
    return mockListings.filter((l) => ids.includes(l.id)).map(mockPublicListing);
  }

  async listListings(): Promise<Listing[]> {
    // نستبعد "الإعلانات الشبح": انتهت فترة عرضها الحصرية بلا صفقة مكتملة —
    // انظر شرح الميزة الكامل في isAgreementExpired (exclusiveAgreement.ts).
    const now = new Date().toISOString();
    return mockListings.filter((l) => {
      if (l.status !== "active") return false;
      const agreement = mockExclusiveAgreements.find((a) => a.listingId === l.id);
      if (!agreement) return true; // لا يُفترض حدوثه لإعلان نشط، لكن لا نُخفي احترازيًا
      return !isAgreementExpired(agreement.endDate, now);
    }).map(mockPublicListing);
  }

  async searchListingsPage(filters: ListingFilters, page = 0, pageSize?: number): Promise<ListingPage> {
    const active = await this.listListings();
    return paginateListings(active, filters, page, pageSize, (l) =>
      Boolean(l.officeId && mockOffices.find((o) => o.id === l.officeId)?.isPremium)
    );
  }

  async getListing(id: string): Promise<Listing | null> {
    const found = mockListings.find((l) => l.id === id) ?? null;
    if (!found) return null;
    const pub = mockPublicListing(found);
    pub.exactLocation = await this.getListingExactLocation(id).catch(() => null);
    return pub;
  }

    async uploadListingImage(localUri: string, _thumbLocalUri?: string | null): Promise<string> {
    // وضع المحاكاة: لا تخزين ولا شبكة — يُعاد المسار المحلي كما هو
    // (نفس سلوك uploadProfileAvatar/removeListingImage في Mock).
    // النسخة السابقة كانت منسوخة من تنفيذ Supabase وترفع فعليًا إلى
    // Storage حتى في وضع المحاكاة، فتكسر اختبارات listingImages.
    return localUri;
  }

  async removeListingImage(_publicUrl: string): Promise<void> {
    // وضع المحاكاة: لا تخزين فعلًا — لا يوجد ملف يُحذف.
  }

  async uploadProfileAvatar(userId: string, localUri: string): Promise<Profile> {
    const current = mockProfiles[userId];
    if (!current) throw new Error("profile_not_found");
    mockProfiles[userId] = { ...current, avatarUrl: localUri };
    return mockProfiles[userId];
  }

  async uploadOfficeImage(officeId: string, localUri: string, kind: "logo" | "cover"): Promise<Office> {
    const office = mockOffices.find((o) => o.id === officeId);
    if (!office) throw new Error("المكتب غير موجود");
    // مرآة trg_guard_office_cover_premium (offices_guard.sql): الغلاف ميزة
    // للمكاتب المميزة فقط؛ الشعار متاح للجميع. المشغّل (admin) مستثنى كالخادم.
    if (kind === "cover") {
      const premiumActive = Boolean(
        office.isPremium && office.premiumUntil && new Date(office.premiumUntil).getTime() >= Date.now()
      );
      const actorAdmin = Boolean(mockProfiles[this.currentUserId]?.isAdmin);
      if (!premiumActive && !actorAdmin) {
        throw new Error("cover_premium_only: صورة الغلاف ميزة للمكاتب المميزة");
      }
    }
    if (kind === "logo") office.logoUrl = localUri;
    else office.coverUrl = localUri;
    return office;
  }

  async uploadLawyerDocument(localUri: string, _mime = "image/jpeg"): Promise<string> {
    // وضع المحاكاة: لا تخزين ولا شبكة — يُعاد المسار المحلي ليعرض فورًا.
    return localUri;
  }

  async listLawFirms(): Promise<LawFirm[]> {
    return [...mockLawFirms];
  }

  async saveContractSignature(input: {
    dealId: string;
    role: ContractSignatureRole;
    signatureType: ContractSignatureType;
    signatureData: string;
    signerLabel: string;
    contractHash: string;
  }): Promise<ContractSignature> {
    // مرآة fn_guard_contract_signature (مرحلة 15: قراءة كاملة + لا استبدال).
    if (input.signatureType !== "drawing" && input.signatureType !== "typed") {
      throw new Error("نوع التوقيع غير معروف");
    }
    if (!input.signatureData.trim() || !input.signerLabel.trim()) {
      throw new Error("محتوى التوقيع والاسم الظاهر مطلوبان");
    }
    const deal = mockDeals.find((d) => d.id === input.dealId);
    if (!deal) throw new Error("الصفقة غير موجودة");
    if (deal.stage !== "contract_generated") {
      throw new Error("لا تُقبل التواقيع قبل بلوغ مرحلة توليد العقد");
    }
    const ownIdentity = mockProfileIdentities[this.currentUserId];
    if (!ownIdentity?.verified) {
      throw new Error("أثبت هويتك (بطاقة قومية أو جواز سفر) قبل التوقيع");
    }
    if (deal.meetingRequired !== false && !deal.meetingHeld) {
      throw new Error("لم يُقَم الاجتماع الإلزامي بعد — يشترط حضور الشاهدين قبل التوقيع");
    }
    if (input.role === "seller" && deal.sellerId !== this.currentUserId) {
      throw new Error("لا تملك مقعد البائع في هذه الصفقة");
    }
    if (input.role === "buyer" && deal.buyerId !== this.currentUserId) {
      throw new Error("لا تملك مقعد المشتري في هذه الصفقة");
    }
    if (input.role === "lawyer") {
      const assigned = mockLawyerAssignments.find(
        (a) => a.dealId === input.dealId && a.lawyerId === this.currentUserId
      );
      if (!assigned || assigned.status !== "accepted") {
        throw new Error("لست المحامي المُعيَّن لهذه الصفقة");
      }
    }
    const existing = mockContractSignatures.find(
      (s) => s.dealId === input.dealId && s.role === input.role
    );
    if (existing) {
      throw new Error("contract_signature_immutable: التوقيع المحفوظ لا يُستبدل أبدًا");
    }
    if (input.contractHash !== mockServerContractHash(input.dealId)) {
      throw new Error("contract_hash_mismatch");
    }
    const ack = mockContractReadAcks.find(
      (a) => a.dealId === input.dealId && a.role === input.role && a.userId === this.currentUserId
    );
    if (!ack || ack.contractHash !== input.contractHash) {
      throw new Error("contract_read_required: اقرأ نص العقد الكامل وأقرّ بقراءته قبل التوقيع");
    }
    const signature: ContractSignature = {
      id: nextId("contract_signature"),
      dealId: input.dealId,
      signerId: this.currentUserId,
      role: input.role,
      signatureType: input.signatureType,
      signatureData: input.signatureData,
      signerLabel: input.signerLabel,
      contractHash: input.contractHash,
      createdAt: new Date().toISOString(),
    };
    mockContractSignatures.push(signature);
    return signature;
  }

  async listContractSignatures(dealId: string): Promise<ContractSignature[]> {
    return mockContractSignatures.filter((s) => s.dealId === dealId);
  }

  async getServerContractHash(dealId: string): Promise<string | null> {
    return mockServerContractHash(dealId);
  }

  async getContractSnapshot(dealId: string) {
    const hash = mockServerContractHash(dealId);
    if (!hash) return null;
    const deal = mockDeals.find((d) => d.id === dealId)!;
    const listing = mockListings.find((l) => l.id === deal.listingId) ?? null;
    if (!listing) return null;
    const agreement = mockExclusiveAgreements.find((a) => a.listingId === deal.listingId) ?? null;
    const lawyer = mockLawyerAssignments.filter((a) => a.dealId === dealId && a.status === "accepted").pop() ?? null;
    const party = (uid: string) => ({
      id: uid, full_name: mockProfiles[uid]?.fullName ?? "",
      id_type: mockProfileIdentities[uid]?.idType ?? null,
      id_number_masked: mockProfileIdentities[uid]?.idNumberMasked ?? null,
    });
    return { hash, snapshot: {
      template: "aqari-contract-v4",
      deal: { id: deal.id, listing_id: deal.listingId, buyer_id: deal.buyerId,
        seller_id: deal.sellerId, deal_type: deal.dealType ?? null,
        offer_amount: deal.offerAmount ?? null, created_at: deal.createdAt,
        contract_generated_at: deal.contractGeneratedAt ?? deal.createdAt,
        rent_months: deal.rentMonths ?? null, lease_start: deal.leaseStart ?? null,
        lease_end: deal.leaseEnd ?? null, deposit_months: deal.depositMonths ?? null,
        notice_days: deal.noticeDays ?? null },
      listing: { id: listing.id, owner_id: listing.ownerId, title: listing.title,
        price: listing.price, currency: listing.currency, purpose: listing.purpose,
        property_type: listing.propertyType, city: listing.city,
        district: listing.district, bedrooms: listing.bedrooms,
        bathrooms: listing.bathrooms, area_sqm: listing.areaSqm },
      seller: party(deal.sellerId), buyer: party(deal.buyerId),
      commission_percent: agreement?.commissionPercent ?? null,
      escrow_clause_status: "hold",
      lawyer: lawyer ? { lawyer_id: lawyer.lawyerId,
        fee_percent: lawyer.feePercent ?? null,
        full_name: mockProfiles[lawyer.lawyerId]?.fullName ?? "",
        verification_kind: null, bar_number: null, license_number: null } : null,
      identities: {
        seller: { role: "seller", user_id: deal.sellerId,
          full_name: mockProfiles[deal.sellerId]?.fullName ?? "",
          id_type: mockProfileIdentities[deal.sellerId]?.idType ?? null,
          id_number: mockProfileIdentities[deal.sellerId]?.idNumber ?? null,
          id_number_masked: mockProfileIdentities[deal.sellerId]?.idNumberMasked ?? null },
        buyer: { role: "buyer", user_id: deal.buyerId,
          full_name: mockProfiles[deal.buyerId]?.fullName ?? "",
          id_type: mockProfileIdentities[deal.buyerId]?.idType ?? null,
          id_number: mockProfileIdentities[deal.buyerId]?.idNumber ?? null,
          id_number_masked: mockProfileIdentities[deal.buyerId]?.idNumberMasked ?? null },
        lawyer: lawyer ? { role: "lawyer", user_id: lawyer.lawyerId,
          full_name: mockProfiles[lawyer.lawyerId]?.fullName ?? "",
          id_type: mockProfileIdentities[lawyer.lawyerId]?.idType ?? null,
          id_number: mockProfileIdentities[lawyer.lawyerId]?.idNumber ?? null,
          id_number_masked: mockProfileIdentities[lawyer.lawyerId]?.idNumberMasked ?? null } : null,
        witnesses: [],
      },
    } };
  }

  async acknowledgeContractRead(dealId: string, role: ContractSignatureRole, contractHash: string): Promise<string> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal || deal.stage !== "contract_generated") throw new Error("contract_stage_required");
    const server = mockServerContractHash(dealId);
    if (!server || contractHash !== server) throw new Error("contract_hash_mismatch");
    const existing = mockContractReadAcks.find((a) => a.dealId === dealId && a.role === role);
    if (existing) {
      if (existing.contractHash !== server) {
        if (mockContractSignatures.some((x) => x.dealId === dealId && x.role === role)) {
          throw new Error("contract_hash_mismatch");
        }
        existing.contractHash = server;
        existing.userId = this.currentUserId;
        existing.acknowledgedAt = new Date().toISOString();
      }
      return existing.acknowledgedAt;
    }
    const ack = { dealId, userId: this.currentUserId, role, contractHash: server, acknowledgedAt: new Date().toISOString() };
    mockContractReadAcks.push(ack);
    return ack.acknowledgedAt;
  }

  async listContractReadAcks(dealId: string) {
    return mockContractReadAcks
      .filter((a) => a.dealId === dealId)
      .map((a) => ({ role: a.role, contractHash: a.contractHash, acknowledgedAt: a.acknowledgedAt }));
  }

  async expireLawyerAssignment(dealId: string): Promise<number> {
    let n = 0;
    for (const a of mockLawyerAssignments) {
      if (a.dealId === dealId && a.status === "pending" && a.expiresAt && new Date(a.expiresAt).getTime() <= Date.now()) {
        a.status = "expired";
        n++;
      }
    }
    return n;
  }

  async cancelPendingTransaction(txnId: string): Promise<void> {
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t || t.createdBy !== this.currentUserId) throw new Error("txn_cancel_creator_only");
    if (t.status !== "pending" || t.proofPath) throw new Error("txn_cancel_state");
    t.status = "cancelled";
  }

  async expireMyStaleTransactions(dealId: string): Promise<number> {
    let n = 0;
    for (const t of mockTxns) {
      if (t.dealId === dealId && t.createdBy === this.currentUserId && t.status === "pending"
          && t.paymentExpiresAt && new Date(t.paymentExpiresAt).getTime() < Date.now()) {
        t.status = "expired";
        n++;
      }
    }
    return n;
  }

  async getListingExactLocation(listingId: string): Promise<{ lat: number; lng: number } | null> {
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing?.exactLocation) return null;
    if (listing.ownerId === this.currentUserId) return listing.exactLocation;
    const entitled = mockDeals.some(
      (d) => d.listingId === listingId && d.buyerId === this.currentUserId &&
        d.stage !== "cancelled" &&
        Boolean(d.viewingConfirmedAt) &&
          ["viewing_requested", "offer_submitted", "offer_rejected", "offer_accepted", "deposit_paid", "contract_generated"].includes(d.stage)
    );
    return entitled ? listing.exactLocation : null;
  }

  async listNotifications(): Promise<AppNotification[]> {
    seedMockNotification(this.currentUserId);
    return listMockNotifications(this.currentUserId);
  }

  async markNotificationRead(id: string): Promise<void> {
    markMockNotificationRead(this.currentUserId, id);
  }

  async markAllNotificationsRead(): Promise<void> {
    markAllMockNotificationsRead(this.currentUserId);
  }

  async unreadNotificationCount(): Promise<number> {
    seedMockNotification(this.currentUserId);
    return mockUnreadNotificationCount(this.currentUserId);
  }

  async listListingsByOwner(ownerId: string): Promise<Listing[]> {
    return mockListings.filter((l) => l.ownerId === ownerId);
  }

  async createListing(input: Omit<Listing, "id" | "createdAt" | "status">): Promise<Listing> {
    const listing: Listing = {
      ...input,
      id: nextId("listing"),
      // يبدأ كمسودة دومًا — لا يظهر في listListings() حتى يُوقَّع عقد الإدراج
      // الحصري وتُستدعى activateListing (انظر التعليق في DataService).
      status: "draft",
      createdAt: new Date().toISOString(),
    };
    mockListings.push(listing);
    return listing;
  }

  async updateListing(id: string, patch: Partial<Listing>): Promise<Listing> {
    const listing = mockListings.find((l) => l.id === id);
    if (!listing) throw new Error("الإعلان غير موجود");
    if (listing.ownerId !== this.currentUserId) {
      throw new Error("not_owner: لا تملك هذا الإعلان لتعديله");
    }
    const allowed = new Set<keyof Listing>([
      "title",
      "price",
      "currency",
      "purpose",
      "propertyType",
      "city",
      "district",
      "exactLocation",
      "bedrooms",
      "bathrooms",
      "areaSqm",
      "condition",
      "images",
      "coverImage",
      "officialAdReference",
      "utilities",
      "deedStatus",
      "deedNumber",
    ]);
    for (const key of Object.keys(patch) as (keyof Listing)[]) {
      if (!allowed.has(key)) continue;
      (listing as unknown as Record<string, unknown>)[key] = patch[key];
    }
    return listing;
  }

  /** يحدّث حالة الصك على الإعلان (تناظر fn_set_listing_deed خادميًا). */
  async setListingDeed(listingId: string, deedStatus: DeedStatus, deedNumber?: string | null): Promise<Listing> {
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing) throw new Error("listing_not_found");
    if (listing.ownerId !== this.currentUserId) {
      throw new Error("deed_role: listing owner or a licensed broker with a listing agreement only");
    }
    if (deedStatus === "has_deed" && !deedNumber?.trim()) {
      throw new Error("deed_number_required: a title deed number is required when a deed exists");
    }
    listing.deedStatus = deedStatus;
    listing.deedNumber = deedStatus === "has_deed" ? deedNumber?.trim() : null;
    return listing;
  }

  async deleteListing(id: string): Promise<"deleted" | "archived"> {
    const listing = mockListings.find((l) => l.id === id);
    if (!listing) throw new Error("الإعلان غير موجود");
    if (listing.ownerId !== this.currentUserId && !mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error("not_owner: لا تملك هذا الإعلان لحذفه");
    }
    // حذف آمن: الإعلان المرتبط بصفقات/مستندات يُؤرشف بدل الحذف النهائي فلا
    // تُتلف المعاملات أو المستندات (مرآة fn_delete_listing_own خادميًا).
    if (this.listingHasDependents(id)) {
      listing.status = "closed";
      listing.closedReason = listing.closedReason === "sold" ? "sold" : "archived";
      return "archived";
    }
    const idx = mockListings.findIndex((l) => l.id === id);
    if (idx >= 0) mockListings.splice(idx, 1);
    return "deleted";
  }

  async setListingStatus(id: string, status: Listing["status"]): Promise<Listing> {
    const listing = mockListings.find((l) => l.id === id);
    if (!listing) throw new Error("الإعلان غير موجود");
    if (listing.ownerId !== this.currentUserId) {
      throw new Error("not_owner: لا تملك هذا الإعلان لتغيير حالته");
    }
    if (status === "active" && listing.status !== "active") {
      const hasAgreement = mockExclusiveAgreements.some((a) => a.listingId === id);
      if (!hasAgreement) {
        throw new Error("missing_exclusive_agreement: لا يمكن إعادة تفعيل إعلان بلا عقد إدراج حصري");
      }
    }
    listing.status = status;
    // الإغلاق اليدوي من المالك يُسجَّل بسببه (لا يخالط الإغلاق الإداري/البيع).
    if (status === "closed") listing.closedReason = "owner";
    else if (status === "active") listing.closedReason = null;
    return listing;
  }

  async createPropertyRequest(
    input: Omit<PropertyRequest, "id" | "createdAt" | "status">
  ): Promise<PropertyRequest> {
    const request: PropertyRequest = {
      ...input,
      id: nextId("request"),
      status: "open",
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(),
    };
    mockPropertyRequests.unshift(request);
    return request;
  }

  async listOpenPropertyRequests(): Promise<PropertyRequest[]> {
    return mockPropertyRequests.filter((r) => r.status === "open");
  }

  async listMyPropertyRequests(userId: string): Promise<PropertyRequest[]> {
    return mockPropertyRequests.filter((r) => r.requesterId === userId);
  }

  async closePropertyRequest(id: string): Promise<void> {
    const request = mockPropertyRequests.find((r) => r.id === id);
    if (request) request.status = "closed";
  }

  async deletePropertyRequest(id: string): Promise<void> {
    const i = mockPropertyRequests.findIndex((r) => r.id === id);
    if (i >= 0) mockPropertyRequests.splice(i, 1);
  }

  async listMyPropertyRequestMatches(): Promise<PropertyRequestMatch[]> {
    const mine = mockPropertyRequests.filter((r) => r.requesterId === this.currentUserId && r.status === "open");
    const out: PropertyRequestMatch[] = [];
    for (const r of mine) for (const l of mockListings) {
      if (l.status !== "active" || l.ownerId === r.requesterId || l.purpose !== r.purpose ||
          l.propertyType !== r.propertyType || l.city.trim().toLowerCase() !== r.city.trim().toLowerCase() ||
          (r.district && l.district.trim().toLowerCase() !== r.district.trim().toLowerCase()) ||
          l.currency !== r.currency || (r.minBudget != null && l.price < r.minBudget) ||
          (r.maxBudget != null && l.price > r.maxBudget) ||
          (r.bedroomsMin != null && l.bedrooms < r.bedroomsMin) ||
          (r.areaMinSqm != null && l.areaSqm < r.areaMinSqm)) continue;
      out.push({ requestId: r.id, listingId: l.id, title: l.title, price: l.price,
        currency: l.currency, city: l.city, district: l.district, matchedAt: r.createdAt });
    }
    return out;
  }

  async reportListing(input: {
    listingId: string;
    reportedBy: string;
    reason: "fake" | "inappropriate" | "duplicate" | "wrong_info" | "already_sold" | "other";
    details?: string;
  }): Promise<void> {
    // وضع المحاكاة: لا سجل ثابت للبلاغات العامة — تمت بدون أثر (المقابل الحقيقي يُسجَّل في listing_reports بلا RLS للقراءة).
    return;
  }

  async getExclusiveAgreement(listingId: string): Promise<ExclusiveListingAgreement | null> {
    return mockExclusiveAgreements.find((a) => a.listingId === listingId) ?? null;
  }

  async getListingExpiry(listingIds: string[]): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    for (const a of mockExclusiveAgreements) {
      if (listingIds.includes(a.listingId)) result[a.listingId] = a.endDate;
    }
    return result;
  }

  async recordListingView(listingId: string): Promise<void> {
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing || listing.status !== "active") return;
    const viewerId = this.currentUserId;
    if (viewerId && viewerId === listing.ownerId) return;
    const now = Date.now();
    const recent = mockListingViews.some(
      (v) =>
        v.listingId === listingId &&
        v.viewerId === viewerId &&
        now - new Date(v.viewedAt).getTime() < 60 * 60 * 1000
    );
    if (recent) return;
    mockListingViews.push({
      id: nextId("view"),
      listingId,
      viewerId,
      viewedAt: new Date(now).toISOString(),
    });
  }

  async getListingViewStats(days = 14): Promise<ListingViewStats> {
    const span = Math.max(1, Math.min(days, 90));
    const today = new Date();
    const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    start.setUTCDate(start.getUTCDate() - (span - 1));
    const startMs = start.getTime();
    const ownedIds = new Set(
      mockListings.filter((l) => l.ownerId === this.currentUserId).map((l) => l.id)
    );
    const rows = mockListingViews.filter(
      (v) => ownedIds.has(v.listingId) && new Date(v.viewedAt).getTime() >= startMs
    );
    const dayKeys: string[] = [];
    for (let i = 0; i < span; i += 1) {
      dayKeys.push(new Date(startMs + i * 86400000).toISOString().slice(0, 10));
    }
    const counts = new Map<string, number>();
    const perListing = new Map<string, number>();
    for (const v of rows) {
      const key = v.viewedAt.slice(0, 10);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      perListing.set(v.listingId, (perListing.get(v.listingId) ?? 0) + 1);
    }
    const listings: ListingViewStats["listings"] = [...perListing.entries()]
      .map(([listingId, count]) => ({
        listingId,
        title: mockListings.find((l) => l.id === listingId)?.title ?? "",
        count,
      }))
      .sort((a, b) => b.count - a.count || a.listingId.localeCompare(b.listingId))
      .slice(0, 5);
    return {
      total: rows.length,
      days: dayKeys.map((date) => ({ date, count: counts.get(date) ?? 0 })),
      listings,
    };
  }

  async republishListing(listingId: string, durationDays: number): Promise<ExclusiveListingAgreement> {
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing) throw new Error("الإعلان غير موجود");
    if (listing.status === "closed" && listing.closedReason !== "owner" && listing.closedReason !== "archived") {
      throw new Error("listing_already_closed: لا يمكن إعادة نشر إعلان بيع فعلاً عبر المنصة");
    }
    const agreement = mockExclusiveAgreements.find((a) => a.listingId === listingId);
    if (!agreement) throw new Error("لا يوجد عقد إدراج حصري لهذا الإعلان أصلاً");
    const startDate = new Date().toISOString();
    agreement.startDate = startDate;
    agreement.durationDays = durationDays;
    agreement.endDate = computeEndDate(startDate, durationDays);
    agreement.signedAt = startDate;
    return agreement;
  }

  async signExclusiveAgreement(input: {
    listingId: string;
    sellerId: string;
    durationDays: number;
    commissionPercent: number;
    excludedParties: string[];
  }): Promise<ExclusiveListingAgreement> {
    const startDate = new Date().toISOString();
    const agreement: ExclusiveListingAgreement = {
      id: nextId("agreement"),
      listingId: input.listingId,
      sellerId: input.sellerId,
      durationDays: input.durationDays,
      commissionPercent: input.commissionPercent,
      excludedParties: input.excludedParties,
      startDate,
      endDate: computeEndDate(startDate, input.durationDays),
      signedAt: startDate,
    };
    mockExclusiveAgreements.push(agreement);
    await this.recordAuditEvent({
      actorId: input.sellerId,
      type: "exclusive_agreement_signed",
      metadata: { listingId: input.listingId, durationDays: input.durationDays, commissionPercent: input.commissionPercent },
    });
    return agreement;
  }

  async activateListing(listingId: string): Promise<Listing> {
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing) throw new Error("الإعلان غير موجود");
    const hasAgreement = mockExclusiveAgreements.some((a) => a.listingId === listingId);
    if (!hasAgreement) throw new MissingExclusiveAgreementError();
    // سقف المجاني (10 إعلانات نشطة) — المكتب المميز الفعَّال معفى، ومدير
    // المنصة معفى أيضًا (تلقائيًا يحمل كل مزايا الحساب المميز).
    const premiumOffice = mockOffices.some(
      (o) =>
        o.ownerId === listing.ownerId &&
        o.isPremium &&
        o.premiumUntil &&
        new Date(o.premiumUntil).getTime() >= Date.now()
    );
    const ownerIsAdmin = Boolean(mockProfiles[listing.ownerId]?.isAdmin);
    if (!premiumOffice && !ownerIsAdmin) {
      const activeCount = mockListings.filter(
        (l) => l.ownerId === listing.ownerId && l.status === "active"
      ).length;
      if (activeCount >= FREE_ACTIVE_LISTING_LIMIT) {
        throw new Error(
          `free_listing_limit_reached: الحساب المجاني يسمح بنشر حتى ${FREE_ACTIVE_LISTING_LIMIT} إعلانات نشطة`
        );
      }
    }
    listing.status = "active";
    listing.closedReason = null;
    return listing;
  }

  async getConversation(id: string): Promise<Conversation | null> {
    return mockConversations.find((c) => c.id === id) ?? null;
  }

  async getConversationForDeal(dealId: string): Promise<Conversation | null> {
    return mockConversations.find((c) => c.dealId === dealId) ?? null;
  }

  async getOrCreateConversation(listingId: string, buyerId: string, sellerId: string): Promise<Conversation> {
    const existing = mockConversations.find(
      (c) => c.listingId === listingId && c.buyerId === buyerId && c.sellerId === sellerId
    );
    if (existing) return existing;
    // نسخة المحاكاة من RLS conversations_insert: بائع المحادثة يجب أن يملك
    // الإعلان فعليًا ولا محادثة بين المستخدم ونفسه.
    if (buyerId === sellerId) {
      throw new Error("لا يمكن إنشاء محادثة بين المستخدم ونفسه");
    }
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing || listing.ownerId !== sellerId) {
      throw new Error("بائع المحادثة لا يملك هذا الإعلان");
    }
    const conv: Conversation = {
      id: nextId("conv"),
      listingId,
      buyerId,
      sellerId,
      dealId: null,
      createdAt: new Date().toISOString(),
    };
    mockConversations.push(conv);
    await this.recordAuditEvent({ actorId: buyerId, type: "conversation_started", metadata: { listingId, sellerId } });
    return conv;
  }

  async listMessages(conversationId: string): Promise<Message[]> {
    return (await this.listMessagesPage(conversationId)).messages;
  }

  async listMessagesPage(
    conversationId: string,
    options?: { limit?: number; before?: string | null }
  ): Promise<MessagePage> {
    return paginateMessages(
      mockMessages.filter((m) => m.conversationId === conversationId),
      options?.limit,
      options?.before
    );
  }

  async sendMessage(conversationId: string, senderId: string, body: string): Promise<Message> {
    const scan = scanMessageForCircumvention(body);

    // نسخة المحاكاة من RLS messages_insert_participant: المرسل يجب أن يكون
    // طرفًا في المحادثة فعليًا — كانت المحاكاة تسمح لأي شخص بالكتابة في أي
    // محادثة (الخادم يحرسها لكن الوضع التجريبي أصبح متماثلًا).
    const conv = mockConversations.find((c) => c.id === conversationId);
    if (!conv) throw new Error("المحادثة غير موجودة");
    if (senderId !== conv.buyerId && senderId !== conv.sellerId) {
      throw new Error("لست طرفًا في هذه المحادثة");
    }

    if (scan.shouldBlock) {
      await this.recordAuditEvent({
        actorId: senderId,
        type: "message_blocked",
        metadata: { conversationId, reasons: scan.matches.map((m) => m.reason) },
      });
      throw new CircumventionBlockedError(scan.userFacingMessage ?? "تعذّر إرسال الرسالة.");
    }

    const message: Message = {
      id: nextId("msg"),
      conversationId,
      senderId,
      body,
      createdAt: new Date().toISOString(),
      flaggedForReview: scan.shouldFlagForReview,
    };
    mockMessages.push(message);

    if (scan.shouldFlagForReview) {
      await this.recordAuditEvent({
        actorId: senderId,
        type: "message_flagged",
        metadata: { conversationId, messageId: message.id, reasons: scan.matches.map((m) => m.reason) },
      });
    }

    return message;
  }

  async getDeal(dealId: string): Promise<Deal | null> {
    return mockDeals.find((d) => d.id === dealId) ?? null;
  }

  async findDealForListingAndUser(listingId: string, buyerId: string, sellerId: string): Promise<Deal | null> {
    // البحث من جدول الصفقات مباشرة (لا عبر رابط المحادثة) ليشمل الصفقات
    // اليتيمة — نفس منطق نسخة Supabase.
    return (
      mockDeals
        .filter((d) => d.listingId === listingId && d.buyerId === buyerId && d.sellerId === sellerId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null
    );
  }

  async getOrCreateDealForConversation(
    conversationId: string,
    listingId: string,
    buyerId: string,
    sellerId: string
  ): Promise<Deal> {
    const conv = mockConversations.find((c) => c.id === conversationId);
    if (!conv) throw new Error("المحادثة غير موجودة");

    if (conv.dealId) {
      const existing = mockDeals.find((d) => d.id === conv.dealId);
      if (existing) return existing;
    }

    // إصلاح تكرار الصفقات: أعد استخدام صفقة قائمة (نفس الإعلان/المشتري/البائع)
    // قبل إنشاء صفقة جديدة — كانت كل إعادة فتح للمحادثة تُنشئ صفقة إضافية.
    const known = await this.findDealForListingAndUser(listingId, buyerId, sellerId);
    if (known) {
      conv.dealId = known.id;
      return known;
    }

    // نسخة المحاكاة من fn_guard_deal_insert: لا صفقة بين المستخدم ونفسه، ولا
    // صفقة بائع لا يملك الإعلان (كانت في المحاكاة تُنشأ بلا أي تحقق).
    if (buyerId === sellerId) {
      throw new Error("لا يمكن إنشاء صفقة بين المستخدم ونفسه");
    }
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing || listing.ownerId !== sellerId) {
      throw new Error("البائع لا يملك هذا الإعلان");
    }
    // البرومبت: لا صفقة *جديدة* على إعلان مغلق (بيع/إغلاق إداري/أرشفة). الصفقات
    // القائمة أُعيد استخدامها أعلاه قبل هذا الحارس، فتستمر بلا انقطاع.
    if (listing.status === "closed") {
      throw new Error("listing_closed: لا يمكن بدء صفقة جديدة على إعلان مغلق");
    }

    const deal: Deal = {
      id: nextId("deal"),
      listingId,
      buyerId,
      sellerId,
      stage: "browsing",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (listing.purpose === "rent") {
      // مرحلة 13: لا تواريخ مختلقة — شروط الإيجار يدخلها المستأجر صراحة
      // مع عرضه (setLeaseTerms)، والصفقة تُنشأ بلا تواريخ حتى ذلك الحين.
      deal.dealType = "rent";
      deal.leaseStart = null;
      deal.leaseEnd = null;
      deal.rentMonths = null;
      deal.depositMonths = null;
      deal.noticeDays = null;
    } else {
      deal.dealType = "sale";
      deal.leaseStart = null;
      deal.leaseEnd = null;
    }
    mockDeals.push(deal);
    conv.dealId = deal.id;
    return deal;
  }

  async advanceDealStage(dealId: string, to: DealStage, offerAmount?: number): Promise<Deal> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("الصفقة غير موجودة");
    if (!isValidTransition(deal.stage, to)) {
      throw new InvalidStageTransitionError(deal.stage, to);
    }
    // مرآة fn_guard_deal_stage (message_guard.sql) لفرع رفض العرض: البائع فقط
    // يرفض عرضًا قائمًا، والمشتري فقط يعيد التقديم بعد الرفض.
    if (to === "offer_rejected") {
      if (this.currentUserId !== deal.sellerId) {
        throw new InvalidStageTransitionError(deal.stage, to);
      }
    } else if (deal.stage === "offer_rejected") {
      if (this.currentUserId !== deal.buyerId) {
        throw new InvalidStageTransitionError(deal.stage, to);
      }
    }
    // مرآة fn_guard_deal_type: عرض إيجار بلا شروط كاملة مرفوض خادميًا.
    if (to === "offer_submitted" && deal.dealType === "rent" && !hasCompleteLeaseTerms(deal)) {
      throw new Error("rent_terms_required: أدخل شروط الإيجار (البدء والمدة والتأمين والإشعار) قبل تقديم العرض");
    }
    // نسخة المحاكاة من شرط fn_guard_deal_stage: لا بلوغ "عربون مدفوع" بلا
    // توثيق محامٍ معتمد لمستندات ملكية الإعلان — نفس القيد الذي يفرضه الخادم.
    if (to === "deposit_paid") {
      const verified = mockPropertyVerifications.some(
        (v) => v.listingId === deal.listingId && v.status === "verified"
      );
      if (!verified) {
        throw new Error("لا يمكن دفع العربون قبل اعتماد محامٍ لمستندات الملكية");
      }
      // ورابط الدفع بالمرحلة: لا "عربون مدفوع" بلا مال محفوظ ومحقق فعلًا —
      // بيع: عربون موثّق؛ إيجار: تأمين موثّق بكامله (depositMonths × الشهري)
      // أو مقدم الشهر الأول إن كان التأمين صفرًا (مرآة بوابة الخادم مرحلة 13).
      const verifiedSum = (kind: string) =>
        mockTxns
          .filter(
            (t) =>
              t.dealId === deal.id &&
              t.direction === "in" &&
              !t.isVoid &&
              t.kind === kind &&
              (t.status === "verified" || t.status === "approved_for_release")
          )
          .reduce((sum, t) => sum + t.amount, 0);
      if (deal.dealType === "rent") {
        const monthly = deal.offerAmount ?? 0;
        const required =
          (deal.depositMonths ?? 0) > 0
            ? rentSecurityAmount(monthly, deal.depositMonths)
            : monthly;
        const held =
          (deal.depositMonths ?? 0) > 0
            ? verifiedSum("rent_security_deposit")
            : verifiedSum("rent_advance");
        if (!hasCompleteLeaseTerms(deal) || held < required) {
          throw new Error("deposit_funds_missing: لا يمكن بلوغ هذه المرحلة قبل وصول تأمين الإيجار كاملًا وتوثيقه في حساب الأمانة");
        }
      } else if (verifiedSum("deposit") <= 0) {
        throw new Error("لا يمكن بلوغ دفع العربون قبل وصول عربون وتحقيقه في حساب الأمانة");
      }
    }
    // Mirror fn_guard_deal_stage: contract generation requires the verified deposit,
    // not the full sale price or a seller receipt. The balance is paid after signatures.
    if (to === "contract_generated") {
      const me = mockProfiles[this.currentUserId];
      const isAssignedLawyer = mockLawyerAssignments.some(
        (a) => a.dealId === deal.id && a.lawyerId === this.currentUserId && a.status === "accepted"
      );
      if (this.currentUserId !== deal.sellerId && !isAssignedLawyer && !me?.isAdmin) {
        throw new InvalidStageTransitionError(deal.stage, to);
      }
      const verifiedKindSum = (kind: string) =>
        mockTxns
          .filter(
            (t) =>
              t.dealId === deal.id &&
              t.direction === "in" &&
              t.kind === kind &&
              !t.isVoid &&
              (t.status === "verified" || t.status === "approved_for_release")
          )
          .reduce((sum, t) => sum + t.amount, 0);
      if (deal.dealType === "rent") {
        if (
          (deal.depositMonths ?? 0) > 0 &&
          verifiedKindSum("rent_security_deposit") <
            rentSecurityAmount(deal.offerAmount ?? 0, deal.depositMonths)
        ) {
          throw new Error("rent_security_missing: لا يمكن إنشاء عقد الإيجار قبل التحقق من وصول التأمين كاملًا إلى حساب المنصة");
        }
      } else if (verifiedKindSum("deposit") <= 0) {
        throw new Error("لا يمكن إنشاء العقد قبل التحقق من وصول عربون المشتري إلى حساب المنصة");
      }
    }
    deal.stage = to;
    if (offerAmount !== undefined) deal.offerAmount = offerAmount;
    deal.updatedAt = new Date().toISOString();
    // مرآة trg_update_escrow_status_on_stage (escrow_guard.sql): دفع العربون
    // فما بعد يوقّع الضمان كـ hold تلقائيًا (و disbursed حصري للتوزيع المسجَّل).
    if (deal.escrowStatus !== "disbursed") {
      deal.escrowStatus = to === "deposit_paid" || to === "contract_generated" ? "hold" : "none";
    }
    // degrees of trust: بلوغ "توليد العقد" يرفع درجة ثقة الطرفين تلقائيًا
    // (مرآة trg_trust_on_deal في trust_score.sql).
    if (to === "contract_generated") {
      applyMockTrustScore(deal.buyerId);
      applyMockTrustScore(deal.sellerId);
    }
    // actorId = المستخدم الذي نفَّذ الاستدعاء فعليًا، لا افتراض ثابت أنه
    // المشتري دومًا — وإلا يسجّل سجل الإثبات هوية خاطئة لأي انتقال ينفّذه
    // البائع (قبول عرض مثلاً)، وهذا السجل هو الدليل القانوني المفترض دقّته.
    await this.recordAuditEvent({ actorId: this.currentUserId, type: to, metadata: { dealId, offerAmount } });
    return deal;
  }

  async confirmViewing(dealId: string): Promise<Deal> {
    // مرآة fn_deal_confirm_viewing: البائع وحده، بعد طلب المعاينة (وفي المراحل
    // اللاحقة لختم صفقات قديمة بلا ختم)، وختم واحد لا يُستبدل.
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("viewing_no_deal: الصفقة غير موجودة");
    if (this.currentUserId !== deal.sellerId) {
      throw new Error("viewing_confirm_seller_only: البائع وحده يؤكد حجز المعاينة");
    }
    if (deal.viewingConfirmedAt) return deal;
    if (!["viewing_requested", "offer_submitted", "offer_rejected", "offer_accepted", "deposit_paid", "contract_generated"].includes(deal.stage)) {
      throw new Error("viewing_confirm_stage: لا طلب معاينة قائم لتأكيده");
    }
    deal.viewingConfirmedAt = new Date().toISOString();
    deal.viewingConfirmedBy = this.currentUserId;
    deal.updatedAt = deal.viewingConfirmedAt;
    await this.recordAuditEvent({ actorId: this.currentUserId, type: "viewing_confirmed", metadata: { dealId } });
    return deal;
  }

  async setLeaseTerms(dealId: string, terms: LeaseTerms): Promise<Deal> {
    // مرآة fn_deal_set_lease_terms: المستأجر وحده، قبل تقديم العرض فقط.
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("rent_no_deal: الصفقة غير موجودة");
    if (deal.dealType !== "rent") throw new Error("rent_terms_sale_deal: شروط الإيجار لصفقات الإيجار فقط");
    if (this.currentUserId !== deal.buyerId) throw new Error("rent_terms_wrong_role: المستأجر وحده يحدد شروط إيجاره");
    if (!["browsing", "interested", "viewing_requested", "offer_rejected"].includes(deal.stage)) {
      throw new Error("rent_terms_locked: شروط الإيجار تُحدد مع العرض وتُقفل بعد تقديمه");
    }
    const invalid = validateLeaseTerms(terms, new Date().toISOString().slice(0, 10));
    if (invalid) throw new Error(`${invalid}: شروط إيجار غير صالحة`);
    deal.leaseStart = terms.leaseStart;
    deal.leaseEnd = leaseEndDate(terms.leaseStart, terms.rentMonths);
    deal.rentMonths = terms.rentMonths;
    deal.depositMonths = terms.depositMonths;
    deal.noticeDays = terms.noticeDays;
    deal.updatedAt = new Date().toISOString();
    return deal;
  }

  async recordAuditEvent(event: { actorId: string; type: string; metadata: Record<string, unknown> }): Promise<void> {
    localAuditLog.push({
      id: nextId("audit"),
      actorId: event.actorId,
      type: event.type,
      metadata: event.metadata,
      createdAt: new Date().toISOString(),
    });
  }

  async listAuditEventsForUser(userId: string): Promise<AuditEvent[]> {
    return localAuditLog.filter((e) => e.actorId === userId);
  }

  async listDealEvents(dealId: string): Promise<AuditEvent[]> {
    // وضع المحاكاة لا يعمل على Supabase: deal_events جدول خادمي، فلا سجل هنا.
    // يُشتق العرض المحلي من الجداول القائمة (dealTimeline.deriveDealTimeline).
    void dealId;
    return [];
  }

  async sendDealLateReminders(dealId: string): Promise<{ sent: number }> {
    // لا خادم في وضع المحاكاة — التذكير المتأخر يُحسب عميليًا عبر dealReminders.
    void dealId;
    return { sent: 0 };
  }

  async sendDealPartyReminder(dealId: string, targetUserId: string): Promise<{ sent: boolean; reason?: string }> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) return { sent: false, reason: "deal_not_found" };
    if (deal.stage === "cancelled") return { sent: false, reason: "cancelled" };
    // المُرسل: طرف، أو المحامي المعيَّن، أو مدير/موظف منصة — مطابقًا للـRPC.
    const isPartySender =
      deal.buyerId === this.currentUserId || deal.sellerId === this.currentUserId;
    const isAssignedLawyerSender = mockLawyerAssignments.some(
      (a) =>
        a.dealId === dealId &&
        a.lawyerId === this.currentUserId &&
        (a.status === "pending" || a.status === "accepted")
    );
    const isStaffSender =
      Boolean(mockProfiles[this.currentUserId]?.isAdmin) ||
      [...mockStaffRows.values()].some(
        (m) => m.userId === this.currentUserId && !m.revokedAt
      );
    if (!isPartySender && !isAssignedLawyerSender && !isStaffSender) {
      return { sent: false, reason: "not_allowed" };
    }
    // الهدف: طرف أو المحامي المعيَّن، ولا يكون المُرسل نفسه.
    const isParticipant = targetUserId === deal.buyerId || targetUserId === deal.sellerId;
    const isAssignedLawyerTarget = mockLawyerAssignments.some(
      (a) =>
        a.dealId === dealId &&
        a.lawyerId === targetUserId &&
        (a.status === "pending" || a.status === "accepted")
    );
    if ((!isParticipant && !isAssignedLawyerTarget) || targetUserId === this.currentUserId) {
      return { sent: false, reason: "bad_target" };
    }
    // منع التكرار: تذكير واحد لكل هدف داخل نافذة زمنية.
    const key = `${dealId}:${targetUserId}`;
    const last = mockPartyReminders.get(key) ?? 0;
    const now = Date.now();
    if (now - last < PARTY_REMINDER_COOLDOWN_MS) {
      return { sent: false, reason: "cooldown" };
    }
    mockPartyReminders.set(key, now);
    pushMockNotification({
      userId: targetUserId,
      type: "deal",
      title: "تذكير بمتابعة الصفقة",
      body: "طُلب منك متابعة خطوتك في الصفقة.",
      link: `/deal/${dealId}`,
    });
    return { sent: true };
  }

  async acceptCircumventionAgreement(userId: string): Promise<void> {
    acceptedAgreements.add(userId);
    await this.recordAuditEvent({ actorId: userId, type: "agreement_accepted", metadata: { clauseVersion: "v1" } });
  }

  async hasAcceptedCircumventionAgreement(userId: string): Promise<boolean> {
    return acceptedAgreements.has(userId);
  }

  async reportCircumvention(input: {
    dealId?: string | null;
    conversationId?: string | null;
    reason: string;
  }): Promise<CircumventionFlag> {
    // مرآة fn_guard_flag_insert (circumvention_guard.sql): السبب إلزامي ومقطوع،
    // المبلِّغ = المستخدم الحالي حتمًا (لا قبول لمبلِّغ مرسَل)، والحالة open.
    const reason = input.reason?.trim();
    if (!reason) throw new Error("flags_no_reason: اذكر سبب البلاغ");
    // المُبلَّغ عنه = الطرف المقابل لصاحب البلاغ في المحادثة ثم الصفقة
    // (مرآة fn_guard_flag_insert — admin_actions.sql). خارج الطرفين = بلا.
    let reportedUserId: string | null = null;
    const conv = mockConversations.find((c) => c.id === input.conversationId);
    if (conv) {
      reportedUserId = conv.buyerId !== this.currentUserId ? conv.buyerId : conv.sellerId;
    } else {
      const deal = mockDeals.find((d) => d.id === input.dealId);
      if (deal) {
        reportedUserId = deal.buyerId !== this.currentUserId ? deal.buyerId : deal.sellerId;
      }
    }
    if (reportedUserId === this.currentUserId) reportedUserId = null;
    const flag: CircumventionFlag = {
      id: `flag_${mockCircumventionFlags.length + 1}`,
      dealId: input.dealId ?? null,
      conversationId: input.conversationId ?? null,
      reportedBy: this.currentUserId,
      reportedUserId,
      reason,
      status: "open",
      createdAt: new Date().toISOString(),
    };
    mockCircumventionFlags.unshift(flag);
    return flag;
  }

  async listCircumventionFlags(): Promise<CircumventionFlag[]> {
    // مرآة RLS (flags_select_admin): غير المدير يرى قائمة فارغة (لا استثناء).
    if (!mockProfiles[this.currentUserId]?.isAdmin) return [];
    return [...mockCircumventionFlags].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async pendingApprovalCounts(): Promise<PendingApprovalCounts> {
    // مرآة نفس الفلاتر التي تعتمد عليها لوحة الإدارة، في وضع المحاكاة. الأرقام
    // كلها صفر عادةً (لا محاكاة للطوابير) وهذا مقصود: العدّاد يجب ألا يوهم
    // بوجود طلبات في وضع العرض.
    const isAdmin = Boolean(mockProfiles[this.currentUserId]?.isAdmin);
    if (!isAdmin) {
      return {
        lawyerVerifications: 0,
        officeRegistrations: 0,
        premiumRequests: 0,
        openFlags: 0,
        cancellationContested: 0,
        total: 0,
      };
    }
    const lawyerVerifications = mockLawyerVerifications.filter((v) => v.status === "pending").length;
    const officeRegistrations = mockOfficeRegistrations.filter((r) => r.status === "pending").length;
    const premiumRequests = mockPremiumRequests.filter((r) => r.status === "pending").length;
    const openFlags = mockCircumventionFlags.filter(
      (f) => f.status === "open" || f.status === "reviewing"
    ).length;
    const cancellationContested = 0;
    return {
      lawyerVerifications,
      officeRegistrations,
      premiumRequests,
      openFlags,
      cancellationContested,
      total:
        lawyerVerifications +
        officeRegistrations +
        premiumRequests +
        openFlags +
        cancellationContested,
    };
  }

  async decideCircumventionFlag(flagId: string, decision: "confirmed" | "dismissed"): Promise<CircumventionFlag> {
    // مرآة fn_guard_flag_update: القرار إداري فقط، الحقول الثابتة لا تتغير،
    // والانتقال open/reviewing → confirmed/dismissed فقط، ودائم (لا رجعة).
    const flag = mockCircumventionFlags.find((f) => f.id === flagId);
    if (!flag) throw new Error("البلاغ غير موجود");
    if (!mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error("flags_admin_only: قصر القرار على الإدارة");
    }
    if (flag.status !== "open" && flag.status !== "reviewing") {
      throw new Error(`flags_invalid_transition: لا يمكن تغيير بلاغ ${flag.status}`);
    }
    const updated: CircumventionFlag = { ...flag, status: decision };
    mockCircumventionFlags[mockCircumventionFlags.indexOf(flag)] = updated;
    return updated;
  }

  async listReportedAccounts(): Promise<ReportedAccount[]> {
    // مرآة fn_reported_accounts (RPC خادمي يتحقق من is_admin) + التجميع حسب
    // reported_user_id مع إحصاءات الحالات.
    this.requireAdmin("قراءة تجميع المبلّغ عنهم مقصورة على إدارة المنصة");
    const groups = new Map<string, CircumventionFlag[]>();
    for (const f of mockCircumventionFlags) {
      if (!f.reportedUserId) continue;
      const g = groups.get(f.reportedUserId) ?? [];
      g.push(f);
      groups.set(f.reportedUserId, g);
    }
    return [...groups.entries()]
      .map(([accountId, flags]) => {
        const sorted = [...flags].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
          accountId,
          flagsTotal: flags.length,
          flagsOpen: flags.filter((f) => f.status === "open" || f.status === "reviewing").length,
          flagsConfirmed: flags.filter((f) => f.status === "confirmed").length,
          flagsDismissed: flags.filter((f) => f.status === "dismissed").length,
          lastReportedAt: sorted[0]?.createdAt ?? null,
          sampleReasons: [...new Set(flags.map((f) => f.reason))].slice(0, 3),
        };
      })
      .sort((a, b) => b.flagsTotal - a.flagsTotal || (b.lastReportedAt ?? "").localeCompare(a.lastReportedAt ?? ""));
  }

  private requireAdmin(actorLabel = "تتطلب صلاحية إدارة المنصة"): void {
    if (!mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error(`moderation_admin_locked: ${actorLabel}`);
    }
  }

  async sendAdminWarning(targetUserId: string, message: string): Promise<void> {
    // مرآة fn_admin_send_warning: تحذير رسمي يصل لمركز الإشعارات.
    this.requireAdmin();
    const target = mockProfiles[targetUserId];
    if (!target) throw new Error("target_not_found");
    const body = message?.trim();
    if (!body) throw new Error("أدخل نص التحذير");
    pushMockNotification({
      userId: targetUserId,
      type: "admin",
      title: "تحذير من إدارة المنصة",
      body,
    } as const);
  }

  async setTrustScore(targetUserId: string, score: number): Promise<Profile> {
    // مرآة fn_admin_set_trust: قَسْر 0..100 وإشعار للمستخدم.
    this.requireAdmin();
    const target = mockProfiles[targetUserId];
    if (!target) throw new Error("target_not_found");
    if (!Number.isFinite(score)) throw new Error("trust_score_invalid");
    const clamped = Math.min(100, Math.max(0, Math.round(score)));
    mockProfiles[targetUserId] = { ...target, trustScore: clamped, trustScoreOverride: clamped };
    pushMockNotification({
      userId: targetUserId,
      type: "admin",
      title: "تحديث درجة الثقة",
      body: `عدّلت إدارة المنصة درجة الثقة في حسابك إلى ${clamped}/100.`,
    } as const);
    return mockProfiles[targetUserId];
  }

  async clearTrustOverride(targetUserId: string): Promise<Profile> {
    // مرآة fn_admin_clear_trust_override: عودة صريحة للدرجة المشتقة.
    this.requireAdmin();
    const target = mockProfiles[targetUserId];
    if (!target) throw new Error("target_not_found");
    mockProfiles[targetUserId] = { ...target, trustScoreOverride: null };
    applyMockTrustScore(targetUserId);
    return mockProfiles[targetUserId];
  }

  async setBrokerLicense(targetUserId: string, licensed: boolean): Promise<Profile> {
    // مرآة fn_admin_set_broker.
    this.requireAdmin();
    const target = mockProfiles[targetUserId];
    if (!target) throw new Error("target_not_found");
    mockProfiles[targetUserId] = { ...target, isLicensedBroker: licensed };
    pushMockNotification({
      userId: targetUserId,
      type: "admin",
      title: licensed ? "تم تفعيل رخصة الوساطة" : "انتهى اعتماد رخصة الوساطة",
      body: licensed
        ? "اعتمدت إدارة المنصة رخصة الوساطة في حسابك وأصبحت وسيطًا موثّقًا."
        : "سحبت إدارة المنصة اعتماد رخصة الوساطة من حسابك. تواصل معنا لمراجعة القرار.",
    } as const);
    return mockProfiles[targetUserId];
  }

  async revokeLawyer(targetUserId: string): Promise<Profile> {
    // مرآة fn_admin_revoke_lawyer: سحب صفة المحامي فقط (لا تمنحها إلا الشاشة).
    this.requireAdmin();
    const target = mockProfiles[targetUserId];
    if (!target) throw new Error("target_not_found");
    mockProfiles[targetUserId] = { ...target, isLawyer: false };
    pushMockNotification({
      userId: targetUserId,
      type: "admin",
      title: "سحب صفة المحامي الموثق",
      body: "سحبت إدارة المنصة صفة المحامي الموثق من حسابك مؤقتًا. تواصل معنا لمراجعة القرار.",
    } as const);
    return mockProfiles[targetUserId];
  }

  async adminCloseListing(listingId: string, reason = ""): Promise<Listing> {
    // مرآة fn_admin_close_listing: إغلاق إعلان محدد دون حظر صاحبه.
    this.requireAdmin();
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing) throw new Error("الإعلان غير موجود");
    if (listing.status === "closed") throw new Error("الإغلاق الإداري متاح فقط لإعلان غير مغلق");
    listing.status = "closed";
    listing.closedReason = "admin";
    pushMockNotification({
      userId: listing.ownerId,
      type: "admin",
      title: "أُغلق إعلانك",
      body: `أغلقت إدارة المنصة إعلان "${listing.title}"${reason.trim() ? ` (${reason.trim()}).` : "."}`,
    } as const);
    return listing;
  }

  async markListingSold(listingId: string, note: string): Promise<Listing> {
    // مرآة fn_mark_listing_sold: محجوز بعقد + صرف موثّق + تأكيد إداري.
    this.requireAdmin();
    if (!note.trim()) throw new Error("sold_confirmation_required: يلزم تأكيد تنفيذ الصرف");
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing) throw new Error("الإعلان غير موجود");
    if (listing.status === "closed" && listing.closedReason === "sold") return listing;
    if (listing.status !== "under_offer") {
      throw new Error("listing_not_reserved: وسم المباع متاح فقط لإعلان محجوز بعقد صفقة");
    }
    const disbursed = mockDeals.some(
      (d) => d.listingId === listingId && d.escrowStatus === "disbursed"
    );
    if (!disbursed) {
      throw new Error("listing_no_disbursement: لا صرف موثّق لهذا الإعلان بعد");
    }
    listing.status = "closed";
    listing.closedReason = "sold";
    pushMockNotification({
      userId: listing.ownerId,
      type: "admin",
      title: "تم بيع إعلانك عبر المنصة",
      body: `وُسم إعلان "${listing.title}" كمباع بعد تأكيد تنفيذ الصرف. ${note.trim()}`,
    } as const);
    return listing;
  }

  async adminRestoreListing(listingId: string): Promise<Listing> {
    // مرآة fn_admin_restore_listing: لا استعادة لإعلان بيع فعلاً عبر المنصة.
    this.requireAdmin();
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing) throw new Error("الإعلان غير موجود");
    if (listing.status !== "closed") throw new Error("الإعلان ليس مغلقًا");
    if (listing.closedReason === "sold") throw new Error("لا يمكن استعادة إعلان بيع عبر المنصة");
    listing.status = "active";
    listing.closedReason = null;
    pushMockNotification({
      userId: listing.ownerId,
      type: "admin",
      title: "أُعيد إعلانك للنشر",
      body: `أعادت إدارة المنصة إعلان "${listing.title}" للنشر.`,
    } as const);
    return listing;
  }

  async adminDeleteListing(listingId: string): Promise<"deleted" | "archived"> {
    // مرآة fn_admin_delete_listing: حذف آمن — تُؤرشف الإعلانات المرتبطة بصفقات/
    // مستندات بدل حذفها نهائيًا (فلا تُتلف المعاملات أو المستندات).
    this.requireAdmin();
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing) throw new Error("الإعلان غير موجود");
    if (this.listingHasDependents(listingId)) {
      listing.status = "closed";
      listing.closedReason = listing.closedReason === "sold" ? "sold" : "admin";
      return "archived";
    }
    const idx = mockListings.findIndex((l) => l.id === listingId);
    if (idx >= 0) mockListings.splice(idx, 1);
    return "deleted";
  }

  private listingHasDependents(listingId: string): boolean {
    return mockDeals.some((d) => d.listingId === listingId);
  }

  async setOfficeHidden(officeId: string, hidden: boolean): Promise<Office> {
    // مرآة fn_admin_set_office_hidden.
    this.requireAdmin();
    const office = mockOffices.find((o) => o.id === officeId);
    if (!office) throw new Error("المكتب غير موجود");
    office.isHidden = hidden;
    pushMockNotification({
      userId: office.ownerId,
      type: "admin",
      title: hidden ? "أُخفي مكتبك مؤقتًا" : "عاد مكتبك للظهور",
      body: hidden
        ? "أخفت إدارة المنصة مكتبك عن العرض العام مؤقتًا. تواصل معنا لمراجعة القرار."
        : "أُعيد مكتبك للظهور في الدليل والمنصة.",
    } as const);
    return office;
  }

  async listLawyers(): Promise<Profile[]> {
    // المميز أولًا (الاشتراك الفاعل الآن)، ثم الأبعد انتهاءً — مرآة أولوية
    // الترتيب في دليل المحامين لقائمة التعيين.
    const now = Date.now();
    return Object.values(mockProfiles)
      .filter((p) => p.isLawyer)
      .sort((a, b) => {
        const activeA = a.isPremium && a.premiumUntil && new Date(a.premiumUntil).getTime() > now ? 1 : 0;
        const activeB = b.isPremium && b.premiumUntil && new Date(b.premiumUntil).getTime() > now ? 1 : 0;
        if (activeA !== activeB) return activeB - activeA;
        const ua = activeA ? new Date(a.premiumUntil!).getTime() : 0;
        const ub = activeB ? new Date(b.premiumUntil!).getTime() : 0;
        if (ua !== ub) return ub - ua;
        return (a.fullName || "").localeCompare(b.fullName || "", "ar");
      });
  }

  async getPlatformFees(): Promise<PlatformFees> {
    // المحاكاة لا تصل إلى جدول الإعداد، فتستخدم القيم الاحتياطية (نفس قيم الترحيل).
    return { ...PLATFORM_FEES_FALLBACK };
  }

  async assignLawyer(dealId: string, lawyerId: string, feePercent: number): Promise<LawyerAssignment> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("الصفقة غير موجودة");
    // نسخة المحاكاة من fn_guard_lawyer_assignment: التعيين مشروع فقط عند مرحلة
    // قبول العرض تحديدًا، ولطرفي الصفقة فقط — لا لأي زائر (كانت المحاكاة تسمح
    // لأي شخص بتعيين محامٍ لأي صفقة وأي مرحلة).
    if (deal.stage !== "offer_accepted") {
      throw new Error("تعيين المحامي يصح فقط بعد قبول العرض");
    }
    if (this.currentUserId !== deal.buyerId && this.currentUserId !== deal.sellerId) {
      throw new Error("لا يمكن تعيين محامٍ لصفقة لست طرفًا فيها");
    }
    if (!Number.isFinite(feePercent) || feePercent < 0) {
      throw new Error("نسبة أتعاب المحامي يجب ألا تكون سالبة");
    }
    // نسخة المحاكاة من fn_guard_lawyer_fee_cap: سقف المنصة، لا 100%.
    if (feePercent > PLATFORM_FEES_FALLBACK.lawyerFeeCapPercent) {
      throw new Error(
        `أتعاب المحامي لا تتجاوز ${PLATFORM_FEES_FALLBACK.lawyerFeeCapPercent}% من ثمن الصفقة`
      );
    }
    const agreement = mockExclusiveAgreements.find((a) => a.listingId === deal.listingId);
    if (agreement && agreement.commissionPercent + feePercent > 100) {
      throw new Error("مجموع عمولة المنصة وأتعاب المحامي لا يمكن أن يتجاوز 100%");
    }
    // مرآة fn_guard_lawyer_assignment + فهرس uq_lawyer_assignment_active: لا يجوز
    // تعيين نشط (pending/accepted) ثانٍ لنفس الصفقة، بينما صف الرفض أو المنتهي
    // يحرّر الصفقة لإعادة التعيين لمحامٍ آخر.
    const existing = mockLawyerAssignments.find(
      (a) => a.dealId === dealId && (a.status === "pending" || a.status === "accepted")
    );
    if (existing) throw new Error("يوجد محامٍ مُعيَّن بالفعل لهذه الصفقة");
    const assignment: LawyerAssignment = {
      id: nextId("lawyer_assignment"),
      dealId,
      lawyerId,
      feePercent,
      assignedAt: new Date().toISOString(),
      status: "pending",
      expiresAt: new Date(
        Date.now() + PLATFORM_FEES_FALLBACK.assignmentExpiryHours * 3600_000
      ).toISOString(),
      respondedAt: null,
    };
    mockLawyerAssignments.push(assignment);
    return assignment;
  }

  async getLawyerAssignment(dealId: string): Promise<LawyerAssignment | null> {
    // أحدث تعيين للصفقة (بعد إعادة التعيين تُرجع الصف الجديد؛ بعد رفض دون
    // تعيين آخر تُرجع صف الرفض — الشاشة تعرف معالجته).
    const matches = mockLawyerAssignments.filter((a) => a.dealId === dealId);
    return matches.length > 0 ? matches[matches.length - 1] : null;
  }

  async listDealsAssignedToLawyer(lawyerId: string): Promise<Deal[]> {
    const dealIds = new Set(
      mockLawyerAssignments
        .filter((a) => a.lawyerId === lawyerId && a.status === "accepted")
        .map((a) => a.dealId)
    );
    return mockDeals.filter((d) => dealIds.has(d.id));
  }

  async listPendingLawyerAssignments(lawyerId: string): Promise<LawyerAssignment[]> {
    return mockLawyerAssignments.filter((a) => a.lawyerId === lawyerId && a.status === "pending");
  }

  async respondToLawyerAssignment(assignmentId: string, decision: "accepted" | "rejected"): Promise<LawyerAssignment> {
    // مرآة fn_guard_lawyer_assignment_response: الرد حصري للمحامي المُعيَّن،
    // ومن حالة pending فقط (الحالات الأخرى نهائية) — والرفض يحرر الصفقة.
    const assignment = mockLawyerAssignments.find((a) => a.id === assignmentId);
    if (!assignment) throw new Error("طلب التعيين غير موجود");
    if (assignment.lawyerId !== this.currentUserId) {
      throw new Error("لا يمكنك الرد على هذا الطلب — أنت لست المحامي المُعيَّن له");
    }
    if (assignment.status !== "pending") {
      throw new Error("سبقت معالجة هذا الطلب");
    }
    assignment.status = decision;
    assignment.respondedAt = new Date().toISOString();
    await this.recordAuditEvent({
      actorId: this.currentUserId,
      type: decision === "accepted" ? "lawyer_assignment_accepted" : "lawyer_assignment_rejected",
      metadata: { assignmentId, dealId: assignment.dealId },
    });
    return assignment;
  }

  async listDealsForUser(userId: string): Promise<Deal[]> {
    // البرومبت: لا تُحذف صفقة المستخدم القائمة لمجرد إغلاق الإعلان — تبقى لتستمر
    // خطواتها وحقوق أطرافها. المنع يكون على *إنشاء* صفقة جديدة لإعلان مغلق
    // (انظر getOrCreateDealForConversation)، لا على إخفاء الصفقة القائمة.
    return mockDeals.filter((d) => d.buyerId === userId || d.sellerId === userId);
  }

  async getEscrowDisbursement(dealId: string): Promise<EscrowDisbursement | null> {
    return mockEscrowDisbursements.find((e) => e.dealId === dealId) ?? null;
  }

  async payoutEscrow(dealId: string): Promise<EscrowDisbursement> {
    // مرآة fn_guard_escrow_disbursement_insert (escrow_guard.sql): التوزيع فقط
    // بعد توليد العقد + وجود مبلغ عرض + الفاعل البائع/المدير + مرة واحدة فقط،
    // والأرقام تُحسب هنا من البيانات نفسها لا من المتصل.
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("الصفقة غير موجودة");
    if (deal.stage !== "contract_generated") {
      throw new Error("escrow_stage_locked: التوزيع متاح فقط بعد توليد العقد");
    }
    if (!deal.offerAmount || deal.offerAmount <= 0) {
      throw new Error("escrow_no_amount: لا يوجد مبلغ عرض للصفقة");
    }
    if (deal.escrowStatus === "disbursed") {
      throw new Error("escrow_already_disbursed: هذه الصفقة وُزِّعت من قبل مرة واحدة");
    }
    const profile = mockProfiles[this.currentUserId];
    const services = await this.myStaffServices();
    if (!profile?.isAdmin && !services.includes("financial")) {
      throw new Error("escrow_wrong_role: إعداد توزيع المستحقات متاح لموظف المالية أو مدير المنصة فقط");
    }
    if (mockEscrowDisbursements.some((e) => e.dealId === dealId)) {
      throw new Error("توزيع هذه الصفقة سبق تسجيله (لا توزيع مرتين)");
    }
    const lawyer = mockLawyerAssignments.filter((a) => a.dealId === dealId && a.status === "accepted").pop() ?? null;
    const hasSignature = (role: "buyer" | "seller" | "lawyer", signerId: string) =>
      mockContractSignatures.some((s) => s.dealId === dealId && s.role === role && s.signerId === signerId);
    if (
      !hasSignature("buyer", deal.buyerId) ||
      !hasSignature("seller", deal.sellerId) ||
      (lawyer != null && !hasSignature("lawyer", lawyer.lawyerId))
    ) {
      throw new Error("contract_signatures_incomplete: يجب اكتمال توقيعات المشتري والبائع والمحامي المعيّن قبل إعداد التوزيع");
    }
    // بوابة الشهود (مرآة migration witness_signatures_before_payout): لا صرف
    // قبل توقيع شاهدين متمايزين حاضرَين اجتماع التحقق — نص بند الشهود في
    // العقد (بيعًا وإيجارًا). التوقيع وحده بلا حضور، أو الحضور بلا توقيع،
    // أو شاهد واحد مكرر برقم الهوية نفسه: كلها لا تفتح الصرف.
    const finalHash = mockFinalContractHash(dealId);
    if (finalHash === undefined) {
      throw new Error(
        "contract_hash_mismatch: يجب أن يوقّع المشتري والبائع والمحامي المقبول على بصمة العقد النهائي نفسها قبل الصرف",
      );
    }
    const eligibleWitnesses = mockWitnessRows.filter(
      (w) =>
        w.dealId === dealId &&
        (w.status === "signed" || w.status === "verified") &&
        !!w.signaturePath &&
        !!w.signatureContentHash &&
        w.presentAtMeeting === true &&
        (w.contractHash ?? null) === finalHash &&
        !mockWitnessExcluded(dealId, w.idNumber, w.verifiedBy, this.currentUserId),
    );
    const signedPresentWitnessIds = new Set(eligibleWitnesses.map((w) => w.idNumber.trim().toLowerCase()));
    const signedPresentWitnessPaths = new Set(eligibleWitnesses.map((w) => w.signaturePath));
    const signedPresentWitnessContents = new Set(eligibleWitnesses.map((w) => w.signatureContentHash));
    if (signedPresentWitnessIds.size < 2 || signedPresentWitnessPaths.size < 2 || signedPresentWitnessContents.size < 2) {
      throw new Error(
        "witness_signatures_incomplete: لا يُصرف المبلغ قبل اكتمال توقيع شاهدين حضرا اجتماع التحقق",
      );
    }
    if (deal.disputeReason && !deal.disputeResolvedAt) {
      throw new Error("escrow_disputed: لا يمكن إعداد التوزيع أثناء وجود نزاع");
    }
    // مرآة مطابقة الأموال (Reconciliation): لا توزيع قبل وصول مال المشتري وتوثيقه.
    const disbursementCurrency = mockListings.find((l) => l.id === deal.listingId)?.currency ?? "";
    const heldInbound = mockTxns
      .filter(
        (t) =>
          t.dealId === dealId &&
          t.direction === "in" &&
          !t.isVoid &&
          (t.status === "verified" || t.status === "approved_for_release") &&
          (disbursementCurrency === "" || t.currency === disbursementCurrency),
      )
      .reduce((s, t) => s + t.amount, 0);
    // المطلوب احتجازه: بيع = كامل الثمن؛ إيجار = التأمين + الشهر الأول.
    const requiredHeld =
      deal.dealType === "rent"
        ? rentRequiredHeld(deal.offerAmount, deal.depositMonths)
        : deal.offerAmount;
    if (heldInbound < requiredHeld) {
      throw new Error(
        `escrow_unmatched_funds: المحفوظ ${heldInbound} أقل من المطلوب ${requiredHeld} (يجب وصول مال المشتري وتوثيقه قبل التوزيع)`,
      );
    }
    // مرآة escrow_surplus: المال المحفوظ لا يجوز أن يتجاوز المطلوب.
    if (heldInbound > requiredHeld) {
      throw new Error(
        `escrow_surplus: المحفوظ ${heldInbound} يتجاوز المطلوب ${requiredHeld} (استردَّ الفائض قبل التوزيع)`,
      );
    }
    const agreement = mockExclusiveAgreements.find((a) => a.listingId === deal.listingId);
    if (!agreement) {
      throw new Error("escrow_no_agreement: لا عقد إدراج حصري لهذا الإعلان (العمولة غير محددة)");
    }
    // فصل موثّق/منشئ (20261223، خطأ 9): موثّق أموال الصفقة الواردة
    // المحتسبة (بعملة الإعلان، نفس مجموعة موثّقي SR-01) لا ينشئ
    // توزيع صرفها — المنع عند الإنشاء أيضًا لا التنفيذ فقط، بلا استثناء
    // للمدير إن كان هو الموثّق.
    const creatorDealCurrency = mockListings.find((l) => l.id === deal.listingId)?.currency;
    if (
      mockTxns.some(
        (t) =>
          t.dealId === dealId &&
          t.direction === "in" &&
          !t.isVoid &&
          (t.status === "verified" || t.status === "approved_for_release") &&
          t.currency === creatorDealCurrency &&
          t.verifiedBy === this.currentUserId,
      )
    ) {
      throw new Error(
        "payout_verifier_creator_separation: separation of duties — the financial verifier who verified this deal's inbound funds cannot create its payout distribution; a different financial operator must create and execute it",
      );
    }
    // مرآة escrow_guard: الأتعاب من التعيين المقبول النشط حاليًا (الأحدث)؛
    // صفوف الرفض/المحامين السابقين لا تُحتسب.
    const split =
      deal.dealType === "rent"
        ? splitRentEscrowDisbursement({
            monthlyRent: deal.offerAmount,
            depositMonths: deal.depositMonths ?? 0,
            commissionPercent: agreement.commissionPercent,
            lawyerFeePercent: lawyer?.feePercent ?? 0,
          })
        : splitEscrowDisbursement({
            salePrice: deal.offerAmount,
            commissionPercent: agreement.commissionPercent,
            lawyerFeePercent: lawyer?.feePercent ?? 0,
          });
    const now = new Date().toISOString();
    const disbursement: EscrowDisbursement = {
      id: nextId("escrow"),
      dealId,
      salePrice: split.salePrice,
      commissionPercent: agreement.commissionPercent,
      commissionAmount: split.commissionAmount,
      lawyerFeePercent: lawyer?.feePercent ?? 0,
      lawyerFeeAmount: split.lawyerFeeAmount,
      sellerNetAmount: split.sellerNetAmount,
      disbursedAt: null,
      createdAt: now,
    };
    mockEscrowDisbursements.push(disbursement);
    // إنشاء سجل التوزيع لا يعني أن التحويل البنكي تم؛ تبقى الحالة hold
    // حتى يرفع المشغّل إيصالات التحويل ويؤكد كل مستفيد الاستلام.
    return disbursement;
  }

  async listPayoutReceipts(dealId: string): Promise<EscrowPayoutReceipt[]> {
    return mockPayoutReceipts.filter((r) => r.dealId === dealId);
  }

  async markPayoutSent(dealId: string, payee: PayoutPayee, proofPath: string, note?: string | null, transfer?: PayoutTransferConfirmation): Promise<void> {
    // مرآة fn_payout_mark_sent: المشغّل فقط، بعد contract_generated، مع إثبات،
    // والمبلغ يُحسب من البيانات (توزيع سابق أو صيغة القسمة) لا من المتصل.
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("payout_deal_not_found: deal does not exist");
    if (payee !== "seller" && payee !== "lawyer") {
      throw new Error("payout_bad_payee: payee must be seller or lawyer");
    }
    if (!proofPath || !proofPath.trim()) {
      throw new Error("payout_proof_required: attach the outgoing transfer proof");
    }
    const services = await this.myStaffServices();
    if (mockProfiles[this.currentUserId]?.isAdmin !== true && !services.includes("financial")) {
      throw new Error("payout_staff_only: only designated financial staff may record an outgoing transfer");
    }
    // SR-01 فصل واجبات (20261214): موثّق أموال المشتري الواردة لا يعلّم
    // الصرف «مُرسل» بنفسه — لا استثناء للمدير؛ المنفّذ شخص مالي آخر.
    // مرآة fn_deal_inbound_verifier: بعملة إعلان الصفقة فقط (نفس مجموعة
    // مطابقة الأموال) — دفعة موثّقة بعملة خاطئة/قديمة لا تحجب موثّقها.
    const dealCurrency = mockListings.find((l) => l.id === deal.listingId)?.currency;
    if (
      mockTxns.some(
        (t) =>
          t.dealId === dealId &&
          t.direction === "in" &&
          !t.isVoid &&
          (t.status === "verified" || t.status === "approved_for_release") &&
          t.currency === dealCurrency &&
          t.verifiedBy === this.currentUserId,
      )
    ) {
      throw new Error(
        "payout_verifier_executor_separation: separation of duties — the financial verifier who verified this deal's inbound funds cannot record its payout as sent; a different financial operator must execute it",
      );
    }
    if (deal.stage !== "contract_generated") {
      throw new Error(`payout_stage_locked: outgoing transfers are only recorded after contract_generated`);
    }
    if (deal.disputeReason && !deal.disputeResolvedAt) {
      throw new Error("payout_disputed: outgoing transfers are frozen while the deal is disputed");
    }
    if (payee === "lawyer" && !mockLawyerAssignments.some((a) => a.dealId === dealId && a.status === "accepted")) {
      throw new Error(`payout_no_lawyer: no accepted lawyer assigned to deal ${dealId}`);
    }
    if (deal.escrowStatus === "disbursed") {
      throw new Error("payout_already_completed: all required recipients have confirmed receipt");
    }
    const hasSignature = (role: "buyer" | "seller" | "lawyer", signerId: string) =>
      mockContractSignatures.some((s) => s.dealId === dealId && s.role === role && s.signerId === signerId);
    const acceptedLawyer = mockLawyerAssignments.filter((a) => a.dealId === dealId && a.status === "accepted").pop() ?? null;
    if (
      !hasSignature("buyer", deal.buyerId) ||
      !hasSignature("seller", deal.sellerId) ||
      (acceptedLawyer != null && !hasSignature("lawyer", acceptedLawyer.lawyerId))
    ) {
      throw new Error("contract_signatures_incomplete: all required contract signatures are needed before payout");
    }
    const dist = mockEscrowDisbursements.find((e) => e.dealId === dealId);
    if (!dist) {
      throw new Error("payout_distribution_required: create the server-calculated distribution before recording a bank transfer");
    }
    const amount = payee === "seller" ? dist.sellerNetAmount : dist.lawyerFeeAmount;
    if (amount == null || amount <= 0) {
      throw new Error("payout_amount_invalid: no positive amount is due to this payee");
    }
    const currency = mockListings.find((l) => l.id === deal.listingId)?.currency ?? "";
    const heldInbound = mockTxns
      .filter((t) =>
        t.dealId === dealId &&
        t.direction === "in" &&
        !t.isVoid &&
        (t.status === "verified" || t.status === "approved_for_release") &&
        (currency === "" || t.currency === currency)
      )
      .reduce((sum, t) => sum + t.amount, 0);
    if (heldInbound !== dist.salePrice) {
      throw new Error("payout_funds_mismatch: verified inbound funds must exactly match the distribution sale price");
    }
    // SR-01: مرجع بنكي إلزامي (≥4 بعد التطبيع) غير مكرر بين الإيصالات الحية،
    // والمبلغ/العملة المؤكدة يجب أن يطابقا المحسوب خادميًا تمامًا.
    const bankReference = transfer?.bankReference?.trim() ?? "";
    const normalizedRef = normalizeBankReference(bankReference);
    if (!normalizedRef) {
      throw new Error("payout_bank_reference_required: a bank transfer reference of at least 4 characters is required");
    }
    if (transfer?.amountConfirmed == null || !Number.isFinite(transfer.amountConfirmed) || transfer.amountConfirmed !== amount) {
      throw new Error("payout_amount_mismatch: the confirmed transferred amount must match the calculated share");
    }
    const confirmedCurrency = transfer?.currency?.trim().toUpperCase() ?? "";
    if (!confirmedCurrency || (currency !== "" && confirmedCurrency !== currency.toUpperCase())) {
      throw new Error("payout_currency_mismatch: the confirmed transfer currency must match the deal currency");
    }
    if (
      mockPayoutReceipts.some(
        (r) => !(r.dealId === dealId && r.payee === payee) && normalizeBankReference(r.bankReference) === normalizedRef,
      )
    ) {
      throw new Error("payout_bank_reference_duplicate: this bank reference is already recorded for another payout");
    }
    const existing = mockPayoutReceipts.find((r) => r.dealId === dealId && r.payee === payee);
    if (existing?.receivedAt && existing.receivedVersion === existing.version) {
      throw new Error("payout_already_received: a confirmed payout cannot be recorded again");
    }
    const now = new Date().toISOString();
    if (existing) {
      // استبدال الإيصال = إصدار جديد: أرشِف الإصدار السابق بإقراره، ثم ارفع
      // الإصدار وصفّر الإقرار كي لا يُحتسب إقرار القديم على الإيصال الجديد.
      mockPayoutReceiptHistory.push({
        dealId: existing.dealId,
        payee: existing.payee,
        version: existing.version,
        amount: existing.amount,
        proofPath: existing.proofPath,
        note: existing.note,
        bankReference: existing.bankReference,
        sentAt: existing.sentAt,
        sentBy: existing.sentBy,
        receivedAt: existing.receivedAt,
        receivedBy: existing.receivedBy,
        ackText: existing.ackText,
        disputedAt: existing.disputedAt,
        disputedBy: existing.disputedBy,
        disputeReason: existing.disputeReason,
        ackRemindedAt: existing.ackRemindedAt,
        ackEscalatedAt: existing.ackEscalatedAt,
        archivedAt: now,
      });
      existing.amount = amount;
      existing.proofPath = proofPath.trim();
      existing.note = note?.trim() || null;
      existing.bankReference = bankReference;
      existing.sentAt = now;
      existing.sentBy = this.currentUserId;
      existing.version += 1;
      existing.receivedAt = null;
      existing.receivedBy = null;
      existing.receivedVersion = null;
      // إصدار جديد يُبطل إقرارًا ونزاعًا وتذكيرًا قدامى (SR-01).
      existing.ackText = null;
      existing.disputedAt = null;
      existing.disputedBy = null;
      existing.disputeReason = null;
      existing.ackRemindedAt = null;
      existing.ackEscalatedAt = null;
      existing.updatedAt = now;
      return;
    }
    mockPayoutReceipts.push({
      dealId,
      payee,
      amount,
      proofPath: proofPath.trim(),
      note: note?.trim() || null,
      bankReference,
      sentAt: now,
      sentBy: this.currentUserId,
      version: 1,
      receivedAt: null,
      receivedBy: null,
      receivedVersion: null,
      ackText: null,
      disputedAt: null,
      disputedBy: null,
      disputeReason: null,
      ackRemindedAt: null,
      ackEscalatedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  async storePayoutProof(dealId: string, payee: PayoutPayee, base64: string, note?: string | null, _mime = "image/jpeg", transfer?: PayoutTransferConfirmation): Promise<void> {
    const path = `mock-payout-proofs/${dealId}-${payee}.jpg`;
    void base64;
    await this.markPayoutSent(dealId, payee, path, note, transfer);
  }

  async confirmPayoutReceipt(dealId: string, payee: PayoutPayee, ackText: string): Promise<void> {
    const row = mockPayoutReceipts.find((r) => r.dealId === dealId && r.payee === payee);
    if (!row || !row.sentAt || !row.proofPath) {
      throw new Error("payout_not_sent: the operator must record a proven transfer before receipt can be confirmed");
    }
    if (!mockEscrowDisbursements.some((d) => d.dealId === dealId)) {
      throw new Error("payout_distribution_required: the server-calculated distribution must exist before receipt can be confirmed");
    }
    if (row.receivedAt && row.receivedVersion === row.version) {
      throw new Error("payout_already_received: receipt already confirmed for this version");
    }
    const isPayee =
      payee === "seller"
        ? mockDeals.find((d) => d.id === dealId)?.sellerId === this.currentUserId
        : mockLawyerAssignments.some(
            (a) => a.dealId === dealId && a.lawyerId === this.currentUserId && a.status === "accepted",
          );
    if (!isPayee) {
      throw new Error("payout_wrong_payee: only the payee may confirm receipt");
    }
    // SR-01: نص الإقرار المعروض على المستلم إلزامي ويُحفظ كما وافق عليه.
    if (!ackText || !ackText.trim()) {
      throw new Error("payout_ack_text_required: the acknowledgment text shown to the payee is required");
    }
    row.ackText = ackText.trim();
    row.receivedAt = new Date().toISOString();
    row.receivedBy = this.currentUserId;
    row.receivedVersion = row.version;
    row.updatedAt = row.receivedAt;
    const deal = mockDeals.find((d) => d.id === dealId);
    const dist = mockEscrowDisbursements.find((d) => d.dealId === dealId);
    const sellerReceipt = mockPayoutReceipts.find((r) => r.dealId === dealId && r.payee === "seller");
    const lawyerReceipt = mockPayoutReceipts.find((r) => r.dealId === dealId && r.payee === "lawyer");
    const sellerDone = Boolean(sellerReceipt?.sentAt && sellerReceipt.proofPath && sellerReceipt.receivedAt && sellerReceipt.receivedVersion === sellerReceipt.version);
    const lawyerDone = !dist || dist.lawyerFeeAmount <= 0 || Boolean(lawyerReceipt?.sentAt && lawyerReceipt.proofPath && lawyerReceipt.receivedAt && lawyerReceipt.receivedVersion === lawyerReceipt.version);
    if (deal && dist && sellerDone && lawyerDone) {
      dist.disbursedAt = dist.disbursedAt ?? new Date().toISOString();
      deal.escrowStatus = "disbursed";
    }
  }

  async disputePayoutReceipt(dealId: string, payee: PayoutPayee, reason: string): Promise<void> {
    // مرآة fn_payout_dispute_receipt (SR-01): المستلم نفسه فقط، بعد الإرسال
    // وقبل إقرار صالح، بسبب إلزامي؛ تكرار الضغط لا يكرر النزاع ولا يغيّر سببه.
    const row = mockPayoutReceipts.find((r) => r.dealId === dealId && r.payee === payee);
    if (!row || !row.sentAt || !row.proofPath) {
      throw new Error("payout_not_sent: a receipt dispute can only be opened after the transfer is recorded");
    }
    if (row.receivedAt && row.receivedVersion === row.version) {
      throw new Error("payout_already_received: receipt already confirmed for this version");
    }
    const isPayee =
      payee === "seller"
        ? mockDeals.find((d) => d.id === dealId)?.sellerId === this.currentUserId
        : mockLawyerAssignments.some(
            (a) => a.dealId === dealId && a.lawyerId === this.currentUserId && a.status === "accepted",
          );
    if (!isPayee) {
      throw new Error("payout_wrong_payee: only the payee may dispute receipt");
    }
    if (!reason || !reason.trim()) {
      throw new Error("payout_dispute_reason_required: a dispute reason is required");
    }
    if (row.disputedAt) return;
    row.disputedAt = new Date().toISOString();
    row.disputedBy = this.currentUserId;
    row.disputeReason = reason.trim();
    row.updatedAt = row.disputedAt;
  }

  async resendPayoutNotification(dealId: string, payee: PayoutPayee): Promise<void> {
    // مرآة fn_payout_resend_notification: المشغّل فقط، وبعد تسجيل الإرسال.
    if (mockProfiles[this.currentUserId]?.isAdmin !== true) {
      throw new Error("payout_staff_only: only platform staff may resend the notification");
    }
    const row = mockPayoutReceipts.find((r) => r.dealId === dealId && r.payee === payee);
    if (!row || !row.sentAt) {
      throw new Error("payout_not_sent: record the transfer before resending the notification");
    }
  }

  async setContractDocumentRef(dealId: string, documentRef: string): Promise<Deal> {
    // مرآة القيد الخادمي: رفع مرجع العقد طرفٌ في الصفقة، وبعد دفع العربون على
    // الأقل (لا معنى لعقد صفقة لم تُدفع فيها الأولة)؛ لا رجوع بعد التوزيع.
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("الصفقة غير موجودة");
    if (deal.stage === "deposit_paid" || deal.stage === "contract_generated") {
      if (![deal.buyerId, deal.sellerId].includes(this.currentUserId)) {
        throw new Error("المستخدم ليس طرفًا في هذه الصفقة");
      }
      deal.contractDocumentRef = documentRef.trim();
      deal.updatedAt = new Date().toISOString();
      return deal;
    }
    throw new Error("لا يمكن رفع مرجع العقد قبل دفع العربون");
  }

  async submitPropertyVerification(input: {
    listingId: string;
    lawyerId: string;
    status: "verified" | "rejected";
    notes: string;
  }): Promise<PropertyVerification> {
    if (!input.notes.trim() && input.status === "rejected") {
      throw new Error("أضف سببًا واضحًا للرفض");
    }
    // نسخة المحاكاة من fn_guard_property_verification: لا توثيق من محامٍ غير
    // مُعيَّن على صفقة تملك هذا الإعلان، ولا إعادة كتابة قرار "verified" سابق
    // (عادة المراجعة مشروعة فقط بعد قرار رفض) — كان أي محامٍ يستطيع توثيق أي
    // إعلان وطمس قرار أي محامٍ آخر في المحاكاة. التعيين المقبول (accepted) فقط
    // يخوّل التوثيق: فالمحامي الذي لم يقبل الطلب (أو رفضه) لا يجني المستندات.
    const isAssigned = mockLawyerAssignments.some(
      (a) =>
        a.status === "accepted" &&
        mockDeals.some(
          (d) => d.id === a.dealId && d.listingId === input.listingId && a.lawyerId === input.lawyerId
        )
    );
    if (!isAssigned) {
      throw new Error("لا يمكنك توثيق هذا الإعلان — لست المحامي المُعيَّن على صفقته");
    }
    if (mockPropertyVerifications.some((v) => v.listingId === input.listingId && v.status === "verified")) {
      throw new Error("تم اعتماد المستندات مسبقًا، ولا يُعاد الاعتماد بعد قرار اعتماد سابق");
    }
    const verification: PropertyVerification = {
      id: nextId("property_verification"),
      listingId: input.listingId,
      lawyerId: input.lawyerId,
      status: input.status,
      notes: input.notes,
      documentRefs: [],
      verifiedAt: input.status === "verified" ? new Date().toISOString() : null,
      createdAt: new Date().toISOString(),
    };
    mockPropertyVerifications.push(verification);
    // عند الاعتماد يُعلَّم صك الملكية نفسه موثّقًا (مرآة trigger الخادمي
    // fn_apply_property_verification_docs) — حتى تظهر "موثّق" بجانب الصك في
    // تفاصيل الصفقة فور اعتماد المحامي، دون الاعتماد على has_deed الذاتي.
    if (input.status === "verified" || input.status === "rejected") {
      // القرار ينطبق على أحدث صك فقط (مرآة الـtrigger الخادمي).
      const titles = mockDocuments
        .filter((d) => d.listingId === input.listingId && d.kind === "title")
        .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
      const latest = titles[0];
      if (latest) {
        latest.status = input.status;
        latest.rejectionReason = input.status === "rejected" ? (input.notes?.trim() || null) : null;
      }
    }
    return verification;
  }

  async getLatestPropertyVerification(listingId: string): Promise<PropertyVerification | null> {
    const matches = mockPropertyVerifications.filter((v) => v.listingId === listingId);
    return matches.length > 0 ? matches[matches.length - 1] : null;
  }

  async getOffice(officeId: string): Promise<Office | null> {
    const office = mockOffices.find((o) => o.id === officeId) ?? null;
    if (!office) return null;
    const viewer = mockProfiles[this.currentUserId];
    const isOwn = office.ownerId === this.currentUserId;
    if (office.isHidden && !isOwn && !viewer?.isAdmin) return null;
    const resolved = await this.resolveMockOfficePremium(office);
    // يحاكي offices_public: الرقم لِصاحب المكتب/الأدمن فقط، لا يُحمَّل لغيرهم
    // حتى لا يظهر في صفحة المكتب العامة (تواصل خارج المنصة).
    return isOwn || viewer?.isAdmin ? resolved : { ...resolved, phone: null };
  }

  async listOfficeListings(officeId: string): Promise<Listing[]> {
    return mockListings.filter((l) => l.officeId === officeId && l.status === "active");
  }

  async listOfficeReviews(officeId: string): Promise<OfficeReview[]> {
    return mockOfficeReviews.filter((r) => r.officeId === officeId);
  }

  async getOfficeReviewForDeal(dealId: string): Promise<OfficeReview | null> {
    return mockOfficeReviews.find((r) => r.dealId === dealId) ?? null;
  }

  async submitOfficeReview(input: {
    officeId: string;
    dealId: string;
    reviewerId: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
  }): Promise<OfficeReview> {
    const deal = mockDeals.find((d) => d.id === input.dealId);
    if (!deal) throw new Error("الصفقة غير موجودة");
    const stageIdx = STAGE_ORDER.indexOf(deal.stage);
    if (stageIdx < STAGE_ORDER.indexOf("deposit_paid")) {
      throw new Error("لا يمكن تقييم المكتب قبل دفع العربون على الأقل");
    }
    if (![deal.buyerId, deal.sellerId].includes(input.reviewerId)) {
      throw new Error("المُقيِّم ليس طرفًا في هذه الصفقة");
    }
    // نسخة المحاكاة من شرط self_review_forbidden في fn_guard_office_review:
    // صاحب المكتب لا يقيّم مكتبه بنفسه (كان يسمح له بذلك — البائع غالبًا
    // صاحب المكتب فيُعطي نفسه 5 نجوم ذاتيًا بعد كل صفقة).
    const office = mockOffices.find((o) => o.id === input.officeId);
    if (office && office.ownerId === input.reviewerId) {
      throw new Error("لا يمكن لصاحب المكتب تقييم مكتبه بنفسه");
    }
    if (mockOfficeReviews.some((r) => r.dealId === input.dealId)) {
      throw new Error("تم تقييم هذه الصفقة مسبقًا");
    }
    const review: OfficeReview = {
      id: nextId("office_review"),
      officeId: input.officeId,
      dealId: input.dealId,
      reviewerId: input.reviewerId,
      rating: input.rating,
      comment: input.comment,
      createdAt: new Date().toISOString(),
    };
    mockOfficeReviews.push(review);
    return review;
  }

  async setIsLawyer(userId: string, isLawyer: boolean): Promise<Profile> {
    if (isLawyer) {
      // مرآة قاعدة fn_guard_profile_lawyer_claim: لا يُفعَّل الحقل ذاتيًا —
      // فقط قرار اعتماد إداري (decideLawyerVerification) هو المسار المشروع.
      const approved = mockLawyerVerifications.some(
        (v) => v.lawyerId === userId && v.status === "approved"
      );
      if (!approved) {
        throw new Error("لا يمكن تفعيل صفة المحامي إلا بعد اعتماد طلبك من إدارة المنصة");
      }
    }
    const existing = mockProfiles[userId] ?? {
      id: userId,
      fullName: "مستخدم عقاري (وضع تجريبي)",
      isLicensedBroker: false,
      isLawyer: false,
      isAdmin: false,
      trustScore: 100,
    };
    const updated: Profile = { ...existing, isLawyer };
    mockProfiles[userId] = updated;
    applyMockTrustScore(userId);
    return mockProfiles[userId];
  }

  async setAccountType(userId: string, accountType: "individual" | "office" | "company"): Promise<Profile> {
    const existing = mockProfiles[userId] ?? {
      id: userId,
      fullName: "مستخدم عقاري (وضع تجريبي)",
      isLicensedBroker: false,
      isLawyer: false,
      isAdmin: false,
      trustScore: 100,
    };
    const updated: Profile = { ...existing, accountType };
    mockProfiles[userId] = updated;
    return updated;
  }

  async requestOfficeRegistration(input: {
    ownerId: string;
    officeId: string;
    businessName: string;
    commercialRegNo: string;
    taxCardNo?: string | null;
    documents?: string[];
  }): Promise<OfficeRegistration> {
    if (!input.businessName.trim() || !input.commercialRegNo.trim()) {
      throw new Error("اسم المنشأة ورقم السجل التجاري مطلوبان");
    }
    if (mockOfficeRegistrations.some((r) => r.officeId === input.officeId)) {
      throw new Error("يوجد طلب تسجيل لهذا المكتب بالفعل");
    }
    if (input.ownerId !== this.currentUserId) {
      throw new Error("لا تملك هذا المكتب");
    }
    if (!mockOffices.some((o) => o.id === input.officeId && o.ownerId === input.ownerId)) {
      throw new Error("لا تملك هذا المكتب");
    }
    const registration: OfficeRegistration = {
      id: nextId("office_registration"),
      ownerId: input.ownerId,
      officeId: input.officeId,
      businessName: input.businessName.trim(),
      commercialRegNo: input.commercialRegNo.trim(),
      taxCardNo: input.taxCardNo ?? null,
      documents: input.documents ?? [],
      status: "pending",
      adminNotes: null,
      decidedBy: null,
      decidedAt: null,
      requestedAt: new Date().toISOString(),
    };
    mockOfficeRegistrations.push(registration);
    return registration;
  }

  async getOfficeRegistration(officeId: string): Promise<OfficeRegistration | null> {
    return mockOfficeRegistrations.find((r) => r.officeId === officeId) ?? null;
  }

  async getOwnOfficeRegistration(officeId: string): Promise<OfficeRegistration | null> {
    const reg = mockOfficeRegistrations.find((r) => r.officeId === officeId) ?? null;
    if (reg && reg.ownerId !== this.currentUserId && !mockProfiles[this.currentUserId]?.isAdmin) {
      return null;
    }
    return reg;
  }

  async listAllOfficeRegistrations(): Promise<OfficeRegistration[]> {
    return [...mockOfficeRegistrations];
  }

  async decideOfficeRegistration(
    registrationId: string,
    decision: "approved" | "rejected",
    adminNotes?: string
  ): Promise<OfficeRegistration> {
    const reg = mockOfficeRegistrations.find((r) => r.id === registrationId);
    if (!reg) throw new Error("طلب التسجيل غير موجود");
    if (reg.status !== "pending") {
      throw new Error("لا يمكن اتخاذ قرار إلا على طلب قيد المراجعة");
    }
    const profile = mockProfiles[this.currentUserId];
    if (!profile?.isAdmin) {
      throw new Error("قرار الاعتماد متاح لمديري المنصة فقط");
    }
    reg.status = decision;
    reg.adminNotes = adminNotes ?? null;
    reg.decidedBy = this.currentUserId;
    reg.decidedAt = new Date().toISOString();
    if (decision === "approved") {
      applyMockTrustScore(reg.ownerId);
      pushMockNotification({
        userId: reg.ownerId,
        type: "admin",
        title: "قُبل تسجيل منشأتك",
        body: `تم اعتماد منشأة "${reg.businessName}" رسميًا على المنصة.`,
        link: `/office/${reg.officeId}`,
      });
    } else {
      pushMockNotification({
        userId: reg.ownerId,
        type: "admin",
        title: "رُفض تسجيل المنشأة",
        body: adminNotes || `لم يُعتمد تسجيل "${reg.businessName}" — أعد الإرسال بعد المراجعة.`,
        link: "/(tabs)/profile",
      });
    }
    return reg;
  }

  async resubmitOfficeRegistration(
    registrationId: string,
    input?: { businessName?: string; commercialRegNo?: string; taxCardNo?: string | null }
  ): Promise<OfficeRegistration> {
    const reg = mockOfficeRegistrations.find((r) => r.id === registrationId);
    if (!reg) throw new Error("طلب التسجيل غير موجود");
    if (reg.status !== "rejected") {
      throw new Error("إعادة الإرسال مشروعة لطلب مرفوض فقط");
    }
    if (reg.ownerId !== this.currentUserId) {
      throw new Error("لا يمكن إعادة إرسال طلب غير ملكك");
    }
    if (input) {
      if (input.businessName !== undefined) reg.businessName = input.businessName.trim();
      if (input.commercialRegNo !== undefined) reg.commercialRegNo = input.commercialRegNo.trim();
      if (input.taxCardNo !== undefined) reg.taxCardNo = input.taxCardNo;
    }
    reg.status = "pending";
    reg.adminNotes = null;
    reg.decidedBy = null;
    reg.decidedAt = null;
    reg.requestedAt = new Date().toISOString();
    return reg;
  }

  async submitLawyerVerification(input: {
    lawyerId: string;
    kind: "individual" | "firm";
    fullName?: string | null;
    barNumber?: string | null;
    firmName?: string | null;
    licenseNumber?: string | null;
    licenseImageUrl?: string | null;
    specialization?: string | null;
    documents?: string | null;
    bio?: string | null;
    city?: string | null;
    consultationFee?: number | null;
    verificationFee?: number | null;
    draftingFee?: number | null;
  }): Promise<LawyerVerification> {
    // مرآة lawyer_guard.sql: المتطلبات الإلزامية تختلف بنمط الاعتماد —
    // الفرد: الاسم الكامل + رقم قيد النقابة؛ المكتب: اسم المكتب + رقم الترخيص.
    if (input.kind !== "individual" && input.kind !== "firm") {
      throw new Error("حدّد نمط الاعتماد: محامٍ فرد أو مكتب محاماة");
    }
    if (input.kind === "individual") {
      if (!input.fullName?.trim() || !input.barNumber?.trim()) {
        throw new Error("الاسم الكامل ورقم قيد النقابة مطلوبان");
      }
    } else {
      if (!input.firmName?.trim() || !input.licenseNumber?.trim()) {
        throw new Error("اسم مكتب المحاماة ورقم الترخيص مطلوبان");
      }
    }
    if (input.lawyerId !== this.currentUserId) {
      throw new Error("لا يمكنك تقديم طلب اعتماد عن شخص آخر");
    }
    const existing = mockLawyerVerifications.find((v) => v.lawyerId === input.lawyerId);
    if (existing) {
      // مرآة lawyer_guard.sql: لا تكرار لطلبٍ بانتظار المراجعة أو مُقَرَّر —
      // إعادة الإرسال مشروعة للطلب المرفوض فقط (يرجع pending ببيانات جديدة).
      if (existing.status !== "rejected") {
        throw new Error("يوجد طلب اعتماد قيد المراجعة لهذا الحساب بالفعل");
      }
      existing.kind = input.kind;
      existing.fullName = input.fullName?.trim() || null;
      existing.barNumber = input.barNumber?.trim() || null;
      existing.firmName = input.firmName?.trim() || null;
      existing.licenseNumber = input.licenseNumber?.trim() || null;
      existing.licenseImageUrl = input.licenseImageUrl ?? null;
      existing.specialization = input.specialization ?? null;
      existing.documents = input.documents ?? null;
      existing.bio = input.bio ?? null;
      existing.city = input.city ?? null;
      existing.consultationFee = input.consultationFee ?? null;
      existing.verificationFee = input.verificationFee ?? null;
      existing.draftingFee = input.draftingFee ?? null;
      existing.status = "pending";
      existing.decidedBy = null;
      existing.decidedAt = null;
      return existing;
    }
    const verification: LawyerVerification = {
      id: nextId("lawyer_verification"),
      lawyerId: input.lawyerId,
      kind: input.kind,
      fullName: input.fullName?.trim() || null,
      barNumber: input.barNumber?.trim() || null,
      firmName: input.firmName?.trim() || null,
      licenseNumber: input.licenseNumber?.trim() || null,
      licenseImageUrl: input.licenseImageUrl ?? null,
      specialization: input.specialization ?? null,
      documents: input.documents ?? null,
      bio: input.bio ?? null,
      city: input.city ?? null,
      consultationFee: input.consultationFee ?? null,
      verificationFee: input.verificationFee ?? null,
      draftingFee: input.draftingFee ?? null,
      status: "pending",
      adminNotes: null,
      decidedBy: null,
      decidedAt: null,
      createdAt: new Date().toISOString(),
    };
    mockLawyerVerifications.push(verification);
    return verification;
  }

  async getLawyerVerification(lawyerId: string): Promise<LawyerVerification | null> {
    return mockLawyerVerifications.find((v) => v.lawyerId === lawyerId) ?? null;
  }

  async getOwnLawyerVerification(lawyerId: string): Promise<LawyerVerification | null> {
    const v = mockLawyerVerifications.find((x) => x.lawyerId === lawyerId) ?? null;
    if (v && lawyerId !== this.currentUserId && !mockProfiles[this.currentUserId]?.isAdmin) {
      return null;
    }
    return v;
  }

  async getDealVideoRoom(dealId: string): Promise<string> {
    return `aqari-mock-${String(dealId).replace(/-/g, "").slice(0, 12).toLowerCase()}`;
  }

  async updateLawyerServices(input: {
    lawyerId: string;
    bio?: string | null;
    city?: string | null;
    consultationFee?: number | null;
    verificationFee?: number | null;
    draftingFee?: number | null;
  }): Promise<LawyerVerification> {
    if (input.lawyerId !== this.currentUserId) {
      throw new Error("لا يمكنك تعديل ملف المحامي عن شخص آخر");
    }
    const v = mockLawyerVerifications.find((x) => x.lawyerId === input.lawyerId);
    if (!v) throw new Error("لا يوجد طلب اعتماد لهذا الحساب");
    // مرآة lawyer_guard.sql (تحديث صف معتمد: أعمدة الخدمات وحدها قابلة للتعديل
    // ذاتيًا — الهوية نهائية، والحالة لا تتغير).
    const fees = [input.consultationFee, input.verificationFee, input.draftingFee];
    for (const f of fees) {
      if (f != null && (!Number.isFinite(f) || f < 0)) {
        throw new Error("الرسوم يجب أن تكون رقمًا غير سالب");
      }
    }
    v.bio = input.bio ?? v.bio ?? null;
    v.city = input.city ?? v.city ?? null;
    v.consultationFee = input.consultationFee === undefined ? v.consultationFee ?? null : input.consultationFee;
    v.verificationFee = input.verificationFee === undefined ? v.verificationFee ?? null : input.verificationFee;
    v.draftingFee = input.draftingFee === undefined ? v.draftingFee ?? null : input.draftingFee;
    return v;
  }

  /** دخول المحاكاة لـ"دليل المحامين" — تجميع الإحصاءات من مصفوفات المحاكاة. */
  buildMockLawyerDirectory(): LawyerDirectoryItem[] {
    const lawyers = Object.values(mockProfiles).filter((p) => p.isLawyer);
    const items: LawyerDirectoryItem[] = [];
    for (const p of lawyers) {
      const verification = mockLawyerVerifications.find((v) => v.lawyerId === p.id && v.status === "approved");
      if (!verification) continue;
      const firm = mockLawFirms.find((f) => f.ownerId === p.id && f.status === "approved") ?? null;
      const reviews = mockLawyerReviews.filter((r) => r.lawyerId === p.id);
      const rating =
        reviews.length > 0 ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : 0;
      const completedSet = new Set<string>();
      for (const a of mockLawyerAssignments) {
        if (a.lawyerId === p.id && a.status === "accepted") {
          const deal = mockDeals.find((d) => d.id === a.dealId);
          if (deal && deal.stage === "contract_generated") completedSet.add(deal.id);
        }
      }
      items.push({
        profile: p,
        verification,
        firm,
        rating,
        reviewCount: reviews.length,
        completedCount: completedSet.size,
        bestPrice: bestAnnouncedPrice(verification),
      });
    }
    // المميز أولًا (الاشتراك الفاعل الآن)، ثم الأبعد انتهاءً، ثم الأعلى
    // تقييمًا → الأكثر تقييدًا → الأكثر عمليات منجزة → الاسم.
    const now = Date.now();
    return items.sort((a, b) => {
      const activeA =
        a.profile.isPremium && a.profile.premiumUntil && new Date(a.profile.premiumUntil).getTime() > now ? 1 : 0;
      const activeB =
        b.profile.isPremium && b.profile.premiumUntil && new Date(b.profile.premiumUntil).getTime() > now ? 1 : 0;
      if (activeA !== activeB) return activeB - activeA;
      const ua = activeA ? new Date(a.profile.premiumUntil!).getTime() : 0;
      const ub = activeB ? new Date(b.profile.premiumUntil!).getTime() : 0;
      if (ua !== ub) return ub - ua;
      if (a.rating !== b.rating) return b.rating - a.rating;
      if (a.reviewCount !== b.reviewCount) return b.reviewCount - a.reviewCount;
      if (a.completedCount !== b.completedCount) return b.completedCount - a.completedCount;
      return (a.profile.fullName || "").localeCompare(b.profile.fullName || "", "ar");
    });
  }

  async listLawyerDirectory(): Promise<LawyerDirectoryItem[]> {
    return this.buildMockLawyerDirectory();
  }

  async getLawyerPublicProfile(lawyerId: string): Promise<LawyerDirectoryItem | null> {
    const item = this.buildMockLawyerDirectory().find((i) => i.profile.id === lawyerId);
    return item ?? null;
  }

  async listLawyerReviews(lawyerId: string): Promise<LawyerReview[]> {
    return mockLawyerReviews
      .filter((r) => r.lawyerId === lawyerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getLawyerReviewForDeal(dealId: string): Promise<LawyerReview | null> {
    return mockLawyerReviews.find((r) => r.dealId === dealId) ?? null;
  }

  async getAssignedLawyerForDeal(
    dealId: string
  ): Promise<{ lawyerId: string; assignment: LawyerAssignment } | null> {
    const accepted = mockLawyerAssignments
      .filter((a) => a.dealId === dealId && a.status === "accepted")
      .sort((a, b) => (b.respondedAt ?? "").localeCompare(a.respondedAt ?? ""))[0];
    return accepted ? { lawyerId: accepted.lawyerId, assignment: accepted } : null;
  }

  async submitLawyerReview(input: {
    lawyerId: string;
    dealId: string;
    reviewerId: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
  }): Promise<LawyerReview> {
    // نسخة المحاكاة من fn_guard_lawyer_review (lawyer_services.sql).
    const deal = mockDeals.find((d) => d.id === input.dealId);
    if (!deal) throw new Error("الصفقة غير موجودة");
    const stageIdx = STAGE_ORDER.indexOf(deal.stage);
    if (stageIdx < STAGE_ORDER.indexOf("deposit_paid")) {
      throw new Error("لا يمكن تقييم المحامي قبل دفع العربون على الأقل");
    }
    if (![deal.buyerId, deal.sellerId].includes(input.reviewerId)) {
      throw new Error("المُقيِّم ليس طرفًا في هذه الصفقة");
    }
    const assigned = await this.getAssignedLawyerForDeal(deal.id);
    if (!assigned || assigned.lawyerId !== input.lawyerId) {
      throw new Error("لا يمكن تقييم محامٍ لم يُعيَّن مقبولًا لهذه الصفقة");
    }
    if (mockLawyerReviews.some((r) => r.dealId === input.dealId && r.lawyerId === input.lawyerId)) {
      throw new Error("تم تقييم هذا المحامي لهذه الصفقة مسبقًا");
    }
    const review: LawyerReview = {
      id: nextId("lawyer_review"),
      lawyerId: input.lawyerId,
      dealId: input.dealId,
      reviewerId: input.reviewerId,
      rating: input.rating,
      comment: input.comment,
      createdAt: new Date().toISOString(),
    };
    mockLawyerReviews.push(review);
    return review;
  }

  async listAllLawyerVerifications(): Promise<LawyerVerification[]> {
    return [...mockLawyerVerifications];
  }

  async decideLawyerVerification(
    verificationId: string,
    decision: "approved" | "rejected",
    adminNotes?: string
  ): Promise<LawyerVerification> {
    const v = mockLawyerVerifications.find((x) => x.id === verificationId);
    if (!v) throw new Error("طلب الاعتماد غير موجود");
    const profile = mockProfiles[this.currentUserId];
    if (!profile?.isAdmin) {
      throw new Error("قرار الاعتماد متاح لمديري المنصة فقط");
    }
    if (v.status === "pending") {
      v.status = decision;
    } else if (v.status === "approved" && decision === "rejected") {
      // مرآة lawyer_guard.sql: سحب الاعتماد إداري (approved → rejected).
      v.status = "rejected";
    } else {
      throw new Error("لا يمكن اتخاذ قرار إلا على طلب قيد المراجعة");
    }
    v.adminNotes = adminNotes ?? null;
    v.decidedBy = this.currentUserId;
    v.decidedAt = new Date().toISOString();
    // أثر القرار على صفة المحامي (مرآة fn_apply_lawyer_verification_decision)
    // + إعادة حساب الثقة (+15 لصفة المحامي الموثّقة في computeMockTrustScore).
    const target = mockProfiles[v.lawyerId] ?? {
      id: v.lawyerId,
      fullName: v.fullName ?? "",
      isLicensedBroker: false,
      isLawyer: false,
      isAdmin: false,
      trustScore: 100,
    };
    target.isLawyer = v.status === "approved";
    mockProfiles[v.lawyerId] = target;
    // مرآة fn_sync_law_firm_on_decision: قرار الاعتماد ينشئ/يحدّث سجل المكتب
    // (كل اعتماد يسجَّل كيانيًّا بأسماء بيانات صاحبه)، وسحب الاعتماد يُبطل.
    const firm = mockLawFirms.find((f) => f.verificationId === v.id);
    if (v.status === "approved") {
      if (firm) {
        firm.name = v.firmName ?? v.fullName ?? firm.name;
        firm.licenseNumber = v.licenseNumber ?? v.barNumber ?? firm.licenseNumber;
        firm.licenseImageUrl = v.licenseImageUrl ?? firm.licenseImageUrl;
        firm.status = "approved";
      } else {
        mockLawFirms.push({
          id: nextId("law_firm"),
          verificationId: v.id,
          ownerId: v.lawyerId,
          name: v.firmName ?? v.fullName ?? "",
          licenseNumber: v.licenseNumber ?? v.barNumber ?? "",
          licenseImageUrl: v.licenseImageUrl ?? null,
          responsibleLawyerId: null,
          status: "approved",
          createdAt: new Date().toISOString(),
        });
      }
    } else if (firm) {
      firm.status = "revoked";
    }
    applyMockTrustScore(v.lawyerId);
    if (decision === "approved") {
      pushMockNotification({
        userId: v.lawyerId,
        type: "admin",
        title: "تم اعتمادك محاميًا موثّقًا",
        body: adminNotes || "صارت صفة المحامي الموثّق مفعّلة في حسابك.",
        link: "/lawyer/dashboard",
      });
    } else {
      pushMockNotification({
        userId: v.lawyerId,
        type: "admin",
        title: "تغيّر قرار اعتماد المحامي",
        body: adminNotes || "لم يُعتمد الطلب؛ يمكنك إعادة تقديم طلب الاعتماد.",
        link: "/lawyer/apply",
      });
    }
    return v;
  }

  async requestPremium(input: {
    requesterId: string;
    officeId: string | null;
    planId: "pro" | "office" | "lawyer";
    paymentAmount?: number | null;
    paymentProof?: { base64: string; mime?: string } | null;
    requestedDurationDays?: number | null;
  }): Promise<PremiumRequest> {
    if (input.requesterId !== this.currentUserId) {
      throw new Error("لا تملك هذا الطلب");
    }
    // باقة المحامي تُطبَّق على الحساب لا المكتب، ولمحامٍ معتمد فقط — مطابقة
    // لـ fn_guard_premium_request_insert (تشترط office_id فارغة + اعتماد المحامي).
    if (input.planId === "lawyer") {
      const me = mockProfiles[input.requesterId];
      const approved =
        Boolean(me?.isAdmin) ||
        mockLawyerVerifications.some((v) => v.lawyerId === input.requesterId && v.status === "approved");
      if (!approved) {
        throw new Error("اشتراك باقة المحامي متاح للمحامي المعتمد فقط.");
      }
      const openLawyer = mockPremiumRequests.find(
        (r) => r.planId === "lawyer" && r.requesterId === input.requesterId && r.status !== "rejected"
      );
      if (openLawyer) {
        throw new Error("يوجد طلب تفعيل مفتوح لهذا الحساب بالفعل");
      }
    } else {
      if (!input.officeId || !mockOffices.some((o) => o.id === input.officeId && o.ownerId === input.requesterId)) {
        throw new Error("لا تملك هذا المكتب");
      }
      const open = mockPremiumRequests.find((r) => r.officeId === input.officeId && r.status !== "rejected");
      if (open) {
        throw new Error("يوجد طلب تفعيل مفتوح لهذا المكتب بالفعل");
      }
    }
    const request: PremiumRequest = {
      id: nextId("premium_request"),
      requesterId: input.requesterId,
      officeId: input.officeId,
      planId: input.planId,
      status: "pending",
      durationDays: null,
      requestedDurationDays: input.requestedDurationDays ?? null,
      paymentAmount: input.paymentAmount ?? null,
      paymentProofPath: input.paymentProof
        ? `mock-proof/${this.currentUserId}/premium-${Date.now()}.jpg`
        : null,
      paymentMethod: input.paymentProof ? "bank_transfer" : null,
      adminNotes: null,
      decidedBy: null,
      decidedAt: null,
      requestedAt: new Date().toISOString(),
    };
    mockPremiumRequests.push(request);
    return request;
  }

  async getPremiumRequest(officeId: string): Promise<PremiumRequest | null> {
    return mockPremiumRequests.find((r) => r.officeId === officeId && r.status !== "rejected") ?? null;
  }

  async getMyPremiumRequest(): Promise<PremiumRequest | null> {
    const mine = mockPremiumRequests
      .filter((r) => r.requesterId === this.currentUserId)
      .sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : a.requestedAt > b.requestedAt ? -1 : 0));
    return mine[0] ?? null;
  }

  async getPremiumProofUrl(filePath: string | null, _ttlSeconds = 600): Promise<string | null> {
    if (!filePath) return null;
    return `mock://premium-proof/${filePath}`;
  }

  async listAllPremiumRequests(): Promise<PremiumRequest[]> {
    return [...mockPremiumRequests];
  }

  async decidePremiumRequest(
    requestId: string,
    decision: "approved" | "rejected",
    durationDays?: number | null,
    adminNotes?: string
  ): Promise<PremiumRequest> {
    const request = mockPremiumRequests.find((r) => r.id === requestId);
    if (!request) throw new Error("طلب التفعيل غير موجود");
    if (request.status !== "pending") {
      throw new Error("لا يمكن اتخاذ قرار إلا على طلب قيد المراجعة");
    }
    const profile = mockProfiles[this.currentUserId];
    if (!profile?.isAdmin) {
      throw new Error("قرار التفعيل متاح لمديري المنصة فقط");
    }
    if (decision === "approved" && !(durationDays && durationDays > 0)) {
      throw new Error("يجب تحديد مدة التفعيل عند الاعتماد");
    }
    request.status = decision;
    request.durationDays = decision === "approved" ? durationDays ?? null : request.durationDays;
    request.adminNotes = adminNotes ?? null;
    request.decidedBy = this.currentUserId;
    request.decidedAt = new Date().toISOString();
    if (decision === "approved") {
      // تطبيق المستخدم لـ fn_apply_premium_on_approval: تفعيل المكتب + إبراز
      // إعلاناته النشطة حتى نفس تاريخ انتهاء التميز.
      const premiumUntil = new Date(
        Date.now() + (request.durationDays ?? 0) * 24 * 60 * 60 * 1000
      ).toISOString();
      const office = mockOffices.find((o) => o.id === request.officeId);
      if (office) {
        office.isPremium = true;
        office.premiumUntil = premiumUntil;
        office.premiumPlan = request.planId === "office" ? "office" : "pro";
      }
      if (request.planId === "lawyer" && mockProfiles[request.requesterId]) {
        mockProfiles[request.requesterId].isPremium = true;
        mockProfiles[request.requesterId].premiumUntil = premiumUntil;
      }
      for (const l of mockListings) {
        if (l.officeId === request.officeId && l.status === "active") {
          l.featuredUntil = premiumUntil;
        }
      }
      // درجة الثقة تُعاد بعد تفعيل المكتب (حتى يُحتسب بند "مكتب مميز" الفعلي).
      applyMockTrustScore(request.requesterId);
    }
    pushMockNotification({
      userId: request.requesterId,
      type: "admin",
      title: decision === "approved" ? "تم تفعيل الحساب المميز" : "رُفض طلب الحساب المميز",
      body:
        decision === "approved"
          ? "أصبح مكتبك مميزًا، ونُشطت إبرازات إعلاناتك تلقائيًا."
          : (adminNotes ?? "أُعيد الطلب دون اعتماد — راجع التفاصيل من حسابك."),
      link: "/premium",
    });
    return request;
  }

  async resubmitPremiumRequest(requestId: string): Promise<PremiumRequest> {
    const request = mockPremiumRequests.find((r) => r.id === requestId);
    if (!request) throw new Error("طلب التفعيل غير موجود");
    if (request.status !== "rejected") {
      throw new Error("إعادة الإرسال مشروعة لطلب مرفوض فقط");
    }
    if (request.requesterId !== this.currentUserId) {
      throw new Error("لا يمكن إعادة إرسال طلب غير ملكك");
    }
    request.status = "pending";
    request.durationDays = null;
    request.adminNotes = null;
    request.decidedBy = null;
    request.decidedAt = null;
    request.requestedAt = new Date().toISOString();
    return request;
  }

  /**
   * الشراء المباشر (mock): يفعّل مكتب المستخدم فورًا ويُبرز إعلاناته النشطة
   * لنفس أثر اعتماد الطلب إداريًا، لكن بلا انتظار إدارة (نموذج العميل الجديد).
   */
  async purchasePremium(planId: "pro" | "office"): Promise<Office> {
    const office = mockOffices.find((o) => o.ownerId === this.currentUserId);
    if (!office) throw new Error("أنشئ مكتبك أولًا قبل الترقية إلى حساب مميز.");
    const days = planId === "office" ? 180 : 30;
    const base =
      office.premiumUntil && new Date(office.premiumUntil).getTime() > Date.now()
        ? new Date(office.premiumUntil)
        : new Date();
    const premiumUntil = new Date(base.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    office.isPremium = true;
    office.premiumUntil = premiumUntil;
    office.premiumPlan = planId;
    for (const l of mockListings) {
      if (l.officeId === office.id && l.status === "active") {
        l.featuredUntil = premiumUntil;
      }
    }
    // درجة الثقة تُعاد بعد التفعيل حتى يُحتسب بند "مكتب مميز" (نفس نمط الاعتماد).
    applyMockTrustScore(office.ownerId);
    pushMockNotification({
      userId: office.ownerId,
      type: "admin",
      title: "تم تفعيل اشتراكك المميز",
      body: planId === "office" ? "تفعيل مكتب مميز لمدة 180 يومًا." : "تم تفعيل مزايا برو لمدة 30 يومًا.",
      link: "/premium",
    });
    return this.resolveMockOfficePremium(office);
  }

  /**
   * شراء باقة المحامي المميز (mock) — مرآة fn_purchase_lawyer_premium:
   * فقط المحامي المعتمد إداريًا (lawyer_verifications approved) أو المدير/
   * المراجع يشتري؛ المددة صالحة {30, 180}؛ يُمدَّد فوق الاشتراك الفاعل.
   */
  async purchaseLawyerPremium(days: 30 | 180): Promise<Profile> {
    const me = mockProfiles[this.currentUserId];
    if (!me) throw new Error("الحساب غير موجود");
    if (days !== 30 && days !== 180) {
      throw new Error("المدة المطلوبة غير صالحة (30 أو 180 يومًا).");
    }
    const approved =
      me.isAdmin ||
      mockLawyerVerifications.some((v) => v.lawyerId === me.id && v.status === "approved");
    if (!approved) throw new Error("اشتراك باقة المحامي متاح للمحامي المعتمد فقط.");
    const base =
      me.premiumUntil && new Date(me.premiumUntil).getTime() > Date.now()
        ? new Date(me.premiumUntil)
        : new Date();
    const premiumUntil = new Date(base.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    me.isPremium = true;
    me.premiumUntil = premiumUntil;
    pushMockNotification({
      userId: me.id,
      type: "admin",
      title: "تم تفعيل اشتراكك المميز",
      body: days === 180 ? "تم تفعيل باقة المحامي المميز لمدة 180 يومًا." : "تم تفعيل باقة المحامي المميز لمدة 30 يومًا.",
      link: "/premium",
    });
    return { ...me };
  }

  // ── مرحلة 12: مزايا بريميوم الست (mock — مرآة عقد RPC) ──

  async getMyPremiumTier(): Promise<PremiumTier | null> {
    return mockTierFor(this.currentUserId);
  }

  async createSupportTicket(input: { subject: string; body: string; category: string }): Promise<SupportTicket> {
    const subject = input.subject.trim();
    const body = input.body.trim();
    if (!subject || !body) throw new Error("ticket_invalid: اكتب موضوع التذكرة وتفاصيلها أولًا");
    const tier = mockTierFor(this.currentUserId);
    const { priority, slaHours } = mockTicketPriority(tier);
    const now = new Date().toISOString();
    const ticket: SupportTicket = {
      id: nextId("support_ticket"),
      userId: this.currentUserId,
      subject,
      body,
      category: input.category?.trim() || "general",
      priority,
      tier,
      status: "open",
      slaHours,
      createdAt: now,
      updatedAt: now,
    };
    mockSupportTickets.push(ticket);
    return { ...ticket };
  }

  async listMySupportTickets(): Promise<SupportTicket[]> {
    return mockSupportTickets
      .filter((t) => t.userId === this.currentUserId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((t) => ({ ...t }));
  }

  private mockTicketOrThrow(ticketId: string): SupportTicket {
    const ticket = mockSupportTickets.find((t) => t.id === ticketId);
    if (!ticket) throw new Error("ticket_not_found: التذكرة غير موجودة");
    if (ticket.userId !== this.currentUserId && !mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error("ticket_forbidden: لا تملك صلاحية عرض هذه التذكرة");
    }
    return ticket;
  }

  async getSupportTicketThread(
    ticketId: string
  ): Promise<{ ticket: SupportTicket; replies: SupportTicketReply[] }> {
    const ticket = this.mockTicketOrThrow(ticketId);
    return {
      ticket: { ...ticket },
      replies: mockSupportReplies
        .filter((r) => r.ticketId === ticketId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((r) => ({ ...r })),
    };
  }

  async replySupportTicket(ticketId: string, body: string): Promise<SupportTicketReply> {
    const ticket = this.mockTicketOrThrow(ticketId);
    const text = body.trim();
    if (!text) throw new Error("ticket_invalid: اكتب نص الرد أولًا");
    if (ticket.status === "closed") throw new Error("ticket_closed: هذه التذكرة مغلقة — افتح تذكرة جديدة للمتابعة");
    const isAdmin = Boolean(mockProfiles[this.currentUserId]?.isAdmin) && ticket.userId !== this.currentUserId;
    const reply: SupportTicketReply = {
      id: nextId("support_reply"),
      ticketId,
      authorId: this.currentUserId,
      isAdmin,
      body: text,
      createdAt: new Date().toISOString(),
    };
    mockSupportReplies.push(reply);
    ticket.status = isAdmin ? "answered" : "open";
    ticket.updatedAt = reply.createdAt;
    return { ...reply };
  }

  async closeSupportTicket(ticketId: string): Promise<SupportTicket> {
    const ticket = this.mockTicketOrThrow(ticketId);
    ticket.status = "closed";
    ticket.updatedAt = new Date().toISOString();
    return { ...ticket };
  }

  async adminSupportQueue(): Promise<SupportTicket[]> {
    if (!mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error("support_admin_locked: طابور الدعم متاح لإدارة المنصة فقط");
    }
    const rank: Record<SupportTicketPriority, number> = { dedicated: 0, priority: 1, standard: 2 };
    return mockSupportTickets
      .filter((t) => t.status !== "closed")
      .sort((a, b) => rank[a.priority] - rank[b.priority] || a.createdAt.localeCompare(b.createdAt))
      .map((t) => ({ ...t, userName: mockProfiles[t.userId]?.fullName ?? null }));
  }

  private mockOfficeOrThrow(officeId: string): Office {
    const office = mockOffices.find((o) => o.id === officeId);
    if (!office) throw new Error("office_not_found: المكتب غير موجود");
    return office;
  }

  private mockIsOfficeTeamMember(officeId: string, userId: string): boolean {
    return (mockOfficeTeams.get(officeId) ?? []).some((m) => m.userId === userId);
  }

  async listOfficeTeam(officeId: string): Promise<OfficeTeamMember[]> {
    const office = this.mockOfficeOrThrow(officeId);
    const me = this.currentUserId;
    if (office.ownerId !== me && !this.mockIsOfficeTeamMember(officeId, me) && !mockProfiles[me]?.isAdmin) {
      throw new Error("team_forbidden: فريق المكتب متاح لمالكه وأعضائه فقط");
    }
    const owner: OfficeTeamMember = {
      userId: office.ownerId,
      fullName: mockProfiles[office.ownerId]?.fullName ?? office.name,
      role: "owner",
      joinedAt: office.createdAt,
    };
    return [owner, ...(mockOfficeTeams.get(officeId) ?? []).map((m) => ({ ...m }))];
  }

  async addOfficeTeamMember(officeId: string, email: string): Promise<OfficeTeamMember> {
    const office = this.mockOfficeOrThrow(officeId);
    if (office.ownerId !== this.currentUserId && !mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error("team_forbidden: إدارة الفريق متاحة لمالك المكتب فقط");
    }
    mockRequireOfficePlan(office);
    const normalized = email.trim().toLowerCase();
    const targetId =
      Object.keys(MOCK_USER_EMAILS).find((id) => MOCK_USER_EMAILS[id]?.toLowerCase() === normalized) ??
      Object.values(mockProfiles).find((p) => p.email?.toLowerCase() === normalized)?.id;
    if (!targetId || !mockProfiles[targetId]) {
      throw new Error("user_not_found: لا يوجد حساب مسجل في عقاري بهذا البريد");
    }
    const members = mockOfficeTeams.get(officeId) ?? [];
    if (targetId === office.ownerId || members.some((m) => m.userId === targetId)) {
      throw new Error("team_member_exists: هذا الحساب ضمن فريق المكتب أصلًا");
    }
    // السقف 10 حسابات إجمالًا بما فيها المالك.
    if (members.length + 1 >= OFFICE_TEAM_LIMIT) {
      throw new Error(`team_limit_reached: بلغ فريق مكتبك حد ${OFFICE_TEAM_LIMIT} حسابات`);
    }
    const member: OfficeTeamMember = {
      userId: targetId,
      fullName: mockProfiles[targetId].fullName,
      role: "member",
      joinedAt: new Date().toISOString(),
    };
    members.push(member);
    mockOfficeTeams.set(officeId, members);
    return { ...member };
  }

  async removeOfficeTeamMember(officeId: string, userId: string): Promise<boolean> {
    const office = this.mockOfficeOrThrow(officeId);
    if (office.ownerId !== this.currentUserId && !mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error("team_forbidden: إدارة الفريق متاحة لمالك المكتب فقط");
    }
    if (userId === office.ownerId) throw new Error("team_owner_locked: لا يمكن إزالة مالك المكتب من فريقه");
    const members = mockOfficeTeams.get(officeId) ?? [];
    const next = members.filter((m) => m.userId !== userId);
    mockOfficeTeams.set(officeId, next);
    return next.length !== members.length;
  }

  async getOfficeAdvancedAnalytics(officeId: string, days = 90): Promise<OfficeAdvancedAnalytics> {
    const office = this.mockOfficeOrThrow(officeId);
    const me = this.currentUserId;
    if (office.ownerId !== me && !this.mockIsOfficeTeamMember(officeId, me) && !mockProfiles[me]?.isAdmin) {
      throw new Error("analytics_forbidden: تحليلات المكتب متاحة لمالكه وفريقه فقط");
    }
    mockRequireOfficePlan(office);
    const span = Math.max(1, Math.min(365, Math.floor(days) || 90));
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (span - 1));
    const listings = mockListings.filter((l) => l.officeId === officeId);
    const rows = listings.map((l) => {
      const views = mockListingViews.filter(
        (v) => v.listingId === l.id && new Date(v.viewedAt).getTime() >= start.getTime()
      ).length;
      const favorites = [...mockFavorites].filter((k) => k.endsWith(`:${l.id}`)).length;
      const conversations = mockConversations.filter(
        (c) => c.listingId === l.id && new Date(c.createdAt).getTime() >= start.getTime()
      ).length;
      const deals = mockDeals.filter((d) => d.listingId === l.id).length;
      return { listingId: l.id, title: l.title, views, favorites, conversations, deals };
    });
    const daily: { date: string; views: number }[] = [];
    for (let i = 0; i < span; i++) {
      const day = new Date(start);
      day.setDate(start.getDate() + i);
      const key = day.toISOString().slice(0, 10);
      const ids = new Set(listings.map((l) => l.id));
      daily.push({
        date: key,
        views: mockListingViews.filter((v) => ids.has(v.listingId) && v.viewedAt.slice(0, 10) === key).length,
      });
    }
    const totalConversations = rows.reduce((s, r) => s + r.conversations, 0);
    const totalDeals = rows.reduce((s, r) => s + r.deals, 0);
    const totalViews = rows.reduce((s, r) => s + r.views, 0);
    return {
      days: span,
      totalViews,
      totalFavorites: rows.reduce((s, r) => s + r.favorites, 0),
      totalConversations,
      totalDeals,
      // نفس تعريف الخادم: محادثات/مشاهدات كنسبة مئوية.
      conversionRate: totalViews > 0 ? Math.round((totalConversations / totalViews) * 10000) / 100 : 0,
      daily,
      listings: rows.sort((a, b) => b.views - a.views),
    };
  }

  async setOfficeSlug(officeId: string, slug: string): Promise<string> {
    const office = this.mockOfficeOrThrow(officeId);
    if (office.ownerId !== this.currentUserId && !mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error("slug_forbidden: ضبط رابط المكتب متاح لمالكه فقط");
    }
    mockRequireOfficePlan(office);
    const normalized = slug.trim().toLowerCase();
    if (!OFFICE_SLUG_RE.test(normalized) || normalized.includes("--") || RESERVED_OFFICE_SLUGS.has(normalized)) {
      throw new Error("slug_invalid: الرابط حروف إنجليزية صغيرة وأرقام وشرطات مفردة، من 3 إلى 32 حرفًا");
    }
    if (mockOffices.some((o) => o.id !== officeId && o.slug?.toLowerCase() === normalized)) {
      throw new Error("slug_taken: هذا الرابط مستخدم لمكتب آخر — جرّب رابطًا مختلفًا");
    }
    office.slug = normalized;
    return normalized;
  }

  async resolveOfficeSlug(slug: string): Promise<string | null> {
    const normalized = slug.trim().toLowerCase();
    return mockOffices.find((o) => o.slug?.toLowerCase() === normalized)?.id ?? null;
  }

  async listAllListingsForAdmin(): Promise<Listing[]> {
    return [...mockListings];
  }

  async listAllOffices(): Promise<Office[]> {
    return Promise.all(mockOffices.map((o) => this.resolveMockOfficePremium(o)));
  }

  async listOfficesDirectory(): Promise<OfficeDirectoryItem[]> {
    const offices = (await this.listAllOffices()).filter((o) => !o.isHidden);
    const stats = new Map<string, { total: number; count: number }>();
    for (const r of mockOfficeReviews) {
      const cur = stats.get(r.officeId) ?? { total: 0, count: 0 };
      cur.total += r.rating;
      cur.count += 1;
      stats.set(r.officeId, cur);
    }
    const items: OfficeDirectoryItem[] = offices.map((o) => {
      const s = stats.get(o.id);
      return {
        office: o,
        rating: s && s.count > 0 ? s.total / s.count : 0,
        reviewCount: s?.count ?? 0,
      };
    });
    return rankOffices(items);
  }

  async getOfficePremiumMap(): Promise<Record<string, boolean>> {
    const offices = (await this.listAllOffices()).filter((o) => !o.isHidden);
    const map: Record<string, boolean> = {};
    for (const o of offices) map[o.id] = o.isPremium && (!o.premiumUntil || new Date(o.premiumUntil).getTime() > Date.now());
    return map;
  }

  async listAllProfiles(): Promise<Profile[]> {
    return Object.values(mockProfiles);
  }

  async listAllUsers(): Promise<Profile[]> {
    return Object.values(mockProfiles).map((p) => ({
      ...p,
      email: MOCK_USER_EMAILS[p.id] ?? p.email ?? null,
      moderationStatus: p.moderationStatus ?? "active",
      moderationNote: p.moderationNote ?? null,
      moderatedAt: p.moderatedAt ?? null,
    }));
  }

  async setUserStatus(
    targetUserId: string,
    action: "active" | "suspended" | "banned",
    note = ""
  ): Promise<void> {
    const actor = mockProfiles[this.currentUserId];
    if (!actor?.isAdmin) {
      throw new Error("moderation_admin_locked: only a platform admin may moderate users");
    }
    const target = mockProfiles[targetUserId];
    if (!target) throw new Error("target_not_found");
    if (action !== "active" && target.isAdmin) {
      throw new Error("cannot_moderate_admin: platform admins cannot be banned or suspended");
    }

    mockProfiles[targetUserId] = {
      ...target,
      moderationStatus: action,
      moderationNote: action === "active" ? null : note,
      moderatedAt: new Date().toISOString(),
    };

    if (action === "banned" || action === "suspended") {
      // تُغلق الإعلانات النشطة فورًا وتُخفى المكاتب — نفس العقوبة التي
      // ينفذها fn_moderate_user على الخادم.
      for (const l of mockListings) {
        if (l.ownerId === targetUserId) l.status = "closed";
      }
      for (const o of mockOffices) {
        if (o.ownerId === targetUserId) o.isHidden = true;
      }
    } else {
      for (const o of mockOffices) {
        if (o.ownerId === targetUserId) o.isHidden = false;
      }
    }
  }

  async syncProfileEmail(email: string): Promise<void> {
    const uid = this.currentUserId;
    if (!uid || !mockProfiles[uid]) return;
    mockProfiles[uid] = { ...mockProfiles[uid], email };
  }

  // --------------------------------------------------------------------------
  // مرآة mock للمستندات الآمنة + الأدوار + السجل المالي (بلا بيانات حقيقية —
  // تعمل فورًا وتُحدِث الحالة المحلية فقط).
  // --------------------------------------------------------------------------

  async registerPropertyDocument(input: {
    listingId: string;
    kind: PropertyDocumentKind;
    fileName: string;
    mime: string;
    sha256?: string | null;
    sizeBytes?: number;
  }): Promise<string> {
    // مرآة fn_register_property_document: نوع وامتداد وحجم ضمن القائمة فقط.
    const mime = (input.mime ?? "").toLowerCase();
    const ext = (input.fileName.split(".").pop() ?? "").toLowerCase();
    const extOk =
      (mime === "application/pdf" && ext === "pdf") ||
      (mime === "image/jpeg" && ["jpg", "jpeg", "jfif"].includes(ext)) ||
      (mime === "image/png" && ext === "png") ||
      (mime === "image/webp" && ext === "webp") ||
      (mime === "image/heic" && ext === "heic") ||
      (mime === "image/heif" && ext === "heif");
    if (!extOk) throw new Error("doc_file_type_forbidden: only PDF/JPEG/PNG/WebP/HEIC/HEIF documents are accepted");
    if ((input.sizeBytes ?? 0) > 10 * 1024 * 1024) throw new Error("doc_file_too_large: document exceeds the 10MB limit");
    const id = nextId("doc");
    mockDocuments.push({
      id,
      listingId: input.listingId,
      dealId: null,
      ownerId: this.currentUserId,
      kind: input.kind,
      fileName: input.fileName,
      filePath: `${this.currentUserId}/${id}/${input.fileName}`,
      mime: input.mime,
      sizeBytes: input.sizeBytes ?? 0,
      sha256: input.sha256 ?? null,
      status: "stored",
      rejectionReason: null,
      uploadedAt: new Date().toISOString(),
    });
    return id;
  }

  /** رفع وثيقة ملكية في وضع العرض (mock): يسجّل وصف المستند فقط. */
  async uploadPropertyDocument(input: {
    listingId: string;
    kind: PropertyDocumentKind;
    localUri: string;
    fileName?: string;
    mime?: string;
  }): Promise<PropertyDocument> {
    const list = mockListings.find((l) => l.id === input.listingId);
    if (!list) throw new Error("listing_not_found");
    // يوازي fn_user_may_manage_listing_docs: المالك أو وسيط مرخّص.
    const canManage =
      list.ownerId === this.currentUserId || Boolean(mockProfiles[this.currentUserId]?.isLicensedBroker);
    if (!canManage) {
      throw new Error("doc_listing_owner: only the listing owner (or a licensed broker under an exclusive agreement) may register documents");
    }
    if (input.kind === "authorization" && !mockProfiles[this.currentUserId]?.isLicensedBroker) {
      throw new Error("doc_authorization_role: only a licensed broker may register an authorization");
    }
    const id = await this.registerPropertyDocument({
      listingId: input.listingId,
      kind: input.kind,
      fileName: input.fileName ?? input.localUri.split("/").pop() ?? "document.jpg",
      mime: input.mime ?? "image/jpeg",
    });
    const doc = mockDocuments.find((d) => d.id === id);
    if (!doc) throw new Error("doc_not_found");
    return doc;
  }

  /** وضع العرض: لا يوجد كليشيه خادمي — يعيد علامة "مستند html" محلية. */
  renderDocumentUrl(docId: string, sessionToken: string): string {
    return `mock://render/${docId}?token=${encodeURIComponent(sessionToken)}`;
  }

  async linkDocumentToDeal(docId: string, dealId: string): Promise<void> {
    const doc = mockDocuments.find((d) => d.id === docId);
    if (!doc) throw new Error("doc_not_found");
    doc.dealId = dealId;
  }

  /** مرآة fn_user_may_view_document (المرحلة 14): مالك/مدير/طرف صفقة
   *  مقبولة العرض فأعلى على الإعلان أو مرتبطة بالمستند/محامٍ مكلَّف مقبول. */
  private mockMayViewDocument(doc: PropertyDocument): boolean {
    const me = this.currentUserId;
    if (doc.ownerId === me || mockProfiles[me]?.isAdmin) return true;
    const party = (d: (typeof mockDeals)[number]) => d.buyerId === me || d.sellerId === me;
    if (doc.dealId && mockDeals.some((d) => d.id === doc.dealId && party(d) && d.stage !== "cancelled")) return true;
    if (mockDeals.some((d) =>
      d.listingId === doc.listingId && party(d) &&
      ["offer_accepted", "deposit_paid", "contract_generated"].includes(d.stage))) return true;
    return mockLawyerAssignments.some((la) =>
      la.lawyerId === me && la.status === "accepted" &&
      mockDeals.some((d) => d.id === la.dealId && d.listingId === doc.listingId));
  }

  async myViewableDocuments(): Promise<PropertyDocument[]> {
    return mockDocuments.filter((d) => this.mockMayViewDocument(d));
  }

  async startDocumentView(docId: string, ttlSeconds = 600): Promise<DocumentViewSession> {
    const doc = mockDocuments.find((d) => d.id === docId);
    if (!doc) throw new Error("doc_not_found");
    if (!this.mockMayViewDocument(doc)) throw new Error("doc_forbidden: you are not entitled to view this document");
    const id = nextId("vsess");
    const me = mockProfiles[this.currentUserId];
    const session: DocumentViewSession = {
      sessionId: id,
      sessionToken: id,
      filePath: doc.filePath,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
      startedAt: new Date().toISOString(),
      fileName: doc.fileName,
      kind: doc.kind,
      dealId: doc.dealId,
      viewerName: me?.fullName ?? this.currentUserId,
      viewerRole: me?.id === doc.ownerId ? "owner" : "buyer",
    };
    mockViewSessions.push({ ...session, docId });
    return session;
  }

  async endDocumentView(sessionId: string): Promise<void> {
    const idx = mockViewSessions.findIndex((s) => s.sessionId === sessionId);
    if (idx >= 0) mockViewSessions.splice(idx, 1);
  }

  async closeDealSessions(dealId: string): Promise<void> {
    for (let i = mockViewSessions.length - 1; i >= 0; i--) {
      const doc = mockDocuments.find((d) => d.id === mockViewSessions[i].docId);
      if (doc?.dealId === dealId) mockViewSessions.splice(i, 1);
    }
  }

  /** رابط موقّع وهمي لملف شهود. */
  async getWitnessFileUrl(filePath: string, ttlSeconds: number): Promise<string> {
    return `witness://${filePath}?ttl=${ttlSeconds}`;
  }

  async inviteDealWitness(
    dealId: string,
    input: {
      fullName: string;
      nationality?: string;
      idNumber: string;
      idType?: IdentityType | null;
      photos?: { front?: { uri: string; mime?: string }; back?: { uri: string; mime?: string } };
    }
  ): Promise<{ witnessId: string; inviteToken: string; inviteUrl: string }> {
    if (!input.fullName.trim() || !input.idNumber.trim()) throw new Error("witness_fields_required");
    if (input.idType !== "national" && input.idType !== "passport") throw new Error("witness_id_type_required");
    // إثبات الشخصية إلزامي وقت الدعوة: وجهَا الهوية (صورة أو PDF).
    if (!input.photos?.front?.uri || !input.photos?.back?.uri) throw new Error("witness_docs_required");
    // مرآة 20261220: لا دعوة ثانية لنفس هوية الشاهد على نفس الصفقة
    // (رقم مُطبَّع lower/trim؛ المرفوض/الملغى لا يمنع إعادة الدعوة).
    // قبل قفل ما بعد التوقيع: الخادم يرفض المكرر داخل fn_invite_witness.
    const normId = input.idNumber.trim().toLowerCase();
    if (
      mockWitnessRows.some(
        (r) =>
          r.dealId === dealId &&
          r.idNumber.trim().toLowerCase() === normId &&
          r.status !== "rejected" &&
          r.status !== "revoked"
      )
    ) {
      throw new Error("witness_duplicate_identity");
    }
    // مرآة fn_invite_witness: بمجرد بدء ملف شاهد (توثيق بطاقة/توقيع/تحقق) تُغلق الدعوات الجديدة.
    const locked = mockWitnessRows.some(
      (r) => r.dealId === dealId && r.status !== "invited" && r.status !== "rejected"
    );
    if (locked) throw new Error("witness_locked_after_signature");
    if (mockWitnessExcluded(dealId, input.idNumber, null, this.currentUserId)) throw new Error("witness_not_independent");
    const token = makeInviteToken();
    const shift = (s: string) => (s.length <= 4 ? s : s.slice(0, 2) + "••••" + s.slice(-2));
    const row: MockWitnessRow = {
      id: nextId("witn"),
      dealId,
      fullName: input.fullName.trim(),
      nationality: input.nationality?.trim() || null,
      idType: input.idType,
      idNumber: input.idNumber.trim(),
      idNumberMasked: shift(input.idNumber.trim()),
      status: "invited",
      idPhotoFrontPath: input.photos.front.uri,
      idPhotoBackPath: input.photos.back.uri,
      signaturePath: null,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
      invitedBy: this.currentUserId,
      inviteToken: token,
    };
    mockWitnessRows.push(row);
    return {
      witnessId: row.id,
      inviteToken: token,
      inviteUrl: witnessInviteUrl(token),
    };
  }

  async listDealWitnesses(dealId: string): Promise<DealWitness[]> {
    return mockWitnessRows
      .filter((w) => w.dealId === dealId)
      .map(({ idNumber: _id, invitedBy: _ib, inviteToken: _it, ...pub }) => pub);
  }

  async verifyDealWitness(witnessId: string): Promise<void> {
    const w = mockWitnessRows.find((r) => r.id === witnessId);
    if (!w) throw new Error("witness_not_found");
    const me = mockProfiles[this.currentUserId];
    const isStaff =
      Boolean(me?.isAdmin) ||
      [...mockStaffRows.values()].some((m) => m.userId === this.currentUserId && !m.revokedAt);
    if (!isStaff) throw new Error("witness_verify_staff_only");
    if (mockWitnessExcluded(w.dealId, w.idNumber, this.currentUserId)) throw new Error("witness_not_independent");
    if (w.status !== "signed") throw new Error("witness_verify_requires_signature");
    w.status = "verified";
    w.verifiedBy = this.currentUserId;
  }

  async removeDealWitness(witnessId: string): Promise<void> {
    const idx = mockWitnessRows.findIndex((r) => r.id === witnessId);
    if (idx < 0) throw new Error("witness_not_found");
    const row = mockWitnessRows[idx];
    const deal = mockDeals.find((d) => d.id === row.dealId);
    const isParty = Boolean(deal && (deal.buyerId === this.currentUserId || deal.sellerId === this.currentUserId));
    if (row.invitedBy !== this.currentUserId && !isParty && !mockProfiles[this.currentUserId]?.isAdmin) {
      throw new Error("witness_remove_forbidden");
    }
    mockWitnessRows.splice(idx, 1);
  }

  async submitGuestWitness(input: {
    token: string;
    name: string;
    idNumber: string;
    idType: IdentityType | null;
    photos: { front?: string; back?: string };
    signature: string;
  }): Promise<void> {
    const row = mockWitnessRows.find((r) => r.inviteToken === input.token);
    if (!row) throw new Error("witness_token_invalid");
    if (row.status === "rejected") throw new Error("witness_rejected");
    if (row.fullName.trim().toLowerCase() !== input.name.trim().toLowerCase()) throw new Error("witness_identity_mismatch");
    if (row.idNumber !== input.idNumber.trim()) throw new Error("witness_identity_mismatch");
    if (input.idType !== "national" && input.idType !== "passport") throw new Error("witness_id_type_required");
    if ((!input.photos.front && !input.photos.back) || !input.signature) throw new Error("witness_files_required");
    if (mockWitnessExcluded(row.dealId, row.idNumber)) throw new Error("witness_not_independent");
    const agreedHash = mockAgreedContractHash(row.dealId);
    if (!agreedHash) throw new Error("witness_contract_hash_required");
    const contentHash = sha256Hex(new TextEncoder().encode(input.signature));
    if (mockWitnessRows.some((r) => r.id !== row.id && r.signatureContentHash === contentHash)) {
      throw new Error("witness_signature_content_reused");
    }
    if (row.status === "signed" || row.status === "verified") {
      // إعادة توقيع فقط لربط توقيع غير مربوط/مربوط بنسخة قديمة بالبصمة الحالية.
      if ((row.contractHash ?? null) === agreedHash && row.signatureContentHash) throw new Error("witness_already_signed");
      if (row.signatureContentHash === contentHash) throw new Error("witness_signature_content_reused");
    }
    const signPath = `witness/mock/${row.id}/signature-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
    if (mockWitnessRows.some((r) => r.id !== row.id && r.signaturePath === signPath)) {
      throw new Error("witness_signature_path_reused");
    }
    row.idType = input.idType;
    row.idPhotoFrontPath = "witness/mock/" + row.id + "/id_front.png";
    row.idPhotoBackPath = "witness/mock/" + row.id + "/id_back.png";
    row.signaturePath = signPath;
    row.signatureContentHash = contentHash;
    row.contractHash = agreedHash;
    row.verifiedBy = null;
    row.status = "signed";
  }

async videoCallEvent(dealId: string, event: "started" | "ended"): Promise<void> {
    localAuditLog.push({
      id: nextId("audit"),
      actorId: this.currentUserId,
      type: event === "started" ? "deal_video_call_started" : "deal_video_call_ended",
      metadata: { targetId: dealId, message: "" },
      createdAt: new Date().toISOString(),
    });
  }

  async setDealMeetingLink(dealId: string, link: string): Promise<void> {
    const trimmed = link.trim();
    if (!/^https?:\/\//i.test(trimmed)) throw new Error("meeting_link_invalid: الرابط يجب أن يبدأ بـ http(s)://");
    if (trimmed.length > 2048) throw new Error("meeting_link_invalid");
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("deal_not_found");
    const me = mockProfiles[this.currentUserId];
    if (!me?.isAdmin) throw new Error("meeting_link_forbidden: أدمن المنصة فقط يعيّن رابط الاجتماع");
    deal.meetingLink = trimmed;
    deal.updatedAt = new Date().toISOString();
    localAuditLog.push({
      id: nextId("audit"),
      actorId: this.currentUserId,
      type: "deal_meeting_link_set",
      metadata: { targetId: dealId, message: "" },
      createdAt: new Date().toISOString(),
    });
  }

  async markWitnessPresent(witnessId: string): Promise<void> {
    const me = mockProfiles[this.currentUserId];
    if (!me?.isAdmin) throw new Error("meeting_staff_only: المشغّل فقط يثبت الحضور");
    const row = mockWitnessRows.find((r) => r.id === witnessId);
    if (!row) throw new Error("witness_not_found");
    if (row.status === "rejected") throw new Error("witness_rejected");
    row.presentAtMeeting = true;
    localAuditLog.push({
      id: nextId("audit"),
      actorId: this.currentUserId,
      type: "witness_meeting_present",
      metadata: { targetId: witnessId, message: "" },
      createdAt: new Date().toISOString(),
    });
  }

  async confirmMeetingHeld(dealId: string): Promise<void> {
    const me = mockProfiles[this.currentUserId];
    if (!me?.isAdmin) throw new Error("meeting_staff_only: المشغّل فقط يؤكد إقامة الاجتماع");
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("deal_not_found");
    if (!deal.meetingLink) throw new Error("meeting_not_scheduled: عيّن رابط الاجتماع أولًا");
    const present = mockWitnessRows.filter(
      (r) => r.dealId === dealId && r.presentAtMeeting === true
    ).length;
    if (present < 2) throw new Error("meeting_two_witnesses_required: يشترط إثبات حضور شاهدين على الأقل");
    deal.meetingHeld = true;
    deal.meetingHeldAt = new Date().toISOString();
    deal.meetingHeldBy = this.currentUserId;
    deal.updatedAt = new Date().toISOString();
    localAuditLog.push({
      id: nextId("audit"),
      actorId: this.currentUserId,
      type: "deal_meeting_held",
      metadata: { targetId: dealId, message: "" },
      createdAt: new Date().toISOString(),
    });
  }

  async ensureDealMeeting(dealId: string): Promise<string> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("deal_not_found");
    const me = this.currentUserId;
    const isLawyer = mockLawyerAssignments.some((a) => a.dealId === dealId && a.lawyerId === me && a.status === "accepted");
    const isStaff = mockProfiles[me]?.isAdmin === true;
    if (me !== deal.buyerId && me !== deal.sellerId && !isLawyer && !isStaff) throw new Error("meeting_forbidden");
    if (!["offer_accepted", "deposit_paid", "contract_generated"].includes(deal.stage)) throw new Error("meeting_stage");
    if (!deal.meetingLink) {
      const room = "mrw-" + Math.random().toString(16).slice(2).padEnd(16, "0") + Math.random().toString(16).slice(2).padEnd(16, "0");
      deal.meetingLink = `https://p2p.mirotalk.com/join?room=${room}`;
      deal.updatedAt = new Date().toISOString();
    }
    return deal.meetingLink;
  }

  async getGuestWitnessInvite(
    token: string
  ): Promise<{ id: string; dealId: string; fullName: string; nationality: string | null; idType: IdentityType | null; status: string; meetingLink: string | null }> {
    const row = mockWitnessRows.find((r) => r.inviteToken === token);
    if (!row) throw new Error("witness_token_invalid");
    return {
      id: row.id,
      dealId: row.dealId,
      fullName: row.fullName,
      nationality: row.nationality,
      idType: row.idType ?? null,
      status: row.status,
      meetingLink: mockDeals.find((d) => d.id === row.dealId)?.meetingLink ?? null,
    };
  }

  async saveMyIdentity(input: { idType: IdentityType; idNumber: string; front: string; back: string }): Promise<void> {
    if (input.idType !== "national" && input.idType !== "passport") throw new Error("identity_id_type_required");
    if (!input.idNumber.trim()) throw new Error("identity_fields_required");
    if (!input.front || !input.back) throw new Error("identity_photos_required");
const num = input.idNumber.trim();
    const shift = (s: string) => (s.length <= 4 ? s : s.slice(0, 2) + "••••" + s.slice(-2));
    mockProfileIdentities[this.currentUserId] = {
      idType: input.idType,
      idNumber: num,
      idNumberMasked: shift(num),
      frontPath: `identity/mock/${this.currentUserId}/id_front.png`,
      backPath: `identity/mock/${this.currentUserId}/id_back.png`,
      savedAt: new Date().toISOString(),
      verified: true,
    };
  }

  async getOwnIdentityStatus(): Promise<{ idType: IdentityType | null; masked: string | null; saved: boolean; verified: boolean }> {
    const id = mockProfileIdentities[this.currentUserId];
    return id
      ? { idType: id.idType, masked: id.idNumberMasked, saved: true, verified: id.verified }
      : { idType: null, masked: null, saved: false, verified: false };
  }

  async listDealIdentitySlots(dealId: string): Promise<PartyIdentitySlot[]> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("deal_not_found");
    const me = mockProfiles[this.currentUserId];
    const assigned = mockLawyerAssignments.find((a) => a.dealId === dealId && a.status === "accepted");
    const isEntitled =
      deal.buyerId === this.currentUserId ||
      deal.sellerId === this.currentUserId ||
      (assigned?.lawyerId === this.currentUserId) ||
      Boolean(me?.isAdmin);
    if (!isEntitled) throw new Error("deal_not_found");
    const slotFor = (userId: string, role: "seller" | "buyer" | "lawyer") => {
      const id = mockProfileIdentities[userId];
      return {
        userId,
        role,
        fullName: mockProfiles[userId]?.fullName ?? null,
        idType: id?.idType ?? null,
        idNumberMasked: id?.idNumberMasked ?? null,
        saved: Boolean(id),
        verified: Boolean(id?.verified),
      };
    };
    const slots: PartyIdentitySlot[] = [
      slotFor(deal.sellerId, "seller"),
      slotFor(deal.buyerId, "buyer"),
    ];
    if (assigned && assigned.status === "accepted") {
      slots.push(slotFor(assigned.lawyerId, "lawyer"));
    }
    return slots;
  }

  async getDealContractIdentities(dealId: string): Promise<ContractIdentity[]> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("deal_not_found");
    const me = mockProfiles[this.currentUserId];
    const assigned = mockLawyerAssignments.find((a) => a.dealId === dealId && a.status === "accepted");
    const isEntitled =
      deal.buyerId === this.currentUserId ||
      deal.sellerId === this.currentUserId ||
      (assigned?.lawyerId === this.currentUserId) ||
      Boolean(me?.isAdmin);
    if (!isEntitled) throw new Error("contract_identities_forbidden");
    const idFor = (userId: string, role: ContractIdentity["role"]): ContractIdentity => {
      const id = mockProfileIdentities[userId];
      return { role, idType: id?.idType ?? null, idNumber: id?.idNumber ?? null };
    };
    const out: ContractIdentity[] = [
      idFor(deal.sellerId, "seller"),
      idFor(deal.buyerId, "buyer"),
    ];
    if (assigned && assigned.status === "accepted") {
      out.push(idFor(assigned.lawyerId, "lawyer"));
    }
    return out;
  }

  async getDocumentSignedUrl(filePath: string, ttlSeconds: number): Promise<string> {
    return `mock://signed/${encodeURIComponent(filePath)}?ttl=${ttlSeconds}`;
  }

  async getLawyerDocumentSignedUrl(filePath: string, ttlSeconds: number): Promise<string> {
    return `mock://signed/${encodeURIComponent(filePath)}?ttl=${ttlSeconds}`;
  }

  async myStaffRoles(): Promise<PlatformStaffRole[]> {
    const roles: PlatformStaffRole[] = [];
    if (mockProfiles[this.currentUserId]?.isAdmin) roles.push("admin");
    for (const m of mockStaffRows.values()) {
      if (m.userId === this.currentUserId && !m.revokedAt) roles.push(m.role);
    }
    return [...new Set(roles)];
  }

  async myStaffServices(): Promise<string[]> {
    let services: string[] = [];
    let hasAll = mockProfiles[this.currentUserId]?.isAdmin === true;
    for (const m of mockStaffRows.values()) {
      if (m.userId !== this.currentUserId || m.revokedAt) continue;
      if (m.service === "") hasAll = true;
      else services.push(m.service);
    }
    if (hasAll) {
      services = [...new Set([...services, "meetings", "whatsapp", "financial", "listings", "users"])];
    }
    return [...new Set(services)];
  }

  async listStaff(): Promise<PlatformStaffMember[]> {
    return [...mockStaffRows.values()];
  }

  async grantStaff(userId: string, role: PlatformStaffRole, service?: string): Promise<void> {
    const svc = service ?? "";
    // مرآة fn_staff_grant (20261204): تفويض حساس بلا هوية مسجلة مرفوض.
    if ((role === "admin" || role === "verifier" || svc === "" || svc === "financial" || svc === "meetings")
        && !mockProfileIdentities[userId]?.idNumber?.trim()) {
      throw new Error("staff_sensitive_identity_required");
    }
    mockStaffRows.set(`${userId}:${role}`, {
      userId,
      email: MOCK_USER_EMAILS[userId] ?? userId,
      fullName: mockProfiles[userId]?.fullName ?? MOCK_USER_EMAILS[userId] ?? userId,
      role,
      service: svc,
      grantedAt: new Date().toISOString(),
      revokedAt: null,
    });
  }

  async revokeStaff(userId: string, role: PlatformStaffRole): Promise<void> {
    const key = `${userId}:${role}`;
    const m = mockStaffRows.get(key);
    if (m) mockStaffRows.set(key, { ...m, revokedAt: new Date().toISOString() });
  }

  async recordWhatsAppLead(listingId: string, channel: WhatsAppLead["channel"]): Promise<WhatsAppLead> {
    const lead: WhatsAppLead = {
      id: nextId("walead"),
      listingId,
      actorId: this.currentUserId,
      channel,
      createdAt: new Date().toISOString(),
    };
    mockWhatsAppLeads.push(lead);
    return lead;
  }

  async listWhatsAppLeads(): Promise<WhatsAppLead[]> {
    // مرآة الخادم الحيّ: تُشترط خدمة 'whatsapp' تحديدًا (لا مجرد أي دور كادر).
    const services = await this.myStaffServices();
    if (!services.includes("whatsapp")) return [];
    return [...mockWhatsAppLeads].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getAdvertiserContactPhone(listingId: string): Promise<string | null> {
    // مرآة fn_staff_contact_phone: خدمة واتساب + إعلان معرّف. الرقم لا يُقرأ
    // من mockProfiles مباشرةً (profiles_public لا يحمل phone في الإنتاج).
    const services = await this.myStaffServices();
    if (!services.includes("whatsapp")) return null;
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing || listing.ownerId === this.currentUserId) return null;
    const phone = mockProfiles[listing.ownerId]?.phone ?? null;
    return phone && phone.trim() !== "" ? phone : null;
  }

  async setMyWhatsapp(phone: string): Promise<Profile> {
    // مرآة profiles_update_own: تعديل ذاتي فقط — لا معرّف مستخدم آخر.
    const clean = phone.trim();
    if (clean.length < 9) throw new Error("invalid_phone");
    const existing = mockProfiles[this.currentUserId];
    if (!existing) throw new Error("profile_not_found");
    const updated: Profile = { ...existing, phone: clean };
    mockProfiles[this.currentUserId] = updated;
    return updated;
  }

  async saveBankAccount(input: {
    account: string;
    iban?: string | null;
    bankName: string;
    holder: string;
  }): Promise<string> {
    const lite: BankAccountLite = {
      bankName: input.bankName,
      accountHolder: input.holder,
      last4: input.account.replace(/[^0-9]/g, "").slice(-4),
      isVerified: false,
    };
    mockBankAccounts.set(this.currentUserId, lite);
    return this.currentUserId;
  }

  async myBankLast4(): Promise<BankAccountLite[]> {
    const lite = mockBankAccounts.get(this.currentUserId);
    return lite ? [lite] : [];
  }

  async dealReceivingAccounts(dealId: string): Promise<BankAccountForDeal[]> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) return [];
    const out: BankAccountForDeal[] = [];
    const seller = mockBankAccounts.get(deal.sellerId);
    if (seller) out.push({ ...seller, party: "seller" });
    const law = mockLawyerAssignments.find((a) => a.dealId === dealId && a.status === "accepted");
    if (law) {
      const lawyerBank = mockBankAccounts.get(law.lawyerId);
      if (lawyerBank) out.push({ ...lawyerBank, party: "lawyer" });
    }
    return out;
  }

  async dealReceivingAccountsFull(dealId: string): Promise<BankAccountFullForDeal[]> {
    if (!this.isCurrentUserAdmin()) {
      throw new Error("bank_full_admin_only");
    }
    const masked = await this.dealReceivingAccounts(dealId);
    return masked.map((m) => ({
      ...m,
      accountFull: mockBankFull.get(dealId) ?? "00000000" + m.last4,
      ibanFull: null,
    }));
  }

  private isCurrentUserAdmin(): boolean {
    return Boolean(mockProfiles[this.currentUserId]?.isAdmin);
  }

  async savePlatformBankAccount(input: {
    account: string;
    iban?: string | null;
    bankName: string;
    holder: string;
    shortRef?: string | null;
    qrPayload?: string | null;
  }): Promise<string> {
    if (!this.isCurrentUserAdmin()) {
      throw new Error("bank_platform_admin_only: registering the platform escrow account requires the platform admin");
    }
    const lite: PlatformBankAccount = {
      bankName: input.bankName,
      accountHolder: input.holder,
      accountFull: input.account,
      ibanFull: input.iban ?? null,
      last4: input.account.replace(/[^0-9]/g, "").slice(-4),
      shortRef: input.shortRef ?? null,
      qrPayload: input.qrPayload ?? null,
    };
    mockPlatformBank = lite;
    return "platform";
  }

  async platformBankAccount(): Promise<PlatformBankAccount | null> {
    return mockPlatformBank;
  }

  async createTransaction(input: {
    dealId: string;
    kind: FinancialTxnKind;
    direction: FinancialTxnDirection;
    amount: number;
    purpose?: string | null;
    currency?: string;
  }): Promise<string> {
    // مرآة fn_txn_create: قياس الدفع بالثمن — لا دفع زائد عن offer_amount في
    // صفقة البيع (كمشتري)، حتى لا يُردّ المال على المشتري بعد اكتمال الثمن.
    const deal = mockDeals.find((d) => d.id === input.dealId);
    if (!deal) throw new Error("txn_no_deal");
    // مرآة حارس fn_guard_financial_txn_currency: عملة الصفقة = عملة إعلانها؛
    // لا خلط عملات ولا افتراضي ثابت.
    const txnListing = mockListings.find((l) => l.id === deal.listingId);
    const dealCurrency = txnListing?.currency ?? "";
    if (!dealCurrency) throw new Error("txn_currency_unknown: عملة إعلان الصفقة غير محددة");
    if (input.currency && input.currency !== dealCurrency) {
      throw new Error(`txn_currency_mismatch: عملة المعاملة ${input.currency} لا تطابق عملة الإعلان ${dealCurrency}`);
    }
    const buyable = input.kind === "deposit" || input.kind === "purchase_price" || input.kind === "rent_security_deposit" || input.kind === "rent_advance";
    // P1 — مرآة حارس fn_txn_create: لا يفتح المشتري مالَ الضمان قبل اعتماد
    // توثيق العقار (property_verifications verified لإعلان الصفقة).
    if (buyable) {
      const verifiedDocs = mockPropertyVerifications.some(
        (v) => v.listingId === deal.listingId && v.status === "verified"
      );
      if (!verifiedDocs) {
        throw new Error("txn_verification_required: توثيق العقار غير معتمد؛ لا يمكن فتح الضمان قبل التوثيق");
      }
    }
    if (deal.dealType === "sale" && (input.kind === "deposit" || input.kind === "purchase_price")) {
      if (!deal.offerAmount || deal.offerAmount <= 0) {
        throw new Error("txn_no_offer_amount: لا يمكن تسجيل دفع بيع قبل مبلغ عرض مقبول");
      }
      if (input.kind === "deposit" && input.amount > Math.round(deal.offerAmount * 0.1 * 100) / 100) {
        throw new Error(`txn_deposit_ratio: العربون ${input.amount} يتجاوز سقف 10% من مبلغ العرض ${deal.offerAmount}`);
      }
      const held = mockTxns
        .filter((t) => t.dealId === input.dealId && t.direction === "in" && !t.isVoid && t.status !== "rejected" && t.status !== "refunded" && t.currency === dealCurrency)
        .reduce((s, t) => s + t.amount, 0);
      if (held + input.amount > deal.offerAmount) {
        throw new Error(`txn_overpay: الدفع ${held + input.amount} يتجاوز مبلغ العرض ${deal.offerAmount}`);
      }
    }
    if (deal.dealType === "rent" && (input.kind === "rent_security_deposit" || input.kind === "rent_advance")) {
      // مرحلة 13: offerAmount أجرة شهرية؛ التأمين سقفه depositMonths × الشهري
      // (لا 10%)، والمقدم الشهر الأول فقط، والإجمالي التأمين + الشهر الأول.
      if (!deal.offerAmount || deal.offerAmount <= 0) {
        throw new Error("txn_no_offer_amount: لا يمكن تسجيل دفع إيجار قبل مبلغ عرض مقبول");
      }
      if (!hasCompleteLeaseTerms(deal)) {
        throw new Error("rent_terms_missing: لا شروط إيجار متفق عليها بعد");
      }
      const activeSum = (kind?: string) =>
        mockTxns
          .filter((t) => t.dealId === input.dealId && t.direction === "in" && !t.isVoid && t.status !== "rejected" && t.status !== "refunded" && t.currency === dealCurrency && (kind == null || t.kind === kind))
          .reduce((sum, t) => sum + t.amount, 0);
      if (input.kind === "rent_security_deposit") {
        const cap = rentSecurityAmount(deal.offerAmount, deal.depositMonths);
        if (cap <= 0 || input.amount > cap) {
          throw new Error(`txn_deposit_ratio: تأمين الإيجار ${input.amount} يتجاوز السقف المتفق عليه ${cap} (${deal.depositMonths ?? 0} شهر × الأجرة الشهرية)`);
        }
      }
      if (input.kind === "rent_advance" && activeSum("rent_advance") + input.amount > deal.offerAmount) {
        throw new Error(`txn_overpay: مقدم الإيجار يتجاوز أجرة الشهر الأول ${deal.offerAmount}`);
      }
      const requiredHeld = rentRequiredHeld(deal.offerAmount, deal.depositMonths);
      if (activeSum() + input.amount > requiredHeld) {
        throw new Error(`txn_overpay: الدفع ${activeSum() + input.amount} يتجاوز التأمين + الشهر الأول ${requiredHeld}`);
      }
    }
    const id = nextId("txn");
    mockTxns.push({
      id,
      dealId: input.dealId,
      txnRef: `TXN-MOCK-${id}`,
      paymentReference: `AQ${String(mockTxns.length + 1).padStart(8, "0")}`,
      paymentExpiresAt: input.direction === "in" ? new Date(Date.now() + 72 * 3600_000).toISOString() : null,
      bankReference: null,
      provider: "manual_bank_transfer",
      kind: input.kind,
      direction: input.direction,
      amount: input.amount,
      currency: dealCurrency,
      purpose: input.purpose ?? null,
      status: "pending",
      proofPath: null,
      proofSha256: null,
      sellerReceiptPath: null,
      sellerReceiptSha256: null,
      sellerAckText: null,
      sellerAckAt: null,
      depositSentAt: null,
      depositSentBy: null,
      depositSentProofPath: null,
      depositSentNote: null,
      verifiedBy: null,
      verifiedAt: null,
      verifiedNote: null,
      approvedReleaseAt: null,
      releasedBy: null,
      releasedAt: null,
      releaseNote: null,
      rejectedBy: null,
      rejectedAt: null,
      rejectedReason: null,
      isVoid: false,
      voidReason: null,
      correctionOf: null,
      createdBy: this.currentUserId,
      createdAt: new Date().toISOString(),
    });
    return id;
  }

  async uploadTransactionProof(txnId: string, proofPath: string, sha: string, bankReference: string): Promise<void> {
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t) throw new Error("txn_no_txn");
    if (!/^[0-9a-f]{64}$/.test(sha ?? "")) throw new Error("txn_proof_sha_required");
    const bankRef = normalizeBankReference(bankReference);
    if (!bankRef) throw new Error("txn_bank_reference_required");
    if (t.status === "pending" && t.paymentExpiresAt && new Date(t.paymentExpiresAt).getTime() < Date.now()) {
      t.status = "expired";
      throw new Error("txn_payment_expired");
    }
    if (mockTxns.some((x) => x.id !== txnId && !x.isVoid && x.status !== "rejected" && (x.proofSha256 === sha || x.bankReference === bankRef))) {
      throw new Error("txn_proof_duplicate");
    }
    t.proofPath = proofPath;
    t.proofSha256 = sha;
    t.bankReference = bankRef;
    t.status = "proof_uploaded";
  }

  async getTransactionProofUrl(filePath: string | null, _ttlSeconds = 600): Promise<string | null> {
    if (!filePath) return null;
    const t = mockTxns.find(
      (x) => x.proofPath === filePath || x.sellerReceiptPath === filePath
    );
    if (!t) return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    return `mock://proof/${t.id}`;
  }

  async storeTransactionProof(txnId: string, base64: string, _mime: string | undefined, bankReference: string): Promise<void> {
    const path = `mock-proof/${txnId}.jpg`;
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    await this.uploadTransactionProof(txnId, path, sha256Hex(bytes), bankReference);
  }

  async verifyTransaction(txnId: string, accept: boolean, note?: string | null, checklist?: { amountMatches: boolean; referenceMatches: boolean; accountMatches: boolean }): Promise<void> {
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t) throw new Error("txn_no_txn");
    if (accept) {
      if (!t.proofPath || !t.proofSha256 || !t.bankReference) throw new Error("txn_proof_required");
      if (!checklist || !verificationChecklistComplete(checklist)) throw new Error("txn_verify_checklist");
      t.status = "verified";
      t.verifiedBy = this.currentUserId;
      t.verifiedAt = new Date().toISOString();
      t.verifiedNote = note ?? null;
    } else {
      if (!note?.trim()) throw new Error("txn_reject_reason_required");
      t.status = "rejected";
      t.rejectedBy = this.currentUserId;
      t.rejectedAt = new Date().toISOString();
      t.rejectedReason = note ?? null;
    }
  }

  async approveRelease(txnId: string, role: DealApprovalRole, note?: string | null): Promise<void> {
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t) throw new Error("txn_no_txn");
    mockApprovals.push({
      id: nextId("appr"),
      dealId: t.dealId,
      txnId: t.id,
      approverId: this.currentUserId,
      role,
      termsSnapshot: {},
      termsHash: null,
      approverNote: note ?? null,
      createdAt: new Date().toISOString(),
    });
    t.status = "approved_for_release";
    t.approvedReleaseAt = new Date().toISOString();
  }

  async releaseTransaction(txnId: string, note?: string | null): Promise<void> {
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t) throw new Error("txn_no_txn");
    // مرآة fn_txn_release: أموال المشتري المحفوظة المحققة تخرج فقط عبر
    // تسجيل التوزيع (payoutEscrow) — لا قناة إفراج موازية تُفرغ الضمان.
    if (t.direction === "in" && !t.isVoid && (t.status === "verified" || t.status === "approved_for_release")) {
      throw new Error("txn_release_split_locked: الأموال المحفوظة تخرج عبر تسجيل التوزيع فقط (payoutEscrow)");
    }
    t.status = "released";
    t.releasedBy = this.currentUserId;
    t.releasedAt = new Date().toISOString();
    t.releaseNote = note ?? null;
  }

  async refundTransaction(txnId: string, reason: string): Promise<void> {
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t) throw new Error("txn_no_txn");
    t.status = "refund_pending";
    t.verifiedNote = `refund: ${reason}`;
  }

  async markTxnForfeited(txnId: string, note?: string): Promise<void> {
    // سياسة الاسترداد (قرار احمد 2026-12-14): لا مصادرة أبدًا — مرآة الخادم.
    const profile = mockProfiles[this.currentUserId];
    if (!profile?.isAdmin) throw new Error("txn_forfeit_operator_only");
    throw new Error("txn_forfeit_abolished: deposit is always refunded to the buyer");
  }

  async markRefunded(txnId: string, proofPath: string): Promise<void> {
    // مرآة fn_txn_mark_refunded: إثبات التحويل الخارجي إلزامي لإغلاق الاسترداد.
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t) throw new Error("txn_no_txn");
    if (!proofPath || !proofPath.trim()) throw new Error("refund_proof_required: attach the refund transfer proof");
    t.status = "refunded";
    t.proofPath = proofPath;
    t.releasedBy = this.currentUserId;
    t.releasedAt = new Date().toISOString();
  }

  async storeRefundProof(txnId: string, base64: string, _mime = "image/jpeg"): Promise<void> {
    const path = `mock-proof/refund-${txnId}.jpg`;
    await this.markRefunded(txnId, path);
  }

  async uploadSellerReceipt(txnId: string, receiptPath: string, ackText: string, _sha?: string | null, ackSignature?: string | null): Promise<void> {
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t) throw new Error("txn_no_txn");
    const deal = mockDeals.find((d) => d.id === t.dealId);
    if (!deal) throw new Error("txn_no_txn");
    // مرآة fn_txn_upload_seller_receipt: البائع (أو المشغّل/المدير) فقط، وللأموال
    // الواردة المحفوظة (verified/approved_for_release) غير المعدولة قبل العقد النهائي.
    const isStaff = mockProfiles[this.currentUserId]?.isAdmin === true;
    if (this.currentUserId !== deal.sellerId && !isStaff) {
      throw new Error("seller_receipt_seller_only: only the seller (or staff) may certify receipt");
    }
    if (t.direction !== "in" || t.isVoid || t.status !== "verified" && t.status !== "approved_for_release") {
      throw new Error("seller_receipt_state: only held inbound funds may be certified before the final contract");
    }
    const text = (ackText ?? "").trim();
    if (!text) throw new Error("seller_receipt_ack_required: attach the legal acknowledgment text");
    // الإقرار بلا توقيع لا يثبت أن المُقرّ هو البائع نفسه — مطابق للخادم.
    const signature = (ackSignature ?? "").trim();
    if (!signature) throw new Error("seller_receipt_signature_required: the seller must sign the acknowledgment of receipt");
    t.sellerReceiptPath = receiptPath;
    t.sellerReceiptSha256 = _sha ?? null;
    t.sellerAckText = text;
    t.sellerAckSignature = signature;
    t.sellerAckAt = new Date().toISOString();
  }

  async storeSellerReceipt(_txnId: string, _base64: string, _ackText: string, _mime = "image/jpeg", _ackSignature?: string | null): Promise<void> {
    throw new Error("seller_receipt_legacy_disabled: seller receipt before the signed-contract payout is disabled; use payout receipt confirmation after transfer");
  }

  async markDepositSent(_txnId: string, _proofPath: string, _note?: string | null, _allowResend = false): Promise<void> {
    throw new Error("deposit_sent_legacy_disabled: the deposit is not transferred to the seller separately");
  }

  async storeDepositSent(_txnId: string, _base64: string, _note?: string | null, _mime = "image/jpeg"): Promise<void> {
    throw new Error("deposit_sent_legacy_disabled: the deposit is not transferred to the seller separately");
  }

  async voidTransaction(txnId: string, reason: string): Promise<string> {
    const t = mockTxns.find((x) => x.id === txnId);
    if (!t) throw new Error("txn_no_txn");
    t.isVoid = true;
    t.voidReason = reason;
    const id = nextId("txn");
    mockTxns.push({
      ...t,
      id,
      txnRef: null,
      kind: "correction",
      direction: t.direction === "in" ? "out" : "in",
      status: "verified",
      purpose: `تصحيح معكوس لأصل ${t.txnRef ?? t.id}`,
      correctionOf: t.id,
      isVoid: false,
      createdBy: this.currentUserId,
      createdAt: new Date().toISOString(),
    });
    return id;
  }

  async raiseDealDispute(dealId: string, reason: string): Promise<void> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (deal) {
      deal.disputeReason = reason;
      deal.disputeRaisedBy = this.currentUserId;
      deal.disputeResolvedAt = null;
    }
  }

  async resolveDealDispute(dealId: string, resolution: string): Promise<void> {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (deal) {
      deal.disputeResolution = resolution;
      deal.disputeResolvedAt = new Date().toISOString();
    }
  }

  async cancelDeal(dealId: string, reason: string): Promise<void> {
    // مرآة fn_deal_cancel: سبب إلزامي، الأطراف أو المشغل، لا إلغاء للموزَّعة،
    // وتحويل المحفوظ/المعتمد إلى بانتظار الاسترداد تلقائيًا.
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("txn_no_deal");
    if (!reason || !reason.trim()) throw new Error("cancel_reason_required");
    const profile = mockProfiles[this.currentUserId];
    const isStaff = profile?.isAdmin === true;
    if (!isStaff && this.currentUserId !== deal.buyerId && this.currentUserId !== deal.sellerId) {
      throw new Error("cancel_role");
    }
    if (deal.stage === "cancelled") throw new Error("cancel_already");
    if (deal.escrowStatus === "disbursed") throw new Error("cancel_disbursed");
    for (const t of mockTxns) {
      if (t.dealId === dealId && !t.isVoid && (t.status === "verified" || t.status === "approved_for_release")) {
        t.status = "refund_pending";
        t.verifiedNote = t.verifiedNote ?? `cancel: ${reason.trim()}`;
      }
    }
    deal.stage = "cancelled";
    deal.cancelReason = reason.trim();
    deal.escrowStatus = "none";
    deal.updatedAt = new Date().toISOString();
  }

  /** ينفّذ الإلغاء فعليًا: كل المحفوظ يرجع للمشتري دائمًا (لا مصادرة)،
   * ويرفض ما زال قيد الانتظار، ويقفل الصفقة. مرآة fn_deal_cancel_execute. */
  private mockExecuteCancel(dealId: string, reason: string, outcome: "refund" | "forfeit" | null) {
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("txn_no_deal");
    if (deal.stage === "cancelled") throw new Error("cancel_already");
    if (deal.escrowStatus === "disbursed") throw new Error("cancel_disbursed");
    for (const t of mockTxns) {
      if (t.dealId === dealId && !t.isVoid && (t.status === "verified" || t.status === "approved_for_release")) {
        t.status = "refund_pending"; // العربون يرجع للمشتري في كل الحالات
      } else if (t.dealId === dealId && !t.isVoid && t.status === "pending") {
        t.status = "rejected";
      }
    }
    deal.stage = "cancelled";
    deal.cancelReason = reason.trim();
    deal.escrowStatus = "none";
    deal.updatedAt = new Date().toISOString();
  }

  private mockHasHeldFunds(dealId: string): boolean {
    return mockTxns.some(
      (t) => t.dealId === dealId && !t.isVoid && (t.status === "verified" || t.status === "approved_for_release")
    );
  }

  private static readonly CANCEL_CAUSE_OUTCOME: Record<DealCancelCause, "refund" | "forfeit"> = {
    mutual_agreement: "refund",
    seller_fault: "refund",
    sale_impossible: "refund",
    agreed_condition: "refund",
    contract_void: "refund",
    buyer_withdrawal: "refund",
    buyer_default: "refund",
  };

  async requestDealCancellation(dealId: string, cause: DealCancelCause, reason: string): Promise<string> {
    if (!reason || !reason.trim()) throw new Error("cancel_reason_required");
    const deal = mockDeals.find((d) => d.id === dealId);
    if (!deal) throw new Error("txn_no_deal");
    const isBuyer = this.currentUserId === deal.buyerId;
    const isSeller = this.currentUserId === deal.sellerId;
    if (!isBuyer && !isSeller) throw new Error("cancel_role");
    if (deal.stage === "cancelled") throw new Error("cancel_already");
    if (deal.escrowStatus === "disbursed") throw new Error("cancel_disbursed");
    if (deal.disputeReason && !deal.disputeResolvedAt) throw new Error("cancel_disputed");
    const buyerCauses: DealCancelCause[] = ["mutual_agreement", "seller_fault", "sale_impossible", "agreed_condition", "contract_void", "buyer_withdrawal"];
    const sellerCauses: DealCancelCause[] = ["mutual_agreement", "seller_fault", "sale_impossible", "contract_void", "buyer_default"];
    if (isBuyer && !buyerCauses.includes(cause)) throw new Error("cancel_cause_invalid");
    if (isSeller && !sellerCauses.includes(cause)) throw new Error("cancel_cause_invalid");
    if (mockCancellationRequests.some((r) => r.dealId === dealId && (r.status === "pending" || r.status === "contested"))) {
      throw new Error("cancel_request_open");
    }
    const req: DealCancellationRequest = {
      id: `cxr_${Math.random().toString(36).slice(2, 10)}`,
      dealId,
      requestedBy: this.currentUserId,
      cause,
      reason: reason.trim(),
      status: "pending",
      outcome: null,
      respondedBy: null,
      respondedAt: null,
      responseNote: null,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: new Date().toISOString(),
    };
    mockCancellationRequests.push(req);
    const held = this.mockHasHeldFunds(dealId);
    const autoOutcome =
      !held ? null : isBuyer && cause === "buyer_withdrawal" ? "refund" : isSeller && cause === "seller_fault" ? "refund" : null;
    if (!held || autoOutcome) {
      req.status = "executed";
      req.outcome = autoOutcome;
      this.mockExecuteCancel(dealId, req.reason, autoOutcome);
    }
    return req.id;
  }

  async respondToCancellationRequest(requestId: string, accept: boolean, note?: string): Promise<void> {
    const req = mockCancellationRequests.find((r) => r.id === requestId);
    if (!req) throw new Error("cancel_request_not_found");
    const deal = mockDeals.find((d) => d.id === req.dealId);
    if (!deal) throw new Error("txn_no_deal");
    if (this.currentUserId === req.requestedBy || ![deal.buyerId, deal.sellerId].includes(this.currentUserId)) {
      throw new Error("cancel_respond_role");
    }
    if (req.status !== "pending") throw new Error("cancel_request_state");
    req.respondedBy = this.currentUserId;
    req.respondedAt = new Date().toISOString();
    req.responseNote = note ?? null;
    if (accept) {
      req.status = "executed";
      req.outcome = MockDataService.CANCEL_CAUSE_OUTCOME[req.cause];
      this.mockExecuteCancel(req.dealId, req.reason, req.outcome);
    } else {
      req.status = "contested";
    }
  }

  async getOpenCancellationRequest(dealId: string): Promise<DealCancellationRequest | null> {
    return mockCancellationRequests.find((r) => r.dealId === dealId && (r.status === "pending" || r.status === "contested")) ?? null;
  }

  async listContestedCancellations(): Promise<DealCancellationRequest[]> {
    return mockCancellationRequests.filter((r) => r.status === "contested");
  }

  async decideCancellationRequest(requestId: string, outcome: "refund" | "forfeit", note?: string): Promise<void> {
    const profile = mockProfiles[this.currentUserId];
    if (!profile?.isAdmin) throw new Error("cancel_decide_staff_only");
    const req = mockCancellationRequests.find((r) => r.id === requestId);
    if (!req) throw new Error("cancel_request_not_found");
    if (req.status === "executed") throw new Error("cancel_request_state");
    req.decidedBy = this.currentUserId;
    req.decidedAt = new Date().toISOString();
    req.decisionNote = note ?? null;
    req.status = "executed";
    req.outcome = "refund"; // لا مصادرة — أي حسم ينتهي باسترداد للمشتري
    this.mockExecuteCancel(req.dealId, req.reason, "refund");
  }

  async dealLedger(dealId: string): Promise<FinancialDealLedgerRow[]> {
    return mockTxns
      .filter((t) => t.dealId === dealId)
      .map((t) => ({
        id: t.id,
        txnRef: t.txnRef,
        kind: t.kind,
        direction: t.direction,
        amount: t.amount,
        currency: t.currency,
        status: t.status,
        purpose: t.purpose,
        proofPath: t.proofPath,
        createdBy: t.createdBy,
        createdAt: t.createdAt,
        isVoid: t.isVoid,
      }));
  }

  async listTransactionsForDeal(dealId: string): Promise<FinancialTransaction[]> {
    return mockTxns.filter((t) => t.dealId === dealId);
  }

  async listApprovalsForTxn(txnId: string): Promise<DealApproval[]> {
    return mockApprovals.filter((a) => a.txnId === txnId);
  }

  async listAllDeals(): Promise<Deal[]> {
    return [...mockDeals];
  }

  async setListingFeatured(listingId: string, featuredUntil: string | null): Promise<Listing> {
    const listing = mockListings.find((l) => l.id === listingId);
    if (!listing) throw new Error("الإعلان غير موجود");
    listing.featuredUntil = featuredUntil ?? null;
    return listing;
  }

  async setOfficePremium(officeId: string, isPremium: boolean, premiumUntil: string | null): Promise<Office> {
    const office = mockOffices.find((o) => o.id === officeId);
    if (!office) throw new Error("المكتب غير موجود");
    office.isPremium = isPremium;
    office.premiumUntil = premiumUntil ?? null;
    return this.resolveMockOfficePremium(office);
  }

  private async resolveMockOfficePremium(office: Office): Promise<Office> {
    const enabled = await localGet("roya_premium_enabled");
    const royaEnabled = enabled === null || enabled === "1";
    const ownerEmail = MOCK_USER_EMAILS[office.ownerId] ?? null;
    const isAdmin = Boolean(mockProfiles[office.ownerId]?.isAdmin);
    const st = resolveEffectivePremium(office, ownerEmail, royaEnabled, isAdmin);
    return { ...office, isPremium: st.isPremium, premiumUntil: st.premiumUntil };
  }

  async getRoyaPremiumEnabled(): Promise<boolean> {
    const v = await localGet("roya_premium_enabled");
    return v === null || v === "1";
  }

  async setRoyaPremiumEnabled(enabled: boolean): Promise<void> {
    await localSet("roya_premium_enabled", enabled ? "1" : "0");
  }

  async getOfficeOwnerEmail(officeId: string): Promise<string | null> {
    const office = mockOffices.find((o) => o.id === officeId);
    return office ? (MOCK_USER_EMAILS[office.ownerId] ?? null) : null;
  }
}

// ----------------------------------------------------------------------------
// تنفيذ Supabase — يُستخدم تلقائيًا فقط إذا ضُبطت متغيرات البيئة
// ----------------------------------------------------------------------------

/**
 * معرّف المستخدم الحالي الحقيقي — يُحدَّث بواسطة authService.onAuthStateChange
 * عند كل تغيّر في حالة الجلسة (دخول/خروج). SupabaseDataService.currentUserId
 * قراءة حيّة لهذا المتغيّر، لا نسخة ثابتة تُملأ مرة واحدة عند الإنشاء — وإلا
 * لن يتحدّث بعد تسجيل دخول لاحق لنفس الجلسة (نمط شائع من الأخطاء).
 */
let liveSupabaseUserId = DEV_BYPASS_AUTH ? DEV_USER_ID : "";
/** الحساب المجهول (anonymous auth) له معرّف لكنه ليس حسابًا مسجلًا حقيقيًا
 * (قرار المجلس 2026-12-27): يُعامل كزائر في اختيار الأعمدة والحماية. */
let liveSupabaseIsAnonymous = false;
export function setSupabaseCurrentUserId(userId: string | null, isAnonymous = false): void {
  if (DEV_BYPASS_AUTH) {
    liveSupabaseUserId = DEV_USER_ID;
    liveSupabaseIsAnonymous = false;
    return;
  }
  liveSupabaseUserId = userId ?? "";
  liveSupabaseIsAnonymous = Boolean(userId) && isAnonymous;
}
/** هل المشاهد حساب مسجل حقيقي؟ لا جلسة أو حساب مجهول = زائر. */
export function isRegisteredViewer(userId: string, isAnonymous: boolean): boolean {
  return Boolean(userId && userId.trim() !== "") && !isAnonymous;
}

/**
 * ----------------------------------------------------------------------------
 * محوّلات صفوف Supabase (snake_case + numeric-كسلسلة نصية) ⇄ أنواع التطبيق
 * (camelCase + number) في types.ts.
 *
 * خلل جوهري اكتُشف أثناء المراجعة: كل دوال SupabaseDataService كانت تُعيد
 * صفوف القاعدة كما هي مباشرة (`data as unknown as Listing` إلخ) بدون أي
 * تحويل. بما أن PostgREST/supabase-js يُعيدان أعمدة القاعدة بأسمائها الحرفية
 * (`property_type` لا `propertyType`) وأعمدة `numeric` كسلاسل نصية لا أرقام
 * (لتفادي فقد الدقة)، فإن أي شاشة تقرأ `listing.propertyType` أو
 * `listing.areaSqm` أو تُجري حسابًا على `deal.offerAmount` كانت ستحصل على
 * `undefined` أو سلسلة نصية بدل رقم بمجرد تفعيل Supabase حقيقي — أي أن
 * التطبيق كان سيظهر فارغًا عمليًا (بطاقات بلا صور/سعر/مساحة، محادثات لا تميّز
 * المشتري من البائع، مراحل الصفقة لا تُقارَن بشكل صحيح) رغم نجاح كل استعلام
 * SQL بصمت. هذه الدوال هي الإصلاح.
 * ----------------------------------------------------------------------------
 */

/**
 * يحوّل قيمة `license_image_url` المخزَّنة إلى مسار داخل bucket ‏legal-docs.
 *
 * قبل 20260929_legal_docs_private.sql كان الـ bucket عامة، فكانت
 * `uploadLawyerDocument` تُعيد رابطًا عامًا كاملًا
 * (.../object/public/legal-docs/<user>/legal-<ts>.jpg) وتُخزَّن تلك السلسلة.
 * بعد تحويل الـ bucket إلى خاصة نحتاج المسار فقط لنوقّع عليه رابطًا موقَّتًا،
 * لذا نحوّل السجلات القديمة (رابط) والجديدة (مسار) إلى صيغة واحدة.
 */
export function toLegalDocsPath(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const value = stored.trim();
  if (!value) return null;
  // رابط محفوظ قديم → خذ المسار بعد اسم الـ bucket.
  const marker = "/legal-docs/";
  const idx = value.lastIndexOf(marker);
  if (idx >= 0) {
    const path = value.slice(idx + marker.length);
    return path || null;
  }
  // مسار محفوظ (بادئة bucket قديمة) أو رابط نسبي.
  return value.replace(/^legal-docs\//, "") || null;
}

/**
 * يوحّد MIME لأي رفع إلى الصيغ القياسية المسموح بها في حاويات المرفقات
 * (image/jpeg|png|webp|heic|heif|application/pdf). بعض الـ pickers تعيد
 * قيمًا غير قياسية (image/jpg، image/pjpeg، image/jfif،
 * application/octet-stream، أو فارغة) فترفضها القواعد الخادمية؛
 * نُصحِّح من الاسم والمحتوى. القيمة الافتراضية image/jpeg آمنة دومًا
 * لأنها ضمن قائمة السماح في كل حاويات المرفقات.
 */
export function normalizeUploadMime(mime?: string | null, nameOrUri?: string | null): string {
  const lower = `${nameOrUri ?? ""}`.toLowerCase();
  const m = (mime ?? "").toLowerCase();
  const isPdf = m.includes("pdf") || lower.endsWith(".pdf");
  if (isPdf) return "application/pdf";
  if (m.includes("png") || lower.endsWith(".png")) return "image/png";
  if (m.includes("webp") || lower.endsWith(".webp")) return "image/webp";
  if (m.includes("heic") || lower.endsWith(".heic")) return "image/heic";
  if (m.includes("heif") || lower.endsWith(".heif")) return "image/heif";
  // jpeg variants: image/jpeg، image/jpg، image/pjpeg، image/jfif ...
  return "image/jpeg";
}

/** مختصر من الاسم/المسار المحلي (لرفع وثائق المحامي وغيرها). */
export function normalizeLegalDocMime(localUri: string, mime?: string | null, name?: string | null): string {
  return normalizeUploadMime(mime, `${localUri} ${name ?? ""}`);
}

/**
 * أعمدة الإعلان المقروءة مباشرة — بلا exact_lat/exact_lng: الموقع الدقيق
 * مسحوب الصلاحية خادميًا (مرحلة 15) ويصل فقط عبر fn_listing_exact_location
 * لمن حجز معاينة/المالك/الإدارة. select("*") هنا كان سيفشل أو يسرّب.
 */
export const LISTING_PUBLIC_COLUMNS =
  "id,owner_id,title,price,currency,purpose,property_type,city,district,approx_lat,approx_lng,bedrooms,bathrooms,area_sqm,images,cover_image,condition,office_id,status,featured_until,official_ad_reference,utilities_electricity,utilities_water,utilities_sewage,closed_reason,deed_status,created_at";
/** أعمدة الزائر بلا حساب: بلا owner_id (لا ربط باسم المالك) وبلا deed_number.
 * الخادم يسحب صلاحية العمودين من anon أيضًا (20261225) — هذا ليس إخفاء واجهة. */
export const LISTING_GUEST_COLUMNS =
  "id,title,price,currency,purpose,property_type,city,district,approx_lat,approx_lng,bedrooms,bathrooms,area_sqm,images,cover_image,condition,office_id,status,featured_until,official_ad_reference,utilities_electricity,utilities_water,utilities_sewage,closed_reason,deed_status,created_at";
/** اختيار أعمدة الإعلان يميّز المجهول: لا owner_id إلا لمسجل حقيقي. */
export function listingColumnsForViewer(userId: string, isAnonymous: boolean): string {
  return isRegisteredViewer(userId, isAnonymous) ? LISTING_PUBLIC_COLUMNS : LISTING_GUEST_COLUMNS;
}

function rowToListing(row: any): Listing {
  return {
    id: row.id,
    ownerId: row.owner_id ?? "",
    title: row.title,
    price: Number(row.price),
    currency: row.currency,
    purpose: row.purpose,
    propertyType: row.property_type,
    city: row.city,
    district: row.district,
    exactLocation:
      row.exact_lat != null && row.exact_lng != null
        ? { lat: Number(row.exact_lat), lng: Number(row.exact_lng) }
        : undefined,
    approxLocation:
      row.approx_lat != null && row.approx_lng != null
        ? { lat: Number(row.approx_lat), lng: Number(row.approx_lng) }
        : undefined,
    bedrooms: row.bedrooms,
    bathrooms: row.bathrooms,
    areaSqm: Number(row.area_sqm),
    condition: row.condition,
    images: row.images ?? [],
    coverImage: row.cover_image ?? null,
    featuredUntil: row.featured_until,
    officeId: row.office_id,
    status: row.status,
    closedReason: (row.closed_reason as Listing["closedReason"]) ?? null,
    createdAt: row.created_at,
    officialAdReference: row.official_ad_reference ?? undefined,
    deedStatus: row.deed_status ?? "unknown",
    deedNumber: row.deed_number ?? null,
    utilities: {
      electricity: Boolean(row.utilities_electricity),
      water: Boolean(row.utilities_water),
      sewage: Boolean(row.utilities_sewage),
    },
  };
}

function rowToPropertyRequest(row: any): PropertyRequest {
  return {
    id: row.id,
    requesterId: row.requester_id,
    purpose: row.purpose,
    propertyType: row.property_type,
    city: row.city,
    district: row.district ?? undefined,
    minBudget: row.min_budget != null ? Number(row.min_budget) : undefined,
    maxBudget: row.max_budget != null ? Number(row.max_budget) : undefined,
    currency: row.currency,
    message: row.message ?? undefined,
    contactPhone: row.contact_phone ?? "",
    bedroomsMin: row.bedrooms_min ?? undefined,
    areaMinSqm: row.area_min_sqm != null ? Number(row.area_min_sqm) : undefined,
    expiresAt: row.expires_at ?? undefined,
    status: row.status,
    createdAt: row.created_at,
  };
}

function rowToOffice(row: any): Office {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    description: row.description,
    logoUrl: row.logo_url,
    directorName: row.director_name ?? null,
    address: row.address ?? "",
    city: row.city ?? "",
    phone: row.phone ?? null,
    coverUrl: row.cover_url ?? null,
    isPremium: row.is_premium,
    premiumUntil: row.premium_until,
    slug: row.slug ?? null,
    premiumPlan: row.premium_plan ?? null,
    isHidden: Boolean(row.is_hidden),
    createdAt: row.created_at,
  };
}

/**
 * تطبيع JSON مرحلة 12 الراجع من RPC: العقد مفاتيح camelCase، لكن نقبل
 * snake_case أيضًا حتى لا تنكسر الشاشات إن اختلف شكل الخادم في حقل.
 */
function jsonField(row: any, camel: string, snake: string): any {
  if (!row || typeof row !== "object") return undefined;
  return row[camel] !== undefined ? row[camel] : row[snake];
}

function normalizeSupportTicket(row: any): SupportTicket {
  const priority = jsonField(row, "priority", "priority");
  const status = jsonField(row, "status", "status");
  const tier = jsonField(row, "tier", "tier");
  return {
    id: String(jsonField(row, "id", "id") ?? ""),
    userId: String(jsonField(row, "userId", "user_id") ?? ""),
    subject: String(jsonField(row, "subject", "subject") ?? ""),
    body: String(jsonField(row, "body", "body") ?? ""),
    category: String(jsonField(row, "category", "category") ?? "general"),
    priority: priority === "dedicated" || priority === "priority" ? priority : "standard",
    tier: tier === "office" || tier === "pro" || tier === "lawyer" ? tier : null,
    status: status === "answered" || status === "closed" ? status : "open",
    slaHours: Number(jsonField(row, "slaHours", "sla_hours") ?? 72),
    createdAt: String(jsonField(row, "createdAt", "created_at") ?? ""),
    updatedAt: String(jsonField(row, "updatedAt", "updated_at") ?? jsonField(row, "createdAt", "created_at") ?? ""),
    userName: (jsonField(row, "userName", "user_name") as string | null | undefined) ?? null,
  };
}

function normalizeSupportReply(row: any): SupportTicketReply {
  return {
    id: String(jsonField(row, "id", "id") ?? ""),
    ticketId: String(jsonField(row, "ticketId", "ticket_id") ?? ""),
    authorId: String(jsonField(row, "authorId", "author_id") ?? ""),
    isAdmin: Boolean(jsonField(row, "isAdmin", "is_admin")),
    body: String(jsonField(row, "body", "body") ?? ""),
    createdAt: String(jsonField(row, "createdAt", "created_at") ?? ""),
  };
}

function normalizeOfficeTeamMember(row: any): OfficeTeamMember {
  return {
    userId: String(jsonField(row, "userId", "user_id") ?? ""),
    fullName: String(jsonField(row, "fullName", "full_name") ?? ""),
    role: jsonField(row, "role", "role") === "owner" ? "owner" : "member",
    joinedAt: String(jsonField(row, "joinedAt", "joined_at") ?? ""),
  };
}

function normalizeOfficeAnalytics(row: any, fallbackDays: number): OfficeAdvancedAnalytics {
  const daily = jsonField(row, "daily", "daily");
  const listings = jsonField(row, "listings", "listings");
  return {
    days: Number(jsonField(row, "days", "days") ?? fallbackDays),
    totalViews: Number(jsonField(row, "totalViews", "total_views") ?? 0),
    totalFavorites: Number(jsonField(row, "totalFavorites", "total_favorites") ?? 0),
    totalConversations: Number(jsonField(row, "totalConversations", "total_conversations") ?? 0),
    totalDeals: Number(jsonField(row, "totalDeals", "total_deals") ?? 0),
    conversionRate: Number(jsonField(row, "conversionRate", "conversion_rate") ?? 0),
    daily: (Array.isArray(daily) ? daily : []).map((d: any) => ({
      date: String(jsonField(d, "date", "date") ?? ""),
      views: Number(jsonField(d, "views", "views") ?? 0),
    })),
    listings: (Array.isArray(listings) ? listings : []).map((l: any) => ({
      listingId: String(jsonField(l, "listingId", "listing_id") ?? ""),
      title: String(jsonField(l, "title", "title") ?? ""),
      views: Number(jsonField(l, "views", "views") ?? 0),
      favorites: Number(jsonField(l, "favorites", "favorites") ?? 0),
      conversations: Number(jsonField(l, "conversations", "conversations") ?? 0),
      deals: Number(jsonField(l, "deals", "deals") ?? 0),
    })),
  };
}

function rowToConversation(row: any): Conversation {
  return {
    id: row.id,
    listingId: row.listing_id,
    buyerId: row.buyer_id,
    sellerId: row.seller_id,
    dealId: row.deal_id,
    createdAt: row.created_at,
  };
}

export function rowToMessage(row: any): Message {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    body: row.body,
    createdAt: row.created_at,
    flaggedForReview: row.flagged_for_review,
  };
}

export function rowToDeal(row: any): Deal {
  return {
    id: row.id,
    listingId: row.listing_id,
    buyerId: row.buyer_id,
    sellerId: row.seller_id,
    stage: row.stage,
    viewingConfirmedAt: row.viewing_confirmed_at ?? null,
    viewingConfirmedBy: row.viewing_confirmed_by ?? null,
    offerAmount: row.offer_amount != null ? Number(row.offer_amount) : undefined,
    contractDocumentRef: row.contract_document_ref ?? null,
    escrowStatus: row.escrow_status ?? "none",
    dealType: row.deal_type ?? undefined,
    rentMonths: row.rent_months ?? null,
    leaseStart: row.lease_start ?? null,
    leaseEnd: row.lease_end ?? null,
    depositMonths: row.deposit_months ?? null,
    noticeDays: row.notice_days ?? null,
    disputeReason: row.dispute_reason ?? null,
    disputeRaisedBy: row.dispute_raised_by ?? null,
    disputeResolution: row.dispute_resolution ?? null,
    disputeResolvedAt: row.dispute_resolved_at ?? null,
    cancelReason: row.cancel_reason ?? null,
    meetingLink: row.meeting_link ?? null,
    meetingRequired: row.meeting_required === false ? false : true,
    meetingHeld: row.meeting_held === true,
    meetingHeldAt: row.meeting_held_at ?? null,
    meetingHeldBy: row.meeting_held_by ?? null,
    contractGeneratedAt: row.contract_generated_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToEscrowDisbursement(row: any): EscrowDisbursement {
  return {
    id: row.id,
    dealId: row.deal_id,
    salePrice: Number(row.sale_price),
    commissionPercent: Number(row.commission_percent),
    commissionAmount: Number(row.commission_amount),
    lawyerFeePercent: Number(row.lawyer_fee_percent),
    lawyerFeeAmount: Number(row.lawyer_fee_amount),
    sellerNetAmount: Number(row.seller_net_amount),
    disbursedAt: row.disbursed_at,
    createdAt: row.created_at,
  };
}

function rowToEscrowPayoutReceipt(row: any): EscrowPayoutReceipt {
  return {
    dealId: row.deal_id,
    payee: row.payee,
    amount: row.amount == null ? null : Number(row.amount),
    proofPath: row.proof_path ?? null,
    note: row.note ?? null,
    bankReference: row.bank_reference ?? null,
    sentAt: row.sent_at ?? null,
    sentBy: row.sent_by ?? null,
    version: row.version ?? 1,
    receivedAt: row.received_at ?? null,
    receivedBy: row.received_by ?? null,
    receivedVersion: row.received_version ?? null,
    ackText: row.ack_text ?? null,
    disputedAt: row.disputed_at ?? null,
    disputedBy: row.disputed_by ?? null,
    disputeReason: row.dispute_reason ?? null,
    ackRemindedAt: row.ack_reminded_at ?? null,
    ackEscalatedAt: row.ack_escalated_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToCircumventionFlag(row: any): CircumventionFlag {
  return {
    id: row.id,
    dealId: row.deal_id ?? null,
    conversationId: row.conversation_id ?? null,
    reportedBy: row.reported_by,
    reportedUserId: row.reported_user_id ?? null,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
  };
}

function rowToAgreement(row: any): ExclusiveListingAgreement {
  return {
    id: row.id,
    listingId: row.listing_id,
    sellerId: row.seller_id,
    durationDays: row.duration_days,
    commissionPercent: Number(row.commission_percent),
    excludedParties: row.excluded_parties ?? [],
    startDate: row.start_date,
    endDate: row.end_date,
    signedAt: row.signed_at,
  };
}

function rowToAuditEvent(row: any): AuditEvent {
  return {
    id: row.id,
    actorId: row.actor_id,
    type: row.type,
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
  };
}

function rowToPropertyVerification(row: any): PropertyVerification {
  return {
    id: row.id,
    listingId: row.listing_id,
    lawyerId: row.lawyer_id,
    status: row.status,
    notes: row.notes,
    documentRefs: row.document_refs ?? [],
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
  };
}

function rowToLawyerAssignment(row: any): LawyerAssignment {
  return {
    id: row.id,
    dealId: row.deal_id,
    lawyerId: row.lawyer_id,
    feePercent: Number(row.fee_percent),
    assignedAt: row.assigned_at,
    status: row.status ?? "pending",
    expiresAt: row.expires_at ?? null,
    respondedAt: row.responded_at ?? null,
  };
}

function rowToLawyerVerification(row: any): LawyerVerification {
  return {
    id: row.id,
    lawyerId: row.lawyer_id,
    kind: row.kind ?? "individual",
    fullName: row.full_name ?? null,
    barNumber: row.bar_number ?? null,
    firmName: row.firm_name ?? null,
    licenseNumber: row.license_number ?? null,
    licenseImageUrl: row.license_image_url ?? null,
    specialization: row.specialization ?? null,
    documents: row.documents ?? null,
    bio: row.bio ?? null,
    city: row.city ?? null,
    consultationFee:
      row.consultation_fee == null ? null : Number(row.consultation_fee),
    verificationFee:
      row.verification_fee == null ? null : Number(row.verification_fee),
    draftingFee:
      row.drafting_fee == null ? null : Number(row.drafting_fee),
    status: row.status ?? "pending",
    adminNotes: row.admin_notes ?? null,
    decidedBy: row.decided_by ?? null,
    decidedAt: row.decided_at ?? null,
    createdAt: row.created_at,
  };
}

function rowToLawFirm(row: any): LawFirm {
  return {
    id: row.id,
    verificationId: row.verification_id,
    ownerId: row.owner_id,
    name: row.name,
    licenseNumber: row.license_number,
    licenseImageUrl: row.license_image_url ?? null,
    responsibleLawyerId: row.responsible_lawyer_id ?? null,
    status: row.status ?? "approved",
    createdAt: row.created_at,
  };
}

function rowToContractSignature(row: any): ContractSignature {
  return {
    id: row.id,
    dealId: row.deal_id,
    signerId: row.signer_id,
    role: row.role,
    signatureType: row.signature_type,
    signatureData: row.signature_data,
    signerLabel: row.signer_label,
    contractHash: row.contract_hash ?? null,
    createdAt: row.created_at,
  };
}

function rowToOfficeReview(row: any): OfficeReview {
  return {
    id: row.id,
    officeId: row.office_id,
    dealId: row.deal_id,
    reviewerId: row.reviewer_id,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.created_at,
  };
}

function rowToLawyerReview(row: any): LawyerReview {
  return {
    id: row.id,
    lawyerId: row.lawyer_id,
    dealId: row.deal_id,
    reviewerId: row.reviewer_id,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.created_at,
  };
}

/** أدنى رسوم خدمة معلنة (استشارة/توثيق/صياغة) — null إذا لم يعلن المحامي رسومًا.
 *  "أفضل سعر" في الدليل/البروفايل = هذا الرقم (ابتداءً من). */
function bestAnnouncedPrice(v: LawyerVerification): number | null {
  const fees = [v.consultationFee, v.verificationFee, v.draftingFee].filter(
    (f): f is number => typeof f === "number" && Number.isFinite(f)
  );
  return fees.length ? Math.min(...fees) : null;
}

function rowToProfile(row: any): Profile {
  return {
    id: row.id,
    fullName: row.full_name,
    isLicensedBroker: row.is_licensed_broker,
    brokerVerifiedAt: row.broker_verified_at ?? null,
    isLawyer: row.is_lawyer,
    isPremium: Boolean(row.is_premium),
    premiumUntil: row.premium_until ?? null,
    isAdmin: Boolean(row.is_admin),
    trustScore: row.trust_score,
    trustScoreOverride: row.trust_score_override ?? null,
    accountType: row.account_type,
    avatarUrl: row.avatar_url ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    moderationStatus: row.status ?? "active",
    moderationNote: row.moderation_note ?? null,
    moderatedAt: row.moderated_at ?? null,
  };
}

function rowToNotification(row: any): AppNotification {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link ?? null,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
  };
}

// ---------------------------------------------------------------------------
// محولات السجل المالي + المستندات الآمنة + الموظفين (secure_docs /
// financial_ledger / platform_staff)
// ---------------------------------------------------------------------------

function rowToPropertyDocument(row: any): PropertyDocument {
  return {
    id: row.id,
    listingId: row.listing_id,
    dealId: row.deal_id ?? null,
    ownerId: row.owner_id,
    kind: row.kind,
    fileName: row.file_name,
    filePath: row.file_path,
    mime: row.mime,
    sizeBytes: Number(row.size_bytes ?? 0),
    sha256: row.sha256 ?? null,
    status: row.status,
    rejectionReason: row.rejection_reason ?? null,
    uploadedAt: row.uploaded_at,
  };
}

function rowToCancellationRequest(row: any): DealCancellationRequest {
  return {
    id: row.id,
    dealId: row.deal_id,
    requestedBy: row.requested_by,
    cause: row.cause,
    reason: row.reason,
    status: row.status,
    outcome: row.outcome ?? null,
    respondedBy: row.responded_by ?? null,
    respondedAt: row.responded_at ?? null,
    responseNote: row.response_note ?? null,
    decidedBy: row.decided_by ?? null,
    decidedAt: row.decided_at ?? null,
    decisionNote: row.decision_note ?? null,
    createdAt: row.created_at,
  };
}

function rowToFinancialTransaction(row: any): FinancialTransaction {
  return {
    id: row.id,
    dealId: row.deal_id,
    txnRef: row.txn_ref ?? null,
    kind: row.kind,
    direction: row.direction,
    amount: Number(row.amount),
    currency: row.currency,
    purpose: row.purpose ?? null,
    status: row.status,
    proofPath: row.proof_path ?? null,
    proofSha256: row.proof_sha256 ?? null,
    paymentReference: row.payment_reference ?? null,
    paymentExpiresAt: row.payment_expires_at ?? null,
    bankReference: row.bank_reference ?? null,
    provider: row.provider ?? null,
    sellerReceiptPath: row.seller_receipt_path ?? null,
    sellerReceiptSha256: row.seller_receipt_sha256 ?? null,
    sellerAckText: row.seller_ack_text ?? null,
    sellerAckAt: row.seller_ack_at ?? null,
    sellerAckSignature: row.seller_ack_signature ?? null,
    depositSentAt: row.deposit_sent_at ?? null,
    depositSentBy: row.deposit_sent_by ?? null,
    depositSentProofPath: row.deposit_sent_proof_path ?? null,
    depositSentNote: row.deposit_sent_note ?? null,
    verifiedBy: row.verified_by ?? null,
    verifiedAt: row.verified_at ?? null,
    verifiedNote: row.verified_note ?? null,
    approvedReleaseAt: row.approved_release_at ?? null,
    releasedBy: row.released_by ?? null,
    releasedAt: row.released_at ?? null,
    releaseNote: row.release_note ?? null,
    rejectedBy: row.rejected_by ?? null,
    rejectedAt: row.rejected_at ?? null,
    rejectedReason: row.rejected_reason ?? null,
    isVoid: Boolean(row.is_void),
    voidReason: row.void_reason ?? null,
    correctionOf: row.correction_of ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
  };
}

function rowToDealApproval(row: any): DealApproval {
  return {
    id: row.id,
    dealId: row.deal_id,
    txnId: row.txn_id ?? null,
    approverId: row.approver_id,
    role: row.role,
    termsSnapshot: row.terms_snapshot ?? {},
    termsHash: row.terms_hash ?? null,
    approverNote: row.approver_note ?? null,
    createdAt: row.created_at,
  };
}

function rowToStaffMember(row: any): PlatformStaffMember {
  return {
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    service: row.service ?? "",
    grantedAt: row.granted_at,
    revokedAt: row.revoked_at ?? null,
  };
}

function rowToWhatsAppLead(row: any): WhatsAppLead {
  return {
    id: String(row.id),
    listingId: row.listing_id,
    actorId: row.actor_id,
    channel: row.channel as WhatsAppLead["channel"],
    createdAt: row.created_at,
  };
}

function rowToLedgerRow(row: any): FinancialDealLedgerRow {
  return {
    id: row.id,
    txnRef: row.txn_ref ?? null,
    kind: row.kind,
    direction: row.direction,
    amount: Number(row.amount),
    currency: row.currency,
    status: row.status,
    purpose: row.purpose ?? null,
    proofPath: row.proof_path ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    isVoid: Boolean(row.is_void),
  };
}

function rowToBankAccountLite(row: any): BankAccountLite {
  return {
    bankName: row.bank_name,
    accountHolder: row.account_holder,
    last4: row.last4,
    isVerified: Boolean(row.is_verified),
  };
}

function rowToBankAccountForDeal(row: any): BankAccountForDeal {
  return {
    party: row.party as BankAccountForDeal["party"],
    bankName: row.bank_name,
    accountHolder: row.account_holder,
    last4: row.last4,
    isVerified: Boolean(row.is_verified),
  };
}

function rowToBankAccountFullForDeal(row: any): BankAccountFullForDeal {
  return {
    party: row.party as BankAccountFullForDeal["party"],
    bankName: row.bank_name,
    accountHolder: row.account_holder,
    accountFull: row.account_full,
    ibanFull: row.iban_full ?? null,
    last4: row.last4,
    isVerified: true,
  };
}

function rowToOfficeRegistration(row: any): OfficeRegistration {
  return {
    id: row.id,
    ownerId: row.owner_id,
    officeId: row.office_id,
    businessName: row.business_name,
    commercialRegNo: row.commercial_reg_no,
    taxCardNo: row.tax_card_no ?? null,
    documents: row.documents ?? [],
    status: row.status,
    adminNotes: row.admin_notes ?? null,
    decidedBy: row.decided_by ?? null,
    decidedAt: row.decided_at ?? null,
    requestedAt: row.requested_at,
  };
}

function rowToPremiumRequest(row: any): PremiumRequest {
  return {
    id: row.id,
    requesterId: row.requester_id,
    officeId: row.office_id,
    planId: row.plan_id,
    status: row.status,
    durationDays: row.duration_days ?? null,
    requestedDurationDays: row.requested_duration_days != null ? Number(row.requested_duration_days) : null,
    paymentAmount: row.payment_amount != null ? Number(row.payment_amount) : null,
    paymentProofPath: row.payment_proof_path ?? null,
    paymentMethod: row.payment_method ?? null,
    adminNotes: row.admin_notes ?? null,
    decidedBy: row.decided_by ?? null,
    decidedAt: row.decided_at ?? null,
    requestedAt: row.requested_at,
  };
}

// زائر بلا جلسة: منع تمرير معرّف فارغ لـ Postgres uuid (يبعث 22P02) — كل
// دالة تعتمد على هوية المستخدم تُرجع الافتراضي الصفري (null/[]/0/false).
function isBlankUuid(userId: string): boolean {
  return !userId || userId.trim() === "";
}

class SupabaseDataService implements DataService {
  get currentUserId(): string {
    return liveSupabaseUserId;
  }

  async createOffice(input: {
    ownerId: string;
    name: string;
    description?: string;
    address?: string;
    city?: string;
    phone?: string;
    directorName?: string;
  }): Promise<Office> {
    const { data, error } = await supabase
      .from("offices")
      .insert({
        owner_id: input.ownerId,
        name: input.name,
        description: input.description ?? "",
        address: input.address ?? "",
        city: input.city ?? "",
        phone: input.phone ?? null,
        director_name: input.directorName ?? null,
      })
      .select()
      .single();
    if (error) throw error;
    return rowToOffice(data);
  }

  async updateOffice(
    officeId: string,
    input: { description?: string; address?: string; city?: string; phone?: string | null; logoUrl?: string; directorName?: string }
  ): Promise<Office> {
    const { data, error } = await supabase
      .from("offices")
      .update({
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.logoUrl !== undefined ? { logo_url: input.logoUrl } : {}),
        ...(input.directorName !== undefined ? { director_name: input.directorName } : {}),
      })
      .eq("id", officeId)
      .select()
      .single();
    if (error) throw error;
    return rowToOffice(data);
  }

  async getOfficeByOwner(ownerId: string): Promise<Office | null> {
    // عبر offices_public لا عبر الجدول: قراءة الجدول محصورة الآن بالمالك/
    // الأدمن/الكادر (سياسة 20261012)، فأي قراءة عامة يجب أن تمر بالـ view.
    const { data, error } = await supabase.from("offices_public").select("*").eq("owner_id", ownerId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return this.resolveSupabaseOfficePremium(rowToOffice(data));
  }

  async getProfile(userId: string): Promise<Profile | null> {
    if (isBlankUuid(userId)) return null;
    // الذات يقرأ جدول profiles الكامل (RLS: نفسه/المشغّل فقط)، والآخرون عبر
    // profiles_public — لا phone ولا أرقام تراخيص لأي شخص أجنبي.
    if (userId === this.currentUserId) {
      const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
      if (error) throw error;
      return data ? rowToProfile(data) : null;
    }
    const { data, error } = await supabase.from("profiles_public").select("*").eq("id", userId).maybeSingle();
    if (error) throw error;
    return data ? rowToProfile(data) : null;
  }

  async toggleFavorite(userId: string, listingId: string): Promise<boolean> {
    if (isBlankUuid(userId)) return false;
    const { data: existing, error: selError } = await supabase
      .from("favorites")
      .select("id")
      .eq("user_id", userId)
      .eq("listing_id", listingId)
      .maybeSingle();
    if (selError) throw selError;

    if (existing) {
      const { error } = await supabase.from("favorites").delete().eq("id", existing.id);
      if (error) throw error;
      return false;
    }
    const { error } = await supabase.from("favorites").insert({ user_id: userId, listing_id: listingId });
    if (error) throw error;
    return true;
  }

  async listFavoriteListingIds(userId: string): Promise<string[]> {
    if (isBlankUuid(userId)) return [];
    const { data, error } = await supabase.from("favorites").select("listing_id").eq("user_id", userId);
    if (error) throw error;
    return (data ?? []).map((r: { listing_id: string }) => r.listing_id);
  }

  async listFavoriteListings(userId: string): Promise<Listing[]> {
    if (isBlankUuid(userId)) return [];
    const { data, error } = await supabase
      .from("favorites")
      .select(`listings(${LISTING_PUBLIC_COLUMNS})`)
      .eq("user_id", userId);
    if (error) throw error;
    return (data ?? []).map((r: any) => r.listings).filter(Boolean).map(rowToListing);
  }

  async listListings(): Promise<Listing[]> {
    const cols: string = listingColumnsForViewer(this.currentUserId, liveSupabaseIsAnonymous);
    const { data, error } = await supabase.from("listings").select(cols).eq("status", "active");
    if (error) throw error;
    const rows = data ?? [];
    if (rows.length === 0) return [];

    // نستبعد "الإعلانات الشبح": انتهت فترة عرضها الحصرية (end_date) بلا صفقة
    // مكتملة عبر المنصة — عقار قد يكون بِيع خارجها ويستمر ظاهرًا داخلها وكأنه
    // متاح. get_listing_expiry دالة عامة آمنة (لا تكشف تفاصيل العقد الحساسة).
    const expiry = await this.getListingExpiry(rows.map((r: any) => r.id));
    const now = Date.now();
    return rows
      .filter((r: any) => {
        const end = expiry[r.id];
        if (!end) return true; // لا يُفترض حدوثه لإعلان نشط، لكن لا نُخفي احترازيًا
        return new Date(end).getTime() > now;
      })
      .map(rowToListing);
  }

  async searchListingsPage(filters: ListingFilters, page = 0, pageSize?: number): Promise<ListingPage> {
    const f = normalizeListingFilters(filters);
    const { page: p, pageSize: size } = normalizePage(page, pageSize);
    // RPC خادمية واحدة: فلاتر + استبعاد الإعلانات الشبح (عقد منتهٍ) + فرز
    // مميز/مكتب مميز/أحدث + range + total — انظر ترحيل
    // 20261117_server_search_pagination.sql. لا تُحمَّل كل الإعلانات للجهاز.
    const { data, error } = await supabase.rpc("search_listings_page", {
      p_query: f.query ?? null,
      p_purpose: f.purpose ?? null,
      p_property_type: f.propertyType ?? null,
      p_city: f.city ?? null,
      p_district: f.district ?? null,
      p_currency: f.currency ?? null,
      p_min_price: f.minPrice ?? null,
      p_max_price: f.maxPrice ?? null,
      p_min_bedrooms: f.minBedrooms ?? null,
      p_min_bathrooms: f.minBathrooms ?? null,
      p_min_area_sqm: f.minAreaSqm ?? null,
      p_page: p,
      p_page_size: size,
    });
    if (error) throw error;
    const rows = (data ?? []) as any[];
    const total = rows.length > 0 ? Number(rows[0].total_count ?? rows.length) : 0;
    return {
      listings: rows.map(rowToListing),
      total,
      page: p,
      pageSize: size,
      hasMore: (p + 1) * size < total,
    };
  }

  async listListingsByOwner(ownerId: string): Promise<Listing[]> {
    const { data, error } = await supabase.from("listings").select(LISTING_PUBLIC_COLUMNS).eq("owner_id", ownerId);
    if (error) throw error;
    return (data ?? []).map(rowToListing);
  }

  async getListing(id: string): Promise<Listing | null> {
    const cols: string = listingColumnsForViewer(this.currentUserId, liveSupabaseIsAnonymous);
    const { data, error } = await supabase.from("listings").select(cols).eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const listing = rowToListing(data);
    // الموقع الدقيق ورقم الصك فقط لمن يستحقهما خادميًا (مالك/إدارة/حجز معاينة).
    if (isRegisteredViewer(this.currentUserId, liveSupabaseIsAnonymous)) {
      listing.exactLocation = await this.getListingExactLocation(id).catch(() => null);
      const { data: deed } = await supabase.rpc("fn_listing_deed_number", { p_listing_id: id });
      listing.deedNumber = (deed as string | null) ?? null;
    }
    return listing;
  }

  async uploadListingImage(localUri: string, thumbLocalUri?: string | null): Promise<string> {
    // الرفع عبر دالة الحافة upload-listing-image حصرًا (إصلاح خطأ 10):
    // الحاوية العامة كانت تقبل HTML متنكرًا كصورة لأنها تثق بـMIME المُعلن.
    // الدالة تفحص بصمة المحتوى الفعلية (magic bytes) والحجم خادميًا وتكتب
    // بعميل الخدمة إلى مسار تولّده داخل مجلد الرافع؛ إدراج العميل المباشر
    // على الحاوية مغلق (20261224). الفحص المحلي هنا لرسالة سريعة واضحة فقط.
    // الصورة الافتراضية للإعلان بلا صور لا تمر هنا إطلاقًا (أصل واجهة ثابت).
    const uploadViaEdge = async (
      uri: string,
      thumbOf?: string
    ): Promise<{ path: string; publicUrl: string }> => {
      const bytes = new Uint8Array(await (await fetch(uri)).arrayBuffer());
      const sniffed = sniffDocumentMime(bytes);
      if (!sniffed || sniffed === "application/pdf") {
        throw new Error("image_file_type_forbidden: listing image rejected");
      }
      const { data, error } = await supabase.functions.invoke("upload-listing-image", {
        body: bytes,
        headers: {
          "Content-Type": sniffed,
          ...(thumbOf ? { "x-thumb-of": thumbOf } : {}),
        },
      });
      const payload = (data ?? {}) as { error?: string; path?: string; publicUrl?: string };
      if (error || payload.error || !payload.path || !payload.publicUrl) {
        throw new Error(
          payload.error ?? `storage_upload_failed: ${(error as { message?: string })?.message ?? "unknown"}`
        );
      }
      return { path: payload.path, publicUrl: payload.publicUrl };
    };
    const main = await uploadViaEdge(localUri);
    // مصغّرة القوائم (المرحلة 5) بجانب الأصل بلاحقة _thumb — بلا عمود جديد،
    // والرابط يُشتق في الواجهة (thumbnailUrlFor). فشلها لا يفشل الرفع:
    // القوائم ترجع للأصل عند غياب المصغّرة.
    if (thumbLocalUri) {
      try {
        await uploadViaEdge(thumbLocalUri, main.path);
      } catch {
        // تحسين عرض فقط.
      }
    }
    return main.publicUrl;
  }

  /** يُستخرج مسار ملف من رابط عام (أو null إن لم يكن من باكت listing-images). */
  private listingImagePath(publicUrl: string): string | null {
    const marker = "/listing-images/";
    const i = publicUrl.indexOf(marker);
    if (i === -1) return null;
    return publicUrl.slice(i + marker.length);
  }

  async removeListingImage(publicUrl: string): Promise<void> {
    const path = this.listingImagePath(publicUrl);
    if (!path) return;
    // فشل الحذف لا يُكسر الواجهة — مالِك الملف فقط يحق له الحذف (RLS).
    await supabase.storage
      .from("listing-images")
      .remove([path, thumbnailStoragePath(path)])
      .catch(() => {});
  }

  async uploadProfileAvatar(userId: string, localUri: string): Promise<Profile> {
    const path = `${userId}/avatar-${Date.now()}.jpg`;
    const response = await fetch(localUri);
    const blob = await response.blob();
    const { error } = await supabase.storage
      .from("avatars")
      .upload(path, blob, { contentType: "image/jpeg" });
    if (error) {
      throw new Error(`storage_upload_failed: ${error.message}`);
    }
    const url = supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl;
    const { error: updateError } = await supabase
      .from("profiles")
      .update({ avatar_url: url })
      .eq("id", userId);
    if (updateError) {
      throw new Error(`profile_update_failed: ${updateError.message}`);
    }
    const updated = await this.getProfile(userId);
    if (!updated) throw new Error("profile_not_found");
    return updated;
  }

  async uploadOfficeImage(officeId: string, localUri: string, kind: "logo" | "cover"): Promise<Office> {
    // فحص سريع قبل الرفع (تفادي ملف يتيم في التخزين)؛ الحقيقة الخادمية تُفرَض
    // بمشغّل trg_guard_office_cover_premium على offices.
    if (kind === "cover") {
      const { data: o } = await supabase
        .from("offices")
        .select("is_premium, premium_until")
        .eq("id", officeId)
        .single();
      const premiumActive = Boolean(
        o && o.is_premium && o.premium_until && new Date(o.premium_until).getTime() >= Date.now()
      );
      if (!premiumActive) {
        throw new Error("cover_premium_only: only an active premium office may set a cover image");
      }
    }
    const path = `offices/${officeId}/${kind}-${Date.now()}.jpg`;
    const response = await fetch(localUri);
    const blob = await response.blob();
    const { error } = await supabase.storage.from("avatars").upload(path, blob, { contentType: "image/jpeg" });
    if (error) {
      throw new Error(`storage_upload_failed: ${error.message}`);
    }
    const url = supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl;
    const { error: updateError } = await supabase
      .from("offices")
      .update(kind === "logo" ? { logo_url: url } : { cover_url: url })
      .eq("id", officeId);
    if (updateError) {
      throw new Error(`office_update_failed: ${updateError.message}`);
    }
    const { data, error: fetchError } = await supabase.from("offices").select("*").eq("id", officeId).single();
    if (fetchError || !data) throw fetchError ?? new Error("office_not_found");
    return rowToOffice(data);
  }

  async uploadLawyerDocument(localUri: string, mime = "image/jpeg"): Promise<string> {
    // نُوحِّد MIME قبل الرفع: bucket legal-docs يفرض قائمة صيغ صارمة، وبعض
    // قيمة الـ picker غير قياسية (image/jpg ...) فتُرفض. ثمة صيغة موحَّدة تضمن
    // القبول، ولها امتداد مطابق لصحة الرابط الموقَّع لاحقًا.
    const normalized = normalizeLegalDocMime(localUri, mime);
    const ext = normalized === "application/pdf" ? "pdf" : normalized.split("/")[1] ?? "jpg";
    const path = `${this.currentUserId}/legal-${Date.now()}.${ext}`;
    // supabase-js v2 يستقبل Blob/File؛ وRN fetch يقرأ المسار المحلي (file://)
    // إلى Blob. نفس نمط uploadListingImage / uploadProfileAvatar.
    const response = await fetch(localUri);
    const blob = await response.blob();
    const { error } = await supabase.storage
      .from("legal-docs")
      .upload(path, blob, { contentType: normalized });
    if (error) {
      throw new Error(`storage_upload_failed: ${error.message}`);
    }
    // نُعيد المسار لا الرابط العام: الـ bucket خاصة، والرابط العام لم يعد
    // قابلًا للقراءة. العرض يتم عبر getLawyerDocumentSignedUrl.
    return path;
  }

  async getLawyerDocumentSignedUrl(filePath: string, ttlSeconds: number): Promise<string> {
    // يتطلب سياسة legal_docs_select_privileged (مالك/إدارة/موظف).
    const { data, error } = await supabase.storage
      .from("legal-docs")
      .createSignedUrl(filePath, ttlSeconds);
    if (error) throw new Error(`lawyer_doc_signed_url_failed: ${error.message}`);
    if (!data?.signedUrl) throw new Error("lawyer_doc_signed_url_failed");
    return data.signedUrl;
  }

  async listLawFirms(): Promise<LawFirm[]> {
    const { data, error } = await supabase
      .from("law_firms")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToLawFirm);
  }

  async saveContractSignature(input: {
    dealId: string;
    role: ContractSignatureRole;
    signatureType: ContractSignatureType;
    signatureData: string;
    signerLabel: string;
    contractHash: string;
  }): Promise<ContractSignature> {
    // إدراج فقط (مرحلة 15): التوقيع المحفوظ لا يُستبدل، والخادم يشترط
    // إقرار قراءة العقد الكامل بنفس البصمة قبل قبول الإدراج.
    const { data, error } = await supabase
      .from("contract_signatures")
      .insert({
        deal_id: input.dealId,
        signer_id: this.currentUserId,
        role: input.role,
        signature_type: input.signatureType,
        signature_data: input.signatureData,
        signer_label: input.signerLabel,
        contract_hash: input.contractHash,
      })
      .select()
      .single();
    if (error) {
      if (error.message?.includes("contract_stage_required")) {
        throw new Error("لا تُقبل التواقيع قبل بلوغ مرحلة توليد العقد");
      }
      if (
        error.message?.includes("contract_signature_seat_mismatch") ||
        error.message?.includes("contract_signature_self_only")
      ) {
        throw new Error("أنت غير مؤهل للتوقيع على هذا المقعد");
      }
      if (error.message?.includes("contract_signature_seat_locked")) {
        throw new Error("لا يمكن تغيير مقعد التوقيع بعد إنشائه");
      }
      if (error.message?.includes("contract_signature_identity_required")) {
        throw new Error("أثبت هويتك أولًا (بطاقة قومية أو جواز بوجهيه) من قسم إثبات الهوية في هذه الشاشة قبل التوقيع");
      }
      if (error.message?.includes("contract_signature_meeting_required")) {
        throw new Error("لا توقيع قبل الاجتماع الإلزامي: ينتظر تأكيد مشغّل المنصة لإقامته بحضور شاهدين");
      }
      if (error.message?.includes("contract_read_required")) {
        throw new Error("اقرأ نص العقد الكامل وأقرّ بقراءته قبل التوقيع");
      }
      if (error.message?.includes("contract_signature_immutable") || error.message?.includes("duplicate key")) {
        throw new Error("توقيعك محفوظ ولا يمكن استبداله");
      }
      if (error.message?.includes("signature_locked_finalized")) {
        throw new Error("وقّع جميع الأطراف هذا العقد، فالتوقيع صار ختاميًا ولا يقبل التعديل");
      }
      throw error;
    }
    return rowToContractSignature(data);
  }

  async listContractSignatures(dealId: string): Promise<ContractSignature[]> {
    const { data, error } = await supabase
      .from("contract_signatures")
      .select("*")
      .eq("deal_id", dealId);
    if (error) throw error;
    return (data ?? []).map(rowToContractSignature);
  }

  async getServerContractHash(dealId: string): Promise<string | null> {
    const { data, error } = await supabase.rpc("fn_deal_server_contract_hash", { p_deal_id: dealId });
    if (error) throw error;
    return (data as string | null) ?? null;
  }

  async getContractSnapshot(dealId: string) {
    const { data, error } = await supabase.rpc("fn_deal_contract_snapshot", { p_deal_id: dealId });
    if (error) throw error;
    if (!data) return null;
    const row = data as { snapshot: import("./contractBuilder").ServerContractSnapshot; hash: string };
    return { snapshot: row.snapshot, hash: row.hash };
  }

  async acknowledgeContractRead(dealId: string, role: ContractSignatureRole, contractHash: string): Promise<string> {
    const { data, error } = await supabase.rpc("fn_acknowledge_contract_read", {
      p_deal_id: dealId, p_role: role, p_contract_hash: contractHash,
    });
    if (error) throw error;
    return data as string;
  }

  async listContractReadAcks(dealId: string) {
    const { data, error } = await supabase
      .from("contract_read_acknowledgements")
      .select("role,contract_hash,acknowledged_at")
      .eq("deal_id", dealId);
    if (error) throw error;
    return (data ?? []).map((r: any) => ({
      role: r.role as ContractSignatureRole,
      contractHash: r.contract_hash as string,
      acknowledgedAt: r.acknowledged_at as string,
    }));
  }

  async expireLawyerAssignment(dealId: string): Promise<number> {
    const { data, error } = await supabase.rpc("fn_expire_lawyer_assignment", { p_deal_id: dealId });
    if (error) throw error;
    return Number(data ?? 0);
  }

  async cancelPendingTransaction(txnId: string): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_cancel_pending", { p_txn_id: txnId });
    if (error) throw error;
  }

  async expireMyStaleTransactions(dealId: string): Promise<number> {
    const { data, error } = await supabase.rpc("fn_txn_expire_my_stale", { p_deal_id: dealId });
    if (error) throw error;
    return Number(data ?? 0);
  }

  async getListingExactLocation(listingId: string): Promise<{ lat: number; lng: number } | null> {
    const { data, error } = await supabase.rpc("fn_listing_exact_location", { p_listing_id: listingId });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || row.lat == null || row.lng == null) return null;
    return { lat: Number(row.lat), lng: Number(row.lng) };
  }

  async listNotifications(): Promise<AppNotification[]> {
    if (isBlankUuid(this.currentUserId)) return [];
    const { data, error } = await supabase
      .from("app_notifications")
      .select("*")
      .eq("user_id", this.currentUserId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(`notifications_list_failed: ${error.message}`);
    return (data ?? []).map(rowToNotification);
  }

  async markNotificationRead(id: string): Promise<void> {
    const { error } = await supabase.rpc("fn_notification_mark_read", { p_notification_id: id });
    if (error) throw new Error(`notification_mark_failed: ${error.message}`);
  }

  async markAllNotificationsRead(): Promise<void> {
    const { error } = await supabase.rpc("fn_notification_mark_all_read");
    if (error) throw new Error(`notification_mark_all_failed: ${error.message}`);
  }

  async unreadNotificationCount(): Promise<number> {
    if (isBlankUuid(this.currentUserId)) return 0;
    const { data, error } = await supabase.rpc("fn_notification_unread_count");
    if (error) throw new Error(`notification_count_failed: ${error.message}`);
    return Number(data ?? 0);
  }

  async createListing(input: Omit<Listing, "id" | "createdAt" | "status">): Promise<Listing> {
    let officeId = input.officeId ?? null;
    if (!officeId) {
      const office = await this.getOfficeByOwner(input.ownerId).catch(() => null);
      officeId = office?.id ?? null;
    }
    const { data, error } = await supabase
      .from("listings")
      .insert({
        owner_id: input.ownerId,
        title: input.title,
        price: input.price,
        currency: input.currency,
        purpose: input.purpose,
        property_type: input.propertyType,
        city: input.city,
        district: input.district,
        bedrooms: input.bedrooms,
        bathrooms: input.bathrooms,
        area_sqm: input.areaSqm,
        condition: input.condition,
        images: input.images,
        cover_image: input.coverImage ?? null,
        featured_until: input.featuredUntil,
        office_id: officeId,
        exact_lat: input.exactLocation?.lat ?? null,
        exact_lng: input.exactLocation?.lng ?? null,
        official_ad_reference: input.officialAdReference ?? null,
        deed_status: input.deedStatus ?? "unknown",
        deed_number: input.deedNumber ?? null,
        utilities_electricity: input.utilities?.electricity ?? false,
        utilities_water: input.utilities?.water ?? false,
        utilities_sewage: input.utilities?.sewage ?? false,
        // status يبدأ 'draft' افتراضيًا من العمود نفسه في schema.sql
      })
      .select(LISTING_PUBLIC_COLUMNS)
      .single();
    if (error) throw error;
    // الموقع الدقيق لا يعود من الجدول؛ المالك يعرفه من إدخاله.
    return { ...rowToListing(data), exactLocation: input.exactLocation ?? null };
  }

  /**
   * تحرير إعلان قائم — يُستخدم من شاشة edit-listing وقائمة "⋮" (إعلاناتي).
   * محمية بـ RLS "listings_update_own_or_admin" (الصاحب يستطيع تحرير إعلانه).
   */
  async updateListing(
    id: string,
    patch: Partial<
      Pick<
        Listing,
        | "title"
        | "price"
        | "currency"
        | "purpose"
        | "propertyType"
        | "city"
        | "district"
        | "exactLocation"
        | "bedrooms"
        | "bathrooms"
        | "areaSqm"
        | "condition"
        | "images"
        | "coverImage"
        | "officialAdReference"
        | "utilities"
        | "deedStatus"
        | "deedNumber"
      >
    >
  ): Promise<Listing> {
    const row: Record<string, unknown> = {};
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.price !== undefined) row.price = patch.price;
    if (patch.currency !== undefined) row.currency = patch.currency;
    if (patch.purpose !== undefined) row.purpose = patch.purpose;
    if (patch.propertyType !== undefined) row.property_type = patch.propertyType;
    if (patch.city !== undefined) row.city = patch.city;
    if (patch.district !== undefined) row.district = patch.district;
    if (patch.exactLocation !== undefined) {
      row.exact_lat = patch.exactLocation?.lat ?? null;
      row.exact_lng = patch.exactLocation?.lng ?? null;
    }
    if (patch.bedrooms !== undefined) row.bedrooms = patch.bedrooms;
    if (patch.bathrooms !== undefined) row.bathrooms = patch.bathrooms;
    if (patch.areaSqm !== undefined) row.area_sqm = patch.areaSqm;
    if (patch.condition !== undefined) row.condition = patch.condition;
    if (patch.images !== undefined) row.images = patch.images;
    if (patch.coverImage !== undefined) row.cover_image = patch.coverImage ?? null;
    if (patch.officialAdReference !== undefined) row.official_ad_reference = patch.officialAdReference;
    if (patch.deedStatus !== undefined) row.deed_status = patch.deedStatus;
    if (patch.deedNumber !== undefined) row.deed_number = patch.deedNumber;
    if (patch.utilities !== undefined) {
      row.utilities_electricity = patch.utilities?.electricity ?? false;
      row.utilities_water = patch.utilities?.water ?? false;
      row.utilities_sewage = patch.utilities?.sewage ?? false;
    }
    const { data, error } = await supabase.from("listings").update(row).eq("id", id).select(LISTING_PUBLIC_COLUMNS).single();
    if (error) throw error;
    return { ...rowToListing(data), exactLocation: patch.exactLocation ?? (await this.getListingExactLocation(id).catch(() => null)) };
  }

  /**
   * حذف الإعلان عبر دالة خادمية آمنة (fn_delete_listing_own): تحذف نهائيًا إن
   * لا تبعيات، وتُؤرشف بدل الحذف إن وُجدت صفقات/مستندات — فلا تُتلف المعاملات.
   */
  async deleteListing(id: string): Promise<"deleted" | "archived"> {
    // نحذف أولًا عبر الدالة الخادمية لنعرف إن كان حذفًا فعليًا أم أرشفة، فلا
    // نحذف الصور إن كانت الأرشفة هي النتيجة (الإعلان يبقى محفوظًا بصوره).
    const { data, error } = await supabase.rpc("fn_delete_listing_own", { p_listing: id });
    if (error) throw error;
    if (data === "archived") return "archived";
    // تنظيف صور الإعلان من التخزين (المفضّلة ولا يُمنع الحذف عند فشلها).
    const found = await supabase.from("listings").select("images").eq("id", id);
    if (!found.error && found.data?.length) {
      const urls = (found.data[0]?.images as string[] | undefined) ?? [];
      for (const url of urls) {
        await this.removeListingImage(url);
      }
    }
    return "deleted";
  }

  /** تغيير حالة الإعلان — يُخضع إعادة التفعيل لـ fn_guard_listing_activation خادميًا. */
  async setListingStatus(id: string, status: Listing["status"]): Promise<Listing> {
    const patch: Record<string, unknown> = { status };
    // الإغلاق اليدوي من المالك يُسجَّل بسببه؛ وإعادة التفعيل تمسح السبب.
    if (status === "closed") patch.closed_reason = "owner";
    else if (status === "active") patch.closed_reason = null;
    const { data, error } = await supabase.from("listings").update(patch).eq("id", id).select(LISTING_PUBLIC_COLUMNS).single();
    if (error) throw error;
    return rowToListing(data);
  }

  async createPropertyRequest(
    input: Omit<PropertyRequest, "id" | "createdAt" | "status">
  ): Promise<PropertyRequest> {
    const { data, error } = await supabase
      .from("property_requests")
      .insert({
        requester_id: input.requesterId,
        purpose: input.purpose,
        property_type: input.propertyType,
        city: input.city,
        district: input.district ?? null,
        min_budget: input.minBudget ?? null,
        max_budget: input.maxBudget ?? null,
        currency: input.currency,
        message: input.message ?? null,
        contact_phone: input.contactPhone,
        bedrooms_min: input.bedroomsMin ?? null,
        area_min_sqm: input.areaMinSqm ?? null,
      })
      .select()
      .single();
    if (error) throw error;
    return rowToPropertyRequest(data);
  }

  async listOpenPropertyRequests(): Promise<PropertyRequest[]> {
    // مقنّعة خادميًا: مواصفات فقط بلا هاتف/رسالة/هوية طالب (منع تسريب).
    const { data, error } = await supabase.rpc("list_open_property_requests_masked");
    if (error) throw error;
    return (data ?? []).map((row: any) => rowToPropertyRequest({ ...row, requester_id: "", contact_phone: "", status: "open" }));
  }

  async listMyPropertyRequests(userId: string): Promise<PropertyRequest[]> {
    const { data, error } = await supabase
      .from("property_requests")
      .select()
      .eq("requester_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToPropertyRequest);
  }

  async closePropertyRequest(id: string): Promise<void> {
    const { error } = await supabase.from("property_requests").update({ status: "closed" }).eq("id", id);
    if (error) throw error;
  }

  async deletePropertyRequest(id: string): Promise<void> {
    const { error } = await supabase.from("property_requests").delete().eq("id", id);
    if (error) throw error;
  }

  async listMyPropertyRequestMatches(): Promise<PropertyRequestMatch[]> {
    const { data, error } = await supabase.rpc("list_my_property_request_matches");
    if (error) throw error;
    return (data ?? []).map((row: any) => ({
      requestId: row.request_id, listingId: row.listing_id, title: row.title,
      price: Number(row.price), currency: row.currency, city: row.city,
      district: row.district ?? undefined, matchedAt: row.matched_at,
    }));
  }

  /** بلاغ عام عن إعلان → جدول listing_reports (RLS: المبلِّغ يرى بلاغه فقط). */
  async reportListing(input: {
    listingId: string;
    reportedBy: string;
    reason: "fake" | "inappropriate" | "duplicate" | "wrong_info" | "already_sold" | "other";
    details?: string;
  }): Promise<void> {
    const { error } = await supabase.from("listing_reports").insert({
      listing_id: input.listingId,
      reported_by: input.reportedBy,
      reason: input.reason,
      details: input.details ?? null,
    });
    if (error) throw error;
  }

  async signExclusiveAgreement(input: {
    listingId: string;
    sellerId: string;
    durationDays: number;
    commissionPercent: number;
    excludedParties: string[];
  }): Promise<ExclusiveListingAgreement> {
    const { data, error } = await supabase
      .from("exclusive_listing_agreements")
      .insert({
        listing_id: input.listingId,
        seller_id: input.sellerId,
        duration_days: input.durationDays,
        commission_percent: input.commissionPercent,
        excluded_parties: input.excludedParties,
        // start_date و end_date يُحسبان بواسطة DEFAULT/trigger في القاعدة (انظر schema.sql)
      })
      .select()
      .single();
    if (error) throw error;
    return rowToAgreement(data);
  }

  async getExclusiveAgreement(listingId: string): Promise<ExclusiveListingAgreement | null> {
    const { data, error } = await supabase
      .from("exclusive_listing_agreements")
      .select("*")
      .eq("listing_id", listingId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToAgreement(data) : null;
  }

  async getListingExpiry(listingIds: string[]): Promise<Record<string, string>> {
    if (listingIds.length === 0) return {};
    const { data, error } = await supabase.rpc("get_listing_expiry", { p_listing_ids: listingIds });
    if (error) throw error;
    const result: Record<string, string> = {};
    for (const row of data ?? []) {
      result[(row as any).listing_id] = (row as any).end_date;
    }
    return result;
  }

  async recordListingView(listingId: string): Promise<void> {
    // fn_record_listing_view تُرجع true/false — تتجاهل غير المؤهَّل بلا خطأ.
    const { error } = await supabase.rpc("fn_record_listing_view", { p_listing_id: listingId });
    if (error) throw error;
  }

  async getListingViewStats(days = 14): Promise<ListingViewStats> {
    const { data, error } = await supabase.rpc("fn_listing_view_stats", { p_days: days });
    if (error) throw error;
    return data as ListingViewStats;
  }

  async republishListing(listingId: string, durationDays: number): Promise<ExclusiveListingAgreement> {
    // fn_guard_agreement_republish (على الخادم) يرفض هذا فعليًا إن كان
    // الإعلان قد أُغلق بالفعل ببيع مكتمل عبر المنصة (status='closed') —
    // "إعادة النشر" مخصصة فقط لحالة "انتهت الفترة بلا صفقة منصة مكتملة".
    const startDate = new Date().toISOString();
    const endDate = computeEndDate(startDate, durationDays);
    const { data, error } = await supabase
      .from("exclusive_listing_agreements")
      .update({ start_date: startDate, end_date: endDate, duration_days: durationDays, signed_at: startDate })
      .eq("listing_id", listingId)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("listing_already_closed")) {
        throw new Error("هذا الإعلان بِيع فعلاً عبر المنصة، فلا يمكن إعادة نشره.");
      }
      throw error;
    }
    return rowToAgreement(data);
  }

  async activateListing(listingId: string): Promise<Listing> {
    const { data, error } = await supabase
      .from("listings")
      .update({ status: "active", closed_reason: null })
      .eq("id", listingId)
      // أعمدة عامة فقط: select() لكل الأعمدة يفشل 42501 منذ سحب صلاحية
      // exact_lat/exact_lng خادميًا (مرحلة 15) — كان يكسر النشر كليًا.
      .select(LISTING_PUBLIC_COLUMNS)
      .single();
    if (error) {
      // fn_guard_listing_activation على الخادم يرفض التفعيل بدون عقد موقَّع.
      // (في المرحلة الحالية لا يوجد قيد تسجيل المنشأة على النشر — الكل ينشر
      // بحرية؛ صرامة الاعتماد قابلة لإعادة الفرض لاحقًا إن أُريد.)
      if (error.message?.includes("missing_exclusive_agreement")) {
        throw new MissingExclusiveAgreementError();
      }
      if (error.message?.includes("free_listing_limit_reached")) {
        throw new Error(
          `free_listing_limit_reached: الحساب المجاني يسمح بنشر حتى ${FREE_ACTIVE_LISTING_LIMIT} إعلانات نشطة`
        );
      }
      throw error;
    }
    return rowToListing(data);
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const { data, error } = await supabase.from("conversations").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? rowToConversation(data) : null;
  }

  async getConversationForDeal(dealId: string): Promise<Conversation | null> {
    const { data, error } = await supabase
      .from("conversations")
      .select("*")
      .eq("deal_id", dealId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToConversation(data) : null;
  }

  async getOrCreateConversation(listingId: string, buyerId: string, sellerId: string): Promise<Conversation> {
    const { data, error } = await supabase
      .from("conversations")
      .upsert(
        { listing_id: listingId, buyer_id: buyerId, seller_id: sellerId },
        { onConflict: "listing_id,buyer_id,seller_id" }
      )
      .select()
      .single();
    if (error) {
      console.error("[offer-flow] فشل إنشاء المحادثة:", error.message);
      throw error;
    }
    return rowToConversation(data);
  }

  async listMessages(conversationId: string): Promise<Message[]> {
    return (await this.listMessagesPage(conversationId)).messages;
  }

  async listMessagesPage(
    conversationId: string,
    options?: { limit?: number; before?: string | null }
  ): Promise<MessagePage> {
    const size =
      options?.limit !== undefined && Number.isFinite(options.limit)
        ? Math.min(100, Math.max(1, Math.floor(options.limit)))
        : DEFAULT_MESSAGE_PAGE_SIZE;
    let query = supabase
      .from("messages")
      .select("id, conversation_id, sender_id, body, created_at, flagged_for_review")
      .eq("conversation_id", conversationId);
    const cursor = options?.before ? decodeMessageCursor(options.before) : null;
    if (cursor) {
      query = query.or(
        `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt."${cursor.id}")`
      );
    }
    // الأحدث أولًا بحد size+1 لمعرفة وجود أقدم، ثم عكس للعرض التصاعدي.
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(size + 1);
    if (error) throw error;
    const rows = (data ?? []).map(rowToMessage);
    const hasMoreOlder = rows.length > size;
    const messages = rows.slice(0, size).reverse();
    return {
      messages,
      hasMoreOlder,
      nextBefore: hasMoreOlder && messages.length > 0 ? encodeMessageCursor(messages[0]) : null,
    };
  }

  async sendMessage(conversationId: string, senderId: string, body: string): Promise<Message> {
    // فحص محلي أولاً لتجربة مستخدم فورية — لكن الفحص الحقيقي والملزم يقع في
    // trigger على مستوى القاعدة (fn_guard_message في message_guard.sql) الذي
    // سيرفض الإدراج بخطأ Postgres إن حاول أحد تجاوز هذا التطبيق تمامًا.
    const scan = scanMessageForCircumvention(body);
    if (scan.shouldBlock) {
      throw new CircumventionBlockedError(scan.userFacingMessage ?? "تعذّر إرسال الرسالة.");
    }

    const { data, error } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        sender_id: senderId,
        body,
        flagged_for_review: scan.shouldFlagForReview,
      })
      .select()
      .single();

    if (error) {
      // إن رفضت القاعدة الرسالة (تجاوز للفحص المحلي)، نحوّلها لنفس نوع الخطأ.
      if (error.message?.includes("circumvention_blocked")) {
        throw new CircumventionBlockedError("تم رفض الرسالة من قبل الخادم لاحتوائها على بيانات تواصل محظورة.");
      }
      throw error;
    }
    return rowToMessage(data);
  }

  async getDeal(dealId: string): Promise<Deal | null> {
    const { data, error } = await supabase.from("deals").select("*").eq("id", dealId).maybeSingle();
    if (error) throw error;
    return data ? rowToDeal(data) : null;
  }

  async findDealForListingAndUser(listingId: string, buyerId: string, sellerId: string): Promise<Deal | null> {
    // البحث من جدول الصفقات مباشرة (لا عبر conversations.deal_id) لأن الصفقة
    // اليتيمة الناتجة عن فشل الربط لا يظهر لها رابط في المحادثة، فكانت تُفلت
    // من أي فحص تكرار ويُعاد إنشاء صفقة جديدة في كل فتح للمحادثة.
    const { data, error } = await supabase
      .from("deals")
      .select("*")
      .eq("listing_id", listingId)
      .eq("buyer_id", buyerId)
      .eq("seller_id", sellerId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToDeal(data) : null;
  }

  async getOrCreateDealForConversation(
    conversationId: string,
    listingId: string,
    buyerId: string,
    sellerId: string
  ): Promise<Deal> {
    const conv = await this.getConversation(conversationId);
    if (!conv) throw new Error("المحادثة غير موجودة");

    if (conv.dealId) {
      const existing = await this.getDeal(conv.dealId);
      if (existing) return existing;
    }

    // إصلاح تكرار الصفقات: قبل الإنشاء، أعد استخدام صفقة قائمة لنفس
    // (الإعلان، المشتري، البائع). كانت كل إعادة فتح للمحادثة تُنشئ صفقة جديدة
    // لأن ربط conversations.deal_id كان يُرفض من RLS فيبقى الرابط فارغًا.
    const known = await this.findDealForListingAndUser(listingId, buyerId, sellerId);
    if (known) {
      await this.linkConversationToDeal(conversationId, known.id);
      return known;
    }

    const listing = await this.getListing(listingId);
    if (!listing) throw new Error("الإعلان غير موجود");
    // لا صفقة *جديدة* إلا على إعلان متاح ('active'). الصفقات القائمة أُعيد
    // استخدامها أعلاه (conv.dealId / findDealForListingAndUser) قبل هذا الحارس.
    // 'under_offer' = محجوز بعقد صفقة قائمة؛ 'closed' = مباع/مغلق؛ 'draft' = مسودة.
    if (listing.status !== "active") {
      throw new Error("listing_not_available: لا يمكن بدء صفقة جديدة على إعلان غير متاح (محجوز أو مغلق)");
    }

    const dealInsert: Record<string, unknown> = {
      listing_id: listingId,
      buyer_id: buyerId,
      seller_id: sellerId,
      stage: "browsing",
    };
    if (listing.purpose === "rent") {
      // مرحلة 13: لا تواريخ مختلقة — شروط الإيجار يدخلها المستأجر صراحة
      // مع عرضه عبر fn_deal_set_lease_terms، والصفقة تُنشأ بلا تواريخ.
      dealInsert.deal_type = "rent";
    }


    const { data: deal, error: dealError } = await supabase
      .from("deals")
      .insert(dealInsert)
      .select()
      .single();
    if (dealError) {
      console.error("[offer-flow] فشل إنشاء الصفقة:", dealError.message);
      throw dealError;
    }

    await this.linkConversationToDeal(conversationId, deal.id);
    return rowToDeal(deal);
  }

  // ربط المحادثة بالصفقة عبر conversations.deal_id. إن غابت سياسة UPDATE على
  // conversations يُرجع التحديث صفر صفوف بلا خطأ — نكتشف ذلك ونحذّر بدل ترك
  // الصفقة يتيمة بصمت، دون إفشال فتح المحادثة (الإصلاح الجذري هو سياسة
  // conversations_update_participant في DEPLOY_ALL.sql).
  private async linkConversationToDeal(conversationId: string, dealId: string): Promise<void> {
    const { data, error } = await supabase
      .from("conversations")
      .update({ deal_id: dealId })
      .eq("id", conversationId)
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) {
      console.warn("[deals] تعذّر ربط الصفقة بالمحادثة — هل سياسة UPDATE على conversations مفعّلة؟", conversationId);
    }
  }

  async advanceDealStage(dealId: string, to: DealStage, offerAmount?: number): Promise<Deal> {
    const current = await this.getDeal(dealId);
    if (!current) throw new Error("الصفقة غير موجودة");
    if (!isValidTransition(current.stage, to)) {
      throw new InvalidStageTransitionError(current.stage, to);
    }
    // ملاحظة: جدول deals في القاعدة يحمل أيضًا trigger (fn_guard_deal_stage)
    // يرفض أي محاولة تخطٍّ حتى عبر استدعاء مباشر لـ API، مطابقًا STAGE_ORDER.
    const updatePayload: Record<string, unknown> = { stage: to, updated_at: new Date().toISOString() };
    if (offerAmount !== undefined) updatePayload.offer_amount = offerAmount;
    const { data, error } = await supabase
      .from("deals")
      .update(updatePayload)
      .eq("id", dealId)
      .select()
      .single();
    if (error) throw error;
    // كان هذا الاستدعاء مفقودًا بالكامل — يعني سجل الإثبات (audit_log) لا
    // يُكتَب أبدًا لانتقالات مراحل الصفقة الحقيقية (عرض، قبول، عربون، عقد)
    // عند استخدام Supabase الفعلي، رغم أنه الدليل القانوني الذي تعتمد عليه
    // وثيقة منطق المنصة بالكامل. اكتُشف أثناء المراجعة وأُصلح هنا.
    await this.recordAuditEvent({ actorId: this.currentUserId, type: to, metadata: { dealId, offerAmount } });
    return rowToDeal(data);
  }

  async confirmViewing(dealId: string): Promise<Deal> {
    const { error } = await supabase.rpc("fn_deal_confirm_viewing", { p_deal_id: dealId });
    if (error) throw error;
    const updated = await this.getDeal(dealId);
    if (!updated) throw new Error("viewing_no_deal: الصفقة غير موجودة");
    return updated;
  }

  async setLeaseTerms(dealId: string, terms: LeaseTerms): Promise<Deal> {
    const { error } = await supabase.rpc("fn_deal_set_lease_terms", {
      p_deal_id: dealId,
      p_lease_start: terms.leaseStart,
      p_rent_months: terms.rentMonths,
      p_deposit_months: terms.depositMonths,
      p_notice_days: terms.noticeDays,
    });
    if (error) throw error;
    const updated = await this.getDeal(dealId);
    if (!updated) throw new Error("rent_no_deal: الصفقة غير موجودة");
    return updated;
  }

  async recordAuditEvent(event: { actorId: string; type: string; metadata: Record<string, unknown> }): Promise<void> {
    try {
      const { error } = await supabase.from("audit_log").insert({
        actor_id: event.actorId,
        type: event.type,
        metadata: event.metadata,
      });
      if (error) throw error;
    } catch (err) {
      // لا نجعل الكتابة في سجل الإثبات قاتلة للتدفق: أثناء التطوير
      // (DEV_BYPASS_AUTH) لا توجد جلسة Supabase Auth فعلية، فيكون
      // auth.uid() = NULL وترفض RLS (auth.uid() = actor_id) الإدراج.
      // للمستخدمين المسجّلين فعليًا تكتمل الكتابة وتصل القاعدة.
      console.warn("[audit] تعذّر تسجيل الحدث:", event.type, err);
    }
  }

  async listAuditEventsForUser(userId: string): Promise<AuditEvent[]> {
    const { data, error } = await supabase.from("audit_log").select("*").eq("actor_id", userId);
    if (error) throw error;
    return (data ?? []).map(rowToAuditEvent);
  }

  async listDealEvents(dealId: string): Promise<AuditEvent[]> {
    // deal_events: append-only + RLS للأطراف/المشغّلين فقط. أي رفض هنا ليس عائقًا
    // لفتح الشاشة — السجل الزمني تكميلي، فنُرجع [] ويكمل العرض مشتقًا من الجداول.
    try {
      const { data, error } = await supabase
        .from("deal_events")
        .select("*")
        .eq("deal_id", dealId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []).map(rowToAuditEvent);
    } catch (err) {
      console.warn("[deal-events] تعذّر قراءة سجل الصفقة:", dealId, err);
      return [];
    }
  }

  async sendDealLateReminders(dealId: string): Promise<{ sent: number }> {
    // استدعاء كسول عند فتح الشاشة فقط. الدالة نفسها تتحقق من صلاحية المشاهد،
    // لا تُنشئ مهلًا جديدة، ولا تكرّر إشعارًا سُجِّل سابقًا (dedupe داخل القاعدة).
    try {
      const { data, error } = await supabase.rpc("fn_deal_send_late_reminders", {
        p_deal_id: dealId,
      });
      if (error) throw error;
      const rows = Array.isArray(data) ? data : [];
      return { sent: rows.length };
    } catch (err) {
      console.warn("[deal-reminders] تعذّر اكتساح التذكيرات المتأخرة:", dealId, err);
      return { sent: 0 };
    }
  }

  async sendDealPartyReminder(dealId: string, targetUserId: string): Promise<{ sent: boolean; reason?: string }> {
    // RPC خادمي: يتحقق أن المُرسل طرف/مشغّل، وأن الهدف مشارك فعلي وليس المُرسل،
    // ويمنع التكرار داخل نافذة زمنية (dedupe في القاعدة عبر deal_events).
    try {
      const { data, error } = await supabase.rpc("fn_deal_send_party_reminder", {
        p_deal_id: dealId,
        p_target_user: targetUserId,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      const sent = Boolean(row?.sent);
      return { sent, reason: row?.reason ?? undefined };
    } catch (err) {
      console.warn("[deal-remind] تعذّر إرسال تذكير الطرف الآخر:", dealId, err);
      return { sent: false, reason: "rpc_failed" };
    }
  }

  async acceptCircumventionAgreement(userId: string): Promise<void> {
    const { error } = await supabase
      .from("circumvention_agreements")
      .upsert({ user_id: userId, clause_version: "v1", accepted_at: new Date().toISOString() });
    if (error) throw error;
  }

  async hasAcceptedCircumventionAgreement(userId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("circumvention_agreements")
      .select("user_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    return Boolean(data);
  }

  async reportCircumvention(input: {
    dealId?: string | null;
    conversationId?: string | null;
    reason: string;
  }): Promise<CircumventionFlag> {
    // نرسل الربط والسبب فقط — الحالة open والمبلِّغ يفرضهما الحارس
    // trg_guard_flag_insert على الخادم (circumvention_guard.sql).
    const { data, error } = await supabase
      .from("circumvention_flags")
      .insert({ deal_id: input.dealId ?? null, conversation_id: input.conversationId ?? null, reason: input.reason })
      .select()
      .single();
    if (error) {
      if (error.message?.includes("flags_no_reason")) throw new Error("اذكر سبب البلاغ");
      throw error;
    }
    return rowToCircumventionFlag(data);
  }

  async listCircumventionFlags(): Promise<CircumventionFlag[]> {
    // قرار RLS (flags_select_admin): المدير فقط يرى الصفوف، وغيره يحصل على [].
    const { data, error } = await supabase
      .from("circumvention_flags")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToCircumventionFlag);
  }

  async pendingApprovalCounts(): Promise<PendingApprovalCounts> {
    // head:true + count:'exact' => العدّ يتم في القاعدة بلا نقل أي صف. مقصود:
    // هذه الأرقام تظهر على أيقونة القسم لشخص قد لا يفتح /admin أصلاً، فلا داعي
    // أن يُنقل معه سجلّ توثيق يحوي مستندات أو أرقاماً شخصية بلا داع.
    // RLS يتكفّل بالصلاحية: policies_select_* للجداول تعطي is_admin وfn_user_is_staff،
    // وdcr_select تعطي أطراف الصفقة — فأي استعلام لم يجتز البوابة يعيد 0 لا خطأ.
    const count = async (
      table: string,
      build: (q: any) => any
    ): Promise<number> => {
      try {
        const { count: c, error } = await build(
          supabase.from(table).select("id", { count: "exact", head: true })
        );
        if (error) return 0;
        return c ?? 0;
      } catch {
        return 0;
      }
    };

    const [lawyerVerifications, officeRegistrations, premiumRequests, openFlags, cancellationContested] =
      await Promise.all([
        count("lawyer_verifications", (q) => q.eq("status", "pending")),
        count("office_registrations", (q) => q.eq("status", "pending")),
        count("premium_requests", (q) => q.eq("status", "pending")),
        // 'reviewing' بلاغ قيد المراجعة فعلاً — لا يُحسم ولا يُغلق وحده.
        count("circumvention_flags", (q) => q.in("status", ["open", "reviewing"])),
        count("deal_cancellation_requests", (q) => q.eq("status", "contested")),
      ]);

    return {
      lawyerVerifications,
      officeRegistrations,
      premiumRequests,
      openFlags,
      cancellationContested,
      total:
        lawyerVerifications +
        officeRegistrations +
        premiumRequests +
        openFlags +
        cancellationContested,
    };
  }

  async decideCircumventionFlag(flagId: string, decision: "confirmed" | "dismissed"): Promise<CircumventionFlag> {
    // قيود الأدوار والانتقال تُفرض تمامًا في trg_guard_flag_update.
    const { data, error } = await supabase
      .from("circumvention_flags")
      .update({ status: decision })
      .eq("id", flagId)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("flags_admin_only")) throw new Error("قصر القرار على الإدارة");
      if (error.message?.includes("flags_invalid_transition")) throw new Error("البلاغ في حالة نهائية — لا يمكن تغييره");
      if (error.message?.includes("flags_lock_fields")) throw new Error("لا يمكن تعديل حقول البلاغ بعد إنشائه");
      throw error;
    }
    return rowToCircumventionFlag(data);
  }

  async listLawyers(): Promise<Profile[]> {
    const { data, error } = await supabase.from("profiles_public").select("*").eq("is_lawyer", true);
    if (error) throw error;
    // المميز أولًا ثم الأبعد انتهاءً (تطابق أولوية الترتيب في دليل المحامين).
    const now = Date.now();
    return (data ?? [])
      .map(rowToProfile)
      .sort((a, b) => {
        const activeA = a.isPremium && a.premiumUntil && new Date(a.premiumUntil).getTime() > now ? 1 : 0;
        const activeB = b.isPremium && b.premiumUntil && new Date(b.premiumUntil).getTime() > now ? 1 : 0;
        if (activeA !== activeB) return activeB - activeA;
        const ua = activeA ? new Date(a.premiumUntil!).getTime() : 0;
        const ub = activeB ? new Date(b.premiumUntil!).getTime() : 0;
        return ub - ua;
      });
  }

  async getPlatformFees(): Promise<PlatformFees> {
    // إعدادات المنصة المالية من platform_fee_config (قراءة فقط للجميع المسجَّلين).
    // فشل مغلق: عند تعذّر القراءة أو غياب الصف/قيم غير صالحة نُطلق خطأً بدل
    // استخدام قيم مكتوبة في الكود، حتى لا تُعرض عمولة/سقوف لا تطابق القاعدة
    // (إفصاح مالي خاطئ، وتعيين أتعاب بسقف غير معروف).
    const { data, error } = await supabase
      .from("platform_fee_config")
      .select("commission_percent, lawyer_fee_cap_percent, lawyer_service_price_cap, assignment_expiry_hours")
      .eq("id", true)
      .maybeSingle();
    if (error) throw new Error(`platform_fee_config read failed: ${error.message}`);
    if (!data) throw new Error("platform_fee_config row missing");
    const commissionPercent = Number(data.commission_percent);
    const lawyerFeeCapPercent = Number(data.lawyer_fee_cap_percent);
    const lawyerServicePriceCap = Number(data.lawyer_service_price_cap);
    const assignmentExpiryHours = Number(data.assignment_expiry_hours);
    if (
      ![commissionPercent, lawyerFeeCapPercent, lawyerServicePriceCap, assignmentExpiryHours].every(
        (v) => Number.isFinite(v)
      )
    ) {
      throw new Error("platform_fee_config values invalid");
    }
    return { commissionPercent, lawyerFeeCapPercent, lawyerServicePriceCap, assignmentExpiryHours };
  }

  async assignLawyer(dealId: string, lawyerId: string, feePercent: number): Promise<LawyerAssignment> {
    // فحوص مسبقة ودية قبل الطلب للخادم — الخادم نفسه يفرض القيود نفسها
    // (fn_guard_lawyer_assignment + fn_guard_lawyer_fee_cap) كدفاع بعمق.
    const deal = await this.getDeal(dealId);
    if (!deal) throw new Error("الصفقة غير موجودة");
    if (deal.stage !== "offer_accepted") {
      throw new Error("تعيين المحامي يصح فقط بعد قبول العرض");
    }
    if (this.currentUserId !== deal.buyerId && this.currentUserId !== deal.sellerId) {
      throw new Error("لا يمكن تعيين محامٍ لصفقة لست طرفًا فيها");
    }
    if (!Number.isFinite(feePercent) || feePercent < 0) {
      throw new Error("نسبة أتعاب المحامي يجب ألا تكون سالبة");
    }
    const fees = await this.getPlatformFees();
    if (feePercent > fees.lawyerFeeCapPercent) {
      throw new Error(`أتعاب المحامي لا تتجاوز ${fees.lawyerFeeCapPercent}% من ثمن الصفقة`);
    }
    const agreement = await this.getExclusiveAgreement(deal.listingId);
    if (agreement && agreement.commissionPercent + feePercent > 100) {
      throw new Error("مجموع عمولة المنصة وأتعاب المحامي لا يمكن أن يتجاوز 100%");
    }
    const { data, error } = await supabase
      .from("lawyer_assignments")
      .insert({ deal_id: dealId, lawyer_id: lawyerId, fee_percent: feePercent })
      .select()
      .single();
    if (error) {
      // أخطاء الحارس تصل كنصّ صريح (رمز + تفاصيل) — تُترجم هنا لرسالة مفهومة.
      const msg = error.message ?? "";
      if (msg.includes("fee_exceeds_cap")) {
        throw new Error(`أتعاب المحامي لا تتجاوز ${fees.lawyerFeeCapPercent}% من ثمن الصفقة`);
      }
      if (msg.includes("wrong_stage")) {
        throw new Error("تعيين المحامي يصح فقط بعد قبول العرض");
      }
      if (msg.includes("already_assigned")) {
        throw new Error("يوجد محامٍ مُعيَّن بالفعل لهذه الصفقة");
      }
      if (msg.includes("split_over_100")) {
        throw new Error("مجموع عمولة المنصة وأتعاب المحامي لا يمكن أن يتجاوز 100%");
      }
      if (msg.includes("frozen_assignment") || msg.includes("fn_user_is_registered_lawyer")) {
        throw new Error("تعيين المحامي لصفقة مسجَّلة فقط، ولا يمكن تعديل أتعابه بعد الإرسال");
      }
      throw error;
    }
    return rowToLawyerAssignment(data);
  }

  async getLawyerAssignment(dealId: string): Promise<LawyerAssignment | null> {
    // أحدث تعيين للصفقة (توجد صفوف متعددة بعد إعادة التعيين عند رفض سابق).
    const { data, error } = await supabase
      .from("lawyer_assignments")
      .select("*")
      .eq("deal_id", dealId)
      .order("assigned_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToLawyerAssignment(data) : null;
  }

  async listDealsAssignedToLawyer(lawyerId: string): Promise<Deal[]> {
    const { data, error } = await supabase
      .from("lawyer_assignments")
      .select("deals(*)")
      .eq("lawyer_id", lawyerId)
      .eq("status", "accepted");
    if (error) throw error;
    return (data ?? []).map((r: any) => r.deals).filter(Boolean).map(rowToDeal);
  }

  async listPendingLawyerAssignments(lawyerId: string): Promise<LawyerAssignment[]> {
    const { data, error } = await supabase
      .from("lawyer_assignments")
      .select("*")
      .eq("lawyer_id", lawyerId)
      .eq("status", "pending");
    if (error) throw error;
    return (data ?? []).map(rowToLawyerAssignment);
  }

  async respondToLawyerAssignment(assignmentId: string, decision: "accepted" | "rejected"): Promise<LawyerAssignment> {
    // الفحوص الخادمية في fn_guard_lawyer_assignment_response (من هو المستجيب،
    // ومهلة الردّ) + RLS lawyer_assignments_respond (صاحب التعيين فقط) —
    // التحديث يُسجَّل responded_at بواسطة المشغّل.
    const { data, error } = await supabase
      .from("lawyer_assignments")
      .update({ status: decision })
      .eq("id", assignmentId)
      .select()
      .single();
    if (error) {
      const msg = error.message ?? "";
      if (msg.includes("assignment_expired")) {
        throw new Error("انتهت مهلة الردّ على هذا الطلب، واطلب من الطرف الآخر دعوة محامٍ جديدًا");
      }
      if (msg.includes("terminal_status")) {
        throw new Error("سبق أن ردّيت على هذا الطلب، ولا يمكن تغيير الردّ");
      }
      if (msg.includes("wrong_respondent")) {
        throw new Error("هذا الطلب ليس موجهًا إليك");
      }
      throw error;
    }
    return rowToLawyerAssignment(data);
  }

  async listDealsForUser(userId: string): Promise<Deal[]> {
    // قرار RLS (deals_select_participant_lawyer_or_admin) يحدد الصفوف: الأطراف
    // يرون صفقاتهم فقط — لا نسأل عن المستخدم في الفلتر، بل نسلّم للقاعدة.
    const { data, error } = await supabase.from("deals").select("*").order("created_at", { ascending: false });
    if (error) {
      console.error("[offer-flow] فشل جلب صفقات", userId, ":", error.message);
      throw error;
    }
    const deals = (data ?? []).map(rowToDeal);
    // البرومبت: نُعيد كل صفقات المستخدم — بما فيها صفقات إعلانات أُغلقت لاحقًا —
    // لأن الإغلاق لا يُلغي صفقة جارية. منع الصفقات الجديدة يجري عند الإنشاء
    // (getOrCreateDealForConversation)، وليس بإخفاء الصفقة القائمة.
    return deals.filter((d) => d.buyerId === userId || d.sellerId === userId);
  }

  async getEscrowDisbursement(dealId: string): Promise<EscrowDisbursement | null> {
    const { data, error } = await supabase
      .from("escrow_disbursements")
      .select("*")
      .eq("deal_id", dealId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToEscrowDisbursement(data) : null;
  }

  async payoutEscrow(dealId: string): Promise<EscrowDisbursement> {
    // نُرسل deal_id فقط — البنود يُعاد حسابها وضربها بواسطة
    // fn_guard_escrow_disbursement_insert (escrow_guard.sql) على الخادم.
    const { data, error } = await supabase.from("escrow_disbursements").insert({ deal_id: dealId }).select().single();
    if (error) {
      if (error.message?.includes("escrow_stage_locked")) throw new Error("التوزيع متاح فقط بعد توليد العقد");
      if (error.message?.includes("escrow_no_amount")) throw new Error("لا يوجد مبلغ عرض للصفقة");
      if (error.message?.includes("escrow_wrong_role")) throw new Error("البائع (أو مدير المنصة) فقط يفتح توزيع الضمان");
      if (error.message?.includes("payout_verifier_creator_separation")) throw new Error("من وثّق أموال هذه الصفقة لا ينشئ توزيع صرفها — يلزم موظف مالي آخر للإنشاء والتنفيذ");
      if (error.message?.includes("witness_signatures_incomplete")) throw new Error("لا يُصرف المبلغ قبل اكتمال توقيع شاهدين حضرا اجتماع التحقق — أكمل توقيع الشاهدين أولًا ثم أعد المحاولة");
      if (error.message?.includes("escrow_no_agreement")) throw new Error("لا عقد إدراج حصري لهذا الإعلان");
      if (error.message?.includes("duplicate") || error.message?.includes("unique")) {
        throw new Error("توزيع هذه الصفقة سبق تسجيله (لا توزيع مرتين)");
      }
      throw error;
    }
    return rowToEscrowDisbursement(data);
  }

  async listPayoutReceipts(dealId: string): Promise<EscrowPayoutReceipt[]> {
    const { data, error } = await supabase
      .from("escrow_payout_receipts")
      .select("*")
      .eq("deal_id", dealId)
      .order("payee", { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToEscrowPayoutReceipt);
  }

  async markPayoutSent(dealId: string, payee: PayoutPayee, proofPath: string, note?: string | null, transfer?: PayoutTransferConfirmation): Promise<void> {
    const { error } = await supabase.rpc("fn_payout_mark_sent", {
      p_deal_id: dealId,
      p_payee: payee,
      p_proof_path: proofPath,
      p_note: note ?? null,
      p_bank_reference: transfer?.bankReference?.trim() || null,
      p_amount_confirmed: transfer?.amountConfirmed ?? null,
      p_currency: transfer?.currency?.trim() || null,
    });
    if (error) throw error;
  }

  async storePayoutProof(dealId: string, payee: PayoutPayee, base64: string, note?: string | null, mime = "image/jpeg", transfer?: PayoutTransferConfirmation): Promise<void> {
    const normalized = normalizeUploadMime(mime);
    const isPdf = normalized === "application/pdf";
    const path = `${this.currentUserId}/${dealId}-payout-${payee}-${Date.now()}.${isPdf ? "pdf" : "jpg"}`;
    const arrayBuffer = atob(base64);
    const data = new Uint8Array(arrayBuffer.length);
    for (let i = 0; i < arrayBuffer.length; i += 1) data[i] = arrayBuffer.charCodeAt(i);
    const { error: upErr } = await supabase.storage
      .from("transaction-proofs")
      .upload(path, data, { contentType: normalized, upsert: true });
    if (upErr) throw new Error(`payout_proof_upload_failed: ${upErr.message}`);
    await this.markPayoutSent(dealId, payee, path, note, transfer);
  }

  async confirmPayoutReceipt(dealId: string, payee: PayoutPayee, ackText: string): Promise<void> {
    const { error } = await supabase.rpc("fn_payout_confirm_receipt", {
      p_deal_id: dealId,
      p_payee: payee,
      p_ack_text: ackText,
    });
    if (error) throw error;
  }

  async disputePayoutReceipt(dealId: string, payee: PayoutPayee, reason: string): Promise<void> {
    const { error } = await supabase.rpc("fn_payout_dispute_receipt", {
      p_deal_id: dealId,
      p_payee: payee,
      p_reason: reason,
    });
    if (error) throw error;
  }

  async resendPayoutNotification(dealId: string, payee: PayoutPayee): Promise<void> {
    const { error } = await supabase.rpc("fn_payout_resend_notification", {
      p_deal_id: dealId,
      p_payee: payee,
    });
    if (error) throw error;
  }

  async setContractDocumentRef(dealId: string, documentRef: string): Promise<Deal> {
    const { data, error } = await supabase
      .from("deals")
      .update({ contract_document_ref: documentRef.trim(), updated_at: new Date().toISOString() })
      .eq("id", dealId)
      .select()
      .single();
    if (error) {
      if (
        error.message?.includes("escrow_stage_locked") ||
        error.message?.includes("deal_contract_ref_locked") ||
        error.message?.includes("deal_contract_ref_stage")
      ) {
        throw new Error("لا يمكن تعديل مرجع العقد في هذه المرحلة (يُعيَّن مرة واحدة بعد توليد العقد وقبل الصرف)");
      }
      throw error;
    }
    return rowToDeal(data);
  }

  async submitPropertyVerification(input: {
    listingId: string;
    lawyerId: string;
    status: "verified" | "rejected";
    notes: string;
  }): Promise<PropertyVerification> {
    if (input.status === "rejected" && !input.notes.trim()) {
      throw new Error("أضف سببًا واضحًا للرفض");
    }
    // فحوص مسبقة ودية مطابقة لـ fn_guard_property_verification: لا توثيق من
    // محامٍ غير مُعيَّن على صفقة هذا الإعلان، ولا إعادة كتابة قرار verified.
    const { data: assigned, error: assignErr } = await supabase
      .from("lawyer_assignments")
      .select("deals(listing_id)")
      .eq("lawyer_id", input.lawyerId);
    if (assignErr) throw assignErr;
    const isAssigned = (assigned ?? []).some(
      (r: any) => r.deals?.listing_id === input.listingId
    );
    if (!isAssigned) {
      throw new Error("لا يمكنك توثيق هذا الإعلان — لست المحامي المُعيَّن على صفقته");
    }
    const latest = await this.getLatestPropertyVerification(input.listingId);
    if (latest?.status === "verified") {
      throw new Error("تم اعتماد المستندات مسبقًا، ولا يُعاد الاعتماد بعد قرار اعتماد سابق");
    }
    const { data, error } = await supabase
      .from("property_verifications")
      .insert({
        listing_id: input.listingId,
        lawyer_id: input.lawyerId,
        status: input.status,
        notes: input.notes,
        verified_at: input.status === "verified" ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (error) throw error;
    return rowToPropertyVerification(data);
  }

  async getLatestPropertyVerification(listingId: string): Promise<PropertyVerification | null> {
    const { data, error } = await supabase
      .from("property_verifications")
      .select("*")
      .eq("listing_id", listingId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToPropertyVerification(data) : null;
  }

  async getOffice(officeId: string): Promise<Office | null> {
    // offices_public لا تُرجع `phone` إلا لصاحب المكتب/الأدمن/الكادر — قراءة
    // الجدول مباشرة كانت تنقل رقم المكتب إلى جهاز أي مشترٍ (تسريب تواصل خارج
    // المنصة). RLS لما هو مخفي يبقى سارياً لأن الـ view مبني security_invoker.
    const { data, error } = await supabase.from("offices_public").select("*").eq("id", officeId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return this.resolveSupabaseOfficePremium(rowToOffice(data));
  }
  // رويا (roya_premium_enabled) تُقرأ مرة وتُخزَّن مؤقتًا (TTL 60s): كانت
  // تُقرأ من قاعدة البيانات لكل مكتب في كل قائمة — مكالمات N+1 غير ضرورية.
  private royaEnabledCache: { at: number; value: boolean } | null = null;
  private async resolveSupabaseOfficePremium(office: Office): Promise<Office> {
    // كانت هذه تستدعي getOfficeOwnerEmail (auth.users) لكل مكتب — دائمًا null
    // لأن auth.users لا يُقرأ عبر PostgREST، فتتعطل قاعدة «رويا» الكاملة؛
    // يبقى is_premium المخزّن خادميًا (trg_zz_institutional_premium) هو ما
    // يُغذّي الشارة العمومية. صاحب المكتب يصل لبريده عبر RPC فتسري عليه قاعدة
    // رويا في قائمة المكاتب الشخصية.
    const enabled = await this.getRoyaPremiumEnabled();
    const { data: ownerProfile } = await supabase
      .from("profiles")
      .select("is_admin")
      .eq("id", office.ownerId)
      .maybeSingle();
    const st = resolveEffectivePremium(office, null, enabled, Boolean(ownerProfile?.is_admin));
    return { ...office, isPremium: st.isPremium, premiumUntil: st.premiumUntil };
  }

  async listOfficeListings(officeId: string): Promise<Listing[]> {
    const { data, error } = await supabase
      .from("listings")
      .select(listingColumnsForViewer(this.currentUserId, liveSupabaseIsAnonymous) as string)
      .eq("office_id", officeId)
      .eq("status", "active");
    if (error) throw error;
    return (data ?? []).map(rowToListing);
  }

  async listOfficeReviews(officeId: string): Promise<OfficeReview[]> {
    const { data, error } = await supabase
      .from("office_reviews")
      .select("*")
      .eq("office_id", officeId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToOfficeReview);
  }

  async getOfficeReviewForDeal(dealId: string): Promise<OfficeReview | null> {
    const { data, error } = await supabase
      .from("office_reviews")
      .select("*")
      .eq("deal_id", dealId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToOfficeReview(data) : null;
  }

  async submitOfficeReview(input: {
    officeId: string;
    dealId: string;
    reviewerId: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
  }): Promise<OfficeReview> {
    // كل شروط الأهلية (تقدّم الصفقة، تطابق المكتب، مشاركة المُقيِّم الفعلية،
    // منع الازدواج) مفروضة خادميًا في fn_guard_office_review — لا نكررها هنا،
    // فقط نمرّر الخطأ كما هو إن رفضه الخادم.
    const { data, error } = await supabase
      .from("office_reviews")
      .insert({
        office_id: input.officeId,
        deal_id: input.dealId,
        reviewer_id: input.reviewerId,
        rating: input.rating,
        comment: input.comment,
      })
      .select()
      .single();
    if (error) throw error;
    return rowToOfficeReview(data);
  }

  async setIsLawyer(userId: string, isLawyer: boolean): Promise<Profile> {
    const { data, error } = await supabase
      .from("profiles")
      .update({ is_lawyer: isLawyer })
      .eq("id", userId)
      .select()
      .single();
    if (error) {
      // قاعدة fn_guard_profile_lawyer_claim ترفض التفعيل الذاتي بلا طلب معتمد.
      if (error.message?.includes("lawyer_claim_locked")) {
        throw new Error("لا يمكن تفعيل صفة المحامي إلا بعد اعتماد طلبك من إدارة المنصة");
      }
      throw error;
    }
    return rowToProfile(data);
  }

  async setAccountType(userId: string, accountType: "individual" | "office" | "company"): Promise<Profile> {
    const { data, error } = await supabase
      .from("profiles")
      .update({ account_type: accountType })
      .eq("id", userId)
      .select()
      .single();
    if (error) throw error;
    return rowToProfile(data);
  }

  async requestOfficeRegistration(input: {
    ownerId: string;
    officeId: string;
    businessName: string;
    commercialRegNo: string;
    taxCardNo?: string | null;
    documents?: string[];
  }): Promise<OfficeRegistration> {
    const { data, error } = await supabase
      .from("office_registrations")
      .insert({
        owner_id: input.ownerId,
        office_id: input.officeId,
        business_name: input.businessName,
        commercial_reg_no: input.commercialRegNo,
        tax_card_no: input.taxCardNo ?? null,
        documents: input.documents ?? [],
      })
      .select()
      .single();
    if (error) {
      if (error.message?.includes("registration_must_start_pending")) {
        throw new Error("يجب أن يبدأ طلب التسجيل بحالة قيد المراجعة");
      }
      throw error;
    }
    return rowToOfficeRegistration(data);
  }

  async getOfficeRegistration(officeId: string): Promise<OfficeRegistration | null> {
    const { data, error } = await supabase
      .from("office_registrations_public")
      .select("*")
      .eq("office_id", officeId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToOfficeRegistration(data) : null;
  }

  /** نسخة الاستقرار الكاملة لطلب تسجيل مكتب يملكه المستخدم الحالي (RLS: صاحب/مشغّل). */
  async getOwnOfficeRegistration(officeId: string): Promise<OfficeRegistration | null> {
    const { data, error } = await supabase
      .from("office_registrations")
      .select("*")
      .eq("office_id", officeId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToOfficeRegistration(data) : null;
  }

  async listAllOfficeRegistrations(): Promise<OfficeRegistration[]> {
    const { data, error } = await supabase
      .from("office_registrations")
      .select("*")
      .order("requested_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToOfficeRegistration);
  }

  async decideOfficeRegistration(
    registrationId: string,
    decision: "approved" | "rejected",
    adminNotes?: string
  ): Promise<OfficeRegistration> {
    const { data, error } = await supabase
      .from("office_registrations")
      .update({ status: decision, admin_notes: adminNotes ?? "" })
      .eq("id", registrationId)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("registration_decision_admin_only")) {
        throw new Error("قرار الاعتماد متاح لمديري المنصة فقط");
      }
      if (error.message?.includes("invalid_status_transition")) {
        throw new Error("لا يمكن اتخاذ قرار إلا على طلب قيد المراجعة");
      }
      throw error;
    }
    return rowToOfficeRegistration(data);
  }

  async resubmitOfficeRegistration(
    registrationId: string,
    input?: { businessName?: string; commercialRegNo?: string; taxCardNo?: string | null }
  ): Promise<OfficeRegistration> {
    const payload: Record<string, unknown> = { status: "pending", admin_notes: "", decided_by: null, decided_at: null };
    if (input) {
      if (input.businessName !== undefined) payload.business_name = input.businessName;
      if (input.commercialRegNo !== undefined) payload.commercial_reg_no = input.commercialRegNo;
      if (input.taxCardNo !== undefined) payload.tax_card_no = input.taxCardNo;
    }
    const { data, error } = await supabase
      .from("office_registrations")
      .update(payload)
      .eq("id", registrationId)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("invalid_status_transition")) {
        throw new Error("إعادة الإرسال مشروعة لطلب مرفوض فقط");
      }
      throw error;
    }
    return rowToOfficeRegistration(data);
  }

  async submitLawyerVerification(input: {
    lawyerId: string;
    kind: "individual" | "firm";
    fullName?: string | null;
    barNumber?: string | null;
    firmName?: string | null;
    licenseNumber?: string | null;
    licenseImageUrl?: string | null;
    specialization?: string | null;
    documents?: string | null;
    bio?: string | null;
    city?: string | null;
    consultationFee?: number | null;
    verificationFee?: number | null;
    draftingFee?: number | null;
  }): Promise<LawyerVerification> {
    const payload = {
      kind: input.kind,
      full_name: input.fullName?.trim() || null,
      bar_number: input.barNumber?.trim() || null,
      firm_name: input.firmName?.trim() || null,
      license_number: input.licenseNumber?.trim() || null,
      license_image_url: input.licenseImageUrl ?? null,
      specialization: input.specialization ?? null,
      documents: input.documents ?? null,
      bio: input.bio ?? null,
      city: input.city ?? null,
      consultation_fee: input.consultationFee ?? null,
      verification_fee: input.verificationFee ?? null,
      drafting_fee: input.draftingFee ?? null,
    };
    // إن وُجد طلب سابق مرفوض نعيد فتحه بالبيانات الجديدة (مرآة
    // fn_guard_lawyer_verification_update: rejected → pending لصاحب الطلب).
    const previous = await this.getLawyerVerification(input.lawyerId);
    if (previous && previous.status === "rejected") {
      const { data, error } = await supabase
        .from("lawyer_verifications")
        .update({ ...payload, status: "pending" })
        .eq("id", previous.id)
        .select()
        .single();
      if (error) {
        if (error.message?.includes("lawyer_reopen_owner_only")) {
          throw new Error("لا يمكنك تقديم طلب اعتماد عن شخص آخر");
        }
        if (
          error.message?.includes("lawyer_decision_fields_locked") ||
          error.message?.includes("invalid_status_transition")
        ) {
          throw new Error("راجعت الإدارة طلبك للتوّ — أعد فتح الشاشة ثم حاول مجددًا");
        }
        throw error;
      }
      return rowToLawyerVerification(data);
    }
    if (previous) {
      throw new Error("يوجد طلب اعتماد قيد المراجعة لهذا الحساب بالفعل");
    }
    const { data, error } = await supabase
      .from("lawyer_verifications")
      .insert({ lawyer_id: input.lawyerId, ...payload })
      .select()
      .single();
    if (error) {
      if (
        error.message?.includes("lawyer_verification_kind_required") ||
        error.message?.includes("lawyer_full_name_required") ||
        error.message?.includes("lawyer_bar_number_required")
      ) {
        throw new Error("الاسم الكامل ورقم قيد النقابة مطلوبان لتقديم طلب اعتماد محامٍ فرد");
      }
      if (error.message?.includes("law_firm_name_required") || error.message?.includes("law_firm_license_required")) {
        throw new Error("اسم مكتب المحاماة ورقم الترخيص مطلوبان لتقديم طلب اعتماد مكتب");
      }
      if (error.message?.includes("lawyer_claim_not_own")) {
        throw new Error("لا يمكنك تقديم طلب اعتماد عن شخص آخر");
      }
      if (error.message?.includes("duplicate key")) {
        throw new Error("يوجد طلب اعتماد قيد المراجعة لهذا الحساب بالفعل");
      }
      throw error;
    }
    return rowToLawyerVerification(data);
  }

  async getLawyerVerification(lawyerId: string): Promise<LawyerVerification | null> {
    const { data, error } = await supabase
      .from("lawyer_verifications_public")
      .select("*")
      .eq("lawyer_id", lawyerId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToLawyerVerification(data) : null;
  }

  /** نسخة الاستقرار الكاملة لطلب المستخدم نفسه (RLS: صاحب/مشغّل) — لأغراض التحرير فقط. */
  async getOwnLawyerVerification(lawyerId: string): Promise<LawyerVerification | null> {
    const { data, error } = await supabase
      .from("lawyer_verifications")
      .select("*")
      .eq("lawyer_id", lawyerId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToLawyerVerification(data) : null;
  }

  /** كود غرفة الفيديو العشوائي 128-bit للصفقة — يُنشأ عند أول طلب (طرف/محامٍ/مشغّل). */
  async getDealVideoRoom(dealId: string): Promise<string> {
    const { data, error } = await supabase.rpc("fn_deal_video_room", {
      p_deal_id: dealId,
    });
    if (error) {
      if (error.message?.includes("video_room_forbidden")) {
        throw new Error("غرفة الفيديو لأطراف الصفقة والمحامي المعيَّن فقط.");
      }
      throw error;
    }
    return String(data ?? "");
  }

  async listAllLawyerVerifications(): Promise<LawyerVerification[]> {
    const { data, error } = await supabase
      .from("lawyer_verifications")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToLawyerVerification);
  }

  async decideLawyerVerification(
    verificationId: string,
    decision: "approved" | "rejected",
    adminNotes?: string
  ): Promise<LawyerVerification> {
    const { data, error } = await supabase
      .from("lawyer_verifications")
      .update({ status: decision, admin_notes: adminNotes ?? "" })
      .eq("id", verificationId)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("lawyer_decision_admin_only")) {
        throw new Error("قرار الاعتماد متاح لمديري المنصة فقط");
      }
      if (error.message?.includes("invalid_status_transition")) {
        throw new Error("لا يمكن اتخاذ قرار إلا على طلب قيد المراجعة");
      }
      throw error;
    }
    return rowToLawyerVerification(data);
  }

  async updateLawyerServices(input: {
    lawyerId: string;
    bio?: string | null;
    city?: string | null;
    consultationFee?: number | null;
    verificationFee?: number | null;
    draftingFee?: number | null;
  }): Promise<LawyerVerification> {
    if (input.lawyerId !== this.currentUserId) {
      throw new Error("لا يمكنك تعديل ملف المحامي عن شخص آخر");
    }
    const current = await this.getLawyerVerification(input.lawyerId);
    if (!current) throw new Error("لا يوجد طلب اعتماد لهذا الحساب");
    const patch: Record<string, unknown> = {};
    if (input.bio !== undefined) patch.bio = input.bio ?? null;
    if (input.city !== undefined) patch.city = input.city ?? null;
    if (input.consultationFee !== undefined) patch.consultation_fee = input.consultationFee ?? null;
    if (input.verificationFee !== undefined) patch.verification_fee = input.verificationFee ?? null;
    if (input.draftingFee !== undefined) patch.drafting_fee = input.draftingFee ?? null;
    const { data, error } = await supabase
      .from("lawyer_verifications")
      .update(patch)
      .eq("id", current.id)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("lawyer_verification_locked")) {
        throw new Error("ملف الاعتماد المعتمد نهائي — بيانات الهوية لا تُعدَّل ذاتيًا");
      }
      if (error.message?.includes("lawyer_verifications_fee_non_negative")) {
        throw new Error("الرسوم يجب أن تكون رقمًا غير سالب");
      }
      throw error;
    }
    return rowToLawyerVerification(data);
  }

  /** دخول الخادم لـ"دليل المحامين" — تجميع الإحصاءات (مثل listOfficesDirectory). */
  async listLawyerDirectory(): Promise<LawyerDirectoryItem[]> {
    const lawyers = await this.listLawyers();
    const { data: verifs, error: verr } = await supabase
      .from("lawyer_verifications_public")
      .select("*")
      .eq("status", "approved");
    if (verr) throw verr;
    const verifByLawyer = new Map<string, LawyerVerification>(
      (verifs ?? []).map((r) => [r.lawyer_id, rowToLawyerVerification(r)])
    );
    const firms = await this.listLawFirms();
    const firmByOwner = new Map<string, LawFirm>(
      firms.filter((f) => f.status === "approved").map((f) => [f.ownerId, f])
    );
    const { data: revs, error: rerr } = await supabase
      .from("lawyer_reviews")
      .select("lawyer_id, rating");
    if (rerr) throw rerr;
    const revStats = new Map<string, { total: number; count: number }>();
    for (const r of revs ?? []) {
      const cur = revStats.get(r.lawyer_id) ?? { total: 0, count: 0 };
      cur.total += Number(r.rating);
      cur.count += 1;
      revStats.set(r.lawyer_id, cur);
    }
    const { data: assigns, error: aerr } = await supabase
      .from("lawyer_assignments")
      .select("lawyer_id, deal_id")
      .eq("status", "accepted");
    if (aerr) throw aerr;
    const dealIds = [...new Set((assigns ?? []).map((a) => a.deal_id))];
    let dealStages = new Map<string, string>();
    if (dealIds.length > 0) {
      const { data: deals, error: derr } = await supabase
        .from("deals")
        .select("id, stage")
        .in("id", dealIds);
      if (derr) throw derr;
      dealStages = new Map((deals ?? []).map((d) => [d.id, d.stage]));
    }
    const completedCount = new Map<string, number>();
    for (const a of assigns ?? []) {
      if (dealStages.get(a.deal_id) === "contract_generated") {
        completedCount.set(a.lawyer_id, (completedCount.get(a.lawyer_id) ?? 0) + 1);
      }
    }
    const items: LawyerDirectoryItem[] = [];
    for (const p of lawyers) {
      const verification = verifByLawyer.get(p.id);
      if (!verification) continue;
      const s = revStats.get(p.id);
      items.push({
        profile: p,
        verification,
        firm: firmByOwner.get(p.id) ?? null,
        rating: s && s.count > 0 ? s.total / s.count : 0,
        reviewCount: s?.count ?? 0,
        completedCount: completedCount.get(p.id) ?? 0,
        bestPrice: bestAnnouncedPrice(verification),
      });
    }
    // المميز أولًا (الاشتراك الفاعل الآن)، ثم الأبعد انتهاءً، ثم الأعلى
    // تقييمًا → الأكثر تقييدًا → الأكثر عمليات منجزة → الاسم.
    const now = Date.now();
    return items.sort((a, b) => {
      const activeA =
        a.profile.isPremium && a.profile.premiumUntil && new Date(a.profile.premiumUntil).getTime() > now ? 1 : 0;
      const activeB =
        b.profile.isPremium && b.profile.premiumUntil && new Date(b.profile.premiumUntil).getTime() > now ? 1 : 0;
      if (activeA !== activeB) return activeB - activeA;
      const ua = activeA ? new Date(a.profile.premiumUntil!).getTime() : 0;
      const ub = activeB ? new Date(b.profile.premiumUntil!).getTime() : 0;
      if (ua !== ub) return ub - ua;
      if (a.rating !== b.rating) return b.rating - a.rating;
      if (a.reviewCount !== b.reviewCount) return b.reviewCount - a.reviewCount;
      if (a.completedCount !== b.completedCount) return b.completedCount - a.completedCount;
      return (a.profile.fullName || "").localeCompare(b.profile.fullName || "", "ar");
    });
  }

  async getLawyerPublicProfile(lawyerId: string): Promise<LawyerDirectoryItem | null> {
    const items = await this.listLawyerDirectory();
    return items.find((i) => i.profile.id === lawyerId) ?? null;
  }

  async listLawyerReviews(lawyerId: string): Promise<LawyerReview[]> {
    const { data, error } = await supabase
      .from("lawyer_reviews")
      .select("*")
      .eq("lawyer_id", lawyerId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToLawyerReview);
  }

  async getLawyerReviewForDeal(dealId: string): Promise<LawyerReview | null> {
    const { data, error } = await supabase
      .from("lawyer_reviews")
      .select("*")
      .eq("deal_id", dealId)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToLawyerReview(data) : null;
  }

  async getAssignedLawyerForDeal(
    dealId: string
  ): Promise<{ lawyerId: string; assignment: LawyerAssignment } | null> {
    const { data, error } = await supabase
      .from("lawyer_assignments")
      .select("*")
      .eq("deal_id", dealId)
      .eq("status", "accepted")
      .order("responded_at", { ascending: false, nullsFirst: false })
      .order("assigned_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? { lawyerId: data.lawyer_id, assignment: rowToLawyerAssignment(data) } : null;
  }

  async submitLawyerReview(input: {
    lawyerId: string;
    dealId: string;
    reviewerId: string;
    rating: 1 | 2 | 3 | 4 | 5;
    comment: string;
  }): Promise<LawyerReview> {
    // كل شروط الأهلية (تقدم الصفقة، كون المحامي المُعيَّن المقبول، ومشاركة
    // المُقيِّم الفعلية، والازدواج) مفروضة خادميًا في fn_guard_lawyer_review.
    const { data, error } = await supabase
      .from("lawyer_reviews")
      .insert({
        lawyer_id: input.lawyerId,
        deal_id: input.dealId,
        reviewer_id: input.reviewerId,
        rating: input.rating,
        comment: input.comment,
      })
      .select()
      .single();
    if (error) {
      if (error.message?.includes("invalid_deal")) {
        throw new Error("الصفقة غير موجودة");
      }
      if (error.message?.includes("deal_not_advanced_enough")) {
        throw new Error("لا يمكن تقييم المحامي قبل دفع العربون على الأقل");
      }
      if (error.message?.includes("lawyer_mismatch")) {
        throw new Error("لا يمكن تقييم محامٍ لم يُعيَّن مقبولًا لهذه الصفقة");
      }
      if (error.message?.includes("not_a_deal_participant")) {
        throw new Error("المُقيِّم ليس طرفًا في هذه الصفقة");
      }
      if (error.message?.includes("duplicate key")) {
        throw new Error("تم تقييم هذا المحامي لهذه الصفقة مسبقًا");
      }
      throw error;
    }
    return rowToLawyerReview(data);
  }

  async requestPremium(input: {
    requesterId: string;
    officeId: string | null;
    planId: "pro" | "office" | "lawyer";
    paymentAmount?: number | null;
    paymentProof?: { base64: string; mime?: string } | null;
    requestedDurationDays?: number | null;
  }): Promise<PremiumRequest> {
    // إثبات التحويل يُرفع أولًا لنطاق "premium-proofs" خاص (RLS: مالك الكائن
    // والإدارة/الكادر فقط — نفس نمط transaction-proofs) ثم يُسجَّل مساره مع الطلب.
    let proofPath: string | null = null;
    if (input.paymentProof?.base64) {
      proofPath = await this.storePremiumProof(input.requesterId, input.paymentProof.base64, input.paymentProof.mime);
    }
    const { data, error } = await supabase
      .from("premium_requests")
      .insert({
        requester_id: input.requesterId,
        office_id: input.officeId,
        plan_id: input.planId,
        requested_duration_days: input.requestedDurationDays ?? null,
        payment_amount: input.paymentAmount ?? null,
        payment_method: input.paymentProof?.base64 ? "bank_transfer" : null,
        payment_proof_path: proofPath,
      })
      .select()
      .single();
    if (error) {
      if (error.message?.includes("premium_request_must_start_pending")) {
        throw new Error("يجب أن يبدأ طلب التفعيل بحالة قيد المراجعة");
      }
      if (error.message?.includes("premium_requests_office_one_open")) {
        throw new Error("يوجد طلب تفعيل مفتوح لهذا المكتب بالفعل");
      }
      if (error.message?.includes("lawyer_plan_not_allowed")) {
        throw new Error("اشتراك باقة المحامي متاح للمحامي المعتمد فقط.");
      }
      if (error.message?.includes("office_not_owned")) {
        throw new Error("لا تملك هذا المكتب");
      }
      throw error;
    }
    return rowToPremiumRequest(data);
  }

  async getPremiumRequest(officeId: string): Promise<PremiumRequest | null> {
    const { data, error } = await supabase
      .from("premium_requests")
      .select("*")
      .eq("office_id", officeId)
      .neq("status", "rejected")
      .maybeSingle();
    if (error) throw error;
    return data ? rowToPremiumRequest(data) : null;
  }

  async getMyPremiumRequest(): Promise<PremiumRequest | null> {
    const { data, error } = await supabase
      .from("premium_requests")
      .select("*")
      .eq("requester_id", this.currentUserId)
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToPremiumRequest(data) : null;
  }

  async listAllPremiumRequests(): Promise<PremiumRequest[]> {
    const { data, error } = await supabase
      .from("premium_requests")
      .select("*")
      .order("requested_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToPremiumRequest);
  }

  async decidePremiumRequest(
    requestId: string,
    decision: "approved" | "rejected",
    durationDays?: number | null,
    adminNotes?: string
  ): Promise<PremiumRequest> {
    const payload: Record<string, unknown> = {
      status: decision,
      admin_notes: adminNotes ?? "",
    };
    if (decision === "rejected") {
      payload.duration_days = null;
    }
    // عند الاعتماد بلا مدة صريحة: مدى الحياة (نفس نمط التفعيل اليدوي من
    // لوحة الإدارة حيث يختار المدير "مدى الحياة".)
    if (decision === "approved") {
      payload.duration_days = durationDays ?? LIFETIME_DURATION_DAYS;
    }
    const { data, error } = await supabase
      .from("premium_requests")
      .update(payload)
      .eq("id", requestId)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("premium_decision_admin_only")) {
        throw new Error("قرار التفعيل متاح لمديري المنصة فقط");
      }
      if (error.message?.includes("invalid_status_transition")) {
        throw new Error("لا يمكن اتخاذ قرار إلا على طلب قيد المراجعة");
      }
      if (error.message?.includes("premium_duration_required")) {
        throw new Error("يجب تحديد مدة التفعيل عند الاعتماد");
      }
      throw error;
    }
    return rowToPremiumRequest(data);
  }

  async resubmitPremiumRequest(requestId: string): Promise<PremiumRequest> {
    const { data, error } = await supabase
      .from("premium_requests")
      .update({ status: "pending", admin_notes: "", decided_by: null, decided_at: null, duration_days: null })
      .eq("id", requestId)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("invalid_status_transition")) {
        throw new Error("إعادة الإرسال مشروعة لطلب مرفوض فقط");
      }
      throw error;
    }
    return rowToPremiumRequest(data);
  }

  async listAllListingsForAdmin(): Promise<Listing[]> {
    // بلا فلتر status — تعتمد على سياسة listings_select_active_or_admin
    // للسماح لمستخدم is_admin=true برؤية كل الإعلانات؛ لأي مستخدم آخر ستُعيد
    // Postgres الصفوف المسموحة له فقط (النشطة + إعلاناته الخاصة)، لا خطأً.
    const { data, error } = await supabase.from("listings").select(LISTING_PUBLIC_COLUMNS).order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToListing);
  }

  async listAllOffices(): Promise<Office[]> {
    // نفس سبب getOffice: الدليل العام لا ينقل أرقام المكاتب (إلا لمن يحق له).
    const { data, error } = await supabase.from("offices_public").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return Promise.all((data ?? []).map((row) => this.resolveSupabaseOfficePremium(rowToOffice(row))));
  }

  async listOfficesDirectory(): Promise<OfficeDirectoryItem[]> {
    // المكاتب المخفية لا تظهر في الدليل العام إطلاقًا (تطابقًا مع المعطّل في
    // mock وقائمة الخريطة) — كانت تتسرّب هنا مع أرقام هواتفها.
    const offices = (await this.listAllOffices()).filter((o) => !o.isHidden);
    const { data, error } = await supabase.from("office_reviews").select("office_id, rating");
    if (error) throw error;
    const stats = new Map<string, { total: number; count: number }>();
    for (const row of data ?? []) {
      const cur = stats.get(row.office_id) ?? { total: 0, count: 0 };
      cur.total += Number(row.rating);
      cur.count += 1;
      stats.set(row.office_id, cur);
    }
    const items: OfficeDirectoryItem[] = offices.map((o) => {
      const s = stats.get(o.id);
      return {
        office: o,
        rating: s && s.count > 0 ? s.total / s.count : 0,
        reviewCount: s?.count ?? 0,
      };
    });
    return rankOffices(items);
  }

  async getOfficePremiumMap(): Promise<Record<string, boolean>> {
    const offices = (await this.listAllOffices()).filter((o) => !o.isHidden);
    const map: Record<string, boolean> = {};
    for (const o of offices) map[o.id] = o.isPremium && (!o.premiumUntil || new Date(o.premiumUntil).getTime() > Date.now());
    return map;
  }

  async listAllProfiles(): Promise<Profile[]> {
    const { data, error } = await supabase.from("profiles").select("*");
    if (error) throw error;
    return (data ?? []).map(rowToProfile);
  }

  async listAllUsers(): Promise<Profile[]> {
    return this.listAllProfiles();
  }

  async setUserStatus(
    targetUserId: string,
    action: "active" | "suspended" | "banned",
    note = ""
  ): Promise<void> {
    const { error } = await supabase.rpc("fn_moderate_user", {
      p_target: targetUserId,
      p_action: action,
      p_note: note,
    });
    if (error) throw error;
  }

  async listReportedAccounts(): Promise<ReportedAccount[]> {
    // fn_reported_accounts تتحقق خادميًا أن المتصل مدير (أو service_role).
    const { data, error } = await supabase.rpc("fn_reported_accounts");
    if (error) throw error;
    return (data ?? []).map((r: any) => ({
      accountId: r.account_id,
      flagsTotal: Number(r.flags_total ?? 0),
      flagsOpen: Number(r.flags_open ?? 0),
      flagsConfirmed: Number(r.flags_confirmed ?? 0),
      flagsDismissed: Number(r.flags_dismissed ?? 0),
      lastReportedAt: r.last_reported_at ?? null,
      sampleReasons: (r.sample_reasons ?? "")
        .split(" | ")
        .map((s: string) => s.trim())
        .filter(Boolean),
    }));
  }

  async sendAdminWarning(targetUserId: string, message: string): Promise<void> {
    const { error } = await supabase.rpc("fn_admin_send_warning", {
      p_target: targetUserId,
      p_message: message,
    });
    if (error) {
      const msg = error.message ?? "";
      if (msg.includes("moderation_admin_locked")) {
        throw new Error("لا تملك صلاحية المدير اللازمة لإرسال التحذيرات.");
      }
      throw error;
    }
  }

  async setTrustScore(targetUserId: string, score: number): Promise<Profile> {
    const { error } = await supabase.rpc("fn_admin_set_trust", {
      p_target: targetUserId,
      p_score: score,
    });
    if (error) throw error;
    const { data, error: readError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", targetUserId)
      .single();
    if (readError) throw readError;
    return rowToProfile(data);
  }

  async clearTrustOverride(targetUserId: string): Promise<Profile> {
    const { error } = await supabase.rpc("fn_admin_clear_trust_override", {
      p_target: targetUserId,
    });
    if (error) throw error;
    const { data, error: readError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", targetUserId)
      .single();
    if (readError) throw readError;
    return rowToProfile(data);
  }

  async setBrokerLicense(targetUserId: string, licensed: boolean): Promise<Profile> {
    const { error } = await supabase.rpc("fn_admin_set_broker", {
      p_target: targetUserId,
      p_licensed: licensed,
    });
    if (error) throw error;
    const { data, error: readError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", targetUserId)
      .single();
    if (readError) throw readError;
    return rowToProfile(data);
  }

  async revokeLawyer(targetUserId: string): Promise<Profile> {
    const { error } = await supabase.rpc("fn_admin_revoke_lawyer", {
      p_target: targetUserId,
    });
    if (error) throw error;
    const { data, error: readError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", targetUserId)
      .single();
    if (readError) throw readError;
    return rowToProfile(data);
  }

  async adminCloseListing(listingId: string, reason = ""): Promise<Listing> {
    const { error } = await supabase.rpc("fn_admin_close_listing", {
      p_listing: listingId,
      p_reason: reason,
    });
    if (error) throw error;
    const { data, error: readError } = await supabase
      .from("listings")
      .select(LISTING_PUBLIC_COLUMNS)
      .eq("id", listingId)
      .single();
    if (readError) throw readError;
    return rowToListing(data);
  }

  async markListingSold(listingId: string, note: string): Promise<Listing> {
    // fn_mark_listing_sold خادميًا: إداري فقط، إعلان محجوز (under_offer) وله
    // صرف موثّق (escrow disbursed) — بدونها يرفض الخادم برسالة واضحة.
    const { error } = await supabase.rpc("fn_mark_listing_sold", {
      p_listing: listingId,
      p_note: note,
    });
    if (error) throw error;
    const { data, error: readError } = await supabase
      .from("listings")
      .select(LISTING_PUBLIC_COLUMNS)
      .eq("id", listingId)
      .single();
    if (readError) throw readError;
    return rowToListing(data);
  }

  async adminRestoreListing(listingId: string): Promise<Listing> {
    const { error } = await supabase.rpc("fn_admin_restore_listing", { p_listing: listingId });
    if (error) throw error;
    const { data, error: readError } = await supabase
      .from("listings")
      .select(LISTING_PUBLIC_COLUMNS)
      .eq("id", listingId)
      .single();
    if (readError) throw readError;
    return rowToListing(data);
  }

  async adminDeleteListing(listingId: string): Promise<"deleted" | "archived"> {
    const { data, error } = await supabase.rpc("fn_admin_delete_listing", { p_listing: listingId });
    if (error) throw error;
    return data === "archived" ? "archived" : "deleted";
  }

  async setOfficeHidden(officeId: string, hidden: boolean): Promise<Office> {
    const { error } = await supabase.rpc("fn_admin_set_office_hidden", {
      p_office: officeId,
      p_hidden: hidden,
    });
    if (error) throw error;
    const { data, error: readError } = await supabase
      .from("offices")
      .select("*")
      .eq("id", officeId)
      .single();
    if (readError) throw readError;
    return rowToOffice(data);
  }

  async syncProfileEmail(email: string): Promise<void> {
    const uid = this.currentUserId;
    if (!uid) return;
    const { error } = await supabase.from("profiles").update({ email }).eq("id", uid);
    if (error) throw error;
  }

  // --------------------------------------------------------------------------
  // المستندات الآمنة (secure_docs.sql) — الرابط الموقّع يُطلب من Storage REST.
  // --------------------------------------------------------------------------

  async registerPropertyDocument(input: {
    listingId: string;
    kind: PropertyDocumentKind;
    fileName: string;
    mime: string;
    sha256?: string | null;
    sizeBytes?: number;
  }): Promise<string> {
    const { data, error } = await supabase.rpc("fn_register_property_document", {
      p_listing_id: input.listingId,
      p_kind: input.kind,
      p_file_name: input.fileName,
      p_mime: input.mime,
      p_sha256: input.sha256 ?? null,
      p_size_bytes: input.sizeBytes ?? 0,
    });
    if (error) throw error;
    return data as string;
  }

  /** يحدّث حالة الصك عبر fn_set_listing_deed (يفحص الاستحقاق ويلزم برقم صك عند
   *  has_deed خادميًا) ثم يعيد الإعلان المحدّث. */
  async setListingDeed(listingId: string, deedStatus: DeedStatus, deedNumber?: string | null): Promise<Listing> {
    const { error } = await supabase.rpc("fn_set_listing_deed", {
      p_listing_id: listingId,
      p_status: deedStatus,
      p_number: deedNumber ?? null,
    });
    if (error) throw error;
    const listing = await this.getListing(listingId);
    if (!listing) throw new Error("listing_not_found");
    return listing;
  }

  /** يرفع وثيقة ملكية: يسجّل الوصف خادميًا (fn_register_property_document —
   *  يتحقق من الاستحقاق/نوع الوكالة) ثم يرفع الملف إلى storage property-docs
   *  بمسار {owner}/{doc}/{file} المطابق لمسار الوصف المسجّل. */
  async uploadPropertyDocument(input: {
    listingId: string;
    kind: PropertyDocumentKind;
    localUri: string;
    fileName?: string;
    mime?: string;
  }): Promise<PropertyDocument> {
    const fileName = input.fileName ?? input.localUri.split("/").pop()?.split("?")[0] ?? "document.jpg";
    // فحص المحتوى قبل أي طلب: بصمة فعلية (magic bytes) وحجم وتطابق
    // الامتداد/النوع — SVG وexe المتنكّر يُرفضان هنا، والخادم يعيد الفحص.
    const response = await fetch(input.localUri);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const check = validateDocumentFile({ bytes, fileName, declaredMime: input.mime });
    if (!check.ok || !check.mime) {
      throw new Error(`${check.error ?? "doc_file_type_forbidden"}: document file rejected`);
    }
    const mime = check.mime;
    const docId = await this.registerPropertyDocument({
      listingId: input.listingId,
      kind: input.kind,
      fileName,
      mime,
      sizeBytes: bytes.length,
    });
    // الرفع عبر دالة الحافة upload-doc حصرًا: تفحص البصمة خادميًا وتكتب
    // بعميل الخدمة إلى المسار المسجّل — إدراج العميل على الحاوية مغلق.
    const { data, error: uploadError } = await supabase.functions.invoke("upload-doc", {
      body: bytes,
      headers: { "x-doc-id": docId, "Content-Type": mime },
    });
    const payload = (data ?? {}) as { error?: string; sha256?: string };
    if (uploadError || payload.error) {
      throw new Error(payload.error ?? `storage_upload_failed: ${(uploadError as { message?: string })?.message ?? "unknown"}`);
    }
    const doc: PropertyDocument = {
      id: docId,
      listingId: input.listingId,
      dealId: null,
      ownerId: this.currentUserId,
      kind: input.kind,
      fileName,
      filePath: `${this.currentUserId}/${docId}/${fileName}`,
      mime,
      sizeBytes: bytes.length,
      sha256: payload.sha256 ?? null,
      status: "stored",
      rejectionReason: null,
      uploadedAt: new Date().toISOString(),
    };
    return doc;
  }

  /** رابط دالة render-doc (الكليشيه الخادمي) — بدون رمز في الـquery؛ الشاشة
   *  ترفق JWT المستخدم في ترويسة Authorization داخل WebView (verify_jwt=true
   *  عند البوابة)، والحارس الخادمي يتحقق من جلسة المشاهدة النشطة للمستند. */
  renderDocumentUrl(docId: string, _sessionToken: string): string {
    return `${supabaseUrl}/functions/v1/render-doc?doc=${encodeURIComponent(docId)}`;
  }

  async linkDocumentToDeal(docId: string, dealId: string): Promise<void> {
    const { error } = await supabase.rpc("fn_link_document_to_deal", {
      p_doc_id: docId,
      p_deal_id: dealId,
    });
    if (error) throw error;
  }

  async myViewableDocuments(): Promise<PropertyDocument[]> {
    const { data, error } = await supabase.rpc("fn_my_viewable_documents");
    if (error) throw error;
    return (data ?? []).map(rowToPropertyDocument);
  }

  async startDocumentView(docId: string, ttlSeconds = 600): Promise<DocumentViewSession> {
    const { data, error } = await supabase.rpc("fn_start_document_view", {
      p_document_id: docId,
      p_ttl_seconds: ttlSeconds,
    });
    if (error) throw error;
    return {
      sessionId: data.session_id,
      sessionToken: data.session_token,
      filePath: data.file_path,
      expiresAt: data.expires_at,
      startedAt: data.started_at ?? data.expires_at,
      fileName: data.file_name,
      kind: data.kind,
      dealId: data.deal_id ?? null,
      viewerName: data.viewer_name ?? null,
      viewerRole: data.viewer_role ?? "participant",
    };
  }

  async endDocumentView(sessionId: string): Promise<void> {
    const { error } = await supabase.rpc("fn_end_document_view", { p_session_id: sessionId });
    if (error) throw error;
  }

  async closeDealSessions(dealId: string): Promise<void> {
    const { error } = await supabase.rpc("fn_close_deal_sessions", { p_deal_id: dealId });
    if (error) throw error;
  }

  async getDocumentSignedUrl(filePath: string, ttlSeconds: number): Promise<string> {
    // توقيع عبر REST (/storage/v1/object/sign/...) — يتطلب سياسة
    // property_docs_sign_session_entitled (جلسة نشطة أو مالك). لا يتطلب دوال
    // storage.create_signed_url التي أُزيلت من نسخ Supabase الحديثة.
    const { data, error } = await supabase.storage.from("property-docs").createSignedUrl(filePath, ttlSeconds);
    if (error) throw new Error(`doc_signed_url_failed: ${error.message}`);
    if (!data?.signedUrl) throw new Error("doc_signed_url_failed");
    return data.signedUrl;
  }

  // --------------------------------------------------------------------------
  // شهود العقد (deal_witnesses + دالة الحافة witness)
  // --------------------------------------------------------------------------

  async inviteDealWitness(
    dealId: string,
    input: {
      fullName: string;
      nationality?: string;
      idNumber: string;
      idType?: IdentityType | null;
      photos?: { front?: { uri: string; mime?: string }; back?: { uri: string; mime?: string } };
    }
  ): Promise<{ witnessId: string; inviteToken: string; inviteUrl: string }> {
    const { data, error } = await supabase.rpc("fn_invite_witness", {
      p_deal_id: dealId,
      p_full_name: input.fullName,
      p_nationality: input.nationality ?? null,
      p_id_number: input.idNumber,
      p_id_type: input.idType ?? null,
    });
    if (error) throw error;
    const payload = (data ?? {}) as { id: string; inviteToken: string };
    // إثبات الهوية إلزامي: رفع وجهَي المستند (صورة أو PDF) إلى الحاوية الخاصة
    // witness-docs بمسار الدعوة ثم تسجيلهما خادميًا (fn_witness_record_invite_docs).
    if (!payload.id) throw new Error("witness_not_found");
    const front = input.photos?.front;
    const back = input.photos?.back;
    if (!front?.uri || !back?.uri) throw new Error("witness_docs_required");
    const frontMime = normalizeUploadMime(front.mime, front.uri);
    const backMime = normalizeUploadMime(back.mime, back.uri);
    const frontPath = `witness/${dealId}/${payload.id}/invite_front.${witnessDocExtension(frontMime)}`;
    const backPath = `witness/${dealId}/${payload.id}/invite_back.${witnessDocExtension(backMime)}`;
    const uploads: Array<[string, string, NonNullable<typeof front>, string]> = [
      [frontPath, "invite_front", front, frontMime],
      [backPath, "invite_back", back, backMime],
    ];
    for (const [path, _label, file, contentType] of uploads) {
      const res = await fetch(file.uri);
      if (!res.ok) throw new Error(`witness_doc_fetch_failed: ${path}`);
      const blob = await res.blob();
      // upsert (20261223): إعادة الرفع بنفس المسار القانوني مسموحة خادميًا
      // للمدير المخوّل ما دام الشاهد invited (سياسة UPDATE)، ففشل جزئي
      // لا يترك ملفًا عالقًا يمنع الإكمال. التسجيل نفسه يتحقق خادميًا من
      // وجود الملفين فعلًا (witness_docs_object_required).
      const { error: upErr } = await supabase.storage
        .from("witness-docs")
        .upload(path, blob, { contentType, upsert: true });
      if (upErr) {
        await supabase.storage.from("witness-docs").remove([frontPath, backPath]).catch(() => undefined);
        throw new Error(`witness_doc_upload_failed: ${upErr.message}`);
      }
    }
    const { error: recErr } = await supabase.rpc("fn_witness_record_invite_docs", {
      p_witness_id: payload.id,
      p_front_path: frontPath,
      p_back_path: backPath,
    });
    if (recErr) {
      await supabase.storage.from("witness-docs").remove([frontPath, backPath]).catch(() => undefined);
      throw recErr;
    }
    return {
      witnessId: payload.id,
      inviteToken: payload.inviteToken,
      inviteUrl: witnessInviteUrl(payload.inviteToken),
    };
  }

  async listDealWitnesses(dealId: string): Promise<DealWitness[]> {
    const { data, error } = await supabase.rpc("fn_deal_witnesses", { p_deal_id: dealId });
    if (error) throw error;
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id ?? ""),
      dealId: String(r.dealId ?? dealId),
      fullName: String(r.fullName ?? ""),
      nationality: r.nationality ? String(r.nationality) : null,
      idType: (r.idType as IdentityType) ?? null,
      idNumberMasked: String(r.idNumberMasked ?? ""),
      status: (r.status as DealWitness["status"]) ?? "invited",
      idPhotoFrontPath: r.idPhotoFrontPath ? String(r.idPhotoFrontPath) : null,
      idPhotoBackPath: r.idPhotoBackPath ? String(r.idPhotoBackPath) : null,
      signaturePath: r.signaturePath ? String(r.signaturePath) : null,
      presentAtMeeting: r.presentAtMeeting === true,
      createdAt: String(r.createdAt ?? ""),
      expiresAt: String(r.expiresAt ?? ""),
    }));
  }

  async verifyDealWitness(witnessId: string): Promise<void> {
    const { error } = await supabase.rpc("fn_witness_verify", { p_witness_id: witnessId });
    if (error) throw error;
  }

  async removeDealWitness(witnessId: string): Promise<void> {
    const { error } = await supabase.rpc("fn_witness_remove", { p_witness_id: witnessId });
    if (error) throw error;
  }

  async getWitnessFileUrl(filePath: string, ttlSeconds: number): Promise<string> {
    // نفس منطق property-docs: توقيع REST عبر سياسة witness_docs_viewer_select
    // التي تتحقق خادميًا من أهلية الطرف/المشغّل عبر fn_witness_path_visible.
    const { data, error } = await supabase.storage.from("witness-docs").createSignedUrl(filePath, ttlSeconds);
    if (error) throw new Error(`witness_signed_url_failed: ${error.message}`);
    if (!data?.signedUrl) throw new Error("witness_signed_url_failed");
    return data.signedUrl;
  }

  async submitGuestWitness(input: {
    token: string;
    name: string;
    idNumber: string;
    idType: IdentityType | null;
    photos: { front?: string; back?: string };
    signature: string;
  }): Promise<void> {
    const { data, error } = await supabase.functions.invoke("witness", {
      body: {
        token: input.token,
        name: input.name,
        idNumber: input.idNumber,
        idType: input.idType,
        photos: input.photos,
        signature: input.signature,
      },
    });
    const payload = (data ?? {}) as { error?: string };
    if (error || payload.error) {
      throw new Error(payload.error ?? (error as { message?: string })?.message ?? "witness_sign_failed");
    }
  }

  async ensureDealMeeting(dealId: string): Promise<string> {
    const { data, error } = await supabase.rpc("fn_deal_ensure_meeting", { p_deal_id: dealId });
    if (error) throw error;
    return String(data);
  }

  async getGuestWitnessInvite(
    token: string
  ): Promise<{ id: string; dealId: string; fullName: string; nationality: string | null; idType: IdentityType | null; status: string; meetingLink: string | null }> {
    const { data, error } = await supabase.rpc("fn_witness_by_token", { p_token: token });
    if (error) throw error;
    const r = (data ?? {}) as { id?: string; dealId?: string; fullName?: string; nationality?: string | null; idType?: string | null; status?: string; meetingLink?: string | null };
    return {
      id: String(r.id ?? ""),
      dealId: String(r.dealId ?? ""),
      fullName: String(r.fullName ?? ""),
      nationality: r.nationality ? String(r.nationality) : null,
      idType: (r.idType as IdentityType) ?? null,
      status: String(r.status ?? "invited"),
      meetingLink: r.meetingLink ? String(r.meetingLink) : null,
    };
  }

  async saveMyIdentity(input: { idType: IdentityType; idNumber: string; front: string; back: string }): Promise<void> {
    const { data, error } = await supabase.functions.invoke("identity", {
      body: { action: "save", idType: input.idType, idNumber: input.idNumber, photos: { front: input.front, back: input.back } },
    });
    const payload = (data ?? {}) as { error?: string };
    if (error || payload.error) {
      throw new Error(payload.error ?? (error as { message?: string })?.message ?? "identity_save_failed");
    }
  }

  async getOwnIdentityStatus(): Promise<{ idType: IdentityType | null; masked: string | null; saved: boolean; verified: boolean }> {
    const { data, error } = await supabase.rpc("fn_my_identity");
    if (error) throw error;
    const r = (data ?? {}) as { idType?: string | null; idNumberMasked?: string | null; saved?: boolean; verified?: boolean };
    return {
      idType: (r.idType as IdentityType) ?? null,
      masked: r.idNumberMasked ?? null,
      saved: Boolean(r.saved),
      verified: Boolean(r.verified),
    };
  }

  async listDealIdentitySlots(dealId: string): Promise<PartyIdentitySlot[]> {
    const { data, error } = await supabase.rpc("fn_deal_identity_slots", { p_deal_id: dealId });
    if (error) throw error;
    return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      userId: String(r.userId ?? ""),
      role: (r.role as PartyIdentitySlot["role"]) ?? "buyer",
      fullName: r.fullName ? String(r.fullName) : null,
      idType: (r.idType as IdentityType) ?? null,
      idNumberMasked: r.idNumberMasked ? String(r.idNumberMasked) : null,
      saved: Boolean(r.saved),
      verified: Boolean(r.verified),
    }));
  }

  async getDealContractIdentities(dealId: string): Promise<ContractIdentity[]> {
    const { data, error } = await supabase.rpc("fn_deal_contract_identities", { p_deal_id: dealId });
    if (error) throw error;
    return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      role: (r.role as ContractIdentity["role"]) ?? "buyer",
      idType: (r.idType as IdentityType) ?? null,
      idNumber: r.idNumber ? String(r.idNumber) : null,
    }));
  }

  async videoCallEvent(dealId: string, event: "started" | "ended"): Promise<void> {
    const { error } = await supabase.rpc("fn_video_call_event", { p_deal_id: dealId, p_event: event });
    if (error) throw error;
  }

  async setDealMeetingLink(dealId: string, link: string): Promise<void> {
    const { error } = await supabase.rpc("fn_deal_set_meeting_link", { p_deal_id: dealId, p_link: link.trim() });
    if (error) throw error;
  }

  async markWitnessPresent(witnessId: string): Promise<void> {
    const { error } = await supabase.rpc("fn_witness_mark_present", { p_witness_id: witnessId });
    if (error) throw error;
  }

  async confirmMeetingHeld(dealId: string): Promise<void> {
    const { error } = await supabase.rpc("fn_meeting_confirm", { p_deal_id: dealId });
    if (error) throw error;
  }

  // --------------------------------------------------------------------------
  // أدوار الموظفين/المشغّلين (platform_staff.sql)
  // --------------------------------------------------------------------------

  async myStaffRoles(): Promise<PlatformStaffRole[]> {
    const { data, error } = await supabase.rpc("fn_my_staff_roles");
    if (error) throw error;
    return (data ?? []) as PlatformStaffRole[];
  }

  async myStaffServices(): Promise<string[]> {
    const { data, error } = await supabase.rpc("fn_my_staff_services");
    if (error) throw error;
    return (data ?? []) as string[];
  }

  async listStaff(): Promise<PlatformStaffMember[]> {
    const { data, error } = await supabase.rpc("fn_staff_list");
    if (error) throw error;
    return (data ?? []).map(rowToStaffMember);
  }

  async grantStaff(userId: string, role: PlatformStaffRole, service?: string): Promise<void> {
    const { error } = await supabase.rpc("fn_staff_grant", { p_user_id: userId, p_role: role, p_service: service ?? "" });
    if (error) throw error;
  }

  async revokeStaff(userId: string, role: PlatformStaffRole): Promise<void> {
    const { error } = await supabase.rpc("fn_staff_revoke", { p_user_id: userId, p_role: role });
    if (error) throw error;
  }

  async recordWhatsAppLead(listingId: string, channel: WhatsAppLead["channel"]): Promise<WhatsAppLead> {
    const { data, error } = await supabase
      .from("whatsapp_leads")
      .insert({ listing_id: listingId, actor_id: this.currentUserId, channel })
      .select()
      .single();
    if (error) throw error;
    return rowToWhatsAppLead(data);
  }

  async listWhatsAppLeads(): Promise<WhatsAppLead[]> {
    const { data, error } = await supabase.rpc("fn_staff_whatsapp_leads");
    if (error) throw error;
    return (data ?? []).map(rowToWhatsAppLead);
  }

  async getAdvertiserContactPhone(listingId: string): Promise<string | null> {
    // الخادم يتحقق (خدمة واتساب + إعلان معرّف) ويسجّل الكشف؛ رفضُ الصلاحية
    // يصل كخطأ فنعيد null بدل رمي استثناء يفتح نافذة خطأ للمستخدم.
    const { data, error } = await supabase.rpc("fn_staff_contact_phone", { p_listing_id: listingId });
    if (error) return null;
    return (data as string | null) ?? null;
  }

  async setMyWhatsapp(phone: string): Promise<Profile> {
    // RLS profiles_update_own يسمح بالكتابة على الصف Self فقط، فحتى لو أُهمل
    // شرط eq(id) فلن يمسّ أحد سواي — لكن الشرط ضروري ويبقى حارسًا إضافيًا.
    const clean = phone.trim();
    if (clean.length < 9) throw new Error("invalid_phone");
    const userId = this.currentUserId;
    if (!userId) throw new Error("not_authenticated");
    const { error } = await supabase.from("profiles").update({ phone: clean }).eq("id", userId);
    if (error) throw new Error(`profile_update_failed: ${error.message}`);
    const updated = await this.getProfile(userId);
    if (!updated) throw new Error("profile_not_found");
    return updated;
  }

  // --------------------------------------------------------------------------
  // السجل المالي / Escrow-Ledger (financial_ledger.sql)
  // --------------------------------------------------------------------------

  async saveBankAccount(input: {
    account: string;
    iban?: string | null;
    bankName: string;
    holder: string;
  }): Promise<string> {
    const { data, error } = await supabase.rpc("fn_bank_account_save", {
      p_account: input.account,
      p_iban: input.iban ?? null,
      p_bank_name: input.bankName,
      p_holder: input.holder,
    });
    if (error) throw error;
    return data as string;
  }

  async myBankLast4(): Promise<BankAccountLite[]> {
    const { data, error } = await supabase.rpc("fn_bank_my_last4");
    if (error) throw error;
    return (data ?? []).map(rowToBankAccountLite);
  }

  async dealReceivingAccounts(dealId: string): Promise<BankAccountForDeal[]> {
    const { data, error } = await supabase.rpc("fn_bank_accounts_for_deal", { p_deal_id: dealId });
    if (error) throw error;
    return (data ?? []).map(rowToBankAccountForDeal);
  }

  async dealReceivingAccountsFull(dealId: string): Promise<BankAccountFullForDeal[]> {
    const { data, error } = await supabase.rpc("fn_bank_accounts_full", { p_deal_id: dealId });
    if (error) throw error;
    return (data ?? []).map(rowToBankAccountFullForDeal);
  }

  async savePlatformBankAccount(input: {
    account: string;
    iban?: string | null;
    bankName: string;
    holder: string;
    shortRef?: string | null;
    qrPayload?: string | null;
  }): Promise<string> {
    const { data, error } = await supabase.rpc("fn_bank_platform_save", {
      p_account: input.account,
      p_iban: input.iban ?? null,
      p_bank_name: input.bankName,
      p_holder: input.holder,
      p_short_ref: input.shortRef ?? null,
      p_qr_payload: input.qrPayload ?? null,
    });
    if (error) throw error;
    return data as string;
  }

  async platformBankAccount(): Promise<PlatformBankAccount | null> {
    // فشل مغلق: لا نُرجِع أي حساب مكتوب في الكود. إن فشلت قراءة الحساب الرسمي
    // من fn_bank_platform_view نُعيد null لتُظهر الواجهة رسالة «الحساب غير
    // متاح حاليًا» بدل توجيه المشتري إلى حساب قديم/خاطئ (خطر دفع مالي).
    try {
      const { data, error } = await supabase.rpc("fn_bank_platform_view");
      if (error) {
        console.warn("platformBankAccount: fn_bank_platform_view failed:", error.message);
        return null;
      }
      if (!data || !data.length) return null;
      return {
        bankName: data[0].bank_name,
        accountHolder: data[0].account_holder,
        accountFull: data[0].account_full,
        ibanFull: data[0].iban_full ?? null,
        last4: data[0].last4,
        shortRef: data[0].short_ref ?? null,
        qrPayload: data[0].qr_payload ?? null,
      };
    } catch {
      return null;
    }
  }

  async createTransaction(input: {
    dealId: string;
    kind: FinancialTxnKind;
    direction: FinancialTxnDirection;
    amount: number;
    purpose?: string | null;
    currency?: string;
  }): Promise<string> {
    const { data, error } = await supabase.rpc("fn_txn_create", {
      p_deal_id: input.dealId,
      p_kind: input.kind,
      p_direction: input.direction,
      p_amount: input.amount,
      p_purpose: input.purpose ?? null,
      p_currency: input.currency ?? "SDG",
    });
    if (error) throw error;
    return data as string;
  }

  async uploadTransactionProof(txnId: string, proofPath: string, sha: string, bankReference: string): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_submit_proof", {
      p_txn_id: txnId,
      p_proof_path: proofPath,
      p_sha: sha,
      p_bank_reference: bankReference,
    });
    if (error) throw error;
  }

  async getTransactionProofUrl(filePath: string | null, ttlSeconds = 600): Promise<string | null> {
    if (!filePath) return null;
    const { data, error } = await supabase.storage
      .from("transaction-proofs")
      .createSignedUrl(filePath, ttlSeconds);
    if (error) throw error;
    return data?.signedUrl ?? null;
  }

  /** رفع إثبات دفع اشتراك إلى "premium-proofs" (خاص) — يُرجع المسار للسجّل في الطلب. */
  private async storePremiumProof(userId: string, base64: string, mime?: string): Promise<string> {
    const normalized = normalizeUploadMime(mime);
    const isPdf = normalized === "application/pdf";
    const path = `${userId}/premium-request-${Date.now()}.${isPdf ? "pdf" : "jpg"}`;
    const arrayBuffer = atob(base64);
    const data = new Uint8Array(arrayBuffer.length);
    for (let i = 0; i < arrayBuffer.length; i += 1) data[i] = arrayBuffer.charCodeAt(i);
    const { error: upErr } = await supabase.storage
      .from("premium-proofs")
      .upload(path, data, { contentType: normalized, upsert: true });
    if (upErr) throw new Error(`premium_proof_upload_failed: ${upErr.message}`);
    return path;
  }

  async getPremiumProofUrl(filePath: string | null, ttlSeconds = 600): Promise<string | null> {
    if (!filePath) return null;
    const { data, error } = await supabase.storage
      .from("premium-proofs")
      .createSignedUrl(filePath, ttlSeconds);
    if (error) throw error;
    return data?.signedUrl ?? null;
  }

  async storeTransactionProof(txnId: string, base64: string, mime: string | undefined, bankReference: string): Promise<void> {
    const normalized = normalizeUploadMime(mime ?? "image/jpeg");
    const isPdf = normalized === "application/pdf";
    const path = `${this.currentUserId}/${txnId}-${Date.now()}.${isPdf ? "pdf" : "jpg"}`;
    const arrayBuffer = atob(base64);
    const data = new Uint8Array(arrayBuffer.length);
    for (let i = 0; i < arrayBuffer.length; i += 1) data[i] = arrayBuffer.charCodeAt(i);
    const { error: upErr } = await supabase.storage
      .from("transaction-proofs")
      .upload(path, data, { contentType: normalized, upsert: true });
    if (upErr) throw new Error(`proof_upload_failed: ${upErr.message}`);
    await this.uploadTransactionProof(txnId, path, sha256Hex(data), bankReference);
  }

  async uploadSellerReceipt(txnId: string, receiptPath: string, ackText: string, sha?: string | null, ackSignature?: string | null): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_upload_seller_receipt", {
      p_txn_id: txnId,
      p_receipt_path: receiptPath,
      p_ack_text: ackText,
      p_sha: sha ?? null,
      p_ack_signature: ackSignature ?? null,
    });
    if (error) throw error;
  }

  async storeSellerReceipt(_txnId: string, _base64: string, _ackText: string, _mime = "image/jpeg", _ackSignature?: string | null): Promise<void> {
    throw new Error("seller_receipt_legacy_disabled: seller receipt before the signed-contract payout is disabled; use payout receipt confirmation after transfer");
  }

  async markDepositSent(_txnId: string, _proofPath: string, _note?: string | null, _allowResend = false): Promise<void> {
    throw new Error("deposit_sent_legacy_disabled: the deposit is not transferred to the seller separately");
  }

  async storeDepositSent(_txnId: string, _base64: string, _note?: string | null, _mime = "image/jpeg"): Promise<void> {
    throw new Error("deposit_sent_legacy_disabled: the deposit is not transferred to the seller separately");
  }

  async verifyTransaction(txnId: string, accept: boolean, note?: string | null, checklist?: { amountMatches: boolean; referenceMatches: boolean; accountMatches: boolean }): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_verify_checklist", {
      p_txn_id: txnId,
      p_accept: accept,
      p_note: note ?? null,
      p_amount_matches: checklist?.amountMatches ?? false,
      p_reference_matches: checklist?.referenceMatches ?? false,
      p_account_matches: checklist?.accountMatches ?? false,
    });
    if (error) throw error;
  }

  async approveRelease(txnId: string, role: DealApprovalRole, note?: string | null): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_approve_release", {
      p_txn_id: txnId,
      p_role: role,
      p_note: note ?? null,
    });
    if (error) throw error;
  }

  async releaseTransaction(txnId: string, note?: string | null): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_release", { p_txn_id: txnId, p_note: note ?? null });
    if (error) throw error;
  }

  async refundTransaction(txnId: string, reason: string): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_refund", { p_txn_id: txnId, p_reason: reason });
    if (error) throw error;
  }

  async markTxnForfeited(txnId: string, note?: string): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_mark_forfeited", { p_txn_id: txnId, p_note: note ?? null });
    if (error) throw error;
  }

  async markRefunded(txnId: string, proofPath: string): Promise<void> {
    const { error } = await supabase.rpc("fn_txn_mark_refunded", {
      p_txn_id: txnId,
      p_proof_path: proofPath,
    });
    if (error) throw error;
  }

  async storeRefundProof(txnId: string, base64: string, mime = "image/jpeg"): Promise<void> {
    const normalized = normalizeUploadMime(mime);
    const isPdf = normalized === "application/pdf";
    const path = `${this.currentUserId}/${txnId}-refund-${Date.now()}.${isPdf ? "pdf" : "jpg"}`;
    const arrayBuffer = atob(base64);
    const data = new Uint8Array(arrayBuffer.length);
    for (let i = 0; i < arrayBuffer.length; i += 1) data[i] = arrayBuffer.charCodeAt(i);
    const { error: upErr } = await supabase.storage
      .from("transaction-proofs")
      .upload(path, data, { contentType: normalized, upsert: true });
    if (upErr) throw new Error(`refund_proof_upload_failed: ${upErr.message}`);
    await this.markRefunded(txnId, path);
  }

  async voidTransaction(txnId: string, reason: string): Promise<string> {
    const { data, error } = await supabase.rpc("fn_txn_void", { p_txn_id: txnId, p_reason: reason });
    if (error) throw error;
    return data as string;
  }

  async raiseDealDispute(dealId: string, reason: string): Promise<void> {
    const { error } = await supabase.rpc("fn_deal_dispute", { p_deal_id: dealId, p_reason: reason });
    if (error) throw error;
  }

  async resolveDealDispute(dealId: string, resolution: string): Promise<void> {
    const { error } = await supabase.rpc("fn_deal_resolve_dispute", {
      p_deal_id: dealId,
      p_resolution: resolution,
    });
    if (error) throw error;
  }

  async cancelDeal(dealId: string, reason: string): Promise<void> {
    const { error } = await supabase.rpc("fn_deal_cancel", {
      p_deal_id: dealId,
      p_reason: reason,
    });
    if (error) throw error;
  }

  async requestDealCancellation(dealId: string, cause: DealCancelCause, reason: string): Promise<string> {
    const { data, error } = await supabase.rpc("fn_deal_cancel_request", {
      p_deal_id: dealId,
      p_cause: cause,
      p_reason: reason,
    });
    if (error) throw error;
    return data as string;
  }

  async respondToCancellationRequest(requestId: string, accept: boolean, note?: string): Promise<void> {
    const { error } = await supabase.rpc("fn_deal_cancel_respond", {
      p_request_id: requestId,
      p_accept: accept,
      p_note: note ?? null,
    });
    if (error) throw error;
  }

  async getOpenCancellationRequest(dealId: string): Promise<DealCancellationRequest | null> {
    const { data, error } = await supabase
      .from("deal_cancellation_requests")
      .select("*")
      .eq("deal_id", dealId)
      .in("status", ["pending", "contested"])
      .maybeSingle();
    if (error) throw error;
    return data ? rowToCancellationRequest(data) : null;
  }

  async listContestedCancellations(): Promise<DealCancellationRequest[]> {
    const { data, error } = await supabase
      .from("deal_cancellation_requests")
      .select("*")
      .eq("status", "contested")
      .order("created_at", { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToCancellationRequest);
  }

  async decideCancellationRequest(requestId: string, outcome: "refund" | "forfeit", note?: string): Promise<void> {
    const { error } = await supabase.rpc("fn_deal_cancel_decide", {
      p_request_id: requestId,
      p_outcome: "refund", // سياسة الاسترداد: لا مصادرة أبدًا
      p_note: note ?? null,
    });
    if (error) throw error;
  }

  async dealLedger(dealId: string): Promise<FinancialDealLedgerRow[]> {
    const { data, error } = await supabase.rpc("fn_deal_ledger", { p_deal_id: dealId });
    if (error) throw error;
    return (data ?? []).map(rowToLedgerRow);
  }

  async listTransactionsForDeal(dealId: string): Promise<FinancialTransaction[]> {
    // RLS: أطراف الصفقة والمشغّلون فقط (txn_select_participant_or_staff).
    const { data, error } = await supabase
      .from("financial_transactions")
      .select("*")
      .eq("deal_id", dealId)
      .order("created_at", { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToFinancialTransaction);
  }

  async listApprovalsForTxn(txnId: string): Promise<DealApproval[]> {
    // RLS: أطراف الصفقة والمشغّلون فقط (approvals_no_client_write).
    const { data, error } = await supabase
      .from("deal_approvals")
      .select("*")
      .eq("txn_id", txnId)
      .order("created_at", { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToDealApproval);
  }

  async listAllDeals(): Promise<Deal[]> {
    // تعتمد على deals_select_participant_lawyer_or_admin: المدير يقرأ الجميع،
    // وغير المدير يُعيد القاعدة له أطرافه فقط — بلا أي فلترة مكوّنة من العميل.
    const { data, error } = await supabase.from("deals").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToDeal);
  }

  async setListingFeatured(listingId: string, featuredUntil: string | null): Promise<Listing> {
    const { data, error } = await supabase
      .from("listings")
      .update({ featured_until: featuredUntil })
      .eq("id", listingId)
      // أعمدة عامة فقط (انظر activateListing): select() الشامل يفشل 42501.
      .select(LISTING_PUBLIC_COLUMNS)
      .single();
    if (error) {
      if (error.message?.includes("featured_field_locked")) {
        throw new Error("لا تملك صلاحية المدير اللازمة لتمييز الإعلانات.");
      }
      throw error;
    }
    return rowToListing(data);
  }

  async setOfficePremium(officeId: string, isPremium: boolean, premiumUntil: string | null): Promise<Office> {
    const { data, error } = await supabase
      .from("offices")
      .update({ is_premium: isPremium, premium_until: premiumUntil })
      .eq("id", officeId)
      .select()
      .single();
    if (error) {
      if (error.message?.includes("premium_fields_locked")) {
        throw new Error("لا تملك صلاحية المدير اللازمة لتفعيل الحساب المميز.");
      }
      throw error;
    }
    return this.resolveSupabaseOfficePremium(rowToOffice(data));
  }

  /** الشراء المباشر (Supabase): RPC خادمي يتحقق من ملكية المكتب ويفعّل التميز فورًا. */
  async purchasePremium(planId: "pro" | "office"): Promise<Office> {
    const { data: ownerRow, error: ownerErr } = await supabase
      .from("offices")
      .select("id")
      .eq("owner_id", this.currentUserId)
      .maybeSingle();
    if (ownerErr) throw ownerErr;
    if (!ownerRow) throw new Error("أنشئ مكتبك أولًا قبل الترقية إلى حساب مميز.");
    const { data, error } = await supabase.rpc("fn_purchase_office_premium", {
      p_office_id: ownerRow.id,
      p_days: planId === "office" ? 180 : 30,
    });
    if (error) {
      if (error.message?.includes("premium_purchase_not_owner")) {
        throw new Error("لا يمكنك الترقية إلا لمكتب تملكه.");
      }
      if (error.message?.includes("premium_purchase_office_not_found")) {
        throw new Error("مكتب الترقية غير موجود.");
      }
      throw error;
    }
    return this.resolveSupabaseOfficePremium(rowToOffice(data));
  }

  async purchaseLawyerPremium(days: 30 | 180): Promise<Profile> {
    const { data, error } = await supabase.rpc("fn_purchase_lawyer_premium", { p_days: days });
    if (error) {
      if (error.message?.includes("premium_lawyer_not_approved")) {
        throw new Error("اشتراك باقة المحامي متاح للمحامي المعتمد فقط.");
      }
      if (error.message?.includes("premium_lawyer_auth_required")) {
        throw new Error("سجّل الدخول أولًا لتفعيل باقة المحامي.");
      }
      if (error.message?.includes("premium_purchase_invalid_period")) {
        throw new Error("المدة المطلوبة غير صالحة (30 أو 180 يومًا).");
      }
      throw error;
    }
    return rowToProfile(data);
  }

  async getOfficeOwnerEmail(officeId: string): Promise<string | null> {
    // حِفظ الخصوصية: auth.users غير قابل للقراءة عبر PostgREST، وكانت القراءة
    // المباشرة تعيد null دائمًا (تُعطِّل قاعدة رويا في قائمة المكاتب الشخصية).
    // يتحقق البريد عبر RPC خادمية SECURITY DEFINER تضمن أن المتصل هو المالك/
    // الكادر/الأدمن (fn_office_owner_email) — الزائر العام يحصل على null.
    const { data, error } = await supabase.rpc("fn_office_owner_email", { p_office_id: officeId });
    if (error) return null;
    return (data as string | null) ?? null;
  }

  async getRoyaPremiumEnabled(): Promise<boolean> {
    if (this.royaEnabledCache && Date.now() - this.royaEnabledCache.at < 60_000) {
      return this.royaEnabledCache.value;
    }
    const { data, error } = await supabase.from("app_settings").select("value").eq("key", "roya_premium_enabled").maybeSingle();
    const value = error || !data ? true : data.value !== "0";
    this.royaEnabledCache = { at: Date.now(), value };
    return value;
  }
  async setRoyaPremiumEnabled(enabled: boolean): Promise<void> {
    // تحديث الكاش فورًا حتى تتجاوب الواجهة مع التبديل بلا انتظار لانتهاء TTL.
    this.royaEnabledCache = { at: Date.now(), value: enabled };
    const { error } = await supabase
      .from("app_settings")
      .upsert({ key: "roya_premium_enabled", value: enabled ? "1" : "0", updated_at: new Date().toISOString() });
    if (error) throw error;
  }

  // ── مرحلة 12: مزايا بريميوم الست (Supabase RPC — العقد حرفيًا) ──

  async getMyPremiumTier(): Promise<PremiumTier | null> {
    const { data, error } = await supabase.rpc("fn_my_premium_tier");
    if (error) throw error;
    return data === "office" || data === "pro" || data === "lawyer" ? data : null;
  }

  async createSupportTicket(input: { subject: string; body: string; category: string }): Promise<SupportTicket> {
    const { data, error } = await supabase.rpc("fn_create_support_ticket", {
      p_subject: input.subject.trim(),
      p_body: input.body.trim(),
      p_category: input.category?.trim() || "general",
    });
    if (error) throw error;
    return normalizeSupportTicket(data);
  }

  async listMySupportTickets(): Promise<SupportTicket[]> {
    const { data, error } = await supabase.rpc("fn_my_support_tickets");
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map(normalizeSupportTicket);
  }

  async getSupportTicketThread(
    ticketId: string
  ): Promise<{ ticket: SupportTicket; replies: SupportTicketReply[] }> {
    const { data, error } = await supabase.rpc("fn_support_ticket_thread", { p_ticket_id: ticketId });
    if (error) throw error;
    const row = (data ?? {}) as { ticket?: unknown; replies?: unknown };
    return {
      ticket: normalizeSupportTicket(row.ticket),
      replies: (Array.isArray(row.replies) ? row.replies : []).map(normalizeSupportReply),
    };
  }

  async replySupportTicket(ticketId: string, body: string): Promise<SupportTicketReply> {
    const { data, error } = await supabase.rpc("fn_reply_support_ticket", {
      p_ticket_id: ticketId,
      p_body: body.trim(),
    });
    if (error) throw error;
    return normalizeSupportReply(data);
  }

  async closeSupportTicket(ticketId: string): Promise<SupportTicket> {
    const { data, error } = await supabase.rpc("fn_close_support_ticket", { p_ticket_id: ticketId });
    if (error) throw error;
    return normalizeSupportTicket(data);
  }

  async adminSupportQueue(): Promise<SupportTicket[]> {
    const { data, error } = await supabase.rpc("fn_admin_support_queue");
    if (error) throw error;
    // الترتيب خادمي بالأولوية — لا نعيد ترتيبه هنا.
    return (Array.isArray(data) ? data : []).map(normalizeSupportTicket);
  }

  async listOfficeTeam(officeId: string): Promise<OfficeTeamMember[]> {
    const { data, error } = await supabase.rpc("fn_office_team_list", { p_office_id: officeId });
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map(normalizeOfficeTeamMember);
  }

  async addOfficeTeamMember(officeId: string, email: string): Promise<OfficeTeamMember> {
    const { data, error } = await supabase.rpc("fn_office_team_add", {
      p_office_id: officeId,
      p_email: email.trim().toLowerCase(),
    });
    if (error) throw error;
    return normalizeOfficeTeamMember(data);
  }

  async removeOfficeTeamMember(officeId: string, userId: string): Promise<boolean> {
    const { data, error } = await supabase.rpc("fn_office_team_remove", {
      p_office_id: officeId,
      p_user_id: userId,
    });
    if (error) throw error;
    if (typeof data === "boolean") return data;
    if (data && typeof data === "object") {
      const row = data as Record<string, unknown>;
      if (typeof row.removed === "boolean") return row.removed;
      return true;
    }
    return Boolean(data);
  }

  async getOfficeAdvancedAnalytics(officeId: string, days = 90): Promise<OfficeAdvancedAnalytics> {
    const { data, error } = await supabase.rpc("fn_office_advanced_analytics", {
      p_office_id: officeId,
      p_days: days,
    });
    if (error) throw error;
    return normalizeOfficeAnalytics(data, days);
  }

  async setOfficeSlug(officeId: string, slug: string): Promise<string> {
    const { data, error } = await supabase.rpc("fn_set_office_slug", {
      p_office_id: officeId,
      p_slug: slug.trim().toLowerCase(),
    });
    if (error) throw error;
    return typeof data === "string" ? data : slug.trim().toLowerCase();
  }

  async resolveOfficeSlug(slug: string): Promise<string | null> {
    const { data, error } = await supabase.rpc("fn_office_by_slug", { p_slug: slug.trim().toLowerCase() });
    if (error) throw error;
    return typeof data === "string" && data ? data : null;
  }

  async getWhatsappLeadNumber(): Promise<string> {
    // الرقم مصدره app_settings فقط؛ لا رجوع للثابت هنا حتى يتمكن الأدمن من
    // تعطيل الزر بتفريغ الإعداد (الفارغ = لا رقم = لا زر). الثابت للمحاكاة فقط.
    const { data, error } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "whatsapp_lead_number")
      .maybeSingle();
    if (error) return "";
    return (data?.value ?? "").trim();
  }

  async setWhatsappLeadNumber(value: string): Promise<void> {
    const { error } = await supabase
      .from("app_settings")
      .upsert({ key: "whatsapp_lead_number", value: value.trim(), updated_at: new Date().toISOString() });
    if (error) throw error;
  }
}

// ----------------------------------------------------------------------------

let instance: DataService | null = null;

export function getDataService(): DataService {
  if (!instance) {
    // Fail-Closed (appConfig.ts): بناء بلا إعداد Supabase وبلا علم Mock
    // صريح في التطوير لا يعمل ببيانات وهمية بصمت — يفشل بصوت عالٍ.
    if (DATA_MODE === "config-error") throw new Error(CONFIG_ERROR_MESSAGE);
    instance = DATA_MODE === "supabase" ? new SupabaseDataService() : new MockDataService();
  }
  return instance;
}

/** يُصدَّر أيضًا الترتيب الرسمي للمراحل، مفيد لعرض مؤشر تقدّم في الواجهة. */
export { STAGE_ORDER };
