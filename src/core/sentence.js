// تحليل جملة مكتوبة إلى عملية: «سجل دفعة 50 من أحمد» → صرف 50 من أحمد (سداد من العميل)
// دالة نقية تعمل على الجوال دون إنترنت؛ لا تحفظ شيئًا. النتيجة تُعرض للتأكيد قبل الحفظ.

import { toLatinDigits, parseAmount, CATALOG } from './money.js';
import { norm } from './util.js';

const DIAC = /[ً-ٰٟـ]/g;
/** تطبيع خفيف يُبقي «ى» مختلفة عن «ي» للتفريق بين «على» و«علي» */
export function lnorm(s) {
  return toLatinDigits(String(s ?? '')).toLowerCase().replace(DIAC, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
}
const set = (s) => new Set(s.split(/\s+/).filter(Boolean));

// ---------- المفردات (بعد التطبيع: ة→ه، أ→ا، ى→ي) ----------
const FILLER = set('سجل سجلي سجلها سجله اضف ضيف ضيفي قيد قيدي حط حطي اكتب اكتبي ادخل دخل لو سمحت فضلك من_فضلك مبلغ بمبلغ المبلغ قيمه بقيمه فقط لاغير بس تم يا حساب بحساب عمليه ب بـ record add please');
const DESCRIPTOR = { supplier: set('مورد المورد التاجر تاجر الموزع موزع الشركه شركه'), customer: set('عميل العميل زبون الزبون الزبونه'), any: set('السيد الاستاذ استاذ الحاج حاج الشيخ الاخ اخ اخي صديقي المعلم معلم الست') };
const NOTE_MARK = set('ثمن مقابل بدل عن حق لاجل بخصوص ملاحظه for');
const REF_WORD = set('فاتوره الفاتوره رقم سند ايصال وصل طلب بون no #');
const QTY_WORD = set('قطعه قطع حبه حبات كيلو كيلوات كغ كرتون كراتين علبه علب كيس اكياس متر امتار لتر صندوق صناديق شوال شوالات طن ربطه دسته باكيت pcs kg');

const PAID1 = set('دفعت دفعنا سددت سددنا اعطيت عطيت اعطينا سلمت سلمنا حولت حولنا ارسلت بعتت رجعت رديت paid gave sent');
const RECV1 = set('قبضت قبضنا استلمت استلمنا حصلت تحصلت وصلني وصلنا واصل مقبوض قبض استلام تحصيل received got collected');
const PAY3 = set('دفع سدد حول ارسل اعطاني عطاني اعطانا رجع دفعلي سددلي حوللي');
const PAY_NOUN = set('دفعه دفعات تسديد سداد قسط تحويل حواله payment transfer');
const DEBT_NOUN = set('دين ديون دينه بالدين اجل بالاجل كريدت debt credit');
const LOAN_NOUN = set('سلفه سلف قرض loan');
const TOOK3 = set('اخذ اخد سحب استدان اشتري تدين تسلف استلف owes');
const TOOK1 = set('اخذت اخدت اشتريت اشترينا استدنت تسلفت استلفت سحبت تدينت bought borrowed');
const SOLD1 = set('بعت بعنا سلفت دينت اقرضت lent sold');
const EXPENSE = set('مصروف مصاريف مصروفات صرفت صرف نفقه نفقات مصرف expense spent');
// «نقدي» مع بيع أو شراء = بيع نقدي يُحسب في السحب ولا يغيّر الرصيد. أفعال الاستدانة (استلف، تسلّف…) تبقى دينًا ولو ذُكر النقد
const CASH = set('نقدي نقدا نقديه نقد كاش بالكاش cash');
const TRADE = set('اشتري اشتريت اشترينا بعت بعنا اخذ اخد اخذت اخدت سحب سحبت bought sold');
const SELL_NOUN = set('بيع مبيع مبيعات sale');
const BUY_NOUN = set('شراء مشتريات purchase');
const ON_ME = set('عليا عليي علينا');
const ALAYH = set('عليه عليها عليهم');
const LAHU = set('له لها لهم');
const LI = set('لي النا');

const FROM = set('من عن_طريق from');
const TO = set('ل الى لل to');
const ON = set('عند on'); // «على» تُفحص بالحرف الأصلي
const PREPS = new Set([...FROM, ...TO, ...ON, 'علي', 'على', 'مع']);
const TRIM = set('و من الى على علي ل في ب مع عن و_');

const DATE_WORDS = { امس: 1, امبارح: 1, مبارح: 1, البارحه: 1, yesterday: 1, اليوم: 0, today: 0 };

// ---------- الأرقام بالكلمات ----------
const NUMW = new Map();
const add = (words, v, type) => words.split(' ').forEach((w) => NUMW.set(w, { v, type }));
add('واحد وحده', 1, 'u'); add('اثنين اثنان اتنين ثنين', 2, 'u'); add('ثلاث ثلاثه تلات تلاته', 3, 'u'); add('اربع اربعه', 4, 'u');
add('خمس خمسه', 5, 'u'); add('سته', 6, 'u'); add('سبع سبعه', 7, 'u'); add('ثمان ثماني ثمانيه تمن تمانيه تمنيه', 8, 'u'); add('تسع تسعه', 9, 'u');
add('عشر عشره', 10, 'u'); add('عشرين عشرون', 20, 't'); add('ثلاثين ثلاثون تلاتين', 30, 't'); add('اربعين اربعون', 40, 't'); add('خمسين خمسون', 50, 't');
add('ستين ستون', 60, 't'); add('سبعين سبعون', 70, 't'); add('ثمانين ثمانون تمانين', 80, 't'); add('تسعين تسعون', 90, 't');
add('ميه مئه مائه', 100, 'h'); add('ميتين مئتين مائتين مئتان', 200, 'h');
for (const [n, ps] of [[3, 'ثلاث تلت تلات'], [4, 'اربع ربع'], [5, 'خمس'], [6, 'ست'], [7, 'سبع'], [8, 'ثمان ثمن تمن تمان'], [9, 'تسع']]) {
  for (const p of ps.split(' ')) for (const s of ['ميه', 'مئه', 'مائه']) NUMW.set(p + s, { v: n * 100, type: 'h' });
}
add('الف', 1000, 'S'); add('الاف', 1000, 'S'); add('مليون ملايين', 1000000, 'S'); add('الفين', 2000, 'V'); add('مليونين', 2000000, 'V');
add('نص نصف', 0.5, 'f'); add('ربع', 0.25, 'f');
const SCALE_AFTER_DIGITS = { الف: 1000, الاف: 1000, مليون: 1000000, ملايين: 1000000, k: 1000 };

// ---------- العملات ----------
const CUR_BASE = { ريال: ['SAR', 'QAR', 'OMR', 'YER'], دولار: ['USD'], ليره: ['SYP', 'TRY', 'LBP'], يورو: ['EUR'], درهم: ['AED', 'MAD'],
  دينار: ['JOD', 'KWD', 'BHD', 'IQD', 'DZD', 'TND', 'LYD'], جنيه: ['EGP', 'GBP', 'SDG'], riyal: ['SAR'], dollar: ['USD'], euro: ['EUR'], lira: ['TRY', 'SYP'] };
const CUR_PLURAL = { ريالات: 'ريال', ريالا: 'ريال', دولارات: 'دولار', دولارا: 'دولار', ليرات: 'ليره', دراهم: 'درهم', دنانير: 'دينار', جنيهات: 'جنيه', riyals: 'riyal', dollars: 'dollar', euros: 'euro' };
const CUR_ADJ = { سعودي: 'SAR', قطري: 'QAR', عماني: 'OMR', يمني: 'YER', سوري: 'SYP', تركي: 'TRY', لبناني: 'LBP', اماراتي: 'AED', مغربي: 'MAD',
  اردني: 'JOD', كويتي: 'KWD', بحريني: 'BHD', عراقي: 'IQD', جزائري: 'DZD', تونسي: 'TND', ليبي: 'LYD', مصري: 'EGP', استرليني: 'GBP', سوداني: 'SDG', امريكي: 'USD' };
const CUR_SYM = { $: 'USD', '€': 'EUR', '£': 'GBP', '₺': 'TRY' };
const adjOf = (k) => CUR_ADJ[k] || CUR_ADJ[k.replace(/(ه|يه)$/, (m) => (m === 'يه' ? 'ي' : ''))] || null;

// ---------- مرادفات التصنيفات الافتراضية ----------
const CAT_SYN = {
  rent: 'ايجار اجار اجره الايجار rent',
  electricity: 'كهرباء كهربا كهربه ماء مويه مياه فاتوره_كهرباء electricity power water',
  transport: 'نقل مواصلات توصيل بنزين وقود ديزل مازوت تكسي تاكسي شحن transport fuel gas taxi delivery',
  salaries: 'راتب رواتب معاش اجور اجره_عامل salary salaries wages',
  maintenance: 'صيانه تصليح اصلاح maintenance repair',
  groceries: 'مقاضي بقاله تموينات سوبرماركت خضار groceries supermarket',
  internet: 'انترنت نت واي_فاي جوال اتصالات internet wifi',
  water: 'ماء مويه مياه water',
  gas: 'غاز gas',
  fuel: 'بنزين وقود ديزل fuel petrol',
  hospitality: 'ضيافه قهوه شاي مطعم غداء عشاء hospitality coffee restaurant',
  packaging: 'تغليف اكياس كراتين packaging bags',
  government: 'رسوم حكوميه بلديه رخصه زكاه government license',
  ads: 'اعلان اعلانات تسويق دعايه ads marketing',
};
const stripAl = (w) => (w.startsWith('ال') && w.length > 3 ? w.slice(2) : w);

function prep(text) {
  let s = toLatinDigits(String(text ?? '')).replace(/٫/g, '.').replace(/٬/g, ',');
  for (const c of CATALOG) if (c.short.includes('.')) s = s.split(c.short).join(` ${c.code} `);
  s = s.replace(/([$€£₺#])/g, ' $1 ');
  s = s.replace(/(\d)([^\d\s.,])/g, '$1 $2').replace(/([^\d\s.,#$€£₺])(\d)/g, '$1 $2');
  s = s.replace(/,(?!\d)|(?<!\d),/g, ' ').replace(/\.(?!\d)|(?<!\d)\./g, ' ');
  s = s.replace(/[،؛;:!?؟"'«»()[\]{}\n\r\t\-–—/\\*+=]/g, ' ');
  return s.split(/\s+/).filter(Boolean).map((raw, i) => {
    const n = lnorm(raw);
    return { i, raw, n, k: n.replace(/ى/g, 'ي'), mark: null };
  });
}

const kwIn = (tok, S) => S.has(tok.k) || (tok.k.length > 3 && tok.k[0] === 'و' && S.has(tok.k.slice(1)));
const isNum = (tok) => /^\d+(?:[.,]\d+)*$/.test(tok.k);

function digitCents(str) {
  let s = str;
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const r = parseAmount(s);
  return r.ok ? r.cents : null;
}

/** كل المبالغ المرشحة في الجملة */
function findAmounts(toks) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.mark) continue;
    if (isNum(tk)) {
      let cents = digitCents(tk.k);
      if (cents == null) continue;
      let end = i;
      const nx = toks[i + 1];
      let scaled = false;
      if (nx && SCALE_AFTER_DIGITS[nx.k]) { cents *= SCALE_AFTER_DIGITS[nx.k]; end = i + 1; scaled = true; }
      const half = toks[end + 1];
      if (half && (half.k === 'ونص' || half.k === 'ونصف')) { cents += Math.round((scaled ? SCALE_AFTER_DIGITS[nx.k] : 1) * 50); end += 1; }
      const prev = toks[i - 1];
      const after = toks[end + 1];
      out.push({ start: i, end, cents, digits: true, scaled, ref: !!(prev && REF_WORD.has(prev.k)), qty: !!(after && QTY_WORD.has(after.k)) });
      i = end;
      continue;
    }
    // أرقام بالكلمات: «ألف وخمسمية»، «خمسة آلاف»
    const w0 = NUMW.get(tk.k);
    if (!w0 || w0.type === 'f') continue;
    let total = 0; let cur = 0; let lastMag = 1; let j = i;
    for (; j < toks.length; j++) {
      const t = toks[j];
      if (t.mark) break;
      let w = NUMW.get(t.k);
      if (!w && j > i && t.k.length > 2 && t.k[0] === 'و') w = NUMW.get(t.k.slice(1));
      if (!w) break;
      if (w.type === 'u' || w.type === 't') { cur += w.v; lastMag = 1; } else if (w.type === 'h') { cur += w.v; lastMag = 100; } else if (w.type === 'V') { total += w.v; lastMag = w.v >= 1e6 ? 1e6 : 1000; } else if (w.type === 'S') { total += (cur || 1) * w.v; cur = 0; lastMag = w.v; } else if (w.type === 'f') { cur += w.v * lastMag; }
    }
    const value = total + cur;
    if (value > 0) {
      const after = toks[j];
      out.push({ start: i, end: j - 1, cents: Math.round(value * 100), digits: false, ref: false, qty: !!(after && QTY_WORD.has(after.k)) });
    }
    i = j - 1;
  }
  return out;
}

/** العملة المذكورة صراحة */
function findCurrency(toks, active) {
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.mark) continue;
    const code = CATALOG.find((c) => c.code.toLowerCase() === tk.k);
    if (code) return { code: code.code, idx: [i] };
    if (CUR_SYM[tk.raw]) return { code: CUR_SYM[tk.raw], idx: [i] };
    let base = null;
    for (const w of [tk.k, tk.k.replace(/^بال/, ''), tk.k.replace(/^ال/, ''), tk.k.replace(/^ب/, '')]) { base = CUR_BASE[w] ? w : CUR_PLURAL[w] || null; if (base) break; }
    if (base) {
      const nx = toks[i + 1];
      const adj = nx && !nx.mark ? adjOf(nx.k) : null;
      if (adj) return { code: adj, idx: [i, i + 1] };
      const list = CUR_BASE[base];
      return { code: list.find((c) => active.includes(c)) || list[0], idx: [i] };
    }
    const adj = adjOf(tk.k);
    if (adj && i > 0 && (isNum(toks[i - 1]) || NUMW.has(toks[i - 1].k))) return { code: adj, idx: [i] };
  }
  return null;
}

/** صيغ الكلمة بعد نزع حرف الجر الملتصق (لأحمد، للمورد، وأحمد) */
function variants(k) {
  const v = [{ v: k, p: '' }];
  if (k.startsWith('لل') && k.length > 3) { v.push({ v: 'ال' + k.slice(2), p: 'ل' }, { v: k.slice(1), p: 'ل' }); } else if (k.startsWith('ل') && k.length > 2) v.push({ v: k.slice(1), p: 'ل' });
  if (k.startsWith('و') && k.length > 2) v.push({ v: k.slice(1), p: 'و' });
  return v;
}

/** مطابقة أسماء الأشخاص المحفوظين */
function matchContacts(toks, contacts) {
  const prepared = contacts.map((c) => ({ c, nt: norm(c.name).split(' ').filter(Boolean) })).filter((x) => x.nt.length);
  const matches = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].mark) continue;
    for (const { c, nt } of prepared) {
      for (const { v, p } of variants(toks[i].k)) {
        // يبدأ من أي كلمة في الاسم، ويُقبل البدء من غير أوله فقط إذا تطابقت كلمتان أو أكثر
        for (let s = 0; s < nt.length; s++) {
          if (nt[s] !== v) continue;
          let n = 1;
          while (s + n < nt.length && i + n < toks.length && !toks[i + n].mark && toks[i + n].k === nt[s + n]) n++;
          if (s > 0 && n < 2) continue;
          matches.push({ id: c.id, kind: c.kind, start: i, end: i + n - 1, n, full: s === 0 && n === nt.length, prefix: p, len: nt.length });
        }
      }
    }
  }
  return matches;
}

/**
 * يحلل الجملة. ctx = { contacts: [{id,name,kind}], categories: [{id,name,key}], currencies: ['SAR','USD'] }
 * يعيد { kind:'tx'|'expense'|null, type, amount, currency, contactId, candidates, newName, newKind, categoryId, daysAgo, note, sure, multiAmount }
 */
export function parseSentence(text, ctx = {}) {
  const contacts = ctx.contacts || [];
  const categories = ctx.categories || [];
  const active = ctx.currencies || ['SAR'];
  const toks = prep(text);
  const res = { kind: null, type: null, amount: null, currency: null, contactId: null, candidates: [], newName: '', newKind: null, categoryId: null, daysAgo: 0, note: '', sure: false, multiAmount: false };
  if (!toks.length) return res;

  // التاريخ
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if ((tk.k === 'اول' || tk.k === 'قبل') && toks[i + 1] && DATE_WORDS[toks[i + 1].k] === 1) { res.daysAgo = 2; tk.mark = 'date'; toks[i + 1].mark = 'date'; i++; continue; }
    if (tk.k === 'قبل' && toks[i + 1]) {
      const nx = toks[i + 1];
      if (nx.k === 'يومين') { res.daysAgo = 2; tk.mark = nx.mark = 'date'; i++; continue; }
      const nn = isNum(nx) ? parseInt(nx.k, 10) : NUMW.get(nx.k)?.type === 'u' ? NUMW.get(nx.k).v : null;
      if (nn && toks[i + 2] && /^(يوم|ايام|days?)$/.test(toks[i + 2].k)) { res.daysAgo = Math.min(nn, 3650); tk.mark = nx.mark = toks[i + 2].mark = 'date'; i += 2; continue; }
    }
    if (DATE_WORDS[tk.k] != null) { res.daysAgo = DATE_WORDS[tk.k]; tk.mark = 'date'; }
  }

  // العملة ثم المبلغ
  const cur = findCurrency(toks, active);
  if (cur) { res.currency = cur.code; for (const i of cur.idx) toks[i].mark = 'cur'; }
  const amounts = findAmounts(toks);
  const usable = amounts.filter((a) => !a.ref && !a.qty);
  const pool = usable.some((a) => a.digits) ? usable.filter((a) => a.digits) : usable.length ? usable : amounts.filter((a) => !a.ref);
  const near = (a) => cur && cur.idx.some((ci) => ci === a.end + 1 || ci === a.start - 1);
  const chosen = pool.find(near) || pool.find((a) => a.scaled) || pool[0] || null;
  if (chosen) {
    res.amount = chosen.cents;
    for (let i = chosen.start; i <= chosen.end; i++) toks[i].mark = 'amount';
    res.multiAmount = pool.length > 1 && !near(chosen);
  }

  // الكلمات المساعدة والإشارات
  const sig = { paid1: -1, recv1: -1, pay3: -1, payNoun: false, debt: false, loan: false, took3: -1, took1: false, sold1: false, exp: false, onMe: false, alayh: -1, lahu: false, li: false, en: false, cash: false, trade: false, sellNoun: false, buyNoun: false };
  let descKind = null; let descTo = false;
  let noteStart = -1;
  toks.forEach((tk, i) => {
    if (tk.mark) return;
    const k = tk.k;
    if (noteStart < 0 && NOTE_MARK.has(k) && i > 0) { noteStart = i; return; }
    if (noteStart >= 0) return;
    if (FILLER.has(k) || (k === 'من' && toks[i + 1]?.k === 'فضلك')) { tk.mark = 'fill'; return; }
    for (const [kind, S] of Object.entries(DESCRIPTOR)) {
      for (const { v, p } of variants(k)) if (S.has(v)) { tk.mark = 'desc'; if (kind !== 'any') descKind = kind; if (p === 'ل') descTo = true; }
    }
    if (tk.mark) return;
    const hit = (S) => kwIn(tk, S);
    if (hit(CASH)) { sig.cash = true; tk.mark = 'kw'; return; }
    if (hit(SELL_NOUN)) { sig.sellNoun = true; tk.mark = 'kw'; return; }
    if (hit(BUY_NOUN)) { sig.buyNoun = true; tk.mark = 'kw'; return; }
    if (hit(TRADE)) sig.trade = true;
    if (hit(PAID1)) { sig.paid1 = i; tk.mark = 'kw'; if (/^[a-z]/.test(k)) sig.en = true; } else if (hit(RECV1)) { sig.recv1 = i; tk.mark = 'kw'; } else if (hit(PAY3)) { sig.pay3 = i; tk.mark = 'kw'; } else if (hit(PAY_NOUN)) { sig.payNoun = true; tk.mark = 'kw'; } else if (hit(DEBT_NOUN)) { sig.debt = true; tk.mark = 'kw'; } else if (hit(LOAN_NOUN)) { sig.loan = true; tk.mark = 'kw'; } else if (hit(TOOK1)) { sig.took1 = true; tk.mark = 'kw'; } else if (hit(TOOK3)) { sig.took3 = i; tk.mark = 'kw'; } else if (hit(SOLD1)) { sig.sold1 = true; tk.mark = 'kw'; } else if (hit(EXPENSE)) { sig.exp = true; tk.mark = 'kw'; } else if (ON_ME.has(k)) { sig.onMe = true; tk.mark = 'kw'; } else if (ALAYH.has(k)) { sig.alayh = i; tk.mark = 'kw'; } else if (LAHU.has(k)) { sig.lahu = true; tk.mark = 'kw'; } else if (LI.has(k)) { sig.li = true; tk.mark = 'kw'; }
  });
  const inNote = (i) => noteStart >= 0 && i >= noteStart;
  const verb3At = (i) => i >= 0 && (i === sig.took3 || i === sig.pay3 || i === sig.alayh);

  // الأشخاص المحفوظون (قبل الملاحظة فقط)
  const matchToks = toks.map((t, i) => (inNote(i) ? { ...t, mark: 'note' } : t));
  let matches = matchContacts(matchToks, contacts);
  const hasAliContact = contacts.some((c) => norm(c.name) === 'علي');

  // «علي»: اسم، أو «على» مكتوبة بالياء، أو «عليّ» (دين عليّ)
  const nextReal = (i) => { for (let j = i + 1; j < toks.length; j++) if (!['amount', 'cur', 'fill', 'date'].includes(toks[j].mark)) return toks[j]; return null; };
  const aliRole = (i) => {
    const prev = toks[i - 1];
    const nx = nextReal(i);
    if (prev && (PREPS.has(prev.k) || prev.mark === 'desc')) return 'name';
    if (prev && verb3At(prev.i)) return 'name';
    if (nx && verb3At(nx.i)) return 'name';
    if (nx && (nx.k === 'ل' || nx.k === 'الى' || (nx.k.startsWith('ل') && nx.k.length > 2 && !nx.mark))) return 'onme';
    if (prev && !prev.mark && prev.k.startsWith('ل') && prev.k.length > 2) return 'onme';
    if (nx && !nx.mark && !inNote(nx.i)) return 'on';
    if (hasAliContact) return 'name';
    return 'onme';
  };
  const aliRoles = {};
  toks.forEach((tk, i) => {
    if (tk.mark || inNote(i)) return;
    if (tk.n === 'على') { tk.mark = 'prep'; tk.on = true; return; }
    if (tk.n === 'علي') {
      const r = aliRole(i);
      aliRoles[i] = r;
      if (r === 'on') { tk.mark = 'prep'; tk.on = true; } else if (r === 'onme') { tk.mark = 'kw'; sig.onMe = true; }
    }
  });
  matches = matches.filter((m) => toks[m.start].n !== 'على' && !(toks[m.start].n === 'علي' && aliRoles[m.start] && aliRoles[m.start] !== 'name'));

  // دور الاسم: من / إلى / على / فاعل
  const roleAt = (start, prefix) => {
    if (prefix === 'ل') return 'to';
    for (let j = start - 1; j >= 0; j--) {
      const p = toks[j];
      if (p.mark === 'fill') continue;
      if (p.mark === 'desc') { if (variants(p.k).some((x) => x.p === 'ل' && Object.values(DESCRIPTOR).some((S) => S.has(x.v)))) return 'to'; continue; }
      if (p.on || ON.has(p.k)) return 'on';
      if (FROM.has(p.k)) return 'from';
      if (TO.has(p.k)) return 'to';
      break;
    }
    return 'subj';
  };
  const markSpan = (s, e, mark) => { for (let j = s; j <= e; j++) toks[j].mark = mark; const p = toks[s - 1]; if (p && !p.mark && PREPS.has(p.k)) p.mark = 'prep'; };

  let role = null;
  let personFound = false;
  if (matches.length) {
    // الأفضل: كامل الاسم، ثم الأطول، ثم ما يسبقه حرف جر
    const score = (m) => (m.full ? 1000 : 0) + m.n * 10 + (roleAt(m.start, m.prefix) !== 'subj' ? 5 : 0) - m.start * 0.01;
    matches.sort((a, b) => score(b) - score(a));
    const best = matches[0];
    const same = matches.filter((m) => m.start === best.start && m.n === best.n && m.full === best.full);
    const ids = [...new Set(same.map((m) => m.id))];
    if (ids.length === 1) res.contactId = ids[0]; else res.candidates = ids;
    role = roleAt(best.start, best.prefix);
    markSpan(best.start, best.end, 'name');
    personFound = true;
  }

  // التصنيف (للمصروف)
  let catHit = null;
  const SPECIFIC = ['water', 'gas', 'fuel'];
  const catToks = [...categories].sort((a, b) => (SPECIFIC.includes(b.key) ? 1 : 0) - (SPECIFIC.includes(a.key) ? 1 : 0)).map((c) => ({ c, words: [...norm(c.name).split(' ').map(stripAl), ...(CAT_SYN[c.key] || '').split(' ').filter(Boolean).map((w) => w.split('_')[0])].filter((w) => w.length > 2) }));
  toks.forEach((tk) => {
    if (catHit || tk.mark) return;
    const ws = variants(tk.k).map((x) => stripAl(x.v));
    const hit = catToks.find((x) => x.c.key !== 'other' && ws.some((w) => x.words.includes(w)));
    if (hit) { catHit = hit.c; tk.mark = 'cat'; }
  });

  // اسم جديد غير محفوظ
  const persony = sig.paid1 >= 0 || sig.recv1 >= 0 || sig.pay3 >= 0 || sig.payNoun || sig.debt || sig.loan || sig.took1 || sig.took3 >= 0 || sig.sold1 || sig.onMe || sig.alayh >= 0 || sig.lahu || sig.li;
  if (!personFound && !(sig.exp && !persony)) {
    const free = (i) => toks[i] && !toks[i].mark && !inNote(i) && !isNum(toks[i]) && !TRIM.has(toks[i].k);
    let start = -1; let pfx = ''; let oneWord = false;
    for (let i = 0; i < toks.length && start < 0; i++) {
      const tk = toks[i];
      if (inNote(i)) break;
      const isPrep = tk.on || (!tk.mark && (FROM.has(tk.k) || TO.has(tk.k) || ON.has(tk.k))) || (tk.mark === 'desc');
      if (isPrep && free(i + 1)) { start = i + 1; if (tk.mark !== 'desc' && !tk.on) tk.mark = 'prep'; }
    }
    if (start < 0 && persony) {
      for (let i = 0; i < toks.length; i++) {
        if (!free(i)) continue;
        if (toks[i].k.startsWith('ل') && toks[i].k.length > 3) { start = i; pfx = 'ل'; break; }
      }
    }
    if (start < 0) {
      for (const vi of [sig.took3, sig.pay3, sig.alayh]) {
        if (vi < 0) continue;
        if (free(vi - 1)) { start = vi - 1; while (start > 0 && free(start - 1) && vi - start < 2) start--; break; }
        if (free(vi + 1)) { start = vi + 1; oneWord = true; break; }
      }
    }
    if (start >= 0) {
      const first = toks[start].k;
      const maxLen = oneWord ? 1 : /^(ابو|ام|عبد|ابن|بن|بنت|بيت)$/.test(pfx ? first.slice(1) : first) ? 3 : 2;
      let end = start;
      while (end + 1 < toks.length && end - start + 1 < maxLen && free(end + 1)) end++;
      const words = [];
      for (let j = start; j <= end; j++) words.push(toks[j].raw);
      if (pfx) words[0] = words[0].replace(/^لل?/, (m) => (m === 'لل' ? 'ال' : ''));
      words[0] = words[0].replace(/^لـ/, '');
      res.newName = words.join(' ').trim();
      if (res.newName) { role = pfx ? 'to' : roleAt(start, ''); markSpan(start, end, 'name'); personFound = true; }
    }
  }
  const pKind = res.contactId ? contacts.find((c) => c.id === res.contactId)?.kind : descKind;
  if (descTo && role === 'subj') role = 'to';

  // تحديد النوع
  const byKind = (supplierType, customerType) => (pKind === 'supplier' ? supplierType : customerType);
  let type = null; let sure = true; let kind = null;
  const nameIdx = toks.findIndex((t) => t.mark === 'name');
  if (sig.exp && personFound) {
    // «مصروف» صريح: يبقى مصروفًا، والاسم يذهب إلى الملاحظة
    toks.forEach((t) => { if (t.mark === 'name') t.mark = null; });
    res.contactId = null; res.candidates = []; res.newName = ''; personFound = false;
  }
  if (sig.exp) kind = 'expense';
  else if (sig.recv1 >= 0) type = 'received';
  else if (sig.paid1 >= 0) {
    if (!personFound) kind = 'expense';
    else if (sig.en && nameIdx >= 0 && nameIdx < sig.paid1) type = 'received';
    else type = role === 'from' ? 'received' : 'paid';
  } else if (sig.took1) type = 'debt_on';
  else if (sig.sold1) type = 'debt_me';
  else if (sig.took3 >= 0) type = 'debt_me';
  else if (sig.loan) type = role === 'from' || sig.onMe ? 'debt_on' : 'debt_me';
  else if (sig.debt) {
    if (role === 'on' || sig.alayh >= 0 || (sig.li && role !== 'to')) type = 'debt_me';
    else if (sig.onMe || sig.lahu || role === 'to' || role === 'from') type = 'debt_on';
    else { type = byKind('debt_on', 'debt_me'); sure = !!pKind; }
  } else if (sig.pay3 >= 0 || sig.payNoun) {
    if (role === 'to') type = 'paid';
    else if (role === 'from') type = 'received';
    else if (sig.pay3 >= 0 && role === 'subj') type = 'received';
    else { type = byKind('paid', 'received'); sure = !!pKind; }
  } else if (role === 'on' || sig.alayh >= 0 || (sig.li && role)) type = 'debt_me';
  else if (sig.onMe || sig.lahu) type = 'debt_on';
  else if (role === 'from') { type = 'received'; sure = false; }
  else if (catHit && !personFound) kind = 'expense';
  else sure = false;

  // «نقدي»: بيع أو شراء دُفع ثمنه نقدًا
  if (sig.cash && kind !== 'expense' && !sig.debt && !sig.loan) {
    if ((type === 'debt_me' || type === 'debt_on') && sig.trade) type = type === 'debt_me' ? 'cash_me' : 'cash_on';
    else if (!type && personFound) {
      type = sig.buyNoun ? 'cash_on' : sig.sellNoun ? 'cash_me' : byKind('cash_on', 'cash_me');
      sure = sig.buyNoun || sig.sellNoun || !!pKind;
    }
  }

  if (type) kind = 'tx';
  if (kind === 'expense') { type = null; res.categoryId = catHit?.id || null; }
  res.kind = kind;
  res.type = type;
  res.sure = !!kind && sure;
  if (!personFound && kind === 'tx') res.sure = false;
  res.newKind = res.newName ? descKind || (type === 'paid' || type === 'debt_on' || type === 'cash_on' ? 'supplier' : 'customer') : null;

  // الملاحظة: ما تبقى من كلمات بترتيبها
  const rest = toks.filter((t, i) => (inNote(i) && !['date', 'amount', 'cur'].includes(t.mark)) || !t.mark || (t.mark === 'cat' && kind !== 'expense'));
  while (rest.length && TRIM.has(rest[0].k)) rest.shift();
  while (rest.length && TRIM.has(rest[rest.length - 1].k)) rest.pop();
  res.note = rest.filter((t) => t.k !== 'ملاحظه').map((t) => t.raw).join(' ').trim();
  return res;
}
