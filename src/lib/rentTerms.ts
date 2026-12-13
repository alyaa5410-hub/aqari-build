/**
 * rentTerms.ts — نموذج شروط الإيجار (المرحلة 13، مرآة ترحيل
 * 20261125_rent_deal_completion.sql وdocs/RENT_DEALS.md).
 *
 * offer_amount في صفقة الإيجار = الأجرة الشهرية المتفق عليها.
 * التأمين = depositMonths × الأجرة الشهرية، والمقدم عبر المنصة = الشهر
 * الأول فقط، وإجمالي ما يُحتجز قبل الصرف = التأمين + الشهر الأول.
 * نهاية المدة = البدء + rentMonths شهرًا − يوم (نفس اشتقاق الخادم).
 */
import type { Deal } from "./types";

export interface LeaseTerms {
  leaseStart: string; // YYYY-MM-DD
  rentMonths: number;
  depositMonths: number;
  noticeDays: number;
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/** مبلغ التأمين المتفق عليه (سقفًا ومبلغًا مطلوبًا للبوابة). */
export function rentSecurityAmount(monthlyRent: number, depositMonths: number | null | undefined): number {
  return roundMoney(monthlyRent * Math.max(depositMonths ?? 0, 0));
}

/** إجمالي المحتجَز المطلوب قبل توزيع الضمان: التأمين + أجرة الشهر الأول. */
export function rentRequiredHeld(monthlyRent: number, depositMonths: number | null | undefined): number {
  return roundMoney(monthlyRent * (1 + Math.max(depositMonths ?? 0, 0)));
}

/** نهاية المدة من البدء والمدة بالأشهر — مرآة اشتقاق الخادم تمامًا. */
export function leaseEndDate(leaseStart: string, rentMonths: number): string {
  const d = new Date(`${leaseStart}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + rentMonths);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** هل شروط الإيجار مكتملة على الصفقة (كما يشترطها الخادم قبل العرض)؟ */
export function hasCompleteLeaseTerms(deal: Pick<Deal, "leaseStart" | "leaseEnd" | "rentMonths" | "depositMonths" | "noticeDays">): boolean {
  return Boolean(
    deal.leaseStart &&
      deal.leaseEnd &&
      (deal.rentMonths ?? 0) > 0 &&
      deal.depositMonths != null &&
      deal.noticeDays != null
  );
}

/** تحقق محلي من شروط مدخلة قبل إرسالها — الخادم هو الحاسم دائمًا. */
export function validateLeaseTerms(terms: LeaseTerms, todayIso: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(terms.leaseStart)) return "rent_dates_invalid";
  if (terms.leaseStart < todayIso) return "rent_dates_invalid";
  if (!Number.isInteger(terms.rentMonths) || terms.rentMonths < 1 || terms.rentMonths > 120) return "rent_months_invalid";
  if (!Number.isInteger(terms.depositMonths) || terms.depositMonths < 0 || terms.depositMonths > 12) return "rent_deposit_months_invalid";
  if (!Number.isInteger(terms.noticeDays) || terms.noticeDays < 0 || terms.noticeDays > 365) return "rent_notice_days_invalid";
  return null;
}
