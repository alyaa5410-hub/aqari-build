/**
 * accountSetupGate.ts
 * ----------------------------------------------------------------------------
 * قرار بوابة إكمال البيانات (بطاقة بيانات المكتب / المالك) — منطق نقي قابل
 * للاختبار، بلا أي اعتماد على الشاشات أو الشبكة.
 *
 * العطل الذي يصلحه (اكتُشف في اختبار الأزرار 2026-12-25): المستخدم المؤكد
 * الذي يسجل دخوله على جهاز جديد (بلا كاش محلي) كان يُحوَّل إلى بطاقة إكمال
 * البيانات قبل وصول جواب قاعدة البيانات، ثم يعلق هناك ولا يرجع للرئيسية.
 *
 * القواعد:
 *  - «لم يصل الجواب بعد» (loading) ليست «ناقصًا»: لا تحويل أبدًا أثناء التحميل.
 *  - الخطأ أو الفراغ (unknown) ليسا نقصًا: لا بطاقة بسببهما.
 *  - النقص لا يثبت إلا بصف ملف موجود فعلًا وتأكيده غير صحيح (incomplete).
 *  - المكتمل يخرج من البطاقة إلى الرئيسية استبدالًا إن وجد نفسه عليها.
 *  - جواب مستخدم سابق لا يقرر مسار المستخدم الحالي.
 * ----------------------------------------------------------------------------
 */

export type AccountSetupStatus = "loading" | "complete" | "incomplete" | "unknown";

/** تصنيف جواب قاعدة البيانات: الخطأ والفراغ «غير مؤكد» لا «ناقص». */
export function classifyAccountSetupRow(
  data: { account_type_confirmed?: boolean | null } | null | undefined,
  error: unknown,
): Exclude<AccountSetupStatus, "loading"> {
  if (error || !data) return "unknown";
  return data.account_type_confirmed === true ? "complete" : "incomplete";
}

export interface AccountSetupGateInput {
  hasSession: boolean;
  status: AccountSetupStatus;
  /** المستخدم الذي تخصه الحالة الحالية. */
  statusUserId: string | null;
  /** المستخدم المسجل دخوله الآن. */
  currentUserId: string | null;
  inPreAuthGroup: boolean;
  onAccountSetupScreen: boolean;
  onRecoveryScreen: boolean;
  onWitnessRoute: boolean;
}

/**
 * الوجهة التي تفرضها البوابة الآن، أو null = لا تحويل (انتظار أو لا شأن لها).
 * التحويل استبدال (replace) في الشاشة المستدعية حتى لا تعيد البطاقة بزر الرجوع.
 */
export function resolveAccountSetupRoute(
  input: AccountSetupGateInput,
): "/account-setup" | "/(tabs)" | null {
  if (!input.hasSession || input.onWitnessRoute || input.onRecoveryScreen) return null;
  // جواب لم يصل بعد، أو يخص مستخدمًا آخر: ننتظر، ولا نحوّل أحدًا للبطاقة.
  if (input.status === "loading") return null;
  // حالة تخص مستخدمًا آخر لا تقرر مسار الحالي (وضع mock بلا مستخدم مستثنى).
  if (input.statusUserId !== input.currentUserId) return null;
  if (input.status === "incomplete") {
    return input.onAccountSetupScreen ? null : "/account-setup";
  }
  // complete أو unknown (خطأ/فراغ): لا بطاقة؛ ومن البطاقة أو شاشات ما قبل
  // الدخول إلى الرئيسية مباشرة — هذا هو مخرج من علق على البطاقة.
  return input.inPreAuthGroup || input.onAccountSetupScreen ? "/(tabs)" : null;
}
