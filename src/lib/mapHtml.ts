/**
 * mapHtml.ts
 * ----------------------------------------------------------------------------
 * بانية HTML موحّدة لخرائط Leaflet المدمجة (WebView على الجوال، iframe على
 * الويب). سُلَّت من LocationPicker.tsx حتى يتشاركها:
 *   - نموذج إضافة الإعلان (معاينة الموقع)،
 *   - شاشة اختيار الموقع كاملة الشاشة (app/location-picker.tsx)،
 *   بلا تكرار لبنية الخريطة.
 *
 * الأنماط الثلاثة محفوظة كما هي في خريطة التصفح (browse-map):
 *   1) street   → بلاطات OSM للشوارع.
 *   2) satellite→ بلاطات Esri World_Imagery (صور جوية).
 *   3) hybrid   → الصور الجوية + طبقة الأسماء/الحدود (World_Boundaries_and_Places).
 * تبديل النمط يُبدّل الطبقات فقط (removeLayer/addLayer) ولا يلمس الدبوس أو
 * مستوى التكبير/التحريك — فلا يفقد المستخدم موقعه المحدد عند التبديل.
 * ----------------------------------------------------------------------------
 */

import { leafletIncludes, LEAFLET_MARKER_ICON } from "./leafletEmbed";
import type { GeoPoint } from "./geo";

/** بلاطات الخرائط المجانية (بلا أي مفتاح مدفوع). مصدر واحد يشاركه كل المستخدمين. */
export const MAP_TILES = {
  street: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  satellite:
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  ref: "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
} as const;

/** مركز افتراضي معقول قبل اختيار أي نقطة (وسط السودان). */
export const DEFAULT_MAP_CENTER: GeoPoint = { lat: 15.5, lng: 32.5 };

export interface MapModeLabels {
  street: string;
  satellite: string;
  hybrid: string;
}

/** هروب النصوص المُدرجة في HTML — تسميات الأنماط والتلميح. */
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string)
  );
}

export interface BuildLocationPickerHtmlOptions {
  /** النقطة الأولية (الدبوس الأولي ومركز الخريطة). */
  initial?: GeoPoint | null;
  /** تلميح سفلي. */
  hint: string;
  /** تسميات أزرار الأنماط الثلاثة. */
  modeLabels: MapModeLabels;
  /** مستوى التكبير الابتدائي. */
  zoom?: number;
  /** نص يُعرض عند فشل تحميل بلاطات الخريطة (ضعف شبكة/حجب). */
  tileErrorText?: string;
}

export interface BuildLocationMapHtmlOptions {
  /** النقطة التي يُثبَّت عليها الدبوس. */
  point: GeoPoint;
  /** تسميات أزرار الأنماط الثلاثة. */
  modeLabels: MapModeLabels;
  /** مستوى التكبير الابتدائي. */
  zoom?: number;
}

/**
 * HTML + Leaflet لخريطة عرض (للقراءة فقط) بدبوس ثابت ومبدّل الأنماط الثلاثة
 * (street/satellite/hybrid). تُستخدم في تفاصيل الإعلان حيث لا انتقاء موقع —
 * فتُوحَّد البلاطات والأنماط مع بانية الموقّع (بلا تكرار).
 */
export function buildLocationMapHtml({ point, modeLabels, zoom = 16 }: BuildLocationMapHtmlOptions): string {
  const { lat, lng } = point;
  const streetLabel = esc(modeLabels.street);
  const satelliteLabel = esc(modeLabels.satellite);
  const hybridLabel = esc(modeLabels.hybrid);
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
${leafletIncludes()}
<style>
  html, body, #map { margin:0; padding:0; height:100%; width:100%; }
  #map { touch-action:none; }
  #lc { position:absolute; top:8px; inset-inline-start:8px; z-index:1001;
    display:flex; gap:4px; background:rgba(255,255,255,.92); padding:4px;
    border-radius:10px; box-shadow:0 2px 8px rgba(0,0,0,.2); direction:rtl; }
  #lc button { border:1px solid #d0cdc7; background:#fff; color:#333;
    border-radius:7px; padding:8px 10px; min-height:36px; font:600 12px Arial, sans-serif; cursor:pointer; }
  #lc button.on { background:#765a26; color:#fff; border-color:#765a26; }
  .leaflet-pane, .leaflet-control { z-index:auto !important; }
</style>
</head>
<body>
<div id="map"></div>
<div id="lc">
  <button data-l="street">${streetLabel}</button>
  <button data-l="satellite">${satelliteLabel}</button>
  <button data-l="hybrid">${hybridLabel}</button>
</div>
<script>
  var map = L.map('map', { zoomControl:true, attributionControl:false }).setView([${lat}, ${lng}], ${zoom});
  var streetLayer = L.tileLayer("${MAP_TILES.street}", {});
  var satBase = L.tileLayer("${MAP_TILES.satellite}", {});
  var refLayer = L.tileLayer("${MAP_TILES.ref}", {});
  function applyLayer(k) {
    map.removeLayer(streetLayer); map.removeLayer(satBase); map.removeLayer(refLayer);
    if (k === 'street') { streetLayer.addTo(map); }
    else if (k === 'satellite') { satBase.addTo(map); }
    else { satBase.addTo(map); refLayer.addTo(map); }
    document.querySelectorAll('#lc button').forEach(function(b){ b.classList.toggle('on', b.getAttribute('data-l') === k); });
  }
  document.querySelectorAll('#lc button').forEach(function(b){
    b.addEventListener('click', function(){ applyLayer(b.getAttribute('data-l')); });
  });
  applyLayer('street');
  var pinIcon = L.icon({ iconUrl: "${LEAFLET_MARKER_ICON}", iconSize: [25, 41], iconAnchor: [12, 41], shadowUrl: null });
  L.marker([${lat}, ${lng}], { icon: pinIcon, interactive: false }).addTo(map);
</script>
</body>
</html>`;
}

/**
 * HTML + Leaflet لخريطة اختيار موقع بدبوس واحد:
 *   - touch-action:none للسحب السلس داخل أي حاوية.
 *   - مبدّل الأنماط الثلاثة (street/satellite/hybrid) مع علامة النمط المحدد.
 *   - دبوس قابل للسحب + النقر على الخريطة لتحريكه.
 *   - يستقبل رسائل setView لإعادة التمركز.
 *   - يبلّغ الويب/الناتيف بالاختيار عبر `window.ReactNativeWebView.postMessage`
 *     (يُستبدَل في الويب بـ parent.postMessage داخل WebFrameInteractive).
 */
export function buildLocationPickerHtml({
  initial,
  hint,
  modeLabels,
  zoom = 13,
  tileErrorText = "",
}: {
  initial: GeoPoint | null;
  hint: string;
  modeLabels: MapModeLabels;
  zoom?: number;
  tileErrorText?: string;
}): string {
  const lat = initial?.lat ?? DEFAULT_MAP_CENTER.lat;
  const lng = initial?.lng ?? DEFAULT_MAP_CENTER.lng;
  const streetLabel = esc(modeLabels.street);
  const satelliteLabel = esc(modeLabels.satellite);
  const hybridLabel = esc(modeLabels.hybrid);
  const safeHint = esc(hint);
  const safeTileError = esc(tileErrorText);
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
${leafletIncludes()}
<style>
  html, body, #map { margin:0; padding:0; height:100%; width:100%; }
  /* يسمح بوصول السحب بلمسة واحدة إلى الخريطة حتى داخل حاوية قابلة للتمرير */
  #map { touch-action: none; }
  #hint { position:absolute; z-index:1000; bottom:8px; left:0; right:0;
          text-align:center; font-family:sans-serif; font-size:12px;
          background:rgba(0,0,0,0.65); color:#fff; padding:6px 10px; border-radius:20px;
          width:max-content; margin:0 auto; max-width:90%; }
  #lc { position:absolute; top:8px; inset-inline-start:8px; z-index:1001;
    display:flex; gap:4px; background:rgba(255,255,255,.92); padding:4px;
    border-radius:10px; box-shadow:0 2px 8px rgba(0,0,0,.2); direction:rtl; }
  #lc button { border:1px solid #d0cdc7; background:#fff; color:#333;
    border-radius:7px; padding:6px 12px; font:600 12px Arial, sans-serif; cursor:pointer; }
  #lc button.on { background:#765a26; color:#fff; border-color:#765a26; }
  /* طبقة تنبيه فشل تحميل البلاطات (شبكة ضعيفة/محجوبة) — لا تُعطّل الأدوات */
  #net { display:none; position:absolute; z-index:1002; top:50%; left:50%;
    transform:translate(-50%,-50%); background:rgba(0,0,0,.78); color:#fff;
    font:600 13px Arial,sans-serif; padding:10px 16px; border-radius:10px;
    max-width:80%; text-align:center; }
  .leaflet-pane, .leaflet-control { z-index:auto !important; }
</style>
</head>
<body>
<div id="map"></div>
<div id="lc">
  <button data-l="street">${streetLabel}</button>
  <button data-l="satellite">${satelliteLabel}</button>
  <button data-l="hybrid">${hybridLabel}</button>
</div>
<div id="net">${safeTileError}</div>
<div id="hint">${safeHint}</div>
<script>
  var map = L.map('map').setView([${lat}, ${lng}], ${zoom}, { dragging: true, tap: true });
  var streetLayer = L.tileLayer(${JSON.stringify(MAP_TILES.street)}, { maxZoom: 19, attribution: '&copy; OpenStreetMap' });
  var satBase = L.tileLayer(${JSON.stringify(MAP_TILES.satellite)}, { maxZoom: 19 });
  var refLayer = L.tileLayer(${JSON.stringify(MAP_TILES.ref)}, { maxZoom: 19 });
  streetLayer.addTo(map);

  // تنبيه فشل الشبكة: يُظهر الطبقة عند أول فشل بلاطة، ويُخفيها عند نجاح أي بلاطة.
  var netErr = false;
  function flagTileError() {
    if (netErr) return;
    netErr = true;
    var el = document.getElementById('net'); if (el) el.style.display = 'block';
  }
  function clearTileError() {
    if (!netErr) return;
    netErr = false;
    var el = document.getElementById('net'); if (el) el.style.display = 'none';
  }
  [streetLayer, satBase, refLayer].forEach(function (lyr) {
    lyr.on('tileerror', flagTileError);
    lyr.on('tileload', clearTileError);
  });

  // تبديل النمط: يبدّل الطبقات فقط دون المساس بـ marker أو view (zoom/pan).
  function applyLayer(k) {
    map.removeLayer(streetLayer); map.removeLayer(satBase); map.removeLayer(refLayer);
    if (k === 'street') { streetLayer.addTo(map); }
    else if (k === 'satellite') { satBase.addTo(map); }
    else { satBase.addTo(map); refLayer.addTo(map); }
    document.querySelectorAll('#lc button').forEach(function(b){ b.classList.toggle('on', b.getAttribute('data-l') === k); });
  }
  document.querySelectorAll('#lc button').forEach(function(b){
    b.addEventListener('click', function(){ applyLayer(b.getAttribute('data-l')); });
  });
  applyLayer('street');

  // دبوس صريح بأيقونة data-URI (لا يعتمد على مسارات images/ المكسورة)، قابل للسحب.
  var pinIcon = L.icon({ iconUrl: "${LEAFLET_MARKER_ICON}", iconSize: [25, 41], iconAnchor: [12, 41], shadowUrl: null });
  var marker = null;
  function postPick(lat, lng) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'pick', lat: lat, lng: lng })); }
    catch(e) {}
  }
  function placeMarker(lat, lng, silent) {
    if (marker) { map.removeLayer(marker); }
    marker = L.marker([lat, lng], { icon: pinIcon, draggable: true }).addTo(map);
    marker.on('dragend', function() {
      var p = marker.getLatLng();
      postPick(p.lat, p.lng);
    });
    if (!silent) postPick(lat, lng);
  }
  map.on('click', function(e) { placeMarker(e.latlng.lat, e.latlng.lng, false); });
  ${initial ? `placeMarker(${lat}, ${lng}, true);` : ""}

  // إعادة التمركز عند تغيير مقاس الحاوية أو عند «موقعي».
  function __onSetView(ev) {
    var data = ev.data;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { return; } }
    if (data && data.type === 'setView' && isFinite(data.lat) && isFinite(data.lng)) {
      map.flyTo([data.lat, data.lng], data.zoom || 15, { duration: 0.5 });
    }
  }
  document.addEventListener('message', __onSetView);
  window.addEventListener('message', __onSetView);
</script>
</body>
</html>`;
}
