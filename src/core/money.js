// حسابات مالية دقيقة: كل المبالغ أعداد صحيحة بوحدة "السنت" (منزلتان عشريتان)
import { setMonthRegion } from './util.js';
// لا نستخدم الأرقام العشرية العائمة في أي عملية جمع أو تحويل.

/**
 * قائمة العملات المتاحة مع رموزها المعتمدة.
 * rank تقريبي لقيمة العملة: يُستخدم فقط لكتابة سعر الصرف بالشكل المعتاد (1 دولار = ... ليرة)
 */
export const CATALOG = [
  { code: 'SAR', short: 'ر.س', name: 'ريال سعودي', en: 'SAR', enName: 'Saudi riyal', ur: 'سعودی ریال', tr: 'Suudi riyali', de: 'Saudi-Riyal', rank: 5.0 },
  { code: 'USD', short: '$', name: 'دولار أمريكي', en: 'USD', enName: 'US dollar', ur: 'امریکی ڈالر', tr: 'ABD doları', de: 'US-Dollar', rank: 7.0 },
  { code: 'SYP', short: 'ل.س', name: 'ليرة سورية', en: 'SYP', enName: 'Syrian pound', ur: 'سوری لیرہ', tr: 'Suriye lirası', de: 'Syrisches Pfund', rank: 1.0 },
  { code: 'EUR', short: '€', name: 'يورو', en: 'EUR', enName: 'Euro', ur: 'یورو', tr: 'Euro', de: 'Euro', rank: 7.5 },
  { code: 'TRY', short: '₺', name: 'ليرة تركية', en: 'TRY', enName: 'Turkish lira', ur: 'ترک لیرہ', tr: 'Türk lirası', de: 'Türkische Lira', rank: 3.0 },
  { code: 'AED', short: 'د.إ', name: 'درهم إماراتي', en: 'AED', enName: 'UAE dirham', ur: 'اماراتی درہم', tr: 'BAE dirhemi', de: 'VAE-Dirham', rank: 5.1 },
  { code: 'JOD', short: 'د.أ', name: 'دينار أردني', en: 'JOD', enName: 'Jordanian dinar', ur: 'اردنی دینار', tr: 'Ürdün dinarı', de: 'Jordanischer Dinar', rank: 8.0 },
  { code: 'LBP', short: 'ل.ل', name: 'ليرة لبنانية', en: 'LBP', enName: 'Lebanese pound', ur: 'لبنانی پاؤنڈ', tr: 'Lübnan lirası', de: 'Libanesisches Pfund', rank: 0.1 },
  { code: 'IQD', short: 'د.ع', name: 'دينار عراقي', en: 'IQD', enName: 'Iraqi dinar', ur: 'عراقی دینار', tr: 'Irak dinarı', de: 'Irakischer Dinar', rank: 0.5 },
  { code: 'EGP', short: 'ج.م', name: 'جنيه مصري', en: 'EGP', enName: 'Egyptian pound', ur: 'مصری پاؤنڈ', tr: 'Mısır lirası', de: 'Ägyptisches Pfund', rank: 2.0 },
  { code: 'KWD', short: 'د.ك', name: 'دينار كويتي', en: 'KWD', enName: 'Kuwaiti dinar', ur: 'کویتی دینار', tr: 'Kuveyt dinarı', de: 'Kuwait-Dinar', rank: 10.0 },
  { code: 'QAR', short: 'ر.ق', name: 'ريال قطري', en: 'QAR', enName: 'Qatari riyal', ur: 'قطری ریال', tr: 'Katar riyali', de: 'Katar-Riyal', rank: 5.05 },
  { code: 'BHD', short: 'د.ب', name: 'دينار بحريني', en: 'BHD', enName: 'Bahraini dinar', ur: 'بحرینی دینار', tr: 'Bahreyn dinarı', de: 'Bahrain-Dinar', rank: 9.5 },
  { code: 'OMR', short: 'ر.ع', name: 'ريال عماني', en: 'OMR', enName: 'Omani rial', ur: 'عمانی ریال', tr: 'Umman riyali', de: 'Omanischer Rial', rank: 9.6 },
  { code: 'GBP', short: '£', name: 'جنيه إسترليني', en: 'GBP', enName: 'Pound sterling', ur: 'برطانوی پاؤنڈ', tr: 'İngiliz sterlini', de: 'Britisches Pfund', rank: 8.5 },
  { code: 'MAD', short: 'د.م', name: 'درهم مغربي', en: 'MAD', enName: 'Moroccan dirham', ur: 'مراکشی درہم', tr: 'Fas dirhemi', de: 'Marokkanischer Dirham', rank: 3.5 },
  { code: 'DZD', short: 'د.ج', name: 'دينار جزائري', en: 'DZD', enName: 'Algerian dinar', ur: 'الجزائری دینار', tr: 'Cezayir dinarı', de: 'Algerischer Dinar', rank: 1.5 },
  { code: 'TND', short: 'د.ت', name: 'دينار تونسي', en: 'TND', enName: 'Tunisian dinar', ur: 'تیونسی دینار', tr: 'Tunus dinarı', de: 'Tunesischer Dinar', rank: 4.0 },
  { code: 'LYD', short: 'د.ل', name: 'دينار ليبي', en: 'LYD', enName: 'Libyan dinar', ur: 'لیبیائی دینار', tr: 'Libya dinarı', de: 'Libyscher Dinar', rank: 4.5 },
  { code: 'SDG', short: 'ج.س', name: 'جنيه سوداني', en: 'SDG', enName: 'Sudanese pound', ur: 'سوڈانی پاؤنڈ', tr: 'Sudan sterlini', de: 'Sudanesisches Pfund', rank: 0.3 },
  { code: 'YER', short: 'ر.ي', name: 'ريال يمني', en: 'YER', enName: 'Yemeni rial', ur: 'یمنی ریال', tr: 'Yemen riyali', de: 'Jemen-Rial', rank: 0.4 },
];

export const CUR = Object.fromEntries(CATALOG.map((c) => [c.code, c]));

// العملات التي اختارها صاحب المحل (عملة أساسية + عملة ثانية اختيارية)
let ACTIVE = ['SAR', 'USD'];
export function setActiveCurrencies(list) {
  const clean = (list || []).filter((c) => CUR[c]);
  ACTIVE = clean.length ? [...new Set(clean)] : ['SAR'];
  setMonthRegion(ACTIVE[0]);
}
export function activeCurrencies() { return ACTIVE; }
export function primaryCurrency() { return ACTIVE[0]; }

/** العملة التي يُكتب بها السعر كأساس: 1 [base] = rate [quote] */
export function rateBase(a, b) {
  const ra = CUR[a]?.rank ?? 0;
  const rb = CUR[b]?.rank ?? 0;
  if (ra !== rb) return ra > rb ? a : b;
  return CATALOG.findIndex((c) => c.code === a) <= CATALOG.findIndex((c) => c.code === b) ? a : b;
}
export function rateQuote(a, b) { return rateBase(a, b) === a ? b : a; }
export function pairKey(a, b) { return `${rateBase(a, b)}-${rateQuote(a, b)}`; }

const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

/** تحويل الأرقام العربية والفارسية إلى أرقام إنجليزية */
export function toLatinDigits(s) {
  return String(s ?? '').replace(/[٠-٩۰-۹]/g, (d) => AR_DIGITS[d]);
}

/**
 * توحيد الفواصل في رقم مكتوب كاملًا (جملة، ملف، سعر صرف): يقرّر هل الفاصلة «,» عشرية أم فاصلة آلاف.
 * 1,250 و 1,250,000 → آلاف. 12,5 و 12,50 و 0,375 و 1.250,50 → الفاصلة عشرية (لوحات المفاتيح الألمانية والتركية والمغاربية).
 * لا يُستخدم أثناء الكتابة حرفًا حرفًا؛ هناك تُنسَّق الآلاف آليًا.
 */
export function normalizeSeparators(input) {
  let t = toLatinDigits(input).replace(/٫/g, '.').replace(/[٬،]/g, ',').replace(/\s/g, '');
  const d = t.lastIndexOf('.');
  const c = t.lastIndexOf(',');
  if (c >= 0 && d >= 0) {
    // الفاصلتان معًا: الأخيرة هي العشرية
    t = c > d ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (c >= 0) {
    const parts = t.split(',');
    const decimal = parts.length === 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1]) && (parts[1].length !== 3 || parts[0] === '0');
    t = decimal ? `${parts[0]}.${parts[1]}` : t.replace(/,/g, '');
  } else if (d >= 0 && t.indexOf('.') !== d && /^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, ''); // 1.234.567: أكثر من نقطة لا تكون عشرية
  }
  return t;
}

/** حقل مبلغ صغير بلا تنسيق أثناء الكتابة: يبقي الأرقام والفواصل كما كتبها المستخدم، وparseAmount يفهمها عند الحفظ */
export function amountText(s) {
  return toLatinDigits(s).replace(/[^0-9.,٫٬،]/g, '').slice(0, 20);
}

/** عدد صحيح من حقل أيام أو ما شابهه، بأي أرقام كُتب (٤٥ أو 45). يعيد 0 إذا كان فارغًا */
export function digitsInt(s) {
  return parseInt(toLatinDigits(s).replace(/\D/g, ''), 10) || 0;
}

/** تنظيف نص المبلغ أثناء الكتابة: يبقي الأرقام وفاصلة عشرية واحدة */
export function cleanAmountInput(s) {
  let t = toLatinDigits(s).replace(/[٫]/g, '.').replace(/[٬,\s]/g, '');
  t = t.replace(/[^0-9.]/g, '');
  if (t[0] === '.') t = `0${t}`; // «.5» تعني 0.5
  const i = t.indexOf('.');
  if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, '').slice(0, 2);
  // إزالة الأصفار البادئة غير الضرورية
  t = t.replace(/^0+(?=\d)/, '');
  return t;
}

/**
 * تحويل نص إلى مبلغ بالسنت. يعيد { ok, cents, error }
 * يقبل الأرقام العربية والإنجليزية والفواصل.
 */
export function parseAmount(input) {
  const t = cleanAmountInput(normalizeSeparators(input));
  if (!t || t === '.') return { ok: false, error: 'أدخل المبلغ' };
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return { ok: false, error: 'صيغة المبلغ غير صحيحة' };
  const [ip, fp = ''] = t.split('.');
  if (ip.length > 13) return { ok: false, error: 'المبلغ كبير جدًا' };
  const cents = Number(ip) * 100 + Number((fp + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) return { ok: false, error: 'المبلغ كبير جدًا' };
  if (cents <= 0) return { ok: false, error: 'المبلغ يجب أن يكون أكبر من صفر' };
  return { ok: true, cents };
}

/** تنسيق مبلغ بالسنت: 1,250,000 أو 12.50 (تظهر الكسور فقط إن وجدت) */
export function fmt(cents, opts = {}) {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents || 0));
  const ip = Math.floor(abs / 100);
  const fp = abs % 100;
  let s = String(ip).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (fp || opts.forceDecimals) s += '.' + String(fp).padStart(2, '0');
  return (neg && opts.signed ? '-' : '') + s;
}

/** مبلغ مع رمز العملة */
export function fmtCur(cents, currency, opts = {}) {
  const c = CUR[currency];
  const n = fmt(cents, opts);
  return `${n} ${c ? (opts.en ? c.en : c.short) : currency}`;
}

/** تحويل قيمة بالسنت إلى نص قابل للتعديل في حقل الإدخال */
export function centsToInput(cents) {
  if (!cents) return '';
  const ip = Math.floor(Math.abs(cents) / 100);
  const fp = Math.abs(cents) % 100;
  return fp ? `${ip}.${String(fp).padStart(2, '0')}` : String(ip);
}

// ---------- أسعار الصرف ----------
// السعر يُحفظ نصًا (مثل "118.5") ويُحوّل إلى عدد صحيح مضروب في 10^6 للحساب

const RATE_SCALE = 1000000n;

export function parseRate(input) {
  let t = normalizeSeparators(input);
  if (t[0] === '.') t = `0${t}`;
  if (/^-/.test(t)) return { ok: false, error: 'سعر الصرف يجب أن يكون أكبر من صفر' };
  if (!/^\d+(\.\d{1,6})?$/.test(t)) return { ok: false, error: 'أدخل سعر صرف صحيح' };
  const [ip, fp = ''] = t.split('.');
  const scaled = BigInt(ip) * RATE_SCALE + BigInt((fp + '000000').slice(0, 6));
  if (scaled <= 0n) return { ok: false, error: 'سعر الصرف يجب أن يكون أكبر من صفر' };
  const text = fp ? `${ip}.${fp.replace(/0+$/, '')}`.replace(/\.$/, '') : ip;
  return { ok: true, scaled, text };
}

/** قسمة صحيحة مع تقريب نصف القيمة بعيدًا عن الصفر */
function roundDiv(a, b) {
  const neg = (a < 0n) !== (b < 0n);
  const aa = a < 0n ? -a : a;
  const bb = b < 0n ? -b : b;
  let q = aa / bb;
  const r = aa % bb;
  if (r * 2n >= bb) q += 1n;
  return neg ? -q : q;
}

/**
 * تحويل مبلغ من عملة إلى أخرى. السعر يعني: 1 [العملة الأقوى] = rate [العملة الأخرى]
 * سياسة التقريب: إلى أقرب سنت، والنصف يُقرّب بعيدًا عن الصفر.
 */
export function convert(cents, from, to, rateText) {
  if (from === to) return cents;
  const r = parseRate(rateText);
  if (!r.ok) throw new Error(r.error);
  const c = BigInt(cents);
  const base = rateBase(from, to);
  const out = from === base ? roundDiv(c * r.scaled, RATE_SCALE) : roundDiv(c * RATE_SCALE, r.scaled);
  const n = Number(out);
  if (!Number.isSafeInteger(n)) throw new Error('المبلغ الناتج كبير جدًا');
  return n;
}

export function rateLabel(a, b, rateText, en = false) {
  const base = rateBase(a, b);
  const quote = rateQuote(a, b);
  const nm = (c) => (en ? CUR[c]?.enName : CUR[c]?.name) || c;
  return `1 ${nm(base)} = ${rateText} ${nm(quote)}`;
}

export function sum(arr, f = (x) => x) {
  let s = 0;
  for (const x of arr) s += f(x);
  return s;
}
