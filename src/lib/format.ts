/**
 * format.ts
 * تنسيق موحّد للعملة عبر كل الشاشات. المبلغ يُحفظ ويُعرض دائمًا بعملته المختارة
 * (`listing.currency` / `deals.currency`)؛ لا يُحوّل التطبيق بين العملات ولا
 * يخمّن عملة عند غيابها — الافتراضي USD هو للتوافق الخلفي فقط. الشاشات التي
 * تعرف عملة السجل يجب أن تمرّرها صراحةً.
 *
 * رموز العملات الدولية (USD/SAR/EUR/…) ثابتة ولا تُترجم؛ الذي يتغير مع اللغة
 * هو اسم العملة المكتوب واتجاه/تنسيق الأرقام، وفق سياسة واحدة هنا في الملف
 * حتى لا يتسرّب اسم عملة مكتوب بلغة واحدة في واجهة بلغة أخرى.
 */

import type { Currency } from "./types";
import type { AppLanguage } from "./language";

/** رمز العملة المختصر المعروض بجوار المبلغ — لا يتغير مع اللغة. */
export const CURRENCY_LABEL: Record<Currency, string> = {
  USD: "$",
  SDG: "ج.س",
  EGP: "ج.م",
  SAR: "ر.س",
  QAR: "ر.ق",
  GBP: "£",
  EUR: "€",
};

/**
 * اسم العملة الكامل بالعربية. يُستخدم في العقود والإشعارات والتفاصيل التي
 * مرجعها لغة واحدة (العربية هي لغة المستندات النظامية في التطبيق).
 * للواجهة المتعددة اللغات استخدم currencyFullName(code, lang) أدناه.
 */
export const CURRENCY_FULL_NAME: Record<Currency, string> = {
  USD: "دولار أمريكي",
  SDG: "جنيه سوداني",
  EGP: "جنيه مصري",
  SAR: "ريال سعودي",
  QAR: "ريال قطري",
  GBP: "جنيه إسترليني",
  EUR: "يورو",
};

/** اسم العملة الكامل بالإنجليزية — يُستخدم لواجهة اللغة الإنجليزية. */
export const CURRENCY_FULL_NAME_EN: Record<Currency, string> = {
  USD: "US Dollar",
  SDG: "Sudanese Pound",
  EGP: "Egyptian Pound",
  SAR: "Saudi Riyal",
  QAR: "Qatari Riyal",
  GBP: "British Pound",
  EUR: "Euro",
};

/** اسم العملة الكامل بلغة الواجهة الحالية. رمز العملة الدولي يظل ثابتًا. */
export function currencyFullName(currency: Currency, lang: AppLanguage = "ar"): string {
  const table = lang === "en" ? CURRENCY_FULL_NAME_EN : CURRENCY_FULL_NAME;
  return table[currency] ?? CURRENCY_FULL_NAME[currency];
}

/**
 * تنسيق المبلغ والعملة معًا: الرمز المختصر (لا يتغير) + اسم العملة الكامل
 * بلغة الواجهة. مثال عربي: 250,000 ر.س (ريال سعودي) — إنجليزي:
 * 250,000 SAR (Saudi Riyal).
 */
export function formatPriceFull(
  amount: number,
  currency: Currency,
  lang: AppLanguage = "ar"
): string {
  return `${formatPrice(amount, currency)} (${currencyFullName(currency, lang)})`;
}

/** تنسيق الأرقام حسب لغة الواجهة: العربيّة والإنجليزية تستخدمان فواصل الآلاف
 *  القياسية — الأرقام نفسها لا تُترجم في هذا التطبيق. */
export const NUMBER_LOCALE: Record<AppLanguage, string> = {
  ar: "en-US",
  en: "en-US",
};

/** تنسيق رقم بفاصل آلاف حسب لغة الواجهة. */
export function formatNumber(value: number, lang: AppLanguage = "ar"): string {
  return value.toLocaleString(NUMBER_LOCALE[lang]);
}

export function formatPrice(amount: number, currency: Currency = "USD"): string {
  const formatted = amount.toLocaleString("en-US");
  return `${formatted} ${CURRENCY_LABEL[currency]}`;
}

export const CURRENCIES: readonly Currency[] = ["USD", "SDG", "EGP", "SAR", "QAR", "GBP", "EUR"];

/** تاريخ ميلادي دائمًا بلغة الواجهة — ar-SA وحدها تعطي هجريًا في Intl. */
export function formatDate(iso: string, lang: AppLanguage = "ar"): string {
  return new Date(iso).toLocaleDateString(lang === "ar" ? "ar-SD-u-ca-gregory" : "en-GB");
}
export function formatDateTime(iso: string, lang: AppLanguage = "ar"): string {
  return new Date(iso).toLocaleString(lang === "ar" ? "ar-SD-u-ca-gregory" : "en-GB");
}

/** عدد النتائج بصياغة عربية سليمة: نتيجة/نتيجتان/نتائج/نتيجة. */
export function formatResultsCount(count: number, lang: AppLanguage = "ar"): string {
  if (lang === "en") return count === 1 ? "1 result" : `${count.toLocaleString("en-US")} results`;
  if (count === 0) return "لا نتائج";
  if (count === 1) return "نتيجة واحدة";
  if (count === 2) return "نتيجتان";
  if (count >= 3 && count <= 10) return `${count} نتائج`;
  return `${count.toLocaleString("en-US")} نتيجة`;
}
