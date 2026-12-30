import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedBook, namesOf, withNames, isLocked, rowPeople, sharersOf } from '../src/core/shared.js';

let n = 0;
const at = (d) => new Date(`${d}T12:00:00`).toISOString();
const ex = (d, amount, o = {}) => ({ id: `e${++n}`, status: 'active', currency: 'SAR', amount, occurredAt: at(d), ...o });
const pay = (month, m, amount, o = {}) => ({ id: `p${++n}`, status: 'active', currency: 'SAR', kind: 'in', month, m, amount, occurredAt: at(`${month}-05`), ...o });
const cfg = (months, o = {}) => ({ months, ...o });
const check = (book) => { for (const mo of book.values()) for (const x of Object.values(mo.cur)) assert.equal(Object.values(x.rows).reduce((s, r) => s + r.net, 0), x.box, `الأرصدة ≠ الصندوق في ${mo.key}`); };

test('مثال المالك: 2,400 على أربعة، والدفعات تُخصم من الأنصبة', () => {
  const b = sharedBook({ cfg: cfg({ '2026-12': ['me', 'a', 'k', 's'] }), until: '2026-12',
    expenses: [ex('2026-12-03', 60000), ex('2026-12-10', 95000), ex('2026-12-12', 50000), ex('2026-12-20', 35000, { payer: 's', cash: false })],
    pays: [pay('2026-12', 'me', 100000), pay('2026-12', 'a', 80000), pay('2026-12', 'k', 40000)] });
  const x = b.get('2026-12').cur.SAR;
  assert.deepEqual([x.total, x.each, x.box, x.equal], [240000, 60000, 15000, true]);
  assert.deepEqual(Object.fromEntries(Object.entries(x.rows).map(([m, r]) => [m, r.net])), { me: 40000, a: 20000, k: -20000, s: -25000 });
  check(b);
});

test('الترحيل: ما بقي ينتقل للشهر التالي ولو خلا من الحركات', () => {
  const b = sharedBook({ cfg: cfg({ '2026-10': ['me', 'a'] }), until: '2026-12', expenses: [ex('2026-10-02', 10000), ex('2026-12-02', 4000)], pays: [pay('2026-10', 'me', 8000), pay('2026-12', 'a', 7000)] });
  assert.deepEqual([b.get('2026-11').cur.SAR.rows.me.open, b.get('2026-11').cur.SAR.rows.a.net], [3000, -5000]);
  const d = b.get('2026-12').cur.SAR;
  assert.deepEqual([d.boxOpen, d.rows.me.net, d.rows.a.net, d.box], [-2000, 1000, 0, 1000]);
  check(b);
});

test('الأسماء تنتقل للشهر التالي، وتعديل شهر لا يغيّر شهرًا لاحقًا فيه حركات', () => {
  const m0 = { '2026-10': ['me', 'a'] };
  assert.equal(namesOf(m0, '2026-09'), null);
  assert.deepEqual(namesOf(m0, '2027-03'), ['me', 'a']);
  const m1 = withNames(m0, '2026-11', ['me', 'a', 'b'], new Set(['2026-12']));
  assert.deepEqual([namesOf(m1, '2026-10'), namesOf(m1, '2026-11'), namesOf(m1, '2026-12')], [['me', 'a'], ['me', 'a', 'b'], ['me', 'a']]);
  const m2 = withNames(m0, '2026-11', ['me', 'a', 'b'], new Set());
  assert.deepEqual(namesOf(m2, '2026-12'), ['me', 'a', 'b']);
  // أول تفعيل للتقسيم يسري على ما بعده
  assert.deepEqual(namesOf(withNames({}, '2026-11', ['me'], new Set(['2026-12'])), '2026-12'), ['me']);
});

test('استثناء شخص من مصروف: يُقسم على الباقين فقط', () => {
  const b = sharedBook({ cfg: cfg({ '2026-12': ['me', 'a', 'b'] }), until: '2026-12', expenses: [ex('2026-12-01', 9000), ex('2026-12-02', 5000, { skip: ['b'] })], pays: [] });
  const x = b.get('2026-12').cur.SAR;
  assert.equal(x.equal, false);
  assert.deepEqual([x.rows.me.share, x.rows.a.share, x.rows.b.share], [5500, 5500, 3000]);
  assert.deepEqual(sharersOf({ skip: ['me', 'a'] }, ['me', 'a']), ['me', 'a']); // لا يبقى مصروف بلا أحد
  check(b);
});

test('الهللات: مجموع الأنصبة يساوي المصاريف دائمًا', () => {
  for (let k = 0; k < 400; k++) {
    const names = ['me', 'a', 'b', 'c', 'd', 'e', 'f'].slice(0, 1 + (k % 7));
    const r = (m) => Math.floor(Math.abs(Math.sin(k * 97 + m * 13)) * 1e6) + 1;
    const expenses = [0, 1, 2, 3, 4].map((i) => ex(`2026-${i < 3 ? '11' : '12'}-0${i + 1}`, r(i), { currency: i === 2 ? 'USD' : 'SAR', ...(i === 1 ? { payer: names[k % names.length] } : {}), ...(i === 3 ? { skip: [names[0]] } : {}) }));
    const b = sharedBook({ cfg: cfg({ '2026-11': names }), until: '2027-01', expenses, pays: [pay('2026-11', names[0], r(8)), pay('2026-12', names[names.length - 1], r(9), { kind: k % 2 ? 'in' : 'out' })] });
    check(b);
    for (const mo of b.values()) for (const x of Object.values(mo.cur)) assert.equal(Object.values(x.rows).reduce((s, q) => s + q.share, 0), x.total);
  }
});

test('المصاريف المقسّمة بالطريقة السابقة والملغاة وما قبل البداية لا تدخل', () => {
  const b = sharedBook({ cfg: cfg({ '2026-12': ['me', 'a'] }), until: '2026-12', expenses: [ex('2026-11-30', 999), ex('2026-12-01', 1000), ex('2026-12-01', 500, { status: 'void' }), ex('2026-12-01', 700, { split: { payer: 'me', shares: [] } })], pays: [pay('2026-12', 'a', 300, { status: 'void' })] });
  assert.equal(b.get('2026-12').cur.SAR.total, 1000);
  assert.equal(b.has('2026-11'), false);
  assert.equal(b.get('2026-12').cur.SAR.boxIn, 0);
});

test('من خرج من الأسماء وبقي عليه رصيد يظهر دون نصيب جديد', () => {
  const b = sharedBook({ cfg: cfg({ '2026-11': ['me', 'a'], '2026-12': ['me'] }), until: '2026-12', expenses: [ex('2026-11-01', 1000), ex('2026-12-01', 600)], pays: [] });
  const d = b.get('2026-12');
  assert.deepEqual(rowPeople(d), ['me', 'a']);
  assert.deepEqual([d.cur.SAR.rows.a.share, d.cur.SAR.rows.a.net, d.cur.SAR.rows.me.share], [0, -500, 600]);
  check(b);
});

test('الإقفال يشمل الشهر وما قبله', () => {
  assert.deepEqual(['2026-10', '2026-11', '2026-12'].map((k) => isLocked({ lockedThrough: '2026-11' }, k)), [true, true, false]);
  assert.equal(isLocked({}, '2026-01'), false);
});

test('إشعار كشف الشهر: آخر يوم من الشهر فقط، وعند وجود تقسيم', async () => {
  const { planReminders, normalizeReminders } = await import('../src/core/reminders.js');
  const r = { ...normalizeReminders({}), backup: false };
  const run = (o) => planReminders({ r: { ...r, ...o.r }, now: new Date(2026, 11, 20, 10), shared: true, ...o, ...(o.r ? { r: { ...r, ...o.r } } : { r }) }).filter((e) => e.kind === 'month').map((e) => [e.items[0].id, e.at.getDate(), e.at.getHours()]);
  assert.deepEqual(run({}), [['2026-12', 31, 20], ['2027-01', 31, 20]]);
  assert.deepEqual(run({ now: new Date(2027, 1, 1, 10) }), [['2027-02', 28, 20]]);
  assert.deepEqual(run({ shared: false }), []);
  assert.deepEqual(run({ r: { month: false } }), []);
  assert.deepEqual(run({ now: new Date(2026, 11, 31, 21) }), [['2027-01', 31, 20]]); // مرّ وقت اليوم
  assert.deepEqual(run({ r: { days: [0], monthTime: '09:30' } }).length, 2); // يصل ولو في يوم راحة
});

test('المصروف الشخصي خارج التقسيم: لا يدخل الإجمالي ولا الأنصبة ولا الصندوق', () => {
  const base = { cfg: cfg({ '2026-12': ['me', 'a'] }), until: '2026-12', pays: [pay('2026-12', 'a', 30000)] };
  const shop = [ex('2026-12-03', 40000), ex('2026-12-09', 20000)];
  const plain = sharedBook({ ...base, expenses: shop });
  const mixed = sharedBook({ ...base, expenses: [...shop, ex('2026-12-05', 99900, { personal: true, cash: false }), ex('2026-12-20', 12345, { personal: true })] });
  const x = mixed.get('2026-12').cur.SAR;
  assert.deepEqual([x.total, x.each, x.box], [60000, 30000, -30000]);
  assert.deepEqual(mixed.get('2026-12'), plain.get('2026-12'));
  check(mixed);
});
