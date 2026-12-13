/**
 * search.ts
 * ----------------------------------------------------------------------------
 * محرك البحث والفلترة — "الأهم" بحسب طلب صاحب المنتج صراحة. مسؤول عن أمرين:
 *
 * 1) تطبيق فلاتر مركّبة (AND) على قائمة الإعلانات.
 * 2) إن لم تُوجد نتائج مباشرة، محاولة اقتراحات ذكية بدل شاشة فارغة: أحياء
 *    مجاورة → المدينة كاملة → نطاق سعر أوسع → استسلام صريح (لا نتائج مصطنعة).
 *
 * ملاحظة أمانة مهمة: خريطة "قرب الأحياء" (ADJACENCY) بيانات يجب أن يُدخلها
 * ويراجعها شخص يعرف جغرافيا السودان فعليًا — أنا لا أملك معرفة موثوقة بهذا
 * على المستوى الدقيق. المزروع هنا هو المثال الذي أعطاه صاحب المنتج بالضبط
 * (شمبات → الصافية، كافوري) لإثبات أن الآلية تعمل، وليس بيانات جغرافية نهائية.
 * هذا الملف بيور (pure) ومُختبر بالكامل بمعزل عن دقة بيانات الأحياء نفسها.
 * ----------------------------------------------------------------------------
 */

import type { Currency, Listing, ListingPurpose, PropertyType } from "./types";

export interface ListingFilters {
  /** نص حر يطابق العنوان/المدينة/الحي (شاشة الرئيسية). */
  query?: string;
  purpose?: ListingPurpose;
  propertyType?: PropertyType;
  city?: string;
  district?: string;
  /** عملة فلتر السعر. عند تحديدها لا تُطابق إلا إعلانات بنفس العملة (لا تحويل). */
  currency?: Currency;
  minPrice?: number;
  maxPrice?: number;
  minBedrooms?: number;
  minBathrooms?: number;
  minAreaSqm?: number;
}

/**
 * خريطة قرب الأحياء: المفتاح `${city}|${district}`، والقيمة أسماء أقرب
 * الأحياء (نفس المدينة) مرتبة من الأقرب. **بيانات توضيحية قابلة للتوسيع.**
 */
export type AdjacencyMap = Record<string, string[]>;

/** المثال المزروع بالضبط كما ورد: شمبات → الصافية، كافوري (توضيحي فقط). */
export const SEED_ADJACENCY_MAP: AdjacencyMap = {
  "الخرطوم|شمبات": ["الصافية", "كافوري"],
  // إضافات مبنية على مصادر موثّقة (ويكيبيديا العربية + دليل أحياء الخرطوم)
  // لا افتراضات — راجعها محليًا قبل الاعتماد الكامل عليها في الإنتاج:
  // - "الخرطوم 2": يحدها شرقًا شارع أفريقيا، غربًا "الخرطوم 3"، جنوبًا "العمارات".
  // - "العمارات": يجاورها فعليًا الرياض، الصحافة شرق، الصفا، امتداد ناصر،
  //   الديوم الشرقية (بحسب دليل أحياء الخرطوم).
  // - "الرياض": امتداد طبيعي للعمارات (الدرجة الأولى) بحسب ويكيبيديا.
  "الخرطوم|الخرطوم 2": ["الخرطوم 3", "العمارات"],
  "الخرطوم|العمارات": ["الرياض", "الخرطوم 2", "الصحافة شرق", "الصفا", "امتداد ناصر", "الديوم الشرقية"],
  "الخرطوم|الرياض": ["العمارات"],
};

export type RelaxationType =
  | "nearby_district"
  | "same_city_any_district"
  | "wider_price_range";

export interface RelaxationGroup {
  /** اسم الحي الذي جاءت منه هذه المجموعة (فقط لنوع nearby_district). */
  district: string;
  listings: Listing[];
}

export interface SearchResult {
  /** النتائج المباشرة المطابقة للفلاتر كما هي، إن وُجدت. */
  exactListings: Listing[];
  /** موجودة فقط إن كانت exactListings فارغة ووُجد اقتراح بديل. */
  relaxation: {
    type: RelaxationType;
    message: string;
    /** مسطّحة لعرض سريع؛ مطابقة لمجموع groups إن وُجدت، أو لنتائج المدينة/نطاق السعر الموسّع. */
    listings: Listing[];
    /** موجودة فقط لنوع nearby_district — لعرض النتائج مجمّعة باسم كل حي. */
    groups?: RelaxationGroup[];
  } | null;
}

const PRICE_WIDEN_FACTOR = 0.2; // ±20%

function normalizeKey(city: string, district: string): string {
  return `${city.trim()}|${district.trim()}`;
}

function matchesFilters(listing: Listing, filters: ListingFilters): boolean {
  if (listing.status !== "active") return false;
  if (filters.query) {
    const q = filters.query.trim().toLowerCase();
    if (
      q &&
      !listing.title.toLowerCase().includes(q) &&
      !listing.city.toLowerCase().includes(q) &&
      !listing.district.toLowerCase().includes(q)
    )
      return false;
  }
  if (filters.purpose && listing.purpose !== filters.purpose) return false;
  if (filters.propertyType && listing.propertyType !== filters.propertyType) return false;
  if (filters.city && listing.city !== filters.city) return false;
  if (filters.district && listing.district !== filters.district) return false;
  // فلتر السعر لا يُقارن إلا داخل نفس العملة (التطبيق لا يحوّل بين العملات).
  // بدون تحديد عملة، تُطبَّق حدود السعر على كل الإعلانات — لذا نتيح للواجهة
  // ربط فلتر السعر بعملة صريحة لتجنّب مقارنة 70000 SDG بـ 300000 USD.
  if (filters.currency && listing.currency !== filters.currency) return false;
  if (filters.minPrice !== undefined && listing.price < filters.minPrice) return false;
  if (filters.maxPrice !== undefined && listing.price > filters.maxPrice) return false;
  if (filters.minBedrooms !== undefined && listing.bedrooms < filters.minBedrooms) return false;
  if (filters.minBathrooms !== undefined && listing.bathrooms < filters.minBathrooms) return false;
  if (filters.minAreaSqm !== undefined && listing.areaSqm < filters.minAreaSqm) return false;
  return true;
}

export type PremiumJudge = (listing: Listing) => boolean;

/**
 * ترتيب نتائج البحث (قرار صاحب المنتج): ضمن نفس مجموعة الصلة تُتصدَّر
 * إعلانات المكاتب/الشركات المميزة (دليل الثقة الظاهر على البطاقة)، ثم
 * الأحدث صدورًا أولًا. دالة نقية مستقرة — نفس الترتيب مع أي مصدر بيانات،
 * ونقطة ارتكاز واحدة لنقلها لاحقًا إلى فرز خادمي/قاعدة بيانات.
 */
export function rankSearchResults(listings: Listing[], isPremium: PremiumJudge): Listing[] {
  const arr = listings.slice();
  arr.sort((a, b) => {
    const pa = isPremium(a) ? 1 : 0;
    const pb = isPremium(b) ? 1 : 0;
    if (pa !== pb) return pb - pa;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
  return arr;
}

function filterListings(listings: Listing[], filters: ListingFilters): Listing[] {
  return listings.filter((l) => matchesFilters(l, filters));
}

export function searchListings(
  listings: Listing[],
  filters: ListingFilters,
  adjacency: AdjacencyMap = SEED_ADJACENCY_MAP
): SearchResult {
  const exact = filterListings(listings, filters);
  if (exact.length > 0) {
    return { exactListings: exact, relaxation: null };
  }

  // --- محاولة 1: أحياء مجاورة (فقط إن كانت المدينة والحي محدَّدين) ---
  if (filters.city && filters.district) {
    const key = normalizeKey(filters.city, filters.district);
    const nearby = adjacency[key] ?? [];
    const groups: RelaxationGroup[] = [];

    for (const nearbyDistrict of nearby) {
      const results = filterListings(listings, { ...filters, district: nearbyDistrict });
      if (results.length > 0) groups.push({ district: nearbyDistrict, listings: results });
    }

    if (groups.length > 0) {
      const flattened = groups.flatMap((g) => g.listings);
      const districtNames = groups.map((g) => `${g.district} (${g.listings.length})`).join("، ");
      return {
        exactListings: [],
        relaxation: {
          type: "nearby_district",
          message: `لا نتائج في ${filters.district}، لكن وجدنا نتائج قريبة في: ${districtNames}`,
          listings: flattened,
          groups,
        },
      };
    }
  }

  // --- محاولة 2: نفس المدينة بلا قيد الحي ---
  if (filters.city && filters.district) {
    const { district, ...withoutDistrict } = filters;
    const cityWide = filterListings(listings, withoutDistrict);
    if (cityWide.length > 0) {
      return {
        exactListings: [],
        relaxation: {
          type: "same_city_any_district",
          message: `لا نتائج في ${filters.district} أو ما حولها، إليك نتائج من ${filters.city} بشكل عام`,
          listings: cityWide,
        },
      };
    }
  }

  // --- محاولة 3: توسيع نطاق السعر (±20%) إن كان محددًا ---
  if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
    const widened: ListingFilters = {
      ...filters,
      minPrice: filters.minPrice !== undefined ? filters.minPrice * (1 - PRICE_WIDEN_FACTOR) : undefined,
      maxPrice: filters.maxPrice !== undefined ? filters.maxPrice * (1 + PRICE_WIDEN_FACTOR) : undefined,
    };
    const widenedResults = filterListings(listings, widened);
    if (widenedResults.length > 0) {
      return {
        exactListings: [],
        relaxation: {
          type: "wider_price_range",
          message: "لا نتائج ضمن نطاق السعر المحدد، إليك نتائج بنطاق سعر أوسع (±20%)",
          listings: widenedResults,
        },
      };
    }
  }

  // --- لا نتائج نهائيًا بعد كل المحاولات — لا نتائج مصطنعة ---
  return { exactListings: [], relaxation: null };
}

// ---------------------------------------------------------------------------
// بحث خادمي بصفحات (المرحلة 3): نفس الفلاتر أعلاه تُطبَّق على الخادم عبر
// RPC `search_listings_page` (Supabase) أو مرآتها هنا (Mock/اختبارات)، فلا
// تُحمَّل كل الإعلانات النشطة إلى الجهاز. الترتيب الموحّد: إعلان مميز سارٍ
// أولًا، ثم مكتب مميز، ثم الأحدث.
// ---------------------------------------------------------------------------

export const DEFAULT_LISTING_PAGE_SIZE = 20;
export const MAX_LISTING_PAGE_SIZE = 50;

export interface ListingPage {
  listings: Listing[];
  /** إجمالي المطابق للفلاتر (لا حجم الصفحة). */
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

/** تطبيع الفلاتر قبل إرسالها للخادم/تطبيقها محليًا: قصّ النصوص وإسقاط
 *  القيم غير الصالحة (NaN/سالب) بدل إرسالها لتفشل أو تُرجع صفرًا بصمت. */
export function normalizeListingFilters(filters: ListingFilters): ListingFilters {
  const out: ListingFilters = {};
  const text = (v?: string) => {
    const t = v?.trim();
    return t ? t : undefined;
  };
  const num = (v?: number) => (v !== undefined && Number.isFinite(v) && v >= 0 ? v : undefined);
  out.query = text(filters.query);
  out.purpose = filters.purpose;
  out.propertyType = filters.propertyType;
  out.city = text(filters.city);
  out.district = text(filters.district);
  out.currency = filters.currency;
  out.minPrice = num(filters.minPrice);
  out.maxPrice = num(filters.maxPrice);
  if (out.minPrice !== undefined && out.maxPrice !== undefined && out.minPrice > out.maxPrice) {
    [out.minPrice, out.maxPrice] = [out.maxPrice, out.minPrice];
  }
  const bed = num(filters.minBedrooms);
  out.minBedrooms = bed !== undefined ? Math.floor(bed) : undefined;
  const bath = num(filters.minBathrooms);
  out.minBathrooms = bath !== undefined ? Math.floor(bath) : undefined;
  out.minAreaSqm = num(filters.minAreaSqm);
  for (const k of Object.keys(out) as (keyof ListingFilters)[]) {
    if (out[k] === undefined) delete out[k];
  }
  return out;
}

export function normalizePage(page = 0, pageSize = DEFAULT_LISTING_PAGE_SIZE): { page: number; pageSize: number } {
  const p = Number.isFinite(page) ? Math.max(0, Math.floor(page)) : 0;
  const size = Number.isFinite(pageSize)
    ? Math.min(MAX_LISTING_PAGE_SIZE, Math.max(1, Math.floor(pageSize)))
    : DEFAULT_LISTING_PAGE_SIZE;
  return { page: p, pageSize: size };
}

function isFeaturedNow(l: Listing, nowMs: number): boolean {
  return l.featuredUntil != null && new Date(l.featuredUntil).getTime() >= nowMs;
}

/** مرآة Mock/اختبارات لبحث الخادم بصفحات — نفس الفلاتر والترتيب والصفحات. */
export function paginateListings(
  listings: Listing[],
  filters: ListingFilters,
  page = 0,
  pageSize = DEFAULT_LISTING_PAGE_SIZE,
  isPremium: PremiumJudge = () => false,
  nowISO: string = new Date().toISOString()
): ListingPage {
  const f = normalizeListingFilters(filters);
  const { page: p, pageSize: size } = normalizePage(page, pageSize);
  const nowMs = new Date(nowISO).getTime();
  const matched = filterListings(listings, f).sort((a, b) => {
    const fa = isFeaturedNow(a, nowMs) ? 1 : 0;
    const fb = isFeaturedNow(b, nowMs) ? 1 : 0;
    if (fa !== fb) return fb - fa;
    const pa = isPremium(a) ? 1 : 0;
    const pb = isPremium(b) ? 1 : 0;
    if (pa !== pb) return pb - pa;
    const byDate = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });
  const start = p * size;
  return {
    listings: matched.slice(start, start + size),
    total: matched.length,
    page: p,
    pageSize: size,
    hasMore: start + size < matched.length,
  };
}

export interface RelaxationAttempt {
  type: RelaxationType;
  /** حي الاقتراح لنوع nearby_district فقط. */
  district?: string;
  filters: ListingFilters;
}

/**
 * محاولات الاقتراح عند صفر نتائج خادمية، بنفس ترتيب searchListings المحلي:
 * أحياء مجاورة (محاولة لكل حي) → المدينة كاملة → سعر أوسع ±20%. الشاشة
 * تنفّذها كاستعلامات خادمية متتابعة وتقف عند أول محاولة فيها نتائج، فلا
 * حاجة لتحميل كل الإعلانات لبناء الاقتراحات.
 */
export function buildRelaxationAttempts(
  filters: ListingFilters,
  adjacency: AdjacencyMap = SEED_ADJACENCY_MAP
): RelaxationAttempt[] {
  const f = normalizeListingFilters(filters);
  const attempts: RelaxationAttempt[] = [];
  if (f.city && f.district) {
    for (const nearbyDistrict of adjacency[normalizeKey(f.city, f.district)] ?? []) {
      attempts.push({ type: "nearby_district", district: nearbyDistrict, filters: { ...f, district: nearbyDistrict } });
    }
    const { district: _district, ...withoutDistrict } = f;
    attempts.push({ type: "same_city_any_district", filters: withoutDistrict });
  }
  if (f.minPrice !== undefined || f.maxPrice !== undefined) {
    attempts.push({
      type: "wider_price_range",
      filters: {
        ...f,
        minPrice: f.minPrice !== undefined ? f.minPrice * (1 - PRICE_WIDEN_FACTOR) : undefined,
        maxPrice: f.maxPrice !== undefined ? f.maxPrice * (1 + PRICE_WIDEN_FACTOR) : undefined,
      },
    });
  }
  return attempts;
}
