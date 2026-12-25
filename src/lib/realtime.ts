/**
 * realtime.ts — اشتراكات Supabase Realtime (المرحلة 4أ).
 * ----------------------------------------------------------------------------
 * - رسائل محادثة بعينها، صفقة بعينها، صفقات المستخدم (مشتريًا/بائعًا)،
 *   وإشعاراته (لشارة غير المقروء).
 * - كل اشتراك يعيد دالة إلغاء؛ الشاشة تنظّف عند الخروج/تغيّر المعرّف.
 * - RLS هي الحارس: البث لا يصل إلا الصفوف التي يحق للمشترك قراءتها
 *   (نفس سياسات SELECT)، والفلتر هنا تضييق إضافي لا بديل عنها.
 * - وضع Mock/ويب بلا Supabase: لا-عمل موثّق يعيد إلغاءً فارغًا — الشاشات
 *   تبقى على الجلب عند التركيز كما كانت، بلا كسر.
 * الترحيل 20261118 يضيف messages/deals إلى publication الـ Realtime
 * (app_notifications مضافة منذ 20261016).
 */

import { Platform } from "react-native";
import { isSupabaseConfigured, supabase } from "./supabaseClient";
import { rowToDeal, rowToMessage } from "./dataService";
import type { Deal, Message } from "./types";

type Unsubscribe = () => void;
const NOOP: Unsubscribe = () => {};

// Supabase يعيد القناة نفسها عند تكرار الاسم، وإضافة callback بعد
// subscribe() ترمي خطأ. اسم فريد لكل اشتراك يمنع التصادم عند إعادة
// تركيب الشاشة أو اشتراكين متزامنين لنفس المستخدم/المحادثة/الصفقة.
let channelSeq = 0;
export function uniqueChannelName(base: string): string {
  channelSeq += 1;
  return `${base}:${Date.now().toString(36)}-${channelSeq}-${Math.random().toString(36).slice(2, 8)}`;
}

function realtimeAvailable(): boolean {
  return isSupabaseConfigured && Boolean(supabase) && Platform.OS !== "web";
}

/** رسائل جديدة/محدّثة في محادثة بعينها. */
export function subscribeToConversationMessages(
  conversationId: string,
  onMessage: (message: Message) => void
): Unsubscribe {
  if (!realtimeAvailable() || !conversationId) return NOOP;
  const channel = supabase
    .channel(uniqueChannelName(`chat-messages:${conversationId}`))
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "messages",
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        if (payload.eventType === "DELETE") return;
        const row = payload.new as Record<string, unknown> | null;
        if (!row?.id) return;
        onMessage(rowToMessage(row));
      }
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

/** تغيّرات صفقة بعينها (مرحلة/ضمان/اجتماع...) — لشاشة الشات وتفاصيل الصفقة. */
export function subscribeToDeal(dealId: string, onDeal: (deal: Deal) => void): Unsubscribe {
  if (!realtimeAvailable() || !dealId) return NOOP;
  const channel = supabase
    .channel(uniqueChannelName(`deal:${dealId}`))
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "deals", filter: `id=eq.${dealId}` },
      (payload) => {
        const row = payload.new as Record<string, unknown> | null;
        if (!row?.id) return;
        onDeal(rowToDeal(row));
      }
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * أي تغيّر في صفقات المستخدم (مشتريًا أو بائعًا) — لقائمة «صفقاتي».
 * فلتر postgres_changes عمود واحد، لذا ربطان على قناة واحدة.
 * الصفقات التي يراها المحامي المعيّن لا تغطيها هذه الاشتراكات (تبقى
 * على الجلب عند التركيز) — موثّق كحدّ معروف.
 */
export function subscribeToUserDeals(userId: string, onChange: () => void): Unsubscribe {
  if (!realtimeAvailable() || !userId) return NOOP;
  const channel = supabase
    .channel(uniqueChannelName(`user-deals:${userId}`))
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "deals", filter: `buyer_id=eq.${userId}` },
      () => onChange()
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "deals", filter: `seller_id=eq.${userId}` },
      () => onChange()
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

/** إشعارات المستخدم (إدراج/قراءة) — لتحديث شارة غير المقروء لحظيًا. */
export function subscribeToNotifications(userId: string, onChange: () => void): Unsubscribe {
  if (!realtimeAvailable() || !userId) return NOOP;
  const channel = supabase
    .channel(uniqueChannelName(`user-notifications:${userId}`))
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "app_notifications",
        filter: `user_id=eq.${userId}`,
      },
      () => onChange()
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
