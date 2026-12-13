/**
 * auditLog.ts
 * سجل الإثبات (Audit Trail) المذكور في "الطبقة 3" من وثيقة منطق المنصة.
 * كل حدث ذو صلة بالتعارف بين طرفين (فتح إعلان، بدء محادثة، طلب معاينة، تقديم
 * عرض...) يُسجَّل هنا. هذا السجل هو الدليل الذي تستند إليه المنصة لاحقًا لإثبات
 * أنها "عرّفت" الطرفين على بعضهما، عند تطبيق بند الحماية من الالتفاف.
 *
 * التنفيذ الفعلي (الكتابة في قاعدة البيانات) يتم عبر supabase/schema.sql
 * (جدول audit_log) — لا يجوز أن يعتمد هذا السجل على تخزين محلي على الجهاز
 * فقط، وإلا فقد قيمته الإثباتية بمجرد حذف التطبيق.
 */

import type { AuditEvent } from "./types";
import { getDataService } from "./dataService";

export type AuditEventType =
  | "listing_viewed"
  | "conversation_started"
  | "viewing_requested"
  | "offer_submitted"
  | "offer_accepted"
  | "deposit_paid"
  | "contract_generated"
  | "message_blocked" // رسالة حُجبت (hard match) — دليل على محاولة تسريب
  | "message_flagged" // رسالة سُمح بها لكن رُفعت للمراجعة (soft match)
  | "agreement_accepted"; // قبول بند الحماية من الالتفاف

export async function logAuditEvent(
  actorId: string,
  type: AuditEventType,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  const svc = getDataService();
  await svc.recordAuditEvent({
    actorId,
    type,
    metadata,
  });
}

export async function getAuditTrailForUser(userId: string): Promise<AuditEvent[]> {
  const svc = getDataService();
  return svc.listAuditEventsForUser(userId);
}
