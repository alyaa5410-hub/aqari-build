/**
 * realtimePush.ts — منطق نقي للمرحلة 4 (شات لحظي + Push).
 * ----------------------------------------------------------------------------
 * لا اعتماد على React Native/Supabase هنا حتى يُختبر بالوحدات:
 *  - دمج رسالة واردة لحظيًا دون تكرار مع المرسلة محليًا.
 *  - تحقق روابط الإشعارات العميقة بقائمة مسارات مسموحة فقط.
 *  - بناء حمولة Expo Push مع تنقية المحتوى الحساس (أرقام/روابط).
 *  - قرار تسجيل رمز Push (تدهور رشيق عند غياب EAS projectId).
 * الغلاف الناتفي في pushNotifications.ts والاشتراكات في realtime.ts.
 */

import type { AppNotification, Message } from "./types";

// ---------------------------------------------------------------------------
// دمج الرسائل اللحظية
// ---------------------------------------------------------------------------

function compareMessages(a: Message, b: Message): number {
  const byDate = a.createdAt.localeCompare(b.createdAt);
  return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
}

/**
 * يدمج رسالة واردة (Realtime INSERT/UPDATE) في القائمة المعروضة:
 * - نفس id موجود (رسالتي المرسلة محليًا عادت عبر البث، أو تحديث): تُستبدل
 *   النسخة القائمة بالواردة دون تكرار.
 * - رسالة جديدة: تُدرج في موضعها الزمني الصحيح (createdAt ثم id)، فلا
 *   تنكسر Pagination الأقدم ولا ترتيب العرض التصاعدي.
 * - رسالة محادثة أخرى أو بلا id: تُتجاهل وتُعاد القائمة كما هي.
 */
export function mergeRealtimeMessage(
  messages: Message[],
  incoming: Message,
  conversationId?: string
): Message[] {
  if (!incoming?.id) return messages;
  if (conversationId && incoming.conversationId !== conversationId) return messages;
  const existingIndex = messages.findIndex((m) => m.id === incoming.id);
  if (existingIndex >= 0) {
    const next = messages.slice();
    next[existingIndex] = incoming;
    return next.sort(compareMessages);
  }
  return [...messages, incoming].sort(compareMessages);
}

// ---------------------------------------------------------------------------
// روابط عميقة آمنة
// ---------------------------------------------------------------------------

const SAFE_ID = "[A-Za-z0-9][A-Za-z0-9_-]{0,127}";
const SAFE_ROUTE_PATTERNS: RegExp[] = [
  new RegExp(`^/chat/${SAFE_ID}$`),
  new RegExp(`^/deal/${SAFE_ID}$`),
  new RegExp(`^/deal/payments/${SAFE_ID}$`),
  new RegExp(`^/deal/meeting/${SAFE_ID}$`),
  new RegExp(`^/listing/${SAFE_ID}$`),
  new RegExp(`^/offer/${SAFE_ID}$`),
  new RegExp(`^/contract/${SAFE_ID}$`),
  new RegExp(`^/office/${SAFE_ID}$`),
  new RegExp(`^/lawyer/${SAFE_ID}$`),
  new RegExp(`^/review/${SAFE_ID}$`),
  /^\/notifications$/,
  /^\/deals$/,
  /^\/support$/,
  /^\/premium$/,
  /^\/my-listings$/,
  /^\/request-property$/,
  /^\/settings$/,
  /^\/profile$/,
  /^\/lawyer\/dashboard$/,
];

/**
 * يعيد المسار إن كان ضمن القائمة المسموحة حرفيًا، وإلا null.
 * يرفض الروابط الخارجية والبروتوكولات النسبية والاستعلامات والترميزات
 * الملتوية — إشعار Push/داخلي لا يوجّه المستخدم إلا لشاشات معروفة.
 */
export function safeNotificationRoute(link: unknown): string | null {
  if (typeof link !== "string") return null;
  const value = link.trim();
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  // رابط إدارة بقسم/عنصر معروفين فقط (إشعارات الطلبات).
  if (/^\/admin\?section=[a-z][a-z-]{0,31}(&item=[A-Za-z0-9][A-Za-z0-9_-]{0,127})?$/.test(value)) return value;
  if (value.includes("\\") || value.includes("?") || value.includes("#")) return null;
  if (value.includes("%") || value.includes("..")) return null;
  return SAFE_ROUTE_PATTERNS.some((re) => re.test(value)) ? value : null;
}

// ---------------------------------------------------------------------------
// تنقية نص الإشعار وبناء حمولة Push
// ---------------------------------------------------------------------------

/**
 * ينقّي نصًا سيظهر على شاشة القفل: يحذف الروابط وسلاسل الأرقام الطويلة
 * (هواتف/حسابات) ويقصّ الطول. المبالغ القصيرة العادية تبقى، لكن أي سلسلة
 * رقمية من 7 خانات فأكثر (بفواصل/مسافات/شرطات) تُحجب.
 */
export function sanitizePushText(text: unknown, maxLength = 140): string {
  if (typeof text !== "string") return "";
  let out = text
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\bwww\.\S+/gi, "")
    .replace(/\+?\d[\d\s\-()]{5,}\d/g, (match) => {
      const digits = match.replace(/\D/g, "");
      return digits.length >= 7 ? "•••" : match;
    })
    .replace(/\s+/g, " ")
    .trim();
  if (out.length > maxLength) out = `${out.slice(0, maxLength - 1).trimEnd()}…`;
  return out;
}

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  sound: "default";
  channelId: string;
  priority: "high" | "default";
  data: { url: string; notificationId: string; type: string };
}

export const PUSH_CHANNEL_ID = "default";

/** هل النص بصيغة Expo Push Token المعروفة؟ */
export function isExpoPushToken(token: unknown): token is string {
  return (
    typeof token === "string" &&
    /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/.test(token.trim())
  );
}

/**
 * يبني رسائل Expo Push لإشعار داخلي واحد وكل رموز أجهزة صاحبه.
 * الرموز غير الصالحة/المكررة تُستبعد، والرابط غير الآمن يسقط إلى
 * /notifications بدل توجيه غير موثوق.
 */
export function buildPushMessages(
  notification: Pick<AppNotification, "id" | "type" | "title" | "body" | "link">,
  tokens: string[]
): ExpoPushMessage[] {
  const unique = Array.from(new Set(tokens.filter(isExpoPushToken).map((t) => t.trim())));
  const url = safeNotificationRoute(notification.link) ?? "/notifications";
  const title = sanitizePushText(notification.title, 80) || "عقاري";
  const body = sanitizePushText(notification.body, 140);
  const priority = notification.type === "deal" || notification.type === "message" ? "high" : "default";
  return unique.map((to) => ({
    to,
    title,
    body,
    sound: "default" as const,
    channelId: PUSH_CHANNEL_ID,
    priority,
    data: { url, notificationId: notification.id, type: notification.type },
  }));
}

/**
 * من ردود Expo Push API يستخرج الرموز الميتة (DeviceNotRegistered)
 * لحذفها خادميًا. الردود بنفس ترتيب الرسائل المرسلة.
 */
export function deadPushTokens(
  sent: Pick<ExpoPushMessage, "to">[],
  tickets: unknown
): string[] {
  if (!Array.isArray(tickets)) return [];
  const dead: string[] = [];
  tickets.forEach((ticket, i) => {
    const t = ticket as { status?: string; details?: { error?: string } } | null;
    if (t?.status === "error" && t.details?.error === "DeviceNotRegistered" && sent[i]) {
      dead.push(sent[i].to);
    }
  });
  return Array.from(new Set(dead));
}

// ---------------------------------------------------------------------------
// قرار تسجيل رمز Push
// ---------------------------------------------------------------------------

export type PushRegistrationDecision =
  | { action: "register" }
  | { action: "request-permission" }
  | {
      action: "skip";
      reason: "web" | "mock" | "no-project-id" | "permission-denied" | "no-user";
    };

export function decidePushRegistration(input: {
  platform: string;
  supabaseConfigured: boolean;
  projectId?: string | null;
  permissionStatus: "granted" | "denied" | "undetermined" | string;
  userId?: string | null;
}): PushRegistrationDecision {
  if (input.platform === "web") return { action: "skip", reason: "web" };
  if (!input.supabaseConfigured) return { action: "skip", reason: "mock" };
  if (!input.userId) return { action: "skip", reason: "no-user" };
  // بلا EAS projectId لا يمكن الحصول على Expo Push Token أصلًا —
  // نتخطى بهدوء بدل خطأ يزعج المستخدم (التفعيل الخارجي لم يكتمل بعد).
  if (!input.projectId?.trim()) return { action: "skip", reason: "no-project-id" };
  if (input.permissionStatus === "granted") return { action: "register" };
  if (input.permissionStatus === "undetermined") return { action: "request-permission" };
  return { action: "skip", reason: "permission-denied" };
}
