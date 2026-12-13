/**
 * documentUpload.ts — تحقق ملفات الصكوك/المستندات في الواجهة (المرحلة 14).
 *
 * مرآة لقواعد الخادم (fn_register_property_document + دالة الحافة upload-doc):
 * الأنواع المسموحة فقط PDF/JPEG/PNG/WebP/HEIC/HEIF، حد أقصى 10MB،
 * وامتداد وMIME مُعلن يجب أن يطابقا بصمة المحتوى الفعلية (magic bytes).
 * SVG (نص/سكربت) وexe وكل متنكّر باسم صورة يُرفض قبل أي طلب شبكة.
 * الخادم يعيد الفحص نفسه — هذه الطبقة لتجربة سريعة واضحة، لا للأمان وحده.
 */

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export const ALLOWED_DOCUMENT_MIMES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

export type AllowedDocumentMime = (typeof ALLOWED_DOCUMENT_MIMES)[number];

/** أنواع منتقي المستندات — قائمة صريحة بدل image/* التي تشمل SVG. */
export const DOCUMENT_PICKER_TYPES: string[] = [...ALLOWED_DOCUMENT_MIMES];

const EXTENSIONS: Record<AllowedDocumentMime, string[]> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg", "jfif"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/heic": ["heic"],
  "image/heif": ["heif"],
};

export function isAllowedDocumentMime(mime: string | null | undefined): mime is AllowedDocumentMime {
  return (ALLOWED_DOCUMENT_MIMES as readonly string[]).includes((mime ?? "").toLowerCase());
}

/** بصمة المحتوى: النوع الحقيقي من أول البايتات، أو null لغير المسموح/المتنكّر. */
export function sniffDocumentMime(bytes: Uint8Array): AllowedDocumentMime | null {
  if (bytes.length < 12) return null;
  const ascii = (from: number, to: number) =>
    String.fromCharCode(...bytes.slice(from, to));
  // PDF: %PDF-
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return "image/png";
  // WebP: RIFF....WEBP
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  // HEIC/HEIF: ....ftyp<brand>
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (["heic", "heix", "hevc", "hevx"].includes(brand)) return "image/heic";
    if (["heif", "mif1", "mif2", "msf1", "heim", "heis"].includes(brand)) return "image/heif";
  }
  return null;
}

export interface DocumentFileCheck {
  ok: boolean;
  /** النوع الحقيقي المكتشف من المحتوى عند النجاح. */
  mime?: AllowedDocumentMime;
  /** رمز خطأ ثابت للترجمة/الاختبار عند الرفض. */
  error?: "doc_file_empty" | "doc_file_too_large" | "doc_file_type_forbidden" | "doc_file_mismatch";
}

/**
 * فحص كامل قبل الرفع: حجم، بصمة محتوى، وتطابق الامتداد والمIME المُعلن
 * (إن وُجدا) مع المحتوى. اسم بلا امتداد معروف يُرفض — الخادم يشترط التطابق.
 */
export function validateDocumentFile(input: {
  bytes: Uint8Array;
  fileName?: string | null;
  declaredMime?: string | null;
}): DocumentFileCheck {
  const { bytes } = input;
  if (bytes.length === 0) return { ok: false, error: "doc_file_empty" };
  if (bytes.length > MAX_DOCUMENT_BYTES) return { ok: false, error: "doc_file_too_large" };
  const sniffed = sniffDocumentMime(bytes);
  if (!sniffed) return { ok: false, error: "doc_file_type_forbidden" };
  const declared = (input.declaredMime ?? "").toLowerCase().split(";")[0].trim();
  if (declared && declared !== "application/octet-stream" && declared !== sniffed) {
    // بعض المنتقيات تعلن image/jpg — نطبّعها قبل المقارنة.
    const normalized = declared === "image/jpg" || declared === "image/pjpeg" ? "image/jpeg" : declared;
    if (normalized !== sniffed) return { ok: false, error: "doc_file_mismatch" };
  }
  const name = (input.fileName ?? "").toLowerCase();
  const ext = name.includes(".") ? name.split(".").pop() ?? "" : "";
  if (!EXTENSIONS[sniffed].includes(ext)) return { ok: false, error: "doc_file_mismatch" };
  return { ok: true, mime: sniffed };
}
