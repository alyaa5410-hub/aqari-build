/**
 * LocationPicker.tsx
 * ----------------------------------------------------------------------------
 * موقّع الموقع على خريطة تفاعلية (OSM مجانًا، بلا أي مفتاح Google).
 *
 * المعلن لا يضطر إلى معرفة الإحداثيات أو كتابتها يدويًا — يكفي أن:
 *   1) يتنقّل في الخريطة ويكبّر على حيّه،
 *   2) ينقر على موقع العقار،
 * فيسقط دبوس (marker) وتُرسل الإحداثيات إلى التطبيق عبر postMessage.
 *
 * التنفيذ:
 *   - على الجوال (native): WebView يعرض صفحة HTML مدمجة تستخدم Leaflet
 *     (خريطة OSM الشوارع) — مجاني، بلا مفتاح، بلا مصاريف.
 *   - على الويب (لأغراض الاختبار هنا فقط): iframe لنفس الصفحة المدمجة
 *     (عبر ملف HTML عام static)، لأن WebView قد لا يتوفر web-native.
 * ----------------------------------------------------------------------------
 */

import React, { useMemo, useState } from "react";
import { View, StyleSheet, Platform, Pressable, Text, Dimensions, type StyleProp, type ViewStyle } from "react-native";
import { WebView } from "react-native-webview";
import { colors, radius } from "../theme/tokens";
import { parsePickMessage, parseListingTapMessage, type GeoPoint } from "../lib/geo";
import { useT } from "../lib/i18n";
import { leafletIncludes, LEAFLET_MARKER_ICON } from "../lib/leafletEmbed";
import { buildLocationPickerHtml, buildLocationMapHtml } from "../lib/mapHtml";

interface LocationPickerProps {
  /** القيمة الحالية (للعرض عند إعادة الفتح). */
  value: GeoPoint | null;
  /** يُستدعى عند نقر المعلن على الخريطة — يحمل الإحداثيات المنتقاة. */
  onPick: (point: GeoPoint) => void;
  /** ارتفاع المكوّن (بكسل). */
  height?: number;
}

/** مكوّن الموقّع — يعمل على الجوال عبر WebView وعلى الويب عبر iframe.
 *  زر (تكبير الخريطة) يوسّع المربع ليشغل معظم الشاشة سيرًا مع ScrollView. */
export function LocationPicker({ value, onPick, height = 300 }: LocationPickerProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const webViewRef = React.useRef<WebView | null>(null);

  const initialRef = React.useRef<GeoPoint | null>(value);
  const html = useMemo(
    () =>
      buildLocationPickerHtml({
        initial: initialRef.current,
        hint: t("locationpicker.hint"),
        modeLabels: {
          street: t("browsemap.modeStreet"),
          satellite: t("browsemap.modeSatellite"),
          hybrid: t("browsemap.modeHybrid"),
        },
        tileErrorText: t("locationpicker.tileError"),
      }),
    [t]
  );

  // عند التكبير/التصغير نعيد تمركز الخريطة على نفس النقطة (لتحديث إطار العرض).
  React.useEffect(() => {
    if (!expanded || !value || Platform.OS === "web") return;
    const payload = JSON.stringify({ type: "setView", lat: value.lat, lng: value.lng, zoom: 15 });
    const id = setTimeout(() => webViewRef.current?.postMessage(payload), 250);
    return () => clearTimeout(id);
  }, [expanded, value]);

  const resolvedHeight = expanded ? Math.round(Dimensions.get("window").height * 0.78) : height;

  const mapNode =
    Platform.OS === "web" ? (
      <WebMapFrame html={html} onPick={onPick} />
    ) : (
      <WebView
        ref={webViewRef}
        originWhitelist={["*"]}
        source={{ html }}
        javaScriptEnabled
        domStorageEnabled
        onMessage={(e) => {
          const point = parsePickMessage(e.nativeEvent.data);
          if (point) onPick(point);
        }}
        style={styles.webview}
      />
    );

  return (
    <View>
      <View style={[styles.container, { height: resolvedHeight }]}>{mapNode}</View>
      <View style={styles.expandRow}>
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          style={styles.expandButton}
          hitSlop={6}
          accessibilityRole="button"
        >
          <Text style={styles.expandText}>{expanded ? t("locationpicker.collapse") : t("locationpicker.expand")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * نواة خريطة اختيار الموقع — تفاعلية بملء حاويتها (بلا زر توسيع ولا ارتفاع
 * ثابت)، تُستخدم في الشاشة الكاملة المخصّصة (app/location-picker.tsx).
 * تبني الخريطة مرة واحدة (initial يُلتقط عند أول تركيب) حتى لا تتجدّد HTML
 * عند كل نقرة (فلا يفقد المستخدم الدبوس أو مستوى التكبير أثناء الاختيار).
 * `recenter` (بـ nonce) يوجّه الخريطة إلى نقطة (مثل «موقعي الحالي»).
 */
export function LocationPickerMap({
  initial,
  onPick,
  recenter,
  zoom = 13,
  style,
}: {
  initial: GeoPoint | null;
  onPick: (point: GeoPoint) => void;
  recenter?: { lat: number; lng: number; nonce: number } | null;
  zoom?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useT();
  const webViewRef = React.useRef<WebView | null>(null);
  // نثبّت القيمة الابتدائية عند أول تركيب: تمرير نقطة جديدة لا يعيد بناء HTML
  // (وإلا فُقد الدبوس/التكبير عند كل تحديد — المطلوب أن يبقى الاختيار ثابتًا).
  const initialRef = React.useRef<GeoPoint | null>(initial);

  const html = useMemo(
    () =>
      buildLocationPickerHtml({
        initial: initialRef.current,
        hint: t("locationpicker.hint"),
        modeLabels: {
          street: t("browsemap.modeStreet"),
          satellite: t("browsemap.modeSatellite"),
          hybrid: t("browsemap.modeHybrid"),
        },
        zoom,
        tileErrorText: t("locationpicker.tileError"),
      }),
    [t, zoom]
  );

  React.useEffect(() => {
    if (!recenter || Platform.OS === "web") return;
    const payload = JSON.stringify({ type: "setView", lat: recenter.lat, lng: recenter.lng, zoom: 16 });
    webViewRef.current?.postMessage(payload);
  }, [recenter]);

  return (
    <View style={[styles.mapCore, style]}>
      {Platform.OS === "web" ? (
        <WebMapFrame html={html} onPick={onPick} recerterTo={recenter} />
      ) : (
        <WebView
          ref={webViewRef}
          originWhitelist={["*"]}
          source={{ html }}
          javaScriptEnabled
          domStorageEnabled
          onMessage={(e) => {
            const point = parsePickMessage(e.nativeEvent.data);
            if (point) onPick(point);
          }}
          style={styles.webview}
        />
      )}
    </View>
  );
}

/**
 * بديل الويب: يستخدم إطار iframe مع رسائل postMessage عبر مستمع window.
 * Leaflet يرفع marker عند النقر ويرسل الرسالة داخل الجزء المدمج مباشرةً —
 * فنتعامل معه عبر html مضمن و iframe يُنشأ ديناميكيًا.
 */
function WebMapFrame({
  html,
  onPick,
  interactive = true,
  onCustomMessage,
  recerterTo,
}: {
  html: string;
  onPick: (p: GeoPoint) => void;
  interactive?: boolean;
  onCustomMessage?: (raw: string) => void;
  recerterTo?: { lat: number; lng: number; nonce: number } | null;
}) {
  return <WebFrameInteractive html={html} onPick={onPick} interactive={interactive} onCustomMessage={onCustomMessage} recerterTo={recerterTo} />;
}

function WebFrameInteractive({
  html,
  onPick,
  interactive,
  onCustomMessage,
  recerterTo,
}: {
  html: string;
  onPick: (p: GeoPoint) => void;
  interactive: boolean;
  onCustomMessage?: (raw: string) => void;
  recerterTo?: { lat: number; lng: number; nonce: number } | null;
}) {
  // نعرض HTML الخريطة مباشرة عبر srcDoc بدل blob URL: iframe بـ srcDoc لا
  // يعتمد على إدارة عمر blob في المتصفح (كان blob يعمل على الجوال لكنه قد
  // يُلغى/يُحجب في واجهات ويب معينة)، والترجمة المعتمدة فعليًا لرسائل
  // ReactNativeWebView→parent تُطبَّق هنا قبل الحقن.
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);

  const iframeSrcDoc = useMemo(
    () =>
      interactive
        ? html.replace("window.ReactNativeWebView.postMessage", "parent.postMessage")
        : html,
    [html, interactive]
  );

  React.useEffect(() => {
    if (recerterTo) {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ type: "setView", lat: recerterTo.lat, lng: recerterTo.lng, zoom: 15 }),
        window.location.origin
      );
    }
  }, [recerterTo]);

  React.useEffect(() => {
    const handler = (event: MessageEvent) => {
      // تأثير XSS: رسائل من نوافذ/إطارات غريبة لا تُقبل — نتعامل حصريًا مع
      // نافذة iframe الخاص بنا (محتوى blob لا يتقاطع مع مصادر أخرى افتراضيًا،
      // والتحقق من المصدر يمنع الانتحال عبر postMessage).
      if (event.source && event.source !== iframeRef.current?.contentWindow) return;
      if (!event.data || typeof event.data !== "string") return;
      if (onCustomMessage) onCustomMessage(event.data);
      const point = parsePickMessage(event.data);
      if (point) onPick(point);
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [onPick, onCustomMessage]);

  const iframe = React.createElement("iframe", {
    ref: iframeRef,
    srcDoc: iframeSrcDoc,
    style: { width: "100%", height: "100%", border: "none", borderRadius: radius.DEFAULT },
  }) as unknown as React.ReactElement;

  return iframe;
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    borderRadius: radius.DEFAULT,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  webview: { flex: 1 },
  mapCore: { flex: 1, width: "100%", overflow: "hidden" },
  expandRow: {
    flexDirection: "row",
    justifyContent: "center",
    marginTop: 8,
  },
  expandButton: {
    backgroundColor: colors.primaryContainer,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radius.full,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  expandText: { color: colors.primary, fontWeight: "700", fontSize: 13 },
});

/**
 * خريطة تصفح عامة تعرض عدة إعلانات كدبابيس قابلة للنقر — كانت غائبة كليًا
 * (LocationPicker/LocationMap يعرضان نقطة واحدة فقط لإعلان بعينه). تُستخدم في
 * app/browse-map.tsx. نفس بنية Leaflet+WebView المُثبَتة أصلاً في هذا الملف،
 * بلا أي مفتاح Google أو تكلفة إضافية.
 */
export interface MapListingPin {
  id: string;
  lat: number;
  lng: number;
  title: string;
  priceLabel: string;
  /** نوع العقار بصيغة نصية مترجمة جاهزة للعرض (مثل "فيلا للبيع" / "شقة للإيجار"). */
  typeText?: string;
}

function buildListingsMapHtml(
  pins: MapListingPin[],
  center: GeoPoint,
  tiles: { street: string; satellite?: string; ref?: string },
  layerLabels?: { street: string; satellite: string; hybrid: string },
  tileErrorText?: string
): string {
  // هروب HTML لكل ما سيدخل نص HTML (عنوان/سعر/نوع الدبوس وتسميات الطبقات) —
  // إصلاح XSS: بيانات الإعلانات (أسماء يكتبها المستخدمون) كانت تُحقن خامًا
  // في innerHTML، فيكفي أن يتضمن عنوان إعلان ما <script> ليمرر السكريبت داخل
  // جزيرة الويب. الآن يُهرَّب &<>"' قبل البناء، وتُهرَّب تسلسلات </script في JSON.
  const esc = (s: string): string =>
    s.replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string)
    );
  const points = pins
    .map((p) => ({
      id: p.id,
      lat: p.lat,
      lng: p.lng,
      title: esc(p.title),
      priceHtml: esc(p.priceLabel),
      typeHtml: esc(p.typeText ?? ""),
    }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  const labelsJson = layerLabels
    ? { street: esc(layerLabels.street), satellite: esc(layerLabels.satellite), hybrid: esc(layerLabels.hybrid) }
    : null;
  const hasLayers = Boolean(tiles.satellite && labelsJson);
  // منع كسر كتلة <script> عبر عنوان يحوي `</script>` (يبقى العنوان مقروءًا).
  const pinsJson = JSON.stringify(points).replace(/<\//gi, "<\\/");
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
${leafletIncludes()}
<style>
  html, body, #map { margin:0; padding:0; height:100%; width:100%; }
  /* شارة سعر دبوس العقار — تقف فوق النقطة (رأسها عند الإحداثي)،
     سطر نوع العقار (فيلا للبيع/شقة للإيجار) فوق سطر السعر */
  .pin-badge { position:absolute; top:0; left:0; transform:translate(-50%,-100%);
    background:#765a26; color:#fff; border:2px solid #fff; border-radius:16px;
    padding:5px 12px; font:700 13px/1.3 Arial, sans-serif; white-space:nowrap;
    box-shadow:0 2px 6px rgba(0,0,0,.35); text-align:center; letter-spacing:.2px;
    display:flex; flex-direction:column; align-items:center; }
  .pin-badge .pin-type { font:600 12px/1.2 Arial, sans-serif; opacity:.92; margin-bottom:1px; }
  /* مبدّل أزرار الأوضاع (خريطة/قمر/هجين) — مثل موقع الدريم/جوجل */
  #lc { position:absolute; top:8px; inset-inline-start:8px; z-index:1000;
    display:flex; gap:4px; background:rgba(255,255,255,.92); padding:4px;
    border-radius:10px; box-shadow:0 2px 8px rgba(0,0,0,.2); direction:rtl; }
  #lc button { border:1px solid #d0cdc7; background:#fff; color:#333;
    border-radius:7px; padding:8px 10px; min-height:36px; font:600 12px Arial, sans-serif; cursor:pointer; }
  #lc button.on { background:#765a26; color:#fff; border-color:#765a26; }
</style>
</head>
<body>
<div id="map"></div>
${hasLayers ? `<div id="lc">
  <button data-l="street">${layerLabels!.street}</button>
  <button data-l="satellite">${layerLabels!.satellite}</button>
  <button data-l="hybrid">${layerLabels!.hybrid}</button>
</div>` : ""}
<script>
  var map = L.map('map').setView([${center.lat}, ${center.lng}], 12);
  var streetLayer = L.tileLayer(${JSON.stringify(tiles.street)}, {});
  streetLayer.addTo(map);
  var tileErrors = 0;
  streetLayer.on('tileerror', function() {
    tileErrors++;
    if (tileErrors === 4 && ${JSON.stringify(tileErrorText ?? "")}) {
      var d = document.createElement('div');
      d.textContent = ${JSON.stringify(tileErrorText ?? "")};
      d.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:1000;background:rgba(0,0,0,.78);color:#fff;padding:10px 14px;border-radius:10px;font:600 13px Arial,sans-serif;text-align:center;max-width:80%';
      document.body.appendChild(d);
    }
  });

  ${hasLayers ? `
  var satBase = L.tileLayer(${JSON.stringify(tiles.satellite)}, {});
  var refLayer = L.tileLayer(${JSON.stringify(tiles.ref)}, {});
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
  ` : ""}

  var userDot = null;
  function __onSetView(ev) {
    var data = ev.data;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { return; } }
    if (data && data.type === 'setView' && isFinite(data.lat) && isFinite(data.lng)) {
      map.flyTo([data.lat, data.lng], data.zoom || 15, { duration: 0.6 });
      if (userDot) map.removeLayer(userDot);
      userDot = L.circleMarker([data.lat, data.lng], { radius: 10, color: '#1a73e8', weight: 3, fillColor: '#5aa7ff', fillOpacity: 0.85 }).addTo(map);
    }
  }
  document.addEventListener('message', __onSetView);
  window.addEventListener('message', __onSetView);

  function tapListing(id) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'tapListing', id: id })); }
    catch(e) { parent.postMessage(JSON.stringify({ type: 'tapListing', id: id }), '*'); }
  }

  var pins = ${pinsJson};
  pins.forEach(function(p) {
    var marker = L.marker([p.lat, p.lng], {
      icon: L.divIcon({ className: '', iconSize: [0, 0], iconAnchor: [0, 0], html: '<div class="pin-badge">' + (p.typeHtml ? '<span class="pin-type">' + p.typeHtml + '</span>' : '') + '<span class="pin-price">' + p.priceHtml + '</span></div>' })
    });
    marker.bindTooltip(p.title, { direction: 'top', offset: [0, -34], opacity: 0.95 });
    marker.on('click', function(){ tapListing(p.id); });
    map.addLayer(marker);
  });
</script>
</body>
</html>`;
}

export function ListingsMap({
  pins,
  onTapListing,
  height = 400,
  tileUrl,
  locateTo,
  satelliteTileUrl,
  refTileUrl,
  layerLabels,
}: {
  pins: MapListingPin[];
  onTapListing: (listingId: string) => void;
  height?: number;
  tileUrl?: string;
  locateTo?: { lat: number; lng: number; nonce: number } | null;
  satelliteTileUrl?: string;
  refTileUrl?: string;
  layerLabels?: { street: string; satellite: string; hybrid: string };
}) {
  const t = useT();
  const webViewRef = React.useRef<WebView | null>(null);

  // "زر موقعي": عند تغيّر locateTo (nonce) نوجّه الخريطة لتتمركز على إحداثيات
  // المستخدم — أمر message يُرسل لصفحة WebView/iframe التي تردّ عليه بـ flyTo.
  React.useEffect(() => {
    if (!locateTo) return;
    const payload = JSON.stringify({ type: "setView", lat: locateTo.lat, lng: locateTo.lng, zoom: 15 });
    if (Platform.OS === "web") return; // الويب يُعالَج عبر recenterTo في iframe
    webViewRef.current?.postMessage(payload);
  }, [locateTo]);

  // مركز الخريطة الابتدائي = متوسط كل النقاط المتاحة، أو نقطة افتراضية
  // معقولة إن لم تتوفر أي إحداثيات صالحة بعد.
  const center = useMemo<GeoPoint>(() => {
    const valid = pins.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    if (!valid.length) return { lat: 15.5, lng: 32.5 };
    return {
      lat: valid.reduce((s, p) => s + p.lat, 0) / valid.length,
      lng: valid.reduce((s, p) => s + p.lng, 0) / valid.length,
    };
  }, [pins]);

  const resolvedTileUrl = tileUrl ?? "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

  const html = useMemo(
    () =>
      buildListingsMapHtml(
        pins,
        center,
        { street: resolvedTileUrl, satellite: satelliteTileUrl, ref: refTileUrl },
        layerLabels,
        t("locationpicker.tileError")
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pins, center, resolvedTileUrl, satelliteTileUrl, refTileUrl, layerLabels?.street, layerLabels?.satellite, layerLabels?.hybrid]
  );

  return (
    <View style={[styles.container, { height }]}>
      {Platform.OS === "web" ? (
        <WebMapFrame
          html={html}
          onPick={() => {}}
          interactive
          recerterTo={locateTo}
          onCustomMessage={(raw) => {
            const id = parseListingTapMessage(raw);
            if (id) onTapListing(id);
          }}
        />
      ) : (
        <WebView
          ref={webViewRef}
          originWhitelist={["*"]}
          source={{ html }}
          javaScriptEnabled
          domStorageEnabled
          onMessage={(e) => {
            const id = parseListingTapMessage(e.nativeEvent.data);
            if (id) onTapListing(id);
          }}
          style={styles.webview}
        />
      )}
    </View>
  );
}

/**
 * خريطة عرض ثابتة (لا انتقاء) — تُستخدم في تفاصيل الإعلان لعرض علامة الموقع.
 * تُمرَّر إليها النقطة المعروضة (الموقع الدقيق مباشرةً — لا يُربط بدفع العربون).
 */
export function LocationMap({
  point,
  height = 220,
}: {
  point: GeoPoint;
  height?: number;
}) {
  const t = useT();
  // خريطة عرض بدبوس ثابت + الأنماط الثلاثة (خريطة/قمر صناعي/هجين) — موحّدة مع
  // موقّع الموقع عبر buildLocationMapHtml (لا انتقاء، بلا postMessage).
  const html = useMemo(
    () =>
      buildLocationMapHtml({
        point,
        modeLabels: {
          street: t("browsemap.modeStreet"),
          satellite: t("browsemap.modeSatellite"),
          hybrid: t("browsemap.modeHybrid"),
        },
      }),
    [point.lat, point.lng, t]
  );

  return (
    <View style={[styles.container, { height }]}>
      {Platform.OS === "web" ? (
        <WebMapFrame html={html} onPick={() => {}} interactive={false} />
      ) : (        <WebView
          originWhitelist={["*"]}
          source={{ html }}
          javaScriptEnabled
          domStorageEnabled
          style={styles.webview}
        />
      )}
    </View>
  );
}
