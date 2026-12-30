// فحص محاسبي لقسم المصاريف: مئات الدفاتر العشوائية تُحسب بالمحرّك، ثم تُراجع نتائجه بحساب مستقل بسيط (جمع وطرح مباشر).
// ما يُفحص في كل شهر ولكل عملة:
//   1) مجموع أنصبة الأشخاص = مجموع مصاريف الشهر بالضبط (لا يضيع سنت ولا يزيد)
//   2) الأنصبة متساوية حين يشترك الجميع في كل المصاريف (الفرق لا يتجاوز سنتًا واحدًا)
//   3) مجموع ما للأشخاص وما عليهم = الموجود في الصندوق
//   4) الصندوق = كل ما دُفع له − كل ما أُخذ منه − كل ما صُرف منه، محسوبًا من البداية
//   5) رصيد كل شخص = ما دفعه للصندوق + ما دفعه من جيبه − ما أخذه − أنصبته، محسوبًا من البداية (الترحيل سليم)
//   6) المصروف الملغى والمصروف الشخصي لا يدخلان في شيء، وترتيب الإدخال لا يغيّر النتيجة
import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedBook, shiftMonth, monthKey } from '../src/core/shared.js';

// مولّد أرقام عشوائية ثابت البذرة، فتتكرر الحالات نفسها في كل تشغيل
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function scenario(seed) {
  const r = rng(seed);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const pick = (arr) => arr[int(0, arr.length - 1)];
  const people = ['me', 'a', 'b', 'c', 'd', 'e'].slice(0, int(2, 6));
  const curs = r() < 0.3 ? ['SAR', 'USD'] : ['SAR'];
  const start = '2026-09';
  const nMonths = int(1, 4);
  const months = { [start]: [...people] };
  // أحيانًا يتغير الأشخاص في شهر لاحق
  if (nMonths > 2 && r() < 0.4) months[shiftMonth(start, 2)] = people.slice(0, Math.max(2, people.length - 1));
  const expenses = [];
  const pays = [];
  let id = 0;
  for (let i = 0; i < nMonths; i++) {
    const k = shiftMonth(start, i);
    const names = Object.keys(months).filter((x) => x <= k).sort().pop();
    const here = months[names];
    for (let j = int(0, 12); j > 0; j--) {
      const e = { id: `e${++id}`, status: r() < 0.1 ? 'void' : 'active', currency: pick(curs), amount: int(1, 500000), occurredAt: new Date(`${k}-${String(int(1, 28)).padStart(2, '0')}T12:00:00`).toISOString() };
      if (r() < 0.25) e.payer = pick(here);
      if (r() < 0.2) e.skip = here.filter(() => r() < 0.3);
      if (r() < 0.15) { e.personal = true; delete e.payer; delete e.skip; } // مصروف شخصي: يجب ألا يدخل في أي حساب
      expenses.push(e);
    }
    for (let j = int(0, 6); j > 0; j--) pays.push({ id: `p${++id}`, status: r() < 0.1 ? 'void' : 'active', currency: pick(curs), kind: r() < 0.15 ? 'out' : 'in', month: k, m: pick(here), amount: int(1, 300000), occurredAt: new Date(`${k}-05T12:00:00`).toISOString() });
  }
  return { cfg: { months }, expenses, pays, until: shiftMonth(start, nMonths - 1), allSkipFree: expenses.every((e) => e.personal || !e.skip || !e.skip.length) };
}

test('فحص محاسبي: 600 دفتر عشوائي تطابق الحساب المستقل', () => {
  let months = 0;
  let rows = 0;
  for (let seed = 1; seed <= 600; seed++) {
    const sc = scenario(seed);
    const book = sharedBook(sc);
    // الحساب المستقل: جمع مباشر تراكمي
    const box = {};
    const net = {};
    const N = (c, m) => ((net[c] = net[c] || {})[m] = net[c][m] || 0);
    for (const mo of book.values()) {
      months++;
      const exp = sc.expenses.filter((e) => e.status === 'active' && !e.personal && monthKey(new Date(e.occurredAt)) === mo.key);
      const pay = sc.pays.filter((p) => p.status !== 'void' && p.month === mo.key);
      for (const c of new Set([...exp.map((e) => e.currency), ...pay.map((p) => p.currency), ...Object.keys(mo.cur)])) {
        const x = mo.cur[c];
        assert.ok(x, `seed ${seed}: عملة ${c} ناقصة في ${mo.key}`);
        const ce = exp.filter((e) => e.currency === c);
        const total = ce.reduce((s, e) => s + e.amount, 0);
        const shares = Object.values(x.rows).reduce((s, r) => s + r.share, 0);
        assert.equal(x.total, total, `seed ${seed} ${mo.key} ${c}: مجموع المصاريف`);
        assert.equal(shares, total, `seed ${seed} ${mo.key} ${c}: مجموع الأنصبة ≠ مجموع المصاريف`);
        if (sc.allSkipFree && total) {
          const s = mo.names.map((m) => x.rows[m].share);
          assert.ok(Math.max(...s) - Math.min(...s) <= 1, `seed ${seed} ${mo.key} ${c}: الأنصبة غير متساوية`);
        }
        box[c] = (box[c] || 0) + pay.filter((p) => p.currency === c).reduce((s, p) => s + (p.kind === 'out' ? -p.amount : p.amount), 0) - ce.filter((e) => !e.payer).reduce((s, e) => s + e.amount, 0);
        assert.equal(x.box, box[c], `seed ${seed} ${mo.key} ${c}: رصيد الصندوق`);
        for (const p of pay.filter((q) => q.currency === c)) { N(c, p.m); net[c][p.m] += p.kind === 'out' ? -p.amount : p.amount; }
        for (const e of ce) if (e.payer) { N(c, e.payer); net[c][e.payer] += e.amount; }
        for (const [m, r] of Object.entries(x.rows)) { N(c, m); net[c][m] -= r.share; rows++; assert.equal(r.net, net[c][m], `seed ${seed} ${mo.key} ${c}: رصيد ${m}`); }
        assert.equal(Object.values(x.rows).reduce((s, r) => s + r.net, 0), x.box, `seed ${seed} ${mo.key} ${c}: الأرصدة ≠ الصندوق`);
      }
    }
    // ترتيب الإدخال لا يغيّر النتيجة
    const again = sharedBook({ ...sc, expenses: [...sc.expenses].reverse(), pays: [...sc.pays].reverse() });
    assert.deepEqual([...again.values()].map((m) => Object.fromEntries(Object.entries(m.cur).map(([c, x]) => [c, [x.total, x.box, Object.fromEntries(Object.entries(x.rows).map(([p, r]) => [p, r.net]))]]))),
      [...book.values()].map((m) => Object.fromEntries(Object.entries(m.cur).map(([c, x]) => [c, [x.total, x.box, Object.fromEntries(Object.entries(x.rows).map(([p, r]) => [p, r.net]))]]))), `seed ${seed}: الترتيب غيّر النتيجة`);
  }
  assert.ok(months > 1000 && rows > 5000, `حالات قليلة: ${months} شهرًا، ${rows} سطرًا`);
  console.log(`    روجع ${months} شهرًا و${rows} رصيد شخص`);
});
