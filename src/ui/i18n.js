// الترجمة: النص العربي هو المفتاح. اللغات: العربية (افتراضية)، الإنجليزية، الأردية، التركية، الألمانية
import { setUtilLang } from '../core/util.js';

// ملفات اللغات تُحمّل عند الحاجة فقط حتى يبقى فتح التطبيق سريعًا
const LOADERS = {
  en: () => import('./lang/en.js'),
  ur: () => import('./lang/ur.js'),
  tr: () => import('./lang/tr.js'),
  de: () => import('./lang/de.js'),
};

export const LANGS = [
  { code: 'ar', name: 'العربية', dir: 'rtl' },
  { code: 'en', name: 'English', dir: 'ltr' },
  { code: 'ur', name: 'اردو', dir: 'rtl' },
  { code: 'tr', name: 'Türkçe', dir: 'ltr' },
  { code: 'de', name: 'Deutsch', dir: 'ltr' },
];
const DICTS = {};

export async function loadLang(l) {
  if (l && l !== 'ar' && !DICTS[l] && LOADERS[l]) {
    try { DICTS[l] = (await LOADERS[l]()).default; } catch (_) { /* تبقى العربية */ }
  }
  if (l !== 'en' && l !== 'ar' && !DICTS.en) {
    try { DICTS.en = (await LOADERS.en()).default; } catch (_) { /* ignore */ }
  }
  setLang(l);
}

let LANG = 'ar';

export function setLang(l) {
  LANG = LANGS.some((x) => x.code === l) ? l : 'ar';
  setUtilLang(LANG);
  document.documentElement.lang = LANG;
  document.documentElement.dir = langDir();
}

export const lang = () => LANG;
export const isEn = () => LANG !== 'ar' && LANG !== 'ur';
export const isRtl = () => langDir() === 'rtl';
export function langDir(l = LANG) { return LANGS.find((x) => x.code === l)?.dir || 'rtl'; }

// صيغ العدد في العربية: شخص واحد، شخصان، 3 أشخاص، 11 شخصًا، 100 شخص
const AR_COUNT = {
  '{n} شخص': ['شخص واحد', 'شخصان', 'أشخاص', 'شخصًا', 'شخص'],
  '{n} عميل': ['عميل واحد', 'عميلان', 'عملاء', 'عميلًا', 'عميل'],
  '{n} مورد': ['مورد واحد', 'موردان', 'موردين', 'موردًا', 'مورد'],
  '{n} حركة': ['حركة واحدة', 'حركتان', 'حركات', 'حركة', 'حركة'],
  '{n} مرفق': ['مرفق واحد', 'مرفقان', 'مرفقات', 'مرفقًا', 'مرفق'],
  '{n} نتيجة': ['نتيجة واحدة', 'نتيجتان', 'نتائج', 'نتيجة', 'نتيجة'],
  '{n} صفحة': ['صفحة واحدة', 'صفحتان', 'صفحات', 'صفحة', 'صفحة'],
  '{n} ديون مفتوحة': ['دين مفتوح واحد', 'دينان مفتوحان', 'ديون مفتوحة', 'دينًا مفتوحًا', 'دين مفتوح'],
};
export function arCount(n, f) {
  if (n === 1) return f[0];
  if (n === 2) return f[1];
  const r = n % 100;
  if (r >= 3 && r <= 10) return `${n} ${f[2]}`;
  if (r >= 11) return `${n} ${f[3]}`;
  return `${n} ${f[4]}`;
}

/** ترجمة نص عربي إلى لغة التطبيق، مع استبدال {المتغيرات} */
export function t(ar, params) {
  let s = ar == null ? '' : String(ar);
  if (LANG === 'ar' && params && AR_COUNT[s] && Number.isInteger(Number(params.n))) return arCount(Number(params.n), AR_COUNT[s]);
  if (LANG !== 'ar') {
    const d = DICTS[LANG];
    if (d && d[s]) s = d[s];
    else if (LANG !== 'en' && DICTS.en && DICTS.en[s]) s = DICTS.en[s];
  }
  if (params) for (const k in params) s = s.split(`{${k}}`).join(params[k]);
  return s;
}
