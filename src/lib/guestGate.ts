/** تصفح الزائر (قرار احمد 2026-12-27 + قرار المجلس): الإعلانات تُتصفح بلا حساب،
 * وأي صفقة/شراء/محادثة/نشر يحتاج حسابًا حقيقيًا مسجلًا.
 * قائمة سماح ضيقة فقط: رئيسية وبحث وتفاصيل إعلان وخريطة.
 * المكاتب والمحامون والدليل والقانوني مغلقة للزائر حتى يقرر احمد. */
export function isPublicRoute(segments: readonly string[]): boolean {
  const [a, b] = segments;
  if (!a) return false;
  if (a === "auth" || a === "onboarding" || a === "witness") return segments.length <= 2;
  if (a === "(tabs)") return segments.length <= 2 && (b === undefined || b === "index" || b === "search");
  // تفاصيل الإعلان فقط: listing/[id] — أي مسار فرعي أعمق (documents وغيره) محمي.
  if (a === "listing") return segments.length === 2 && !!b && b !== "documents";
  if (a === "browse-map") return segments.length === 1;
  return false;
}
/** عودة آمنة بعد الدخول: مسارات داخلية عامة فقط، لا open-redirect. */
export function safeReturnTo(raw: unknown): string {
  if (typeof raw !== "string") return "/(tabs)";
  if (/^\/listing\/[A-Za-z0-9-]+$/.test(raw)) return raw;
  if (raw === "/(tabs)" || raw === "/browse-map") return raw;
  return "/(tabs)";
}
