import type { AppNotification } from "./types";

/**
 * إشعارات وضع المحاكاة — ذاكرة جلسة بسيطة تخدم مركز الإشعارات الموحّد.
 * السلوك مطابق لنمط البيانات الوهمية الأخرى (mock* في mockData.ts):
 * لا شبكة، دائمة طوال الجلسة، وتُزرع مع كل مستخدم جديد إشعار ترحيبي.
 */

let items: AppNotification[] = [];
let seededFor = new Set<string>();

export function seedMockNotification(userId: string): void {
  if (seededFor.has(userId)) return;
  seededFor.add(userId);
  items.unshift({
    id: `n_welcome_${userId}`,
    userId,
    type: "system",
    title: "أهلاً بك في سوق العقار الموحد",
    body: "تصلك هنا إشعارات قرارات الإدارة وإعلاناتك وصفقاتك.",
    isRead: false,
    createdAt: new Date().toISOString(),
  });
}

export function pushMockNotification(
  n: Omit<AppNotification, "id" | "createdAt" | "isRead">
): void {
  items.unshift({
    ...n,
    id: `n_${Date.now()}_${items.length}`,
    isRead: false,
    createdAt: new Date().toISOString(),
  });
}

export function listMockNotifications(userId: string): AppNotification[] {
  return items
    .filter((n) => n.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function markMockNotificationRead(userId: string, id: string): void {
  const found = items.find((n) => n.id === id && n.userId === userId);
  if (found) found.isRead = true;
}

export function markAllMockNotificationsRead(userId: string): void {
  for (const n of items) {
    if (n.userId === userId) n.isRead = true;
  }
}

export function mockUnreadNotificationCount(userId: string): number {
  return items.filter((n) => n.userId === userId && !n.isRead).length;
}