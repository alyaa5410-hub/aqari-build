// بوابة بدء التشغيل: انتهاء مهلة التحقق لا يعني أن الحساب نشط.
// Fail-Closed — الحالة غير المؤكدة تبقى غير مؤكدة حتى يكتمل التحقق فعليًا.
export interface StartupVerificationState {
  authChecked: boolean;
  setupChecked: boolean;
  accountStatus: "active" | "suspended" | "banned" | null;
  exempt: boolean; // mock / dev bypass / witness / بلا إعداد Supabase
}

export function isStartupVerificationComplete(s: StartupVerificationState): boolean {
  if (s.exempt) return true;
  return s.authChecked && s.setupChecked && s.accountStatus !== null;
}

/** عند انتهاء المهلة: true = اعرض «تعذّر التحقق»، لا تفرض active أبدًا. */
export function shouldShowUnverifiedOnTimeout(s: StartupVerificationState): boolean {
  return !isStartupVerificationComplete(s);
}
