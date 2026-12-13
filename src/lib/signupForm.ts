/**
 * signupForm.ts
 * ----------------------------------------------------------------------------
 * منطق التحقق من نموذج إنشاء الحساب — بيور ومُختبر، بمعزل تام عن أي استدعاء
 * شبكة فعلي (Supabase Auth). يقرر: هل البيانات المُدخلة كافية للمتابعة؟ وهل
 * حقل اسم المكتب مطلوب (فقط عند اختيار "مكتب أو شركة عقارية")؟
 * ----------------------------------------------------------------------------
 */

export type AccountType = "individual" | "office" | "seeker" | "lawyer";

/** القيم التي يقبلها العمود خادميًّا (check constraint: individual/office/company). */
export type PersistedAccountType = "individual" | "office" | "company";

export interface SignupFormInput {
  accountType: AccountType | null;
  fullName: string;
  email: string;
  password: string;
  officeName: string;
}

export interface SignupFormErrors {
  accountType?: string;
  fullName?: string;
  email?: string;
  password?: string;
  officeName?: string;
}

export interface SignupFormValidation {
  valid: boolean;
  errors: SignupFormErrors;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

/** هل نوع الحساب يتطلّب حقل اسم المكتب/الشركة؟ منطق مستقل يُعاد استخدامه في الواجهة أيضًا. */
export function requiresOfficeName(accountType: AccountType | null): boolean {
  return accountType === "office";
}

/**
 * هل نوع الحساب "مستفيد" (تصل إليه أموال) فيجب تسجيل حسابه البنكي منذ الإعداد؟
 * المالك الفردي/المكتب/المحامي يستقبلون عربونًا أو ثمنًا أو أتعابًا؛ "باحث"
 * مشترٍ فقط ولا يستقبل مالًا، فلا يُلزَم بحساب بنكي.
 */
export function requiresBankAccount(accountType: AccountType | null): boolean {
  return accountType === "individual" || accountType === "office" || accountType === "lawyer";
}

export interface BankAccountInput {
  account: string;
  bankName: string;
  holder: string;
  iban?: string;
}

export interface BankAccountValidation {
  valid: boolean;
  error?: string;
}

/**
 * تحقّق حقول الحساب البنكي — يجب ملؤها كاملة (رقم الحساب + البنك + صاحب
 * الحساب) لتصل الأموال للمستفيد. IBAN اختياري.
 */
export function validateBankAccount(input: BankAccountInput): BankAccountValidation {
  if (!input.account.trim()) return { valid: false, error: "bankAccountRequired" };
  if (!input.bankName.trim()) return { valid: false, error: "bankNameRequired" };
  if (!input.holder.trim()) return { valid: false, error: "bankHolderRequired" };
  return { valid: true };
}

/**
 * خريطة نوع الحساب المُخزَّن خادميًّا: القاعدة لا تحفظ "باحث" ولا "محامٍ"
 * (يقبل العمود individual/office/company فقط) — فتُربطان بـ"فرد". حساب
 * المحامي بنكيًا/ماليًا هو أصلًا حسابه الشخصي (bank_accounts.owner_id) بمعزل
 * تام عن أي مكتب عقاري، فلا حاجة لقيمة عمود منفصلة؛ الفارق الفعلي هو مسار
 * التسجيل نفسه (لا يمر بشاشة "مكتب") ثم توجيهه لطلب توثيق محامٍ مباشرة —
 * انظر sign-up.tsx و verify-otp.tsx.
 */
export function toPersistedAccountType(accountType: AccountType): PersistedAccountType {
  return accountType === "office" ? "office" : "individual";
}

export function validateSignupForm(input: SignupFormInput): SignupFormValidation {
  const errors: SignupFormErrors = {};

  if (!input.accountType) {
    errors.accountType = "اختر نوع الحساب للمتابعة";
  }

  if (!input.fullName.trim()) {
    errors.fullName = "أدخل الاسم الكامل";
  }

  if (!input.email.trim()) {
    errors.email = "أدخل البريد الإلكتروني";
  } else if (!EMAIL_REGEX.test(input.email.trim())) {
    errors.email = "صيغة البريد الإلكتروني غير صحيحة";
  }

  if (!input.password) {
    errors.password = "أدخل كلمة المرور";
  } else if (input.password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`;
  }

  if (requiresOfficeName(input.accountType) && !input.officeName.trim()) {
    errors.officeName = "أدخل اسم المكتب أو الشركة";
  }

  return { valid: Object.keys(errors).length === 0, errors };
}
