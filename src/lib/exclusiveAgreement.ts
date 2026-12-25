/**
 * exclusiveAgreement.ts
 * ----------------------------------------------------------------------------
 * منطق "عقد الإدراج الحصري" (Exclusive Right to Sell) — الطبقة 3 المُحدَّثة في
 * وثيقة منطق المنصة. هذا العقد يُلزم البائع بدفع العمولة على أي بيع للعقار
 * خلال فترة الحصرية، لأي مشترٍ كان، دون الحاجة لإثبات أن المنصة "عرّفت"
 * الطرفين على بعضهما — وهو أقوى قانونيًا من نموذج "بند الحماية من الالتفاف"
 * القديم القائم على إثبات التعريف.
 *
 * دوال هذا الملف بيور (pure) ومُختبرة، لأنها تحدد بدقة: هل تاريخ بيع مُعيَّن
 * يقع داخل فترة الحصرية؟ وهل طرف مُعيَّن مستثنى؟ — وهذه أسئلة قد تُستخدم
 * فعليًا كدليل في نزاع حول استحقاق العمولة، فيجب أن تكون صحيحة 100%.
 * ----------------------------------------------------------------------------
 */

export interface ExclusiveAgreementTerms {
  durationDays: number;
  commissionPercent: number;
  /** أسماء الأطراف المستثناة كما أدخلها البائع وقت توقيع العقد (مطبَّعة). */
  excludedParties: string[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** يحوّل مدخل حر (مفصول بفواصل أو أسطر) لقائمة أسماء مطبَّعة بلا تكرار. */
export function normalizeExcludedPartiesInput(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const parts = raw
    .split(/[,\n،]+/) // فاصلة إنجليزية أو عربية أو سطر جديد
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  // إزالة التكرار بدون حساسية لحالة الأحرف، مع الاحتفاظ بأول صيغة كتابة ظهرت.
  const seen = new Set<string>();
  const result: string[] = [];
  for (const p of parts) {
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(p);
  }
  return result;
}

/** هل اسم طرف معيّن (كما يُدخله لاحقًا موظف المنصة عند نزاع) مطابق لاسم مستثنى؟ */
export function isExcludedParty(name: string, excludedParties: string[]): boolean {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return false;
  return excludedParties.some((p) => p.trim().toLowerCase() === normalized);
}

/** تاريخ نهاية فترة الحصرية = تاريخ البداية + مدة الحصرية بالأيام. */
export function computeEndDate(startISO: string, durationDays: number): string {
  if (durationDays <= 0) throw new Error("مدة الحصرية يجب أن تكون أكبر من صفر");
  const start = new Date(startISO).getTime();
  if (Number.isNaN(start)) throw new Error("تاريخ بداية غير صالح");
  return new Date(start + durationDays * MS_PER_DAY).toISOString();
}

/**
 * هل تاريخ معيّن (مثلاً تاريخ إتمام بيع) يقع ضمن فترة الحصرية (شاملاً طرفي
 * الفترة)؟ هذا هو الشرط الذي يحدد استحقاق العمولة غير المشروط بإثبات التعريف.
 */
export function isWithinExclusivityWindow(
  agreement: { startDate: string; endDate: string },
  atISO: string
): boolean {
  const at = new Date(atISO).getTime();
  const start = new Date(agreement.startDate).getTime();
  const end = new Date(agreement.endDate).getTime();
  if ([at, start, end].some(Number.isNaN)) throw new Error("تاريخ غير صالح");
  return at >= start && at <= end;
}

/**
 * هل العمولة مستحقة على بيع مُعيَّن، بحسب منطق العقد الحصري: مستحقة إن تم
 * البيع خلال فترة الحصرية ولم يكن المشتري ضمن قائمة الأطراف المستثناة —
 * بغض النظر تمامًا عن كيفية تعارف الطرفين.
 */
export function isCommissionOwed(
  agreement: { startDate: string; endDate: string; excludedParties: string[] },
  saleDateISO: string,
  buyerName: string
): boolean {
  if (isExcludedParty(buyerName, agreement.excludedParties)) return false;
  return isWithinExclusivityWindow(agreement, saleDateISO);
}

/** قيمة العمولة المستحقة بالدولار، مقرَّبة لأقرب سنت (لتفادي أخطاء الفاصلة العائمة). */
export function commissionAmount(salePrice: number, commissionPercent: number): number {
  if (!Number.isFinite(salePrice) || salePrice <= 0) throw new Error("سعر البيع يجب أن يكون أكبر من صفر");
  if (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 100) {
    throw new Error("نسبة العمولة يجب أن تكون بين 0 و100");
  }
  return Math.round(salePrice * (commissionPercent / 100) * 100) / 100;
}

/**
 * هل انتهت فترة عرض الإعلان (end_date) دون صفقة مكتملة؟ — أساس ميزة "منع
 * الإعلانات الشبح": عقار بِيع خارج المنصة (أو لم يُعرض عليه أي مشترٍ) لكنه
 * يبقى ظاهرًا في التصفح العام إلى الأبد. عند صحّة هذه الدالة، يُستبعَد
 * الإعلان من نتائج التصفح العام (dataService.listListings)، ويظهر للمالك
 * خيار "إعادة نشر" (extendAgreementEndDate أدناه) بدل حذف/فقدان الإعلان.
 */
export function isAgreementExpired(endDateISO: string, atISO: string = new Date().toISOString()): boolean {
  const end = new Date(endDateISO).getTime();
  const at = new Date(atISO).getTime();
  if (Number.isNaN(end) || Number.isNaN(at)) return false; // تاريخ غير صالح: لا نُخفي إعلانًا خطأً
  return at > end;
}
