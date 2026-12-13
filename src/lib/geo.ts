/**
 * geo.ts
 * ----------------------------------------------------------------------------
 * أدوات جغرافية نقية (pure) بلا أي اعتماد على إكpo/SDK — قابلة للاختبار الكامل
 * بمعزل عن الخريطة. تغطي:
 *   1) حساب المسافة بين نقطتين (Haversine) بالكيلومتر.
 *   2) بناء رابط اتجاهات (مجاني، يفتح في متصفح/تطبيق الملاحة للمستخدم — لا
 *      يتطلب أي مفتاح منا) من إحداثيات العقار.
 *   3) "الدائرة التقريبية" — تُحجب العين بموقع غير دقيق حول العقار. تُستخدم
 *      فقط في حالات خاصة مستقبلية (حاليًا الموقع الدقيق ظاهر مباشرة بلا شرط
 *      عربون — انظر gating.canSeeExactLocation).
 *
 * نظام الإحداثيات: خط العرض (lat) بين -90 و90، خط الطول (lng) بين -180 و180
 * (WGS84 — نفس نظام خرائط OSM/Google). نصف قطر الأرض 6371 كم.
 * ----------------------------------------------------------------------------
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** تحقّق من معقولية إحداثية (ضمن نطاقات WGS84 الصحيحة). */
export function isValidGeoPoint(point: GeoPoint | null | undefined): point is GeoPoint {
  if (!point) return false;
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180 &&
    !(point.lat === 0 && point.lng === 0) // (0,0) في خليج غينيا — عادة قيمة "فارغة"
  );
}

/** المسافة بالكيلومتر بين نقطتين (Haversine) — دقة كافية للجوار والتقريب. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/**
 * الدائرة التقريبية حول الموقع: نقطة عشوائية حتمية على بعد minHidingRadius كم
 * من الموقع الفعلي، في اتجاه ثابت (لا عشوائية بين الطلبات — ثبات للمستخدم
 * والتخزين المؤقت). متاحة لاستخدامات مستقبلية؛ لا تُستخدم في العرض الحالي
 * لأن الموقع الدقيق يُعرض مباشرة (انظر gating.canSeeExactLocation).
 * بذرة ثابتة تضمن تطابق النتيجة في كل استدعاء (لا مظهر "متحرك" مزعج).
 */
export function approximateLocation(point: GeoPoint, minHidingRadiusKm = 1.5): GeoPoint {
  // زاوية ثابتة 45° وبُعد ثابت = minHidingRadiusKm → نقطة حتمية.
  const bearing = toRad(45);
  const d = minHidingRadiusKm / EARTH_RADIUS_KM;
  const lat1 = toRad(point.lat);
  const lng1 = toRad(point.lng);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(bearing)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );
  return { lat: (lat2 * 180) / Math.PI, lng: (lng2 * 180) / Math.PI };
}

/** رابط اتجاهات مجاني إلى الموقع — يفتح في خرائط/ملاحة المستخدم (لا مفتاح لنا). */
export function directionsUrl(point: GeoPoint): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${point.lat},${point.lng}`
  )}`;
}

/** رابط خرائط عام (بدون مسار) — لعرض العلامة في متصفح. */
export function mapPinUrl(point: GeoPoint, zoom = 17): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(`${point.lat},${point.lng}`)}&z=${zoom}`;
}

/**
 * الإحداثيات التي ينبغي عرضها للمستخدم بناءً على صلاحية الإفصاح:
 *   - canRevealExact === true  → الموقع الدقيق.
 *   - وإلا → دائرة تقريبية. (حاليًا يُمرَّر true دائمًا من الواجهة — الموقع
 *     الدقيق ظاهر مباشرة بلا اشتراط عربون.)
 */
export function locationToDisplay(
  exact: GeoPoint | null | undefined,
  canRevealExact: boolean
): GeoPoint | null {
  if (!isValidGeoPoint(exact)) return null;
  return canRevealExact ? exact : approximateLocation(exact);
}

/**
 * فك رسالة صادرة من خريطة OSM (WebView/iframe) — تنسيق:
 * `{ "type": "pick", "lat": <number>, "lng": <number> }`.
 * يُرجع النقطة أو null إذا كانت رسالة غير صالحة/غير انتقاء.
 */
export function parsePickMessage(raw: string): GeoPoint | null {
  try {
    const data = JSON.parse(raw);
    if (data && data.type === "pick" && Number.isFinite(data.lat) && Number.isFinite(data.lng)) {
      return { lat: data.lat, lng: data.lng };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * فك رسالة نقر على دبوس إعلان في خريطة متعددة النقاط (ListingsMap) — تنسيق:
 * `{ "type": "tapListing", "id": "<listingId>" }`. يُرجع المعرف أو null.
 */
export function parseListingTapMessage(raw: string): string | null {
  try {
    const data = JSON.parse(raw);
    if (data && data.type === "tapListing" && typeof data.id === "string") {
      return data.id;
    }
  } catch {
    return null;
  }
  return null;
}