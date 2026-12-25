import {
  mergeRealtimeMessage,
  safeNotificationRoute,
  sanitizePushText,
  buildPushMessages,
  deadPushTokens,
  decidePushRegistration,
  isExpoPushToken,
} from "../realtimePush";
import type { Message } from "../types";

function msg(id: string, createdAt: string, conversationId = "c1", body = "hi"): Message {
  return { id, conversationId, senderId: "u1", body, createdAt, flaggedForReview: false };
}

describe("mergeRealtimeMessage", () => {
  const base = [msg("m1", "2026-11-01T10:00:00Z"), msg("m3", "2026-11-01T10:02:00Z")];

  it("inserts a new incoming message in chronological position", () => {
    const out = mergeRealtimeMessage(base, msg("m2", "2026-11-01T10:01:00Z"), "c1");
    expect(out.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
  });

  it("does not duplicate my own message returning over realtime", () => {
    const out = mergeRealtimeMessage(base, msg("m3", "2026-11-01T10:02:00Z", "c1", "edited"), "c1");
    expect(out).toHaveLength(2);
    expect(out[1].body).toBe("edited");
  });

  it("ignores messages from another conversation", () => {
    const out = mergeRealtimeMessage(base, msg("m9", "2026-11-01T10:03:00Z", "other"), "c1");
    expect(out.map((m) => m.id)).toEqual(["m1", "m3"]);
  });

  it("breaks createdAt ties by id, matching pagination order", () => {
    const out = mergeRealtimeMessage(
      [msg("b", "2026-11-01T10:00:00Z")],
      msg("a", "2026-11-01T10:00:00Z"),
      "c1"
    );
    expect(out.map((m) => m.id)).toEqual(["a", "b"]);
  });
});

describe("safeNotificationRoute", () => {
  it("allows known in-app routes", () => {
    expect(safeNotificationRoute("/chat/abc-123")).toBe("/chat/abc-123");
    expect(safeNotificationRoute("/deal/d1")).toBe("/deal/d1");
    expect(safeNotificationRoute("/deal/payments/d1")).toBe("/deal/payments/d1");
    expect(safeNotificationRoute("/deal/meeting/d1")).toBe("/deal/meeting/d1");
    expect(safeNotificationRoute("/notifications")).toBe("/notifications");
    expect(safeNotificationRoute("/deals")).toBe("/deals");
    expect(safeNotificationRoute("/support")).toBe("/support");
    expect(safeNotificationRoute("/premium")).toBe("/premium");
    expect(safeNotificationRoute("/lawyer/dashboard")).toBe("/lawyer/dashboard");
    expect(safeNotificationRoute("/admin?section=lawyers&item=abc-123")).toBe("/admin?section=lawyers&item=abc-123");
  });

  it("rejects external, protocol-relative, query and traversal links", () => {
    expect(safeNotificationRoute("https://evil.example/chat/x")).toBeNull();
    expect(safeNotificationRoute("//evil.example")).toBeNull();
    expect(safeNotificationRoute("/chat/x?next=https://evil.example")).toBeNull();
    expect(safeNotificationRoute("/chat/../admin")).toBeNull();
    expect(safeNotificationRoute("/admin")).toBeNull();
    expect(safeNotificationRoute("/admin?section=lawyers&item=../x")).toBeNull();
    expect(safeNotificationRoute("/support?next=https://evil.example")).toBeNull();
    expect(safeNotificationRoute("chat/x")).toBeNull();
    expect(safeNotificationRoute(null)).toBeNull();
    expect(safeNotificationRoute(undefined)).toBeNull();
  });
});

describe("sanitizePushText", () => {
  it("redacts phone-like digit runs and urls, keeps short amounts", () => {
    expect(sanitizePushText("اتصل على +249 912 345 678 الآن")).not.toContain("912");
    expect(sanitizePushText("رابط https://example.com/x هنا")).not.toContain("example.com");
    expect(sanitizePushText("عرض بقيمة 5000")).toContain("5000");
  });

  it("truncates long text", () => {
    expect(sanitizePushText("ا".repeat(300)).length).toBeLessThanOrEqual(140);
  });
});

describe("buildPushMessages", () => {
  const notification = {
    id: "n1",
    type: "message" as const,
    title: "رسالة جديدة",
    body: "رقمي 0912345678",
    link: "/chat/c1",
  };

  it("builds one message per unique valid token with safe deep link", () => {
    const out = buildPushMessages(notification, [
      "ExponentPushToken[abc123]",
      "ExponentPushToken[abc123]",
      "not-a-token",
      "ExpoPushToken[xyz_9]",
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].data.url).toBe("/chat/c1");
    expect(out[0].priority).toBe("high");
    expect(out[0].body).not.toContain("0912345678");
  });

  it("falls back to /notifications for unsafe links", () => {
    const out = buildPushMessages(
      { ...notification, link: "https://evil.example" },
      ["ExponentPushToken[abc123]"]
    );
    expect(out[0].data.url).toBe("/notifications");
  });

  it("validates expo token format", () => {
    expect(isExpoPushToken("ExponentPushToken[abc]")).toBe(true);
    expect(isExpoPushToken("fcm-token-123")).toBe(false);
  });
});

describe("deadPushTokens", () => {
  it("extracts DeviceNotRegistered tokens by position", () => {
    const sent = [{ to: "ExponentPushToken[a]" }, { to: "ExponentPushToken[b]" }];
    const tickets = [
      { status: "ok", id: "1" },
      { status: "error", details: { error: "DeviceNotRegistered" } },
    ];
    expect(deadPushTokens(sent, tickets)).toEqual(["ExponentPushToken[b]"]);
    expect(deadPushTokens(sent, null)).toEqual([]);
  });
});

describe("decidePushRegistration", () => {
  const ok = {
    platform: "android",
    supabaseConfigured: true,
    projectId: "proj-1",
    permissionStatus: "granted",
    userId: "u1",
  };

  it("registers when everything is ready", () => {
    expect(decidePushRegistration(ok)).toEqual({ action: "register" });
    expect(decidePushRegistration({ ...ok, permissionStatus: "undetermined" })).toEqual({
      action: "request-permission",
    });
  });

  it("skips gracefully without projectId (accounts not set up yet)", () => {
    expect(decidePushRegistration({ ...ok, projectId: null })).toEqual({
      action: "skip",
      reason: "no-project-id",
    });
    expect(decidePushRegistration({ ...ok, projectId: "  " })).toEqual({
      action: "skip",
      reason: "no-project-id",
    });
  });

  it("skips on web, mock, denied permission and missing user", () => {
    expect(decidePushRegistration({ ...ok, platform: "web" })).toEqual({ action: "skip", reason: "web" });
    expect(decidePushRegistration({ ...ok, supabaseConfigured: false })).toEqual({ action: "skip", reason: "mock" });
    expect(decidePushRegistration({ ...ok, permissionStatus: "denied" })).toEqual({
      action: "skip",
      reason: "permission-denied",
    });
    expect(decidePushRegistration({ ...ok, userId: null })).toEqual({ action: "skip", reason: "no-user" });
  });
});
