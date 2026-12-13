import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, FlatList, ActivityIndicator, Image, Pressable, Linking } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { PropertyCard } from "../../src/components/PropertyCard";
import { PremiumAvatar } from "../../src/components/PremiumAvatar";
import { getDataService } from "../../src/lib/dataService";
import { notifyAlert } from "../../src/lib/dialogs";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import type { Office, Listing, OfficeReview, OfficeRegistration } from "../../src/lib/types";
import { useFavorites } from "../../src/lib/useFavorites";
import { isCurrentlyFeatured } from "../../src/lib/featured";

function formatOfficeDate(iso: string, isArabic: boolean): string {
  const locale = isArabic ? "ar-SD-u-ca-gregory" : "en-GB";
  return new Date(iso).toLocaleDateString(locale, { year: "numeric", month: "short" });
}

export default function OfficeScreen() {
  const { officeId } = useLocalSearchParams<{ officeId: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [office, setOffice] = useState<Office | null>(null);
  const [listings, setListings] = useState<Listing[]>([]);
  const [reviews, setReviews] = useState<OfficeReview[]>([]);
  const [registration, setRegistration] = useState<OfficeRegistration | null>(null);
  // صورة بروفايل المالك — بديل عن الشعار عند عدم رفع المكتب شعارًا، لضمان ظهور
  // صورة للحساب المميز عند دخول صفحته من الدليل أو من إعلاناته.
  const [ownerAvatarUrl, setOwnerAvatarUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { favoriteIds, toggleFavorite } = useFavorites();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState<"logo" | "cover" | null>(null);
  const [showAllReviews, setShowAllReviews] = useState(false);

  // المؤشر كان يُصفَّر داخل then فقط: أي فشل في أحد الاستعلامات الأربعة يعني
  // انتظارًا لا ينتهي. الآن يُصفَّر في finally ويُعرض خطأ مع إعادة محاولة.
  const load = useCallback(async () => {
    if (!officeId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      // مرحلة 12: المعامل قد يكون رابطًا مخصصًا (aqari://office/<slug>) لا
      // UUID — نحلّه أولًا عبر fn_office_by_slug، وفشل الحلّ = غير موجود.
      let resolvedId = officeId;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(officeId);
      if (!isUuid) {
        const bySlug = await svc.resolveOfficeSlug(officeId).catch(() => null);
        // إن لم يُحلّ الرابط نبقي المعامل كما هو: getOffice يعيد null فيظهر
        // «غير موجود» (ويبقى مسار معرّفات mock غير الـUUID عاملًا).
        if (bySlug) resolvedId = bySlug;
      }
      const [o, l, r, reg] = await Promise.all([
        svc.getOffice(resolvedId),
        svc.listOfficeListings(resolvedId),
        svc.listOfficeReviews(resolvedId),
        svc.getOfficeRegistration(resolvedId),
      ]);
      setOffice(o);
      setListings(l);
      setReviews(r);
      setRegistration(reg);
      if (o && !o.logoUrl) {
        svc
          .getProfile(o.ownerId)
          .then((p) => setOwnerAvatarUrl(p?.avatarUrl ?? null))
          .catch(() => setOwnerAvatarUrl(null));
      }
    } catch {
      setLoadError(t("mylistings.genericError"));
    } finally {
      setLoading(false);
    }
  }, [officeId, svc, t]);

  useEffect(() => {
    load();
  }, [load]);

  const officePremiumActive = Boolean(office?.isPremium && isCurrentlyFeatured(office.premiumUntil));

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.centered}>
        <Text style={styles.loadErrorText}>{loadError}</Text>
        <Pressable style={styles.retryButton} onPress={load}>
          <Text style={styles.retryButtonText}>{t("profile.tryAgain")}</Text>
        </Pressable>
      </View>
    );
  }

  if (!office) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyText}>{t("office.notFound")}</Text>
      </View>
    );
  }

  const averageRating =
    reviews.length > 0 ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : null;

  const isVerified = registration?.status === "approved";
  const isOwner = office.ownerId === svc.currentUserId;
  const hasAboutInfo = Boolean(
    office.directorName || office.city || office.address || office.phone || (isVerified && registration)
  );

  const pickOfficeImage = async (kind: "logo" | "cover") => {
    if (!office) return;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notifyAlert(t("profile.permissionTitle"), t("profile.permissionOfficeMsg"));
      return;
    }
    const action = kind === "logo" ? t("profile.changeAvatar") : t("profile.changeCover");
    setUploadingImage(kind);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: kind === "logo" ? [1, 1] : [16, 9],
        quality: 0.5,
        base64: true,
      });
      if (result.canceled) return;
      const updated = await svc.uploadOfficeImage(office.id, result.assets[0].uri, kind);
      setOffice(updated);
      notifyAlert(t("common.opDone", { action }), kind === "logo" ? t("profile.officeLogoUpdated") : t("profile.officeCoverUpdated"));
    } catch {
      notifyAlert(t("common.opFail", { action }), t("office.uploadFail"));
    } finally {
      setUploadingImage(null);
    }
  };

  return (
    <FlatList
      style={styles.screen}
      data={listings}
      keyExtractor={(l) => l.id}
      numColumns={2}
      columnWrapperStyle={{ gap: spacing.sm, paddingHorizontal: spacing.containerMargin }}
      contentContainerStyle={{ paddingBottom: spacing.xl }}
      ListHeaderComponent={
        <View style={styles.headerWrapper}>
          {/* Cover */}
          <View style={styles.coverContainer}>
            {office.coverUrl ? (
              <Image source={{ uri: office.coverUrl }} style={styles.coverImage} />
            ) : (
              <LinearGradient
                colors={[colors.primaryContainer, colors.surfaceContainerHigh, colors.surface]}
                style={styles.coverGradient}
              />
            )}
          </View>

          {/* Avatar — شعار المكتب أو صورة بروفايل المالك، مع تمييز ذهبي للمميز */}
          <PremiumAvatar
            uri={office.logoUrl ?? ownerAvatarUrl}
            size={84}
            premium={officePremiumActive}
            icon="business-outline"
            style={styles.avatarSlot}
          />

          {/* Name + badges */}
          <View style={styles.nameBlock}>
            <Text style={styles.name}>{office.name}</Text>
            {office.directorName ? (
              <View style={styles.infoRowCentered}>
                <Ionicons name="person-outline" size={14} color={colors.onSurfaceVariant} />
                <Text style={styles.subtitleText}>{t("office.directorLabel")}: {office.directorName}</Text>
              </View>
            ) : null}
            <View style={styles.badgesRow}>
              {isVerified && (
                <View style={styles.badge}>
                  <Ionicons name="ribbon-outline" size={12} color={colors.onSecondaryContainer} />
                  <Text style={styles.badgeText}>{t("office.verifiedEstablishment")}</Text>
                </View>
              )}
              {officePremiumActive && (
                <View style={styles.badge}>
                  <Ionicons name="checkmark-circle" size={12} color={colors.onSecondaryContainer} />
                  <Text style={styles.badgeText}>{t("card.trustedOffice")}</Text>
                </View>
              )}
            </View>
            <Text style={styles.memberSince}>{t("office.memberSince", { date: formatOfficeDate(office.createdAt, isArabic) })}</Text>
          </View>

          {/* Owner management bar (فقط لصاحب المكتب) */}
          {isOwner && (
            <View style={styles.manageBar}>
              <Pressable
                style={styles.manageButton}
                onPress={() => pickOfficeImage("logo")}
                disabled={Boolean(uploadingImage)}
              >
                <Ionicons name="image-outline" size={17} color={colors.onSecondaryContainer} />
                <Text style={styles.manageText}>
                  {uploadingImage === "logo" ? t("profile.uploading") : t("office.changeLogo")}
                </Text>
              </Pressable>
              {officePremiumActive ? (
                <Pressable
                  style={styles.manageButton}
                  onPress={() => pickOfficeImage("cover")}
                  disabled={Boolean(uploadingImage)}
                >
                  <Ionicons name="image-outline" size={17} color={colors.onSecondaryContainer} />
                  <Text style={styles.manageText}>
                    {uploadingImage === "cover" ? t("profile.uploading") : t("office.changeCover")}
                  </Text>
                </Pressable>
              ) : (
                <View style={styles.manageButtonLocked}>
                  <Ionicons name="lock-closed" size={17} color={colors.onSurfaceVariant} />
                  <Text style={styles.manageTextLocked}>{t("office.coverPremiumOnly")}</Text>
                </View>
              )}
              <Pressable
                style={styles.manageButton}
                onPress={() => router.push("/(tabs)/profile")}
              >
                <Ionicons name="create-outline" size={17} color={colors.onSecondaryContainer} />
                <Text style={styles.manageText}>{t("office.editInfo")}</Text>
              </Pressable>
            </View>
          )}

          {/* Stats */}
          <View style={styles.statsBar}>
            <View style={styles.stat}>
              <Text style={styles.statNum}>{listings.length}</Text>
              <Text style={styles.statLabel}>{t("office.listingsCount", { count: listings.length })}</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.stat}>
              <Text style={styles.statNum}>{averageRating ? averageRating.toFixed(1) : "—"}</Text>
              <Text style={styles.statLabel}>{t("office.ratingLabel")} · {reviews.length > 0 ? t("office.reviewCount", { count: reviews.length }) : t("offices.noReviews")}</Text>
            </View>
          </View>

          {/* About card */}
          {hasAboutInfo && (
          <View style={styles.aboutCard}>
            <Text style={styles.aboutTitle}>{t("office.about")}</Text>
            {office.directorName && (
              <View style={styles.aboutRow}>
                <Ionicons name="person-outline" size={16} color={colors.onSurfaceVariant} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.aboutLabel}>{t("office.directorLabel")}</Text>
                  <Text style={styles.aboutValue}>{office.directorName}</Text>
                </View>
              </View>
            )}
            {(office.city || office.address) && (
              <View style={styles.aboutRow}>
                <Ionicons name="location-outline" size={16} color={colors.onSurfaceVariant} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.aboutLabel}>{t("office.addressLabel")}</Text>
                  <Text style={styles.aboutValue}>{[office.city, office.address].filter(Boolean).join("، ")}</Text>
                </View>
              </View>
            )}
            {office.phone && (
              <Pressable style={styles.aboutRow} onPress={() => Linking.openURL(`tel:${office.phone}`).catch(() => {})} accessibilityRole="button">
                <Ionicons name="call-outline" size={16} color={colors.onSurfaceVariant} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.aboutLabel}>{t("office.phoneLabel")}</Text>
                  <Text style={styles.aboutValue}>{office.phone}</Text>
                </View>
              </Pressable>
            )}
            {isVerified && registration && (
              <View style={styles.aboutRow}>
                <Ionicons name="document-text-outline" size={16} color={colors.secondary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.aboutLabel}>{t("office.commercialReg", { no: registration.commercialRegNo })}</Text>
                  {isOwner && registration.taxCardNo && <Text style={styles.aboutValue}>{t("office.taxCard", { no: registration.taxCardNo })}</Text>}
                  <Text style={styles.aboutValue}>{t("office.recordOpened", { date: formatOfficeDate(registration.decidedAt ?? registration.requestedAt, isArabic) })}</Text>
                </View>
              </View>
            )}
          </View>
          )}

          {/* Description */}
          {office.description ? <Text style={styles.description}>{office.description}</Text> : null}

          {/* Reviews */}
          {reviews.length > 0 && (
            <View style={styles.reviewsSection}>
              <Text style={styles.sectionTitle}>{t("office.clientReviews")}</Text>
              {(showAllReviews ? reviews : reviews.slice(0, 5)).map((r) => (
                <View key={r.id} style={styles.reviewCard}>
                  <View style={styles.starsRow}>
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Ionicons
                        key={i}
                        name={i < r.rating ? "star" : "star-outline"}
                        size={13}
                        color={colors.secondary}
                      />
                    ))}
                  </View>
                  {r.comment ? <Text style={styles.reviewComment}>{r.comment}</Text> : null}
                </View>
              ))}
              {reviews.length > 5 && !showAllReviews && (
                <Pressable style={styles.retryButton} onPress={() => setShowAllReviews(true)} accessibilityRole="button">
                  <Text style={styles.retryButtonText}>{t("common.loadMore")} ({reviews.length - 5})</Text>
                </Pressable>
              )}
            </View>
          )}

          {/* Listings header */}
          <Text style={styles.sectionTitle}>{t("office.officeListings")}</Text>
        </View>
      }
      renderItem={({ item }) => (
        <View style={{ flex: 1, marginBottom: spacing.sm }}>
          <PropertyCard listing={item} onPress={() => router.push(`/listing/${item.id}`)} isFavorited={favoriteIds.has(item.id)} onToggleFavorite={() => toggleFavorite(item.id)} />
        </View>
      )}
      ListEmptyComponent={
        <View style={{ padding: spacing.containerMargin }}>
          <Text style={styles.emptyText}>{t("office.noActiveListings")}</Text>
        </View>
      }
    />
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
    headerWrapper: { gap: spacing.sm },
    coverContainer: {
      width: "100%",
      height: 180,
      backgroundColor: colors.surfaceContainerHigh,
      borderBottomLeftRadius: radius.xl,
      borderBottomRightRadius: radius.xl,
      overflow: "hidden",
    },
    coverImage: { width: "100%", height: "100%", resizeMode: "cover" },
    coverGradient: {
      flex: 1,
    },
    avatarSlot: {
      alignSelf: "center",
      marginTop: -42,
    },
    nameBlock: { alignItems: "center", paddingHorizontal: spacing.containerMargin, marginTop: spacing.xs },
    name: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
    infoRowCentered: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
    subtitleText: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant },
    badgesRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: spacing.xs, marginTop: spacing.xs },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.secondaryContainer,
      paddingHorizontal: spacing.sm,
      paddingVertical: 3,
      borderRadius: radius.full,
    },
    badgeText: { fontSize: 12, fontWeight: "700", color: colors.onSecondaryContainer },
    memberSince: { fontSize: 12, color: colors.onSurfaceVariant, marginTop: 4 },
    manageBar: {
      flexDirection: isArabic ? "row-reverse" : "row",
      justifyContent: "center",
      gap: spacing.sm,
      marginHorizontal: spacing.containerMargin,
      marginTop: spacing.md,
      flexWrap: "wrap",
    },
    manageButton: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      backgroundColor: colors.secondaryContainer,
      paddingHorizontal: spacing.md,
      paddingVertical: 8,
      borderRadius: radius.full,
      minHeight: 44,
    },
    manageText: { fontSize: 12, fontWeight: "700", color: colors.onSecondaryContainer },
    manageButtonLocked: {
      flexDirection: isArabic ? "row-reverse" : "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      backgroundColor: colors.surfaceContainerHigh,
      paddingHorizontal: spacing.md,
      paddingVertical: 8,
      borderRadius: radius.full,
      minHeight: 44,
    },
    manageTextLocked: { fontSize: 12, fontWeight: "700", color: colors.onSurfaceVariant },
    statsBar: {
      flexDirection: isArabic ? "row-reverse" : "row",
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.lg,
      marginHorizontal: spacing.containerMargin,
      marginTop: spacing.md,
      padding: spacing.md,
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
    },
    stat: { flex: 1, alignItems: "center" },
    statNum: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.onSurface },
    statLabel: { fontSize: 12, color: colors.onSurfaceVariant, marginTop: 2, textAlign: "center" },
    statDivider: { width: 1, height: 28, backgroundColor: colors.surfaceContainerHighest },
    aboutCard: {
      marginHorizontal: spacing.containerMargin,
      marginTop: spacing.md,
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.lg,
      padding: spacing.md,
      gap: spacing.sm,
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
    },
    aboutTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    aboutRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "flex-start", gap: spacing.sm },
    aboutLabel: { fontSize: typography.labelSm.fontSize, color: colors.onSurfaceVariant, marginBottom: 1 },
    aboutValue: { fontSize: typography.bodyMd.fontSize, color: colors.onSurface, fontWeight: "500", textAlign: isArabic ? "right" : "left" },
    description: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 22, marginHorizontal: spacing.containerMargin, marginTop: spacing.md },
    reviewsSection: { marginTop: spacing.lg, marginHorizontal: spacing.containerMargin, gap: spacing.xs },
    sectionTitle: {
      fontSize: typography.headlineMd.fontSize,
      fontWeight: "600",
      color: colors.onSurface,
      textAlign: isArabic ? "right" : "left",
      marginHorizontal: spacing.containerMargin,
      marginTop: spacing.lg,
      marginBottom: spacing.xs,
    },
    reviewCard: {
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.DEFAULT,
      padding: spacing.sm,
      gap: 4,
    },
    starsRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: 2 },
    reviewComment: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    emptyText: { textAlign: "center", color: colors.onSurfaceVariant, marginTop: spacing.xl },
    loadErrorText: { textAlign: "center", color: colors.onSurfaceVariant, marginTop: 0 },
    retryButton: {
      minHeight: 48, justifyContent: "center", alignItems: "center", marginTop: spacing.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: colors.primary,
    },
    retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  });
}
