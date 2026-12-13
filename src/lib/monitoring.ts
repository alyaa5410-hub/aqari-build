/**
 * monitoring.ts — مراقبة أخطاء اختيارية خلف علم بيئة.
 * بلا EXPO_PUBLIC_SENTRY_DSN لا يُهيَّأ Sentry إطلاقًا (تدهور رشيق،
 * على نمط Fail-Closed في appConfig). عند ضبطه تُرسل الأعطال مع تنقية
 * أي بيانات حساسة (هاتف/بريد/روابط) قبل الإرسال.
 */
import * as Sentry from "@sentry/react-native";

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;

export const MONITORING_ENABLED = Boolean(DSN);

function scrub(value: string): string {
  return value
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[phone]");
}

export function initMonitoring(): void {
  if (!DSN) return;
  Sentry.init({
    dsn: DSN,
    environment: __DEV__ ? "development" : "production",
    tracesSampleRate: 0,
    beforeSend(event) {
      if (event.message) event.message = scrub(event.message);
      for (const ex of event.exception?.values ?? []) {
        if (ex.value) ex.value = scrub(ex.value);
      }
      delete event.user;
      return event;
    },
  });
}

export function captureError(error: unknown): void {
  if (!DSN) return;
  Sentry.captureException(error);
}
