/**
 * webAlerts.ts
 * ----------------------------------------------------------------------------
 * يعيد تشغيل Alert.alert على الويب فعليًا. react-native-web@0.21 يجعل
 * Alert.alert دالة فارغة (static alert() {} في exports/Alert/index.js) —
 * لذا كل رسائل النجاح/الفشل في التطبيق كانت تُبتلع صامتة على الويب، وكان
 * المستخدم لا يدرك هل نجحت ضغطته أم لا.
 *
 * هذا الملف يُركَّب مرة واحدة عند الإقلاع (side-effect import من
 * app/_layout.tsx) ويستبدل دالة alert بكائن يسندd إلى نافذة DOM حقيقية
 * (حوار بطراز التطبيق) مع دوران صفّ للتنبيهات المتتالية ودعم أزرار
 * تأكيد/إلغاء/حذف. على غير الويب لا يُغيَّر أي شيء.
 * ----------------------------------------------------------------------------
 */

import { Platform, Alert } from "react-native";

type ButtonStyle = "default" | "cancel" | "destructive";

interface WebAlertButton {
  text?: string;
  onPress?: () => void;
  style?: ButtonStyle;
}

interface QueuedAlert {
  title: string;
  message?: string;
  buttons?: WebAlertButton[];
}

const queue: QueuedAlert[] = [];
let showing = false;
let overlayEl: HTMLDivElement | null = null;

/** مرجع مرن لعناصر الحوار — نستعمل Record لأن TypeScript يرفض خصائص إضافية على HTMLDivElement. */
interface OverlayRef {
  close: () => void;
  box: HTMLDivElement;
  title: HTMLDivElement;
  message: HTMLDivElement;
  actions: HTMLDivElement;
}

const overlayRefs = new WeakMap<HTMLDivElement, OverlayRef>();

function createOverlay(): HTMLDivElement {
  const doc = document;
  const overlay = doc.createElement("div");
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,0.45);" +
    "display:flex;align-items:center;justify-content:center;";
  const box = doc.createElement("div");
  box.style.cssText =
    "min-width:260px;max-width:420px;width:calc(100% - 48px);background:#ffffff;" +
    "border-radius:16px;padding:22px 20px 16px;box-shadow:0 12px 44px rgba(0,0,0,0.28);" +
    "direction:rtl;text-align:right;font-family:system-ui,'Segoe UI',Tahoma,Arial,sans-serif;";

  const cl = "#1a1c1a"; // onSurface
  const cm = "#44474b"; // onSurfaceVariant
  const primary = "#020912"; // primary
  const cancelBg = "#efeeeb"; // surfaceContainer
  const destructive = "#ba1a1a"; // error

  const title = doc.createElement("div");
  title.style.cssText = `font-size:18px;font-weight:700;color:${cl};margin-bottom:10px;line-height:26px;`;

  const message = doc.createElement("div");
  message.style.cssText =
    `font-size:15px;color:${cm};line-height:24px;white-space:pre-wrap;word-break:break-word;display:none;`;

  const actions = doc.createElement("div");
  actions.style.cssText =
    "display:flex;gap:10px;justify-content:flex-start;margin-top:18px;flex-wrap:wrap;";

  box.appendChild(title);
  box.appendChild(message);
  box.appendChild(actions);
  overlay.appendChild(box);

  const close = () => {
    if (!overlayEl) return;
    overlayEl.remove();
    overlayEl = null;
    showing = false;
    showNext();
  };

  overlayRefs.set(overlay, { close, box, title, message, actions });

  doc.body.appendChild(overlay);
  return overlay;
}

/** إنشاء زر وفق النّمط المشابه لأزرار react-native (default/cancel/destructive). */
function makeButton(btn: WebAlertButton, close: () => void): HTMLButtonElement {
  const doc = document;
  const el = doc.createElement("button");
  el.textContent = btn.text ?? "موافق";
  let bg = "#020912";
  let fg = "#ffffff";
  let weight = "600";
  if (btn.style === "cancel") {
    bg = "#efeeeb";
    fg = "#1a1c1a";
    weight = "400";
  } else if (btn.style === "destructive") {
    bg = "#ba1a1a";
    fg = "#ffffff";
  }
  el.style.cssText =
    `border:none;background:${bg};color:${fg};font-size:15px;font-weight:${weight};` +
    "padding:10px 18px;border-radius:10px;cursor:pointer;font-family:inherit;";
  el.onclick = () => {
    close();
    queueMicrotask(() => btn.onPress?.());
  };
  return el;
}

function showNext() {
  if (showing) return;
  if (queue.length === 0) return;
  const item = queue.shift()!;
  showing = true;

  const overlay = createOverlay();
  overlayEl = overlay;
  const ref = overlayRefs.get(overlay)!;
  ref.title.textContent = item.title;
  if (item.message) {
    ref.message.textContent = item.message;
    ref.message.style.display = "";
  }
  const buttons = item.buttons && item.buttons.length > 0 ? item.buttons : [{ text: "موافق" }];
  for (const btn of buttons) {
    ref.actions.appendChild(makeButton(btn, ref.close));
  }
}

function webAlert(title: string, message?: string, buttons?: WebAlertButton[]) {
  if (typeof document === "undefined") return;
  queue.push({ title, message, buttons });
  showNext();
}

function installWebAlertShim() {
  if (Platform.OS !== "web") return;
  if (typeof document === "undefined") return;
  const override = (title: string, message?: string, buttons?: WebAlertButton[]) => {
    webAlert(title, message, buttons);
  };
  try {
    // الدوال الثابتة على class المقترَسة قابلة للكتابة افتراضيًا على الويب.
    // على الجوال (iOS/Android) يبقى Alert.alert الأصلي لأنا لم ندخل هذا الفرع.
    (Alert as unknown as Record<string, unknown>).alert = override;
  } catch {
    // شبكة أمان لمُعطِّلات غير قابلة للكتابة.
    Object.defineProperty(Alert, "alert", {
      value: override,
      writable: true,
      configurable: true,
    });
  }
}

installWebAlertShim();

export {};