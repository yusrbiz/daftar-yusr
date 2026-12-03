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

/** ترجمة نص عربي إلى لغة التطبيق، مع استبدال {المتغيرات} */
export function t(ar, params) {
  let s = ar == null ? '' : String(ar);
  if (LANG !== 'ar') {
    const d = DICTS[LANG];
    if (d && d[s]) s = d[s];
    else if (LANG !== 'en' && DICTS.en && DICTS.en[s]) s = DICTS.en[s];
  }
  if (params) for (const k in params) s = s.split(`{${k}}`).join(params[k]);
  return s;
}
