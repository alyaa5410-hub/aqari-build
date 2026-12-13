/**
 * billing.ts — هيكل جاهز لربط فواتير جوجل (Google Play Billing) لاحقًا.
 * ----------------------------------------------------------------------
 * الوضع الحالي: التحصيل عبر "تحويل بنكي إلى حساب المنصة + إثبات" يمر بمراجعة
 * إدارية (premium_requests.payment_method='bank_transfer'). لم يُربَط أي SDK
 * لفواتير المتجر بعد — لذلك يُحضَّر هنا كتالوج المنتجات + بوابة فحص (flag)
 * حتى لا يتسرب كود "منتج مختلق" في الواجهات، وعند الربط يُستبدل جسم
 * launchPlayBillingCheckout باستدعاء SDK (مثل @react-native-iap /
 * react-native-purchases) وتبقى الواجهة نفسها.
 *
 * العلم: EXPO_PUBLIC_PLAY_BILLING_ENABLED === "true" فقط (لا تفعيل افتراضي).
 * المنتجات لا تُشحن؛ كل (فئة × مدة) منتج واحد مسعّر من PLAN_PRICE_USD —
 * المصدر الوحيد، بلا نسخ موازية قد تنحرف عن شاشة الترقية.
 */
import { PLAN_PRICE_USD, PLAN_DURATION_OPTIONS_DAYS, type PremiumPlanId } from "./freeLimits";

export const PLAY_BILLING_ENABLED = process.env.EXPO_PUBLIC_PLAY_BILLING_ENABLED === "true";

export type PlayBillingPlanId = PremiumPlanId;

export interface PlayBillingProduct {
  /** معرّف المنتج في قائمة جوجل — value مكانية تُحدَّد عند نشر المتجر. */
  productId: string;
  planId: PlayBillingPlanId;
  /** مدة الاشتراك (30/180/365 يومًا) — يطابق اختيار شاشة الترقية. */
  durationDays: number;
  /** السعر المرجعي المعروض (دولار أمريكي) — يبقى السعر الفعلي من المتجر. */
  priceUsd: number;
}

/**
 * كتالوج فواتير جوجل = جدول أسعار (فئة × مدة) نفسه في freeLimits.ts — كل خلية
 * منتج على حدة؛ المدة جزء من المعرّف لأنها "اشتراك لفترة" لا اشتراك متكرر.
 */
export const PLAY_BILLING_PRODUCTS: PlayBillingProduct[] = PLAN_DURATION_OPTIONS_DAYS.flatMap((days) =>
  (Object.keys(PLAN_PRICE_USD) as PlayBillingPlanId[]).map((planId) => ({
    productId: `aqari_${planId}_${days}`,
    planId,
    durationDays: days,
    priceUsd: PLAN_PRICE_USD[planId][days],
  }))
);

export function playBillingProductForPlan(
  planId: PlayBillingPlanId,
  durationDays: number
): PlayBillingProduct {
  const found = PLAY_BILLING_PRODUCTS.find((p) => p.planId === planId && p.durationDays === durationDays);
  if (!found) throw new Error(`play_billing_unknown_product: ${planId}/${durationDays}`);
  return found;
}

export interface PlayBillingPurchaseResult {
  planId: PlayBillingPlanId;
  /** مدة الاشتراك المختارة (أيام) — تُرسَل للخادم عند إتمام الدفع. */
  durationDays: number;
  /** رمز عملية المتجر — يُرسَل للخادم عند ربط التحقق server-side لاحقًا. */
  purchaseToken: string;
}

/**
 * فتح خروج فواتير جوجل للباقة والمدة المختارين.
 * هنا Stub: بعلم التعطيل يُلقي play_billing_not_connected حتى يُربط SDK — ولا
 * يُستدعى من الواجهات حاليًا (تواصل الاشتراك عبر تحويل بنكي، انظر premium.tsx).
 */
export async function launchPlayBillingCheckout(
  planId: PlayBillingPlanId,
  durationDays: number
): Promise<PlayBillingPurchaseResult> {
  if (!PLAY_BILLING_ENABLED) {
    throw new Error("play_billing_not_connected: Google Play Billing is not wired yet — subscriptions go through bank transfer to the platform account.");
  }
  playBillingProductForPlan(planId, durationDays);
  // TODO(play-billing): ربط SDK الفعلي هنا + التحقق server-side عبر
  // premium_requests.payment_method='google_play' (العمود محجوز في المخطط).
  throw new Error("play_billing_not_connected: Google Play Billing is not wired yet.");
}