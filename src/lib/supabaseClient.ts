import "react-native-url-polyfill/auto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { createClient } from "@supabase/supabase-js";

const supabaseUrlValue = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const isSupabaseConfigured = Boolean(supabaseUrlValue && supabaseAnonKey);

/** عنوان منصة Supabase (بدون slash زائدة) — يُستخدم لبناء روابط الدوال
 *  (مثل render-doc) في وضع Supabase الحقيقي. */
export const supabaseUrl = supabaseUrlValue;

/**
 * لن يعمل هذا العميل فعليًا حتى تضبط EXPO_PUBLIC_SUPABASE_URL و
 * EXPO_PUBLIC_SUPABASE_ANON_KEY في ملف .env (انظر .env.example).
 * غيابهما لا يعني وضع "mock" تلقائيًا: القرار Fail-Closed في
 * src/lib/appConfig.ts (mock للتطوير بعلم صريح فقط، وخطأ إعداد في الإنتاج).
 */
export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        // على الويب يجب أن يقرأ العميل التوكن من رابط العودة (مسار
        // /auth/callback). على الجوال تُعالَج العودة عبر الرابط العميق ولا
        // يوجد location في البيئة النيويتف لقراءته — لذلك نفعّله للويب فقط.
        detectSessionInUrl: Platform.OS === "web",
      },
    })
  : (null as unknown as ReturnType<typeof createClient>);
