/**
 * locationPick.ts
 * ----------------------------------------------------------------------------
 * جسر بسيط بين نموذج الإعلان وشاشة اختيار الموقع الكاملة (app/location-picker.tsx)
 * — على غرار النمط المعتمد في accountSetup.ts / popups.ts (لا يوجد في تطبيق
 * expo-router أي آلية `setParams` لإرجاع قيمة إلى الشاشة السابقة).
 *
 * التدفق:
 *   1) النموذج يستدعي beginLocationPick(handler) قبل التنقّل للشاشة.
 *   2) المستخدم يحدّد نقطة ويضغط «تأكيد الموقع» → الشاشة تستدعي
 *      resolveLocationPick(point) ثم router.back().
 *   3) عند الإلغاء تستدعي cancelLocationPick() (أو يُستدعى تلقائيًا عند
 *      إلغاء التركيب بدون تأكيد) فلا يُعتمد أي موقع جديد.
 * ----------------------------------------------------------------------------
 */

import type { GeoPoint } from "./geo";

type PickHandler = (point: GeoPoint) => void;

let pendingHandler: PickHandler | null = null;

/** يسجّل معالج النتيجة قبل فتح الشاشة. */
export function beginLocationPick(handler: PickHandler): void {
  pendingHandler = handler;
}

/** يعتمد النقطة المختارة ويستدعي المعالج مرة واحدة (استدعاء واحد فقط). */
export function resolveLocationPick(point: GeoPoint): void {
  const handler = pendingHandler;
  pendingHandler = null;
  handler?.(point);
}

/** يُلغي الاختيار — لا يُبلَّغ النموذج بأي تغيير (يبقى موقعه السابق كما هو). */
export function cancelLocationPick(): void {
  pendingHandler = null;
}

/** لأغراض الاختبار: هل هناك اختيار معلّق؟ */
export function hasPendingLocationPick(): boolean {
  return pendingHandler !== null;
}
