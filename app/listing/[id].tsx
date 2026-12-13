import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ForwardChevron } from "../../src/components/ui";
import { View, Text, ScrollView, Pressable, StyleSheet, Linking, Share, ActivityIndicator } from "react-native";
import { Image } from "expo-image";
import { thumbnailUrlFor } from "../../src/lib/offlineCore";
import { loadCached, saveCached, listingCacheKey } from "../../src/lib/offlineCache";
import { CachedDataNotice } from "../../src/components/OfflineBanner";
import { useLocalSearchParams, useRouter, useNavigation } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, spacing, typography, radius } from "../../src/theme/tokens";
import { PrimaryButton } from "../../src/components/PrimaryButton";
import { PremiumAvatar } from "../../src/components/PremiumAvatar";
import { Chip } from "../../src/components/Chip";
import ActionSheet, { type ActionSheetOption } from "../../src/components/ActionSheet";
import { getDataService } from "../../src/lib/dataService";
import { getDisclosurePolicy } from "../../src/lib/gating";
import { isAgreementExpired } from "../../src/lib/exclusiveAgreement";
import { buildWhatsAppLeadMessage, buildWhatsAppSupportMessage, buildWhatsAppStaffMessage, toWhatsAppNumber } from "../../src/lib/platformContact";
import { formatPrice } from "../../src/lib/format";
import { directionsUrl, mapPinUrl } from "../../src/lib/geo";
import { confirmAndRun, notifyAlert } from "../../src/lib/dialogs";
import { LocationMap } from "../../src/components/LocationPicker";
import { useT } from "../../src/lib/i18n";
import { useIsArabic } from "../../src/lib/language";
import type { Listing, Deal, Profile, PlatformStaffRole } from "../../src/lib/types";
import { humanErrorMessage } from "../../src/components/humanError";
import { ScreenState } from "../../src/components/ui";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const REPORT_REASONS: { key: "fake" | "inappropriate" | "duplicate" | "wrong_info" | "already_sold" | "other"; labelKey: string }[] = [
  { key: "fake", labelKey: "listing.reportFake" },
  { key: "wrong_info", labelKey: "listing.reportWrongInfo" },
  { key: "already_sold", labelKey: "listing.reportAlreadySold" },
  { key: "duplicate", labelKey: "listing.reportDuplicate" },
  { key: "inappropriate", labelKey: "listing.reportInappropriate" },
  { key: "other", labelKey: "listing.reportOther" },
];

/**
 * حدّ "المشاهدة" الدلالية: لا تُسجَّل مشاهدة الإعلان إلا بعد بقاء المستخدم هذه
 * المدة على شاشة التفاصيل — على منوال يوتيوب (30 ثانية) وفيسبوك (3 ثوانٍ).
 * البقية (نشاط الإعلان، منع تكرار الزائر خلال ساعة، استثناء مالك الإعلان)
 * كلها فحوصات خادمية في fn_record_listing_view.
 */
const VIEW_MIN_DWELL_MS = 10_000;

export default function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const insets = useSafeAreaInsets();
  const [listing, setListing] = useState<Listing | null>(null);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  // حالة تحميل/خطأ صريحة: بدونها كان فشل جلب الإعلان يعني "لا شيء يُعرض"
  // (return null) إلى الأبد — شاشة بيضاء صامتة بلا مؤشر ولا سبب ولا زر إعادة.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [deal, setDeal] = useState<Deal | null>(null);
  const [ownerProfile, setOwnerProfile] = useState<Profile | null>(null);
  const [expiryDate, setExpiryDate] = useState<string | null>(null);
  const [republishDuration, setRepublishDuration] = useState<90 | 180>(90);
  const [republishing, setRepublishing] = useState(false);
  const [officePremium, setOfficePremium] = useState<boolean | null>(null);
  // شعار المكتب المُعلِن — يُعرض بدل صورة المالك الفردي، ويظهر حتى قبل كشف
  // هوية المالك (صفحة المكتب عامة أصلًا).
  const [officeLogoUrl, setOfficeLogoUrl] = useState<string | null>(null);
  const [whatsappNumber, setWhatsappNumber] = useState("");
// أذونات الكادر الحالية: الكادر **المأذون بخدمة whatsapp** فقط هو من يتواصل
// مع صاحب الإعلان مباشرة؛ أي موظف منصة آخر يُعامَل كمشتري فيذهب لرقم المنصة.
const [canWhatsappOwner, setCanWhatsappOwner] = useState(false);
  const [myFullName, setMyFullName] = useState("");
  // قائمة "⋮" — كانت هذه الشاشة بلا أي وسيلة مشاركة أو إبلاغ إطلاقًا. شاشة
  // /report الموجودة مخصَّصة فقط لبلاغات الالتفاف داخل صفقة قائمة، فلا تصلح
  // لبلاغ عام عن إعلان (مزيّف/مخالف/إلخ) — لذلك بلاغ منفصل هنا (listing_reports).
  const [menuVisible, setMenuVisible] = useState(false);
  const [reportSheetVisible, setReportSheetVisible] = useState(false);

  // جلب الإعلان مع إمساك المؤشر دائمًا: النجاح يملأ البيانات، والفشل يُظهر
  // رسالة خطأ مع زر إعادة محاولة بدل شاشة صامتة.
  const load = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const fresh = await getDataService().getListing(id);
      setListing(fresh);
      setCachedAt(null);
      if (fresh) saveCached(listingCacheKey(id), fresh);
    } catch {
      // شبكة مقطوعة: آخر نسخة مفتوحة من هذا الإعلان مع مؤشر قدم.
      const cached = await loadCached<Listing>(listingCacheKey(id));
      if (cached) {
        setListing(cached.data);
        setCachedAt(cached.savedAt);
      } else {
        setLoadError(t("mylistings.genericError"));
      }
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    load();
  }, [load]);

  // تسجيل "مشاهدة" بعد بقاء المستخدم الحدّ الدلالي على الشاشة (إطلاق بلا
  // انتظار؛ لا يهم المستخدم نجاح التسجيل لأنه لا يُقرأ إلا لمالك الإعلان).
  useEffect(() => {
    if (!id) return;
    const timer = setTimeout(() => {
      getDataService()
        .recordListingView(id)
        .catch(() => {});
    }, VIEW_MIN_DWELL_MS);
    return () => clearTimeout(timer);
  }, [id]);

  // زر "⋮" في شريط التنقّل العلوي — لم يكن موجودًا، فلا وسيلة لمشاركة الإعلان
  // أو الإبلاغ عنه من هذه الشاشة إطلاقًا.
  useEffect(() => {
    const menuButton = () => (
      <Pressable hitSlop={10} onPress={() => setMenuVisible(true)} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }} accessibilityRole="button" accessibilityLabel={t("listing.menuShare")}>
        <Ionicons name="ellipsis-vertical" size={20} color={colors.onSurface} />
      </Pressable>
    );
    // القائمة في نهاية اتجاه اللغة، والرجوع (من _layout) في البداية.
    navigation.setOptions(isArabic ? { headerLeft: menuButton } : { headerRight: menuButton });
  }, [navigation, isArabic, t]);

  // رقم واتساب الوسيط (صاحب المنصة) — يُقرأ من app_settings
  // (whatsapp_lead_number) بلا إعادة بناء، وثابت platformContact بديل.
  // فارغ = الزر لا يظهر (لم يُضبط رقم فعلي بعد).
  useEffect(() => {
    getDataService()
      .getWhatsappLeadNumber()
      .then(setWhatsappNumber)
      .catch(() => setWhatsappNumber(""));
  }, []);

  // تمييز المكتب المُعلِن: يجلب المكتب المقترن بالإعلان ليعرض شارة "مكتب مميز" (تمييز مدفوع، لا توثيق اعتماد)
  // (قرار المنتج: إعلان مكتب مميز يُظهِر مصداقيته للجميع، بخلاف إعلان فردي).
  useEffect(() => {
    if (!listing?.officeId) return;
    const svc = getDataService();
    svc
      .getOffice(listing.officeId)
      .then((o) => {
        setOfficePremium(Boolean(o?.isPremium && (!o.premiumUntil || new Date(o.premiumUntil).getTime() > Date.now())));
        setOfficeLogoUrl(o?.logoUrl ?? null);
      })
      .catch(() => setOfficePremium(false));
  }, [listing?.officeId]);

  // أساس ميزة "منع الإعلانات الشبح": عقار بِيع خارج المنصة (أو لم يُعرض عليه
  // أي مشترٍ) يبقى ظاهرًا في التصفح العام إلى الأبد. نتحقق من end_date عقد
  // الإدراج الحصري لهذا الإعلان تحديدًا — get_listing_expiry دالة عامة آمنة
  // (تكشف end_date فقط، لا بقية تفاصيل العقد).
  useEffect(() => {
    if (!listing) return;
    getDataService()
      .getListingExpiry([listing.id])
      .then((map) => setExpiryDate(map[listing.id] ?? null));
  }, [listing?.id]);

  // اسم المُرسِل في رسالة واتساب: يُقرأ من ملفه الشخصي (الذات) لأن profiles_public
  // للغير لا يحمل الاسم الكامل ni إلا عند كشف المعلن. بدونه كانت رسالة
  // المشتري بلا هوية根本无法signed رجوع المنصة إليه.
  useEffect(() => {
    const svc = getDataService();
    if (!svc.currentUserId) return;
    svc
      .getProfile(svc.currentUserId)
      .then((p) => setMyFullName(p?.fullName ?? ""))
      .catch(() => {});
  }, []);

  // بوابة واتساب: نفس شرط الخادم بالضبط — fn_staff_has_service('whatsapp')
  // (fn_staff_whatsapp_leads + fn_validate_whatsapp_lead). امتلاك دور كادر
  // آخر (مثل financial أو moderation) لا يكفي، لأن رقم المالك لا يجوز كشفه
  // لمن لا يملك خدمة واتساب صراحةً.
  useEffect(() => {
    const svc = getDataService();
    svc
      .myStaffServices()
      .then((services) => setCanWhatsappOwner(services.includes("whatsapp")))
      .catch(() => setCanWhatsappOwner(false));
  }, []);

  // كانت هذه الشاشة تفترض دومًا أن الصفقة في مرحلة "تصفح" عند كل فتح، حتى لو
  // كانت هناك صفقة فعلية متقدّمة بين هذا المستخدم وهذا الإعلان (بعد العودة من
  // الشات مثلاً) — فتُظهر سياسة كشف أكثر تقييدًا من الواقع. أُصلح بجلب الصفقة
  // الفعلية إن وُجدت دون إنشاء أي شيء جديد.
  useEffect(() => {
    if (!listing) return;
    const svc = getDataService();
    if (listing.ownerId === svc.currentUserId) return;
    svc.findDealForListingAndUser(listing.id, svc.currentUserId, listing.ownerId).then(setDeal);
  }, [listing?.id]);

  // ملاحظة قواعد Hooks: يجب أن تُستدعى كل الـ hooks قبل أي return مبكّر بلا
  // شرط — لذا نحسب policy هنا بأمان (getDisclosurePolicy لا تفشل على null)
  // بدل حسابها بعد return، ونستخدمها كشرط داخل useEffect التالي لا كشرط توقّف
  // للـ effect نفسه.
  const policyForEffect = getDisclosurePolicy(deal?.stage ?? "browsing");
  useEffect(() => {
    if (!listing || !policyForEffect.canSeeFullOwnerName || ownerProfile) return;
    getDataService().getProfile(listing.ownerId).then(setOwnerProfile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing?.id, policyForEffect.canSeeFullOwnerName]);

  const Stat = ({ icon, label }: { icon: keyof typeof Ionicons.glyphMap; label: string }) => {
    return (
      <View style={styles.statItem}>
        <Ionicons name={icon} size={20} color={colors.secondary} />
        <Text style={styles.statLabel}>{label}</Text>
      </View>
    );
  };

  if (loading) {
    return (
      <View style={styles.loadCenter}>
        <ScreenState loading title={t("common.loading")} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.loadCenter}>
        <ScreenState icon="cloud-offline-outline" title={loadError} actionLabel={t("profile.tryAgain")} onAction={load} />
      </View>
    );
  }

  if (!listing) {
    return (
      <View style={styles.loadCenter}>
        <ScreenState icon="home-outline" title={t("editlisting.notFoundMsg")} actionLabel={t("common.back")} onAction={() => router.back()} />
      </View>
    );
  }

  const svc = getDataService();
const isOwnListing = listing.ownerId === svc.currentUserId;
  // زر «تواصل مع المالك» محصور بمن يملك خدمة whatsapp صراحةً.
  const showWhatsappToOwner = canWhatsappOwner;
  const policy = policyForEffect;
  const isExpired = listing.status !== "closed" && expiryDate != null && isAgreementExpired(expiryDate);
  // سبب الإغلاق يميّز البيع عبر المنصة (sold) عن الإغلاق الإداري (admin)
  // أو إغلاق الاعتدال/المالك/الأرشفة. القيمة الفارغة (إعلانات قديمة) تُعامل
  // كبيع للحفاظ على السلوك السابق.
  const isClosed = listing.status === "closed";
  const isSoldThroughPlatform =
    isClosed && (listing.closedReason == null || listing.closedReason === "sold");

  // الموقع الدقيق بعد حجز المعاينة فقط (قرار احمد 2026-12-13): الخادم لا
  // يسلّمه أصلًا قبلها، وقبلها تُعرض المنطقة التقريبية والحي فقط.
  const exactRevealed = Boolean(listing.exactLocation) && (isOwnListing || policy.canSeeExactLocation);
  const displayLocation = exactRevealed ? listing.exactLocation : listing.approxLocation ?? null;

  const startConversation = async () => {
    try {
      const conv = await svc.getOrCreateConversation(listing.id, svc.currentUserId, listing.ownerId);
      const newDeal = await svc.getOrCreateDealForConversation(conv.id, listing.id, svc.currentUserId, listing.ownerId);
      if (newDeal.stage === "browsing") {
        const advanced = await svc.advanceDealStage(newDeal.id, "interested");
        setDeal(advanced);
      } else {
        setDeal(newDeal);
      }
      router.push(`/chat/${conv.id}`);
    } catch (e) {
      // كان الفشل صامتًا (لا try/catch) فيبدو الزر عاطلاً بلا تفسير.
      notifyAlert(t("common.opFail", { action: t("listing.startConversationButton") }), humanErrorMessage(e, t, t("mylistings.genericError")));
    }
  };

  const openWhatsApp = () => {
    if (!listing) return;
    const number = toWhatsAppNumber(whatsappNumber);
    if (!number) return;
    getDataService().recordWhatsAppLead(listing.id, "buyer").catch(() => {});
    const url = `https://wa.me/${number}?text=${encodeURIComponent(buildWhatsAppLeadMessage(listing, myFullName))}`;
    Linking.openURL(url).catch(() => notifyAlert(t("listing.whatsappOpenFailTitle"), t("listing.whatsappOpenFailMsg")));
  };

  // المعلن → دعم المنصة عبر واتساب (العميل لا يصل لرقم أي طرف آخر مباشرة).
  const openWhatsAppSupport = () => {
    if (!listing) return;
    const number = toWhatsAppNumber(whatsappNumber);
    if (!number) return;
    getDataService().recordWhatsAppLead(listing.id, "owner").catch(() => {});
    const url = `https://wa.me/${number}?text=${encodeURIComponent(buildWhatsAppSupportMessage(listing))}`;
    Linking.openURL(url).catch(() => notifyAlert(t("listing.whatsappOpenFailTitle"), t("listing.whatsappOpenFailMsg")));
  };

// كادر المنصة (خدمة واتساب مأذون) → واتساب صاحب الإعلان مباشرة.
// الرقم يأتي من fn_staff_contact_phone لا من getProfile: profiles_public لا يحمل
// phone، فكان الجلب منه يجعل الزر معطّلًا دائمًا ويُظهر «لا يوجد رقم واتساب».
// لا يُسجَّل الاتصال إلا بعد التأكد من وجود رقم صالح (وإلا سُجّل Lead وهمي).
const openWhatsAppToOwner = async () => {
    if (!listing) return;
    const raw = await getDataService().getAdvertiserContactPhone(listing.id);
    const number = toWhatsAppNumber(raw);
    if (!number) {
      notifyAlert(t("listing.whatsappOwnerNoPhoneTitle"), t("listing.whatsappOwnerNoPhoneMsg"));
      return;
    }
    getDataService().recordWhatsAppLead(listing.id, "staff").catch(() => {});
    const url = `https://wa.me/${number}?text=${encodeURIComponent(buildWhatsAppStaffMessage(listing, myFullName))}`;
    Linking.openURL(url).catch(() => notifyAlert(t("listing.whatsappOpenFailTitle"), t("listing.whatsappOpenFailMsg")));
  };

  const republish = async () => {
    setRepublishing(true);
    try {
      const agreement = await svc.republishListing(listing.id, republishDuration);
      setExpiryDate(agreement.endDate);
      notifyAlert(t("common.opDone", { action: t("listing.republishButton") }), t("listing.republishedMsg", { days: republishDuration }));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("listing.republishButton") }), humanErrorMessage(e, t, t("listing.republishFailMsg")));
    } finally {
      setRepublishing(false);
    }
  };

  const shareListing = async () => {
    try {
      await Share.share({
        message: `${listing.title} — ${formatPrice(listing.price, listing.currency)} · ${listing.city}/${listing.district}\nعقاري Aqari\naqari://listing/${listing.id}`,
      });
    } catch {
      // أُغلقت ورقة المشاركة من المستخدم — ليس خطأً.
    }
  };

  const submitReport = async (reason: (typeof REPORT_REASONS)[number]["key"]) => {
    try {
      await svc.reportListing({ listingId: listing.id, reportedBy: svc.currentUserId, reason });
      notifyAlert(t("common.opDone", { action: t("listing.reportButton") }), t("listing.reportSentMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action: t("listing.reportButton") }), humanErrorMessage(e, t, t("profile.tryAgain")));
    }
  };

  const confirmMarkSold = () => {
    confirmAndRun(t("mylistings.markSold"), t("mylistings.markSoldMsg"), t("mylistings.confirm"), async () => {
      try {
        const updated = await svc.setListingStatus(listing.id, "closed");
        setListing(updated);
        notifyAlert(t("common.opDone", { action: t("mylistings.markSold") }), t("mylistings.markSoldDoneMsg"));
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("mylistings.markSold") }), humanErrorMessage(e, t, t("profile.tryAgain")));
      }
    });
  };

  const togglePause = async () => {
    const action = listing.status === "active" ? t("mylistings.pause") : t("mylistings.reactivate");
    try {
      const nextStatus = listing.status === "active" ? "draft" : "active";
      const updated = await svc.setListingStatus(listing.id, nextStatus);
      setListing(updated);
      notifyAlert(t("common.opDone", { action }), t("mylistings.pauseDoneMsg"));
    } catch (e) {
      notifyAlert(t("common.opFail", { action }), humanErrorMessage(e, t, t("profile.tryAgain")));
    }
  };

  const confirmDelete = () => {
    confirmAndRun(t("mylistings.deleteTitle"), t("mylistings.deleteMsg"), t("mylistings.delete"), async () => {
      try {
        const result = await svc.deleteListing(listing.id);
        if (result === "archived") {
          notifyAlert(t("common.opDone", { action: t("mylistings.menuDelete") }), t("mylistings.deleteArchivedMsg"));
        } else {
          notifyAlert(t("common.opDone", { action: t("mylistings.menuDelete") }), t("mylistings.deleteDoneMsg"));
        }
        router.back();
      } catch (e) {
        notifyAlert(t("common.opFail", { action: t("mylistings.menuDelete") }), humanErrorMessage(e, t, t("profile.tryAgain")));
      }
    });
  };

  const menuOptions: ActionSheetOption[] = [
    { key: "share", label: t("listing.menuShare"), icon: "share-social-outline", onPress: shareListing },
  ];
  if (isOwnListing) {
    menuOptions.push({
      key: "edit",
      label: t("mylistings.menuEdit"),
      icon: "create-outline",
      onPress: () => router.push(`/edit-listing/${listing.id}`),
    });
    menuOptions.push({
      key: "docs",
      label: t("listing.menuDocs"),
      icon: "document-text-outline",
      onPress: () => router.push(`/listing/documents/${listing.id}`),
    });
    if (listing.status === "active" || listing.status === "under_offer") {
      menuOptions.push({
        key: "sold",
        label: t("mylistings.markSold"),
        icon: "checkmark-done-outline",
        onPress: confirmMarkSold,
      });
      menuOptions.push({
        key: "pause",
        label: t("mylistings.pause"),
        icon: "pause-circle-outline",
        onPress: togglePause,
      });
    } else if (listing.status === "draft") {
      menuOptions.push({
        key: "reactivate",
        label: t("mylistings.reactivate"),
        icon: "play-circle-outline",
        onPress: togglePause,
      });
    }
    menuOptions.push({
      key: "delete",
      label: t("mylistings.menuDelete"),
      icon: "trash-outline",
      destructive: true,
      onPress: confirmDelete,
    });
  } else {
    menuOptions.push({
      key: "report",
      label: t("listing.menuReport"),
      icon: "flag-outline",
      destructive: true,
      onPress: () => setReportSheetVisible(true),
    });
  }

  return (
    <>
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingBottom: spacing.lg }}>
      <View>
        {selectedImage ?? listing.coverImage ?? listing.images[0] ? (
          <Image source={{ uri: selectedImage ?? listing.coverImage ?? listing.images[0] }} style={styles.heroImage} contentFit="cover" cachePolicy="disk" />
        ) : (
          <View style={[styles.heroImage, styles.heroPlaceholder]}>
            <Ionicons name="image-outline" size={40} color={colors.onSurfaceVariant} />
          </View>
        )}
        {listing.images.length > 0 ? (
          <View style={styles.photoCounter}>
            <Ionicons name="images-outline" size={14} color="#fff" />
            <Text style={styles.photoCounterText}>{t("listing.photoCount", { current: Math.max(1, listing.images.indexOf(selectedImage ?? listing.coverImage ?? listing.images[0]) + 1), total: listing.images.length })}</Text>
          </View>
        ) : null}
        <Pressable style={styles.shareButton} onPress={shareListing} accessibilityRole="button" accessibilityLabel={t("listing.share")}>
          <Ionicons name="share-social-outline" size={20} color={colors.primary} />
        </Pressable>
      </View>
      {cachedAt ? <CachedDataNotice savedAt={cachedAt} /> : null}
      {listing.images.length > 1 && (
        <View style={styles.galleryWrap}>
          <View style={styles.galleryHeader}>
            <Text style={styles.galleryTitle}>{t("listing.galleryTitle", { count: listing.images.length })}</Text>
            <Ionicons name="images-outline" size={16} color={colors.onSurfaceVariant} />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.galleryRow, isArabic ? { flexDirection: "row-reverse" } : { flexDirection: "row" }]}
          >
            {listing.images.map((uri, i) => {
              const isCover = (selectedImage ?? listing.coverImage ?? listing.images[0]) === uri;
              return (
                <Pressable key={`${uri}-${i}`} onPress={() => setSelectedImage(uri)} style={[styles.galleryThumb, isCover && styles.galleryThumbActive]} accessibilityRole="button" accessibilityLabel={t("listing.photoCount", { current: i + 1, total: listing.images.length })} accessibilityState={{ selected: isCover }}>
                  <Image source={{ uri: thumbnailUrlFor(uri) ?? uri }} style={styles.galleryThumbImage} contentFit="cover" cachePolicy="disk" />
                  {isCover && (
                    <View style={styles.galleryCoverBadge}>
                      <Ionicons name="star" size={10} color="#fff" />
                      <Text style={styles.galleryCoverBadgeText}>{t("listing.mainImageBadge")}</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      <View style={styles.content}>
        {isClosed && (
          <View style={[styles.expiredBanner, styles.soldBanner]}>
            <Ionicons name="checkmark-done-outline" size={16} color={colors.onSecondaryContainer} />
            <Text style={[styles.expiredBannerText, styles.soldBannerText]}>
              {isSoldThroughPlatform ? t("listing.soldBanner") : t("listing.closedBanner")}
            </Text>
          </View>
        )}
        {isExpired && (
          <View style={styles.expiredBanner}>
            <Ionicons name="time-outline" size={16} color={colors.onErrorContainer} />
            <Text style={styles.expiredBannerText}>
              {isOwnListing
                ? t("listing.expiredOwn")
                : t("listing.expiredOther")}
            </Text>
          </View>
        )}

        <View style={styles.titleRow}>
          <Text style={styles.title}>{listing.title}</Text>
          <Text style={styles.price}>{formatPrice(listing.price, listing.currency)}</Text>
        </View>

        <View style={styles.locationRow}>
          <Ionicons name="location-outline" size={18} color={colors.secondary} />
          <Text style={styles.locationText}>
            {t("listing.locationSubtitle", { city: listing.city, district: listing.district })}
          </Text>
        </View>

        <View style={styles.statsRow}>
          <Stat icon="bed-outline" label={t("card.rooms", { n: listing.bedrooms })} />
          <Stat icon="water-outline" label={t("card.baths", { n: listing.bathrooms })} />
          <Stat icon="scan-outline" label={t("listing.area", { n: listing.areaSqm })} />
        </View>

        <View style={styles.divider} />

        <View style={styles.ownerRow}>
          <PremiumAvatar
            uri={officeLogoUrl ?? ownerProfile?.avatarUrl}
            size={44}
            premium={Boolean(officePremium)}
            icon={listing.officeId ? "business-outline" : "person-outline"}
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.ownerName}>
              {isOwnListing
                ? t("listing.ownAdvertiser")
                : policy.canSeeFullOwnerName
                  ? ownerProfile?.fullName || t("listing.ownerIdentityRevealed")
                  : t("listing.ownerHidden")}
            </Text>
            {/* "معلن موثّق" كانت عبارة ثابتة دومًا بلا أي صلة ببيانات حقيقية —
                الآن تعكس فعليًا ترخيص الوسيط العقاري (فال) إن كان معروفًا. */}
            <Text style={styles.ownerSub}>
              {policy.canSeeFullOwnerName && ownerProfile
                ? ownerProfile.isLicensedBroker
                  ? t("listing.licensedBroker")
                  : t("listing.individualAdvertiser")
                : t("listing.ownerIdentityLater")}
            </Text>
          </View>
        </View>

        {listing.officeId && (
          <Pressable style={({ pressed }) => [styles.officeLinkRow, pressed && { opacity: 0.85 }]} onPress={() => router.push(`/office/${listing.officeId}`)} accessibilityRole="button" accessibilityLabel={t("listing.officePageLink")}>
            <Ionicons name="business-outline" size={16} color={colors.secondary} />
            <Text style={styles.officeLinkText}>{t("listing.officePageLink")}</Text>
            <ForwardChevron size={14} color={colors.secondary} />
          </Pressable>
        )}

        <Text style={styles.sectionTitle}>{t("listing.aboutTitle")}</Text>
        <Text style={styles.description}>{t("listing.aboutBody")}</Text>

        {/* الخدمات المتوفرة — حقل جديد، غائب سابقًا عن شاشة التفاصيل بالكامل. */}
        {listing.utilities && (listing.utilities.electricity || listing.utilities.water || listing.utilities.sewage) && (
          <View style={styles.utilitiesRow}>
            {listing.utilities.electricity && (
              <View style={styles.utilityTag}>
                <Ionicons name="flash-outline" size={14} color={colors.secondary} />
                <Text style={styles.utilityTagText}>{t("listing.utilityElectricity")}</Text>
              </View>
            )}
            {listing.utilities.water && (
              <View style={styles.utilityTag}>
                <Ionicons name="water-outline" size={14} color={colors.secondary} />
                <Text style={styles.utilityTagText}>{t("listing.utilityWater")}</Text>
              </View>
            )}
            {listing.utilities.sewage && (
              <View style={styles.utilityTag}>
                <Ionicons name="construct-outline" size={14} color={colors.secondary} />
                <Text style={styles.utilityTagText}>{t("listing.utilitySewage")}</Text>
              </View>
            )}
          </View>
        )}

        {/* رقم ترخيص/تسجيل الإعلان الرسمي — حقل جديد، غائب سابقًا بالكامل. */}
        {listing.officialAdReference && (
          <Text style={styles.licenseText}>{t("listing.licenseLabel", { reference: listing.officialAdReference })}</Text>
        )}

        {/* حالة صك الملكية المعلنة — معلومة عامة للمشترين فقط، لا تمنح وصولاً
            للمستند ذاته (المشاهدة عبر شاشة المستندات الآمنة بجلسة/تحقق). */}
        {listing.deedStatus && listing.deedStatus !== "unknown" && (
          <View style={styles.deedRow}>
            <Ionicons
              name={
                listing.deedStatus === "has_deed"
                  ? "shield-checkmark-outline"
                  : listing.deedStatus === "on_plan"
                    ? "business-outline"
                    : "time-outline"
              }
              size={14}
              color={colors.secondary}
            />
            <Text style={styles.deedText}>
              {t(
                listing.deedStatus === "has_deed"
                  ? "listing.deedBadgeHas"
                  : listing.deedStatus === "deed_pending"
                    ? "listing.deedBadgePending"
                    : "listing.deedBadgeOnPlan",
              )}
            </Text>
            {isOwnListing && listing.deedNumber && <Text style={styles.deedNumberText}>· {listing.deedNumber}</Text>}
          </View>
        )}
        {displayLocation && (
          <View style={styles.mapCard}>
            <View style={styles.mapCardHeader}>
              <Ionicons name="location" size={16} color={colors.secondary} />
              <Text style={styles.mapCardTitle}>{exactRevealed ? t("listing.mapTitle") : t("listing.mapApproxTitle")}</Text>
            </View>
            <LocationMap point={displayLocation} height={200} />
            {exactRevealed && (
            <View style={styles.mapActions}>
              <Pressable
                style={styles.mapButton}
                onPress={() => Linking.openURL(mapPinUrl(displayLocation))}
              >
                <Ionicons name="map-outline" size={16} color={colors.onPrimary} />
                <Text style={styles.mapButtonText}>{t("listing.mapFull")}</Text>
              </Pressable>
              {exactRevealed && (
              <Pressable
                style={[styles.mapButton, styles.mapButtonSecondary]}
                onPress={() => Linking.openURL(directionsUrl(displayLocation))}
              >
                <Ionicons name="navigate-outline" size={16} color={colors.secondary} />
                <Text style={[styles.mapButtonText, styles.mapButtonTextSecondary]}>{t("listing.mapDirections")}</Text>
              </Pressable>
              )}
            </View>
            )}
            {!exactRevealed && <Text style={styles.locationText}>{t("listing.exactAfterViewing")}</Text>}
          </View>
        )}

      </View>

    </ScrollView>
    <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
        {isClosed ? (
          <View style={styles.ownListingNotice}>
            <Ionicons
              name={isSoldThroughPlatform ? "checkmark-done-outline" : "lock-closed-outline"}
              size={16}
              color={colors.onSurfaceVariant}
            />
            <Text style={styles.ownListingNoticeText}>
              {isSoldThroughPlatform ? t("listing.soldFooterNotice") : t("listing.closedFooterNotice")}
            </Text>
          </View>
        ) : isOwnListing ? (
          isExpired ? (
            <View style={{ gap: spacing.sm }}>
              <View style={styles.durationRow}>
                <Chip label={t("listing.duration180")} active={republishDuration === 180} onPress={() => setRepublishDuration(180)} />
                <Chip label={t("listing.duration90")} active={republishDuration === 90} onPress={() => setRepublishDuration(90)} />
              </View>
              <PrimaryButton label={t("listing.republishButton")} onPress={republish} loading={republishing} />
            </View>
          ) : (
            <View style={{ gap: spacing.sm }}>
              <View style={styles.ownListingNotice}>
                <Ionicons name="information-circle-outline" size={16} color={colors.onSurfaceVariant} />
                <Text style={styles.ownListingNoticeText}>{t("listing.ownListingNotice")}</Text>
              </View>
              {whatsappNumber ? (
                <Pressable style={({ pressed }) => [styles.whatsappButton, pressed && { opacity: 0.85 }]} onPress={openWhatsAppSupport} accessibilityRole="button" accessibilityLabel={t("listing.whatsappSupportButton")}>
                  <Ionicons name="logo-whatsapp" size={20} color="#075E54" />
                  <Text style={styles.whatsappText}>{t("listing.whatsappSupportButton")}</Text>
                </Pressable>
              ) : null}
            </View>
          )
        ) : isExpired ? (
          <View style={styles.ownListingNotice}>
            <Ionicons name="close-circle-outline" size={16} color={colors.onSurfaceVariant} />
            <Text style={styles.ownListingNoticeText}>{t("listing.unavailableNotice")}</Text>
          </View>
        ) : showWhatsappToOwner ? (
          <View style={styles.buyerActions}>
            <PrimaryButton label={t("listing.startConversationButton")} onPress={startConversation} />
            <Pressable style={({ pressed }) => [styles.whatsappButton, pressed && { opacity: 0.85 }]} onPress={openWhatsAppToOwner} accessibilityRole="button" accessibilityLabel={t("listing.whatsappOwnerButton")}>
              <Ionicons name="logo-whatsapp" size={20} color="#075E54" />
              <Text style={styles.whatsappText}>{t("listing.whatsappOwnerButton")}</Text>
            </Pressable>
          </View>
        ) : whatsappNumber ? (
          <View style={styles.buyerActions}>
            <PrimaryButton label={t("listing.startConversationButton")} onPress={startConversation} />
            <Pressable style={({ pressed }) => [styles.whatsappButton, pressed && { opacity: 0.85 }]} onPress={openWhatsApp} accessibilityRole="button" accessibilityLabel={t("listing.whatsappButton")}>
              <Ionicons name="logo-whatsapp" size={20} color="#075E54" />
              <Text style={styles.whatsappText}>{t("listing.whatsappButton")}</Text>
            </Pressable>
          </View>
        ) : (
          <PrimaryButton label={t("listing.startConversationButton")} onPress={startConversation} />
        )}
      </View>
    <ActionSheet visible={menuVisible} onClose={() => setMenuVisible(false)} options={menuOptions} />
    <ActionSheet
      visible={reportSheetVisible}
      onClose={() => setReportSheetVisible(false)}
      title={t("listing.reportSheetTitle")}
      options={REPORT_REASONS.map((r) => ({
        key: r.key,
        label: t(r.labelKey),
        icon: "flag-outline" as const,
        onPress: () => submitReport(r.key),
      }))}
    />
    </>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  photoCounter: { position: "absolute", bottom: spacing.sm, alignSelf: "center", flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6, backgroundColor: "rgba(0,0,0,0.62)", borderRadius: radius.full, paddingHorizontal: 12, paddingVertical: 6 },
  photoCounterText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  shareButton: { position: "absolute", top: spacing.sm, left: spacing.sm, width: 44, height: 44, borderRadius: radius.full, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.95)", borderWidth: 1, borderColor: colors.surfaceContainerHighest },
  loadCenter: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg },
  loadErrorText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: "center" },
  retryButton: {
    minHeight: 48, justifyContent: "center", alignItems: "center", paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  retryButtonText: { color: colors.onPrimary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  heroImage: { width: "100%", height: 280 },
  heroPlaceholder: { alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceContainerLow },
  galleryWrap: { paddingHorizontal: spacing.containerMargin, paddingTop: spacing.sm, gap: spacing.xs },
  galleryHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
  galleryTitle: { fontSize: typography.labelSm.fontSize, fontWeight: "700", color: colors.onSurfaceVariant },
  galleryRow: { gap: spacing.sm, paddingVertical: spacing.xs },
  galleryThumb: {
    width: 72,
    height: 72,
    borderRadius: radius.md,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "transparent",
    position: "relative",
  },
  galleryThumbActive: { borderColor: colors.secondary },
  galleryThumbImage: { width: "100%", height: "100%" },
  galleryCoverBadge: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingVertical: 2,
  },
  galleryCoverBadgeText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  content: { padding: spacing.containerMargin, gap: spacing.md },
  titleRow: { gap: spacing.xs },
  title: { fontSize: typography.headlineLg.fontSize, lineHeight: 32, fontWeight: "700", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  price: { fontSize: typography.priceLg.fontSize, fontWeight: "700", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
  currency: { fontSize: 14, fontWeight: "400" },
  locationRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
  locationText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  lockedNotice: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.DEFAULT,
    padding: spacing.sm,
  },
  lockedNoticeText: { flex: 1, fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  mapCard: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.DEFAULT,
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLow,
  },
  mapCardHeader: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: 6 },
  mapCardTitle: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left", flex: 1 },
  mapCoords: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  mapActions: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  mapButton: {
    flex: 1,
    minHeight: 48,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  mapButtonSecondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.secondary },
  mapButtonText: { fontSize: 14, fontWeight: "700", color: colors.onPrimary, textAlign: "center" },
  mapButtonTextSecondary: { color: colors.secondary },
  statsRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm },
  statItem: { flex: 1, minHeight: 64, alignItems: "center", justifyContent: "center", gap: 4, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceContainerLow, borderWidth: 1, borderColor: colors.surfaceContainerHighest },
  statLabel: { fontSize: 14, fontWeight: "600", color: colors.onSurface, textAlign: "center" },
  divider: { height: 1, backgroundColor: colors.surfaceContainerHighest },
  ownerRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.sm },
  ownerName: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  ownerSub: { fontSize: 13, lineHeight: 19, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  expiredBanner: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.errorContainer,
    borderRadius: radius.DEFAULT,
    padding: spacing.sm,
  },
  expiredBannerText: { flex: 1, fontSize: 12, color: colors.onErrorContainer, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
  soldBanner: { backgroundColor: colors.secondaryContainer },
  soldBannerText: { color: colors.onSecondaryContainer },
  durationRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.sm, justifyContent: "center" },
  officeLinkRow: {
    minHeight: 48,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
  },
  officeLinkText: { flex: 1, fontSize: 14, fontWeight: "700", color: colors.secondary, textAlign: isArabic ? "right" : "left" },
  officeBadge: {
    backgroundColor: colors.secondary,
    borderRadius: radius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  officeBadgeText: { fontSize: 12, fontWeight: "700", color: "#fff" },
  sectionTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "600", textAlign: isArabic ? "right" : "left", color: colors.onSurface },
  description: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 24 },
  footer: {
    paddingHorizontal: spacing.containerMargin,
    paddingTop: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceContainerHighest,
  },
  ownListingNotice: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 6,
    justifyContent: "center",
    paddingVertical: spacing.sm,
  },
  ownListingNoticeText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant },
  buyerActions: { gap: spacing.sm },
  whatsappButton: {
    minHeight: 52,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1.5,
    borderColor: "#128C7E",
    borderRadius: radius.md,
    paddingVertical: 12,
  },
  whatsappText: { color: "#075E54", fontWeight: "700", fontSize: typography.bodyMd.fontSize },
  utilitiesRow: { flexDirection: isArabic ? "row-reverse" : "row", gap: spacing.xs, flexWrap: "wrap" },
  utilityTag: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  utilityTagText: { fontSize: 12, color: colors.onSurfaceVariant, fontWeight: "600" },
  licenseText: { fontSize: 13, lineHeight: 19, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  deedRow: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.xs },
  deedText: { fontSize: 12, color: colors.secondary, fontWeight: "600", textAlign: isArabic ? "right" : "left" },
  deedNumberText: { fontSize: 13, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  });
}
