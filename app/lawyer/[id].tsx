import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, FlatList, ActivityIndicator, Image, Pressable } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { getDataService } from "../../src/lib/dataService";
import { formatPrice } from "../../src/lib/format";
import { notifyAlert } from "../../src/lib/dialogs";
import type { LawyerDirectoryItem, LawyerReview } from "../../src/lib/types";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import { isCurrentlyFeatured } from "../../src/lib/featured";

const SERVICE_ROWS: {
  key: "consultationFee" | "verificationFee" | "draftingFee";
  labelKey: string;
  icon: keyof typeof Ionicons.glyphMap;
  hintKey: string;
}[] = [
  { key: "consultationFee", labelKey: "lawyers.serviceConsultation", icon: "chatbubbles-outline", hintKey: "lawyerprofile.serviceConsultationHint" },
  { key: "verificationFee", labelKey: "lawyerprofile.serviceVerificationLabel", icon: "shield-checkmark-outline", hintKey: "lawyerprofile.serviceVerificationHint" },
  { key: "draftingFee", labelKey: "lawyerprofile.serviceDraftingLabel", icon: "document-text-outline", hintKey: "lawyerprofile.serviceDraftingHint" },
];

function formatDate(iso: string, isArabic: boolean): string {
  const locale = isArabic ? "ar-SD-u-ca-gregory" : "en-GB";
  return new Date(iso).toLocaleDateString(locale, { year: "numeric", month: "short" });
}

export default function LawyerProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [item, setItem] = useState<LawyerDirectoryItem | null>(null);
  const [reviews, setReviews] = useState<LawyerReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [showAllReviews, setShowAllReviews] = useState(false);

  // setLoading كان في then فقط — أي فشل في أحد الاستعلامين يعني دوّارة لا
  // تنتهي. الآن يُصفَّر في finally مع رسالة خطأ وزر إعادة محاولة.
  const load = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [it, rs] = await Promise.all([svc.getLawyerPublicProfile(id), svc.listLawyerReviews(id)]);
      setItem(it);
      setReviews(rs);
    } catch {
      setLoadError(t("mylistings.genericError"));
    } finally {
      setLoading(false);
    }
  }, [id, svc, t]);

  useEffect(() => {
    load();
  }, [load]);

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

  if (!item) {
    return (
      <View style={styles.centered}>
        <Ionicons name="person-remove-outline" size={34} color={colors.onSurfaceVariant} />
        <Text style={styles.emptyText}>{t("lawyerprofile.notCertified")}</Text>
      </View>
    );
  }

  const { profile, verification, firm, rating, reviewCount, completedCount, bestPrice } = item;
  const isFirm = verification.kind === "firm";
  const displayName = isFirm ? verification.firmName ?? profile.fullName : verification.fullName ?? profile.fullName;
  const licenseMeta = isFirm
    ? { label: t("lawyerprofile.licenseFirmLabel"), value: verification.licenseNumber ?? "" }
    : { label: t("lawyerprofile.licenseBarLabel"), value: verification.barNumber ?? "" };

  const isOwner = verification.lawyerId === svc.currentUserId;

  const hasAboutInfo = Boolean(verification.city?.trim() || verification.specialization?.trim() || verification.licenseNumber || verification.barNumber);
  const hasServices = verification.consultationFee != null || verification.verificationFee != null || verification.draftingFee != null;

  const pickAvatar = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notifyAlert(t("profile.permissionTitle"), t("profile.permissionOfficeMsg"));
      return;
    }
    setUploadingAvatar(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.5,
        base64: true,
      });
      if (result.canceled) return;
      const updated = await svc.uploadProfileAvatar(svc.currentUserId, result.assets[0].uri);
      setItem({ ...item, profile: updated });
      notifyAlert(t("common.opDone", { action: t("profile.changeAvatar") }), t("profile.avatarUpdated"));
    } catch {
      notifyAlert(t("common.opFail", { action: t("profile.changeAvatar") }), t("office.uploadFail"));
    } finally {
      setUploadingAvatar(false);
    }
  };

  return (
    <FlatList
      style={styles.screen}
      data={showAllReviews ? reviews : reviews.slice(0, 5)}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ paddingBottom: spacing.xl }}
      ListHeaderComponent={
        <View style={styles.headerWrapper}>
          {/* Cover (no image for lawyers — gradient only) */}
          <View style={styles.coverContainer}>
            <LinearGradient
              colors={[colors.primaryContainer, colors.surfaceContainerHigh, colors.surface]}
              style={{ flex: 1 }}
            />
          </View>

          {/* Avatar */}
          <View style={styles.avatarWrap}>
            {profile.avatarUrl ? (
              <Image source={{ uri: profile.avatarUrl }} style={styles.avatarImage} />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Ionicons name={isFirm ? "business-outline" : "ribbon-outline"} size={30} color={colors.primary} />
              </View>
            )}
          </View>

          {/* Name + badges */}
          <View style={styles.nameBlock}>
            <Text style={styles.name}>{displayName}</Text>
            <View style={styles.badgesRow}>
              <View style={styles.badge}>
                <Ionicons name="shield-checkmark" size={12} color={colors.onSecondaryContainer} />
                <Text style={styles.badgeText}>{isFirm ? t("lawyerprofile.badgeFirm") : t("lawyerprofile.badgeApproved")}</Text>
              </View>
              {firm && (
                <View style={styles.badge}>
                  <Ionicons name="business-outline" size={12} color={colors.onSecondaryContainer} />
                  <Text style={styles.badgeText}>{t("lawyerprofile.atOffice", { name: firm.name })}</Text>
                </View>
              )}
              {Boolean(profile.isPremium && isCurrentlyFeatured(profile.premiumUntil ?? null)) && (
                <View style={styles.premiumBadge}>
                  <Ionicons name="diamond" size={12} color={colors.onPrimary} />
                  <Text style={styles.premiumBadgeText}>{t("lawyers.premiumBadge")}</Text>
                </View>
              )}
            </View>
            <Text style={styles.memberSince}>{t("lawyerprofile.verifiedSince", { date: formatDate(verification.createdAt, isArabic) })}</Text>
          </View>

          {/* Owner management bar */}
          {isOwner && (
            <View style={styles.manageBar}>
              <Pressable style={styles.manageButton} onPress={pickAvatar} disabled={uploadingAvatar}>
                <Ionicons name="image-outline" size={17} color={colors.onSecondaryContainer} />
                <Text style={styles.manageText}>
                  {uploadingAvatar ? t("profile.uploading") : t("lawyerprofile.changeAvatar")}
                </Text>
              </Pressable>
              <Pressable style={styles.manageButton} onPress={() => router.push("/lawyer/apply")}>
                <Ionicons name="create-outline" size={17} color={colors.onSecondaryContainer} />
                <Text style={styles.manageText}>{t("lawyerprofile.editInfo")}</Text>
              </Pressable>
            </View>
          )}

          {/* Stats */}
          <View style={styles.statsBar}>
            <View style={styles.stat}>
              <Text style={styles.statNum}>{rating > 0 ? rating.toFixed(1) : "—"}</Text>
              <Text style={styles.statLabel}>{reviewCount > 0 ? t("lawyerprofile.ratingCount", { count: reviewCount }) : t("lawyers.noReviews")}</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.stat}>
              <Text style={styles.statNum}>{completedCount}</Text>
              <Text style={styles.statLabel}>{t("lawyerprofile.completedDeals")}</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.stat}>
              <Text style={styles.statNum}>{bestPrice != null ? formatPrice(bestPrice, "SDG") : "—"}</Text>
              <Text style={styles.statLabel}>{t("lawyerprofile.bestPriceLabel")}</Text>
            </View>
          </View>

          {/* About card */}
          {hasAboutInfo && (
            <View style={styles.aboutCard}>
              <Text style={styles.aboutTitle}>{t("lawyerprofile.aboutTitle")}</Text>
              {verification.city?.trim() && (
                <View style={styles.aboutRow}>
                  <Ionicons name="location-outline" size={16} color={colors.onSurfaceVariant} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.aboutLabel}>{t("office.addressLabel")}</Text>
                    <Text style={styles.aboutValue}>{verification.city.trim()}</Text>
                  </View>
                </View>
              )}
              {verification.specialization?.trim() && (
                <View style={styles.aboutRow}>
                  <Ionicons name="school-outline" size={16} color={colors.onSurfaceVariant} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.aboutLabel}>{t("lawyerprofile.specializationLabel")}</Text>
                    <Text style={styles.aboutValue}>{verification.specialization.trim()}</Text>
                  </View>
                </View>
              )}
              <View style={styles.aboutRow}>
                <Ionicons name="document-text-outline" size={16} color={colors.onSurfaceVariant} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.aboutLabel}>{licenseMeta.label}</Text>
                  <Text style={styles.aboutValue}>{licenseMeta.value || "—"}</Text>
                </View>
              </View>
              {/* The licence/ID image is intentionally NOT shown on the public
                  profile. It lives in the private legal-docs bucket, and
                  lawyer_verifications_public deliberately omits
                  license_image_url, so `verification.licenseImageUrl` is always
                  undefined here. Public visitors see the verification status
                  and licence number instead; the document itself is visible only
                  to its owner, admins and verifier staff. See
                  20260929_legal_docs_private.sql. */}
            </View>
          )}

          {/* Bio */}
          {verification.bio?.trim() ? <Text style={styles.description}>{verification.bio.trim()}</Text> : null}

          {/* Services */}
          {hasServices && (
            <>
              <Text style={styles.sectionTitle}>{t("lawyerprofile.servicesTitle")}</Text>
              <View style={styles.aboutCard}>
                {SERVICE_ROWS.map((s) => {
                  const fee = verification[s.key];
                  return (
                    <View key={s.key} style={styles.serviceRow}>
                      <View style={styles.serviceIcon}>
                        <Ionicons name={s.icon} size={18} color={colors.primary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.serviceLabel}>{t(s.labelKey)}</Text>
                        <Text style={styles.serviceHint}>{t(s.hintKey)}</Text>
                      </View>
                      {fee != null ? (
                        <Text style={styles.servicePrice}>{formatPrice(fee, "SDG")}</Text>
                      ) : (
                        <Text style={styles.serviceUnavailable}>{t("lawyerprofile.serviceNotListed")}</Text>
                      )}
                    </View>
                  );
                })}
              </View>
            </>
          )}

          {/* Reviews header */}
          {reviews.length > 0 && <Text style={styles.sectionTitle}>{t("office.clientReviews")}</Text>}
          {reviews.length > 5 && !showAllReviews && (
            <Pressable style={[styles.retryButton, { marginHorizontal: spacing.containerMargin }]} onPress={() => setShowAllReviews(true)} accessibilityRole="button">
              <Text style={styles.retryButtonText}>{t("common.loadMore")} ({reviews.length - 5})</Text>
            </Pressable>
          )}
        </View>
      }
      ListEmptyComponent={
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>{t("lawyerprofile.reviewsEmpty")}</Text>
        </View>
      }
      renderItem={({ item: r }) => (
        <View style={styles.reviewCard}>
          <View style={styles.starsRow}>
            {Array.from({ length: 5 }).map((_, i) => (
              <Ionicons key={i} name={i < r.rating ? "star" : "star-outline"} size={13} color={colors.secondary} />
            ))}
          </View>
          {r.comment ? <Text style={styles.reviewComment}>{r.comment}</Text> : null}
        </View>
      )}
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
    avatarWrap: {
      width: 84,
      height: 84,
      borderRadius: 42,
      borderWidth: 4,
      borderColor: colors.background,
      backgroundColor: colors.surfaceContainerHigh,
      alignSelf: "center",
      marginTop: -42,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    avatarImage: { width: "100%", height: "100%", resizeMode: "cover" },
    avatarPlaceholder: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceContainerLow,
    },
    nameBlock: { alignItems: "center", paddingHorizontal: spacing.containerMargin, marginTop: spacing.xs },
    name: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: "center" },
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
    premiumBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.secondary,
      paddingHorizontal: spacing.sm,
      paddingVertical: 3,
      borderRadius: radius.full,
    },
    premiumBadgeText: { fontSize: 12, fontWeight: "700", color: colors.onPrimary },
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
    sectionTitle: {
      fontSize: typography.headlineMd.fontSize,
      fontWeight: "600",
      color: colors.onSurface,
      textAlign: isArabic ? "right" : "left",
      marginHorizontal: spacing.containerMargin,
      marginTop: spacing.lg,
      marginBottom: spacing.xs,
    },
    serviceRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
    serviceIcon: {
      width: 36,
      height: 36,
      borderRadius: radius.md,
      backgroundColor: colors.surfaceContainerHigh,
      alignItems: "center",
      justifyContent: "center",
    },
    serviceLabel: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    serviceHint: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    servicePrice: { fontSize: typography.bodyLg.fontSize, fontWeight: "700", color: colors.secondary },
    serviceUnavailable: { fontSize: 13, color: colors.outline },
    licenseImage: {
      width: "100%",
      height: 140,
      borderRadius: radius.md,
      backgroundColor: colors.surfaceContainerHigh,
      marginTop: spacing.xs,
    },
    reviewCard: {
      marginHorizontal: spacing.containerMargin,
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.DEFAULT,
      padding: spacing.sm,
      gap: 4,
    },
    starsRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: 2 },
    reviewComment: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
    emptyCard: { marginHorizontal: spacing.containerMargin },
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
