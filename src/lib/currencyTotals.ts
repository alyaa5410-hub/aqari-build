/**
 * currencyTotals.ts
 * تجميع مبالغ حسب العملة — بلا أي تحويل. لا تُجمع عملتان مختلفتان في رقم واحد،
 * والسجلات ذات العملة المجهولة توضع في سلة مستقلة (`currency: ""`) بدل تخمين USD.
 */

export interface CurrencyTotal {
  /** رمز العملة، أو "" إن كانت العملة مجهولة (لا تخمين). */
  currency: string;
  amount: number;
}

/**
 * يجمع `amountOf` مجمَّعًا حسب `currencyOf`. يتجاهل القيم غير المحدودة وغير
 * الرقمية. يعيد مصفوفة مرتّبة أبجديًا حسب رمز العملة، ورمز "" في النهاية.
 */
export function sumByCurrency<T>(
  items: readonly T[],
  currencyOf: (item: T) => string | null | undefined,
  amountOf: (item: T) => number | null | undefined
): CurrencyTotal[] {
  const buckets = new Map<string, number>();
  for (const item of items) {
    const amount = amountOf(item);
    if (amount == null || !Number.isFinite(amount)) continue;
    const raw = currencyOf(item);
    const currency = raw ? String(raw).trim() : "";
    buckets.set(currency, (buckets.get(currency) ?? 0) + amount);
  }
  return Array.from(buckets.entries())
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => {
      if (a.currency === b.currency) return 0;
      if (a.currency === "") return 1;
      if (b.currency === "") return -1;
      return a.currency < b.currency ? -1 : 1;
    });
}

/** هل تحوي القائمة عملة مجهولة (رمز "")؟ */
export function hasUnknownCurrency(totals: readonly CurrencyTotal[]): boolean {
  return totals.some((t) => t.currency === "");
}
