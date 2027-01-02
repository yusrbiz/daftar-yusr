// مكوّنات مشتركة للواجهة
import { html, useState, useEffect, useRef } from './h.js';
import { Icon } from './icons.js';
import { t, isEn, lang } from './i18n.js';
import { fmt, CUR, cleanAmountInput, normalizeSeparators, toLatinDigits, activeCurrencies, rateBase, rateQuote } from '../core/money.js';
import { subscribe, S } from '../data/store.js';
import { back } from './nav.js';
import { initials } from '../core/util.js';

export function useStore() {
  const [, force] = useState(0);
  useEffect(() => subscribe(() => force((x) => x + 1)), []);
  return S.ver;
}

// ---------- أنواع الحركات ----------
export const TYPE_META = {
  debt_me: { label: 'بيع آجل', hint: 'مبلغ مستحق لك على الشخص (بيع بالدين أو قرض)', icon: 'plus' },
  debt_on: { label: 'شراء آجل', hint: 'مبلغ مستحق للشخص عليك (شراء بالدين)', icon: 'plus' },
  received: { label: 'سداد', hint: 'استلمت مبلغًا من الشخص', icon: 'minus' },
  paid: { label: 'سداد', hint: 'دفعت مبلغًا إلى الشخص', icon: 'minus' },
  cash_me: { label: 'بيع نقدي', hint: 'بيع دُفع ثمنه نقدًا: يُحسب في سحب الشخص ولا يغيّر رصيده', icon: 'cash' },
  cash_on: { label: 'شراء نقدي', hint: 'شراء دفعتَ ثمنه نقدًا: يُحسب في مشترياتك منه ولا يغيّر رصيده', icon: 'cash' },
  opening: { label: 'رصيد افتتاحي', hint: 'رصيد سابق قبل استخدام التطبيق', icon: 'bookOpen' },
  settle: { label: 'تسوية', hint: 'خصم أو تنازل متفق عليه', icon: 'scale' },
};

// ---------- زرّا الحركة: + بيع (للمورد: + شراء) و − سداد ----------
// + بيع / + شراء: آجلًا يزيد الحساب (للعميل: بعته بالدين، وللمورد: اشتريت منه بالدين)، أو نقدًا لا يغيّره
// − سداد: ينقص الحساب (للعميل: سدّد لك، وللمورد: دفعت له)
export const FLOW_META = {
  in: { label: 'بيع أو شراء', sign: '+', icon: 'plus' },
  out: { label: 'سداد', sign: '−', icon: 'minus' },
};
export const FLOWS = ['in', 'out'];
export function flowOf(type) {
  if (type === 'debt_me' || type === 'debt_on') return 'in';
  if (type === 'received' || type === 'paid') return 'out';
  return null;
}
/** هل الشخص في جهة الموردين؟ (يحدد النوع الداخلي للحركة) */
export function supplierSide(contact, bal) {
  if (!contact) return false;
  if (contact.kind === 'supplier') return true;
  if (contact.kind === 'customer') return false;
  const v = Object.values(bal || {});
  return v.some((x) => x < 0) && !v.some((x) => x > 0);
}
/** اسم الزر حسب جهة الشخص: للعميل «بيع» وللمورد «شراء»، و«سداد» للاثنين. قبل اختيار الشخص: «بيع أو شراء» */
export function flowLabel(flow, contact, bal) {
  if (flow !== 'in' || !contact) return FLOW_META[flow].label;
  return supplierSide(contact, bal) ? 'شراء' : 'بيع';
}
/** النوع الداخلي للزر: للعميل «بيع» = بيع بالدين و«سداد» = تسديد منه، وللمورد «شراء» = شراء بالدين و«سداد» = تسديد له */
export function typeForFlow(flow, contact, bal) {
  const sup = supplierSide(contact, bal);
  if (flow === 'in') return sup ? 'debt_on' : 'debt_me';
  return sup ? 'paid' : 'received';
}
/** شرح الزر تحت اسمه حسب جهة الشخص */
export function flowHint(flow, contact, bal) {
  const sup = supplierSide(contact, bal);
  if (flow === 'in') return sup ? 'اشتريت منه بالدين' : 'بعته بالدين';
  return sup ? 'دفعت له' : 'سدّد لك';
}

export const SETTLE_KINDS = {
  discount: 'خصم متفق عليه',
  waiver: 'تنازل عن جزء من الدين',
  other: 'تسوية أخرى',
};

export function typeLabel(tx) {
  if (tx.type === 'opening') return t(tx.direction === 'on' ? 'رصيد افتتاحي (له)' : 'رصيد افتتاحي (عليه)');
  if (tx.type === 'settle' && tx.settleKind === 'discount') return t('خصم');
  if (tx.type === 'settle') return `${t('تسوية')}: ${t(SETTLE_KINDS[tx.settleKind] || SETTLE_KINDS.other)}`;
  return t(TYPE_META[tx.type]?.label || tx.type);
}

export const KIND_LABEL = { customer: 'عميل', supplier: 'مورد', both: 'عميل ومورد' };

const LATIN_SYMBOLS = ['$', '€', '£', '₺'];
/** رمز العملة المعتمد: الرموز العربية في الواجهة العربية والأردية، والرمز الدولي في غيرها */
export function curShort(c) {
  const x = CUR[c];
  if (!x) return c;
  if (!isEn() || LATIN_SYMBOLS.includes(x.short)) return x.short;
  return x.code;
}
export function curName(c) {
  const x = CUR[c];
  if (!x) return c;
  const l = lang();
  if (l === 'ar') return x.name;
  if (l === 'en') return x.enName;
  return x[l] || x.enName;
}
/** العملات الظاهرة لشخص: المفعّلة التي لها رصيد أو حركات، مع أي عملة قديمة عليها رصيد */
export function curList(bal = {}, txs = null) {
  const act = activeCurrencies();
  const set = new Set(act.filter((c) => (bal[c] || 0) !== 0 || (txs && txs.some((x) => x.currency === c))));
  for (const k of Object.keys(bal)) if (bal[k]) set.add(k);
  return [...set];
}
/** لون العملة: الأساسية أزرق، الثانية بنفسجي، وأي عملة قديمة أخرى بني */
export function curColor(code) {
  const i = activeCurrencies().indexOf(code);
  return i === 0 ? 'var(--cur1)' : i === 1 ? 'var(--cur2)' : 'var(--cur3)';
}
export const CUR_HEX = ['#2563C9', '#E0128A', '#E8590C'];
export function curHex(code) {
  const i = activeCurrencies().indexOf(code);
  return CUR_HEX[i >= 0 && i < 2 ? i : 2];
}
export function nonZero(bal = {}) { return Object.keys(bal).filter((k) => bal[k]); }
export function rateText(a, b, r) { return `1 ${curName(rateBase(a, b))} = ${r} ${curName(rateQuote(a, b))}`; }

// ---------- المبالغ والأرصدة ----------
const TYPE_AMT = { debt_me: 1, debt_on: 1, received: 1, paid: 1, cash_me: 1, cash_on: 1 };
export function Money({ cents, currency, cls = '', disc = false, type }) {
  const c = curColor(currency);
  const foreign = activeCurrencies().indexOf(currency) !== 0;
  if (disc) return html`<span class="disc-amt"><span class=${`num ${cls}`}>${fmt(Math.abs(cents))}</span> <span class="cur curtag">${curShort(currency)}</span></span>`;
  // رقم الحركة بلون زرّها: القبض (دين جديد) بالأخضر والصرف (سداد) بالأحمر، ورمز العملة الأجنبية يبقى بلونها
  if (type && TYPE_AMT[type]) return html`<span class=${`tamt ${type} ${foreign ? 'curx' : ''}`}><span class=${`num ${cls}`}>${fmt(cents)}</span> <span class="cur curtag" style=${foreign ? `color:${c}` : ''}>${curShort(currency)}</span></span>`;
  return html`<span class=${foreign ? 'curx' : ''} style=${`color:${c}`}><span class=${`num ${cls}`}>${fmt(cents)}</span> <span class="cur curtag">${curShort(currency)}</span></span>`;
}
export const isDiscount = (tx) => tx?.type === 'settle' && tx.settleKind === 'discount';

export function moneyText(cents, currency) {
  return `${fmt(cents)} ${curShort(currency)}`;
}

/** اسم تصنيف المصروف بلغة الواجهة (التصنيفات الجاهزة تُترجم، وما سمّاه المستخدم يبقى كما كتبه) */
export function catName(c) {
  if (!c) return t('بدون تصنيف');
  return c.key && !c.renamed ? t(c.name) : c.name;
}

/** عنوان المصروف: ملاحظة المستخدم، وإلا اسم من دُفع له، وإلا تصنيفه */
export function expTitle(e) {
  return e.note || e.payee || (e.categoryId ? catName(S.categories.get(e.categoryId)) : t('مصروف'));
}

/** عرض الرصيد مع كلمة "عليه" أو "له" من جهة الشخص (لا نعتمد على اللون وحده) */
/** حجم خط يتقلص مع طول الرقم كي يبقى داخل عرض متاح (بالبكسل المحسوب من عرض الشاشة) */
export function fitFont(maxRem, chars, widthExpr) {
  return chars > 6 ? `min(${maxRem}rem, calc((${widthExpr}) / ${(chars * 0.53).toFixed(2)}))` : `${maxRem}rem`;
}

/** حجم خط تسمية قصيرة داخل بلاطة نصف الشاشة، يصغر بقدر ما يلزم لتبقى في سطر واحد */
export function fitLabel(chars, maxRem = 0.84) {
  // ‎--tile-w عرض البلاطة من الداخل (يحدده CSS حسب عرض الشاشة). متوسط عرض الحرف مقيس: العربية أضيق، واللاتينية والأردية أعرض
  return `font-size:min(${maxRem}rem, calc(var(--tile-w, 50vw - 66px) / ${(chars * ({ ar: 0.5, ur: 0.58 }[lang()] || 0.57)).toFixed(2)}))`;
}

export function Bal({ cents, currency, size, zeroText }) {
  const side = cents > 0 ? 'me' : cents < 0 ? 'on' : 'zero';
  const style = size ? `font-size:${size}` : '';
  if (side === 'zero') return html`<span class="bal zero" style=${style}>${zeroText || t('مسوّى')}</span>`;
  return html`<span class=${`bal ${side}`} style=${style}><span class="tagw">${side === 'me' ? t('عليه') : t('له')}</span><span class=${activeCurrencies().indexOf(currency) !== 0 ? 'curx' : ''} style=${`color:${curColor(currency)}`}><span class="num">${fmt(Math.abs(cents))}</span> <span class="curtag">${curShort(currency)}</span></span></span>`;
}

export function balWords(cents, currency) {
  if (!cents) return t('مسوّى');
  return `${cents > 0 ? t('عليه') : t('له')} ${fmt(Math.abs(cents))} ${curShort(currency)}`;
}

const AV_COLORS = [
  ['#E3EEFB', '#2759A5'], ['#E4F4EA', '#1D7A4A'], ['#FCEBDD', '#A6501C'], ['#EFE7FA', '#6A45A8'],
  ['#FBE4EA', '#A33157'], ['#E2F3F4', '#1B7378'], ['#F5F0DC', '#7F6512'], ['#E9ECF2', '#4A5568'],
];
const AV_DARK = [
  ['#1A2A40', '#8DB7EE'], ['#14291E', '#6FD19D'], ['#33221A', '#F2A271'], ['#261D38', '#C1A6F0'],
  ['#331A23', '#F08FAE'], ['#13292B', '#73CFD4'], ['#2D2814', '#E2C766'], ['#222833', '#AEB8C8'],
];
export function Avatar({ name, size = 42 }) {
  // أُزيل مربع الحرفين من القوائم بطلب المالك (1.4.3): الاسم وحده أوضح ويترك مساحة أكبر
  if (!Avatar.show) return null;
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const dark = document.documentElement.classList.contains('dark');
  const [bg, fg] = (dark ? AV_DARK : AV_COLORS)[h % AV_COLORS.length];
  return html`<span class="avatar" style=${`background:${bg};color:${fg};width:${size}px;height:${size}px`}>${initials(name)}</span>`;
}

export function TypeIcon({ type, size = 20 }) {
  const f = flowOf(type);
  return html`<span class=${`tico ${type}`}><${Icon} name=${TYPE_META[type]?.icon || 'file'} size=${size} stroke=${f ? 3 : undefined} /></span>`;
}

// ---------- الهيكل ----------
export function Header({ title, sub, count, countLabel, backBtn = true, onBack, actions, elev }) {
  return html`<div class=${`top ${elev ? 'elev' : ''}`}>
    ${backBtn && html`<button class="iconbtn" aria-label=${t('رجوع')} onClick=${() => (onBack ? onBack() : back())}><${Icon} name="back" class="flipx" /></button>`}
    <div class="t-wrap" style=${backBtn ? '' : 'padding:0 10px'}>
      <h1 class="wrapname">${title}${count != null && html` <span class="t-cnt num" aria-label=${countLabel || ''}>${count}</span>`}</h1>
      ${sub && html`<div class="t-sub">${sub}</div>`}
    </div>
    ${actions}
  </div>`;
}

export function Empty({ icon = 'sparkles', title, text, children }) {
  return html`<div class="empty">
    <div class="em-ic"><${Icon} name=${icon} size=${34} /></div>
    ${title && html`<h3>${title}</h3>`}
    ${text && html`<p>${text}</p>`}
    ${children}
  </div>`;
}

export function Toggle({ on, onChange, label }) {
  return html`<button role="switch" aria-checked=${on ? 'true' : 'false'} aria-label=${label || ''} class=${`toggle ${on ? 'on' : ''}`} onClick=${() => onChange(!on)}></button>`;
}

export function Seg({ options, value, onChange, small }) {
  // أربعة خيارات فأكثر تُعرض شبكة 2×2 حتى لا تنكسر الكلمات
  return html`<div class=${`seg ${small ? 'sm' : ''} ${options.length >= 4 ? 'g2' : ''}`}>
    ${options.map((o) => html`<button class=${value === o.v ? 'on' : ''} onClick=${() => onChange(o.v)}>${o.l}</button>`)}
  </div>`;
}

/**
 * حقل تاريخ بشكل موحّد: يعرض التاريخ بأرقام إنجليزية (يوم/شهر/سنة) بدل نص النظام الذي يظهر مقلوبًا بالعربية،
 * ومنتقي التاريخ الأصلي فوقه شفاف فيفتح بلمسة واحدة
 */
export function DateInput({ type = 'date', value, onInput, min, max, style, required }) {
  const v = value || '';
  // زر «مسح» في تقويم النظام يفرغ الحقل: في الحقول الإلزامية (بداية المدة ونهايتها…) نعيد التاريخ السابق
  const change = (e) => { if (required && !e.target.value) { e.target.value = v; return; } onInput(e); };
  const [d, tm] = v.split('T');
  const [y, m, dd] = (d || '').split('-');
  const shown = v ? `${dd}/${m}/${y}${type === 'datetime-local' && tm ? `  ${tm.slice(0, 5)}` : ''}` : (type === 'datetime-local' ? 'dd/mm/yyyy  --:--' : 'dd/mm/yyyy');
  return html`<label class=${`datein input ${v ? '' : 'empty'}`} style=${style}>
    <span class="dv">${shown}</span><${Icon} name="calendar" size=${18} />
    <input type=${type} value=${v} min=${min} max=${max} onInput=${change} aria-label=${shown} />
  </label>`;
}

/** حقل وقت: يعرض الساعة بأرقام إنجليزية (21:00) ومنتقي الوقت الأصلي فوقه شفاف. لا يقبل التفريغ */
export function TimeInput({ value, onInput, label, style }) {
  const change = (e) => { if (!/^\d\d:\d\d/.test(e.target.value)) { e.target.value = value; return; } onInput(e.target.value.slice(0, 5)); };
  return html`<label class="datein input" style=${style}>
    <span class="dv">${value}</span><${Icon} name="clock" size=${18} />
    <input type="time" value=${value} onChange=${change} aria-label=${`${label || ''} ${value}`.trim()} />
  </label>`;
}

/** اختيار العملة: يختفي تلقائيًا إذا كان صاحب المحل يستخدم عملة واحدة */
export function CurrencySeg({ value, onChange, small, extra = [] }) {
  const list = [...new Set([...activeCurrencies(), ...extra])];
  if (list.length < 2) return null;
  return html`<${Seg} small=${small} value=${value} onChange=${onChange} options=${list.map((c) => ({ v: c, l: html`<span style=${`color:${curColor(c)}`}>${curName(c)} ${curShort(c)}</span>` }))} />`;
}

export function Chips({ options, value, onChange }) {
  return html`<div class="chips">
    ${options.map((o) => html`<button class=${`chip ${value === o.v ? 'on' : ''}`} onClick=${() => onChange(o.v)}>${o.icon && html`<${Icon} name=${o.icon} size=${16} />`}${o.l}${o.n != null && html`<span class="n">${o.n}</span>`}</button>`)}
  </div>`;
}

export function Field({ label, hint, error, children }) {
  return html`<div class="field">${label && html`<label>${label}</label>`}${children}${error ? html`<div class="err">${error}</div>` : hint && html`<div class="hint">${hint}</div>`}</div>`;
}

/** حقل مبلغ كبير يقبل الأرقام العربية والإنجليزية */
// هل زر الكسور في لوحة مفاتيح هذا الجوال فاصلة «,»؟ (ألمانيا، تركيا، المغرب العربي…)
const DEC_COMMA = (() => { try { return new Intl.NumberFormat(navigator.language || 'en').format(1.5).includes(','); } catch (_) { return false; } })();
const decimalComma = () => DEC_COMMA || lang() === 'de' || lang() === 'tr';

export function AmountInput({ value, onInput, autoFocus, placeholder = '0', onEnter }) {
  const ref = useRef();
  useEffect(() => { if (autoFocus) setTimeout(() => ref.current && ref.current.focus(), 250); }, []);
  const display = value ? formatTyping(value) : '';
  return html`<input ref=${ref} class="amount-in" inputmode="decimal" autocomplete="off" placeholder=${placeholder}
    value=${display}
    onInput=${(e) => {
      const el = e.target;
      let raw = el.value;
      let pos = el.selectionStart ?? raw.length;
      // نص ملصوق كاملًا (12,50 أو 1.250,00): نقرر هل فاصلته عشرية قبل تنسيقه
      if (e.inputType === 'insertFromPaste' || (e.data && e.data.length > 1 && /[.,٫٬،]/.test(e.data))) { raw = normalizeSeparators(raw); pos = raw.length; }
      // فاصلة كتبها المستخدم في آخر الرقم على لوحة مفاتيح كسورها بالفاصلة: نعدّها علامة عشرية لا فاصلة آلاف
      const typed = raw.slice(-1);
      if ((typed === ',' || typed === '،') && raw.slice(0, -1) === display && !display.includes('.') && decimalComma()) raw = `${display || '0'}.`;
      const v = cleanAmountInput(raw);
      const out = v ? formatTyping(v) : '';
      onInput(v);
      el.value = out;
      // تعديل رقم في وسط المبلغ: يبقى المؤشر مكانه ولا يقفز إلى آخره
      if (pos < raw.length) {
        const left = toLatinDigits(raw.slice(0, pos)).replace(/[^0-9.]/g, '').length;
        let i = 0;
        for (let n = 0; i < out.length && n < left; i++) if (/[0-9.]/.test(out[i])) n++;
        try { el.setSelectionRange(i, i); } catch (_) { /* */ }
      }
    }}
    onKeyDown=${(e) => { if (e.key === 'Enter' && onEnter) onEnter(); }} />`;
}

function formatTyping(v) {
  const [ip, fp] = v.split('.');
  const s = (ip || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fp != null ? `${s}.${fp}` : s;
}

export function Spinner() { return html`<div class="spinner"></div>`; }

export function MenuItem({ icon, title, sub, onClick, danger, end }) {
  return html`<button class=${`menu-item ${danger ? 'danger' : ''}`} onClick=${onClick}>
    <span class="mi"><${Icon} name=${icon} size=${18} /></span>
    <span class="grow"><div class="mt">${title}</div>${sub && html`<div class="ms">${sub}</div>`}</span>
    ${end !== undefined ? end : html`<${Icon} name="chevL" size=${18} class="faint flipx" />`}
  </button>`;
}

/** تحميل كسول للقوائم الطويلة: يعرض دفعات مع التمرير */
export function useProgressive(items, step = 60) {
  const [n, setN] = useState(step);
  const ref = useRef();
  useEffect(() => { setN(step); }, [items.length]);
  useEffect(() => {
    const el = ref.current;
    if (!el || n >= items.length) return;
    const io = new IntersectionObserver((ents) => { if (ents[0].isIntersecting) setN((x) => x + step); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [n, items.length]);
  return { visible: items.slice(0, n), sentinel: n < items.length ? html`<div ref=${ref} style="height:1px"></div>` : null };
}
