// أدوات عامة: المعرّفات، التواريخ، تطبيع النص العربي، أرقام الهواتف

export function uid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const nowISO = () => new Date().toISOString();

// ---------- التواريخ ----------
export const MONTHS_AR = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
export const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTHS = {
  ar: MONTHS_AR,
  en: MONTHS_EN,
  ur: ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'],
  tr: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
};
export const DAYS_AR = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

let LANG = 'ar';
export function setUtilLang(l) { LANG = l; }

const pad = (n) => String(n).padStart(2, '0');

/** YYYY-MM-DD بالتوقيت المحلي */
export function dayKey(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/** تحويل YYYY-MM-DD إلى تاريخ محلي (بداية اليوم) */
export function parseDay(k) {
  const [y, m, d] = String(k).split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function endOfDay(k) {
  const [y, m, d] = String(k).split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999);
}

export function addDays(k, n) {
  const d = parseDay(k);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

/** إضافة أشهر تقويمية (31 يناير + شهر = آخر يوم في فبراير) */
export function addMonths(k, n) {
  const [y, m, d] = String(k).split('-').map(Number);
  const last = new Date(y, m - 1 + n + 1, 0).getDate();
  return dayKey(new Date(y, m - 1 + n, Math.min(d, last)));
}

export function daysBetween(aKey, bKey) {
  return Math.round((parseDay(bKey) - parseDay(aKey)) / 86400000);
}

// ديسمبر في الخليج ومصر، وكانون الأول في الشام والعراق: تتبع عملة المستخدم الوطنية
const MONTHS_GULF = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const LEVANT = new Set(['SYP', 'LBP', 'JOD', 'IQD']);
let levant = false;
export function setMonthRegion(currency) { levant = LEVANT.has(currency); }
export function monthName(m) { return (LANG === 'ar' && !levant ? MONTHS_GULF : MONTHS[LANG] || MONTHS_AR)[m]; }

/** التاريخ بالأرقام فقط: 24/11/2026 (ومعه الوقت 16:05 عند الطلب) */
export function fmtDate(iso, opts = {}) {
  if (!iso) return '';
  const d = typeof iso === 'string' && iso.length === 10 ? parseDay(iso) : new Date(iso);
  if (isNaN(d)) return '';
  const s = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  return opts.time ? `${s}  ${fmtTime(d)}` : s;
}

/** الشهر بالأرقام: 11/2026 */
export function monthLabel(y, m) {
  return `${pad(m + 1)}/${y}`;
}

export function fmtDateShort(iso) {
  if (!iso) return '';
  const d = typeof iso === 'string' && iso.length === 10 ? parseDay(iso) : new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** الوقت بالأرقام بنظام 24 ساعة: 16:05 */
export function fmtTime(iso) {
  const d = iso instanceof Date ? iso : new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** التاريخ والوقت بالأرقام للقوائم: 24/11/2026  16:05 */
export function fmtRelative(iso) {
  if (!iso) return '';
  // عزل الاتجاه (من اليسار لليمين) حتى يبقى التاريخ قبل الوقت في الواجهة العربية
  const s = fmtDate(iso);
  return s ? `\u2066${s}  ${fmtTime(iso)}\u2069` : '';
}

/** تحويل قيمة حقل datetime-local إلى ISO */
export function localInputToISO(v) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d) ? null : d.toISOString();
}

export function isoToLocalInput(iso) {
  const d = iso ? new Date(iso) : new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function monthRange(y, m) {
  const start = new Date(y, m, 1, 0, 0, 0, 0);
  const end = new Date(y, m + 1, 0, 23, 59, 59, 999);
  return { start: start.toISOString(), end: end.toISOString() };
}

// ---------- النص العربي ----------
/** تطبيع للبحث والمقارنة: إزالة التشكيل وتوحيد الألف والياء والتاء المربوطة */
export function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\s+/g, ' ')
    .trim();
}

/** يقبل صورة محفوظة داخل البيانات فقط (data:image)، وأي شيء آخر يُهمل حتى لا يدخل نص غريب في المستندات */
export function safeImageData(v) {
  return typeof v === 'string' && /^data:image\/(png|jpe?g|webp|gif|bmp);base64,[A-Za-z0-9+/=\s]+$/.test(v) ? v : '';
}

export function normCompact(s) { return norm(s).replace(/\s/g, ''); }

// ---------- الهاتف ----------
export function cleanPhone(p) {
  return String(p ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[^\d+]/g, '');
}

/** تحويل رقم محلي إلى الصيغة الدولية بدون + (مثال: 963944123456) */
export function intlPhone(p, countryCode = '963') {
  let s = cleanPhone(p);
  if (!s) return '';
  if (s.startsWith('+')) return s.slice(1).replace(/\+/g, '');
  s = s.replace(/\+/g, '');
  if (s.startsWith('00')) return s.slice(2);
  // رقم محلي قصير قد يبدأ صدفة بأرقام مفتاح الدولة (الكويت 965xxxxx وعُمان 968xxxxx): لا يُعد دوليًا إلا إذا كان أطول
  if (s.startsWith(countryCode) && s.length >= countryCode.length + 7) return s;
  if (s.startsWith('0')) return countryCode + s.replace(/^0+/, '');
  if (s.length <= 10) return countryCode + s;
  return s;
}

/** مثال رقم الجوال المحلي لكل دولة (يظهر باهتًا داخل حقل الهاتف) */
const PHONE_HINT = { 963: '09xx xxx xxx', 966: '05xx xxx xxx', 961: '03 xxx xxx', 962: '07x xxx xxxx', 964: '07xx xxx xxxx', 90: '05xx xxx xx xx', 971: '05x xxx xxxx', 965: 'xxxx xxxx', 974: 'xxxx xxxx', 973: 'xxxx xxxx', 968: 'xxxx xxxx', 20: '01x xxxx xxxx', 967: '7xx xxx xxx', 212: '06xx xxx xxx', 213: '05xx xx xx xx', 216: 'xx xxx xxx', 218: '09x xxx xxxx', 249: '09x xxx xxxx', 92: '03xx xxx xxxx', 49: '015x xxxxxxx' };
export const phoneHint = (cc) => PHONE_HINT[cc] || '05xx xxx xxx';

export function prettyIntl(intl) {
  return intl ? `\u2066+${intl}\u2069` : '';
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function initials(name) {
  const parts = String(name || '؟').trim().split(/\s+/);
  return (parts[0]?.[0] || '؟') + (parts[1]?.[0] || '');
}

export function safeFileName(s) {
  return String(s || 'file').replace(/[\\/:*?"<>|\n\r\t]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90);
}

export function bytesLabel(n) {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
