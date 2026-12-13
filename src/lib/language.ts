/**
 * language.ts
 * ----------------------------------------------------------------------------
 * حالة لغة الواجهة (عربي/إنجليز) — تُبنى كإصلاح لزر "English" في شاشة تسجيل
 * الدخول (app/auth/sign-in.tsx) الذي كان بلا onPress إطلاقًا (لا يفعل شيئًا
 * عند الضغط عليه). هذا الملف يوفّر تخزينًا فعليًا للتفضيل + hook بسيط.
 *
 * ملاحظة صريحة عن حدود هذا الإصلاح: لا يوجد في هذا التطبيق أي نظام ترجمة
 * (i18n) شامل — كل الشاشات الأخرى (~45 شاشة) نصوصها عربية مكتوبة مباشرة في
 * الكود (hard-coded)، وليست ملفات ترجمة. بناء نظام ترجمة كامل للتطبيق بأسره
 * مشروع منفصل أكبر بكثير من إصلاح زر واحد. لذلك هذا الإصلاح يُشغّل الزر
 * فعليًا (يحفظ التفضيل ويُترجم شاشة تسجيل الدخول نفسها بالكامل، اتجاهًا
 * ونصًا)، ويجعل التفضيل متاحًا لبقية التطبيق ليقرأه لاحقًا عند توسيع الدعم.
 */
import { useCallback, useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type AppLanguage = "ar" | "en";

export const LANGUAGE_KEY = "aqari_language";

export async function getStoredLanguage(): Promise<AppLanguage> {
  const value = await AsyncStorage.getItem(LANGUAGE_KEY);
  return value === "en" ? "en" : "ar";
}

export async function setStoredLanguage(lang: AppLanguage): Promise<void> {
  await AsyncStorage.setItem(LANGUAGE_KEY, lang);
}

/**
 * Hook بسيط: يقرأ التفضيل المحفوظ عند التركيب، ويوفّر دالة toggle تحفظ
 * وتُحدّث الحالة فورًا (بلا انتظار إعادة تشغيل، بخلاف I18nManager.forceRTL).
 *
 * ⚠️ حالة اللغة **مشتركة** على مستوى الوحدة (magazine) بين جميع مستدعي
 * الـ hook — كان التنفيذ السابق يُنشئ حالة مستقلة لكل استدعاء، فعند الضغط
 * على زر اللغة كان يتبدّل توجيه الشاشة (isArabic) لكن نصوص الترجمة
 * (useT→useAppLanguage) تبقى بالإنجليزية. هذا الإصلاح يضمن تبديل الكل معًا.
 */
type LangListener = (lang: AppLanguage) => void;

let langState: AppLanguage = "ar";
const langListeners = new Set<LangListener>();

export function getCurrentLanguage(): AppLanguage {
  return langState;
}

export function setLanguageGlobally(lang: AppLanguage): void {
  langState = lang;
  setStoredLanguage(lang).catch(() => {});
  langListeners.forEach((l) => l(langState));
}

export function useAppLanguage(): [AppLanguage, () => void] {
  const [lang, setLang] = useState<AppLanguage>(langState);

  useEffect(() => {
    langListeners.add(setLang);
    return () => {
      langListeners.delete(setLang);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getStoredLanguage().then((stored) => {
      if (cancelled) return;
      langState = stored;
      setLang(stored);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = useCallback(() => {
    setLanguageGlobally(langState === "ar" ? "en" : "ar");
  }, []);

  return [lang, toggle];
}

/**
 * اتجاه التخطيط الحالي: عربي = RTL (يمين)، إنجليزي = LTR (يسار).
 * كل مكوّن/شاشة تستخدمه لحساب textAlign / flexDirection معًا.
 */
export function useIsArabic(): boolean {
  const [lang] = useAppLanguage();
  return lang === "ar";
}
