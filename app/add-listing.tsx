import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet, ActivityIndicator,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Image,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { colors, spacing, typography, radius } from "../src/theme/tokens";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { LocationMap } from "../src/components/LocationPicker";
import { beginLocationPick } from "../src/lib/locationPick";
import { PropertyTypeGrid } from "../src/components/PropertyTypeGrid";
import { ESCROW_COMMISSION_PERCENT } from "../src/lib/freeLimits";
import { getDataService, MissingExclusiveAgreementError } from "../src/lib/dataService";
import { normalizeExcludedPartiesInput, commissionAmount } from "../src/lib/exclusiveAgreement";
import { evaluateListingPrice, ValuationResult } from "../src/lib/propertyValuation";
import { formatPrice, CURRENCIES, CURRENCY_LABEL } from "../src/lib/format";
import { notifyAlert } from "../src/lib/dialogs";
import { useT } from "../src/lib/i18n";
import { useIsArabic } from "../src/lib/language";
import type { PropertyType, ListingPurpose, PropertyCondition, DeedStatus, Listing, Currency } from "../src/lib/types";
import { parseListingDraft, serializeListingDraft, draftHasContent } from "../src/lib/offlineCore";
import { processListingImage } from "../src/lib/imageProcessing";
import { humanErrorMessage } from "../src/components/humanError";

/**
 * شاشة إضافة إعلان — نموذج حقيقي (لا Placeholder). يحفظ الإعلان فعليًا عبر
 * dataService.createListing، ثم **ينتقل تلقائيًا** لصفحة تفاصيل الإعلان
 * الجديد بعد الحفظ (router.replace بدل push، حتى لا يعود المستخدم بالخطأ
 * لنموذج فارغ عند الرجوع للخلف).
 *
 * صور العقار: اختيار من مكتبة الصور (expo-image-picker) يرفعها التطبيق إلى
 * تخزين المنصة (Supabase Storage bucket "listing-images") ويعيد روابطها
 * العامة — راجع dataService.uploadListingImage و supabase/storage.sql.
 */


const MAX_IMAGES = 6;

const PROPERTY_TYPES: { key: PropertyType; labelKey: string }[] = [
  { key: "villa", labelKey: "type.villa" },
  { key: "apartment", labelKey: "type.apartment" },
  { key: "land", labelKey: "type.land" },
  { key: "office", labelKey: "type.office" },
  { key: "farm", labelKey: "type.farm" },
  { key: "shop", labelKey: "type.shop" },
  { key: "showroom", labelKey: "type.showroom" },
  { key: "warehouse", labelKey: "type.warehouse" },
  { key: "building", labelKey: "type.building" },
];

const CONDITIONS: { key: PropertyCondition; labelKey: string }[] = [
  { key: "excellent", labelKey: "addlisting.condExcellent" },
  { key: "good", labelKey: "addlisting.condGood" },
  { key: "needs_renovation", labelKey: "addlisting.condNeedsRenovation" },
  { key: "shell", labelKey: "addlisting.condShell" },
];

const DEED_CHOICES: { key: DeedStatus; labelKey: string }[] = [
  { key: "has_deed", labelKey: "addlisting.deedHasDeed" },
  { key: "deed_pending", labelKey: "addlisting.deedPending" },
  { key: "on_plan", labelKey: "addlisting.deedOnPlan" },
];

export default function AddListingScreen() {
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [checkingAgreement, setCheckingAgreement] = useState(true);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("");
  // العملة المختارة تحدّد وحدة السعر المحفوظ والعرض/الدفع معًا — المبلغ يُحفظ
  // كما أُدخل بعملته المختارة دون أي تحويل.
  const [currency, setCurrency] = useState<Currency>("USD");
  const [purpose, setPurpose] = useState<ListingPurpose>("sale");
  const [propertyType, setPropertyType] = useState<PropertyType>("apartment");
  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [bedrooms, setBedrooms] = useState("");
  const [bathrooms, setBathrooms] = useState("");
  const [areaSqm, setAreaSqm] = useState("");
  const [condition, setCondition] = useState<PropertyCondition>("good");
  // حقلان جديدان لم يكونا موجودين إطلاقًا (اختياريان) — انظر توثيقهما في types.ts.
  const [officialAdReference, setOfficialAdReference] = useState("");
  // حالة صك الملكية المعلنة عند التعبئة — لا تغني عن التوثيق؛ البوابة
  // الخادمية (fn_guard_deal_deed) تُغلق العربون للبيع بلا صك/إعلان has_deed.
  const [deedStatus, setDeedStatus] = useState<DeedStatus>("unknown");
  const [deedNumber, setDeedNumber] = useState("");
  const [electricity, setElectricity] = useState(false);
  const [water, setWater] = useState(false);
  const [sewage, setSewage] = useState(false);

  // الموقع الدقيق (إحداثيات). يُخزَّن في exact_lat/exact_lng ويظهر للمشترين
  // مباشرة في الإعلان (انظر gating.canSeeExactLocation / types.ts).
  const [exactLat, setExactLat] = useState("");
  const [exactLng, setExactLng] = useState("");
  const [locating, setLocating] = useState(false);

  // صور العقار — تُلتقط من مكتبة الصور، وتُرفع إلى تخزين المنصة عند الحفظ
  // (uploadListingImage: Supabase Storage في الوضع الحقيقي، وعودة مباشرة
  // للمسار المحلي في وضع المحاكاة).
  const [pickedImages, setPickedImages] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  // الصورة الرئيسية: يحدد المستخدم صورة واحدة كواجهة الإعلان — تُحفظ في
  // cover_image (إحدى صور images؛ انظر 20261018_listings_cover_image.sql).
  const [mainImageIndex, setMainImageIndex] = useState(0);
  const draftKeyRef = useRef(`aqari_add_listing_draft_${svc.currentUserId || "anon"}`);
  const [draftRestored, setDraftRestored] = useState(false);

  useEffect(() => {
    if (pickedImages.length === 0) {
      setMainImageIndex(0);
      return;
    }
    if (mainImageIndex >= pickedImages.length || mainImageIndex < 0) {
      setMainImageIndex(0);
    }
  }, [pickedImages.length, mainImageIndex]);

  // مقارنات لتقييم معقولية السعر (propertyValuation.ts) — إعلانات المنصة
  // النشطة نفسها، لا بيانات خارجية مخترعة. انظر قسم "تقييم العقار" في وثيقة
  // منطق المنصة لسبب هذا الاختيار.
  const [existingListings, setExistingListings] = useState<Listing[]>([]);
  const [priceAcknowledged, setPriceAcknowledged] = useState(false);

  // بيانات عقد الإدراج الحصري — انظر src/lib/exclusiveAgreement.ts والطبقة 3
  // في وثيقة منطق المنصة. هذا العقد إلزامي قبل نشر أي إعلان بيع.
  const [durationDays, setDurationDays] = useState<90 | 180>(90);
  const [excludedPartiesRaw, setExcludedPartiesRaw] = useState("");
  const [agreedToExclusive, setAgreedToExclusive] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(draftKeyRef.current);
        if (!raw) return;
        const parsedDraft = parseListingDraft(raw);
        if (!parsedDraft) return;
        const draft = { ...parsedDraft.fields, pickedImages: parsedDraft.pickedImages, mainImageIndex: parsedDraft.mainImageIndex } as Record<string, any>;
        if (draftHasContent(parsedDraft)) setDraftRestored(true);
        if (draft.title) setTitle(draft.title);
        if (draft.price) setPrice(draft.price);
        if (draft.currency) setCurrency(draft.currency);
        if (draft.purpose) setPurpose(draft.purpose);
        if (draft.propertyType) setPropertyType(draft.propertyType);
        if (draft.city) setCity(draft.city);
        if (draft.district) setDistrict(draft.district);
        if (draft.bedrooms) setBedrooms(draft.bedrooms);
        if (draft.bathrooms) setBathrooms(draft.bathrooms);
        if (draft.areaSqm) setAreaSqm(draft.areaSqm);
        if (draft.condition) setCondition(draft.condition);
        if (draft.officialAdReference) setOfficialAdReference(draft.officialAdReference);
        if (draft.deedStatus) setDeedStatus(draft.deedStatus);
        if (draft.deedNumber) setDeedNumber(draft.deedNumber);
        if (typeof draft.electricity === "boolean") setElectricity(draft.electricity);
        if (typeof draft.water === "boolean") setWater(draft.water);
        if (typeof draft.sewage === "boolean") setSewage(draft.sewage);
        if (draft.exactLat) setExactLat(draft.exactLat);
        if (draft.exactLng) setExactLng(draft.exactLng);
        if (Array.isArray(draft.pickedImages)) setPickedImages(draft.pickedImages.slice(0, MAX_IMAGES));
        if (typeof draft.mainImageIndex === "number") setMainImageIndex(draft.mainImageIndex);
        if (draft.durationDays) setDurationDays(draft.durationDays);
        if (draft.excludedPartiesRaw) setExcludedPartiesRaw(draft.excludedPartiesRaw);
        if (typeof draft.agreedToExclusive === "boolean") setAgreedToExclusive(draft.agreedToExclusive);
        if (typeof draft.priceAcknowledged === "boolean") setPriceAcknowledged(draft.priceAcknowledged);
      } catch {}
    })();
  }, []);

  useEffect(() => {
    const fields = {
      title,
      price,
      currency,
      purpose,
      propertyType,
      city,
      district,
      bedrooms,
      bathrooms,
      areaSqm,
      condition,
      officialAdReference,
      deedStatus,
      deedNumber,
      electricity,
      water,
      sewage,
      exactLat,
      exactLng,
      durationDays,
      excludedPartiesRaw,
      agreedToExclusive,
      priceAcknowledged,
    };
    const t = setTimeout(() => {
      AsyncStorage.setItem(
        draftKeyRef.current,
        serializeListingDraft(fields, pickedImages, mainImageIndex)
      ).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [title, price, currency, purpose, propertyType, city, district, bedrooms, bathrooms, areaSqm, condition, officialAdReference, deedStatus, deedNumber, electricity, water, sewage, exactLat, exactLng, pickedImages, mainImageIndex, durationDays, excludedPartiesRaw, agreedToExclusive, priceAcknowledged]);

  // بوابة إلزامية: لا نشر إعلان قبل قبول بند الحماية من الالتفاف — وإلا يكون
  // المعلن قد نشر دون أن يكون ملزَمًا بالبند من الأساس.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      svc
        .hasAcceptedCircumventionAgreement(svc.currentUserId)
        .then((accepted) => {
          if (cancelled) return;
          setCheckingAgreement(false);
          if (!accepted) router.push("/agreement");
        })
        .catch(() => {
          if (cancelled) return;
          // فشل الشبكة في فحص الاتفاقية لا يجوز أن يترك الشاشة بيضاء إلى الأبد؛
          // عند فشل الفحص نفتح النموذج ويبقى الإلزام محميًّا على الخادم نفسه —
          // لن ينجح النشر قبل توقيع العقد (MissingExclusiveAgreementError).
          setCheckingAgreement(false);
        });
      return () => {
        cancelled = true;
      };
    }, [])
  );

  // مقارنات تقييم السعر: صفحة خادمية واحدة بنفس المدينة/الحي/النوع/العملة
  // (50 كحد أقصى) بدل تحميل كل الإعلانات النشطة عند فتح الشاشة.
  useEffect(() => {
    if (!city.trim() || !district.trim()) {
      setExistingListings([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      svc
        .searchListingsPage(
          { city: city.trim(), district: district.trim(), propertyType, currency },
          0,
          50
        )
        .then((res) => {
          if (!cancelled) setExistingListings(res.listings);
        })
        .catch(() => {});
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [city, district, propertyType, currency]);

  // أرقام عربية (٠١٢٣) وفارسية تُحوَّل، والسالب/النص لا يتحول صامتًا لموجب.
  const numeric = (s: string) => {
    const normalized = s
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/,/g, "")
      .trim();
    if (!/^\d+(\.\d+)?$/.test(normalized)) return NaN;
    return Number(normalized);
  };

  const valuation: ValuationResult | null = (() => {
    const priceNum = numeric(price);
    const areaNum = numeric(areaSqm);
    if (!priceNum || priceNum <= 0 || !areaNum || areaNum <= 0 || !city.trim() || !district.trim()) return null;
    try {
      return evaluateListingPrice(
        { price: priceNum, currency, areaSqm: areaNum, city: city.trim(), district: district.trim(), propertyType, condition },
        existingListings
      );
    } catch {
      return null;
    }
  })();
  const priceNeedsAcknowledgement = valuation?.flag === "high" || valuation?.flag === "low";

  const commissionPreview = (() => {
    const priceNum = numeric(price);
    try {
      return commissionAmount(priceNum, ESCROW_COMMISSION_PERCENT);
    } catch {
      return null;
    }
  })();

  const pickImages = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notifyAlert(t("profile.permissionTitle"), t("addlisting.permissionImagesMsg"));
      return;
    }
    setPicking(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: MAX_IMAGES - pickedImages.length,
        quality: 0.8,
      });
      if (result.canceled) return;
      const uris = result.assets.map((a) => a.uri);
      setPickedImages((prev) => {
        const next = [...prev, ...uris].slice(0, MAX_IMAGES);
        return next;
      });
    } catch {
      notifyAlert(t("common.opFail", { action: t("addlisting.pickImages") }), t("editlisting.imageUploadFailMsg"));
    } finally {
      setPicking(false);
    }
  };

  const removeImage = (index: number) => {
    setPickedImages((prev) => {
      const next = prev.filter((_, i) => i !== index);
      setMainImageIndex((cur) => {
        if (next.length === 0) return 0;
        if (cur === index) return 0;
        if (cur > index) return cur - 1;
        return cur;
      });
      return next;
    });
  };

  // التقاط الموقع الحالي عبر expo-location (يعمل على iOS وAndroid والويب معًا).
  //
  // ── خطأ حقيقي كان موجودًا هنا ────────────────────────────────────────────
  // الكود القديم كان يستخدم navigator.geolocation مباشرة. هذه الواجهة
  // *أُزيلت من نواة React Native منذ الإصدار 0.60* ولم تعد موجودة إطلاقًا في
  // تطبيق مثبَّت على جوال حقيقي (تعمل فقط داخل متصفح ويب حقيقي). النتيجة:
  // الزر كان يعمل أثناء المعاينة عبر متصفح الويب (expo start --web) فيبدو
  // سليمًا، ثم يفشل بصمت على أي هاتف حقيقي بعد التثبيت برسالة "غير مدعوم" —
  // ليس لأن الجهاز فعلاً لا يدعم تحديد الموقع، بل لأن الكود لم يكن يستخدم
  // الواجهة الصحيحة لذلك أصلاً على الجوال. expo-location تعمل بشكل صحيح على
  // الثلاث منصات (أُضيفت الآن إلى package.json وapp.json).
  const captureLocation = async () => {
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        notifyAlert(t("profile.permissionTitle"), t("addlisting.permissionLocationMsg"));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setExactLat(pos.coords.latitude.toFixed(6));
      setExactLng(pos.coords.longitude.toFixed(6));
    } catch {
      notifyAlert(t("addlisting.locationFailTitle"), t("addlisting.locationFailMsg"));
    } finally {
      setLocating(false);
    }
  };

  // فتح شاشة اختيار الموقع الكاملة. نُسجّل معالج النتيجة عبر جسر locationPick
  // (لا آلية إرجاع قيمة في expo-router)، ثم نمرّر الموقع الحالي ليُفتح عليه.
  const openLocationPicker = () => {
    beginLocationPick((point) => {
      setExactLat(point.lat.toFixed(6));
      setExactLng(point.lng.toFixed(6));
    });
    router.push({
      pathname: "/location-picker",
      params: {
        lat: isValidExactLocation(exactLat, exactLng) ? exactLat : "",
        lng: isValidExactLocation(exactLat, exactLng) ? exactLng : "",
      },
    });
  };

  const save = async () => {
    if (!title.trim()) return notifyAlert(t("addlisting.incompleteTitle"), t("addlisting.incompleteTitleMsg"));
    if (!city.trim() || !district.trim()) return notifyAlert(t("addlisting.incompleteTitle"), t("addlisting.incompleteCityDistrictMsg"));
    const priceNum = numeric(price);
    if (!priceNum || priceNum <= 0) return notifyAlert(t("addlisting.incompleteTitle"), t("addlisting.incompletePriceMsg"));
    const areaNum = numeric(areaSqm);
    if (!areaNum || areaNum <= 0) return notifyAlert(t("addlisting.incompleteTitle"), t("addlisting.incompleteAreaMsg"));
    const bedroomsNum = bedrooms.trim() ? numeric(bedrooms) : 0;
    const bathroomsNum = bathrooms.trim() ? numeric(bathrooms) : 0;
    if (!Number.isInteger(bedroomsNum) || bedroomsNum < 0 || !Number.isInteger(bathroomsNum) || bathroomsNum < 0) {
      return notifyAlert(t("addlisting.incompleteTitle"), t("editlisting.invalidNumberMsg"));
    }
    if ((exactLat.trim() || exactLng.trim()) && !isValidExactLocation(exactLat, exactLng)) {
      return notifyAlert(t("addlisting.incompleteTitle"), t("addlisting.coordsHelper"));
    }
    if (ESCROW_COMMISSION_PERCENT <= 0 || ESCROW_COMMISSION_PERCENT > 100) {
      return notifyAlert(t("addlisting.incompleteTitle"), t("addlisting.incompleteCommissionMsg"));
    }
    if (pickedImages.length === 0) return notifyAlert(t("addlisting.incompleteTitle"), t("addlisting.photoRequired"));
    if (!agreedToExclusive) {
      return notifyAlert(
        t("addlisting.agreementRequiredTitle"),
        t("addlisting.agreementRequiredMsg")
      );
    }
    if (priceNeedsAcknowledgement && !priceAcknowledged) {
      return notifyAlert(
        t("addlisting.priceConfirmTitle"),
        t("addlisting.priceConfirmMsg")
      );
    }

    setSaving(true);
    try {
      // كان الإعلان يُنشأ دومًا بلا ربط بمكتب المستخدم حتى لو سجّل كـ"مكتب أو
      // شركة عقارية" عند التسجيل — فجوة حقيقية اكتُشفت أثناء المراجعة: صفحة
      // المكتب وتقييماته كانتا ستبقيان فارغتين دائمًا مهما نشر المستخدم.
      const myOffice = await svc.getOfficeByOwner(svc.currentUserId);

      // رفع الصور المختارة إلى التخزين أولًا (إن وجدت)، ثم ربط روابطها العامة
      // بالإعلان. بدون تحديد صورة تُستخدم الصورة الافتراضية كما كان سابقًا.
      const uploadedImages: string[] = [];
      for (let i = 0; i < pickedImages.length; i++) {
        const uri = pickedImages[i];
        try {
          const processed = await processListingImage(uri);
          const url = await svc.uploadListingImage(processed.largeUri, processed.thumbUri);
          uploadedImages.push(url);
        } catch (e) {
          const msg = humanErrorMessage(e, t, t("addlisting.saveFail"));
          notifyAlert(t("common.opFail", { action: t("addlisting.saveContinue") }), msg);
          setSaving(false);
          return;
        }
      }
      if (pickedImages.length > 0 && uploadedImages.length !== pickedImages.length) {
        notifyAlert(t("common.opFail", { action: t("addlisting.saveContinue") }), t("addlisting.saveFail"));
        setSaving(false);
        return;
      }
      const coverUrl = uploadedImages.length
        ? uploadedImages[mainImageIndex] ?? uploadedImages[0]
        : null;

      // 1) إنشاء الإعلان كمسودة (لا يظهر في التصفح العام بعد).
      const listing = await svc.createListing({
        ownerId: svc.currentUserId,
        title: title.trim(),
        price: priceNum,
        currency,
        purpose,
        propertyType,
        city: city.trim(),
        district: district.trim(),
        bedrooms: bedroomsNum,
        bathrooms: bathroomsNum,
        areaSqm: areaNum,
        condition,
        images: uploadedImages,
        coverImage: coverUrl,
        featuredUntil: null,
        officeId: myOffice?.id ?? null,
        exactLocation: buildExactLocation(exactLat, exactLng),
        officialAdReference: officialAdReference.trim() || undefined,
        deedStatus,
        deedNumber: deedStatus === "has_deed" ? deedNumber.trim() || null : null,
        utilities: { electricity, water, sewage },
      });

      // 2) توقيع عقد الإدراج الحصري لهذا الإعلان تحديدًا.
      await svc.signExclusiveAgreement({
        listingId: listing.id,
        sellerId: svc.currentUserId,
        durationDays,
        commissionPercent: ESCROW_COMMISSION_PERCENT,
        excludedParties: normalizeExcludedPartiesInput(excludedPartiesRaw),
      });

      // 3) نشر الإعلان فعليًا — يفشل بـ MissingExclusiveAgreementError لو
      //    فُقد العقد لأي سبب (تحقّق مطابق أيضًا على الخادم، دفاع بعمق).
      await svc.activateListing(listing.id);

      // 4) الانتقال الفعلي للواجهة التالية بعد الحفظ — صفحة تفاصيل الإعلان.
      notifyAlert(t("common.opDone", { action: t("addlisting.saveContinue") }), t("addlisting.publishSuccessMsg"));
      try {
        await AsyncStorage.removeItem(draftKeyRef.current);
      } catch {}
      router.replace(`/listing/${listing.id}`);
    } catch (e) {
      const msg = humanErrorMessage(e, t, t("addlisting.saveFail"));
      if (e instanceof MissingExclusiveAgreementError) {
        notifyAlert(t("common.opFail", { action: t("addlisting.saveContinue") }), msg || humanErrorMessage(e, t));
      } else {
        notifyAlert(t("common.opFail", { action: t("addlisting.saveContinue") }), msg);
      }
      // الاحتفاظ بالبيانات والصور كمسودة تلقائياً - لا نمسح الحالة
    } finally {
      setSaving(false);
    }
  };

  // هذان مكوّنان محليّان سبق تعريفهما كدالتين داخل المكوّن المضيف — كل
  // إعادة رسم (أي كل حرف يُكتب في أي حقل) كانت تُنشئ نوع مكوّن جديدًا،
  // فكَّان React كل شجرة Fields (بما فيها الـ TextInput المركَّز) ويعيد
  // تركيبها => اختفاء لوحة المفاتيح وفقدان التركيز بعد أول حرف في كل خانة
  // (Input Blur Bug). التثبيت عبر useCallback يحافظ على نفس المرجع للأنواع
  // فلا يحدث تفكيك؛ النماذج الأخرى التي قد تُعاني الأمر نفسه تُعزل في
  // مكوّنات مستقرة (React.memo / references ثابتة).
  const Field = useCallback(
    ({ label, children }: { label: string; children: React.ReactNode }) => (
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>{label}</Text>
        {children}
      </View>
    ),
    [styles]
  );

  const ToggleButton = useCallback(
    ({ label, active, onPress, compact }: { label: string; active: boolean; onPress: () => void; compact?: boolean }) => (
      <Pressable
        onPress={onPress}
        style={[
          compact ? styles.toggleCompact : styles.toggle,
          active && (compact ? styles.toggleCompactActive : styles.toggleActive),
        ]}
      >
        <Text style={[compact ? styles.toggleCompactText : styles.toggleText, active && (compact ? styles.toggleCompactTextActive : styles.toggleTextActive)]}>{label}</Text>
      </Pressable>
    ),
    [styles]
  );

  const requiredDone = [title.trim(), price.trim(), city.trim(), district.trim(), areaSqm.trim(), pickedImages.length > 0 ? "x" : "", agreedToExclusive ? "x" : ""].filter(Boolean).length;
  const progressPercent = Math.round((requiredDone / 7) * 100);

  if (checkingAgreement) return (<View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={colors.primary} /></View>);

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.progressBox}>
          <Text style={styles.progressText}>{t("addlisting.progress", { percent: progressPercent })}</Text>
          <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${progressPercent}%` }]} /></View>
        </View>
        {draftRestored ? <Text style={styles.helperText}>{t("addlisting.draftRestored")}</Text> : null}
        <Text style={styles.sectionTitle}>{t("addlisting.stepBasics")}</Text>
        <Field label={t("addlisting.titleLabel")}>
          <TextInput value={title} onChangeText={setTitle} style={styles.input} textAlign={isArabic ? "right" : "left"} placeholder={t("addlisting.titlePlaceholder")} placeholderTextColor={colors.outline} />
        </Field>

        <Field label={t("addlisting.purposeLabel")}>
          <View style={styles.row}>
            <ToggleButton label={t("home.buy")} active={purpose === "sale"} onPress={() => setPurpose("sale")} />
            <ToggleButton label={t("home.rent")} active={purpose === "rent"} onPress={() => setPurpose("rent")} />
          </View>
        </Field>

        <Field label={t("addlisting.propertyTypeLabel")}>
          <PropertyTypeGrid
            cards={PROPERTY_TYPES.map((pt) => ({ key: pt.key, label: t(pt.labelKey) }))}
            value={propertyType}
            onSelect={(key) => setPropertyType(key)}
          />
        </Field>

        <Field label={t("addlisting.priceLabel")}>
          <TextInput value={price} onChangeText={setPrice} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} placeholder={t("addlisting.pricePlaceholder")} placeholderTextColor={colors.outline} />
        </Field>

        <Field label={t("addlisting.currencyLabel")}>
          <View style={styles.currencyChips}>
            {CURRENCIES.map((c) => (
              <ToggleButton
                key={c}
                label={CURRENCY_LABEL[c]}
                active={currency === c}
                onPress={() => setCurrency(c)}
                compact
              />
            ))}
          </View>
          <Text style={styles.helperText}>{t("addlisting.priceNote")}</Text>
        </Field>

        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field label={t("addlisting.cityLabel")}>
              <TextInput value={city} onChangeText={setCity} style={styles.input} textAlign={isArabic ? "right" : "left"} placeholder={t("addlisting.cityPlaceholder")} placeholderTextColor={colors.outline} />
            </Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label={t("addlisting.districtLabel")}>
              <TextInput value={district} onChangeText={setDistrict} style={styles.input} textAlign={isArabic ? "right" : "left"} placeholder={t("addlisting.districtPlaceholder")} placeholderTextColor={colors.outline} />
            </Field>
          </View>
        </View>

        <View style={styles.divider} />
        <Text style={styles.sectionTitle}>{t("addlisting.stepLocation")}</Text>
        <Text style={styles.sectionSubtitle}>{t("addlisting.exactLocationTitle")}</Text>
        <Text style={styles.sectionSubtitle}>
          {t("addlisting.exactLocationSubtitle")}
        </Text>
        <Pressable
          style={styles.mapPreview}
          onPress={openLocationPicker}
          accessibilityRole="button"
          accessibilityLabel={t("addlisting.openMapTitle")}
        >
          {isValidExactLocation(exactLat, exactLng) ? (
            <View pointerEvents="none">
              <LocationMap point={buildExactLocation(exactLat, exactLng)!} height={180} />
            </View>
          ) : (
            <View style={styles.mapPreviewPlaceholder}>
              <Ionicons name="map-outline" size={30} color={colors.secondary} />
              <Text style={styles.mapPreviewPlaceholderText}>{t("addlisting.openMapTitle")}</Text>
            </View>
          )}
          <View style={styles.mapPreviewBadge}>
            <Ionicons name="expand-outline" size={14} color={colors.onPrimary} />
            <Text style={styles.mapPreviewBadgeText}>
              {isValidExactLocation(exactLat, exactLng) ? t("addlisting.changeLocation") : t("addlisting.openMapTitle")}
            </Text>
          </View>
        </Pressable>
        <Pressable style={styles.locateButton} onPress={captureLocation} disabled={locating}>
          <Ionicons name="locate-outline" size={18} color={colors.onPrimary} />
          <Text style={styles.locateButtonText}>
            {locating ? t("addlisting.locating") : t("addlisting.useMyLocation")}
          </Text>
        </Pressable>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field label={t("addlisting.latLabel")}>
              <TextInput
                value={exactLat}
                onChangeText={setExactLat}
                style={styles.input}
                textAlign={isArabic ? "right" : "left"}
                placeholder={t("addlisting.latPlaceholder")}
                placeholderTextColor={colors.outline}
                keyboardType="decimal-pad"
              />
            </Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label={t("addlisting.lngLabel")}>
              <TextInput
                value={exactLng}
                onChangeText={setExactLng}
                style={styles.input}
                textAlign={isArabic ? "right" : "left"}
                placeholder={t("addlisting.lngPlaceholder")}
                placeholderTextColor={colors.outline}
                keyboardType="decimal-pad"
              />
            </Field>
          </View>
        </View>
        <Text style={styles.helperText}>
          {t("addlisting.coordsHelper")}
        </Text>
        <View style={styles.divider} />
        <Text style={styles.sectionTitle}>{t("addlisting.stepDetails")}</Text>
         <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field label={t("addlisting.bedroomsLabel")}>
              <TextInput value={bedrooms} onChangeText={setBedrooms} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} placeholder="0" placeholderTextColor={colors.outline} />
            </Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label={t("addlisting.bathroomsLabel")}>
              <TextInput value={bathrooms} onChangeText={setBathrooms} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} placeholder="0" placeholderTextColor={colors.outline} />
            </Field>
          </View>
          <View style={{ flex: 1 }}>
            <Field label={t("addlisting.areaLabel")}>
              <TextInput value={areaSqm} onChangeText={setAreaSqm} keyboardType="numeric" style={styles.input} textAlign={isArabic ? "right" : "left"} placeholder="0" placeholderTextColor={colors.outline} />
            </Field>
          </View>
        </View>

        <Field label={t("addlisting.conditionLabel")}>
          <View style={styles.row}>
            {CONDITIONS.map((c) => (
              <ToggleButton key={c.key} label={t(c.labelKey)} active={condition === c.key} onPress={() => setCondition(c.key)} />
            ))}
          </View>
        </Field>

        {/* حقلان جديدان لم يكونا موجودين إطلاقًا — انظر توثيقهما في types.ts. */}
        <Field label={t("addlisting.utilitiesLabel")}>
          <View style={styles.row}>
            <ToggleButton label={t("listing.utilityElectricity")} active={electricity} onPress={() => setElectricity((v) => !v)} />
            <ToggleButton label={t("listing.utilityWater")} active={water} onPress={() => setWater((v) => !v)} />
            <ToggleButton label={t("listing.utilitySewage")} active={sewage} onPress={() => setSewage((v) => !v)} />
          </View>
        </Field>

        <Field label={t("addlisting.officialRefLabel")}>
          <TextInput
            value={officialAdReference}
            onChangeText={setOfficialAdReference}
            style={styles.input}
            textAlign={isArabic ? "right" : "left"}
            placeholder={t("addlisting.officialRefPlaceholder")}
            placeholderTextColor={colors.outline}
          />
        </Field>

        {/* وثائق الملكية: حالة الصك المعلنة عند النشر ◇ رقم الصك عند has_deed.
            التوثيق القانوني الحقيقي يُدار من شاشة مستندات الإعلان لاحقًا —
            حقل "unknown" سلوك قديم (لا إعلان ولا صك). */}
        <Field label={t("addlisting.deedTitle")}>
          <Text style={styles.helperText}>{t("addlisting.deedSubtitle")}</Text>
          <View style={styles.row}>
            {DEED_CHOICES.map((choice) => (
              <ToggleButton
                key={choice.key}
                label={t(choice.labelKey)}
                active={deedStatus === choice.key}
                onPress={() => setDeedStatus(choice.key)}
              />
            ))}
          </View>
          {deedStatus === "has_deed" && (
            <TextInput
              value={deedNumber}
              onChangeText={setDeedNumber}
              style={[styles.input, styles.deedNumberInput]}
              textAlign={isArabic ? "right" : "left"}
              placeholder={t("addlisting.deedNumberPlaceholder")}
              placeholderTextColor={colors.outline}
            />
          )}
        </Field>

        {valuation && valuation.flag !== "insufficient_data" && (
          <View
            style={[
              styles.valuationBox,
              valuation.flag === "normal" ? styles.valuationNormal : styles.valuationWarning,
            ]}
          >
            <Ionicons
              name={valuation.flag === "normal" ? "checkmark-circle-outline" : "warning-outline"}
              size={16}
              color={valuation.flag === "normal" ? colors.success : colors.error}
            />
            <Text style={styles.valuationText}>{isArabic ? valuation.message : t("addlisting.priceConfirmMsg")}</Text>
          </View>
        )}
        {valuation?.flag === "insufficient_data" && (
          <Text style={styles.helperText}>
            {t("addlisting.insufficientData")}
          </Text>
        )}

        {priceNeedsAcknowledgement && (
          <Pressable style={styles.checkboxRow} onPress={() => setPriceAcknowledged((v) => !v)}>
            <Ionicons
              name={priceAcknowledged ? "checkbox" : "square-outline"}
              size={22}
              color={priceAcknowledged ? colors.secondary : colors.outline}
            />
            <Text style={styles.checkboxLabel}>{t("addlisting.priceAck")}</Text>
          </Pressable>
        )}

        <Field label={t("addlisting.imagesLabel", { max: MAX_IMAGES })}>
          {pickedImages.length > 0 && (
            <View style={styles.photoGrid}>
              {pickedImages.map((uri, i) => {
                const isMain = i === mainImageIndex;
                return (
                  <View key={`${uri}-${i}`} style={[styles.photoThumb, isMain && styles.photoThumbMain]}>
                    <Image source={{ uri }} style={styles.photo} />
                    <Pressable style={styles.photoMain} onPress={() => setMainImageIndex(i)} hitSlop={6} accessibilityLabel={t("addlisting.mainImageBadge")}>
                      <Ionicons name={isMain ? "star" : "star-outline"} size={18} color={isMain ? colors.secondary : colors.onSurfaceVariant} />
                    </Pressable>
                    <Pressable style={styles.photoRemove} onPress={() => removeImage(i)} accessibilityLabel={t("common.delete")}>
                      <Ionicons name="close-circle" size={20} color={colors.error} />
                    </Pressable>
                    {isMain && <Text style={styles.photoMainBadge}>{t("addlisting.mainImageBadge")}</Text>}
                  </View>
                );
              })}
            </View>
          )}
          {pickedImages.length < MAX_IMAGES && (
            <Pressable style={styles.photoAdd} onPress={pickImages} disabled={picking}>
              <Ionicons name="images-outline" size={22} color={colors.secondary} />
              <Text style={styles.photoAddText}>
                {picking ? t("addlisting.picking") : pickedImages.length ? t("addlisting.addMoreImages") : t("addlisting.pickImages")}
              </Text>
            </Pressable>
          )}
          <Text style={styles.helperText}>
            {t("addlisting.photosCount", { count: pickedImages.length, max: MAX_IMAGES })}
          </Text>
          <Text style={styles.helperText}>
            {t("addlisting.imagesHelper")}
          </Text>
          <Text style={styles.helperText}>
            {t("addlisting.mainImageHelper")}
          </Text>
        </Field>

        <View style={styles.divider} />

        <Text style={styles.sectionTitle}>{t("addlisting.stepPublish")}</Text>
        <Text style={styles.sectionSubtitle}>{t("addlisting.exclusiveTitle")}</Text>
        <Text style={styles.sectionSubtitle}>
          {t("addlisting.exclusiveSubtitle")}
        </Text>

        <Field label={t("addlisting.durationLabel")}>
          <View style={styles.row}>
            <ToggleButton label={t("listing.duration90")} active={durationDays === 90} onPress={() => setDurationDays(90)} />
            <ToggleButton label={t("listing.duration180")} active={durationDays === 180} onPress={() => setDurationDays(180)} />
          </View>
        </Field>

        <Field label={t("addlisting.commissionLabel")}>
          <Text style={styles.fixedCommission}>
            {t("addlisting.commissionFixed", { pct: ESCROW_COMMISSION_PERCENT })}
          </Text>
        </Field>

        {commissionPreview !== null && (
          <Text style={styles.commissionPreview}>
            {t("addlisting.commissionPreview", { amount: formatPrice(commissionPreview, currency) })}
          </Text>
        )}

        <Field label={t("addlisting.excludedLabel")}>
          <TextInput
            value={excludedPartiesRaw}
            onChangeText={setExcludedPartiesRaw}
            style={[styles.input, { minHeight: 60, textAlignVertical: "top" }]}
            textAlign={isArabic ? "right" : "left"}
            multiline
            placeholder={t("addlisting.excludedPlaceholder")}
            placeholderTextColor={colors.outline}
          />
        </Field>
        <Text style={styles.helperText}>
          {t("addlisting.excludedHelper")}
        </Text>

        <Pressable style={styles.checkboxRow} onPress={() => setAgreedToExclusive((v) => !v)}>
          <Ionicons
            name={agreedToExclusive ? "checkbox" : "square-outline"}
            size={22}
            color={agreedToExclusive ? colors.secondary : colors.outline}
          />
          <Text style={styles.checkboxLabel}>
            {t("addlisting.exclusiveAgree", { commission: ESCROW_COMMISSION_PERCENT, days: durationDays })}
          </Text>
        </Pressable>
      </ScrollView>

      <View style={styles.footer}>
        <PrimaryButton label={t("addlisting.saveContinue")} onPress={save} loading={saving} />
      </View>
    </KeyboardAvoidingView>
  );
}

function buildExactLocation(lat: string, lng: string): { lat: number; lng: number } | undefined {
  // Number("") === 0: بلا هذا الفحص كان إعلان بلا موقع يُحفظ عند (0,0).
  if (!lat.trim() || !lng.trim()) return undefined;
  const a = Number(lat.trim());
  const b = Number(lng.trim());
  if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  if (a < -90 || a > 90 || b < -180 || b > 180) return undefined;
  return { lat: a, lng: b };
}

function isValidExactLocation(lat: string, lng: string): boolean {
  return buildExactLocation(lat, lng) !== undefined;
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.containerMargin, gap: spacing.md, paddingBottom: 120 },
  field: { gap: 6 },
  fieldLabel: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
  input: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: typography.bodyMd.fontSize,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerLowest,
  },
  row: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.sm },
  toggle: {
    flexGrow: 1,
    flexBasis: "30%",
    minWidth: 96,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    alignItems: "center",
  },
  toggleActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  toggleText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurface, fontWeight: "600" },
  toggleTextActive: { color: colors.onPrimary },
  currencyChips: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.sm },
  toggleCompact: {
    flexGrow: 1,
    flexBasis: "20%",
    minWidth: 86,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    alignItems: "center",
  },
  toggleCompactActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  toggleCompactText: { fontSize: typography.bodyMd.fontSize, color: colors.onSurface, fontWeight: "600" },
  toggleCompactTextActive: { color: colors.onPrimary },
  photoGrid: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.sm },
  photoThumb: { width: 84, height: 84, borderRadius: radius.md, overflow: "hidden", position: "relative" },
  photoThumbMain: { borderWidth: 2, borderColor: colors.secondary },
  photo: { width: "100%", height: "100%" },
  photoRemove: { position: "absolute", top: 2, left: 2, backgroundColor: colors.surface, borderRadius: radius.full },
  photoMain: {
    position: "absolute",
    top: 2,
    right: 2,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    padding: 1,
  },
  photoMainBadge: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0,0,0,0.55)",
    paddingVertical: 2,
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  photoAdd: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerLow,
  },
  photoAddText: { fontSize: typography.bodyMd.fontSize, color: colors.secondary, fontWeight: "600" },
  valuationBox: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "flex-start",
    gap: 6,
    borderRadius: radius.DEFAULT,
    padding: spacing.sm,
    borderWidth: 1,
  },
  valuationNormal: { backgroundColor: colors.surfaceContainerLow, borderColor: colors.outlineVariant },
  valuationWarning: { backgroundColor: colors.errorContainer, borderColor: colors.error },
  valuationText: { flex: 1, fontSize: 12, color: colors.onSurface, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
  divider: { height: 1, backgroundColor: colors.surfaceContainerHighest, marginVertical: spacing.xs },
  locateButton: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  locateButtonText: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onPrimary },
  // معاينة الخريطة (غير قابلة للسحب) — الضغط عليها يفتح شاشة اختيار الموقع
  // الكاملة، فلا يتعارض سحب الخريطة مع تمرير النموذج الطويل.
  mapPreview: {
    borderRadius: radius.DEFAULT,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLow,
    position: "relative",
  },
  mapPreviewPlaceholder: {
    height: 160,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  mapPreviewPlaceholderText: { fontSize: 13, fontWeight: "600", color: colors.secondary },
  mapPreviewBadge: {
    position: "absolute",
    bottom: 8,
    start: 8,
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.secondary,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  mapPreviewBadgeText: { fontSize: 12, fontWeight: "700", color: colors.onPrimary },
progressBox: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.surfaceContainerLow, borderWidth: 1, borderColor: colors.surfaceContainerHighest },
progressText: { fontSize: 14, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
progressTrack: { height: 8, borderRadius: radius.full, backgroundColor: colors.surfaceContainerHigh, overflow: "hidden", flexDirection: isArabic ? "row-reverse" : "row" },
progressFill: { height: "100%", borderRadius: radius.full, backgroundColor: colors.secondary },
sectionTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
sectionSubtitle: { fontSize: typography.bodyMd.fontSize, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 20 },
commissionPreview: { fontSize: typography.bodyMd.fontSize, color: colors.secondary, fontWeight: "600", textAlign: isArabic ? "right" : "left" },
fixedCommission: { fontSize: typography.bodyMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
deedNumberInput: { marginTop: spacing.sm },
helperText: { fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left", lineHeight: 18 },
checkboxRow: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.DEFAULT,
    padding: spacing.md,
  },
  checkboxLabel: { flex: 1, fontSize: typography.bodyMd.fontSize, color: colors.onSurface, textAlign: isArabic ? "right" : "left", lineHeight: 22 },
  footer: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    padding: spacing.containerMargin,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceContainerHighest,
  },
  });
}
