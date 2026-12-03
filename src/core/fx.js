// حسابات الصرف الذكي: الحاسبة بثلاثة حقول، العمولة والتقريب، وأرباح الصرف بمتوسط التكلفة.
// كل المبالغ أعداد صحيحة بالسنت، والأسعار نصوص تُحسب بدقة 6 منازل (BigInt).

import { parseRate, convert, rateBase, CUR } from './money.js';

const SCALE = 1000000n;

function roundDiv(a, b) {
  const neg = (a < 0n) !== (b < 0n);
  const aa = a < 0n ? -a : a;
  const bb = b < 0n ? -b : b;
  let q = aa / bb;
  if ((aa % bb) * 2n >= bb) q += 1n;
  return neg ? -q : q;
}

/** نص السعر من قيمة مضروبة في 10^6 */
export function rateText(scaled) {
  if (scaled <= 0n) return '';
  const ip = scaled / SCALE;
  const fp = String(scaled % SCALE).padStart(6, '0').replace(/0+$/, '');
  return fp ? `${ip}.${fp}` : String(ip);
}

/** السعر المستنتج من مبلغين: 1 [الأقوى] = ؟ [الأخرى] */
export function rateFromAmounts(amount, from, result, to) {
  if (!(amount > 0) || !(result > 0) || from === to) return '';
  const a = BigInt(amount);
  const r = BigInt(result);
  const scaled = rateBase(from, to) === from ? roundDiv(r * SCALE, a) : roundDiv(a * SCALE, r);
  return rateText(scaled);
}

/** تقريب مبلغ لأقرب خطوة (بالسنت) */
export function roundStep(cents, step) {
  if (!step || step <= 1) return cents;
  return Math.round(cents / step) * step;
}

export const ROUND_STEPS = [0, 5, 10, 25, 50, 100, 500, 1000, 5000, 10000];

/** نسبة العمولة كنص (حتى منزلتين) إلى نقاط أساس (1% = 100) */
export function parsePct(text) {
  const t = String(text ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٫,]/g, '.').trim();
  if (!t) return { ok: true, bp: 0 };
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return { ok: false, error: 'أدخل نسبة عمولة صحيحة' };
  const [i, f = ''] = t.split('.');
  return { ok: true, bp: Number(i) * 100 + Number((f + '00').slice(0, 2)) };
}

/** العمولة (بعملة الناتج) على المبلغ الإجمالي */
export function feeOn(gross, fee) {
  if (!fee) return 0;
  if (fee.mode === 'pct') return Math.round((gross * (fee.bp || 0)) / 10000);
  return fee.cents || 0;
}

/** المبلغ الإجمالي قبل العمولة من الصافي */
export function grossFromNet(net, fee) {
  if (!fee) return net;
  if (fee.mode === 'pct') return Math.round((net * 10000) / (10000 + (fee.bp || 0)));
  return net - (fee.cents || 0);
}

/**
 * حاسبة الصرف: تُعطى قيمتان من (amount, rate, result) ويُحسب الثالث.
 * العمولة لصالحك وتُضاف إلى ما تستلمه، والتقريب يُطبَّق على الناتج فقط.
 * يعيد { amount, rate, result, gross, fee, error }
 */
export function solveExchange({ derive, amount, rate, result, from, to, fee = null, step = 0 }) {
  const out = { amount, rate, result, gross: 0, fee: 0, error: '' };
  try {
    if (derive === 'result') {
      if (!(amount > 0) || !rate) return out;
      const r = parseRate(rate);
      if (!r.ok) return { ...out, error: r.error };
      const gross = convert(amount, from, to, r.text);
      const f = feeOn(gross, fee);
      const net = roundStep(gross + f, step);
      return { ...out, rate: r.text, result: net, gross, fee: net - gross };
    }
    if (derive === 'rate') {
      if (!(amount > 0) || !(result > 0)) return out;
      const gross = grossFromNet(result, fee);
      if (gross <= 0) return { ...out, error: 'العمولة أكبر من الناتج' };
      return { ...out, rate: rateFromAmounts(amount, from, gross, to), gross, fee: result - gross };
    }
    if (derive === 'amount') {
      if (!(result > 0) || !rate) return out;
      const r = parseRate(rate);
      if (!r.ok) return { ...out, error: r.error };
      const gross = grossFromNet(result, fee);
      if (gross <= 0) return { ...out, error: 'العمولة أكبر من الناتج' };
      return { ...out, rate: r.text, amount: convert(gross, to, from, r.text), gross, fee: result - gross };
    }
  } catch (e) {
    return { ...out, error: e.message };
  }
  return out;
}

/** مقارنة سعر بسعر مرجعي: النسبة المئوية للفرق، وهل يبدو مكتوبًا معكوسًا */
export function rateCheck(rate, ref, limitPct = 10) {
  const a = parseRate(rate || '');
  const b = parseRate(ref || '');
  if (!a.ok || !b.ok) return { ok: true };
  const x = Number(a.scaled) / 1e6;
  const y = Number(b.scaled) / 1e6;
  const diff = Math.abs(x / y - 1) * 100;
  if (diff <= limitPct) return { ok: true, diff };
  const inv = 1 / x;
  const inverted = Math.abs(inv / y - 1) * 100 <= limitPct;
  return { ok: false, diff: Math.round(diff), inverted, invRate: inverted ? rateText(BigInt(Math.round(inv * 1e6))) : '' };
}

/**
 * أرباح الصرف بطريقة متوسط التكلفة مقيّمة بالعملة الوطنية.
 * from = ما يخرج من صندوقك، to = ما يدخل إليه.
 * opening: { USD: { qty, rate } } رصيد افتتاحي اختياري لكل عملة أجنبية.
 * يعيد { byId: {id: {pnl, unmatched}}, holdings: {cur: {qty, cost}} }
 */
export function fxLedger(exchanges, national, opening = {}) {
  const H = {};
  const hold = (c) => (H[c] = H[c] || { qty: 0, cost: 0 });
  for (const [c, o] of Object.entries(opening || {})) {
    if (c === national || !CUR[c] || !(o?.qty > 0)) continue;
    let cost = 0;
    try { cost = o.rate ? convert(o.qty, c, national, o.rate) : 0; } catch (_) { cost = 0; }
    H[c] = { qty: o.qty, cost };
  }
  const list = [...exchanges].filter((x) => x.status !== 'deleted')
    .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : (a.createdAt < b.createdAt ? -1 : 1)));
  const byId = {};
  for (const x of list) {
    let pnl = 0;
    let unmatched = false;
    // تكلفة ما خرج (بالعملة الوطنية)
    let costOut;
    if (x.from === national) costOut = x.amount;
    else {
      const h = hold(x.from);
      if (h.qty >= x.amount && h.qty > 0) {
        costOut = Math.round((h.cost * x.amount) / h.qty);
        h.cost -= costOut; h.qty -= x.amount;
      } else {
        // الكمية غير كافية: الجزء المغطى بمتوسط التكلفة، والزائد بسعر هذه العملية نفسها (بلا ربح)
        unmatched = true;
        const covered = Math.max(0, h.qty);
        const valueAtRate = x.to === national ? x.result : null;
        const excess = x.amount - covered;
        let excessCost = 0;
        if (valueAtRate != null) excessCost = Math.round((valueAtRate * excess) / x.amount);
        else { try { excessCost = x.rateNat ? convert(excess, x.from, national, x.rateNat) : 0; } catch (_) { excessCost = 0; } }
        costOut = h.cost + excessCost;
        h.qty = 0; h.cost = 0;
      }
    }
    if (x.to === national) pnl = x.result - costOut;
    else { const h = hold(x.to); h.qty += x.result; h.cost += costOut; }
    byId[x.id] = { pnl, unmatched };
  }
  for (const c of Object.keys(H)) if (H[c].qty <= 0 && H[c].cost <= 0) delete H[c];
  return { byId, holdings: H };
}

/** متوسط تكلفة وحدة عملة أجنبية بالعملة الوطنية كنص سعر */
export function avgRate(h, cur, national) {
  if (!h || !(h.qty > 0) || !(h.cost > 0)) return '';
  return rateFromAmounts(h.qty, cur, h.cost, national) || '';
}
