/**
 * تحديد نوع إثبات/مستند للعرض من مساره/امتداده — لفصل الصور عن PDF داخل
 * التطبيق. سابقًا كانت الشاشة تعتبر أي رابط موقّع (https) ملف PDF فتُحوّل
 * الصور دائمًا إلى فتح خارجي ولا تُعرض مضمّنة. الامتداد هنا للعرض فقط، ولا
 * يُغني عن التحقق الفعلي من النوع عند الرفع (normalizeUploadMime).
 */
export type ProofKind = "pdf" | "image" | "unknown";

const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif", "jfif"];

export function proofKindFromPath(path: string | null | undefined): ProofKind {
  if (!path) return "unknown";
  const clean = path.split(/[?#]/)[0].toLowerCase();
  const dot = clean.lastIndexOf(".");
  const ext = dot >= 0 ? clean.slice(dot + 1) : "";
  if (ext === "pdf") return "pdf";
  if (IMAGE_EXTS.includes(ext)) return "image";
  return "unknown";
}
