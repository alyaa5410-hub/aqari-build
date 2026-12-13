/**
 * popups.ts — بثّ الإشعارات المنبثقة داخل التطبيق.
 * ----------------------------------------------------------------------------
 * يفصل بين «مُصدِر» الإشعار المنبثق و«عارضه»: أي شاشة تستدعي showPopup ويُعرض
 * المحتوى في نافذة كبيرة وسط الشاشة فوق كل الواجهات عبر مكوّن LivePopupHost
 * المثبّت مرة واحدة في _layout. لا علاقة لهذا البث بستارة إشعارات النظام —
 * يبقى بالداخل، ولا يطلب أي أذونات.
 * ----------------------------------------------------------------------------
 */

export interface LivePopupPayload {
  /** العنوان الكبير للنافذة. */
  title: string;
  /** نص التفاصيل. */
  body?: string;
  /** زر إجراء اختياري (يُخفي الزر إن تُرك فارغًا). */
  ctaLabel?: string;
  /** مسار تنقّل عند الضغط على CTA (يُستخدم بدل onCta). */
  link?: string;
  /** بديل برمجي عند الضغط على CTA. */
  onCta?: () => void;
}

type PopupListener = (p: LivePopupPayload) => void;

const listeners = new Set<PopupListener>();

/** عرض إشعار منبثق كبير في منتصف الشاشة. */
export function showPopup(p: LivePopupPayload): void {
  listeners.forEach((l) => l(p));
}

/** اشتراك — يعيد دالة إلغاء. */
export function subscribePopup(l: PopupListener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}