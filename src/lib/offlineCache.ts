/**
 * offlineCache.ts — كاش قراءة فقط لبيانات التصفح العامة (المرحلة 5).
 * يُحفظ آخر جلب ناجح (رئيسية/بحث/مفضلة/تفاصيل إعلان) في AsyncStorage
 * ويُعرض عند فشل الشبكة مع مؤشر قدم، بدل شاشة فارغة. لا تُحفظ هنا
 * محادثات أو صفقات أو بيانات مالية إطلاقًا.
 */
import { localGet, localSet } from "./localStore";
import { parseCache, serializeCache, type CacheEnvelope } from "./offlineCore";

const PREFIX = "aqari:cache:v1:";

export async function saveCached<T>(key: string, data: T): Promise<void> {
  try {
    await localSet(PREFIX + key, serializeCache(data));
  } catch {
    // الكاش تحسين لا شرط: فشل الحفظ لا يكسر الجلب الناجح.
  }
}

export async function loadCached<T>(key: string): Promise<CacheEnvelope<T> | null> {
  try {
    return parseCache<T>(await localGet(PREFIX + key));
  } catch {
    return null;
  }
}

export function homeCacheKey(purpose: string, query: string): string {
  return `home:${purpose}:${query.trim().toLowerCase()}`;
}

export function searchCacheKey(filters: Record<string, unknown>): string {
  const stable = Object.keys(filters)
    .sort()
    .map((k) => `${k}=${String(filters[k])}`)
    .join("&");
  return `search:${stable}`;
}

export function favoritesCacheKey(userId: string): string {
  return `favorites:${userId || "anon"}`;
}

export function listingCacheKey(id: string): string {
  return `listing:${id}`;
}
