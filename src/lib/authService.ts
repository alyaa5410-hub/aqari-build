/**
 * authService.ts
 * ----------------------------------------------------------------------------
 * غلاف حول supabase.auth الحقيقي. لا يعمل بوضع mock إطلاقًا (المصادقة لا معنى
 * لها بدون خادم حقيقي) — الشاشات في app/auth/ تتحقق من isSupabaseConfigured
 * وتتخطى المصادقة كليًا في وضع mock، حفاظًا على قاعدة "يعمل التطبيق فورًا بلا
 * إعداد" (انظر dataService.ts).
 *
 * ملاحظة صراحة مهمة: هذا الملف يستدعي Supabase Auth API الحقيقي بأسماء
 * الدوال الصحيحة (signUp / signInWithPassword / signInWithOAuth / إلخ من
 * @supabase/supabase-js v2) — لكن لا يمكن اختباره فعليًا هنا بمعزل عن مشروع
 * Supabase حقيقي بمزوّدي OAuth مُفعَّلين (Google/Facebook/Apple تحتاج تسجيل
 * تطبيق OAuth من كل جهة وربط بيانات الاعتماد بلوحة تحكم Supabase). المنطق
 * البحت القابل للاختبار بمعزل عن الشبكة (التحقق من صحة النموذج) موجود في
 * signupForm.ts وتم اختباره فعلاً هناك.
 * ----------------------------------------------------------------------------
 */

import { supabase, isSupabaseConfigured } from "./supabaseClient";
import { unregisterPushToken } from "./pushNotifications";
import { getDataService, setSupabaseCurrentUserId } from "./dataService";
import { isRoyaOfficeOwner, ROYA_OFFICE_NAME } from "./featured";
import type { AccountType } from "./signupForm";
import { toPersistedAccountType } from "./signupForm";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import Constants from "expo-constants";
// ملاحظة: لا نستورد @react-native-google-signin استيرادًا ثابتًا لأنه مكوّن ناتف
// غير مضمّن في Expo Go، والاستيراد الثابت يفجّر TurboModuleRegistry.getEnforcing
// عند التحميل. نحمّله كسولًا عند الحاجة فقط؛ وإن لم يتوفر على الجوال نفشل
// بخطأ عربي واضح ولا نفتح متصفحًا أبدًا (قرار احمد).

export type OAuthProvider = "google";

/**
 * معرّف عميل الويب (Web client ID) لمشروع Google Cloud — نفس المعرّف المُهيّأ في
 * Supabase Auth (external_google_client_id). يُستخدم في تدفّق تسجيل الدخول الأصلي
 * على الجوال لعرض منتقي الحساب داخل التطبيق، وليس سرًّا (يُضمَّن في أي تطبيق
 * أندرويد). يمكن تجاوزه عبر متغيّر البيئة EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID.
 */
const GOOGLE_WEB_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ??
  "360757170576-8d3o6o1pj9hcoh72s3fvle1mvnrumab8.apps.googleusercontent.com";

export interface SignUpInput {
  fullName: string;
  email: string;
  password: string;
  accountType: AccountType;
  /** مطلوب فقط عند accountType === 'office' — انظر requiresOfficeName في signupForm.ts. */
  officeName?: string;
}

/**
 * مفتاح «تذكرني»: عند تسجيل الدخول مع persist=false يُحفظ رمز '0'، وفي كل
 * تشغيل جديد تفحص بوابة app/_layout.tsx القيمة فتسجّل الخروج تلقائيًا
 * (لا يبقى الحساب مفتوحًا على هذا الجهاز). الافتراضي persist=true (جلسة
 * دائمة — تُدار من Supabase عبر persistSession/refresh token).
 */
export const REMEMBER_KEY = "aqari_remember";

export async function setRememberMe(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(REMEMBER_KEY, enabled ? "1" : "0");
}

// --------------- Mock Auth (وضع تجريبي) ---------------
let mockUser: { id: string; email: string } | null = null;
let mockAuthListeners: ((userId: string | null) => void)[] = [];

function notifyMockAuth(userId: string | null) {
  mockAuthListeners.forEach((cb) => cb(userId));
}

function mockSignIn(email: string, _password: string) {
  mockUser = { id: `mock_${email.replace(/[^a-z0-9]/gi, "_")}`, email };
  setSupabaseCurrentUserId(mockUser.id);
  notifyMockAuth(mockUser.id);
}

function mockSignUp(input: SignUpInput) {
  mockUser = { id: `mock_${input.email.replace(/[^a-z0-9]/gi, "_")}`, email: input.email };
  setSupabaseCurrentUserId(mockUser.id);
  notifyMockAuth(mockUser.id);
  getDataService()
    .setAccountType(mockUser.id, toPersistedAccountType(input.accountType))
    .catch(() => {});
  if (input.accountType === "office" && input.officeName) {
    getDataService().createOffice({ ownerId: mockUser.id, name: input.officeName }).catch(() => {});
  }
}

function mockSignOut() {
  mockUser = null;
  setSupabaseCurrentUserId(null);
  notifyMockAuth(null);
}

/**
 * تسجيل حساب جديد بالبريد وكلمة المرور. عند النجاح: صف profiles يُنشأ تلقائيًا
 * عبر trigger على مستوى القاعدة (fn_handle_new_user في schema.sql) يقرأ
 * full_name من بيانات التسجيل — لا حاجة لإدراجه يدويًا من هنا، وهذا أكثر
 * موثوقية من إدراج جانب العميل (يعمل حتى لو أُغلق التطبيق فور إرسال الطلب).
 *
 * ملاحظة مهمة اكتُشفت أثناء المراجعة: إذا كان تأكيد البريد مفعّلاً في إعدادات
 * مشروع Supabase (الوضع الافتراضي)، تعيد signUp() مستخدمًا (data.user) بلا
 * أي جلسة نشطة (data.session = null) حتى يضغط المستخدم رابط التأكيد. محاولة
 * إنشاء صف offices في تلك اللحظة كانت تفشل حتمًا (RLS يتطلب auth.uid() نشطًا)
 * وتظهر كخطأ عام "تعذّر إنشاء الحساب" رغم أن التسجيل نفسه نجح فعليًا — مربك
 * ومضلِّل. الحل: لا نحاول إنشاء المكتب إلا إن وُجدت جلسة فورية؛ وإلا نحفظ اسم
 * المكتب محليًا (AsyncStorage) ونُنشئه تلقائيًا لاحقًا أول مرة تُفتح فيها جلسة
 * حقيقية لهذا المستخدم (claimPendingOffice، يُستدعى من onAuthStateChange).
 */
export async function signUpWithEmail(input: SignUpInput) {
  if (!isSupabaseConfigured) {
    mockSignUp(input);
    return { user: mockUser, session: { user: mockUser }, needsEmailConfirmation: false };
  }

  const { data, error } = await supabase.auth.signUp({
    email: input.email.trim(),
    password: input.password,
    options: {
      // يقرأها fn_handle_new_user: full_name + account_type (نوع الحساب يُحفظ
      // تلقائيًا من اختيار شاشة التسجيل بدل البقاء "فرد" افتراضيًا).
      data: {
        full_name: input.fullName.trim(),
        account_type: toPersistedAccountType(input.accountType),
      },
    },
  });
  if (error) throw error;

  // حالة حرجة اكتُشفت أثناء اختبار حقيقي: عندما يكون البريد مسجَّلًا مسبقًا
  // وحسابه مؤكد (مثال: أنشأه المدير عبر اللوحة، أو دخل عبر Google)، تعيد
  // GoTrue مستخدمًا *وهميًا* (data.user موجود لكن identities = []) بدل إنشاء
  // حساب جديد أو رفض صريح — فتظن الشاشة أن التسجيل نجح وتنتظر بريدًا لن
  // يصل أبدًا. نبني خطأً واضحًا في الكود بدل المضلِّل الصامت.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    const err = new Error("email_exists") as Error & { code?: string };
    err.code = "EMAIL_EXISTS";
    throw err;
  }

  const userId = data.user?.id;
  const wantsOffice = Boolean(userId && input.accountType === "office" && input.officeName?.trim());

  if (wantsOffice && userId) {
    if (data.session) {
      // جلسة فورية متاحة (تأكيد البريد معطَّل في إعدادات المشروع) — ننشئ
      // المكتب مباشرة، كما في السلوك الأصلي.
      await getDataService().createOffice({ ownerId: userId, name: input.officeName!.trim() });
    } else {
      // لا جلسة بعد — نحفظ الاسم محليًا لإنشائه تلقائيًا بعد تأكيد البريد
      // وأول تسجيل دخول حقيقي، بدل محاولة كتابة سترفضها RLS حتمًا الآن.
      await AsyncStorage.setItem(`pending_office:${userId}`, input.officeName!.trim());
    }
  }

  return { ...data, needsEmailConfirmation: !data.session };
}

/**
 * يُستدعى تلقائيًا من onAuthStateChange عند كل جلسة حقيقية جديدة. لو كان
 * هناك اسم مكتب محفوظ محليًا من تسجيل سابق لم يكتمل (بانتظار تأكيد البريد)
 * ولا يملك هذا المستخدم مكتبًا بعد، يُنشئه الآن ويمسح القيمة المحفوظة.
 */
async function claimPendingOffice(userId: string): Promise<void> {
  const key = `pending_office:${userId}`;
  const pendingName = await AsyncStorage.getItem(key);
  if (!pendingName) return;

  const svc = getDataService();
  const existing = await svc.getOfficeByOwner(userId);
  if (!existing) {
    await svc.createOffice({ ownerId: userId, name: pendingName });
  }
  await AsyncStorage.removeItem(key);
}

/**
 * الفتح التلقائي لمكتب "شركة رؤية" عند أول دخول لصاحبها — بلا كلمة سر ولا
 * تسجيل منفصل: مصادقة Google (أو أي دخول) بالبريد المؤسسي هي المفتاح. ما أن
 * يدخل الحسابُ المطابق (انظر featured.ts ROYA_OFFICE_EMAIL) ولم يملك مكتبًا بعد،
 * يُنشأ المكتب فورًا باسمه الرسمي — والمشغِّل الخادمي trg_zz_institutional_premium
 * (institutional_premium.sql) يفرض عليه التميز تلقائيًا، فيظهر "مميزًا" للجميع
 * من لحظة الإنشاء. تبقى الطلبات (منشأة/سجل تجاري/بطاقة ضريبية) ضمن صفحة
 * "حسابي" لتكتمل من صاحبها لاحقًا كأي مكتب آخر.
 */
async function claimRoyaOffice(user: { id: string; email?: string | null }): Promise<void> {
  if (!user.email || !isRoyaOfficeOwner(user.email)) return;
  const svc = getDataService();
  const existing = await svc.getOfficeByOwner(user.id);
  if (existing) return;
  await svc.createOffice({ ownerId: user.id, name: ROYA_OFFICE_NAME });
}

export async function signInWithEmail(email: string, password: string, remember = true) {
  if (!isSupabaseConfigured) {
    mockSignIn(email, password);
    return { user: mockUser, session: { user: mockUser } };
  }

  await setRememberMe(remember);
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  return data;
}

/**
 * إرسال رابط استعادة كلمة المرور إلى البريد. رابط العودة:
 *  - الويب: <origin>/auth/reset-password — تُلتقط الجلسة (recovery) تلقائيًا
 *    هناك عبر detectSessionInUrl ثم تُفتح شاشة كلمة المرور الجديدة.
 *  - الجوال: رابط عميق aqari://auth/reset-password — يلتقطها expo-router ثم
 *    تفتح الشاشة وتستخرج التوكن عبر Linking+setSession.
 */
export async function sendPasswordResetEmail(email: string) {
  if (!isSupabaseConfigured) return; // وضع mock: بلا خادم ولا بريد.
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: buildAuthRedirectUrl("auth/reset-password"),
  });
  if (error) throw error;
}

/**
 * إرسال رمز تحقق (OTP) مكوّن من 6 أرقام إلى البريد عبر تدفّق Magic Link في
 * Supabase (signInWithOtp + shouldCreateUser: false). يُرسَل للمستخدم الحالي
 * الذي أنشأ حسابه للتو (لا ينشئ مستخدمًا جديدًا) — ويرسل البريد في رسالته
 * رمزًا رقميًا إلى جانب الرابط، فيدخل المستخدم الرمز يدويًا في شاشة
 * /auth/verify-otp بدل الاكتفاء بضغطة الرابط فقط.
 */
export async function sendEmailOtp(email: string) {
  if (!isSupabaseConfigured) return;
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim(),
    options: { shouldCreateUser: false },
  });
  if (error) throw error;
}

/**
 * التحقق من رمز OTP المُدخل (نوع email) — على النجاح تُثبَّت جلسة نشطة تؤكد
 * البريد تلقائيًا وتنقل المستخدم للتطبيق عبر بوابة app/_layout.tsx.
 */
export async function verifyEmailOtp(email: string, code: string) {
  if (!isSupabaseConfigured) return;
  const { data, error } = await supabase.auth.verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: "email",
  });
  if (error) throw error;
  return data;
}

/**
 * تعيين كلمة مرور جديدة: تُستدعى بعد استعادة جلسة recovery (شاشة
 * reset-password) — على الويب عبر التدفّق التلقائي، وعلى الجوال عبر setSession.
 */
export async function updatePassword(newPassword: string) {
  if (!isSupabaseConfigured) return;
  const { data, error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
  return data;
}

/**
 * حذف الحساب نهائيًا: RPC خادمي SECURITY DEFINER (fn_delete_account في
 * supabase/functions/delete_account.sql) يحذف auth.users فينتج عنه حذف كل
 * بيانات المستخدم (profiles → listings/offices/deals/… عبر cascade)، ثم
 * نُنهي الجلسة محليًا بلا باقيات.
 */
export async function deleteAccount() {
  if (!isSupabaseConfigured) {
    mockSignOut();
    return;
  }
  const { error } = await supabase.rpc("fn_delete_account");
  if (error) throw error;
  try {
    await supabase.auth.signOut({ scope: "local" });
  } finally {
    // حذف الحساب هو الموضع الوحيد الذي يقطع صلاحية التطبيق لدى Google نهائيًا.
    await signOutGoogleNative({ revoke: true });
  }
}

/**
 * يفتح تدفّق OAuth للمزوّد المحدَّد (Google فقط حاليًا).
 *
 * قرار احمد الحاسم: على الجوال (Android/iOS) منتقي حساب Google داخل
 * التطبيق فقط عبر SDK الأصلي — لا يفتح المتصفح أبدًا، لا بعد اختيار
 * الحساب ولا عند غياب المكوّن الأصلي (Expo Go أو فشل تحميل المكتبة)؛
 * عند الغياب أو الفشل خطأ عربي واضح بدلًا عنه. على الويب يبقى مسار
 * إعادة التوجيه الطبيعي في المتصفح كما هو، ويلتقط detectSessionInUrl
 * في supabaseClient.ts الجلسة عند العودة.
 */
export async function signInWithOAuth(provider: OAuthProvider, remember = true) {
  // في وضع mock (Supabase غير مضبوط) نُظهر رسالة واضحة بدل خطأ تقني.
  if (!isSupabaseConfigured) {
    throw new Error("تسجيل الدخول عبر جوجل/فيسبوك/آبل يتطلب اتصال Supabase حقيقي، وهو غير مفعّل حاليًا.");
  }
  await setRememberMe(remember);

  if (provider === "google" && Platform.OS !== "web") {
    // الجوال: أصلي فقط. غياب المكوّن الناتف = خطأ واضح، لا متصفح.
    if (!isGoogleSigninAvailable()) {
      console.warn("[auth] native Google sign-in unavailable; browser fallback disabled");
      throw new Error(
        "تسجيل الدخول بجوجل داخل التطبيق غير متاح في هذا البناء. حدّث التطبيق إلى أحدث نسخة أو سجّل الدخول بالبريد وكلمة المرور."
      );
    }
    // تدفّق أصلي: signInWithGoogleNative يمسح الجلسة المحلية أولًا فيُظهر
    // منتقي الحساب، ولا يمسّ جلسة Supabase الحالية إن ألغى المستخدم الاختيار.
    try {
      return await signInWithGoogleNative();
    } catch (e) {
      // ممنوع فتح المتصفح بعد ظهور المنتقي واختيار الحساب — الارتداد
      // الصامت السابق كان يبتلع خطأ الإعداد (مثل DEVELOPER_ERROR لغياب
      // تسجيل Android OAuth للحزمة+البصمة) ثم يفتح المتصفح، فيرى
      // المستخدم دخولين. نفشل بصوت واضح مع رمز الخطأ للتشخيص.
      const code = (e as { code?: string | number })?.code;
      console.warn("[auth] native Google sign-in failed; browser fallback disabled", e);
      throw new Error(
        "تعذّر إكمال تسجيل الدخول بجوجل داخل التطبيق. حاول مرة أخرى." +
          (code !== undefined ? ` (رمز الخطأ: ${code})` : ""),
      );
    }
  }

  // الويب فقط: إعادة توجيه طبيعية في المتصفح.
  const redirectTo = buildOAuthRedirectUrl();
  const googleAccountPickerParams =
    provider === "google"
      ? { prompt: "select_account", include_granted_scopes: "true" }
      : undefined;

  if (Platform.OS === "web") {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo, queryParams: googleAccountPickerParams },
    });
    if (error) throw error;
    return data;
  }

  // دفاع أخير: أي مسار جوال غير أصلي مرفوض — لا متصفح على الجوال أبدًا.
  throw new Error(
    "تسجيل الدخول بجوجل داخل التطبيق غير متاح في هذا البناء. حدّث التطبيق إلى أحدث نسخة أو سجّل الدخول بالبريد وكلمة المرور."
  );
}

/**
 * هل المكوّن الناتف لـ Google Sign-In متاح في هذا البناء؟
 * داخل Expo Go (`executionEnvironment === 'storeClient'`) لا يكون معرّف الناتف
 * (RNGoogleSignin) مضمّنًا مطلقًا، فنمنع لمس المكتبة إطلاقًا. وفي البناء
 * المستقل/الموزع نحاول تحميله كسولًا ونعود false عند أي فشل. لا نستطيع الاعتماد
 * على try/catch فقط هنا لأن Metro/Expo يعيد صياغة `require` عبر inlineRequires
 * فيرفع الخطأ خارج نطاق الالتقاط.
 */
function isGoogleSigninAvailable(): boolean {
  if (Constants.executionEnvironment === "storeClient") {
    return false;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("@react-native-google-signin/google-signin");
    return true;
  } catch {
    return false;
  }
}

/**
 * يمسح جلسة Google المحلية فقط (بلا إبطال جلسة Supabase). يكفي لفرض ظهور
 * منتقي الحساب مع prompt=select_account، ويحافظ على الموافقات الممنوحة سابقًا
 * حتى لا يرى المستخدم شاشة صلاحيات كاملة عند كل تبديل حساب.
 * `revoke: true` مخصّص لحذف الحساب حيث نريد قطع صلاحية التطبيق نهائيًا.
 */
async function signOutGoogleNative(opts: { revoke?: boolean } = {}): Promise<void> {
  if (Platform.OS === "web" || !isGoogleSigninAvailable()) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { GoogleSignin } = require("@react-native-google-signin/google-signin") as {
      GoogleSignin: {
        configure(options: { webClientId: string; offlineAccess: boolean }): void;
        signOut(): Promise<void>;
        revokeAccess?: () => Promise<void>;
      };
    };
    GoogleSignin.configure({
      webClientId: GOOGLE_WEB_CLIENT_ID,
      offlineAccess: false,
    });
    try {
      await GoogleSignin.signOut();
    } catch {}
    if (opts.revoke && typeof GoogleSignin.revokeAccess === "function") {
      try {
        await GoogleSignin.revokeAccess();
      } catch {}
    }
  } catch {}
}

/**
 * تسجيل الدخول بجوجل عبر SDK الأصلي (Google Sign-In) على الجوال: يعرض منتقي
 * الحساب كنافذة سفلية (Bottom Sheet) داخل التطبيق دون فتح المتصفح، ثم نبادل
 * رمز الهوية (idToken) بجلسة Supabase عبر signInWithIdToken.
 *
 * متطلبات إعداد خارجية لازم تتحقق مرة واحدة في Google Cloud Console (نفس مشروع
 * معرّف عميل الويب أدناه)، وإلا ظهر خطأ DEVELOPER_ERROR (رمز 10):
 *   - OAuth client من نوع Android باسم الحزمة com.aqari.app وبصمة SHA-1 الخاصة
 *     بمفتاح توقيع البناء نفسه (زوج الحزمة+البصمة معًا). بصمة مفتاح احمد الأصلي
 *     f90a8a13… مسجلة مع الحزمة القديمة sa.aqari.app فقط، ولا تعمل مع com.
 *     لبناء المعاينة debug البصمة: 5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25
 *     وللإنتاج عميل إضافي لكل بصمة (EAS ثم Play App Signing).
 *   - أن يكون GOOGLE_WEB_CLIENT_ID هو نفسه المُسجَّل في مزوّد Google بـSupabase.
 */
async function signInWithGoogleNative() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { GoogleSignin } = require("@react-native-google-signin/google-signin") as {
      GoogleSignin: {
        configure(options: { webClientId: string; offlineAccess: boolean }): void;
        hasPlayServices(options: { showPlayServicesUpdateDialog: boolean }): Promise<void>;
        signIn(): Promise<{ type?: string; data?: { idToken?: string } }>;
        signOut(): Promise<void>;
        revokeAccess?: () => Promise<void>;
      };
    };

    GoogleSignin.configure({
      webClientId: GOOGLE_WEB_CLIENT_ID,
      offlineAccess: false,
    });

    try {
      await GoogleSignin.signOut();
    } catch {}

    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

    const response = await GoogleSignin.signIn();
    if (response.type === "cancelled") return null;

    const idToken = response.data?.idToken;
    if (!idToken) {
      throw new Error("تعذّر الحصول على رمز جوجل، حاول مرة أخرى.");
    }

    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: "google",
      token: idToken,
    });
    if (error) throw error;
    return data;
  } catch (e) {
    // إلغاء المستخدم للنافذة ليس خطأً يستحق تنبيهًا.
    const code = (e as { code?: string })?.code;
    if (code === "SIGN_IN_CANCELLED" || code === "12501") return null;
    throw e;
  }
}

/**
 * رابط العودة داخل التطبيق بعد مصادقة المزوّد / رسائل البريد:
 *  - الويب: يجب أن يكون HTTPS/HTTP URLًا حقيقيًا يُسجَّل أيضًا في قائمة
 *    "Redirect URLs" داخل Supabase Auth (مثال: http://localhost:8082/auth/callback).
 *  - الجوال: رابط عميق إلى scheme التطبيق (aqari://auth-callback أو
 *    aqari://auth/reset-password) المُثبَّت في app.json — يُلتقط عبر expo-router.
 */
function buildAuthRedirectUrl(path: string): string {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    return `${window.location.origin}/${path}`;
  }
  return `aqari://${path}`;
}

function buildOAuthRedirectUrl(): string {
  return buildAuthRedirectUrl("auth/callback");
}

export async function signOut() {
  if (!isSupabaseConfigured) {
    mockSignOut();
    return;
  }

  // حذف رمز Push لهذا الجهاز قبل إنهاء الجلسة (RLS تحتاج الجلسة قائمة) —
  // لا يرمي أبدًا ولا يمنع الخروج إن فشل.
  await unregisterPushToken();
  // محلي فقط: تسجيل الخروج من هذا الجهاز لا يطرد المستخدم من أجهزته الأخرى
  // (كان scope:"global" يُبطل كل جلساته، بما فيها تدفّق «تذكّرني» عند الإقلاع).
  const { error } = await supabase.auth.signOut({ scope: "local" });
  // تنظيف جلسة Google المحلية يتم دائمًا حتى لو فشل طلب Supabase.
  await signOutGoogleNative();
  if (error) throw error;
}

export async function getCurrentSession() {
  if (!isSupabaseConfigured) {
    return mockUser ? { user: mockUser } : null;
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

/**
 * يشترك في تغيّرات حالة الجلسة (دخول/خروج/تحديث توكن) — يُستخدم في
 * app/_layout.tsx لتوجيه المستخدم تلقائيًا لشاشة الدخول أو للتطبيق الرئيسي،
 * ولتحديث currentUserId في dataService عبر setSupabaseCurrentUserId.
 */
export function onAuthStateChange(callback: (userId: string | null) => void) {
  if (!isSupabaseConfigured) {
    mockAuthListeners.push(callback);
    return () => {
      mockAuthListeners = mockAuthListeners.filter((cb) => cb !== callback);
    };
  }

  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    const userId = session?.user?.id ?? null;
    setSupabaseCurrentUserId(userId, Boolean(session?.user?.is_anonymous)); // المجهول ليس مسجلًا (قرار المجلس) حتى تقرأه dataService بشكل صحيح لأي عملية لاحقة
    if (userId) claimPendingOffice(userId).catch(() => {});
    if (session?.user) claimRoyaOffice(session.user).catch(() => {});
    if (session?.user?.email) getDataService().syncProfileEmail(session.user.email).catch(() => {});
    callback(userId);
  });
  return () => data.subscription.unsubscribe();
}
