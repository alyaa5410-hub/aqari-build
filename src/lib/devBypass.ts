/**
 * ─────────────────────────────────────────────────────────────────────────
 * 📛 وضع تجريبي — تجاوز المصادقة (لأغراض الفحص/التظاهر فقط). معطّل افتراضيًا.
 *
 * لا يمكن تفعيله في أي بناء إنتاجي: يتطلب شرطين معًا:
 *   1) NODE_ENV ≠ "production" (أي بناء dev/test فقط).
 *   2) EXPO_PUBLIC_DEV_BYPASS_AUTH === "true" صراحةً.
 * وهوية المستخدم التجريبي تُقرأ من EXPO_PUBLIC_DEV_USER_ID — لم تبقَ أي هوية
 * (مدير أو غيره) مكتوبة في الكود.
 *
 * عند تشغيله: يُعامل التطبيق الزائر كالمستخدم المحدد دون تسجيل دخول، وتُتجاوز
 * بوابات المصادقة في _layout. يعمل مع قاعدة Supabase الحقيقية (بيانات حيّة).
 *
 * ➜ للإرجاع الكامل: لا تضبط المتغيرات أعلاه (الافتراضي معطّل).
 * ─────────────────────────────────────────────────────────────────────────
 */
const IS_NON_PRODUCTION = process.env.NODE_ENV !== "production";

export const DEV_BYPASS_AUTH =
  IS_NON_PRODUCTION && process.env.EXPO_PUBLIC_DEV_BYPASS_AUTH === "true";

export const DEV_USER_ID = process.env.EXPO_PUBLIC_DEV_USER_ID ?? "";
