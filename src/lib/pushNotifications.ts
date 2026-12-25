/**
 * pushNotifications.ts — غلاف Push الناتفي (المرحلة 4ب).
 * ----------------------------------------------------------------------------
 * يعمل فور توفر الحسابات الخارجية، ويتدهور برشاقة قبلها:
 *  - بلا EAS projectId (app.json extra.eas.projectId): تخطٍّ صامت موثّق،
 *    لا طلب إذن ولا خطأ — الإشعارات الداخلية واللحظية تبقى كما هي.
 *  - ويب/Mock/بلا جلسة: تخطٍّ كذلك (انظر decidePushRegistration النقي).
 * التسجيل: إذن → قناة أندرويد → Expo Push Token → upsert في
 * device_push_tokens (RLS: صاحب الرمز فقط). الإلغاء عند الخروج يحذف
 * صف هذا الجهاز قبل إنهاء الجلسة. الإرسال خادمي فقط (Edge Function
 * send-push) — العميل لا يرسل Push لأحد.
 */

import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { isSupabaseConfigured, supabase } from "./supabaseClient";
import {
  decidePushRegistration,
  isExpoPushToken,
  safeNotificationRoute,
  PUSH_CHANNEL_ID,
} from "./realtimePush";

const STORED_TOKEN_KEY = "aqari.pushToken.v1";
let handlerInstalled = false;
const handledPushResponses = new Set<string>();

/** عرض الإشعار أثناء فتح التطبيق (بانر + قائمة + صوت + شارة). */
export function installPushForegroundHandler(): void {
  if (handlerInstalled || Platform.OS === "web") return;
  handlerInstalled = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

function easProjectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  const id = extra?.eas?.projectId;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

/**
 * يسجّل رمز هذا الجهاز للمستخدم الحالي إن اكتملت الشروط.
 * يعيد سبب التخطي/النتيجة نصيًا للتشخيص، ولا يرمي أبدًا.
 */
export async function registerPushToken(userId: string | null): Promise<string> {
  try {
    installPushForegroundHandler();
    const existing = Platform.OS === "web" ? null : await Notifications.getPermissionsAsync();
    const decision = decidePushRegistration({
      platform: Platform.OS,
      supabaseConfigured: isSupabaseConfigured,
      projectId: easProjectId(),
      permissionStatus: existing?.status ?? "undetermined",
      userId,
    });
    if (decision.action === "skip") return `skipped:${decision.reason}`;
    if (decision.action === "request-permission") {
      const requested = await Notifications.requestPermissionsAsync();
      if (requested.status !== "granted") return "skipped:permission-denied";
    }

    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
        name: "إشعارات عقاري",
        importance: Notifications.AndroidImportance.HIGH,
        sound: "default",
        vibrationPattern: [0, 250, 250, 250],
      });
    }

    const projectId = easProjectId();
    if (!projectId) return "skipped:no-project-id";
    const tokenResult = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenResult?.data;
    if (!isExpoPushToken(token)) return "skipped:invalid-token";

    const { error } = await supabase.from("device_push_tokens").upsert(
      {
        user_id: userId,
        token,
        platform: Platform.OS,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "token" }
    );
    if (error) return `error:${error.message}`;
    await AsyncStorage.setItem(STORED_TOKEN_KEY, token).catch(() => {});
    return "registered";
  } catch (e) {
    return `error:${e instanceof Error ? e.message : "unknown"}`;
  }
}

/**
 * يحذف رمز هذا الجهاز (قبل إنهاء الجلسة حتى تنجح RLS).
 * لا يرمي: فشل الحذف لا يجب أن يمنع تسجيل الخروج، والرمز الميت
 * ينظّفه الخادم عند DeviceNotRegistered على أي حال.
 */
export async function unregisterPushToken(): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(STORED_TOKEN_KEY).catch(() => null);
    if (token && isSupabaseConfigured && supabase) {
      await supabase.from("device_push_tokens").delete().eq("token", token);
    }
  } catch {
    // تجاهل مقصود — انظر أعلاه.
  } finally {
    await AsyncStorage.removeItem(STORED_TOKEN_KEY).catch(() => {});
  }
}

/**
 * يستمع لنقر إشعار Push ويوجّه للمسار الآمن فقط.
 * يعيد دالة إلغاء الاشتراك.
 */
export function addPushResponseListener(onRoute: (route: string) => void): () => void {
  if (Platform.OS === "web") return () => {};
  installPushForegroundHandler();
  const routeFrom = (response: Notifications.NotificationResponse): string | null => {
    const key = `${response.notification.request.identifier}:${response.notification.date}`;
    if (handledPushResponses.has(key)) return null;
    handledPushResponses.add(key);
    const url = (response.notification.request.content.data as { url?: unknown } | null)?.url;
    return safeNotificationRoute(url);
  };
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const route = routeFrom(response);
    if (route) onRoute(route);
  });
  // إشعار فتح التطبيق من الإغلاق الكامل.
  Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (!response) return;
      const route = routeFrom(response);
      if (route) onRoute(route);
    })
    .catch(() => {});
  return () => sub.remove();
}
