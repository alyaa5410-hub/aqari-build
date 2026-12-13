/**
 * offlineCore.ts — منطق نقي للمرحلة 5 (صور وشبكة ضعيفة).
 * لا اعتماد على React Native هنا حتى يُختبر في Jest/Node مباشرة:
 * قرارات أبعاد الصور، اشتقاق رابط المصغّرة، مغلف الكاش وصلاحيته،
 * تسلسل مسودة الإعلان، وصف انتظار رسائل الشات.
 */

// ---------------------------------------------------------------- صور
export const LARGE_IMAGE_MAX_EDGE = 1600;
export const THUMB_IMAGE_MAX_EDGE = 400;
export const LARGE_IMAGE_QUALITY = 0.72;
export const THUMB_IMAGE_QUALITY = 0.65;

export interface ImageSizePlan {
  /** العرض المستهدف أو null = بلا تصغير (الصورة أصغر أصلًا). */
  resizeWidth: number | null;
  resizeHeight: number | null;
  quality: number;
}

/**
 * خطة تصغير تحافظ على النسبة ولا تكبّر صورة صغيرة أبدًا.
 * أبعاد غير صالحة/مجهولة: نصغّر بالعرض المستهدف فقط إن طلب المتصل ذلك
 * عبر maxEdge وحده — هنا نعيد بلا تصغير حتى لا نكبّر مجهولًا.
 */
export function planImageResize(
  width: number | null | undefined,
  height: number | null | undefined,
  maxEdge: number,
  quality: number
): ImageSizePlan {
  if (!width || !height || width <= 0 || height <= 0 || !Number.isFinite(width) || !Number.isFinite(height)) {
    return { resizeWidth: null, resizeHeight: null, quality };
  }
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { resizeWidth: null, resizeHeight: null, quality };
  const scale = maxEdge / longest;
  return {
    resizeWidth: Math.max(1, Math.round(width * scale)),
    resizeHeight: Math.max(1, Math.round(height * scale)),
    quality,
  };
}

export function planListingImageSizes(width?: number | null, height?: number | null) {
  return {
    large: planImageResize(width, height, LARGE_IMAGE_MAX_EDGE, LARGE_IMAGE_QUALITY),
    thumb: planImageResize(width, height, THUMB_IMAGE_MAX_EDGE, THUMB_IMAGE_QUALITY),
  };
}

/**
 * المصغّرة تُرفع بجانب الأصل في نفس مجلد التخزين بلاحقة `_thumb`
 * (بلا عمود/مخطط جديد): `<user>/<ts>.jpg` ← `<user>/<ts>_thumb.jpg`.
 * الاشتقاق يعمل فقط لروابط باكت listing-images بصيغة jpg؛ غيرها يعيد
 * الرابط نفسه (صور قديمة/خارجية تُعرض كما هي، والواجهة ترجع للأصل عند
 * فشل تحميل المصغّرة).
 */
export function thumbnailUrlFor(imageUrl: string | null | undefined): string | null {
  if (!imageUrl) return null;
  if (!imageUrl.includes("/listing-images/")) return imageUrl;
  if (/_thumb\.jpe?g($|\?)/i.test(imageUrl)) return imageUrl;
  const derived = imageUrl.replace(/\.jpe?g($|\?)/i, "_thumb.jpg$1");
  return derived === imageUrl ? imageUrl : derived;
}

export function thumbnailStoragePath(storagePath: string): string {
  return storagePath.replace(/\.jpe?g$/i, "_thumb.jpg");
}

// ---------------------------------------------------------------- كاش
export interface CacheEnvelope<T> {
  v: 1;
  savedAt: number;
  data: T;
}

/** الكاش صالح للعرض عند انقطاع الشبكة حتى 7 أيام؛ بعدها قديم جدًا. */
export const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function serializeCache<T>(data: T, now = Date.now()): string {
  const env: CacheEnvelope<T> = { v: 1, savedAt: now, data };
  return JSON.stringify(env);
}

export function parseCache<T>(raw: string | null | undefined, now = Date.now()): CacheEnvelope<T> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope<T>>;
    if (parsed?.v !== 1 || typeof parsed.savedAt !== "number" || !("data" in parsed)) return null;
    if (now - parsed.savedAt > CACHE_MAX_AGE_MS || parsed.savedAt > now + 60_000) return null;
    return parsed as CacheEnvelope<T>;
  } catch {
    return null;
  }
}

export function cacheAgeLabel(savedAt: number, now = Date.now()): { minutes: number; hours: number; days: number } {
  const diff = Math.max(0, now - savedAt);
  return {
    minutes: Math.floor(diff / 60_000),
    hours: Math.floor(diff / 3_600_000),
    days: Math.floor(diff / 86_400_000),
  };
}

// ---------------------------------------------------------------- مسودة إعلان
export interface ListingDraft {
  savedAt: number;
  fields: Record<string, unknown>;
  pickedImages: string[];
  mainImageIndex: number;
}

export function serializeListingDraft(
  fields: Record<string, unknown>,
  pickedImages: string[],
  mainImageIndex: number,
  now = Date.now()
): string {
  const draft: ListingDraft = {
    savedAt: now,
    fields,
    pickedImages: pickedImages.filter((u) => typeof u === "string" && u.length > 0).slice(0, 6),
    mainImageIndex: Math.max(0, Math.floor(mainImageIndex) || 0),
  };
  return JSON.stringify(draft);
}

/** يقبل صيغة المسودة القديمة (حقول مسطّحة بلا savedAt) كما هي. */
export function parseListingDraft(raw: string | null | undefined): ListingDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.fields && typeof parsed.fields === "object") {
      const images = Array.isArray(parsed.pickedImages)
        ? (parsed.pickedImages as unknown[]).filter((u): u is string => typeof u === "string").slice(0, 6)
        : [];
      return {
        savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
        fields: parsed.fields as Record<string, unknown>,
        pickedImages: images,
        mainImageIndex: typeof parsed.mainImageIndex === "number" ? parsed.mainImageIndex : 0,
      };
    }
    // صيغة قديمة: الحقول كلها في الجذر.
    const { pickedImages, mainImageIndex, ...fields } = parsed;
    const images = Array.isArray(pickedImages)
      ? (pickedImages as unknown[]).filter((u): u is string => typeof u === "string").slice(0, 6)
      : [];
    if (Object.keys(fields).length === 0 && images.length === 0) return null;
    return {
      savedAt: 0,
      fields,
      pickedImages: images,
      mainImageIndex: typeof mainImageIndex === "number" ? mainImageIndex : 0,
    };
  } catch {
    return null;
  }
}

export function draftHasContent(draft: ListingDraft | null): boolean {
  if (!draft) return false;
  if (draft.pickedImages.length > 0) return true;
  return Object.values(draft.fields).some(
    (v) => (typeof v === "string" && v.trim().length > 0) || v === true
  );
}

// ---------------------------------------------------------------- صف انتظار الرسائل
export type OutboxStatus = "pending" | "failed";

export interface OutboxMessage {
  clientId: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: number;
  attempts: number;
  nextRetryAt: number;
  status: OutboxStatus;
}

export const OUTBOX_MAX_ATTEMPTS = 5;

/** تراجع أسي محدود: 5ث، 15ث، 45ث، 2د، 5د. */
export function outboxBackoffMs(attempts: number): number {
  const steps = [5_000, 15_000, 45_000, 120_000, 300_000];
  return steps[Math.min(Math.max(attempts - 1, 0), steps.length - 1)];
}

export function enqueueOutbox(queue: OutboxMessage[], msg: OutboxMessage): OutboxMessage[] {
  if (queue.some((m) => m.clientId === msg.clientId)) return queue;
  // نفس النص لنفس المحادثة وهو ما زال معلّقًا = نقرة مزدوجة غالبًا.
  if (
    queue.some(
      (m) => m.conversationId === msg.conversationId && m.body === msg.body && m.status === "pending"
    )
  ) {
    return queue;
  }
  return [...queue, msg].sort((a, b) => a.createdAt - b.createdAt);
}

export function dueOutboxMessages(queue: OutboxMessage[], now = Date.now()): OutboxMessage[] {
  return queue.filter((m) => m.status === "pending" && m.nextRetryAt <= now);
}

export function markOutboxAttempt(
  queue: OutboxMessage[],
  clientId: string,
  now = Date.now()
): OutboxMessage[] {
  return queue.map((m) => {
    if (m.clientId !== clientId) return m;
    const attempts = m.attempts + 1;
    return {
      ...m,
      attempts,
      nextRetryAt: now + outboxBackoffMs(attempts),
      status: attempts >= OUTBOX_MAX_ATTEMPTS ? ("failed" as const) : ("pending" as const),
    };
  });
}

export function resetOutboxMessage(queue: OutboxMessage[], clientId: string, now = Date.now()): OutboxMessage[] {
  return queue.map((m) =>
    m.clientId === clientId ? { ...m, attempts: 0, nextRetryAt: now, status: "pending" as const } : m
  );
}

export function removeOutboxMessage(queue: OutboxMessage[], clientId: string): OutboxMessage[] {
  return queue.filter((m) => m.clientId !== clientId);
}

export function serializeOutbox(queue: OutboxMessage[]): string {
  return JSON.stringify(queue);
}

export function parseOutbox(raw: string | null | undefined): OutboxMessage[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is OutboxMessage =>
        Boolean(m) &&
        typeof (m as OutboxMessage).clientId === "string" &&
        typeof (m as OutboxMessage).conversationId === "string" &&
        typeof (m as OutboxMessage).body === "string" &&
        typeof (m as OutboxMessage).createdAt === "number"
    );
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- شبكة
export function isOnlineState(state: {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
} | null | undefined): boolean {
  if (!state) return true; // مجهول: لا نعلن انقطاعًا كاذبًا
  if (state.isConnected === false) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}
