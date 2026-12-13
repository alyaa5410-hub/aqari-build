import { Platform, Alert } from "react-native";
import { translate } from "./i18n";
import { getCurrentLanguage } from "./language";

/**
 * dialogs.ts — جسر الحوارات الموحّد للتطبيق.
 * ----------------------------------------------------------------------------
 * يوفر دالتين متوافقتين عبر المنصات:
 *   - confirmAndRun(title, message, confirmLabel, onConfirm)
 *   - notifyAlert(title, message?, variant?)
 *
 * يرتبط المكوّن <DialogProvider> (src/components/DialogHost.tsx) بهذا الجسر
 * عبر registerDialogBridge فتُعرض الرسائل في نافذة بتصميم التطبيق (الهوية
 * البصرية بدل نوافذ المتصفح/النظام) على كل المنصات. وقبل اكتمال تركيب
 * المزوّد (أو خارجه في الاختبارات) يبقى سلوك احتياطي أصلي:
 *   - الويب: window.alert / window.confirm
 *   - الجوال: Alert.alert أصلي
 * ----------------------------------------------------------------------------
 */

export type DialogVariant = "success" | "error" | "info";

export interface DialogBridge {
  notify: (title: string, message?: string, variant?: DialogVariant) => void;
  confirm: (
    title: string,
    message: string,
    confirmLabel: string,
    onConfirm: () => void,
    destructive: boolean
  ) => void;
}

let bridge: DialogBridge | null = null;

/** يربط مكوّن عرض الحوارات (DialogProvider). */
export function registerDialogBridge(b: DialogBridge): void {
  bridge = b;
}

/** فكّ الربط عند إزالة المزوّد — حتى لا تذهب الحوارات لمكوّن ميت. */
export function unregisterDialogBridge(b: DialogBridge): void {
  if (bridge === b) bridge = null;
}

/**
 * تأكيد إجراء من المستخدم.
 * مع المزوّد: نافذة بتصميم التطبيق (زرا إلغاء + تأكيد). بدونه: window.confirm
 * على الويب، و Alert.alert بأزرار على الجوال.
 */
export function confirmAndRun(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void,
  // افتراضيًا مدمّر (توافق مع المستدعين القدامى: حذف/حظر…)؛ مرّر false
  // صراحةً للإجراءات الإيجابية (اعتماد/استعادة/منح) حتى لا تظهر حمراء.
  destructive: boolean = true
) {
  if (bridge) {
    bridge.confirm(title, message, confirmLabel, onConfirm, destructive);
    return;
  }
  if (Platform.OS === "web") {
    if (typeof window !== "undefined" && window.confirm(`${title}\n${message}`)) {
      onConfirm();
    }
    return;
  }
  Alert.alert(title, message, [
    { text: translate(getCurrentLanguage(), "dialog.cancel"), style: "cancel" },
    { text: confirmLabel, style: destructive ? "destructive" : "default", onPress: onConfirm },
  ]);
}

/** تنبيه إعلامي. مع المزوّد: نافذة بتصميم التطبيق؛ بدونه سلوك أصلي. */
export function notifyAlert(title: string, message?: string, variant?: DialogVariant) {
  if (bridge) {
    bridge.notify(title, message, variant);
    return;
  }
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") {
      window.alert(`${title}${message ? `\n\n${message}` : ""}`);
    }
    return;
  }
  Alert.alert(title, message);
}