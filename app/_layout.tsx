import React, { useEffect, useRef, useState } from "react";
// طبقة رسائل الويب (Alert.alert) — تُركَّب قبل أي شاشة تستخدم Alert حتى تعمل
// رسائل النجاح/الفشل على الويب (react-native-web يجعل Alert.alert فارغة):
import "../src/lib/webAlerts";
import { Stack, useRouter, useSegments, useRootNavigationState } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { Asset } from "expo-asset";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { I18nManager, LogBox, View, Text, TextInput, Pressable, Image, ImageBackground, StyleSheet, Animated, KeyboardAvoidingView, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useIsArabic } from "../src/lib/language";
import {
  useFonts,
  IBMPlexSansArabic_400Regular,
  IBMPlexSansArabic_600SemiBold,
  IBMPlexSansArabic_700Bold,
} from "@expo-google-fonts/ibm-plex-sans-arabic";
import { colors } from "../src/theme/tokens";
import { DialogProvider } from "../src/components/DialogHost";
import { LivePopupHost } from "../src/components/LivePopupHost";
import { OfflineBanner } from "../src/components/OfflineBanner";
import { registerPushToken, addPushResponseListener } from "../src/lib/pushNotifications";
import { isSupabaseConfigured } from "../src/lib/supabaseClient";
import { setSupabaseCurrentUserId } from "../src/lib/dataService";
import { getDataService } from "../src/lib/dataService";
import { getCurrentSession, onAuthStateChange, signOut } from "../src/lib/authService";
import { REMEMBER_KEY } from "../src/lib/authService";
import { DEV_BYPASS_AUTH } from "../src/lib/devBypass";
import { IS_CONFIG_ERROR, IS_MOCK_MODE } from "../src/lib/appConfig";
import { useT } from "../src/lib/i18n";
import { shouldShowUnverifiedOnTimeout } from "../src/lib/startupGate";
import { isPublicRoute } from "../src/lib/guestGate";
import { initMonitoring } from "../src/lib/monitoring";
import { ErrorBoundary } from "../src/components/ErrorBoundary";

initMonitoring();
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  fetchAccountSetupStatus,
  isSetupDoneFromCache,
  markSetupDoneInCache,
  onAccountSetupCompleted,
  resolveAccountSetupRoute,
  type AccountSetupStatus,
} from "../src/lib/accountSetup";

/**
 * قرار تصميمي مهم بخصوص الاتجاه (RTL):
 * نتحكم بالاتجاه يدويًا في كل شاشة/مكوّن عبر flexDirection: 'row-reverse'
 * و textAlign: 'right' — وهو نهج شائع ومستقر في تطبيقات RN العربية الإنتاجية.
 * بالإضافة لذلك نمنع RTL على مستوى النظام (allowRTL/forceRTL = false) حتى لا
 * يعكس نظام Android تلقائيًا عناصر غير متوقع عكسها (أيقونات الاتجاهات،
 * القوائم، المواضع المطلقة) عندما تكون لغة الجهاز عربية — كانت هذه ملاحظة أن
 * الواجهة "تظهر إنجليزية"/موضع القائمة الأمامي يتعثّر على أجهزة عربية.
 * التنفيذ فوري داخل الجلسة الحالية ولا يتطلب إعادة تشغيل (استنادًا إلى فرضية
 * نسخة كلود التجريبية — راجِعها عند اختبار v5).
 */
I18nManager.allowRTL(false);
I18nManager.forceRTL(false);

// خط نظام أكبر: نسمح بالتكبير حتى 1.3× في كل النصوص والحقول دون كسر
// التخطيطات ذات الارتفاع الثابت (أزرار/شارات) — م18.
(Text as any).defaultProps = { ...(Text as any).defaultProps, maxFontSizeMultiplier: 1.3 };
(TextInput as any).defaultProps = { ...(TextInput as any).defaultProps, maxFontSizeMultiplier: 1.3 };

LogBox.ignoreLogs(["Setting a timer"]); // ضجيج معروف من بعض مكتبات polyfill

// أسباب اختفاء شاشة البداية بسرعة على الجوال: كانت تُخفى تلقائيًا عند أول
// إطار JS حتى لو لم تكن الخطوط والبوابة جاهزتين، فيتلفظ المستخدم وميضًا ثم
// طبقة فارغة ثم محتوى (سبلاش مزدوج قصير). بمنع الإخفاء التلقائي هنا نُبقي
// الشاشة الأصلية ظاهرة حتى نُخفِيها نحن بعد اكتمال الخطوط + فحص الجلسة
// (hideAsync أدناه) — انتقال واحد سلس بلا وميض.
SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    IBMPlexSansArabic_400Regular,
    IBMPlexSansArabic_600SemiBold,
    IBMPlexSansArabic_700Bold,
  });
  const t = useT();
  const isArabic = useIsArabic();

  // بوابة المصادقة — مفعّلة عند ضبط Supabase فعليًا. تُتخطّى فقط في وضع
  // mock الصريح للتطوير (EXPO_PUBLIC_ALLOW_MOCK_DATA=true، انظر appConfig.ts)؛
  // غياب الإعداد في أي بناء آخر = شاشة خطأ إعداد (Fail-Closed) لا تخطّي صامت.
  // ⚠️ وضع تجريبي مؤقت: DEV_BYPASS_AUTH يفتح البوابة بالكامل (تجاوز مؤقت).
  const [authChecked, setAuthChecked] = useState(DEV_BYPASS_AUTH || IS_MOCK_MODE);
  const [hasSession, setHasSession] = useState(DEV_BYPASS_AUTH || IS_MOCK_MODE);
  // بوابة إعداد الحساب بحالة صريحة مرتبطة بالمستخدم الحالي:
  // loading = جواب القاعدة لم يصل بعد (لا تحويل للبطاقة أبدًا في هذه الحالة —
  // كان غياب الكاش على جهاز جديد يُحسب نقصًا فيعلق المؤكد على البطاقة)،
  // complete/incomplete من القاعدة، unknown = خطأ/فراغ (لا يُحسب نقصًا).
  const [setupState, setSetupState] = useState<{
    userId: string | null;
    status: AccountSetupStatus;
  }>({ userId: null, status: DEV_BYPASS_AUTH || IS_MOCK_MODE ? "complete" : "loading" });
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  // جيل الفحص: جواب فحص قديم (مستخدم سابق/إعادة محاولة) لا يقرر المسار.
  const setupCheckGenRef = useRef(0);
  const setupChecked = setupState.status !== "loading";
  const accountSetupDone = setupState.status === "complete" || setupState.status === "unknown";
  const [accountStatus, setAccountStatus] = useState<"active" | "suspended" | "banned" | null>(null);
  // تعذّر التحقق عند انتهاء المهلة (Fail-Closed): لا فرض "active".
  const [authUnverified, setAuthUnverified] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const verifyStateRef = useRef({ authChecked, setupChecked, accountStatus, onWitness: false });
  const segments = useSegments() as string[];
  const router = useRouter();
  const rootNavigationState = useRootNavigationState();

  // ─────────────────────────────────────────────────────────────────
  // حسابات مشتركة لبوابات التنقل وإخفاء السبلاش (تجنّب وميض الشاشات):
  const current = segments[0] as string | undefined;
  const inPreAuthGroup = current === "auth" || current === "onboarding";
  const onRecoveryScreen =
    current === "auth" && (segments[1] === "reset-password" || segments[1] === "confirm");
  const onRestrictedScreen = current === "account-restricted";
  const onAccountSetupScreen = current === "account-setup";
  // مسار الشاهد (ضيف بلا حساب يوقّع عبر رابط دعوة 128-bit) — لا يخضع لبوابة
  // المصادقة: لا ندخّله إلى onboarding ولا نبقيه تحت السبلاش.
  const onWitnessRoute = current === "witness";
  const onPublicRoute = isPublicRoute(segments);
  verifyStateRef.current = { authChecked, setupChecked, accountStatus, onWitness: onWitnessRoute };

  // الشاشات المسموح بها لكل حالة — أي شاشة خارجها تبقى طبقة السبلاش
  // (الناتيفية + طبقة JS فوق الشاشات) ظاهرة حتى توجّه البوابة إلى الوجهة
  // الصحيحة ثم نُخفيها.
  // أي مسار داخل التطبيق مسموح بعد اكتمال الإعداد — القائمة البيضاء القديمة
  // كانت تُبقي السبلاش فوق premium/office-tools/chat… حتى مهلة الـ8 ثوانٍ
  // عند الفتح المباشر/التحديث على تلك الشاشات.
  const allowedScreen = hasSession
    ? setupChecked &&
      (accountSetupDone || onAccountSetupScreen || onRestrictedScreen || onWitnessRoute ||
        (current === "auth" && onRecoveryScreen))
    : inPreAuthGroup || onWitnessRoute || onPublicRoute;

  // شبكة أمان: مهما حدث، لا يبقى المستخدم على السبلاش إلى الأبد (لمنع أي
  // حالة جمود غير متوقعة). كانت المهلة مشروطة باكتمال الأسس (fontsLoaded &&
  // authChecked) — فإذا علِق فحص الجلسة (شبكة معطوبة/بلا مهلة) لم يكن للوقت
  // أن يبدأ بُتةً وظل السبلاش للأبد بلا زر إغلاق ولا إعادة محاولة. الآن
  // المؤقّت يُسلَّح فور التركيب، وعند انتهائه: يُستكمل مسار الضيف بالقوة —
  // نعالج حالة authChecked المزيفة عبر splashEscaped فتُرَكَّب الشجرة حتى لو
  // تعثّرت الخطوط (خط احتياطي للنظام) وتتنقّل البوابة إلى onboarding من تلقاء
  // نفسها، ثم يُخفى السبلاش.
  const [splashEscaped, setSplashEscaped] = useState(false);
  const fontsReady = fontsLoaded || !!fontError || splashEscaped;
  useEffect(() => {
    const timer = setTimeout(() => {
      const v = verifyStateRef.current;
      const exempt = !isSupabaseConfigured || DEV_BYPASS_AUTH || IS_MOCK_MODE || v.onWitness;
      if (shouldShowUnverifiedOnTimeout({ authChecked: v.authChecked, setupChecked: v.setupChecked, accountStatus: v.accountStatus, exempt })) {
        // Fail-Closed: لا فرض active/setupDone — حالة تعذّر مع إعادة محاولة.
        setAuthUnverified(true);
      }
      setSplashEscaped(true);
      SplashScreen.hideAsync().catch(() => {});
      setSplashVisible(false);
    }, 8000);
    return () => clearTimeout(timer);
  }, [fontsLoaded, retryNonce]);
  // ─────────────────────────────────────────────────────────────────

  // طبقة سبلاش JS فوق الشاشات: تُبقي الشعار والاستايل المعتمد ظاهرين منذ
  // أول إطار JS (حتى لو لم تستمر شاشة السبلاش الناتيفية على بعض الأجهزة —
  // ما كان يسبب وميض "الصفحة الرئيسية" قبل ظهور السبلاش). تُخفى فقط بعد
  // اكتمال الأسس وتقرير التوجيه (allowedScreen) — نفس شرط إخفاء الناتيف.
  const [splashVisible, setSplashVisible] = useState(true);
  const splashAnim = useRef(new Animated.Value(1)).current;
  const [splashHideTriggered, setSplashHideTriggered] = useState(false);
  // جاهزية صورة السبلاش (splash.jpg) — لا نُخفي طبقة JS قبل تفكيك شفرتها،
  // وإلا ظهرت خلفية زرقاء فارغة (#12395c) لحظةً ثم انتقل التطبيق (وميض).
  const [splashImageReady, setSplashImageReady] = useState(false);
  // مدة عرض أدنى للسبلاش حتى لا يُخطف الشعار بصريًا عند الإقلاع السريع.
  const [splashMinElapsed, setSplashMinElapsed] = useState(false);

  // إخفاء السبلاش الناتيفية عندما يصبح طور JS المطابق لها جاهزًا — لا فور
  // التركيب. السبب: على Android 12+ يرسم النظام «أيقونة» وسطية (بحد أقصى
  // 288dp) فوق لون خلفية واحد قبل أن تعمل JS، ولا يمكن إلغاؤها (فرض من
  // النظام).
  // فكان إخفاؤها فور التركيب يترك المستخدم يرى أيقونة مصغّرة ثم الصورة
  // الكاملة = نبضة مرئية. الحل: نجعل طور النظام وطور JS متطابقين (نفس
  // الشعار + نفس اللون + نفس المقاس) فيبدوان شاشة واحدة متصلة، ثم تُكشف
  // صورة splash.jpg بتلاشٍ ناعم فوق الشعار.
  useEffect(() => {
    if (!splashImageReady) return;
    SplashScreen.hideAsync().catch(() => {});
  }, [splashImageReady]);

  // تحميل الشعار + صورة السبلاش مسبقًا معًا، وتسليح مدة عرض أدنى: بهذا
  // تبقى طبقة JS مطابقة لما عرضه النظام حتى تُرسم الصور فعلًا (لا فراغ أزرق)
  // وحتى انقضاء المدة الأدنى.
  useEffect(() => {
    let mounted = true;
    const ready = () => { if (mounted) { setSplashImageReady(true); setSplashMinElapsed(true); } };
    Promise.all([
      Asset.fromModule(require("../assets/splash.jpg")).downloadAsync(),
      Asset.fromModule(require("../assets/splash-icon.png")).downloadAsync(),
    ]).then(ready, ready);
    const minTimer = setTimeout(ready, 900);
    return () => { mounted = false; clearTimeout(minTimer); };
  }, []);

  // كشف splash.jpg فوق الشعار بدل استبدال الطبقتين دفعة واحدة: الشعار يطابق
  // ما عرضه النظام للتو، فيبدو الانتقال «تكبير الشعار» لا «قفزة».
  const splashPhotoAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const timer = setTimeout(() => {
      Animated.timing(splashPhotoAnim, {
        toValue: 1,
        duration: 420,
        useNativeDriver: true,
      }).start();
    }, 220);
    return () => clearTimeout(timer);
  }, [splashPhotoAnim]);

  useEffect(() => {
    if (!fontsLoaded || !authChecked || current === undefined || !allowedScreen) return;
    if (!splashImageReady || !splashMinElapsed) return;
    if (splashHideTriggered) return;
    setSplashHideTriggered(true);
    SplashScreen.hideAsync().catch(() => {});
    // إخفاء باهت لطبقة JS، ثم إزالتها من الشجرة (لا تُحجب النقرات بعد ذلك).
    Animated.timing(splashAnim, {
      toValue: 0,
      duration: 250,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setSplashVisible(false);
    });
  }, [fontsLoaded, authChecked, current, allowedScreen, splashHideTriggered, splashAnim, splashImageReady, splashMinElapsed]);
  // ─────────────────────────────────────────────────────────────────

  // متغيّر (معلّق إلغاء) — عند اكتمال المستخدم لشاشة إعداد الحساب تُخبرنا
  // الصفحة فورًا حتى لا تعيد البوابة التوجيه نحو /account-setup (حلقة).
  useEffect(() => {
    return onAccountSetupCompleted(() =>
      setSetupState((prev) => ({ userId: prev.userId, status: "complete" })),
    );
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || DEV_BYPASS_AUTH) return;
    let cancelled = false;

    // فحص حالة إعداد الحساب: ننتظر جواب القاعدة قبل أي تحويل. الكاش المحلي
    // تلميح إيجابي فقط (وجوده = مكتمل)، وغيابه على جهاز جديد ليس نقصًا.
    // يعمل أيضًا عند تبديل المستخدم عبر onAuthStateChange، والجواب المتأخر
    // لمستخدم سابق يُتجاهل بجيل الفحص.
    const checkAccountSetup = async (userId: string) => {
      const gen = ++setupCheckGenRef.current;
      setSetupState({ userId, status: "loading" });
      const cacheDone = await isSetupDoneFromCache(userId).catch(() => false);
      if (cancelled || gen !== setupCheckGenRef.current) return;
      if (cacheDone) {
        setSetupState({ userId, status: "complete" });
        return;
      }
      const status = await fetchAccountSetupStatus(userId).catch(
        () => "unknown" as const,
      );
      if (cancelled || gen !== setupCheckGenRef.current) return;
      setSetupState({ userId, status });
      if (status === "complete") {
        markSetupDoneInCache(userId).catch(() => {});
      }
    };

    getCurrentSession().then(async (session) => {
      if (cancelled) return;

      // «تذكّرني» مطفي: نفحص العلامة مرة واحدة فقط عند الإقلاع (لا عند كل
      // تنقّل). كان الفحص في تأثير يعتمد على segments فيُعاد تسليحه بعد
      // router.replace(الدخول) ويقرأ "0" فيطرد المستخدم فورًا بعد نجاحه.
      // الآن: إن وُجدت جلسة مستعادة والعلامة "0" نخرج الآن ونكمل كضيف.
      if (session?.user?.id) {
        const rememberFlag = await AsyncStorage.getItem(REMEMBER_KEY).catch(() => null);
        if (rememberFlag === "0") {
          await signOut().catch(() => {});
          if (cancelled) return;
          setSupabaseCurrentUserId(null);
          setHasSession(false);
          setSessionUserId(null);
          setSetupState({ userId: null, status: "complete" });
          setAccountStatus("active");
          setAuthChecked(true);
          return;
        }
        if (cancelled) return;
      }

      setSupabaseCurrentUserId(session?.user?.id ?? null, Boolean(session?.user?.is_anonymous));
      setSessionUserId(session?.user?.id ?? null);
      setHasSession(Boolean(session));
      // تسجيل رمز Push لهذا الجهاز (المرحلة 4ب) — يتخطى بصمت إن لم تكتمل
      // حسابات Expo/FCM بعد، ولا يعطّل الإقلاع أبدًا.
      if (session?.user?.id) registerPushToken(session.user.id).catch(() => {});

      if (session?.user?.id) {
        await checkAccountSetup(session.user.id);
      } else {
        setSetupState({ userId: null, status: "complete" }); // لا جلسة → لا إعداد هنا
      }

      setAuthChecked(true);

      if (session?.user?.id) {
        // بوابة الإشراف: نقرأ حالة الحساب فورًا لنطرد المحظور/المعلّق من كل
        // الشاشات إلى شاشة "حسابك مقيد" (على الخادم تبقى كتاباته مرفوضة أيضًا
        // عبر fn_guard_restricted_user — هذه البوابة تحسين تجربة فقط).
        getDataService()
          .getProfile(session.user.id)
          .then((p) => {
            if (cancelled) return;
            setAccountStatus(p?.moderationStatus ?? "active"); setAuthUnverified(false);
          })
          .catch(() => {
            if (!cancelled) setAuthUnverified(true);
          });
      } else {
        setAccountStatus("active");
      }
    }).catch(() => {
      // فحص الجلسة قد يبوء بالفشل (شبكة/خطأ في التهيئة) — لا نُبقي المستخدم
      // على السبلاش؛ نكمل كضيف (onboarding) ويُحاول الدخول لاحقًا.
      if (cancelled) return;
      setHasSession(false);
      setSessionUserId(null);
      setSetupState({ userId: null, status: "complete" });
      setAccountStatus("active");
      setAuthChecked(true);
    });

    const unsubscribe = onAuthStateChange((userId) => {
      if (cancelled) return;
      setHasSession(Boolean(userId));
      setSessionUserId(userId ?? null);
      if (userId) {
        registerPushToken(userId).catch(() => {});
        checkAccountSetup(userId);
        getDataService()
          .getProfile(userId)
          .then((p) => {
            if (cancelled) return;
            setAccountStatus(p?.moderationStatus ?? "active"); setAuthUnverified(false);
          })
          .catch(() => {
            if (!cancelled) setAuthUnverified(true);
          });
      } else {
        setupCheckGenRef.current++;
        setSetupState({ userId: null, status: "complete" });
        setAccountStatus("active");
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [retryNonce]);

  // نقر إشعار Push يفتح الشاشة الصحيحة (مسارات مسموحة فقط — انظر
  // safeNotificationRoute). يُسلَّح بعد جاهزية التنقل حتى لا يضيع التوجيه.
  useEffect(() => {
    if (!rootNavigationState?.key) return;
    return addPushResponseListener((route) => {
      router.push(route as never);
    });
  }, [rootNavigationState?.key, router]);

  // بوابة التنقل الرئيسية — تنقل المستخدم إلى الشاشة الصحيحة.
  useEffect(() => {
    if (!isSupabaseConfigured || !authChecked) return;
    if (!rootNavigationState?.key) return;
    // عند الإقلاع قد تكون segments فارغة لحظةً قبل استقرار المسار الابتدائي
    // (tabs): الحكم عليها كمسار محمي كان يطرد الزائر لتسجيل الدخول (#13).
    if (segments.length === 0) return;

    if (!hasSession && !inPreAuthGroup && !onWitnessRoute && !onPublicRoute) {
      router.replace("/auth/sign-in");
      return;
    }
    // قرار واحد: أثناء التحميل لا تحويل، الناقص فعلًا للبطاقة، والمكتمل
    // (أو تعذّر التحقق) من البطاقة/ما قبل الدخول إلى الرئيسية استبدالًا.
    const target = resolveAccountSetupRoute({
      hasSession,
      status: setupState.status,
      statusUserId: setupState.userId,
      currentUserId: sessionUserId,
      inPreAuthGroup,
      onAccountSetupScreen,
      onRecoveryScreen,
      onWitnessRoute,
    });
    if (target) router.replace(target);
  }, [authChecked, hasSession, setupState, sessionUserId, segments, rootNavigationState?.key]);

  // بوابة الإشراف: حساب محظور/معلّق لا يبقى في أي شاشة من شاشات التطبيق —
  // يُوجَّه (ويُحتجز) في شاشة "حسابك مقيد" حتى تستعيد إدارته صفته أو يخرج.
  useEffect(() => {
    if (!isSupabaseConfigured || !authChecked || !hasSession || accountStatus === null) return;
    if (!rootNavigationState?.key) return;
    if ((accountStatus === "banned" || accountStatus === "suspended") && !onRestrictedScreen && !inPreAuthGroup) {
      router.replace("/account-restricted");
    }
  }, [authChecked, hasSession, accountStatus, segments, rootNavigationState?.key]);

  // ملاحظة: فحص «تذكّرني» انتقل إلى مسار الإقلاع أعلاه (getCurrentSession)
  // ليعمل مرة واحدة عند بدء التطبيق فقط، بدل تأثير يعتمد على segments كان
  // يعيد تسليح نفسه بعد router.replace(الدخول) فيطرد المستخدم فورًا.
  // ─────────────────────────────────────────────────────────────────
  // لا حاجة لبوابة `return null` هنا: الشجرة تُركَّب من أول إطار (طبقة
  // السبلاش فوق كل شيء)، ويُركَّب الـ Stack نفسه عند اكتمال الأسس — هذا
  // ما يضمن بقاء rootNavigationState.key جاهزًا للتوجيه (لا إعادة لجمود
  // السبلاش المعلّق) مع تغطية أية "وميض" بشاشة مقصودة خلف السبلاش.
  // ─────────────────────────────────────────────────────────────────
  // Fail-Closed: بناء بلا إعداد Supabase وبلا علم Mock صريح لا يدخل
  // التطبيق أصلًا — شاشة خطأ إعداد واضحة بدل بيانات وهمية وتخطّي مصادقة.
  if (IS_CONFIG_ERROR) {
    SplashScreen.hideAsync().catch(() => {});
    return (
      <View style={styles.configErrorRoot}>
        <Text style={styles.configErrorTitle}>{t("configError.title")}</Text>
        <Text style={styles.configErrorBody}>{t("configError.body")}</Text>
      </View>
    );
  }

  if (authUnverified && !onWitnessRoute) {
    SplashScreen.hideAsync().catch(() => {});
    return (
      <View style={styles.configErrorRoot}>
        <Text style={styles.configErrorTitle}>{t("startup.unverifiedTitle")}</Text>
        <Text style={styles.configErrorBody}>{t("startup.unverifiedBody")}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => { setAuthUnverified(false); setSplashVisible(true); setRetryNonce((n) => n + 1); }}
          style={styles.retryButton}
        >
          <Text style={styles.retryButtonText}>{t("common.retry")}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ErrorBoundary>
    <View style={styles.root}>
      {/* حماية عامة من تغطية الكيبورد لحقول الكتابة في كل الشاشات:
          على Android (edge-to-edge) لا يكفي adjustResize وحده، فنرفع محتوى
          التطبيق بمقدار ارتفاع الكيبورد (padding). يبقى iOS على معالجاته
          الجزئية في كل شاشة (behavior غير مفعّل هنا) فلا تكرار للتعويض. */}
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === "android" ? "padding" : undefined}
      >
      <SafeAreaProvider>
        <StatusBar style="dark" />
        {fontsReady && authChecked && (
          <DialogProvider>
          <LivePopupHost />
          <OfflineBanner />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.background },
              headerStyle: { backgroundColor: colors.background },
              headerShadowVisible: false,
              headerTitleAlign: "center",
              headerTitleStyle: { fontSize: 17, fontWeight: "700", color: colors.onSurface },
              headerBackVisible: false,
              // زر رجوع موحّد في بداية اتجاه اللغة: يمينًا بسهم لليمين في
              // العربية، يسارًا بسهم لليسار في الإنجليزية (ح6).
              ...(isArabic
                ? {
                    headerRight: () => (
                      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace(hasSession ? "/(tabs)" : "/onboarding"))} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }} accessibilityRole="button" accessibilityLabel={t("signin.back")}>
                        <Ionicons name="arrow-forward" size={22} color={colors.onSurface} />
                      </Pressable>
                    ),
                  }
                : {
                    headerLeft: () => (
                      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace(hasSession ? "/(tabs)" : "/onboarding"))} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }} accessibilityRole="button" accessibilityLabel={t("signin.back")}>
                        <Ionicons name="arrow-back" size={22} color={colors.onSurface} />
                      </Pressable>
                    ),
                  }),
            }}
          >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="account-setup" options={{ headerShown: false }} />
        <Stack.Screen name="account-restricted" options={{ headerShown: false }} />
        <Stack.Screen name="auth/sign-up" options={{ headerShown: true, title: "" }} />
        <Stack.Screen name="auth/sign-in" options={{ headerShown: false }} />
        <Stack.Screen name="auth/forgot-password" options={{ headerShown: true, title: t("route.forgotPassword") }} />
        <Stack.Screen name="auth/reset-password" options={{ headerShown: true, title: t("route.newPassword") }} />
        <Stack.Screen name="auth/confirm" options={{ headerShown: false }} />
        <Stack.Screen name="auth/verify-otp" options={{ headerShown: true, title: "" }} />
        <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
        <Stack.Screen name="listing/[id]" options={{ headerShown: true, title: "" }} />
        <Stack.Screen name="chat/[conversationId]" options={{ headerShown: true, title: t("route.conversation") }} />
        <Stack.Screen name="offer/[dealId]" options={{ headerShown: true, title: t("route.submitOffer") }} />
        <Stack.Screen name="office/[officeId]" options={{ headerShown: true, title: t("route.officePage") }} />
        <Stack.Screen name="lawyer/assign/[dealId]" options={{ headerShown: true, title: t("route.assignLawyer") }} />
        <Stack.Screen name="lawyer/dashboard" options={{ headerShown: true, title: t("route.lawyerDashboard") }} />
        <Stack.Screen name="lawyer/apply" options={{ headerShown: true, title: t("route.lawyerApply") }} />
        <Stack.Screen name="lawyer/verify/[dealId]" options={{ headerShown: true, title: t("route.verifyProperty") }} />
        <Stack.Screen name="review/[dealId]" options={{ headerShown: true, title: t("route.reviewOffice") }} />
        <Stack.Screen name="add-listing" options={{ headerShown: true, title: t("drawer.addListing"), presentation: "modal" }} />
        <Stack.Screen name="location-picker" options={{ headerShown: false, presentation: "modal" }} />
        <Stack.Screen name="my-listings" options={{ headerShown: true, title: t("profile.myListings") }} />
        <Stack.Screen name="edit-listing/[id]" options={{ headerShown: true, title: t("mylistings.menuEdit") }} />
        <Stack.Screen name="request-property" options={{ headerShown: true, title: t("drawer.requestProperty") }} />
        <Stack.Screen name="browse-map" options={{ headerShown: true, title: t("route.browseMap") }} />
        <Stack.Screen name="settings" options={{ headerShown: true, title: t("drawer.settings") }} />
        <Stack.Screen name="deals" options={{ headerShown: true, title: t("profile.myDeals") }} />
        <Stack.Screen name="deal/[dealId]" options={{ headerShown: true, title: t("route.dealDetails") }} />
        <Stack.Screen name="deal/payments/[dealId]" options={{ headerShown: true, title: t("route.dealPayments") }} />
        <Stack.Screen name="deal/meeting/[dealId]" options={{ headerShown: true, title: t("route.dealMeeting") }} />
        <Stack.Screen name="deal/video/[dealId]" options={{ headerShown: true, title: t("route.dealVideo") }} />
        <Stack.Screen name="contract/[dealId]" options={{ headerShown: true, title: t("route.contract") }} />
        <Stack.Screen name="document/[docId]" options={{ headerShown: false }} />
        <Stack.Screen name="witness/[token]" options={{ headerShown: true, title: t("route.witness") }} />
        <Stack.Screen name="listing/documents/[listingId]" options={{ headerShown: true, title: t("route.listingDocuments") }} />
        <Stack.Screen name="notifications" options={{ headerShown: true, title: t("route.notifications") }} />
        <Stack.Screen name="legal/terms" options={{ headerShown: true, title: t("route.legalTerms") }} />
        <Stack.Screen name="legal/privacy" options={{ headerShown: true, title: t("route.legalPrivacy") }} />
        <Stack.Screen name="offices" options={{ headerShown: true, title: t("home.officesTitle") }} />
        <Stack.Screen name="lawyers" options={{ headerShown: true, title: t("home.lawyersTitle") }} />
        <Stack.Screen name="lawyer/[id]" options={{ headerShown: true, title: t("route.lawyerPage") }} />
        <Stack.Screen name="lawyer-review/[dealId]" options={{ headerShown: true, title: t("route.lawyerReview") }} />
        <Stack.Screen name="report" options={{ headerShown: true, title: t("route.reportViolation") }} />
        <Stack.Screen name="admin/index" options={{ headerShown: true, title: t("route.adminPanel") }} />
        <Stack.Screen name="staff/whatsapp" options={{ headerShown: true, title: t("route.whatsappConsole") }} />
        <Stack.Screen name="office-tools" options={{ headerShown: true, title: t("officeTools.title") }} />
        <Stack.Screen name="support" options={{ headerShown: true, title: t("premium.supportEntry") }} />
        <Stack.Screen
          name="agreement"
          options={{ headerShown: true, title: t("settings.terms"), presentation: "modal" }}
        />
        <Stack.Screen
          name="premium"
          options={{ headerShown: true, title: t("profile.premium"), presentation: "modal" }}
        />
        </Stack>
        </DialogProvider>
        )}
        {splashVisible && (
          <Animated.View
            style={[styles.splashOverlay, { opacity: splashAnim }]}
            pointerEvents="none"
          >
            <View style={styles.splashLogoBox}>
              <Image
                source={require("../assets/splash-icon.png")}
                style={styles.splashLogo}
                resizeMode="contain"
              />
            </View>
            <Animated.View
              style={[StyleSheet.absoluteFill, { opacity: splashPhotoAnim }]}
              pointerEvents="none"
            >
              <ImageBackground
                source={require("../assets/splash.jpg")}
                resizeMode="cover"
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          </Animated.View>
        )}
      </SafeAreaProvider>
      </KeyboardAvoidingView>
    </View>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  configErrorRoot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    backgroundColor: colors.background,
  },
  configErrorTitle: { fontSize: 22, fontWeight: "700", textAlign: "center", marginBottom: 12, color: colors.onSurface },
  configErrorBody: { fontSize: 16, lineHeight: 26, textAlign: "center", marginBottom: 16, color: colors.onSurfaceVariant },
  retryButton: { backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 28, paddingVertical: 14 },
  retryButtonText: { color: "#ffffff", fontSize: 16, fontWeight: "700", textAlign: "center" },
  configErrorCode: { fontSize: 12, textAlign: "center", opacity: 0.6 },
  // backgroundColor يطابق @color/splashscreen_background في app.json (#306799)
  // وهو لون أعلى صورة splash.jpg — فلا يوجد اختلاف لون بين أيقونة النظام
  // وطبقة JS ولا بين الطبقة وبداية الصورة.
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 1000,
    elevation: 12,
    backgroundColor: "#306799",
    alignItems: "center",
    justifyContent: "center",
  },
  // 180dp = نفس android.imageWidth في app.json (الشعار داخل canvas 288dp الذي
  // يستخدمه النظام) → نفس الحجم ونفس الوسط، فالتطابق تام.
  splashLogoBox: { width: 180, height: 180 },
  splashLogo: { width: 180, height: 180 },
});
