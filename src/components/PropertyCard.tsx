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
  return (
    <Pressable
      onPress={onPress}
      style={[styles.card, variant !== "horizontal-scroll" && styles.cardFill, variant === "grid" && styles.cardGrid]}
    >
      <View style={[styles.imageWrap, { height: imageHeight }]}>
        <Image
          source={{ uri: thumbFailed ? originalImage : thumbImage }}
          style={styles.image}
          contentFit="cover"
          cachePolicy="disk"
          recyclingKey={listing.id}
          onError={() => setThumbFailed(true)}
        />
        {isCurrentlyFeatured(listing.featuredUntil) && (
          <View style={styles.featuredBadge}>
            <View style={styles.dot} />
            <Text style={[styles.featuredText, variant === "grid" && styles.featuredTextGrid]}>{t("card.featured")}</Text>
          </View>
        )}
        {isPremiumOffice && (
          <View style={styles.officeBadge}>
            <Ionicons name="business-outline" size={11} color="#fff" />
            <Text style={styles.officeText}>{t("card.trustedOffice")}</Text>
          </View>
        )}
        {onToggleFavorite ? (
        <Pressable style={styles.favButton} hitSlop={8} onPress={onToggleFavorite}>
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
          <Text style={[styles.price, variant === "grid" && styles.priceGrid]}>{formatPrice(listing.price, listing.currency)}</Text>
        </View>

        <View style={styles.locationRow}>
          <Ionicons name="location-outline" size={14} color={colors.outline} />
          <Text style={[styles.locationText, variant === "grid" && styles.locationTextGrid]} numberOfLines={1}>
            {listing.city}، {listing.district}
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
            <Ionicons name="resize-outline" size={16} color={colors.outline} />
            <Text style={styles.statText}>{listing.areaSqm.toLocaleString("en-US")} {t("propertycard.areaUnit")}</Text>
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
  featuredTextGrid: { fontSize: 10, paddingHorizontal: 2, paddingVertical: 0 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.secondary },
  featuredText: { fontSize: 12, fontWeight: "600", color: colors.onSurface },
  favButton: {
    position: "absolute",
    top: 12,
    left: 12,
    backgroundColor: "rgba(255,255,255,0.85)",
    borderRadius: radius.full,
    padding: 8,
  },
  officeBadge: {
    position: "absolute",
    bottom: 12,
    left: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  officeText: { fontSize: 11, fontWeight: "700", color: "#fff" },
  body: { padding: spacing.md, gap: spacing.sm },
  bodyGrid: {
    padding: spacing.sm,
    gap: spacing.xs,
  },
  titleRow: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  title: { flex: 1, fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  titleGrid: { fontSize: typography.bodyMd.fontSize, fontWeight: "600" },
  price: { fontSize: typography.priceLg.fontSize, fontWeight: "700", color: colors.secondary },
  priceGrid: { fontSize: typography.bodyMd.fontSize, fontWeight: "700" },
  currency: { fontSize: 12, fontWeight: "400" },
  locationRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4 },
  locationText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant },
  locationTextGrid: { fontSize: 11, color: colors.onSurfaceVariant },
  divider: { height: 1, backgroundColor: colors.surfaceContainerHighest },
  statsRow: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "space-between" },
  statItem: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 4 },
  statText: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant },
  });
}
