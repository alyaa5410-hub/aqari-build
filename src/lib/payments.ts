/**
 * payments.ts — طبقة تجريد دفع نقية بلا أي اعتماديات (لا استيرادات إطلاقًا)،
 * حتى تعمل في React Native والاختبارات والخادم على حد سواء.
 *
 * نموذج الدفع الحالي (قرار 2026-12-13): تحويل بنكي يدوي + رفع إيصال +
 * تحقق يدوي من فريق المنصة، لأن السودان بلا بوابة دفع مجانية موثوقة.
 * SyberPay موجودة كبوابة تجار لكنها تحتاج عقدًا تجاريًا ورسومًا، لذا هي
 * هيكل صريح يرمي خطأ واضحًا حتى يُوقَّع العقد — التصميم يسمح بتوصيلها
 * لاحقًا دون تغيير واجهة المزوّد أو حالات العرض.
 */

/** معرّف مزوّد الدفع. */
export type PaymentProviderId = "manual_bank_transfer" | "syberpay";

/**
 * واجهة مزوّد دفع واحدة لكل الطرق: تعليمات عربية جاهزة للعرض على
 * المستخدم، وعلم يوضح هل يحتاج الدفع تحققًا يدويًا من فريق المنصة
 * (التحويل اليدوي: نعم؛ بوابة إلكترونية مستقبلية: لا).
 */
export interface PaymentProvider {
  readonly id: PaymentProviderId;
  readonly requiresManualVerification: boolean;
  /**
   * خطوات الدفع بالعربية، سطرًا لكل خطوة، مضمّنة رقم المرجع والمبلغ
   * والعملة كما يجب أن يراها الدافع حرفيًا.
   */
  instructions(reference: string, amount: number, currency: string): string[];
}

/** تنسيق مبلغ بفواصل آلاف حتمي لا يعتمد على locale الجهاز. */
function formatAmount(amount: number): string {
  const raw = String(amount);
  if (raw.includes("e") || raw.includes("E")) return raw;
  const [intPart, fracPart] = raw.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fracPart ? `${grouped}.${fracPart}` : grouped;
}

function assertInstructionInputs(reference: string, amount: number, currency: string): void {
  if (!reference || !reference.trim()) throw new Error("invalid_payment_reference: empty");
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(`invalid_payment_amount: ${amount}`);
  }
  if (!currency || !currency.trim()) throw new Error("invalid_payment_currency: empty");
}

/**
 * المزوّد الفعلي الحالي: تحويل بنكي يدوي إلى حساب المنصة، ثم رفع إيصال،
 * ثم تحقق يدوي (المبلغ + المرجع + الحساب) قبل اعتماد الدفع.
 */
export const ManualBankTransferProvider: PaymentProvider = {
  id: "manual_bank_transfer",
  requiresManualVerification: true,
  instructions(reference, amount, currency) {
    assertInstructionInputs(reference, amount, currency);
    return [
      `حوّل مبلغ ${formatAmount(amount)} ${currency.trim()} إلى حساب المنصة البنكي المعلن داخل التطبيق.`,
      `اكتب رقم المرجع ${reference.trim()} في خانة البيان أو الملاحظة عند التحويل — بدونه قد يتأخر التحقق من دفعتك.`,
      "بعد إتمام التحويل ارفع صورة واضحة لإيصال التحويل داخل التطبيق.",
      "سيتحقق فريق المنصة يدويًا من تطابق المبلغ ورقم المرجع والحساب، وستظهر لك حالة الدفع داخل التطبيق.",
      "لا تحوّل إلى أي حساب يُرسل إليك خارج التطبيق.",
    ];
  },
};

/**
 * هيكل SyberPay المستقبلي: لا يعمل حتى يُوقَّع عقد تجاري معها وتُضبط
 * مفاتيحها. أي طلب تعليمات يرمي `syberpay_not_configured` صراحة بدل
 * التظاهر بأن الدفع الإلكتروني متاح.
 */
export const SyberPayProvider: PaymentProvider = {
  id: "syberpay",
  requiresManualVerification: false,
  instructions() {
    throw new Error(
      "syberpay_not_configured: بوابة SyberPay غير مفعّلة بعد — تحتاج عقدًا تجاريًا وضبط مفاتيح قبل الاستخدام"
    );
  },
};

/** المزوّد حسب معرّفه؛ معرّف مجهول يرمي بدل إرجاع مزوّد خاطئ صامتًا. */
export function getPaymentProvider(id: PaymentProviderId): PaymentProvider {
  switch (id) {
    case "manual_bank_transfer":
      return ManualBankTransferProvider;
    case "syberpay":
      return SyberPayProvider;
    default:
      throw new Error(`unknown_payment_provider: ${String(id)}`);
  }
}

// ---------------------------------------------------------------------------
// حالات العرض للمستخدم
// ---------------------------------------------------------------------------

/**
 * حالات financial_transactions الحالية كما هي في قاعدة البيانات
 * (مرآة FinancialTxnStatus في types.ts — مكررة هنا عمدًا حتى تبقى هذه
 * الطبقة بلا اعتماديات؛ اختبار payments.test.ts يحرس تطابقهما).
 */
export type PaymentTransactionStatus =
  | "pending"
  | "proof_uploaded"
  | "under_verification"
  | "verified"
  | "approved_for_release"
  | "released"
  | "rejected"
  | "expired"
  | "cancelled"
  | "refund_pending"
  | "refunded"
  | "forfeit_pending"
  | "forfeited";

/** حالة دفع صريحة واحدة كما يراها المستخدم، بلا تفاصيل دفتر داخلية. */
export type PaymentDisplayState =
  | "awaiting_transfer"
  | "awaiting_verification"
  | "verified"
  | "rejected"
  | "expired"
  | "refund_pending"
  | "refunded"
  | "historical_forfeited";

function toEpochMs(value: string | number | Date | null | undefined): number | null {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * ربط حالة المعاملة الداخلية بحالة العرض للمستخدم:
 * - pending قبل المهلة: بانتظار التحويل؛ عند بلوغ المهلة أو تجاوزها: منتهية.
 * - proof_uploaded / under_verification: بانتظار التحقق اليدوي.
 * - verified / approved_for_release / released: دفع مؤكد (الإفراج تفصيل داخلي).
 * - forfeit_pending: حالة تاريخية قبل سياسة الاسترداد (2026-12-14)؛
 *   لا تُنشأ جديدة، والمعلّق منها يتحول لاسترداد خادميًا، فيُعرض
 *   بانتظار الاسترداد — لا «تم التحقق» أبدًا (شرط مجلس 2026-12-23).
 * - forfeited: مصادرة تاريخية منفذة قبل السياسة؛ تُعرض كحالة تاريخية
 *   صريحة، لا كتحقق ناجح.
 * - rejected: مرفوض. expired: منتهية المهلة. refund_pending / refunded:
 *   استرداد قيد التنفيذ/تم.
 * انتهاء المهلة يخص pending فقط: من رفع إثباته لا تنتهي دفعته بالمهلة.
 * مهلة غير قابلة للقراءة تُعامل كغياب مهلة حتى لا تنهار شاشة العرض،
 * أما حالة مجهولة فترمي — تسمية حالة مال خاطئة أخطر من خطأ صريح.
 */
export function paymentDisplayState(
  status: PaymentTransactionStatus,
  expiresAt: string | number | Date | null,
  now: string | number | Date
): PaymentDisplayState {
  switch (status) {
    case "pending": {
      const expiresMs = toEpochMs(expiresAt);
      const nowMs = toEpochMs(now);
      if (expiresMs != null && nowMs != null && nowMs >= expiresMs) return "expired";
      return "awaiting_transfer";
    }
    case "proof_uploaded":
    case "under_verification":
      return "awaiting_verification";
    case "verified":
    case "approved_for_release":
    case "released":
      return "verified";
    case "forfeit_pending":
      return "refund_pending";
    case "forfeited":
      return "historical_forfeited";
    case "rejected":
      return "rejected";
    case "expired":
    case "cancelled":
      return "expired";
    case "refund_pending":
      return "refund_pending";
    case "refunded":
      return "refunded";
    default:
      throw new Error(`unknown_payment_status: ${String(status)}`);
  }
}

// ---------------------------------------------------------------------------
// المراجع وقائمة التحقق
// ---------------------------------------------------------------------------

/**
 * صيغة مرجع دفع المنصة: AQ متبوعة بثمانية أرقام بالضبط (مثال AQ12345678).
 * صارمة عمدًا: المرجع تولّده المنصة لا يكتبه المستخدم، فلا قصّ ولا
 * تساهل في حالة الأحرف — ما يكتبه المستخدم من البنك يمر بـ
 * normalizeBankReference بدلًا من ذلك.
 */
export function isValidPaymentReference(ref: string): boolean {
  return typeof ref === "string" && /^AQ\d{8}$/.test(ref);
}

/**
 * تطبيع مرجع بنكي كتبه المستخدم أو نسخه من كشف حساب: إزالة المسافات
 * والشرطات وتحويل الأحرف لكبيرة، حتى تُقارن المراجع بلا حساسية لتنسيق
 * البنك. يُرجع null إن غاب المرجع أو قصر عن 4 محارف بعد التطبيع —
 * أقصر من ذلك لا يصلح مفتاح مطابقة.
 */
export function normalizeBankReference(ref: string | null | undefined): string | null {
  if (typeof ref !== "string") return null;
  const normalized = ref.replace(/[\s-]+/g, "").toUpperCase();
  return normalized.length >= 4 ? normalized : null;
}

/** قائمة تحقق المشغّل اليدوية قبل اعتماد دفعة محوّلة. */
export interface VerificationChecklist {
  /** المبلغ الواصل يطابق المبلغ المطلوب. */
  amountMatches: boolean;
  /** رقم المرجع في التحويل يطابق مرجع الدفعة. */
  referenceMatches: boolean;
  /** التحويل وصل فعلًا إلى حساب المنصة المعلن. */
  accountMatches: boolean;
}

/** الاعتماد لا يتم إلا باكتمال البنود الثلاثة كلها. */
export function verificationChecklistComplete(c: VerificationChecklist): boolean {
  return !!c && c.amountMatches && c.referenceMatches && c.accountMatches;
}

// ---------------------------------------------------------------------------
// بصمة الإيصال (SHA-256 نقي)
// ---------------------------------------------------------------------------

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

/**
 * SHA-256 نقي على بايتات خام، يُرجع بصمة hex صغيرة الأحرف (64 محرفًا).
 * الغرض بصمة إيصال التحويل لمنع إعادة استخدام الإيصال نفسه في دفعتين،
 * بلا اعتماد على crypto في المنصة (غير مضمون التوفر في React Native).
 */
export function sha256Hex(bytes: Uint8Array): string {
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];

  // الحشو: بايت 0x80 ثم أصفار ثم طول البتات 64-بت في آخر 8 بايتات.
  const len = bytes.length;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const msg = new Uint8Array(paddedLen);
  msg.set(bytes);
  msg[len] = 0x80;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len % 0x20000000) * 8;
  const tail = paddedLen - 8;
  msg[tail] = (bitLenHi >>> 24) & 0xff;
  msg[tail + 1] = (bitLenHi >>> 16) & 0xff;
  msg[tail + 2] = (bitLenHi >>> 8) & 0xff;
  msg[tail + 3] = bitLenHi & 0xff;
  msg[tail + 4] = (bitLenLo >>> 24) & 0xff;
  msg[tail + 5] = (bitLenLo >>> 16) & 0xff;
  msg[tail + 6] = (bitLenLo >>> 8) & 0xff;
  msg[tail + 7] = bitLenLo & 0xff;

  const w = new Array<number>(64);
  for (let block = 0; block < paddedLen; block += 64) {
    for (let t = 0; t < 16; t++) {
      const i = block + t * 4;
      w[t] = ((msg[i] << 24) | (msg[i + 1] << 16) | (msg[i + 2] << 8) | msg[i + 3]) >>> 0;
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let t = 0; t < 64; t++) {
      const bigS1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + bigS1 + ch + SHA256_K[t] + w[t]) >>> 0;
      const bigS0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (bigS0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  return h.map((word) => word.toString(16).padStart(8, "0")).join("");
}

/**
 * هل بصمة الإيصال موجودة أصلًا بين بصمات سابقة؟ مقارنة بلا حساسية
 * لحالة الأحرف أو مسافات طرفية، لأن البصمات قد تأتي من مصادر مختلفة.
 * بصمة فارغة ليست تكرارًا — غياب البصمة يُعالج في موضعه لا هنا.
 */
export function isProofDuplicate(sha: string, existingShas: Iterable<string>): boolean {
  const needle = typeof sha === "string" ? sha.trim().toLowerCase() : "";
  if (!needle) return false;
  for (const existing of existingShas) {
    if (typeof existing === "string" && existing.trim().toLowerCase() === needle) return true;
  }
  return false;
}
