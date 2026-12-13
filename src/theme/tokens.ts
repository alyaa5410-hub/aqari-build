/**
 * theme/tokens.ts
 * مأخوذة حرفيًا من DESIGN.md (نظام تصميم Stitch: "Premium Saudi Real Estate
 * Interface") حتى تبقى الواجهة متطابقة تمامًا مع screen.png / code.html
 * الأصليين.
 */

export const colors = {
  surface: "#faf9f6",
  surfaceDim: "#dbdad7",
  surfaceBright: "#faf9f6",
  surfaceContainerLowest: "#ffffff",
  surfaceContainerLow: "#f4f3f0",
  surfaceContainer: "#efeeeb",
  surfaceContainerHigh: "#e9e8e5",
  surfaceContainerHighest: "#e3e2df",
  onSurface: "#1a1c1a",
  onSurfaceVariant: "#44474b",
  inverseSurface: "#2f312f",
  inverseOnSurface: "#f2f1ee",
  outline: "#74777c",
  outlineVariant: "#c4c6cb",
  primary: "#020912",
  onPrimary: "#ffffff",
  primaryContainer: "#17212b",
  secondary: "#765a26", // Sandy Gold (نصي/حدود)
  onSecondary: "#ffffff",
  secondaryContainer: "#fed798",
  onSecondaryContainer: "#785c29",
  error: "#ba1a1a",
  onError: "#ffffff",
  errorContainer: "#ffdad6",
  onErrorContainer: "#93000a",
  background: "#faf9f6",
  onBackground: "#1a1c1a",
  success: "#2e7d32", // Forest Green — "متاح"/صفقات ناجحة
} as const;

export const typography = {
  displayHero: { fontSize: 34, fontWeight: "700" as const, lineHeight: 44 },
  headlineLg: { fontSize: 24, fontWeight: "700" as const, lineHeight: 32 },
  headlineMd: { fontSize: 20, fontWeight: "600" as const, lineHeight: 28 },
  bodyLg: { fontSize: 18, fontWeight: "400" as const, lineHeight: 26 },
  bodyMd: { fontSize: 16, fontWeight: "400" as const, lineHeight: 24 },
  priceLg: { fontSize: 22, fontWeight: "700" as const, lineHeight: 28, letterSpacing: 0.4 },
  labelSm: { fontSize: 12, fontWeight: "600" as const, lineHeight: 16 },
} as const;

export const fontFamily = {
  // يجب تحميل الخط عبر expo-font في app/_layout.tsx (انظر الملف).
  regular: "IBMPlexSansArabic_400Regular",
  semibold: "IBMPlexSansArabic_600SemiBold",
  bold: "IBMPlexSansArabic_700Bold",
};

export const radius = {
  sm: 4,
  DEFAULT: 8,
  md: 12,
  lg: 16,
  xl: 24,
  full: 9999,
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 40,
  containerMargin: 20,
  gutter: 16,
};
