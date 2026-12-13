import type { PlatformBankAccount } from "./types";

/**
 * توليد محتوى QR لحساب أمانة المنصة المركزي (رمز ثابت يعرض كل تفاصيل الحساب).
 * التنسيق نصي بسيط مألوف (سطر لكل حق) للسماح بقراءته من أي تطبيق بنك؛
 * المرجع المختصر يُمكّن المطابقة التلقائية عند ذكر سبب التحويل.
 */
export function buildBankQrPayload(bank: PlatformBankAccount): string {
  const lines = [
    bank.bankName,
    `حامل: ${bank.accountHolder}`,
    `رقم: ${bank.accountFull}`,
  ];
  if (bank.ibanFull) lines.push(`IBAN: ${bank.ibanFull}`);
  if (bank.shortRef) lines.push(`مرجع: ${bank.shortRef}`);
  return lines.join("\n");
}

export function bankQrPayload(bank: PlatformBankAccount): string {
  return buildBankQrPayload(bank);
}