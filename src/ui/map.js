// اختيار موقع على الخريطة بدبوس (خرائط OpenStreetMap — تحتاج الإنترنت لعرض الخريطة فقط)
import { html, useState, useEffect, useRef } from './h.js';
import { Icon } from './icons.js';
import { t } from './i18n.js';
import { business } from '../data/store.js';
import { toLatinDigits } from '../core/money.js';
import { platform } from '../platform/native.js';
import { openSheet, SheetHead, toast, promptDialog } from './nav.js';
import { Field } from './components.js';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

// مركز افتراضي حسب دولة المحل
const CENTERS = { 966: [24.7136, 46.6753, 11], 963: [33.5138, 36.2765, 12], 961: [33.8938, 35.5018, 12], 962: [31.9539, 35.9106, 12], 964: [33.3152, 44.3661, 11], 90: [41.0082, 28.9784, 11], 971: [25.2048, 55.2708, 11], 965: [29.3759, 47.9774, 11], 974: [25.2854, 51.531, 11], 973: [26.2285, 50.586, 12], 968: [23.588, 58.3829, 11], 20: [30.0444, 31.2357, 11], 49: [52.52, 13.405, 11] };

/** استخراج إحداثيات من رابط خرائط أو نص "lat,lng" */
export function parseLocationText(s) {
  let raw = String(s || '');
  try { raw = decodeURIComponent(raw); } catch (_) { /* نص فيه علامة % عادية: نقرؤه كما هو */ }
  const txt = toLatinDigits(raw).replace(/،/g, ',').replace(/٫/g, '.');
  const pats = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /[?&](?:q|ll|query|destination|center)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /geo:(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/];
  for (const re of pats) {
    const m = txt.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
    }
  }
  return null;
}

export function mapsUrl(loc) { return `https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`; }
export function directionsUrl(loc) { return `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`; }

export function openInMaps(loc, label = '') {
  // الآيفون لا يفتح روابط geo: فنستخدم رابط خرائط Apple
  if (platform === 'ios') { window.open(`https://maps.apple.com/?ll=${loc.lat},${loc.lng}&q=${encodeURIComponent(label || `${loc.lat},${loc.lng}`)}`, '_system'); return; }
  const q = `${loc.lat},${loc.lng}${label ? `(${encodeURIComponent(label)})` : ''}`;
  window.open(`geo:${loc.lat},${loc.lng}?q=${q}`, '_system');
}
export function openDirections(loc) { window.open(directionsUrl(loc), '_system'); }

const PIN = '<svg width="40" height="40" viewBox="0 0 24 24"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" fill="#1F5F8B" stroke="#fff" stroke-width="1.6"/><circle cx="12" cy="10" r="2.6" fill="#fff"/></svg>';

function MapPicker({ close, value, title }) {
  const box = useRef();
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const [pos, setPos] = useState(value && value.lat != null ? { lat: value.lat, lng: value.lng } : null);
  const [address, setAddress] = useState(value?.address || '');
  const [offline, setOffline] = useState(false);
  const [locating, setLocating] = useState(false);

  const place = (L, lat, lng, zoom) => {
    const map = mapRef.current;
    if (!map) return;
    if (!markerRef.current) {
      markerRef.current = L.marker([lat, lng], { draggable: true, icon: L.divIcon({ className: 'map-pin', html: PIN, iconSize: [40, 40], iconAnchor: [20, 38] }) }).addTo(map);
      markerRef.current.on('dragend', () => { const p = markerRef.current.getLatLng(); setPos({ lat: p.lat, lng: p.lng }); });
    } else markerRef.current.setLatLng([lat, lng]);
    if (zoom) map.setView([lat, lng], zoom); else map.panTo([lat, lng]);
    setPos({ lat, lng });
  };

  useEffect(() => {
    let dead = false;
    let errors = 0;
    (async () => {
      const L = (await import('leaflet')).default;
      if (dead || !box.current) return;
      const c = CENTERS[business()?.countryCode] || [25, 45, 4];
      const map = L.map(box.current, { zoomControl: true, attributionControl: true }).setView(pos ? [pos.lat, pos.lng] : [c[0], c[1]], pos ? 16 : c[2]);
      mapRef.current = map;
      map.attributionControl.setPrefix(false);
      const layer = L.tileLayer(TILES, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
      layer.on('tileerror', () => { errors++; if (errors > 3) setOffline(true); });
      layer.on('tileload', () => { errors = 0; setOffline(false); });
      map.on('click', (e) => place(L, e.latlng.lat, e.latlng.lng));
      if (pos) place(L, pos.lat, pos.lng);
      setTimeout(() => map.invalidateSize(), 250);
      window.__leaflet = L;
    })();
    return () => { dead = true; try { mapRef.current && mapRef.current.remove(); } catch (_) { /* */ } };
  }, []);

  const locate = () => {
    if (!navigator.geolocation) { toast(t('تحديد الموقع غير متاح على هذا الجهاز'), 'err'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocating(false); place(window.__leaflet, p.coords.latitude, p.coords.longitude, 17); },
      (e) => { setLocating(false); toast(e.code === 1 ? t('لم يُسمح للتطبيق بالوصول إلى الموقع. فعّل إذن الموقع من إعدادات الجوال.') : t('تعذر تحديد موقعك الآن. تأكد من تشغيل الموقع (GPS) ثم أعد المحاولة.'), 'err', 5000); },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
    );
  };

  const paste = async () => {
    const v = await promptDialog({ title: t('لصق رابط الموقع أو الإحداثيات'), message: t('انسخ الرابط من خرائط Google (زر «مشاركة») أو اكتب الإحداثيات مثل: 24.7136, 46.6753'), placeholder: 'https://maps.google.com/…' });
    if (!v) return;
    const p = parseLocationText(v);
    if (!p) { toast(/goo\.gl|maps\.app/.test(v) ? t('هذا رابط مختصر لا يحتوي الإحداثيات. افتح الرابط ثم انسخ الرابط الكامل من شريط العنوان، أو اكتب الإحداثيات.') : t('لم أجد إحداثيات في هذا النص'), 'err', 6000); return; }
    place(window.__leaflet, p.lat, p.lng, 17);
  };

  return html`
    <${SheetHead} title=${title || t('الموقع على الخريطة')} close=${() => close()} />
    <div class="sh-body">
      <div class="map-box" dir="ltr" ref=${box}></div>
      ${offline && html`<div class="note warn mt8"><${Icon} name="cloudOff" size=${18} /><span class="grow">${t('الخريطة تحتاج اتصالًا بالإنترنت. يمكنك استخدام «موقعي الحالي» أو لصق رابط الموقع.')}</span></div>`}
      <div class="hint mt8">${t('اضغط على الخريطة لوضع الدبوس، أو اسحبه لتعديل المكان.')}</div>
      <div class="btnrow mt8">
        <button class="btn outline" disabled=${locating} onClick=${locate}><${Icon} name="locate" size=${18} />${locating ? t('جارٍ التحديد…') : t('موقعي الحالي')}</button>
        <button class="btn outline" onClick=${paste}><${Icon} name="clipboard" size=${18} />${t('لصق رابط')}</button>
      </div>
      <${Field} label=${t('وصف العنوان (اختياري)')}><input class="input" value=${address} onInput=${(e) => setAddress(e.target.value)} placeholder=${t('مثال: حي النسيم — شارع 15 — بجانب المسجد')} /></${Field}>
      ${pos && html`<div class="tiny muted ltr center mt8">${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}</div>`}
    </div>
    <div class="sh-foot"><div class="btnrow">
      ${value && html`<button class="btn" onClick=${() => close({ removed: true })}>${t('إزالة الموقع')}</button>`}
      <button class="btn primary" disabled=${!pos} onClick=${() => close({ lat: pos.lat, lng: pos.lng, address })}><${Icon} name="check" size=${20} />${t('اعتماد الموقع')}</button>
    </div></div>`;
}

/** يعيد {lat,lng,address} أو {removed:true} أو undefined عند الإلغاء */
export function pickLocation(value, title) {
  return openSheet(MapPicker, { value, title }, { full: true });
}
