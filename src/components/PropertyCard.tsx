import React, { useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { thumbnailUrlFor } from "../lib/offlineCore";
import { Ionicons } from "@expo/vector-icons";
import { colors, radius, spacing, typography } from "../theme/tokens";
import { formatPrice } from "../lib/format";
import { isCurrentlyFeatured } from "../lib/featured";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";
import type { Listing } from "../lib/types";

interface Props {
  listing: Listing;
  onPress: () => void;
  isFavorited?: boolean;
  onToggleFavorite?: () => void;
  /** إعلان صادر عن مكتب/شركة مميزة → تُعرض شارة "مكتب موثّق". */
  isPremiumOffice?: boolean;
  /** طريقة العرض: بطاقة التمرير الأفقي الافتراضية، أو خلية شبكية (نتيجتان في
   * الصف)، أو بطاقة قائمة بعرض كامل — استجابةً لمرونة عرض البحث. */
  variant?: "horizontal-scroll" | "grid" | "list";
}

export function PropertyCard({ listing, onPress, isFavorited, onToggleFavorite, isPremiumOffice, variant = "horizontal-scroll" }: Props) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const imageHeight = variant === "grid" ? 130 : variant === "list" ? 168 : 180;
  const originalImage = listing.coverImage ?? listing.images[0];
  const thumbImage = thumbnailUrlFor(originalImage) ?? originalImage;
  const [thumbFailed, setThumbFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = Boolean(originalImage) && !imageFailed;
  return (
    <Pressable
      onPress={onPress}
      // بلا accessibilityRole="button": زر القلب داخل البطاقة، ودور زر على
      // الخارج يجعلهما <button> داخل <button> على الويب (خطأ hydration).
      accessibilityLabel={listing.title}
      style={({ pressed }) => [styles.card, variant !== "horizontal-scroll" && styles.cardFill, variant === "grid" && styles.cardGrid, pressed && { opacity: 0.92 }]}
    >
      <View style={[styles.imageWrap, { height: imageHeight }]}>
        {/* بديل خلف الصورة دائمًا: يظهر أثناء التحميل وعند فشلها بدل فراغ أبيض */}
        <View style={[styles.image, styles.imagePlaceholder, styles.imageBehind]}>
          <Ionicons name="image-outline" size={36} color={colors.outlineVariant} />
        </View>
        {showImage ? (
          <Image
            source={{ uri: thumbFailed ? originalImage : thumbImage }}
            style={styles.image}
            contentFit="cover"
            cachePolicy="disk"
            recyclingKey={listing.id}
            onError={() => { if (thumbFailed) setImageFailed(true); else setThumbFailed(true); }}
          />
        ) : (
          <View style={[styles.image, styles.imagePlaceholder]}>
            <Ionicons name="image-outline" size={36} color={colors.outlineVariant} />
          </View>
        )}
        {isCurrentlyFeatured(listing.featuredUntil) && (
          <View style={styles.featuredBadge}>
            <View style={styles.dot} />
            <Text style={[styles.featuredText, variant === "grid" && styles.featuredTextGrid]}>{t("card.featured")}</Text>
          </View>
        )}
        {isPremiumOffice && !isCurrentlyFeatured(listing.featuredUntil) && (
          <View style={styles.officeBadge}>
            <Ionicons name="business-outline" size={11} color="#fff" />
            <Text style={styles.officeText}>{t("card.trustedOffice")}</Text>
          </View>
        )}
        {onToggleFavorite ? (
        <Pressable style={styles.favButton} hitSlop={4} onPress={onToggleFavorite} accessibilityRole="button" accessibilityLabel={t(isFavorited ? "card.unfavorite" : "card.favorite")} accessibilityState={{ selected: Boolean(isFavorited) }}>
          <Ionicons
            name={isFavorited ? "heart" : "heart-outline"}
            size={18}
            color={isFavorited ? colors.error : colors.onSurfaceVariant}
          />
        </Pressable>
        ) : null}
      </View>

      <View style={[styles.body, variant === "grid" && styles.bodyGrid]}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, variant === "grid" && styles.titleGrid]} numberOfLines={1}>
            {listing.title}
          </Text>
          <Text style={[styles.price, variant === "grid" && styles.priceGrid]} numberOfLines={1}>{formatPrice(listing.price, listing.currency)}</Text>
        </View>

        <View style={styles.locationRow}>
          <Ionicons name="location-outline" size={14} color={colors.outline} />
          <Text style={[styles.locationText, variant === "grid" && styles.locationTextGrid]} numberOfLines={1}>
            {listing.city}{isArabic ? "، " : ", "}{listing.district}
          </Text>
        </View>

        <View style={styles.divider} />

        <View style={styles.statsRow}>
          {listing.bedrooms > 0 && (
            <View style={styles.statItem}>
              <Ionicons name="bed-outline" size={16} color={colors.outline} />
              <Text style={styles.statText}>{t("card.rooms", { n: listing.bedrooms })}</Text>
            </View>
          )}
          {listing.bathrooms > 0 && (
            <View style={styles.statItem}>
              <Ionicons name="water-outline" size={16} color={colors.outline} />
              <Text style={styles.statText}>{t("card.baths", { n: listing.bathrooms })}</Text>
            </View>
          )}
          <View style={styles.statItem}>
            <Ionicons name="scan-outline" size={16} color={colors.outline} />
            <Text style={styles.statText}>{"\u2066"}{listing.areaSqm.toLocaleString("en-US")} {t("propertycard.areaUnit")}{"\u2069"}</Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  card: {
    width: 288,
    borderRadius: radius.xl,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    overflow: "hidden",
  },
  cardFill: { width: "100%" },
  cardGrid: { borderRadius: radius.lg },
  imageWrap: { height: 180, position: "relative" },
  image: { width: "100%", height: "100%" },
  imagePlaceholder: { alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceContainerHigh },
  imageBehind: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  featuredBadge: {
    position: "absolute",
    top: 12,
    right: 12,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255,255,255,0.85)",
    borderWidth: 1,
    borderColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  featuredTextGrid: { fontSize: 12, paddingHorizontal: 2, paddingVertical: 0 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.secondary },
  featuredText: { fontSize: 12, fontWeight: "600", color: colors.onSurface },
  favButton: {
    position: "absolute",
    top: 8,
    left: 8,
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.95)",
    borderWidth: 1,
    borderColor: colors.surfaceContainerHighest,
    borderRadius: radius.full,
  },
  officeBadge: {
    position: "absolute",
    bottom: 12,
    left: 12,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  officeText: { fontSize: 12, fontWeight: "700", color: "#fff" },
  body: { padding: spacing.md, gap: spacing.sm },
  bodyGrid: {
    padding: spacing.sm,
    gap: spacing.xs,
  },
  titleRow: { gap: 2 },
  title: { flex: 1, fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  titleGrid: { fontSize: typography.bodyMd.fontSize, fontWeight: "600" },
  price: { fontSize: typography.priceLg.fontSize, fontWeight: "700", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
  priceGrid: { fontSize: typography.bodyMd.fontSize, fontWeight: "700" },
  currency: { fontSize: 12, fontWeight: "400" },
  locationRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4 },
  locationText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant },
  locationTextGrid: { fontSize: 13, color: colors.onSurfaceVariant },
  divider: { height: 1, backgroundColor: colors.surfaceContainerHighest },
  statsRow: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between" },
  statItem: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4 },
  statText: { fontSize: 13, color: colors.onSurfaceVariant },
  });
}
