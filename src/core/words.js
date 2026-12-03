// كتابة المبلغ بالحروف (تفقيط) بالعربية والإنجليزية، مثل: فقط ألف وخمسمئة ريال سعودي لا غير

// صيغ اسم العملة: s مفرد، d مثنى، p جمع (3-10)، a تمييز منصوب (11-99)، f مؤنث؟
const AR = {
  SAR: [{ s: 'ريال سعودي', d: 'ريالان سعوديان', p: 'ريالات سعودية', a: 'ريالًا سعوديًا' }, { s: 'هللة', d: 'هللتان', p: 'هللات', a: 'هللةً', f: 1 }],
  USD: [{ s: 'دولار أمريكي', d: 'دولاران أمريكيان', p: 'دولارات أمريكية', a: 'دولارًا أمريكيًا' }, { s: 'سنت', d: 'سنتان', p: 'سنتات', a: 'سنتًا' }],
  SYP: [{ s: 'ليرة سورية', d: 'ليرتان سوريتان', p: 'ليرات سورية', a: 'ليرةً سوريةً', f: 1 }, { s: 'قرش', d: 'قرشان', p: 'قروش', a: 'قرشًا' }],
  EUR: [{ s: 'يورو', d: 'يورو', p: 'يورو', a: 'يورو' }, { s: 'سنت', d: 'سنتان', p: 'سنتات', a: 'سنتًا' }],
  TRY: [{ s: 'ليرة تركية', d: 'ليرتان تركيتان', p: 'ليرات تركية', a: 'ليرةً تركيةً', f: 1 }, { s: 'قرش', d: 'قرشان', p: 'قروش', a: 'قرشًا' }],
  AED: [{ s: 'درهم إماراتي', d: 'درهمان إماراتيان', p: 'دراهم إماراتية', a: 'درهمًا إماراتيًا' }, { s: 'فلس', d: 'فلسان', p: 'فلوس', a: 'فلسًا' }],
  JOD: [{ s: 'دينار أردني', d: 'ديناران أردنيان', p: 'دنانير أردنية', a: 'دينارًا أردنيًا' }, { s: 'قرش', d: 'قرشان', p: 'قروش', a: 'قرشًا' }],
  LBP: [{ s: 'ليرة لبنانية', d: 'ليرتان لبنانيتان', p: 'ليرات لبنانية', a: 'ليرةً لبنانيةً', f: 1 }, { s: 'قرش', d: 'قرشان', p: 'قروش', a: 'قرشًا' }],
  IQD: [{ s: 'دينار عراقي', d: 'ديناران عراقيان', p: 'دنانير عراقية', a: 'دينارًا عراقيًا' }, { s: 'فلس', d: 'فلسان', p: 'فلوس', a: 'فلسًا' }],
  EGP: [{ s: 'جنيه مصري', d: 'جنيهان مصريان', p: 'جنيهات مصرية', a: 'جنيهًا مصريًا' }, { s: 'قرش', d: 'قرشان', p: 'قروش', a: 'قرشًا' }],
  KWD: [{ s: 'دينار كويتي', d: 'ديناران كويتيان', p: 'دنانير كويتية', a: 'دينارًا كويتيًا' }, { s: 'فلس', d: 'فلسان', p: 'فلوس', a: 'فلسًا' }],
  QAR: [{ s: 'ريال قطري', d: 'ريالان قطريان', p: 'ريالات قطرية', a: 'ريالًا قطريًا' }, { s: 'درهم', d: 'درهمان', p: 'دراهم', a: 'درهمًا' }],
  BHD: [{ s: 'دينار بحريني', d: 'ديناران بحرينيان', p: 'دنانير بحرينية', a: 'دينارًا بحرينيًا' }, { s: 'فلس', d: 'فلسان', p: 'فلوس', a: 'فلسًا' }],
  OMR: [{ s: 'ريال عماني', d: 'ريالان عمانيان', p: 'ريالات عمانية', a: 'ريالًا عمانيًا' }, { s: 'بيسة', d: 'بيستان', p: 'بيسات', a: 'بيسةً', f: 1 }],
  GBP: [{ s: 'جنيه إسترليني', d: 'جنيهان إسترلينيان', p: 'جنيهات إسترلينية', a: 'جنيهًا إسترلينيًا' }, { s: 'بنس', d: 'بنسان', p: 'بنسات', a: 'بنسًا' }],
  MAD: [{ s: 'درهم مغربي', d: 'درهمان مغربيان', p: 'دراهم مغربية', a: 'درهمًا مغربيًا' }, { s: 'سنتيم', d: 'سنتيمان', p: 'سنتيمات', a: 'سنتيمًا' }],
  DZD: [{ s: 'دينار جزائري', d: 'ديناران جزائريان', p: 'دنانير جزائرية', a: 'دينارًا جزائريًا' }, { s: 'سنتيم', d: 'سنتيمان', p: 'سنتيمات', a: 'سنتيمًا' }],
  TND: [{ s: 'دينار تونسي', d: 'ديناران تونسيان', p: 'دنانير تونسية', a: 'دينارًا تونسيًا' }, { s: 'مليم', d: 'مليمان', p: 'مليمات', a: 'مليمًا' }],
  LYD: [{ s: 'دينار ليبي', d: 'ديناران ليبيان', p: 'دنانير ليبية', a: 'دينارًا ليبيًا' }, { s: 'درهم', d: 'درهمان', p: 'دراهم', a: 'درهمًا' }],
  SDG: [{ s: 'جنيه سوداني', d: 'جنيهان سودانيان', p: 'جنيهات سودانية', a: 'جنيهًا سودانيًا' }, { s: 'قرش', d: 'قرشان', p: 'قروش', a: 'قرشًا' }],
  YER: [{ s: 'ريال يمني', d: 'ريالان يمنيان', p: 'ريالات يمنية', a: 'ريالًا يمنيًا' }, { s: 'فلس', d: 'فلسان', p: 'فلوس', a: 'فلسًا' }],
};

const ONES_M = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة'];
const ONES_F = ['', 'واحدة', 'اثنتان', 'ثلاث', 'أربع', 'خمس', 'ست', 'سبع', 'ثماني', 'تسع', 'عشر'];
const TENS = ['', 'عشرة', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];

/** 1..999 بالعربية. fem: المعدود مؤنث */
function ar999(n, fem) {
  const parts = [];
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (r) {
    if (r <= 10) parts.push((fem ? ONES_F : ONES_M)[r] || '');
    else if (r === 11) parts.push(fem ? 'إحدى عشرة' : 'أحد عشر');
    else if (r === 12) parts.push(fem ? 'اثنتا عشرة' : 'اثنا عشر');
    else if (r < 20) parts.push(`${(fem ? ONES_F : ONES_M)[r - 10]} ${fem ? 'عشرة' : 'عشر'}`);
    else {
      const u = r % 10;
      const tn = TENS[Math.floor(r / 10)];
      parts.push(u ? `${(fem ? ONES_F : ONES_M)[u]} و${tn}` : tn);
    }
  }
  return parts.join(' و');
}

/** صيغة المعدود حسب العدد */
function form(n, f) {
  const r = n % 100;
  if (n === 1) return null; // يُكتب «ريال واحد» بطريقة خاصة
  if (n === 2) return f.d;
  if (r >= 3 && r <= 10) return f.p;
  if (r >= 11 && r <= 99) return f.a;
  return f.s;
}

const SCALES = [
  [1e9, { s: 'مليار', d: 'ملياران', p: 'مليارات', a: 'مليارًا' }],
  [1e6, { s: 'مليون', d: 'مليونان', p: 'ملايين', a: 'مليونًا' }],
  [1e3, { s: 'ألف', d: 'ألفان', p: 'آلاف', a: 'ألفًا' }],
];

/** عدد صحيح بالعربية مع المعدود (f) */
function arCount(n, f) {
  if (n === 0) return '';
  if (n === 1) return `${f.s} ${f.f ? 'واحدة' : 'واحد'}`;
  if (n === 2) return f.d;
  const groups = [];
  let rest = n;
  for (const [v, sc] of SCALES) {
    const q = Math.floor(rest / v);
    rest %= v;
    if (!q) continue;
    if (q === 1) groups.push(sc.s);
    else if (q === 2) groups.push(sc.d);
    else {
      // «خمسون ألفًا وخمسمئة» لكن «خمسون ألف ريال» إذا تبعه المعدود مباشرة
      const fm = form(q, sc);
      groups.push(`${ar999(q, false)} ${rest === 0 && fm === sc.a ? sc.s : fm}`);
    }
  }
  if (rest) groups.push(ar999(rest, !!f.f));
  return `${groups.join(' و')} ${form(n, f) || f.s}`;
}

/** المبلغ بالحروف بالعربية: فقط ... لا غير */
export function amountWordsAr(cents, currency) {
  const t = AR[currency];
  if (!t || !Number.isSafeInteger(cents) || cents <= 0) return '';
  const main = Math.floor(cents / 100);
  const sub = cents % 100;
  const parts = [];
  if (main) parts.push(arCount(main, t[0]));
  if (sub) parts.push(arCount(sub, t[1]));
  return `فقط ${parts.join(' و')} لا غير`;
}

// ---------- English ----------
const E1 = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const E10 = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function en999(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const out = [];
  if (h) out.push(`${E1[h]} hundred`);
  if (r) out.push(r < 20 ? E1[r] : `${E10[Math.floor(r / 10)]}${r % 10 ? `-${E1[r % 10]}` : ''}`);
  return out.join(' ');
}
function enNum(n) {
  if (!n) return 'zero';
  const out = [];
  for (const [v, w] of [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']]) {
    const q = Math.floor(n / v);
    if (q) { out.push(`${en999(q)} ${w}`); n %= v; }
  }
  if (n) out.push(en999(n));
  return out.join(' ');
}

/** المبلغ بالحروف بالإنجليزية */
export function amountWordsEn(cents, currencyName) {
  if (!Number.isSafeInteger(cents) || cents <= 0) return '';
  const main = Math.floor(cents / 100);
  const sub = cents % 100;
  const nm = main === 1 ? currencyName : `${currencyName}${/s$/i.test(currencyName) ? '' : 's'}`;
  const s = `${enNum(main)} ${nm}${sub ? ` and ${sub}/100` : ''} only`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
