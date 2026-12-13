/**
 * escrowSplit.ts
 * ----------------------------------------------------------------------------
 * حساب توزيع مبلغ البيع من ضمان الدفع (Escrow) بعد اكتمال الصفقة: عمولة
 * المنصة، أتعاب المحامي، وصافي البائع. هذا الحساب هو دفتر الحسابات
 * (Ledger) — التحويل الفعلي للأموال عبر مزوّد دفع خارجي منفصل تمامًا (انظر
 * ملاحظة قيود النظام المصرفي السوداني في وثيقة منطق المنصة).
 *
 * أهم قرار تصميمي هنا: **الحساب بالسنت (أعداد صحيحة) لا بالدولار (كسور
 * عائمة)**، والباقي (صافي البائع) يُحسب كطرح لا كنسبة مستقلة — هذا يضمن جبريًا
 * أن (عمولة + أتعاب محامٍ + صافي بائع) = سعر البيع بالضبط دومًا، بلا أي
 * "سنت مفقود" بسبب أخطاء التقريب في الفاصلة العائمة. هذا يطابق قيد
 * CHECK في جدول escrow_disbursements (schema.sql).
 * ----------------------------------------------------------------------------
 */

export interface EscrowSplitInput {
  salePrice: number;
  commissionPercent: number;
  /** أتعاب المحامي كنسبة من سعر البيع — صفر إن لم يُعيَّن محامٍ للصفقة. */
  lawyerFeePercent: number;
}

export interface EscrowSplitResult {
  salePrice: number;
  commissionAmount: number;
  lawyerFeeAmount: number;
  sellerNetAmount: number;
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function fromCents(cents: number): number {
  return cents / 100;
}

export interface RentEscrowSplitInput {
  /** الأجرة الشهرية المتفق عليها (offer_amount في الإيجار). */
  monthlyRent: number;
  /** أشهر التأمين المتفق عليها — التأمين يمر كاملًا للمؤجر بلا نسبة منه. */
  depositMonths: number;
  commissionPercent: number;
  lawyerFeePercent: number;
}

/**
 * توزيع ضمان الإيجار (مرحلة 13، مرآة fn_guard_escrow_disbursement_insert):
 * المحتجَز = التأمين + أجرة الشهر الأول، والعمولة والأتعاب على الشهر الأول
 * فقط — التأمين مال المستأجر القابل للرد فلا تأخذ المنصة نسبة منه، ويمر
 * كاملًا للمؤجر ليحتفظ به ويرده عند نهاية المدة. salePrice في النتيجة =
 * إجمالي المحتجَز الموزَّع (نفس عمود الخادم).
 */
export function splitRentEscrowDisbursement(input: RentEscrowSplitInput): EscrowSplitResult {
  const { monthlyRent, depositMonths, commissionPercent, lawyerFeePercent } = input;
  if (monthlyRent <= 0) throw new Error("الأجرة الشهرية يجب أن تكون أكبر من صفر");
  if (depositMonths < 0 || depositMonths > 12) throw new Error("أشهر التأمين يجب أن تكون بين 0 و12");
  if (commissionPercent < 0 || commissionPercent > 100) {
    throw new Error("نسبة العمولة يجب أن تكون بين 0 و100");
  }
  if (lawyerFeePercent < 0 || lawyerFeePercent > 100) {
    throw new Error("نسبة أتعاب المحامي يجب أن تكون بين 0 و100");
  }
  if (commissionPercent + lawyerFeePercent > 100) {
    throw new Error("مجموع نسبة العمولة وأتعاب المحامي لا يمكن أن يتجاوز 100% (سيصبح نصيب البائع سالبًا)");
  }
  const totalCents = Math.round(monthlyRent * (1 + depositMonths) * 100);
  const feeBaseCents = toCents(monthlyRent);
  const commissionCents = Math.round(feeBaseCents * (commissionPercent / 100));
  const lawyerFeeCents = Math.round(feeBaseCents * (lawyerFeePercent / 100));
  const sellerNetCents = totalCents - commissionCents - lawyerFeeCents;
  return {
    salePrice: fromCents(totalCents),
    commissionAmount: fromCents(commissionCents),
    lawyerFeeAmount: fromCents(lawyerFeeCents),
    sellerNetAmount: fromCents(sellerNetCents),
  };
}

export function splitEscrowDisbursement(input: EscrowSplitInput): EscrowSplitResult {
  const { salePrice, commissionPercent, lawyerFeePercent } = input;

  if (salePrice <= 0) throw new Error("سعر البيع يجب أن يكون أكبر من صفر");
  if (commissionPercent < 0 || commissionPercent > 100) {
    throw new Error("نسبة العمولة يجب أن تكون بين 0 و100");
  }
  if (lawyerFeePercent < 0 || lawyerFeePercent > 100) {
    throw new Error("نسبة أتعاب المحامي يجب أن تكون بين 0 و100");
  }
  if (commissionPercent + lawyerFeePercent > 100) {
    throw new Error("مجموع نسبة العمولة وأتعاب المحامي لا يمكن أن يتجاوز 100% (سيصبح نصيب البائع سالبًا)");
  }

  const totalCents = toCents(salePrice);
  const commissionCents = Math.round(totalCents * (commissionPercent / 100));
  const lawyerFeeCents = Math.round(totalCents * (lawyerFeePercent / 100));
  // الباقي طرحًا، لا نسبة مستقلة — يضمن التطابق التام مع المجموع الأصلي.
  const sellerNetCents = totalCents - commissionCents - lawyerFeeCents;

  return {
    salePrice: fromCents(totalCents),
    commissionAmount: fromCents(commissionCents),
    lawyerFeeAmount: fromCents(lawyerFeeCents),
    sellerNetAmount: fromCents(sellerNetCents),
  };
}
