/**
 * adminSection.ts — منطق اختيار قسم لوحة الإدارة من معامل الرابط (?section=).
 *
 * الخلل الأصلي: كانت اللوحة تُطبّق قسم الإشعار على كل إعادة تحميل للبيانات
 * (loadData → setSection(requestedSection))، بينما يبقى المعامل في الرابط دون
 * تحديث عند تبديل القسم يدويًا — فيعود الأدمن قسرًا إلى قسم الإشعار (غالبًا
 * القسم الافتراضي "flags") ويفقد القسم الذي يعمل فيه.
 *
 * القاعدة الصحيحة: يُطبّق قسم الرابط مرّة واحدة فقط عند الدخول (أو عند تغيّر
 * قيمته فعليًا)، ولا يُعاد فرضه بعد ذلك على أي إعادة تحميل أو عودة للتركيز.
 * هذه دالة نقية قابلة للاختبار تفصل القرار عن مكوّن الشاشة.
 */

/** يُرجِع القسم الذي يجب تطبيقه من الرابط، أو null إن لا داعي للتغيير. */
export function sectionToApply(
  sectionParam: string | undefined | null,
  allowed: readonly string[],
  lastApplied: string | null
): string | null {
  const raw = String(sectionParam ?? "");
  if (!allowed.includes(raw)) return null;
  if (raw === lastApplied) return null;
  return raw;
}
