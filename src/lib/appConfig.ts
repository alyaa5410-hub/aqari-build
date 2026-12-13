/**
 * appConfig.ts — قرار وضع البيانات (Fail-Closed).
 *
 * القاعدة: لا يعمل التطبيق ببيانات وهمية (Mock) بصمت أبدًا.
 *   1) Supabase مضبوط (URL + anon key)        → "supabase" (الوضع الحقيقي).
 *   2) غير مضبوط + بيئة اختبار وحدات (test)   → "mock" (اختبارات Jest فقط،
 *      ليست بناءً يُسلَّم لمستخدم).
 *   3) غير مضبوط + تطوير + علم صريح
 *      EXPO_PUBLIC_ALLOW_MOCK_DATA="true"     → "mock" (تطوير مقصود).
 *   4) غير ذلك — وخصوصًا أي بناء إنتاجي
 *      (NODE_ENV="production") بلا إعداد      → "config-error": شاشة خطأ
 *      إعداد واضحة وإيقاف، بدل بيانات وهمية تبدو حقيقية وتخطّي مصادقة.
 *
 * العلم الصريح لا يعمل في الإنتاج إطلاقًا حتى لو ضُبط خطأً في أسرار البناء.
 * منطق نقي بلا أي اعتماد على React Native حتى يُختبر بالوحدات مباشرة.
 */

export type DataMode = "supabase" | "mock" | "config-error";

export interface DataModeEnv {
  nodeEnv: string | undefined;
  supabaseConfigured: boolean;
  allowMockData: string | undefined;
}

export function resolveDataMode(env: DataModeEnv): DataMode {
  if (env.supabaseConfigured) return "supabase";
  if (env.nodeEnv === "production") return "config-error";
  if (env.nodeEnv === "test") return "mock";
  if (env.allowMockData === "true") return "mock";
  return "config-error";
}

/** وضع البيانات الحالي لهذا البناء. */
export const DATA_MODE: DataMode = resolveDataMode({
  nodeEnv: process.env.NODE_ENV,
  supabaseConfigured: Boolean(
    process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
  ),
  allowMockData: process.env.EXPO_PUBLIC_ALLOW_MOCK_DATA,
});

export const IS_MOCK_MODE = DATA_MODE === "mock";
export const IS_CONFIG_ERROR = DATA_MODE === "config-error";

export const CONFIG_ERROR_MESSAGE =
  "app_config_error: Supabase is not configured for this build " +
  "(EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY missing). " +
  "Refusing to run with mock data. For local development only, set " +
  "EXPO_PUBLIC_ALLOW_MOCK_DATA=true explicitly.";
