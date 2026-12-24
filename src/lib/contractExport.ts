/**
 * contractExport.ts — حرّاس تصدير العقد (مشاركة/طباعة/نسخ/تنزيل).
 *
 * العقد يُعرض من snapshot الخادمي المجمّد فقط (fail-closed): بلا snapshot
 * يكون النص وHTML فارغين، فلا يجوز أن تُنتج أزرار التصدير ملفًا/نسخًا
 * فارغًا بصمت. وغياب المشاركة الأصلية على الجهاز خطأ صريح للمستخدم،
 * لا نجاح صامت بلا أي أثر.
 * منطق نقي بحقن التبعيات — قابل للاختبار في jest بلا React Native.
 */

export const CONTRACT_SNAPSHOT_MISSING = "contract_snapshot_missing";
export const CONTRACT_SHARING_UNAVAILABLE = "contract_sharing_unavailable";
export const CONTRACT_DOWNLOAD_CANCELLED = "contract_download_cancelled";

/** محتوى تصدير حقيقي؟ نص أو HTML غير فارغ بعد التشذيب. */
export function hasContractExportContent(content: string | null | undefined): boolean {
  return typeof content === "string" && content.trim().length > 0;
}

/** يرمي خطأً واضح الرمز بدل تصدير عقد فارغ. */
export function assertContractExportContent(content: string | null | undefined): asserts content is string {
  if (!hasContractExportContent(content)) {
    throw new Error(CONTRACT_SNAPSHOT_MISSING);
  }
}

export interface ContractShareDeps {
  isWeb: () => boolean;
  printWeb: (html: string) => void;
  printToFile: (html: string) => Promise<{ uri: string }>;
  isSharingAvailable: () => Promise<boolean>;
  shareFile: (uri: string) => Promise<void>;
}

/**
 * مشاركة PDF العقد: ويب = طباعة المتصفح؛ جوال = توليد PDF ثم مشاركة أصلية.
 * إن لم تكن المشاركة الأصلية متاحة يرمي CONTRACT_SHARING_UNAVAILABLE
 * ليُعرض للمستخدم، بدل الانتهاء بصمت وكأن شيئًا حدث.
 */
export async function shareContractPdfWith(deps: ContractShareDeps, html: string): Promise<void> {
  assertContractExportContent(html);
  if (deps.isWeb()) {
    deps.printWeb(html);
    return;
  }
  if (!(await deps.isSharingAvailable())) {
    throw new Error(CONTRACT_SHARING_UNAVAILABLE);
  }
  const { uri } = await deps.printToFile(html);
  await deps.shareFile(uri);
}

/** اسم ملف PDF آمن من معرّف الصفقة (بلا مسارات/رموز نظام ملفات). */
export function contractPdfFileName(dealId: string | null | undefined): string {
  const safe = String(dealId ?? "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  return safe ? `aqari-contract-${safe}.pdf` : "aqari-contract.pdf";
}

export interface ContractDownloadDeps {
  isWeb: () => boolean;
  printWeb: (html: string) => void;
  platform: () => string;
  printToFile: (html: string) => Promise<{ uri: string }>;
  /** أندرويد: حفظ في مجلد يختاره المستخدم (SAF). null = ألغى المستخدم الاختيار. */
  saveToPickedDirectory: (uri: string, fileName: string) => Promise<string | null>;
  /** iOS/غيره: نسخ إلى مستندات التطبيق الدائمة، يعيد uri الوجهة. */
  saveToDocuments: (uri: string, fileName: string) => Promise<string>;
  isSharingAvailable: () => Promise<boolean>;
  shareFile: (uri: string) => Promise<void>;
}

export type ContractDownloadOutcome =
  | { outcome: "web-print" }
  | { outcome: "saved"; uri: string }
  | { outcome: "saved-app"; uri: string }
  | { outcome: "shared"; uri: string };

/**
 * تنزيل PDF مباشر (كان مفقودًا: الويب HTML فقط والجوال بلا زر تنزيل).
 * ويب = نافذة طباعة المتصفح (حفظ كـPDF منها)؛ أندرويد = توليد PDF ثم حفظه
 * في مجلد يختاره المستخدم عبر SAF (مثل التنزيلات) بلا صلاحية تخزين؛
 * iOS = حفظ في مستندات التطبيق ثم ورقة النظام («حفظ في الملفات»).
 * إلغاء اختيار المجلد خطأ صريح الرمز لا نجاح صامت، وبلا snapshot لا ملف.
 */
export async function downloadContractPdfWith(
  deps: ContractDownloadDeps,
  html: string,
  fileName: string
): Promise<ContractDownloadOutcome> {
  assertContractExportContent(html);
  if (deps.isWeb()) {
    deps.printWeb(html);
    return { outcome: "web-print" };
  }
  const { uri } = await deps.printToFile(html);
  if (deps.platform() === "android") {
    const savedUri = await deps.saveToPickedDirectory(uri, fileName);
    if (!savedUri) throw new Error(CONTRACT_DOWNLOAD_CANCELLED);
    return { outcome: "saved", uri: savedUri };
  }
  const destUri = await deps.saveToDocuments(uri, fileName);
  if (!(await deps.isSharingAvailable())) {
    // الملف محفوظ فعلًا داخل التطبيق — لا ندّعي فشلًا ولا نجاح حفظ خارجي.
    return { outcome: "saved-app", uri: destUri };
  }
  await deps.shareFile(destUri);
  return { outcome: "shared", uri: destUri };
}
