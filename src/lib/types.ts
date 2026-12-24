// أنواع البيانات الأساسية في المنصة

export type PropertyType =
  | "villa"
  | "apartment"
  | "land"
  | "office"
  | "farm"
  | "shop"
  | "showroom"
  | "warehouse"
  | "building";
export type ListingPurpose = "sale" | "rent";
/** عملات التسعير المعتمدة. الافتراضية دولار أمريكي (USD) — السعر يُدخل بالدولار
 *  دائمًا، والعملة المختارة تحدد وحدة العرض/الدفع (يسدد المشتري بالدولار أو
 *  بما يعادله بالعملة المختارة بسعر اليوم). انظر ملاحظة السياق السوداني في وثيقة المنطق. */
export type Currency = "USD" | "SDG" | "EGP" | "SAR" | "QAR" | "GBP" | "EUR";
/** حالة المبنى كما يصرّح بها المعلن — تُستخدم في مقارنة تقييم السعر (propertyValuation.ts). */
export type PropertyCondition = "excellent" | "good" | "needs_renovation" | "shell";

export interface Listing {
  id: string;
  ownerId: string;
  title: string;
  price: number;
  currency: Currency;
  purpose: ListingPurpose;
  propertyType: PropertyType;
  city: string;
  district: string;
  /** الموقع الدقيق — قرار احمد 2026-12-13: لا يظهر إلا بعد حجز المعاينة
   *  داخل التطبيق (للمالك/الإدارة دائمًا). خادميًا لا يُقرأ من الجدول
   *  إطلاقًا؛ يصل فقط عبر fn_listing_exact_location لمن يستحقه، فغيابه
   *  هنا يعني «غير مستحَق بعد» لا «غير موجود». */
  exactLocation?: { lat: number; lng: number } | null;
  /** منطقة تقريبية (مركز خلية ~2.2كم مشتقة خادميًا) — تُعرض قبل المعاينة
   *  مع الحي/المدينة بدل الموقع الدقيق. */
  approxLocation?: { lat: number; lng: number } | null;
  bedrooms: number;
  bathrooms: number;
  areaSqm: number;
  /** حالة المبنى — انظر propertyValuation.ts. */
  condition: PropertyCondition;
  images: string[];
  /**
   * الصورة الرئيسية/الغلاف للإعلان — إحدى عناصر images (أو null). هي التي
   * تظهر كواجهة له في كل القوائم/البطاقات/نتائج البحث/المفضلة/الخريطة، بينما
   * تبقى بقية الصور في معرض تفاصيل العقار. مضمونة خادميًا كـ«إحدى صور
   * المعرض أو null» (انظر 20261018_listings_cover_image.sql).
   */
  coverImage?: string | null;
  /**
   * رقم ترخيص/تسجيل الإعلان لدى الجهة الرقابية (اختياري).
   */
  officialAdReference?: string;
  /** المرافق المتوفرة (كهرباء/ماء/صرف صحي) — تظهر كرموز في تفاصيل الإعلان. */
  utilities?: { electricity: boolean; water: boolean; sewage: boolean };
  /** null = غير مميز. تاريخ ISO يحدد نهاية الإبراز — انتهاء تلقائي بلا إلغاء يدوي. */
  featuredUntil: string | null;
  /** إعلان مكتب (لا فرد)؟ اختياري — انظر Office أدناه. */
  officeId?: string | null;
  /** حالة صك الملكية المعلنة عند التعبئة — لا تغني عن التوثيق الخادمي قبل
   *  العربون (انظر DeedStatus + fn_guard_deal_deed). */
  deedStatus?: DeedStatus;
  /** رقم الصك (إلكتروني/ورقي) عند الإعلان عن has_deed. */
  deedNumber?: string | null;
  /** draft = أُنشئ لكن لم يُوقَّع عقد الإدراج الحصري بعد، فلا يظهر في التصفح العام. */
  status: "draft" | "active" | "under_offer" | "closed";
  /**
   * سبب الإغلاق عند `status==="closed"` — يُفرّق بين الإغلاق الإداري والبيع
   * عبر المنصة وأرشفة المالك وغيرها (كانت كل الأسباب تنطمس في `closed`):
   *  - sold: أُغلق تلقائيًا لبلوغ صفقة مرحلة العقد (بيع فعلي عبر المنصة).
   *  - admin: أغلقتْه إدارة المنصة (لا يُعاد نشره إلا باستعادة الإدارة).
   *  - moderation: أُغلق تلقائيًا نتيجة حظر/تعليق صاحب الحساب.
   *  - owner: أغلقه المالك بنفسه (يستطيع إعادة تفعيله).
   *  - archived: أُرشف بدلًا من الحذف النهائي (توجد صفقات/مستندات).
   */
  closedReason?: "sold" | "admin" | "owner" | "moderation" | "archived" | null;
  createdAt: string;
}

/** حالة صك الملكية على إعلان: has_deed (مع رقم الصك) / deed_pending (سأرفعه
 *  لاحقاً) / on_plan (بيع على الخارطة بلا صك نهائي) / unknown (لم يُعلن). */
export type DeedStatus = "unknown" | "has_deed" | "deed_pending" | "on_plan";

/**
 * حساب مكتب عقاري (لا فرد) — القسم الثاني في وثيقة منطق المنصة. المكتب يملك
 * صفحة عامة تجمع كل إعلاناته، وتقييمًا إجماليًا مبنيًا فقط من تقييمات مرتبطة
 * بصفقات حقيقية موثّقة (انظر OfficeReview).
 */
/**
 * ملف المستخدم — كان غائبًا تمامًا من طبقة الأنواع قبل هذا الإصلاح رغم أن
 * جدول profiles أساسي لكل شيء (المصادقة، توثيق المحامين، صفحة "حسابي").
 */
/**
 * توثيق قانوني للعقار من محامٍ مسجَّل — شرط إلزامي خادميًا قبل الانتقال
 * لمرحلة deposit_paid (انظر fn_guard_deal_stage في message_guard.sql). كان
 * هذا النوع غائبًا تمامًا من طبقة الأنواع رغم وجود الجدول كاملاً في القاعدة،
 * ما يعني أن مرحلة "دفع العربون" كانت غير قابلة للوصول أبدًا من أي واجهة.
 */
export interface PropertyVerification {
  id: string;
  listingId: string;
  lawyerId: string;
  status: "pending" | "verified" | "rejected";
  notes: string;
  documentRefs: string[];
  verifiedAt: string | null;
  createdAt: string;
}

/** حالة تعيين المحامي: طلب بانتظار قبوله (pending) ← قبول/بدء التوثيق (accepted)، أو رفض (rejected — يُعاد تعيين محامٍ آخر)، أو انتهاء المهلة (expired — يتحرّر المقعد تلقائيًا). */
export type LawyerAssignmentStatus = "pending" | "accepted" | "rejected" | "expired";

/** تعيين محامٍ لصفقة مُعيَّنة، بأتعابه كنسبة من سعر البيع (تُستخدم في توزيع الضمان، انظر escrowSplit.ts). */
export interface LawyerAssignment {
  id: string;
  dealId: string;
  lawyerId: string;
  feePercent: number;
  assignedAt: string;
  /** حالة التعيين (انظر LawyerAssignmentStatus). النهائية: accepted أو rejected أو expired. */
  status: LawyerAssignmentStatus;
  /** نهاية مهلة ردّ المحامي. بعدها الطلب المعلّق يصير expired ويُحرَّر المقعد (migration 20261016). */
  expiresAt: string | null;
  /** وقت الردّ (قبول أو اعتذار أو انتهاء) - null إن كان الطلب ما زال pending. */
  respondedAt: string | null;
}

/** إعداد المنصة المالي كما يقرؤه التطبيق (platform_fee_config). المرجع في القاعدة. */
export interface PlatformFees {
  commissionPercent: number;
  lawyerFeeCapPercent: number;
  lawyerServicePriceCap: number;
  assignmentExpiryHours: number;
}

/** حالة طلب اعتماد المحامي: قيد المراجعة (pending) ← مُعتمد (approved) أو مرفوض (rejected — قابل لإعادة الإرسال) أو مسحوب. */
export type LawyerVerificationStatus = "pending" | "approved" | "rejected";

/**
 * طلب اعتماد صفة المحامي (تدقيق التسجيل): يحل محل التصريح الذاتي.
 * القرار إداري فقط (approve/reject/revoke) — تمرير is_lawyer=true في الجداول
 * محجوب ما لم تكن هنا حالة approved (قاعدة fn_guard_profile_lawyer_claim).
 */
export interface LawyerVerification {
  id: string;
  /** صاحب الطلب (profile) — لا يُقبل أن يقدّم أحدٌ طلبًا عن آخر. */
  lawyerId: string;
  /** نمط الاعتماد: فرد (individual) أو مكتب محاماة (firm). يختاره المقدِّم لحظة التسجيل. */
  kind: "individual" | "firm";
  /** الاسم الكامل — إلزامي عند kind='individual' فقط. */
  fullName: string | null;
  /** رقم قيد النقابة — إلزامي عند kind='individual' فقط. */
  barNumber: string | null;
  /** اسم مكتب المحاماة — إلزامي عند kind='firm' فقط. */
  firmName: string | null;
  /** رقم ترخيص المكتب — إلزامي عند kind='firm' فقط. */
  licenseNumber: string | null;
  /** صورة إجازة المحاماة (فرد) أو ترخيص المكتب (مكتب) — bucket legal-docs. */
  licenseImageUrl?: string | null;
  specialization?: string | null;
  documents?: string | null;
  /** ملف المحامي المعروض (lawyer_services.sql): حقول إدارته الذاتية بعد
   *  الاعتماد وحدها — هيئة المحامي/النقابة تبقى نهائية. إلغاء القيمة يعني
   *  إخفاء الخدمة من البروفايل والدليل.
   *  - bio: نبذة قصيرة عن المحامي/المكتب المعروضة في البروفايل.
   *  - city: المدينة التي يعمل بها (فلترة الدليل).
   *  - consultationFee: رسوم الاستشارة القانونية.
   *  - verificationFee: رسوم توثيق أوراق ملكية عقار (صفقة).
   *  - draftingFee: رسوم صياغة عقد بيع/إيجار. */
  bio?: string | null;
  city?: string | null;
  consultationFee?: number | null;
  verificationFee?: number | null;
  draftingFee?: number | null;
  status: LawyerVerificationStatus;
  adminNotes?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
  createdAt: string;
}

/** مكتب محاماة معتمد — يُنشأ/يُبطل حصريًا من قرار الاعتماد الإداري على lawyer_verifications (lawyer_guard.sql). */
export interface LawFirm {
  id: string;
  verificationId: string;
  /** مالك المكتب = صاحب طلب الاعتماد؛ هو من يتولى التوثيق باسم المكتب بعد الاعتماد (is_lawyer). */
  ownerId: string;
  name: string;
  licenseNumber: string;
  licenseImageUrl?: string | null;
  /** محامٍ معيّن يُفوَّض ملفات المكتب (يفتح لاحقًا) — null في الاعتماد الأول. */
  responsibleLawyerId?: string | null;
  status: "approved" | "revoked";
  createdAt: string;
}

/** تقييم محامٍ مرتبط بصفقة حقيقية (جدول lawyer_reviews) — نسخة "تقييمات
 *  المكاتب" للمحامين، مفروضة خادميًا (fn_guard_lawyer_review): الصفقة بلغت
 *  deposit_paid على الأقل، والمُقيِّم طرفٌ فعلي فيها، والمحامي هو المُعيَّن
 *  المقبول لهذه الصفقة تحديدًا (لا تقييم بلا خدمة توثيق فعلية). */
export interface LawyerReview {
  id: string;
  lawyerId: string;
  dealId: string;
  reviewerId: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  createdAt: string;
}

/** صف "دليل المحامين" — البروفايل + الاعتماد الساري (approved) + المكتب (إن
 *  وجد) + إحصاءات موثوقة (متوسط التقييمات وعددها، وعدد الصفقات المنجزة فعلاً
 *  في مسار توثيقه — بلغت contract_generated) + أفضل سعر خدمة معلن (ابتداءً من). */
export interface LawyerDirectoryItem {
  profile: Profile;
  verification: LawyerVerification;
  firm: LawFirm | null;
  rating: number;
  reviewCount: number;
  /** عدد الصفقات المنجزة بتوثيق هذا المحامي (وصلت مرحلة توليد العقد). */
  completedCount: number;
  /** أدنى رسوم خدمة معلنة (استشارة/توثيق/صياغة) — null إذا لم يعلن رسومًا. */
  bestPrice: number | null;
}

/** مقاعد التوقيع الإلكتروني في الصفقة: بائع / مشتري / المحامي المُعيَّن. */
export type ContractSignatureRole = "seller" | "buyer" | "lawyer";
/** طريقة التوقيع: رسم يدوي على الشاشة أو كتابة الاسم الكامل (مصادقة). */
export type ContractSignatureType = "drawing" | "typed";

/**
 * توقيع إلكتروني لأحد مقاعد الصفقة — مضمون خادميًا (contract_signature_guard.sql):
 * لا يُوقَّع قبل contract_generated، وكل موقّع في مقعده فقط وذاتيًا، ودور واحد
 * لكل مقعد (unique(deal_id, role)). signature_data: لتوقيع مرسوم مسار SVG
 * (M/L...) وللكتابة الاسم الكامل؛ signer_label هو الاسم الظاهر في العقد.
 */
export interface ContractSignature {
  id: string;
  dealId: string;
  signerId: string;
  role: ContractSignatureRole;
  signatureType: ContractSignatureType;
  signatureData: string;
  signerLabel: string;
  /** بصمة SHA-256 لنص العقد الكامل الذي أقرّ الموقّع بقراءته قبل التوقيع. */
  contractHash?: string | null;
  createdAt: string;
}

/**
 * بيانات هوية مقعد في العقد (نوع + رقم كامل) — تُستخدم لخانات التواقيع في
 * العقد النهائي (fn_deal_contract_identities). الرقم الكامل يُرجع فقط لأطراف
 * الصفقة المعنيّين (بائع/مشتري/محامٍ مُعيَّن/مشغّل) مع تسجيل تدقيق عند القراءة.
 * الرقم null إن لم يُثبت الطرف هويته بعد.
 */
export interface ContractIdentity {
  role: ContractSignatureRole;
  idType: IdentityType | null;
  idNumber: string | null;
}

export interface Profile {
  id: string;
  fullName: string;
  /** رابط صورة البروفايل (صور الشخص أو شعار الشركة/المكتب) — يُحدَّث من شاشة "حسابي". */
  avatarUrl?: string | null;
  /** رقم الجوال/واتساب — يُجمع في شاشة إعداد الحساب. */
  phone?: string | null;
  isLicensedBroker: boolean;
  /** اعتماد إدارة المنصة لترخيص الوسيط (profiles.broker_verified_at). الحقل
   *  isLicensedBroker يعلنه المستخدم بنفسه أثناء إعداد الحساب، لذلك شارة
   *  "الوسيط المرخّص" ونقاط الـ +10 لا تُمنح إلا عندما لا يكون هذا الحقل null،
   *  وهو ما تضعه fn_admin_set_broker وحدها. الغياب يُعامل كأنه غير معتمد. */
  brokerVerifiedAt?: string | null;
  isLawyer: boolean;
  /** اشتراك الحساب المميز للمحامي (profiles.is_premium/premium_until) — يُفعل
   *  خادميًا فقط عبر fn_purchase_lawyer_premium (lawyer_premium.sql)، ويُحرس
   *  الحقلان بترجير ضد الكتابة المباشرة عبر API. يمنح شارة مميز + أولوية
   *  الترتيب في دليل المحامين وقائمة التعيين. المفترض "مثبَّت" لكل بروفايل
   *  قادم من الخادم (rowToProfile)، والغياب يُعامل كأنه غير مفعّل. */
  isPremium?: boolean;
  premiumUntil?: string | null;
  /**
   * مدير المنصة — يُفعَّل فقط يدويًا عبر SQL مباشر من صاحب المشروع، لا عبر أي
   * مسار في التطبيق (خلافًا لـ isLawyer ذاتي التفعيل). يفتح لوحة الإدارة
   * (app/admin) لتفعيل حساب/مكتب مميز وتمييز أي إعلان يدويًا.
   */
  isAdmin: boolean;
  trustScore: number;
  /** تجاوز إداري صريح لدرجة الثقة (0..100)؛ null/غياب = درجة مشتقة.
   *  إعادة الحساب التلقائية تحترمه ولا تمحوه (مرآة trust_score_override). */
  trustScoreOverride?: number | null;
  /**
   * نوع الحساب (انظر خطة هوية المنصة): فرد / مكتب / شركة. المحول الحقيقي
   * للثقة هو الاعتماد الإداري لتسجيل المنشأة (انظر OfficeRegistration) —
   * اختيار "office/company" هنا وحده لا يرفع الثقة ولا يمنح صلاحيات.
   */
  accountType?: "individual" | "office" | "company";
  /** بريد المستخدم (مُزامَن من حساب المصادقة — anon لا يقرأ auth.users). */
  email?: string | null;
  /** حالة الإشراف: active / suspended / banned. يُدوَّرها الأدمن من لوحة
   *  الإدارة عبر fn_moderate_user (تطبق العقوبات خادميًا). */
  moderationStatus?: "active" | "suspended" | "banned";
  /** ملاحظة الأدمن عند الحظر/التعليق. */
  moderationNote?: string | null;
  /** لحظة آخر قرار إشرافي. */
  moderatedAt?: string | null;
}

export interface Office {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  logoUrl: string | null;
  directorName?: string | null;
  /** عنوان المكتب الظاهر للجميع (بيانات الملف الاستكمالية — office_profiles.sql). */
  address: string;
  city: string;
  phone: string | null;
  /** رقم التواصل لا يُقرأ إلا عبر offices_public: يعود لِصاحب المكتب/الأدمن/
   *  الكادر فقط، و`null` لغيرهم. لا تعتمد على وجوده في صفحة عرض عامة. */
  coverUrl: string | null;
  isPremium: boolean;
  premiumUntil: string | null;
  /** رابط المكتب المخصص (offices_public.slug) — ميزة باقة المكتب المؤسسي؛
   *  يُحلّ عبر fn_office_by_slug إلى معرّف المكتب. null = لم يُضبط بعد. */
  slug?: string | null;
  /** باقة التميز الفعّالة كما يعرضها offices_public.premium_plan
   *  ('pro' | 'office' | null) — تحدد مزايا الدعم/الفريق/التحليلات. */
  premiumPlan?: string | null;
  /** يُدار خادميًا: يعرضه الأدمن فقط (offices_select_all المعدّلة) ويراه
   *  الجميع عندما false. يُفعل تلقائيًا عند حظر/تعليق مالك المكتب. */
  isHidden?: boolean;
  createdAt: string;
}

/** باقة التميز الفعّالة للحساب الحالي (fn_my_premium_tier) — null = مجاني. */
export type PremiumTier = "office" | "pro" | "lawyer";

/** أولوية تذكرة الدعم كما يحددها الخادم من الباقة عند الإنشاء. */
export type SupportTicketPriority = "standard" | "priority" | "dedicated";
export type SupportTicketStatus = "open" | "answered" | "closed";

/**
 * تذكرة دعم (مرحلة 12): الأولوية وهدف الرد (slaHours) يُشتقان خادميًا من
 * باقة صاحب التذكرة وقت إنشائها — dedicated للمكتب المؤسسي (4 ساعات)،
 * priority للمميز/المحامي (12 ساعة)، standard للمجاني. userName يأتي فقط
 * في طابور الإدارة (fn_admin_support_queue).
 */
export interface SupportTicket {
  id: string;
  userId: string;
  subject: string;
  body: string;
  category: string;
  priority: SupportTicketPriority;
  tier: PremiumTier | null;
  status: SupportTicketStatus;
  slaHours: number;
  createdAt: string;
  updatedAt: string;
  userName?: string | null;
}

export interface SupportTicketReply {
  id: string;
  ticketId: string;
  authorId: string;
  isAdmin: boolean;
  body: string;
  createdAt: string;
}

/** عضو فريق مكتب مؤسسي — المالك صفّ role='owner' والأعضاء حتى سقف 10 حسابات إجمالًا. */
export interface OfficeTeamMember {
  userId: string;
  fullName: string;
  role: "owner" | "member";
  joinedAt: string;
}

/**
 * تحليلات متقدمة لمكتب مؤسسي (fn_office_advanced_analytics): مجاميع آخر
 * `days` يومًا + سلسلة مشاهدات يومية + تفصيل لكل إعلان.
 * conversionRate نسبة صفقات/محادثات (0..1) كما يرجعها الخادم.
 */
export interface OfficeAdvancedAnalytics {
  days: number;
  totalViews: number;
  totalFavorites: number;
  totalConversations: number;
  totalDeals: number;
  conversionRate: number;
  daily: { date: string; views: number }[];
  listings: {
    listingId: string;
    title: string;
    views: number;
    favorites: number;
    conversations: number;
    deals: number;
  }[];
}

/**
 * تقييم مكتب — لا يمكن إنشاؤه إلا لصفقة (dealId) وصلت مرحلة متقدمة فعليًا
 * (يُفرض هذا أيضًا على الخادم عبر trigger، انظر office_review_guard.sql).
 * قيد فريد على dealId يمنع أكثر من تقييم واحد لنفس الصفقة.
 */
export interface OfficeReview {
  id: string;
  officeId: string;
  dealId: string;
  reviewerId: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  type: "admin" | "listing" | "deal" | "message" | "system";
  title: string;
  body: string;
  link?: string | null;
  isRead: boolean;
  createdAt: string;
}

/**
 * عدّاد طلبات الاعتماد المعلّقة لكل طابور — رقم فقط بلا أي بيانات صف.
 *
 * يقابل الإشعارات التي sends الخادم لـ is_admin عند كل إدراج
 * (20261014_admin_approval_notifications.sql): الإشعار يقول «وصل طلب» ويبقى
 * في المركز، والعدّاد يقول «ما زال مفتوحاً» ويشاهد على التبويب نفسه. الاثنان
 * ضروريان: الإشعار وحده يُقرأ مرة ويُنسى، والعدّاد وحده لا يظهر إلا لمن فتح
 * لوحة الإدارة.
 *
 * `cancellationContested` ليس إشعاراً في جدول معتاد بل قرار مالي عالق: طلب
 * إلغاء رُفض من الطرف الآخر فصارت الصفقة متنازعاً عليها، ولا يخرج منها إلا
 * بقرار إداري.
 */
export interface PendingApprovalCounts {
  lawyerVerifications: number;
  officeRegistrations: number;
  premiumRequests: number;
  openFlags: number;
  cancellationContested: number;
  /** المجموع — للشارة الواحدة على أيقونة القسم. */
  total: number;
}

/**
 * عقد "حق البيع الحصري" (Exclusive Right to Sell) — الأساس القانوني الأول
 * لضمان العمولة (انظر src/lib/exclusiveAgreement.ts والطبقة 3 في وثيقة منطق
 * المنصة). العمولة مستحقة على أي بيع للعقار خلال [startDate, endDate] لأي
 * مشترٍ ما عدا من ورد اسمه في excludedParties، بغض النظر عن كيفية تعارف الطرفين.
 */
export interface ExclusiveListingAgreement {
  id: string;
  listingId: string;
  sellerId: string;
  durationDays: number;
  commissionPercent: number;
  excludedParties: string[];
  startDate: string;
  endDate: string;
  signedAt: string;
}

/**
 * مراحل الصفقة — يجب أن تتقدّم بالترتيب فقط (انظر gating.ts للتحقق من الانتقالات
 * الصالحة). كل مرحلة "تفتح" مزيدًا من المعلومات/الصلاحيات.
 */
export type DealStage =
  | "browsing" // تصفح الإعلان فقط
  | "interested" // فتح محادثة داخل التطبيق
  | "viewing_requested" // طلب معاينة عبر التطبيق
  | "offer_submitted" // تقديم عرض رسمي موثّق
  | "offer_rejected" // رفض البائع للعرض — المشتري يعيد التقديم (فرع غير خطّي)
  | "offer_accepted" // قبول العرض من المالك
  | "deposit_paid" // دفع العربون عبر ضمان الدفع (Escrow)
  | "contract_generated" // توليد العقد الرسمي (إيجار/بيع)
  | "cancelled"; // إلغاء الصفقة عبر fn_deal_cancel — نهائي، لا رجوع منها

export interface Deal {
  id: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  stage: DealStage;
  /** تأكيد البائع حجز المعاينة — طلب المشتري وحده لا يفتح الموقع الدقيق. */
  viewingConfirmedAt?: string | null;
  viewingConfirmedBy?: string | null;
  offerAmount?: number;
  /** مرجع/رابط مستند العقد المرفوع بعد بلوغ توليد العقد (رفع الملف الفعلي عبر
   *  Supabase Storage منفصل — الحقل يسجّل المرجع فقط). */
  contractDocumentRef?: string | null;
  /** حالة الضمان: none → hold (تلقائي بعد دفع العربون) → disbursed (لا رجوع). */
  escrowStatus?: "none" | "hold" | "disbursed";
  /** نوع الصفقة — يُستنتج خادميًا من غرض الإعلان (deal_type_guard.sql):
   *  sale (بيع أرض/عقار) أو rent (إيجار شقة/دكان/مكتب). */
  dealType?: "sale" | "rent";
  /** حقول الإيجار (مطلوبة خادميًا عندما deal_type='rent': التواريخ إلزامية). */
  rentMonths?: number | null;
  leaseStart?: string | null;
  leaseEnd?: string | null;
  depositMonths?: number | null;
  noticeDays?: number | null;
  /** سطر الشك (dispute) — يجمّد الإفراجات وإبطال جلسات المستندات (secure_docs). */
  disputeReason?: string | null;
  disputeRaisedBy?: string | null;
  disputeResolution?: string | null;
  disputeResolvedAt?: string | null;
  /** سبب إلغاء الصفقة (fn_deal_cancel) — مطلوب خادميًا عند بلوغ stage='cancelled'. */
  cancelReason?: string | null;
  /** الاجتماع الإلزامي قبل التوقيع: رابط الاجتماع (Zoom/Google Meet) يضعه
   *  المشغّل، والاجتماع يُعتبر مقامًا عند تأكيد المشغّل حضور الشاهدين. */
  meetingLink?: string | null;
  /** هل الاجتماع إلزامي لهذه الصفقة؟ (افتراضيًا نعم — يُلغي بلوغ التوقيع دونه). */
  meetingRequired?: boolean;
  meetingHeld?: boolean;
  meetingHeldAt?: string | null;
  meetingHeldBy?: string | null;
  /** تاريخ إصدار العقد المجمّد خادميًا عند بلوغ contract_generated — لا
   *  يتغيّر بعدها، فنسخة العقد وبصمتها ثابتتان لكل الموقّعين. */
  contractGeneratedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** سجل توزيع مبلغ الضمان بعد اكتمال الصفقة — البنود تُحسب خادميًا
 *  (escrow_guard.sql/escrowSplit.ts) ولا يقبل الخادم أرقامًا من العميل. */
export interface EscrowDisbursement {
  id: string;
  dealId: string;
  salePrice: number;
  commissionPercent: number;
  commissionAmount: number;
  lawyerFeePercent: number;
  lawyerFeeAmount: number;
  sellerNetAmount: number;
  disbursedAt: string | null;
  createdAt: string;
}

/** مستلمو حصص الضمان (مطابق لـ escrow_payout_receipts.payee). */
export type PayoutPayee = "seller" | "lawyer";

/**
 * سجل تأكيد تحويل حصة مستلم في الضمان (escrow_payout_receipts).
 * وصفي للتحويل الخارجي فقط — لا يغيّر escrowHeld؛ الإفراج الرسمي عبر
 * escrow_disbursements/payoutEscrow.
 */
export interface EscrowPayoutReceipt {
  dealId: string;
  payee: PayoutPayee;
  /** حصة المستلم المحسوبة خادميًا (صافي البائع أو أتعاب المحامي). */
  amount: number | null;
  proofPath: string | null;
  note: string | null;
  /** مرجع التحويل البنكي كما أدخله المشغّل عند تسجيل التحويل (SR-01). */
  bankReference: string | null;
  sentAt: string | null;
  sentBy: string | null;
  /** رقم الإصدار الحالي للإيصال (يبدأ 1 ويزيد مع كل استبدال). */
  version: number;
  receivedAt: string | null;
  receivedBy: string | null;
  /** الإصدار الذي يخصّه الإقرار؛ الإقرار صالح فقط إن طابق version الحالي. */
  receivedVersion: number | null;
  /** نص الإقرار كما عُرض على المستلم ووافق عليه — يُحفظ مع الإقرار (SR-01). */
  ackText: string | null;
  /** نزاع استلام فتحه المستلم نفسه («لم يصلني/المبلغ مختلف») — SR-01. */
  disputedAt: string | null;
  disputedBy: string | null;
  disputeReason: string | null;
  /** طابع تذكير المستلم بالإقرار بعد يومي عمل من الإرسال (SR-01). */
  ackRemindedAt: string | null;
  /** طابع تصعيد غياب الإقرار للإدارة (SR-01). */
  ackEscalatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * تأكيد المشغّل لبيانات التحويل البنكي الفعلي عند تسجيله (SR-01): المرجع
 * البنكي والمبلغ والعملة كما نُفِّذ التحويل — يرفض الخادم أي اختلاف عن
 * الحصة المحسوبة خادميًا أو تكرار المرجع.
 */
export interface PayoutTransferConfirmation {
  bankReference: string;
  amountConfirmed: number;
  currency: string;
}

/**
 * إصدار سابق من إيصال تحويل مستحق (escrow_payout_receipt_history) — يُؤرشف كل
 * إصدار مُستبدَل مع إقراره كي لا يُحتسب إقرار قديم على إيصال جديد.
 */
export interface EscrowPayoutReceiptHistory {
  dealId: string;
  payee: PayoutPayee;
  version: number;
  amount: number | null;
  proofPath: string | null;
  note: string | null;
  bankReference: string | null;
  sentAt: string | null;
  sentBy: string | null;
  receivedAt: string | null;
  receivedBy: string | null;
  ackText: string | null;
  disputedAt: string | null;
  disputedBy: string | null;
  disputeReason: string | null;
  ackRemindedAt: string | null;
  ackEscalatedAt: string | null;
  archivedAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  /** النص كما أُرسل فعليًا بعد اجتياز الفلترة (لا نخزّن أبدًا رسائل مرفوضة). */
  body: string;
  createdAt: string;
  /** true إذا رُفعت هذه الرسالة تلقائيًا للمراجعة البشرية (اشتباه soft) رغم قبولها. */
  flaggedForReview: boolean;
}

export interface Conversation {
  id: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  dealId: string | null;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  /** null = حدث أنجزته المنصة لا مستخدم محدّد (تذكير متأخر مثلاً في deal_events). */
  actorId: string | null;
  /** نوع الحدث، مثال: listing_viewed, offer_submitted, message_blocked ... */
  type: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

/** حالة تسجيل منشأة (مكتب/شركة) لدى المنصة — pending → approved/rejected. */
export interface OfficeRegistration {
  id: string;
  ownerId: string;
  officeId: string;
  businessName: string;
  commercialRegNo: string;
  taxCardNo?: string | null;
  /** روابط/أسماء مراجع مستندات الإثبات (محجوزة لمرحلة رفع الملفات). */
  documents: string[];
  status: "pending" | "approved" | "rejected";
  adminNotes?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
  requestedAt: string;
}

/** طلب تفعيل الحساب/المكتب المميز — pending → approved/rejected بإدارة المنصة. */
export interface PremiumRequest {
  id: string;
  requesterId: string;
  /** فارغ لطلب باقة المحامي (يعمل على الحساب لا على مكتب). */
  officeId: string | null;
  planId: "pro" | "office" | "lawyer";
  status: "pending" | "approved" | "rejected";
  /** مدة التميز بالأيام — تختارها الإدارة عند القبول (مدى الحياة = LIFETIME). */
  durationDays: number | null;
  /** المدة التي اختارها صاحب الطلب عند الإرسال (30/180/365 يومًا) — توجه
   *  القرار الإداري الافتراضي؛ الإدارة تحترمها أو تمنح مدى الحياة يدويًا. */
  requestedDurationDays: number | null;
  /** المبلغ (دولار أمريكي) الذي يُقرّ صاحب الطلب أنه حوّله لحساب المنصة
   *  (التحصيل قبل ربط بوابة دفع: تحويل بنكي + إثبات). */
  paymentAmount: number | null;
  /** مسار إثبات التحويل في نطاق تخزين "premium-proofs" — يعرضه المقدِّم والإدارة. */
  paymentProofPath: string | null;
  /** طريقة الدفع المختارة — تحويل بنكي حاليًا (تُضاف "google_play" مستقبلًا). */
  paymentMethod: "bank_transfer" | "google_play" | null;
  adminNotes?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
  requestedAt: string;
}

export interface CircumventionAgreement {
  userId: string;
  acceptedAt: string;
  /** رقم/إصدار نص البند التعاقدي وقت القبول، لأغراض الإثبات القانوني لاحقًا. */
  clauseVersion: string;
}

/**
 * بلاغ الطبقة 5 (الرصد): تلقيه من مستخدم عن محادثة/صفقة يُشتبه فيها بمحاولة
 * التفاف (اتفاق خارجي/تسريب تواصل). يُنشأ دائمًا بحالة open والمبلِّغ +
 * الحقول ملزمة على الخادم (circumvention_guard.sql) ولا يملك العميل أي رقم.
 */
export interface CircumventionFlag {
  id: string;
  dealId: string | null;
  conversationId: string | null;
  reportedBy: string;
  /**
   * الحساب المُبلَّغ عنه — الطرف المقابل لصاحب البلاغ في المحادثة/الصفقة.
   * يُحسب خادميًا في fn_guard_flag_insert (لا يقبله العميل) ليسمح بتجميع
   * "الحسابات المُبلَّغ عنها" في لوحة الإدارة بشكل موثوق.
   */
  reportedUserId: string | null;
  reason: string;
  status: "open" | "reviewing" | "confirmed" | "dismissed";
  createdAt: string;
}

/**
 * حساب مُبلَّغ عنه مُجمَّع من كل بلاغات circumvention_flags عليه
 * (أحد أطراف المحادثة/الصفقة غير المبلِّغ). يُحسب خادميًا في
 * fn_reported_accounts (admin_actions.sql) وشرعًا في وضع المحاكاة.
 */
export interface ReportedAccount {
  accountId: string;
  flagsTotal: number;
  flagsOpen: number;
  flagsConfirmed: number;
  flagsDismissed: number;
  lastReportedAt: string | null;
  sampleReasons: string[];
}

/**
 * طلب عقار "اطلب عقارك": الباحث يصف ما يريده بدل تصفح الإعلانات فقط. يفعّل
 * نوع حساب "seeker". إدارة ذاتية فقط في هذا النطاق (لا لوحة مطابقة تلقائية).
 */
export interface PropertyRequest {
  id: string;
  requesterId: string;
  purpose: ListingPurpose;
  propertyType: PropertyType;
  city: string;
  district?: string;
  minBudget?: number;
  maxBudget?: number;
  currency: Currency;
  message?: string;
  contactPhone: string;
  bedroomsMin?: number;
  areaMinSqm?: number;
  expiresAt?: string;
  status: "open" | "closed" | "expired";
  createdAt: string;
}

export interface PropertyRequestMatch {
  requestId: string;
  listingId: string;
  title: string;
  price: number;
  currency: Currency;
  city: string;
  district?: string;
  matchedAt: string;
}

// ---------------------------------------------------------------------------
// المستندات الآمنة + جلسات المشاهدة (secure_docs.sql)
// ---------------------------------------------------------------------------

/** أنواع مستندات الملكية في الحاوية الخاصة "property-docs":
 *  title=صك ملكية | contract=عقد | authorization=تفويض/وكالة يرفعها الوسيط
 *  المرخّص عن أصيله | watermark_proof | other. */
export type PropertyDocumentKind = "title" | "contract" | "authorization" | "watermark_proof" | "other";

/** وصف مستند ملكية آمن — المحتوى الفعلي في storage خاص، الوصف هنا فقط. */
export interface PropertyDocument {
  id: string;
  listingId: string;
  dealId: string | null;
  ownerId: string;
  kind: PropertyDocumentKind;
  fileName: string;
  filePath: string;
  mime: string;
  sizeBytes: number;
  sha256: string | null;
  status: "stored" | "needs_review" | "verified" | "rejected";
  rejectionReason: string | null;
  uploadedAt: string;
}

/**
 * جلسة مشاهدة قصيرة الأجل أُنشئت عبر fn_start_document_view. الرابط الموقّع
 * لا يُولَّد خادميًا (أُزيلت دوال storage.create_signed_url)؛ العميل يطلبه من
 * Storage REST (createSignedUrl) مستعينًا بـ file_path + صلاحية جلسة نشطة
 * تؤمّنها سياسة property_docs_sign_session_entitled.
 */
export interface DocumentViewSession {
  sessionId: string;
  sessionToken: string;
  filePath: string;
  expiresAt: string;
  /** لحظة بدء الجلسة — تظهر داخل الكليشيه. */
  startedAt: string;
  fileName: string;
  kind: PropertyDocumentKind;
  /** معرف الصفقة المرتبط بالمستند (null إن لم تُربط بعد). */
  dealId: string | null;
  /** اسم المشاهد محسوب خادميًا — يُرسَم داخل الكليشيه ولا يقبل التغيير. */
  viewerName: string | null;
  /** دور المشاهد: owner/seller/buyer/lawyer/staff/participant — خادميًا أيضًا. */
  viewerRole: string;
}

/** حالات شاهد العقد (ضيف بلا حساب — يُدعى عبر رابط مشوَّر برمز فريد). */
export type DealWitnessStatus = "invited" | "identified" | "signed" | "verified" | "rejected" | "revoked";

/** نوع إثبات الهوية المقبول في توثيق الأطراف والشهود: بطاقة قومية أو جواز سفر. */
export type IdentityType = "national" | "passport";

/** شاهد على عقد بيع — رقم الهوية يُعرض مقنَّعًا فقط (قناة fn_deal_witnesses). */
export interface DealWitness {
  id: string;
  dealId: string;
  fullName: string;
  nationality: string | null;
  /** نوع إثبات الهوية (بطاقة قومية/جواز سفر) — يُختار وقت الدعوة والتوقيع. */
  idType: IdentityType | null;
  idNumberMasked: string;
  status: DealWitnessStatus;
  /** حضور الشاهد لاجتماع الفيديو — يثبته المشغّل(=2) قبل فتح باب التوقيع. */
  presentAtMeeting?: boolean;
  idPhotoFrontPath: string | null;
  idPhotoBackPath: string | null;
  signaturePath: string | null;
  /** بصمة العقد النهائي التي خُتم بها توقيع الشاهد (20261202) — null = غير مربوط لا يُحتسب في الصرف. */
  contractHash?: string | null;
  /** بصمة SHA-256 لمحتوى ملف التوقيع (20261203) — فريدة بين الشهود. */
  signatureContentHash?: string | null;
  createdAt: string;
  expiresAt: string;
}

/**
 * حالة إثبات هوية مقعد من مقاعد العقد (بائع/مشتري/محامٍ) — تُعرض في شاشة
 * التوقيع، وتُلاك عند إنشاء العقد لخانتا الهوية في صندوق الإمضاءات.
 */
export interface PartyIdentitySlot {
  userId: string;
  role: "seller" | "buyer" | "lawyer";
  fullName: string | null;
  idType: IdentityType | null;
  idNumberMasked: string | null;
  saved: boolean;
  verified: boolean;
}

// ---------------------------------------------------------------------------
// أدوار الموظفين/المشغّلين (platform_staff.sql)
// ---------------------------------------------------------------------------

export type PlatformStaffRole = "admin" | "verifier" | "auditor" | "support";

/** نطاقات الخدمات التي يمكن تفويضها بحصة محدودة للحسابات المساعدة. */
export type PlatformStaffService = "meetings" | "whatsapp" | "financial" | "listings" | "users";

/** صف من fn_staff_list — المشغّلون الحاليون مع بريدهم واسمهم ونطاق خدمتهم. */
export interface PlatformStaffMember {
  userId: string;
  email: string;
  fullName: string;
  role: PlatformStaffRole;
  /** '' = كل خدمات دوره؛ وإلا اسم خدمة واحد (meetings/whatsapp/financial/listings/users). */
  service: string;
  grantedAt: string;
  revokedAt: string | null;
}

/**
 * سجل اتصال واتساب مرتبط بإعلان — متطلب ربط محادثات واتساب بالإعلان (المكتب،
 * تاريخ النشر، محتوى الإعلان): كل ضغطة زر واتساب داخل الإعلان تُسجَّل صفًّا
 * هنا، فيرى كادر المنصة المأذون (لوحة staff/whatsapp) تاريخ الوصول والمصدر،
 * مع التنقل المباشر إلى الإعلان المعني. لا يُخزَّن محتوى المحادثة بذاته —
 * المنصة وسيط، والبيانات الحساسة تبقى في حساب واتساب الرسمي.
 */
export interface WhatsAppLead {
  id: string;
  listingId: string;
  /** الحساب الذي ضغط الزر (مشتري/معلن/كادر). */
  actorId: string;
  channel: "buyer" | "owner" | "staff";
  createdAt: string;
}

/** سبب إلغاء الصفقة — العربون يرجع للمشتري كاملًا في كل الحالات (لا مصادرة). */
export type DealCancelCause =
  | "mutual_agreement" // ١) اتفاق الطرفين
  | "seller_fault" // ٢) تسبّب البائع في عدم إتمام البيع
  | "sale_impossible" // ٣) تعذّر البيع لسبب لا يعود للمشتري
  | "agreed_condition" // ٤) تحقق شرط الاسترداد المتفق عليه
  | "contract_void" // ٥) بطلان عقد البيع أو الحكم بإبطاله
  | "buyer_withdrawal" // انسحاب المشتري بلا عذر مقبول — يرجع العربون للمشتري كاملًا
  | "buyer_default"; // تقصير المشتري — يرجع العربون للمشتري كاملًا

export interface DealCancellationRequest {
  id: string;
  dealId: string;
  requestedBy: string;
  cause: DealCancelCause;
  reason: string;
  status: "pending" | "contested" | "executed";
  outcome: "refund" | "forfeit" | null;
  respondedBy: string | null;
  respondedAt: string | null;
  responseNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// السجل المالي / Escrow-Ledger (financial_ledger.sql)
// ---------------------------------------------------------------------------

export type FinancialTxnKind =
  | "deposit"
  | "purchase_price"
  | "rent_security_deposit"
  | "rent_advance"
  | "commission"
  | "lawyer_fee"
  | "refund"
  | "correction";

export type FinancialTxnDirection = "in" | "out";

export type FinancialTxnStatus =
  | "pending"
  | "proof_uploaded"
  | "under_verification"
  | "verified"
  | "approved_for_release"
  | "released"
  | "rejected"
  | "expired"
  | "cancelled"
  | "refund_pending"
  | "refunded"
  | "forfeit_pending"
  | "forfeited";

/** دفتر يومية WORM — إضافات فقط، لا حذف ولا تعديل للجوهر (fn_guard_financial_txn). */
export interface FinancialTransaction {
  id: string;
  dealId: string;
  txnRef: string | null;
  kind: FinancialTxnKind;
  direction: FinancialTxnDirection;
  amount: number;
  currency: string;
  purpose: string | null;
  status: FinancialTxnStatus;
  proofPath: string | null;
  proofSha256: string | null;
  /** رمز مرجعي فريد يكتبه المشتري في التحويل البنكي (AQ + 8 أرقام). */
  paymentReference?: string | null;
  /** مهلة انتهاء طلب الدفع المعلّق. */
  paymentExpiresAt?: string | null;
  /** مرجع التحويل البنكي كما أدخله المشتري (مطبّع خادميًا). */
  bankReference?: string | null;
  /** مزوّد الدفع: manual_bank_transfer حاليًا، syberpay مستقبلًا. */
  provider?: string | null;
  /** إثبات استلام البائع للمبلغ (كشف حساب/صورة) قبل تحرير العقد النهائي. */
  sellerReceiptPath: string | null;
  sellerReceiptSha256: string | null;
  /** نص الإقرار القانوني الذي يعترف فيه البائع بوصول المبلغ لحسابه. */
  sellerAckText: string | null;
  sellerAckAt: string | null;
  /** توقيع البائع المرسوم على إقراره (مسار SVG M..L..) — إثبات مادي لإقراره. */
  sellerAckSignature?: string | null;
  /** تسجيل المشغّل أنه أرسل العربون فعليًا للبائع (يسبق شهادة الاستلام). */
  depositSentAt?: string | null;
  depositSentBy?: string | null;
  depositSentProofPath?: string | null;
  depositSentNote?: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  verifiedNote: string | null;
  approvedReleaseAt: string | null;
  releasedBy: string | null;
  releasedAt: string | null;
  releaseNote: string | null;
  rejectedBy: string | null;
  rejectedAt: string | null;
  rejectedReason: string | null;
  isVoid: boolean;
  voidReason: string | null;
  correctionOf: string | null;
  createdBy: string | null;
  createdAt: string;
}

export type DealApprovalRole = "buyer" | "seller" | "lawyer" | "admin";

/** موافقة دور على إفراج/عقد — غير قابلة للتعديل أو الحذف بعد كتابتها. */
export interface DealApproval {
  id: string;
  dealId: string;
  txnId: string | null;
  approverId: string;
  role: DealApprovalRole;
  termsSnapshot: Record<string, unknown>;
  termsHash: string | null;
  approverNote: string | null;
  createdAt: string;
}

export interface FinancialDealLedgerRow {
  id: string;
  txnRef: string | null;
  kind: FinancialTxnKind;
  direction: FinancialTxnDirection;
  amount: number;
  currency: string;
  status: FinancialTxnStatus;
  purpose: string | null;
  proofPath: string | null;
  createdBy: string | null;
  createdAt: string;
  isVoid: boolean;
}

/** حساب مصرفي مقنّع (آخر 4 أرقام فقط) — ما يراه الأطراف والمشغّلون. */
export interface BankAccountLite {
  bankName: string;
  accountHolder: string;
  last4: string;
  isVerified: boolean;
}

/** الحساب الكامل (لإتمام التحويل الفعلي) — الأدمن/مُصدِّر الصرف فقط، يُفك التشفير خادميًا. */
export interface BankAccountFull extends BankAccountLite {
  accountFull: string;
  ibanFull: string | null;
}

/** دور المستفيد في الحسابات الاستقبالية لصفقة (بائع / محامٍ). */
export type DealBankParty = "seller" | "lawyer";

/** حساب استقبال لصفقة (مقنّع) — للأطراف والمشغّلين للاطلاع. */
export interface BankAccountForDeal extends BankAccountLite {
  party: DealBankParty;
}

/** حساب استقبال لصفقة (كامل) — الأدمن/مُصدِّر الصرف فقط لإرسال الأموال. */
export interface BankAccountFullForDeal extends BankAccountFull {
  party: DealBankParty;
}

/** حساب أمانة المنصة المركزي (المشتري يحوّل إليه؛ كل الأطراف تراه عند الدفع) —
 *  يُدار حصريًا من لوحة إدارة المنصة عبر fn_bank_platform_save. */
export interface PlatformBankAccount {
  bankName: string;
  accountHolder: string;
  accountFull: string;
  ibanFull: string | null;
  last4: string;
  /** مرجع قصير (7 أرقام) يُدرجه المحوِّل في سبب التحويل لتسهيل المطابقة. */
  shortRef: string | null;
  /** رمز QR اختياري (نصي) يسهّل التحويل من تطبيق البنك إن وُجد. */
  qrPayload: string | null;
}

/** سجل مشاهدة واحدة لإعلان — مرآة جدول listing_views (وضع المحاكاة). */
export interface ListingView {
  id: string;
  listingId: string;
  /** زائر الإعلان؛ null = بلا حساب. */
  viewerId: string | null;
  viewedAt: string;
}

/** إحصاءات مشاهدات إعلانات المالك («إحصائيات المشاهدات» — خطط المميز). */
export interface ListingViewStats {
  total: number;
  /** سلسلة أيامية كاملة بلا فراغات (الأقدم أولًا). */
  days: { date: string; count: number }[];
  /** أعلى 5 إعلانات مشاهدة. */
  listings: { listingId: string; title: string; count: number }[];
}
