import React, { useEffect, useState } from "react";
import { View, Image, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../theme/tokens";

/** ذهبي تمييزي للحسابات المميزة (يُستخدم في الحلقة والشارة). */
export const PREMIUM_GOLD = "#D4AF37";

type Props = {
  /** رابط الصورة (بروفايل شخصي أو شعار مكتب). عند غيابه تُعرض أيقونة بديلة. */
  uri?: string | null;
  /** قياس الصورة بالبكسل. */
  size?: number;
  /** هل الحساب/المكتب مميز؟ → حلقة + شارة ذهبية. */
  premium?: boolean;
  /** أيقونة البديل عند غياب الصورة. */
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  /** شكل الإطار: دائري (بروفايل/لوغو) أو مربّع بحواف ناعمة (مصغّرات). */
  shape?: "circle" | "rounded";
  style?: StyleProp<ViewStyle>;
};

/**
 * PremiumAvatar
 * ----------------------------------------------------------------------------
 * صورة بروفايل/شعار موحّدة مع تمييز ذهبي اختياري للحسابات المميزة. تُعرض الصورة
 * الحقيقية إن وُجدت وإلا أيقونة بديلة، وتظهر الحلقة/الشارة الذهبية دائمًا
 * للحساب المميز حتى لو لم يرفع صورة بعد (فيظل التمييز واضحًا للجميع).
 */
export function PremiumAvatar({
  uri,
  size = 84,
  premium = false,
  icon = "business-outline",
  shape = "circle",
  style,
}: Props) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => { setImageFailed(false); }, [uri]);
  const radius = shape === "circle" ? size / 2 : Math.round(size * 0.22);
  const badgeSize = Math.max(16, Math.round(size * 0.3));

  return (
    <View style={[{ width: size, height: size }, style]}>
      <View
        style={[
          styles.inner,
          {
            width: size,
            height: size,
            borderRadius: radius,
            backgroundColor: colors.surfaceContainerHigh,
          },
          premium && { borderWidth: 3, borderColor: PREMIUM_GOLD },
        ]}
      >
        {uri && !imageFailed ? (
          <Image source={{ uri }} style={styles.image} onError={() => setImageFailed(true)} />
        ) : (
          <Ionicons
            name={icon}
            size={Math.round(size * 0.4)}
            color={premium ? PREMIUM_GOLD : colors.primary}
          />
        )}
      </View>

      {premium && (
        <View
          style={[
            styles.badge,
            {
              width: badgeSize,
              height: badgeSize,
              borderRadius: badgeSize / 2,
            },
          ]}
        >
          <Ionicons name="star" size={Math.round(badgeSize * 0.6)} color={PREMIUM_GOLD} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  inner: {
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  image: { width: "100%", height: "100%", resizeMode: "cover" },
  badge: {
    position: "absolute",
    bottom: -2,
    end: -2,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: PREMIUM_GOLD,
    alignItems: "center",
    justifyContent: "center",
  },
});
