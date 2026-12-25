/**
 * إعادة الاشتراك لنفس المستخدم/المحادثة/الصفقة يجب ألا تصطدم باسم قناة
 * موجودة ومشتركة أصلًا (خطأ qa-parallel #9:
 * cannot add postgres_changes callbacks after subscribe).
 */
const channelNames: string[] = [];
const channels = new Map<string, { subscribed: boolean }>();

jest.mock("react-native", () => ({ Platform: { OS: "android" } }));
jest.mock("../dataService", () => ({
  rowToDeal: (r: unknown) => r,
  rowToMessage: (r: unknown) => r,
}));
jest.mock("../supabaseClient", () => ({
  isSupabaseConfigured: true,
  supabase: {
    channel(name: string) {
      channelNames.push(name);
      // يحاكي Supabase: نفس الاسم يعيد القناة نفسها.
      let ch = channels.get(name);
      if (!ch) {
        ch = { subscribed: false };
        channels.set(name, ch);
      }
      const api = {
        on() {
          if (ch!.subscribed) {
            throw new Error(
              `cannot add postgres_changes callbacks for realtime:${name} after subscribe()`
            );
          }
          return api;
        },
        subscribe() {
          ch!.subscribed = true;
          return api;
        },
      };
      return api;
    },
    removeChannel() {},
  },
}));

import {
  subscribeToConversationMessages,
  subscribeToDeal,
  subscribeToNotifications,
  subscribeToUserDeals,
  uniqueChannelName,
} from "../realtime";

describe("realtime channel names", () => {
  test("uniqueChannelName لا يتكرر", () => {
    const names = new Set(Array.from({ length: 200 }, () => uniqueChannelName("user-notifications:u1")));
    expect(names.size).toBe(200);
  });

  test("اشتراكا إشعارات متزامنان لنفس المستخدم لا يرميان خطأ", () => {
    expect(() => {
      subscribeToNotifications("u1", () => {});
      subscribeToNotifications("u1", () => {});
    }).not.toThrow();
  });

  test("إعادة اشتراك المحادثة والصفقة وصفقات المستخدم لا ترمي خطأ", () => {
    expect(() => {
      subscribeToConversationMessages("c1", () => {});
      subscribeToConversationMessages("c1", () => {});
      subscribeToDeal("d1", () => {});
      subscribeToDeal("d1", () => {});
      subscribeToUserDeals("u1", () => {});
      subscribeToUserDeals("u1", () => {});
    }).not.toThrow();
    expect(new Set(channelNames).size).toBe(channelNames.length);
  });
});
