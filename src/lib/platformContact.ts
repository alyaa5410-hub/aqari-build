/**
 * platformContact.ts — زار التواصل مع صاحب المنصة (الوسيط).
 *
 * آلية ضمان عمولة التوصيل على المنصة: المشتري الذي يضغط زر واتساب يفتح
 * محادثةً مع رقم صاحب المنصة مباشرة (وليست مع صاحب المنشور)، برسالة جاهزة
 * تتضمن بيانات العقار. فيستلم صاحب المنصة العميل أولًا بصفته "الوسيط الذي
 * قدّم للبائع مشتريًا"، ثم ينسّق مع صاحب المنشور (داخل المنصة أو بواسطة
 * تمرير التعامل). أي أنها عقدة وسطية إلزامية بدل تواصلٍ مباشرٍ يقطع
 * عمولتك.
 *
 * الرقم النهائي يُكتب في جدول app_settings بمفتاح whatsapp_lead_number
 * (طُرّ فعلي بلا إعادة بناء للتطبيق — المفتاح قابل للقراءة من كل الحسابات
 * عبر سياسة app_settings_select_all). الثابت أدناه بديل عن ذلك في وضع
 * المحاكاة فقط، ويظل فارغًا RD لا يظهر الزر أبدًا دون رقم فعال.
 */
import { formatPrice } from "./format";
import type { Listing } from "./types";

export const PLATFORM_NAME = "سوق العقار الموحد";

/** رقم صاحب المنصة في **وضع المحاكاة فقط** (بلا Supabase). في الإنتاج الرقم
 *  يُقرأ من app_settings.whatsapp_lead_number عبر لوحة الإدارة، وإن خلا أو
 *  فُرّغ لا يظهر الزر إطلاقًا (getWhatsappLeadNumber يعيد "" حينها). */
export const PLATFORM_WHATSAPP_NUMBER = "966562781445";

/**
 * يحوّل رقمًا مُدخلًا بحرية إلى صيغة wa.me الصحيحة: أرقام دولية بلا "+" ولا
 * أصفار بادئة. يعالج الصيغ المحلية السودانية (09xxxxxxxx) والسعودية
 * (05xxxxxxxx) والدولية (00… / 249… / 966…) بنفس منطق contactFilter، ويُفترض
 * أن أي رقم محلي بلا بادئة دولة **سوداني** (سوق التطبيق الأساسي — انظر تعليق
 * contactFilter حول خلل الفلتر السعودي القديم). الفارغ يعني "لا رقم صالح".
 */
export function toWhatsAppNumber(raw: string | null | undefined): string {
  let d = (raw ?? "").replace(/[^0-9]/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("249") || d.startsWith("966")) return d;
  if (d.startsWith("0")) {
    const local = d.slice(1);
    if (/^5\d{8}$/.test(local)) return "966" + local; // محلي سعودي 05xxxxxxxx
    return "249" + local; // محلي سوداني 0xxxxxxxx
  }
  if (/^5\d{8}$/.test(d)) return "966" + d; // سعودي بلا بادئة/صفر
  if (/^9[0-35-69]\d{7}$/.test(d)) return "249" + d; // سوداني بلا بادئة/صفر
  return d; // يبدو دوليًا أصلًا
}

/**
 * رمز مرجعي ثابت ومقروء للإعلان، مشتق من الـ id: «AQ-F9E89C9F».
 *
 * لماذا هو ضروري: الرسالة تُرسل إلى رقم المنصة على واتساب، خارج التطبيق.
 * بدون رمز مرجعي لا يمكن التمييز بين إعلانين بنفس العنوان والسعر والمدينة،
 * ولا يمكن للمنصة معالجة الطلب أو فتح الإعلان الصحيح من داخل واتساب.
 * مشتق من الـ id (لا عشوائي) فيبقى ثابتًا ويصلح للمطابقة مع لوحة السجلات
 * وبحث الدعم.
 */
export function listingReference(listing: Pick<Listing, "id">): string {
  const hex = (listing.id ?? "").replace(/[^0-9a-fA-F]/g, "").slice(0, 8).toUpperCase();
  return hex ? `AQ-${hex}` : "AQ-غير محدد";
}

/** سطر «نوع العقار — الموقع» الموحّد في كل النماذج. */
function propertyLine(listing: Listing): string {
  const loc = [listing.city, listing.district].filter(Boolean).join(" — ");
  return loc ? `${listing.title} — ${loc}` : listing.title;
}

/** سطر المواصفات المختصر: السعر + المساحة + الغرف + الحمّامات. */
function specsLine(listing: Listing): string {
  const parts = [formatPrice(listing.price, listing.currency), `${listing.areaSqm} م²`];
  if (listing.bedrooms) parts.push(`${listing.bedrooms} غرف`);
  if (listing.bathrooms) parts.push(`${listing.bathrooms} حمّامات`);
  return parts.join(" | ");
}

/** تسمية الغرض (بيع/إيجار) بلغة مفهومة. */
function purposeLabel(listing: Listing): string {
  return listing.purpose === "rent" ? "إيجار" : "شراء";
}

/** تسمية نوع العقار بلغة مفهومة (يكفي الغرض؛ النوع يأتي في العنوان). */
function requesterLine(name?: string | null): string {
  const clean = (name ?? "").trim();
  return clean ? `الاسم: ${clean}` : "";
}

/**
 * رسالة المشتري إلى المنصة (نموذج احترافي).
 *
 * بناؤها مقصود ليجيب صاحب المنصة عن ثلاثة أسئلة فور قراءتها:
 * 1) أي إعلان؟ → رمز مرجعي + عنوان + موقع، فلا التباس بين إعلانين متماثلين.
 * 2) ماذا يريد؟ → الغرض + المواصفات + نص الطلب.
 * 3) من أرسل؟ → الاسم (والرقم يُقرأ من لوحة السجلات داخل التطبيق).
 *
 * كما يوضّح صراحةً أن التواصل مع المعلن يتم عبر المنصة فقط — وهي نفس
 * السياسة التي يفرضها contactFilter على رسائل التطبيق.
 */
export function buildWhatsAppLeadMessage(
  listing: Listing,
  requesterName?: string | null
): string {
  const lines = [
    "طلب تواصل عبر المنصة",
    `${PLATFORM_NAME} — رمز الإعلان: ${listingReference(listing)}`,
    "",
    `العقار: ${propertyLine(listing)}`,
    `الغرض: ${purposeLabel(listing)}`,
    `المواصفات: ${specsLine(listing)}`,
    `سعر الإعلان: ${formatPrice(listing.price, listing.currency)}`,
    "",
    "أرجو تزويدي بتفاصيل العقار وترتيب معاينة بموعد يناسبني.",
    requesterLine(requesterName),
    "",
    `ملاحظة: يتم التنسيق مع صاحب الإعلان عبر ${PLATFORM_NAME} حفاظًا على حقوق الطرفين.`,
  ];
  return lines.filter((l) => l !== undefined).join("\n");
}

/** رسالة صاحب الإعلان إلى دعم المنصة (نموذج احترافي). */
export function buildWhatsAppSupportMessage(listing: Listing): string {
  const lines = [
    "طلب دعم — صاحب إعلان",
    `${PLATFORM_NAME} — رمز الإعلان: ${listingReference(listing)}`,
    "",
    `العقار: ${propertyLine(listing)}`,
    `الغرض: ${purposeLabel(listing)}`,
    `المواصفات: ${specsLine(listing)}`,
    "",
    "أرجو مساعدة فريق المنصة بخصوص هذا الإعلان.",
    `ملاحظة: يتم كل التواصل بشأن الصفقة عبر ${PLATFORM_NAME}.`,
  ];
  return lines.join("\n");
}

/** رسالة موظف خدمة عملاء (مأذون) إلى صاحب الإعلان — تُرسل لرقم واتساب المالك. */
export function buildWhatsAppStaffMessage(listing: Listing, staffName: string): string {
  const lines = [
    "تواصل من فريق خدمة عملاء المنصة",
    `${PLATFORM_NAME} — رمز الإعلان: ${listingReference(listing)}`,
    "",
    `بخصوص إعلانك: ${propertyLine(listing)}`,
    `المواصفات: ${specsLine(listing)}`,
    "",
    "لدينا استفسار من مشترٍ عبر المنصة، ونودّ ترتيب معاينة بين الطرفين.",
    staffName ? `معك: ${staffName}` : "",
    "",
    "يُرجى الردّ من واتساب المعلنة، وتبقى المحادثة معتمدة عبر المنصة.",
  ].filter(Boolean);
  return lines.join("\n");
}