// المصاريف المشتركة: تقسيم المصروف بين عدة أشخاص وحساب حصة كل شخص وما دفعه والمتبقي.
// «أنا» (صاحب الدفتر) له المعرّف الثابت 'me'. كل المبالغ بالسنت.

export const ME = 'me';

/**
 * حصص كل مشارك. mode: equal | amount | percent
 * parts: [{ m, value }] — value نص المبلغ بالسنت (amount) أو نقاط أساس للنسبة (percent: 100% = 10000)
 * يعيد { ok, shares: [{m, share}], error }
 */
export function computeShares(amount, mode, parts) {
  const list = (parts || []).filter((p) => p && p.m);
  if (!list.length) return { ok: false, error: 'اختر شخصًا واحدًا على الأقل' };
  if (new Set(list.map((p) => p.m)).size !== list.length) return { ok: false, error: 'مشارك مكرر' };
  if (!(amount > 0)) return { ok: false, error: 'أدخل مبلغًا أكبر من صفر' };
  if (mode === 'amount') {
    const total = list.reduce((s, p) => s + (p.value || 0), 0);
    if (list.some((p) => !Number.isSafeInteger(p.value) || p.value < 0)) return { ok: false, error: 'أدخل مبالغ صحيحة' };
    if (total !== amount) return { ok: false, error: 'مجموع المبالغ لا يساوي المصروف', diff: amount - total };
    return { ok: true, shares: list.map((p) => ({ m: p.m, share: p.value })) };
  }
  if (mode === 'percent') {
    const total = list.reduce((s, p) => s + (p.value || 0), 0);
    if (list.some((p) => !Number.isSafeInteger(p.value) || p.value < 0)) return { ok: false, error: 'أدخل نسبًا صحيحة' };
    if (total !== 10000) return { ok: false, error: 'مجموع النسب لا يساوي 100%', diff: 10000 - total };
    const shares = list.map((p) => ({ m: p.m, share: Math.floor((amount * p.value) / 10000) }));
    let left = amount - shares.reduce((s, x) => s + x.share, 0);
    // توزيع السنتات الباقية على أصحاب النسب الأكبر
    const order = shares.map((x, i) => i).sort((a, b) => list[b].value - list[a].value);
    for (let k = 0; left > 0; k = (k + 1) % order.length) { shares[order[k]].share += 1; left -= 1; }
    return { ok: true, shares };
  }
  const n = list.length;
  const part = Math.floor(amount / n);
  let left = amount - part * n;
  return { ok: true, shares: list.map((p) => { const extra = left > 0 ? 1 : 0; left -= extra; return { m: p.m, share: part + extra }; }) };
}

/**
 * أرصدة الأشخاص لكل عملة.
 * net موجب = مستحق له، سالب = متبقٍ عليه.
 */
export function memberBalances(expenses, settles = []) {
  const B = {};
  const row = (m, c) => {
    B[m] = B[m] || {};
    return (B[m][c] = B[m][c] || { paid: 0, share: 0, sent: 0, received: 0, net: 0, count: 0 });
  };
  for (const e of expenses) {
    if (e.status !== 'active' || !e.split) continue;
    row(e.split.payer, e.currency).paid += e.amount;
    for (const p of e.split.shares) { const r = row(p.m, e.currency); r.share += p.share; r.count += 1; }
  }
  for (const s of settles) {
    if (s.status === 'void') continue;
    row(s.from, s.currency).sent += s.amount;
    row(s.to, s.currency).received += s.amount;
  }
  for (const m of Object.keys(B)) for (const c of Object.keys(B[m])) { const r = B[m][c]; r.net = r.paid - r.share + r.sent - r.received; }
  return B;
}

/** اقتراح أقل عدد من التحويلات لتصفير الأرصدة في عملة واحدة */
export function settleSuggestions(balances, currency) {
  const debt = [];
  const cred = [];
  for (const [m, byCur] of Object.entries(balances)) {
    const n = byCur[currency]?.net || 0;
    if (n < 0) debt.push({ m, v: -n });
    else if (n > 0) cred.push({ m, v: n });
  }
  debt.sort((a, b) => b.v - a.v);
  cred.sort((a, b) => b.v - a.v);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < debt.length && j < cred.length) {
    const x = Math.min(debt[i].v, cred[j].v);
    if (x > 0) out.push({ from: debt[i].m, to: cred[j].m, amount: x, currency });
    debt[i].v -= x; cred[j].v -= x;
    if (!debt[i].v) i++;
    if (!cred[j].v) j++;
  }
  return out;
}
