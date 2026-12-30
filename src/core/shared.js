// دفتر المصاريف المشترك: مجموع مصاريف الشهر يُقسم بالتساوي على الأسماء، ودفعات الأشخاص تدخل صندوق الشهر وتُخصم من أنصبتهم.
// كل شهر مستقل بأسمائه، وما بقي لشخص أو عليه ينتقل إلى الشهر التالي. كل المبالغ بالسنت.
//
// cfg   = { months: { 'YYYY-MM': [أسماء الشهر (معرّفات)] }, lockedThrough: 'YYYY-MM' | '', cash: boolean, meName }
//         شهر بلا سجل يأخذ أسماء أقرب شهر قبله. قبل أول شهر مسجّل لا يوجد تقسيم.
// pay   = { id, m, amount, currency, kind: 'in' دفعة للصندوق | 'out' استرداد منه, month, occurredAt, note, status }
// expense.payer = معرّف الشخص الذي دفع من جيبه (غير موجود = من الصندوق)، expense.skip = أشخاص لا يُحسب عليهم هذا المصروف
// expense.personal = مصروف شخصي لصاحب الدفتر: لا يُقسم على أحد ولا يُخصم من صندوق المحل
import { computeShares } from './split.js';
import { dayKey } from './util.js';

export const BOX = 'box';
export const monthKey = (d = new Date()) => dayKey(d).slice(0, 7);
export const isMonthKey = (k) => typeof k === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
export function shiftMonth(k, n) {
  const [y, m] = k.split('-').map(Number);
  return monthKey(new Date(y, m - 1 + n, 1));
}

/** أسماء الشهر: المسجّلة له أو المنقولة من أقرب شهر قبله. null إن لم يبدأ التقسيم بعد */
export function namesOf(months, key) {
  let hit = null;
  for (const k of Object.keys(months || {})) if (k <= key && (hit === null || k > hit)) hit = k;
  return hit === null ? null : months[hit];
}

/**
 * سجل الأسماء بعد تعديل شهر: أقرب شهر لاحق فيه حركات تُثبَّت له أسماؤه السابقة حتى لا يغيّره التعديل.
 * active: مجموعة الشهور التي فيها مصاريف أو دفعات
 */
export function withNames(months, key, names, active = new Set()) {
  const old = namesOf(months, key);
  const out = { ...(months || {}), [key]: [...names] };
  if (old) {
    const nextRec = Object.keys(months).filter((k) => k > key).sort()[0] || '9999-99';
    const first = [...active].filter((k) => k > key && k < nextRec).sort()[0];
    if (first) out[first] = [...old];
  }
  return out;
}

export const isLocked = (cfg, key) => !!(cfg && cfg.lockedThrough && key <= cfg.lockedThrough);

/** من يُحسب عليهم المصروف: أسماء الشهر ما عدا المستثنين منه */
export function sharersOf(e, names) {
  if (!e.skip || !e.skip.length) return names;
  const r = names.filter((n) => !e.skip.includes(n));
  return r.length ? r : names;
}

const emptyRow = () => ({ open: 0, share: 0, in: 0, out: 0, pocket: 0, net: 0 });

/**
 * حساب كل الشهور من أول شهر فيه تقسيم حتى until.
 * يعيد Map: key → { key, names, cur: { [عملة]: { total, equal, each, boxOpen, boxIn, boxOut, boxSpent, box, rows } } }
 * net موجب = له، سالب = عليه. ومجموع أرصدة الأشخاص يساوي الموجود في الصندوق دائمًا.
 */
export function sharedBook({ expenses, pays, cfg, until }) {
  const out = new Map();
  const months = (cfg && cfg.months) || {};
  const start = Object.keys(months).sort()[0];
  if (!start) return out;
  const byM = new Map();
  const bucket = (k) => { if (!byM.has(k)) byM.set(k, { e: [], p: [] }); return byM.get(k); };
  let last = until && until > start ? until : start;
  for (const e of expenses) {
    if (e.status !== 'active' || e.split || e.personal) continue; // المصروف الشخصي خارج دفتر المحل وتقسيمه
    const k = monthKey(new Date(e.occurredAt));
    if (k < start) continue;
    bucket(k).e.push(e);
    if (k > last) last = k;
  }
  for (const p of pays) {
    if (p.status === 'void' || p.month < start) continue;
    bucket(p.month).p.push(p);
    if (p.month > last) last = p.month;
  }
  let carry = {}; // { عملة: { box, m: { شخص: رصيد } } }
  for (let k = start, guard = 0; k <= last && guard < 2400; k = shiftMonth(k, 1), guard++) {
    const names = namesOf(months, k) || [];
    const cur = {};
    const C = (c) => (cur[c] = cur[c] || { total: 0, equal: true, each: 0, boxOpen: 0, boxIn: 0, boxOut: 0, boxSpent: 0, box: 0, rows: {} });
    const R = (c, m) => { const x = C(c); return (x.rows[m] = x.rows[m] || emptyRow()); };
    for (const [c, v] of Object.entries(carry)) {
      if (!v.box && !Object.values(v.m).some(Boolean)) continue;
      C(c).boxOpen = v.box;
      for (const [m, n] of Object.entries(v.m)) if (n) R(c, m).open = n;
    }
    const b = byM.get(k);
    if (b) {
      if (names.length) {
        const groups = {}; // عملة|المشاركون → مجموع
        for (const e of b.e) {
          const x = C(e.currency);
          x.total += e.amount;
          if (e.payer) R(e.currency, e.payer).pocket += e.amount; else x.boxSpent += e.amount;
          const who = sharersOf(e, names);
          if (who.length !== names.length) x.equal = false;
          const g = `${e.currency}|${who.join(',')}`;
          (groups[g] = groups[g] || { c: e.currency, who, sum: 0 }).sum += e.amount;
        }
        for (const g of Object.values(groups)) {
          for (const s of computeShares(g.sum, 'equal', g.who.map((m) => ({ m }))).shares) R(g.c, s.m).share += s.share;
        }
      }
      for (const p of b.p) {
        const x = C(p.currency);
        if (p.kind === 'out') { x.boxOut += p.amount; R(p.currency, p.m).out += p.amount; } else { x.boxIn += p.amount; R(p.currency, p.m).in += p.amount; }
      }
    }
    const next = {};
    for (const [c, x] of Object.entries(cur)) {
      for (const m of names) R(c, m);
      x.box = x.boxOpen + x.boxIn - x.boxOut - x.boxSpent;
      x.each = names.length ? Math.ceil(x.total / names.length) : 0;
      next[c] = { box: x.box, m: {} };
      for (const [m, r] of Object.entries(x.rows)) { r.net = r.open + r.in + r.pocket - r.out - r.share; next[c].m[m] = r.net; }
    }
    out.set(k, { key: k, names, cur });
    carry = next;
  }
  return out;
}

/** أصحاب الأسطر في شهر: أسماؤه بترتيبها، ثم من بقي له أو عليه رصيد وليس فيه */
export function rowPeople(month) {
  if (!month) return [];
  const extra = new Set();
  for (const x of Object.values(month.cur)) {
    for (const [m, r] of Object.entries(x.rows)) if (!month.names.includes(m) && (r.open || r.in || r.out || r.pocket || r.net)) extra.add(m);
  }
  return [...month.names, ...extra];
}
