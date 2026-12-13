import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, StyleSheet, Image, Pressable, Animated } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import { StatusBar } from "expo-status-bar";

/**
 * شاشة الافتتاح + الترحيب — تطابق تصميم stitch_ (3).zip (code.html / screen.png):
 * "Splash & Onboarding". تتكوّن من:
 *  1) Splash: خلفية فحمية داكنة مع الشعار (عـقــاري / LUXURY LIVING) يبدأ ببطء.
 *  2) Onboarding: صورة فيلا فاخرة بملء الشاشة مع سكرم متدرّج، شريط علوي
 *     (العلامة + زر "تخطي")، ومحتوى سفلي (عنوان + نقاط الترقيم + زر "ابدأ الآن").
 *
 * يُفتح التطبيق على هذه الشاشة لغير المسجّلين، ومنها ينتقل المستخدم إلى
 * تسجيل الدخول (رابط CTA أو تخطي). البوابة في app/_layout.tsx تعامل هذا
 * المسار كجزء من مجموعة ما قبل المصادقة.
 */

const brand = {
  bg: "#020912",
  gold: "#C9A66B",
  white75: "rgba(255,255,255,0.75)",
  white40: "rgba(255,255,255,0.40)",
  white10: "rgba(255,255,255,0.10)",
};

const VILLA_IMAGE_URI = require("../assets/villa-hero.jpg");
const SPLASH_IMAGE_URI = require("../assets/splash.jpg");
const LOGO_MARK_URI = require("../assets/logo-mark.png");

export default function OnboardingScreen() {
  const router = useRouter();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const insets = useSafeAreaInsets();
  const [splashGone, setSplashGone] = useState(false);
  const splashOpacity = useRef(new Animated.Value(1)).current;
  const splashScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const timer = setTimeout(() => {
      Animated.parallel([
        Animated.timing(splashOpacity, {
          // تبقى الشاشة الأولى ظاهرة أطول قليلًا ثم تتلاشى بانسيابية — كانت
          // تنتهي أسرع مما تطيقه عين المستخدم (شكوى «الصورة تختفي بسرعة»).
          toValue: 0,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(splashScale, {
          toValue: 1.04,
          duration: 900,
          useNativeDriver: true,
        }),
      ]).start(() => setSplashGone(true));
    }, 1600);
    return () => clearTimeout(timer);
  }, [splashOpacity, splashScale]);

  const goToSignIn = () => router.replace("/auth/sign-in");

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <StatusBar style="light" />
      {/* الخلفية: فيلا فاخرة بملء الشاشة + سكرم متدرّج */}
      <Image source={VILLA_IMAGE_URI} style={styles.imgFill} resizeMode="cover" />
      <LinearGradient
        colors={["rgba(2,9,18,0.55)", "rgba(2,9,18,0.25)", "rgba(2,9,18,0.92)"]}
        locations={[0, 0.45, 1]}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={["rgba(0,0,0,0.45)", "rgba(0,0,0,0)"]}
        style={[StyleSheet.absoluteFill, { height: 140 }]}
      />

      {/* الشريط العلوي: العلامة | تخطي */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <Image source={LOGO_MARK_URI} style={styles.brandLogo} resizeMode="contain" />
          <Text style={styles.brandText}>{t("home.title")}</Text>
        </View>
        <Pressable
          style={({ pressed }) => [styles.skipButton, pressed && { opacity: 0.7 }]}
          onPress={goToSignIn}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("onboarding.skip")}
        >
          <Text style={styles.skipText}>{t("onboarding.skip")}</Text>
        </Pressable>
      </View>

      {/* المحتوى السفلي */}
      <View style={[styles.bottomContent, { paddingBottom: insets.bottom + 32 }]}>
        <View style={styles.hero}>
          <Text style={styles.heroTitle}>{t("onboarding.heroTitle")}</Text>
          <Text style={styles.heroSubtitle}>{t("onboarding.heroSubtitle")}</Text>
          <View style={styles.safeRow}>
            <Ionicons name="shield-checkmark-outline" size={18} color={brand.gold} />
            <Text style={styles.safeText}>{t("onboarding.safeDeal")}</Text>
          </View>
        </View>

        <Pressable
          style={({ pressed }) => [styles.cta, pressed && { opacity: 0.92, transform: [{ scale: 0.98 }] }]}
          onPress={goToSignIn}
          accessibilityRole="button"
          accessibilityLabel={t("onboarding.startNow")}
        >
          <Text style={styles.ctaText}>{t("onboarding.startNow")}</Text>
          <Ionicons name={isArabic ? "arrow-back" : "arrow-forward"} size={18} color={brand.bg} />
        </Pressable>
      </View>

      {/* شاشة الافتتاح (Splash) — خلفية أفق الرياض الحقيقية + شعار المنصة */}
      {!splashGone && (
        <Animated.View
          style={[
            styles.splash,
            { opacity: splashOpacity },
          ]}
          pointerEvents="none"
        >
          <Image source={SPLASH_IMAGE_URI} style={styles.imgFill} resizeMode="cover" />
          <LinearGradient
            colors={["rgba(2,9,18,0.25)", "rgba(2,9,18,0.35)", "rgba(2,9,18,0.60)"]}
            locations={[0, 0.5, 1]}
            style={StyleSheet.absoluteFill}
          />
          <Animated.View style={[styles.splashInner, { transform: [{ scale: splashScale }] }]}>
            <Image source={LOGO_MARK_URI} style={styles.splashLogo} resizeMode="contain" />
            <Text style={styles.splashTitle}>{t("onboarding.splashTitle")}</Text>
            <Text style={styles.splashTagline}>{t("onboarding.splashTagline")}</Text>
          </Animated.View>
        </Animated.View>
      )}
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: brand.bg },
  imgFill: {
    ...StyleSheet.absoluteFill,
    width: "100%",
    height: "100%",
  },
  topBar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 24,
    paddingTop: 14,
  },
  brandRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 8 },
  skipButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 999, backgroundColor: "rgba(0,0,0,0.35)", borderWidth: 1, borderColor: brand.white10 },
  skipText: { color: "#fff", fontSize: 13, fontWeight: "600" },
  brandLogo: {
    width: 26,
    height: 18,
  },
  brandText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "300",
    letterSpacing: isArabic ? 0 : 2,
  },
  bottomContent: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    paddingHorizontal: 28,
    gap: 28,
  },
  hero: { alignItems: "center", gap: 10, width: "100%", maxWidth: 360 },
  heroTitle: {
    color: "#fff",
    fontSize: 26,
    fontWeight: "300",
    letterSpacing: isArabic ? 0 : 1,
    lineHeight: 36,
    textAlign: "center",
  },
  heroSubtitle: {
    color: "#fff",
    fontSize: 15,
    lineHeight: 24,
    textAlign: "center",
  },
  safeRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "center", maxWidth: "100%", gap: 8, backgroundColor: "rgba(0,0,0,0.35)", borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  safeText: { color: "#fff", fontSize: 12, fontWeight: "600", textAlign: "center", flexShrink: 1 },
  cta: {
    width: "100%",
    maxWidth: 320,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    minHeight: 56,
    paddingVertical: 16,
    borderRadius: 999,
    backgroundColor: "#fff",
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  ctaText: { fontSize: 16, fontWeight: "600", color: brand.bg },
  splash: {
    ...StyleSheet.absoluteFill,
    backgroundColor: brand.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  splashInner: { alignItems: "center" },
  splashLogo: { width: 132, height: 92, marginBottom: 20 },
  splashTitle: {
    color: "#fff",
    fontSize: 22,
    fontWeight: "600",
    letterSpacing: isArabic ? 0 : 1,
    textAlign: "center",
  },
  splashTagline: {
    color: brand.white75,
    fontSize: 12,
    letterSpacing: isArabic ? 0 : 1,
    marginTop: 8,
    textAlign: "center",
    fontWeight: "300",
  },
  });
}