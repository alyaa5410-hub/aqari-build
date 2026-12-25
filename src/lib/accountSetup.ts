/**
 * accountSetup.ts
 * ----------------------------------------------------------------------------
 * إدارة حالة "إعداد الحساب" — يتحقق مما إذا كان المستخدم قد اختار نوع حسابه
 * فعليًا (لا القيمة الافتراضية التي تضعها fn_handle_new_user تلقائيًا لمستخدمي
 * OAuth). يستخدم طريقة مزدوجة: قراءة سريعة من AsyncStorage (cache محلي) +
 * تحقق من قاعدة البيانات عبر Supabase (source of truth).
 *
 * لماذا هذا ضروري:
 *   OAuth (Google/Facebook/Apple) لا يُرسل account_type في metadata
 *   → fn_handle_new_user يضع 'individual' افتراضيًا → باحث أو مكتب يُصنَّف خطأً
 *   كمالك فردي. شاشة الإعداد تُصلح هذا عند أول دخول.
 * ----------------------------------------------------------------------------
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase, isSupabaseConfigured } from "./supabaseClient";
import { getDataService } from "./dataService";
import { isRoyaOfficeOwner, ROYA_OFFICE_NAME } from "./featured";
import type { AccountType } from "./signupForm";
import {
  classifyAccountSetupRow,
  type AccountSetupStatus,
} from "./accountSetupGate";

export type { AccountSetupStatus };
export { resolveAccountSetupRoute } from "./accountSetupGate";

export const ACCOUNT_SETUP_CACHE_KEY = "aqari_account_setup_done";
export const ACCOUNT_SETUP_CHOICE_KEY = "aqari_account_setup_choice";

function setupCacheKey(userId: string): string {
  return `${ACCOUNT_SETUP_CACHE_KEY}:${userId}`;
}

function setupChoiceKey(userId: string): string {
  return `${ACCOUNT_SETUP_CHOICE_KEY}:${userId}`;
}

/**
 * يقرأ من Supabase: هل أكد المستخدم نوع حسابه فعليًا؟
 * نعتمد على عمود `account_type_confirmed` في جدول profiles.
 */
/**
 * حالة إعداد الحساب من قاعدة البيانات (مصدر الحقيقة) بثلاث قيم:
 * complete = مؤكد فعلًا، incomplete = صف موجود وغير مؤكد،
 * unknown = خطأ أو لا صف — والخطأ/الفراغ لا يُحسبان نقصًا أبدًا
 * فلا يُحوَّل المستخدم لبطاقة إكمال البيانات بسببهما.
 */
export async function fetchAccountSetupStatus(
  userId: string,
): Promise<Exclude<AccountSetupStatus, "loading">> {
  if (!isSupabaseConfigured) return "complete"; // وضع mock → لا حاجة للإعداد
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("account_type_confirmed")
      .eq("id", userId)
      .maybeSingle();
    return classifyAccountSetupRow(data, error);
  } catch {
    return "unknown";
  }
}

export async function isAccountSetupConfirmed(userId: string): Promise<boolean> {
  // توافق خلفي: «غير مؤكد» لا يقيّد المستخدم (كما كان عند الخطأ).
  return (await fetchAccountSetupStatus(userId)) !== "incomplete";
}

/**
 * متطلبات التسجيل الأساسية التي تجمعها شاشة الإعداد (بجانب نوع الحساب):
 * officeName = اسم المكتب/الشركة (لاختيار "مكتب").
 * phone = رقم الجوال/واتساب — مطلوب لكل المستخدمين (هوية المعلن).
 * falLicenseNumber = رقم الترخيص العقاري "فال" (لاختيار "مكتب").
 * isLicensedBroker = هل المستخدم وسيط عقاري مرخّص (لاختيار "مكتب").
 * directorName = اسم المدير/مالك المكتب (بطاقة البيانات — لاختيار "مكتب").
 * city = مدينة المكتب (بطاقة البيانات — لاختيار "مكتب").
 * address = عنوان المكتب (بطاقة البيانات — لاختيار "مكتب").
 * fullName = الاسم الكامل للمالك الفردي/المستخدم (يُحدَّث إن أُدخل).
 */
export interface AccountSetupExtra {
  officeName?: string;
  phone?: string;
  falLicenseNumber?: string;
  isLicensedBroker?: boolean;
  directorName?: string;
  city?: string;
  address?: string;
  fullName?: string;
  /** الحساب البنكي للمستفيد (مالك/مكتب/محامٍ) — يُسجَّل منذ الإعداد لتصل الأموال إليه. */
  bankAccount?: string;
  bankName?: string;
  bankHolder?: string;
  bankIban?: string;
}

/**
 * يحفظ في Supabase + AsyncStorage: نوع الحساب المختار + تأكيد الاختيار +
 * متطلبات التسجيل الأساسية، وينشئ المكتب إن اختار "مكتب" ولم يكن موجودًا.
 */
export async function confirmAccountType(
  userId: string,
  choice: AccountType,
  extra: AccountSetupExtra = {},
): Promise<void> {
  // 1) حفظ محلي فوري (Cache)
  await AsyncStorage.setItem(setupCacheKey(userId), "1");
  await AsyncStorage.setItem(setupChoiceKey(userId), choice);

  // 2) تحديث قاعدة البيانات
  if (!isSupabaseConfigured) return;

  // تُحفظ صفة "شركة" إن كانت الحساب أصلاً شركة (مثل شركة رؤية) ولا يُرجِع
  // تأكيد الإعداد صفتها للمكتب العادي.
  let existingAccountType: string | null = null;
  try {
    const { data: prof } = await supabase
      .from("profiles")
      .select("account_type")
      .eq("id", userId)
      .maybeSingle();
    existingAccountType = (prof as any)?.account_type ?? null;
  } catch {
    existingAccountType = null;
  }

  // "lawyer" ليست قيمة مسموحة في عمود account_type (مُقيَّد بـ
  // individual/office/company) — صفة المحاماة تُمنح حصريًّا عبر
  // lawyer_verifications المعتمدة إداريًّا. لذلك يحتفظ اختيار "محامٍ"
  // بنوع الحساب الحالي (أو الفردي افتراضيًا) لكنه يُعتدّ به كتأكيد للإعداد.
  const persistedChoice =
    choice === "lawyer" ? (existingAccountType ?? "individual") : choice === "seeker" ? "individual" : choice;
  const update: Record<string, unknown> = {
    account_type: existingAccountType === "company" ? "company" : persistedChoice,
    account_type_confirmed: true,
  };

  // تحديث الاسم إن اختار "مكتب" وأدخل اسمًا
  if (choice === "office" && extra.officeName?.trim()) {
    update.full_name = extra.officeName.trim();
  } else if (extra.fullName?.trim()) {
    // الاسم الكامل للمالك الفردي/الباحث — يُحفظ لبطاقة بيانات المالك.
    update.full_name = extra.fullName.trim();
  }

  // رقم الجوال/واتساب — متطلب أساسي لكل المستخدمين
  if (extra.phone?.trim()) {
    update.phone = extra.phone.trim();
  }

  // تراخيص الوساطة العقارية — تُجمع عند اختيار "مكتب/شركة"
  if (choice === "office") {
    if (extra.falLicenseNumber?.trim()) {
      update.fal_license_number = extra.falLicenseNumber.trim();
    }
    if (extra.isLicensedBroker === true) {
      update.is_licensed_broker = true;
    }
  }

  const { error } = await supabase
    .from("profiles")
    .update(update)
    .eq("id", userId);

  if (error) {
    console.warn("accountSetup: failed to update profile", error.message);
  }

  // إنشاء المكتب عند اختيار "مكتب" — مثل سلوك التسجيل العادي (sign-up) حتى
  // لا يُصنَّف المستخدم "مكتب" دون كيان مكتبي فعلي في جدول offices.
  if (choice === "office") {
    const svc = getDataService();
    let existing = await svc.getOfficeByOwner(userId).catch(() => null);
    const officeName = extra.officeName?.trim();
    if (!existing && officeName) {
      existing = await svc
        .createOffice({
          ownerId: userId,
          name: officeName,
          phone: extra.phone?.trim(),
          directorName: extra.directorName?.trim(),
          city: extra.city?.trim(),
          address: extra.address?.trim(),
        })
        .catch((e) => {
          console.warn("accountSetup: failed to create office", e?.message);
          return null;
        });
    }
    if (existing && (extra.directorName?.trim() || extra.city?.trim() || extra.address?.trim() || extra.phone?.trim())) {
      await svc
        .updateOffice(existing.id, {
          ...(extra.directorName?.trim() ? { directorName: extra.directorName.trim() } : {}),
          ...(extra.city?.trim() ? { city: extra.city.trim() } : {}),
          ...(extra.address?.trim() ? { address: extra.address.trim() } : {}),
          ...(extra.phone?.trim() ? { phone: extra.phone.trim() } : {}),
        })
        .catch((e) => console.warn("accountSetup: failed to update office", e?.message));
    }
  }

  // الحساب البنكي للمستفيد — يُسجَّل منذ الإعداد. لا نُفشِل الإعداد كله إن تعذّر
  // (قد يكون الحساب مُسجَّلًا سابقًا)، لكنه شرط تفرضه الواجهة على المستفيدين.
  if (extra.bankAccount?.trim() && extra.bankName?.trim() && extra.bankHolder?.trim()) {
    try {
      await getDataService().saveBankAccount({
        account: extra.bankAccount.trim(),
        iban: extra.bankIban?.trim() || null,
        bankName: extra.bankName.trim(),
        holder: extra.bankHolder.trim(),
      });
    } catch (e: any) {
      console.warn("accountSetup: failed to save bank account", e?.message);
    }
  }
}

/**
 * قراءة سريعة من Cache المحلي (تُستخدم لتسريع البوابة قبل اكتمال
 * الاتصال بالخادم). إذا كانت القيمة "1" نثق بها، وإلا نتحقق من
 * القاعدة.
 */
export async function isSetupDoneFromCache(userId: string): Promise<boolean> {
  if (!userId) return false;
  const v = await AsyncStorage.getItem(setupCacheKey(userId));
  return v === "1";
}

export async function markSetupDoneInCache(userId: string): Promise<void> {
  if (!userId) return;
  await AsyncStorage.setItem(setupCacheKey(userId), "1");
}

export async function getSetupChoiceFromCache(userId: string): Promise<AccountType | null> {
  if (!userId) return null;
  const v = await AsyncStorage.getItem(setupChoiceKey(userId));
  if (v === "individual" || v === "office" || v === "seeker" || v === "lawyer") return v;
  return null;
}

/**
 * بيانات أولية تُملأ تلقائيًا في "بطاقة البيانات" (شاشة account-setup):
 *  - لمستخدمي OAuth الذين لم يؤكدوا نوع حسابهم: يقرأ نوع الحساب الحالي + اسم
 *    المكتب إن كان مالكًا لمكتب موجود (حتى لا يضطر صاحب شركة رؤية — بريد
 *    المؤسسة — لإعادة كتابة اسم شركته من جديد: يُملأ له تلقائيًا).
 *  - لأحمد جعفر/شركة رؤية خصيصًا: يُملأ اختبار "office" ويُجلب اسم المكتب.
 */
export interface AccountSetupPrefill {
  choice: AccountType | null;
  officeName: string;
  fullName: string;
  directorName: string;
  city: string;
  address: string;
  phone: string;
  falLicenseNumber: string;
  isLicensedBroker: boolean;
  /** حساب بنكي محفوظ مسبقًا (للمستفيد) — لعرض «محفوظ» بدل إعادة الإدخال. */
  bankName: string;
  bankHolder: string;
  bankLast4: string;
}

export async function getAccountSetupPrefill(
  userId: string,
  userEmail?: string | null,
): Promise<AccountSetupPrefill> {
  const empty: AccountSetupPrefill = {
    choice: null,
    officeName: "",
    fullName: "",
    directorName: "",
    city: "",
    address: "",
    phone: "",
    falLicenseNumber: "",
    isLicensedBroker: false,
    bankName: "",
    bankHolder: "",
    bankLast4: "",
  };
  if (!isSupabaseConfigured || !userId) return empty;

  const svc = getDataService();
  const profile = await svc.getProfile(userId).catch(() => null);
  const office = await svc.getOfficeByOwner(userId).catch(() => null);
  const banks = await svc.myBankLast4().catch(() => []);

  // رقم الترخيص العقاري "فال" غير مُضمّن في واجهة Profile — يُقرأ من صف
  // profiles مباشرة (select العمود الأصلي fal_license_number) ليُملأ مسبقًا.
  let licenseRow: { fal_license_number: string | null; is_licensed_broker: boolean } | null = null;
  try {
    const { data: rawLicense } = await supabase
      .from("profiles")
      .select("fal_license_number, is_licensed_broker")
      .eq("id", userId)
      .maybeSingle();
    licenseRow = rawLicense as { fal_license_number: string | null; is_licensed_broker: boolean } | null;
  } catch {
    licenseRow = null;
  }

  const prefill: AccountSetupPrefill = { ...empty };
  if (profile) {
    prefill.fullName = profile.fullName ?? "";
    prefill.phone = profile.phone ?? "";
    prefill.falLicenseNumber = licenseRow?.fal_license_number ?? "";
    prefill.isLicensedBroker = Boolean(
      licenseRow?.is_licensed_broker ?? profile.isLicensedBroker,
    );
    const existing = (profile as any).accountType;
    if (existing === "office" || existing === "company") {
      prefill.choice = "office";
    }
  }
  if (office) {
    prefill.choice = "office";
    prefill.officeName = office.name ?? "";
    prefill.directorName = office.directorName ?? "";
    prefill.city = office.city ?? "";
    prefill.address = office.address ?? "";
    prefill.phone = prefill.phone || office.phone || "";
  }
  if (banks.length > 0) {
    prefill.bankName = banks[0].bankName ?? "";
    prefill.bankHolder = banks[0].accountHolder ?? "";
    prefill.bankLast4 = banks[0].last4 ?? "";
  }
  // ربط صاحب شركة رؤية مباشرة بمكتبه عند أول دخول عبر Google:
  // يُملأ نوع "مكتب" واسم الشركة الرسمي تلقائيًا بدل تركه يكتبه يدويًا.
  if (isRoyaOfficeOwner(userEmail)) {
    prefill.choice = "office";
    if (!prefill.officeName) prefill.officeName = ROYA_OFFICE_NAME;
  }
  return prefill;
}

// ───────────────────────────────────────────────────────────────────
// مُشخِّص إكمال الإعداد — يسمح لـ _layout.tsx بمعرفة فورية
// عند اكتمال المستخدم لشاشة الإعداد، لمنع حلقة توجيه مزدوجة
// (account-setup → (tabs) → redirect إلى account-setup).
// ───────────────────────────────────────────────────────────────────
let _onSetupDone: (() => void) | null = null;

export function onAccountSetupCompleted(cb: () => void): () => void {
  _onSetupDone = cb;
  return () => {
    _onSetupDone = null;
  };
}

export function notifyAccountSetupCompleted(): void {
  _onSetupDone?.();
}
