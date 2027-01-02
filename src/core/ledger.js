// منطق الدفتر: الأرصدة، توزيع التسديدات، التسويات، الكشوف
// كل الدوال هنا نقية (لا تلمس التخزين) ويمكن اختبارها مباشرة.

import { activeCurrencies } from './money.js';
import { dayKey, addDays, addMonths, daysBetween } from './util.js';

/**
 * أنواع الحركات. الرصيد يُحسب من وجهة نظر صاحب المحل:
 *  موجب = "لك" (للمحل على الشخص)، سالب = "عليك" (للشخص على المحل)
 */
export const TX = {
  debt_me: { sign: 1, debt: true },
  debt_on: { sign: -1, debt: true },
  received: { sign: -1, payment: true },
  paid: { sign: 1, payment: true },
  // بيع نقدي (للعميل) وشراء نقدي (من المورد): يُحسبان في سحب الشخص ولا يغيّران رصيده
  cash_me: { cash: true, of: 'debt_me' },
  cash_on: { cash: true, of: 'debt_on' },
  opening: { debt: true },
  settle: {},
};

export const USER_TYPES = ['debt_me', 'debt_on', 'received', 'paid'];
export const CASH_TYPES = ['cash_me', 'cash_on'];
/** هل الحركة بيع أو شراء نقدي؟ */
export const isCashType = (type) => !!TX[type]?.cash;
/** نوع الدين المقابل للنقدي (cash_me → debt_me) */
export const debtTypeOf = (type) => TX[type]?.of || type;
/** نوع النقدي المقابل للدين (debt_me → cash_me) */
export const cashTypeOf = (type) => (type === 'debt_me' ? 'cash_me' : type === 'debt_on' ? 'cash_on' : type);

/** الأثر المالي الموقّع لحركة جديدة */
export function effectFor(type, amount, opts = {}) {
  if (type === 'opening') return opts.direction === 'on' ? -amount : amount;
  if (type === 'settle') {
    // التسوية تقرّب الرصيد من الصفر: إذا كان الرصيد لك تنقصه، وإذا كان عليك تزيده
    return (opts.balance || 0) > 0 ? -amount : amount;
  }
  const d = TX[type];
  if (d && d.cash) return 0; // النقدي لا يغيّر الرصيد
  if (!d || !d.sign) throw new Error('نوع حركة غير معروف');
  return d.sign * amount;
}

export const isActive = (t) => t && t.status !== 'void' && t.status !== 'deleted';

export function sortKey(t) {
  return `${t.occurredAt}|${t.createdAt}|${String(t.ref || 0).padStart(9, '0')}`;
}

export function byChrono(a, b) {
  const ka = sortKey(a);
  const kb = sortKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

export function emptyBal() {
  const b = {};
  for (const c of activeCurrencies()) b[c] = 0;
  return b;
}

/** كل العملات المستخدمة: المفعّلة + أي عملة لها حركات */
export function currenciesOf(txs) {
  const set = new Set(activeCurrencies());
  for (const t of txs) set.add(t.currency);
  return [...set];
}

/** رصيد شخص من حركاته (لكل عملة على حدة) */
export function balanceOf(txs) {
  const b = emptyBal();
  for (const t of txs) if (isActive(t)) b[t.currency] = (b[t.currency] || 0) + t.effect;
  return b;
}

/** حالة الرصيد للعرض */
export function side(cents) {
  if (cents > 0) return 'me';
  if (cents < 0) return 'on';
  return 'zero';
}

/**
 * توزيع التسديدات على الديون (الأقدم استحقاقًا أولًا) لعملة واحدة.
 * الحركات الموجبة تقابل السالبة. التسديد الموجّه لدين محدد يُطبّق عليه أولًا.
 * يعيد خريطة: id => { original, remaining, matched: [{id, amount}] }
 */
export function allocate(list) {
  const items = new Map();
  const P = [];
  const N = [];
  for (const t of list) {
    if (!isActive(t) || !t.effect) continue;
    const amt = Math.abs(t.effect);
    const it = {
      t,
      original: amt,
      remaining: amt,
      matched: [],
      key: `${t.dueDate || dayKey(new Date(t.occurredAt))}|${sortKey(t)}`,
    };
    items.set(t.id, it);
    (t.effect > 0 ? P : N).push(it);
  }
  const match = (a, b) => {
    const m = Math.min(a.remaining, b.remaining);
    if (m <= 0) return;
    a.remaining -= m;
    b.remaining -= m;
    a.matched.push({ id: b.t.id, amount: m });
    b.matched.push({ id: a.t.id, amount: m });
  };
  // 1) التسديدات الموجهة لدين محدد
  for (const it of items.values()) {
    const tid = it.t.targetId;
    if (!tid) continue;
    const target = items.get(tid);
    if (target && Math.sign(target.t.effect) !== Math.sign(it.t.effect)) match(it, target);
  }
  // 2) الباقي بالترتيب: الأقدم استحقاقًا أولًا
  const cmp = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  P.sort(cmp);
  N.sort(cmp);
  let i = 0;
  let j = 0;
  while (i < P.length && j < N.length) {
    if (P[i].remaining === 0) { i++; continue; }
    if (N[j].remaining === 0) { j++; continue; }
    match(P[i], N[j]);
  }
  return items;
}

/** حالة الدين: unpaid | partial | paid */
export function debtStatus(it) {
  if (!it) return 'paid';
  if (it.remaining === 0) return 'paid';
  if (it.remaining === it.original) return 'unpaid';
  return 'partial';
}

// ---------- مدة السداد والدفعات ----------
export const TERM_MONTHS = { '1m': 1, '3m': 3, '6m': 6 };

/** تاريخ الاستحقاق حسب مدة السداد. term: {kind:'1m'|'3m'|'6m'|'custom', days} */
export function termDue(term, startKey, i = 1, n = 1) {
  if (!term || term.kind === 'none') return n > 1 ? addMonths(startKey, i) : null;
  if (term.kind === 'custom') return addDays(startKey, Math.round((term.days * i) / n));
  const M = TERM_MONTHS[term.kind];
  if (!M) return null;
  if ((M * i) % n === 0) return addMonths(startKey, (M * i) / n);
  const total = daysBetween(startKey, addMonths(startKey, M));
  return addDays(startKey, Math.round((total * i) / n));
}

/** جدول الدفعات: n دفعات متساوية (الباقي من السنتات على الأخيرة) */
export function buildSchedule(amount, n, term, startKey) {
  const cnt = Math.max(1, Math.min(60, Math.round(n || 1)));
  const part = Math.floor(amount / cnt);
  const out = [];
  for (let i = 1; i <= cnt; i++) out.push({ due: termDue(term, startKey, i, cnt), amount: i === cnt ? amount - part * (cnt - 1) : part });
  return out;
}

/** جدول الحركة: الدفعات المحفوظة، أو استحقاق واحد */
export function scheduleOf(t) {
  if (Array.isArray(t.installments) && t.installments.length) return t.installments;
  if (t.dueDate) return [{ due: t.dueDate, amount: Math.abs(t.effect || t.amount) }];
  return [];
}

/** حالة كل دفعة بعد خصم ما سُدّد من الفاتورة (الأقدم أولًا) */
export function installmentsStatus(t, paid, today = dayKey()) {
  let left = paid;
  return scheduleOf(t).map((x, i) => {
    const p = Math.min(x.amount, Math.max(0, left));
    left -= p;
    const remaining = x.amount - p;
    return { i: i + 1, due: x.due, amount: x.amount, paid: p, remaining, overdue: remaining > 0 && !!x.due && x.due < today, dueToday: remaining > 0 && x.due === today };
  });
}

/** تحليل كامل لحركات شخص: الأرصدة، التوزيع لكل عملة، الديون المفتوحة والمتأخرة */
export function analyzeContact(txs, today = dayKey()) {
  const active = txs.filter(isActive);
  const bal = balanceOf(active);
  const alloc = {};
  const open = [];
  for (const c of currenciesOf(active)) {
    const list = active.filter((t) => t.currency === c);
    const map = allocate(list);
    alloc[c] = map;
    for (const it of map.values()) {
      if (!TX[it.t.type]?.debt || it.remaining === 0) continue;
      const inst = installmentsStatus(it.t, it.original - it.remaining, today);
      const next = inst.find((x) => x.remaining > 0 && x.due) || null;
      const overdueAmount = inst.reduce((s2, x) => s2 + (x.overdue ? x.remaining : 0), 0);
      open.push({
        t: it.t,
        currency: c,
        original: it.original,
        remaining: it.remaining,
        status: debtStatus(it),
        direction: it.t.effect > 0 ? 'me' : 'on',
        installments: inst,
        nextDue: next ? next.due : null,
        // المبلغ المستحق حتى أقرب موعد: المتأخر + دفعة الموعد القادم
        dueAmount: next ? inst.filter((x) => x.remaining > 0 && x.due && x.due <= next.due).reduce((s2, x) => s2 + x.remaining, 0) : 0,
        overdueAmount,
        overdue: overdueAmount > 0,
        dueToday: inst.some((x) => x.dueToday),
      });
    }
  }
  let last = null;
  for (const t of active) if (!last || byChrono(t, last) > 0) last = t;
  return { bal, alloc, open, last, count: active.length };
}

/**
 * سحب الشخص في مدة، لكل عملة: me = ما اشتراه منك، on = ما اشتريته منه.
 * النقدي = البيع النقدي + ما دُفع نقدًا عند الشراء بالدين. الآجل = ما سُجّل دينًا. المسدَّد = دفعات المدة.
 * inPeriod: دالة تحدد حركات المدة (بدونها: كل الحركات). الرصيد الافتتاحي والتسويات ليست سحبًا.
 */
export function drawOf(txs, inPeriod = null) {
  const out = {};
  const side = () => ({ cash: 0, credit: 0, total: 0, paid: 0, count: 0 });
  for (const t of txs) {
    if (!isActive(t) || (inPeriod && !inPeriod(t))) continue;
    const s = out[t.currency] || (out[t.currency] = { me: side(), on: side() });
    const d = s[t.type === 'debt_me' || t.type === 'cash_me' || t.type === 'received' ? 'me' : 'on'];
    if (t.type === 'debt_me' || t.type === 'debt_on') { d.credit += t.amount; d.cash += t.paidNow || 0; d.count++; }
    else if (t.type === 'cash_me' || t.type === 'cash_on') { d.cash += t.amount; d.count++; }
    else if (t.type === 'received' || t.type === 'paid') d.paid += t.amount;
  }
  for (const s of Object.values(out)) for (const d of [s.me, s.on]) d.total = d.cash + d.credit;
  return out;
}

/** إجماليات المحل: مجموع ما لك ومجموع ما عليك دون مقاصة بين الأشخاص */
export function totals(balancesByContact) {
  const res = { me: emptyBal(), on: emptyBal(), countMe: emptyBal(), countOn: emptyBal() };
  for (const b of balancesByContact) {
    for (const c of Object.keys(b)) {
      const v = b[c] || 0;
      if (!(c in res.me)) { res.me[c] = 0; res.on[c] = 0; res.countMe[c] = 0; res.countOn[c] = 0; }
      if (v > 0) { res.me[c] += v; res.countMe[c]++; }
      else if (v < 0) { res.on[c] += -v; res.countOn[c]++; }
    }
  }
  return res;
}

/**
 * هل أدّت الحركة إلى تصفير الحساب؟
 * يعيد { currencies, full } أو null. full = كل العملات أصبحت صفرًا.
 */
export function detectClosure(prev, next) {
  const keys = [...new Set([...Object.keys(prev), ...Object.keys(next)])];
  const zeroed = keys.filter((c) => (prev[c] || 0) !== 0 && (next[c] || 0) === 0);
  if (!zeroed.length) return null;
  const full = keys.every((c) => (next[c] || 0) === 0);
  return { currencies: full ? keys.filter((c) => prev[c] !== undefined || next[c] !== undefined) : zeroed, full };
}

/** آخر تسوية مناسبة: عند عرض كل العملات نحتاج تصفيرًا كاملًا */
export function lastClosure(closures, currency) {
  const list = closures
    .filter((c) => (currency === 'all' ? c.full : c.full || c.currencies.includes(currency)))
    .sort((a, b) => (a.afterKey < b.afterKey ? -1 : a.afterKey > b.afterKey ? 1 : 0));
  return list[list.length - 1] || null;
}

/**
 * تحديد حدود الفترة
 * period: {kind:'all'} | {kind:'month', y, m} | {kind:'range', from, to} | {kind:'closure'}
 */
export function resolvePeriod(period, closures = [], currency = 'all') {
  const p = period || { kind: 'all' };
  if (p.kind === 'month') {
    const start = new Date(p.y, p.m, 1, 0, 0, 0, 0).toISOString();
    const end = new Date(p.y, p.m + 1, 0, 23, 59, 59, 999).toISOString();
    return { kind: 'month', start, end, inPeriod: (t) => t.occurredAt >= start && t.occurredAt <= end, before: (t) => t.occurredAt < start };
  }
  if (p.kind === 'range') {
    const [fy, fm, fd] = p.from.split('-').map(Number);
    const [ty, tm, td] = p.to.split('-').map(Number);
    const start = new Date(fy, fm - 1, fd, 0, 0, 0, 0).toISOString();
    const end = new Date(ty, tm - 1, td, 23, 59, 59, 999).toISOString();
    return { kind: 'range', start, end, inPeriod: (t) => t.occurredAt >= start && t.occurredAt <= end, before: (t) => t.occurredAt < start };
  }
  if (p.kind === 'closure') {
    const cl = lastClosure(closures, currency);
    if (!cl) {
      return { kind: 'all', noClosure: true, inPeriod: () => true, before: () => false };
    }
    return {
      kind: 'closure',
      closure: cl,
      inPeriod: (t) => sortKey(t) > cl.afterKey,
      before: (t) => sortKey(t) <= cl.afterKey,
    };
  }
  return { kind: 'all', inPeriod: () => true, before: () => false };
}

/**
 * كشف حساب لشخص
 * يعيد لكل عملة: رصيد بداية الفترة، الحركات مع الرصيد الجاري، رصيد نهاية الفترة
 * الفلاتر (filter) تخفي أسطرًا من العرض فقط ولا تغيّر الأرصدة.
 */
export function buildStatement(txs, opts = {}) {
  const { period, closures = [], currency = 'all', filter = null, includeVoid = false, hideCash = false } = opts;
  const rp = resolvePeriod(period, closures, currency);
  const sorted = [...txs].sort(byChrono);
  const currencies = currency === 'all' ? currenciesOf(sorted) : [currency];
  const out = { period: rp, sections: [], current: balanceOf(sorted), filtered: !!filter };
  for (const c of currencies) {
    let opening = 0;
    const rows = [];
    let running = 0;
    let plus = 0;
    let minus = 0;
    let discount = 0;
    for (const t of sorted) {
      if (t.currency !== c) continue;
      const act = isActive(t);
      if (rp.before(t)) { if (act) opening += t.effect; continue; }
      if (!rp.inPeriod(t)) continue;
      if (act) {
        running += t.effect;
        if (t.effect > 0) plus += t.effect; else minus += -t.effect;
        if (t.type === 'settle' && t.settleKind === 'discount') discount += t.effect;
      }
      if (!act && !includeVoid) continue;
      if (hideCash && isCashType(t.type)) continue; // البيع النقدي لا يغيّر الرصيد، فإخفاؤه لا يجعل الكشف ناقصًا
      rows.push({ t, effect: act ? t.effect : 0, running: opening + running, void: !act });
    }
    const closing = opening + running;
    const visible = filter ? rows.filter((r) => filter(r.t)) : rows;
    const draw = drawOf(sorted.filter((t) => t.currency === c), rp.inPeriod)[c] || null;
    out.sections.push({ currency: c, opening, closing, plus, minus, discount, rows: visible, totalRows: rows.length, current: out.current[c], draw });
  }
  return out;
}

/** هل للقسم أي محتوى يستحق العرض؟ */
export function sectionHasContent(s) {
  return s.rows.length > 0 || s.opening !== 0 || s.closing !== 0 || s.current !== 0;
}
