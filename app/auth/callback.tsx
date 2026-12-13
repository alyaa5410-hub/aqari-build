import React, { useEffect } from "react";
import { View, Text, ActivityIndicator, Platform, Linking, Pressable } from "react-native";
import { useRouter } from "expo-router";
import { supabase, isSupabaseConfigured } from "../../src/lib/supabaseClient";
import { getCurrentSession } from "../../src/lib/authService";
import { useT } from "../../src/lib/i18n";

/**
 * مسار استقبال العودة بعد مصادقة OAuth (Google / Facebook / Apple).
 *
 * الويب:
 *   المتصفح يعود إلى الرابط في قائمة Redirect URLs، وsupabase-js (مع
 *   detectSessionInUrl) يتبادل التوكن تلقائيًا ويبث SIGNED_IN — نكتفي هنا
 *   بالتأكد من وجود الجلسة.
 *
 * الجوال (Android/iOS):
 *   لا يوجد window.location ولا detection تلقائي في React Native، لذا عند
 *   عودة المتصفح يكون التطبيق قد وُجد عبر رابط عميق من نوع:
 *     aqari://auth/callback?code=<pkce-code>&...   (تدفق PKCE — الافتراضي)
 *     aqari://auth/callback#access_token=...&...   (تدفق ضمني — نادر)
 *   ونحن من نلتقط الرابط ونُكمل التبادل بأنفسنا عبر exchangeCodeForSession
 *   أو setSession، ثم تتكفل بوابة app/_layout.tsx بنقل المستخدم إلى (tabs).
 *   —— هذا كان مكمن المشكلة السابق: الشاشة كانت تنتظر 900ms ثم تستدعي
 *   getSession فقط وتعيده لشاشة الدخول دون أي تبادل، فكانت مصادقة Google
 *   «تنجح» في المتصفح ثم يجد المستخدم نفسه بلا جلسة عند العودة.
 */
export default function AuthCallbackScreen() {
  const router = useRouter();
  const t = useT();

  useEffect(() => {
    if (!isSupabaseConfigured) {
      router.replace("/(tabs)");
      return;
    }

    let cancelled = false;
    let subscription: { remove: () => void } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = (signedIn: boolean) => {
      // إن وُجدت جلسة فستتحرك البوابة إلى (tabs) من تلقاء نفسها؛ إن لم
      // تُوجد (رفض المستخدم أو فشل التبادل) نعيده لشاشة الدخول.
      if (!cancelled && !signedIn) router.replace("/auth/sign-in");
    };

    // يحاول إكمال الجلسة من رابط عودة (cold start أو warm start) ويُعيد
    // true إذا نجح التبادل فعليًا.
    const completeFromUrl = async (url: string | null): Promise<boolean> => {
      if (!url) return false;
      const afterHash = url.split("#")[1] ?? "";
      const afterQuery = (url.split("?")[1] ?? "").split("#")[0];
      // الخطأ قد يأتي في الاستعلام والتوكن في الـ fragment (أو العكس) — ادمجهما.
      const params = new URLSearchParams(afterQuery);
      new URLSearchParams(afterHash).forEach((v, k) => { if (!params.has(k)) params.set(k, v); });
      const code = params.get("code");
      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");
      const error = params.get("error");

      if (error) return false; // المستخدم تراجع عن الموافقة في صفحة المزوّد
      if (code) {
        try {
          await supabase.auth.exchangeCodeForSession(code);
          return true;
        } catch {
          return false;
        }
      }
      if (accessToken && refreshToken) {
        try {
          await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
          return true;
        } catch {
          return false;
        }
      }
      return false;
    };

    // (1) قد تكون الجلسة اكتملت بالفعل — وخاصة على الويب عبر
    //     detectSessionInUrl التلقائي.
    // (2) الجوال — بدء بارد: التطبيق فُتح مباشرة عبر الرابط العميق.
    // (3) الجوال — بدء دافئ (new intent عبر onNewIntent على أندرويد).
    // (4) مهلة أمان: ١٠ ثوانٍ ثم إعادة المستخدم للدخول.
    // ملاحظة: كانت الدالة async تُركِّز هذه التنظيفات في دالة إرجاع thenable
    // يرميها init().catch(...) فكان المستمع يُضاف في كل تركيب ولا يُزال أبدًا —
    // بعد زيارات متعددة يتضاعف تفاعل كل رابط عميق (تبادل code متكرر يفشل).
    // الآن المستمع والمؤقّت مملوكان بواسطة الـ effect نفسه ويُزالان في cleanup.
    const init = async () => {
      const session = await getCurrentSession().catch(() => null);
      if (cancelled) return;
      if (session?.user) return done(true);

      const initialUrl = await Linking.getInitialURL().catch(() => null);
      if (cancelled) return;
      if (initialUrl) {
        const ok = await completeFromUrl(initialUrl);
        if (cancelled) return;
        if (ok) return done(true);
      }

      if (cancelled) return;
      subscription = Linking.addEventListener("url", (event) => {
        completeFromUrl(event.url).then((ok) => {
          if (ok) done(true);
        });
      });
      timer = setTimeout(() => done(false), 10000);
    };

    init().catch(() => done(false));
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      subscription?.remove();
    };
  }, [router]);

  return (
    <View style={styles.screen}>
      <ActivityIndicator size="large" color="#C9A66B" />
      <Text style={styles.text}>{t("authcallback.signingIn")}</Text>
      {Platform.OS !== "web" ? (
        <Text style={styles.sub}>{t("authcallback.manualReturn")}</Text>
      ) : null}
      <Pressable
        style={styles.backButton}
        onPress={() => router.replace("/auth/sign-in")}
        accessibilityRole="button"
        accessibilityLabel={t("confirm.backToSignIn")}
      >
        <Text style={styles.backText}>{t("confirm.backToSignIn")}</Text>
      </Pressable>
    </View>
  );
}

const styles = {
  screen: {
    flex: 1,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: "#020912",
    gap: 14,
    padding: 24,
  },
  text: { color: "#fff", fontSize: 14, fontWeight: "600" as const, textAlign: "center" as const },
  backButton: { minHeight: 48, justifyContent: "center" as const, paddingHorizontal: 20, borderRadius: 999, borderWidth: 1, borderColor: "rgba(255,255,255,0.25)" },
  backText: { color: "#fff", fontSize: 13, fontWeight: "600" as const },
  sub: { color: "rgba(255,255,255,0.6)", fontSize: 12, textAlign: "center" as const },
};