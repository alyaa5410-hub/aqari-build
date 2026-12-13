import type {
  Listing,
  Conversation,
  Message,
  Deal,
  ExclusiveListingAgreement,
  Office,
  Profile,
  OfficeReview,
  PropertyVerification,
  LawyerAssignment,
  OfficeRegistration,
  PremiumRequest,
  EscrowDisbursement,
  EscrowPayoutReceipt,
  EscrowPayoutReceiptHistory,
  CircumventionFlag,
  LawyerVerification,
  LawFirm,
  ContractSignature,
  LawyerReview,
  PropertyRequest,
  ListingView,
} from "./types";

export const MOCK_CURRENT_USER_ID = "user_buyer_1";

/**
 * ملاحظة أمانة: الإحداثيات (exactLocation) المزروعة في mockListings هي قيم
 * استرشادية تقريبية لأحياء معروفة — تُستخدم فقط لإثبات أن آلية عرض الموقع
 * تعمل في وضع المحاكاة. في الإنتاج تُعطى الإحداثيات الدقيقة لكل عقار من
 * صاحب المنشأ عبر نموذج "الموقع الدقيق" في add-listing (وليس من هذه القيم).
 */

export const mockListings: Listing[] = [
  {
    id: "l1",
    ownerId: "user_owner_1",
    title: "فيلا عصرية في كافوري",
    price: 450000,
    currency: "USD",
    purpose: "sale",
    propertyType: "villa",
    city: "الخرطوم",
    district: "كافوري",
    bedrooms: 5,
    bathrooms: 4,
    areaSqm: 450,
    condition: "excellent",
    images: [
      "https://images.unsplash.com/photo-1613490493576-7fde63acd811?w=1200",
    ],
    featuredUntil: "2099-01-01T00:00:00.000Z",
    status: "active",
    officeId: "office_1",
    createdAt: new Date().toISOString(),
    exactLocation: { lat: 15.5902, lng: 32.5533 },
  },
  {
    id: "l2",
    ownerId: "user_owner_2",
    title: "شقة فاخرة بإطلالة على النيل",
    price: 180000,
    currency: "USD",
    purpose: "sale",
    propertyType: "apartment",
    city: "الخرطوم",
    district: "المنشية",
    bedrooms: 3,
    bathrooms: 3,
    areaSqm: 200,
    condition: "good",
    images: [
      "https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?w=1200",
    ],
    featuredUntil: "2099-01-01T00:00:00.000Z",
    status: "active",
    createdAt: new Date().toISOString(),
    exactLocation: { lat: 15.6005, lng: 32.5317 },
  },
  {
    id: "l3",
    ownerId: "user_owner_3",
    title: "أرض تجارية على شارع رئيسي",
    price: 620000,
    currency: "USD",
    purpose: "sale",
    propertyType: "land",
    city: "بورتسودان",
    district: "الوسط",
    bedrooms: 0,
    bathrooms: 0,
    areaSqm: 900,
    condition: "good",
    images: [
      "https://images.unsplash.com/photo-1500382017468-9049fed747ef?w=1200",
    ],
    featuredUntil: null,
    status: "active",
    createdAt: new Date().toISOString(),
    exactLocation: { lat: 19.6165, lng: 37.2164 },
  },
  {
    id: "l_farm_1",
    ownerId: "user_owner_1",
    title: "مزرعة زراعية في سوبا",
    price: 300000,
    currency: "USD",
    purpose: "sale",
    propertyType: "farm",
    city: "الخرطوم",
    district: "سوبا",
    bedrooms: 0,
    bathrooms: 0,
    areaSqm: 4000,
    condition: "good",
    images: [
      "https://images.unsplash.com/photo-1500937386664-56d1dfef3854?w=1200",
    ],
    featuredUntil: null,
    status: "active",
    createdAt: new Date().toISOString(),
    exactLocation: { lat: 15.4599, lng: 32.4921 },
  },
  {
    id: "l4",
    ownerId: "user_owner_4",
    title: "شقة عائلية واسعة في أبو حجلة",
    price: 12000,
    currency: "USD",
    purpose: "rent",
    propertyType: "apartment",
    city: "الخرطوم",
    district: "أبو حجلة",
    bedrooms: 4,
    bathrooms: 3,
    areaSqm: 280,
    condition: "excellent",
    images: [
      "https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?w=1200",
    ],
    featuredUntil: "2099-01-01T00:00:00.000Z",
    status: "active",
    createdAt: new Date().toISOString(),
    exactLocation: { lat: 15.5931, lng: 32.5128 },
  },
  {
    id: "l5",
    ownerId: "user_owner_5",
    title: "مكتب أنيق في برج الدمام",
    price: 5000,
    currency: "USD",
    purpose: "rent",
    propertyType: "office",
    city: "الخرطوم",
    district: "الخرطوم بحري",
    bedrooms: 0,
    bathrooms: 2,
    areaSqm: 120,
    condition: "excellent",
    images: [
      "https://images.unsplash.com/photo-1497366216548-37526070297c?w=1200",
    ],
    featuredUntil: null,
    status: "active",
    createdAt: new Date().toISOString(),
    exactLocation: { lat: 15.6324, lng: 32.5309 },
  },
  {
    id: "l6",
    ownerId: "user_owner_6",
    title: "شقة مفروشة بالكامل في أم درمان",
    price: 8000,
    currency: "USD",
    purpose: "rent",
    propertyType: "apartment",
    city: "أم درمان",
    district: "الثورة",
    bedrooms: 2,
    bathrooms: 2,
    areaSqm: 150,
    condition: "good",
    images: [
      "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=1200",
    ],
    featuredUntil: null,
    status: "active",
    createdAt: new Date().toISOString(),
    exactLocation: { lat: 15.6527, lng: 32.4502 },
  },
  {
    id: "l7",
    ownerId: "user_owner_7",
    title: "محل تجاري واجهة الشارع الرئيسي",
    price: 45000,
    currency: "USD",
    purpose: "sale",
    propertyType: "shop",
    city: "الخرطوم",
    district: "السوق العربي",
    bedrooms: 0,
    bathrooms: 1,
    areaSqm: 60,
    condition: "good",
    images: [
      "https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1200",
    ],
    featuredUntil: null,
    status: "active",
    createdAt: new Date().toISOString(),
  },
  {
    id: "l8",
    ownerId: "user_owner_8",
    title: "معرض تجاري في مركز تسوق",
    price: 9000,
    currency: "USD",
    purpose: "rent",
    propertyType: "showroom",
    city: "أم درمان",
    district: "الموقع",
    bedrooms: 0,
    bathrooms: 2,
    areaSqm: 200,
    condition: "excellent",
    images: [
      "https://images.unsplash.com/photo-1567401893414-76b7b1e5a7a5?w=1200",
    ],
    featuredUntil: null,
    status: "active",
    createdAt: new Date().toISOString(),
  },
];

export const mockConversations: Conversation[] = [];
export const mockMessages: Message[] = [];
export const mockDeals: Deal[] = [];
export const mockExclusiveAgreements: ExclusiveListingAgreement[] = [];
export const mockOffices: Office[] = [
  {
    id: "office_1",
    ownerId: "user_owner_1",
    name: "مكتب النيل العقاري",
    description: "مكتب متخصص في العقارات الفاخرة بالخرطوم",
    logoUrl: null,
    address: "شارع الجامعة، العمارات",
    city: "الخرطوم",
    phone: "0911111111",
    coverUrl: null,
    isPremium: true,
    premiumUntil: "2027-12-31T00:00:00.000Z",
    createdAt: new Date().toISOString(),
  },
  {
    // حساب "شركة رؤية للتطوير العقاري والمقاولات" — مميز مدى الحياة تلقائيًا
    // عبر قاعدة العرض (resolveEffectivePremium في featured.ts) ربطًا ببريده
    // المحدد في MOCK_USER_EMAILS، ويمكن تعطيله من لوحة الإدارة.
    id: "office_roya",
    ownerId: "user_roya",
    name: "شركة رؤية للتطوير العقاري والمقاولات",
    description: "تطوير عقاري ومقاولات — تمييز مدى الحياة تلقائي",
    logoUrl: null,
    directorName: "أحمد جعفر",
    address: "الخرطوم، شارع النيل",
    city: "الخرطوم",
    phone: "0922222222",
    coverUrl: null,
    isPremium: false,
    premiumUntil: null,
    createdAt: new Date().toISOString(),
  },
];

/**
 * ربط بريد المستخدمين التجريبيين المالكين (بريد المالك يُستخدم في قاعدة
 * "التمييز المؤسسي التلقائي" — resolveEffectivePremium). أي حساب يطابق بريد
 * شركة رؤية في وضع المحاكاة يُعامل بمكتبه كمميز دائم.
 */
export const MOCK_USER_EMAILS: Record<string, string> = {
  user_roya: "aboomoosaab567@gmail.com",
};

/**
 * مشاهدات تجريبية (وضع المحاكاة) — تحاكي منطق القاعدة: إعلانات نشطة فقط،
 * بلا مشاهدات ذاتية، وتواريخ نسبية لوقت التشغيل لتظهر الرسوم حديثة.
 * l1 و l_farm_1 ملك user_owner_1، والزائرون ليسوا المالك.
 */
const MOCK_VIEW_SEED_DAYS_AGO = [0, 0, 1, 1, 1, 2, 3, 3, 5, 6, 8, 10, 12];
export const mockListingViews: ListingView[] = MOCK_VIEW_SEED_DAYS_AGO.map((daysAgo, i) => {
  const at = new Date();
  at.setDate(at.getDate() - daysAgo);
  at.setHours(10 + (i % 8), (i * 7) % 60, 0, 0);
  return {
    id: `view_seed_${i}`,
    listingId: i % 4 === 0 ? "l_farm_1" : "l1",
    viewerId: i % 3 === 0 ? null : i % 2 === 0 ? "user_buyer_1" : "user_roya",
    viewedAt: at.toISOString(),
  };
});
/** أزواج (userId, listingId) — Set لتفادي التكرار، بنفس معنى القيد الفريد في favorites بقاعدة البيانات. */
export const mockFavorites: Set<string> = new Set();

export const mockLawyerAssignments: LawyerAssignment[] = [];
export const mockLawyerVerifications: LawyerVerification[] = [];
/** سجل مكاتب المحاماة المعتمدة في وضع المحاكاة — مرآة جدول law_firms. */
export const mockLawFirms: LawFirm[] = [];
/** التوقيعات الإلكترونية في وضع المحاكاة — مرآة جدول contract_signatures. */
export const mockContractSignatures: ContractSignature[] = [];
export const mockPropertyVerifications: PropertyVerification[] = [];
export const mockOfficeReviews: OfficeReview[] = [];
/** تقييمات المحامين في وضع المحاكاة — مرآة جدول lawyer_reviews. */
export const mockLawyerReviews: LawyerReview[] = [];
export const mockOfficeRegistrations: OfficeRegistration[] = [];
export const mockPremiumRequests: PremiumRequest[] = [];
export const mockEscrowDisbursements: EscrowDisbursement[] = [];
/** تأكيدات تحويل حصص المستلمين (بائع/محامٍ) — مرآة جدول escrow_payout_receipts. */
export const mockPayoutReceipts: EscrowPayoutReceipt[] = [];
/** أرشيف الإصدارات المُستبدَلة من الإيصالات — مرآة escrow_payout_receipt_history. */
export const mockPayoutReceiptHistory: EscrowPayoutReceiptHistory[] = [];
export const mockCircumventionFlags: CircumventionFlag[] = [];
/** طلبات العقارات في وضع المحاكاة — مرآة جدول property_requests. */
export const mockPropertyRequests: PropertyRequest[] = [];

/**
 * سجل ملفات شخصية قابل للتعديل في وضع المحاكاة — كان غائبًا تمامًا (getProfile
 * كانت تُعيد بيانات ثابتة مُصنَّعة لكل استدعاء، فلا يمكن لأي تغيير كـ setIsLawyer
 * أن يُحفَظ أو يُقرأ لاحقًا). يبدأ بالمستخدم التجريبي الحالي فقط.
 */
export const mockProfiles: Record<string, Profile> = {
  [MOCK_CURRENT_USER_ID]: {
    id: MOCK_CURRENT_USER_ID,
    fullName: "مستخدم عقاري (وضع تجريبي)",
    isLicensedBroker: false,
    isLawyer: false,
    isPremium: false,
    premiumUntil: null,
    isAdmin: false,
    trustScore: 100,
  },
  user_roya: {
    id: "user_roya",
    fullName: "شركة رؤية للتطوير العقاري والمقاولات",
    isLicensedBroker: false,
    isLawyer: false,
    isPremium: false,
    premiumUntil: null,
    isAdmin: false,
    trustScore: 100,
  },
};

/**
 * هوية الأطراف (إثبات البطاقة القومية/جواز السفر) في وضع المحاكاة — مرآة
 * جدول profiles.id_type/id_number/id_photo_* المتصل بهوية الطرف. يعالج
 * socialSignIn/isAdmin كمفاتيح ثابتة لا تُبدَّل أثناء الجلسة.
 */
export interface MockPartyIdentity {
  idType: "national" | "passport";
  idNumber: string;
  idNumberMasked: string;
  frontPath: string;
  backPath: string;
  savedAt: string;
  verified: boolean;
}
export const mockProfileIdentities: Record<string, MockPartyIdentity> = {};
