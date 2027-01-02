import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, fmt, convert, parseRate, cleanAmountInput, setActiveCurrencies } from '../src/core/money.js';
import { effectFor, balanceOf, allocate, analyzeContact, totals, detectClosure, buildStatement, debtStatus, termDue, buildSchedule, installmentsStatus } from '../src/core/ledger.js';
import { intlPhone, norm, addMonths } from '../src/core/util.js';

setActiveCurrencies(['SYP', 'USD']); // الاختبارات القديمة مكتوبة على الليرة السورية

let seq = 0;
function tx(type, amount, currency = 'SYP', extra = {}) {
  seq++;
  const occurredAt = extra.occurredAt || new Date(Date.UTC(2026, 0, 1, 10, seq)).toISOString();
  return {
    id: 't' + seq, ref: seq, type, amount, currency, status: 'active',
    effect: extra.effect ?? effectFor(type, amount, extra),
    occurredAt, createdAt: occurredAt, dueDate: extra.dueDate || null, targetId: extra.targetId, contactId: 'c1',
  };
}

test('parseAmount accepts arabic digits and separators', () => {
  assert.equal(parseAmount('١٢٥٬٠٠٠').cents, 12500000);
  assert.equal(parseAmount('1,250.5').cents, 125050);
  assert.equal(parseAmount('٣٫٧٥').cents, 375);
  assert.equal(parseAmount('0').ok, false);
  assert.equal(parseAmount('-5').cents, 500); // السالب يُزال: الاتجاه يحدده النوع
  assert.equal(parseAmount('').ok, false);
  assert.equal(cleanAmountInput('12.345'), '12.34');
});

test('fmt', () => {
  assert.equal(fmt(12500000), '125,000');
  assert.equal(fmt(125050), '1,250.50');
  assert.equal(fmt(-300), '3');
});

test('exchange conversion is exact and rounded half away from zero', () => {
  assert.equal(convert(10000, 'USD', 'SYP', '118.5'), 1185000); // 100$ => 11,850
  assert.equal(convert(37500, 'SAR', 'USD', '3.75'), 10000); // 375 ر.س => 100$ (1 دولار = 3.75 ريال)
  assert.equal(convert(10000, 'TRY', 'SYP', '3.4'), 34000); // 1 ليرة تركية = 3.4 ليرة سورية
  assert.equal(convert(1185000, 'SYP', 'USD', '118.5'), 10000);
  assert.equal(convert(100, 'SYP', 'USD', '3'), 33); // 1 ل.س / 3 = 0.333 => 0.33
  assert.equal(convert(150, 'SYP', 'USD', '3'), 50);
  assert.equal(convert(5, 'SYP', 'USD', '2'), 3); // 0.025 => 0.03
  assert.equal(parseRate('١١٨٫٥').text, '118.5');
  // 0.1 + 0.2 مشكلة الأعداد العشرية لا تظهر
  assert.equal(parseAmount('0.1').cents + parseAmount('0.2').cents, parseAmount('0.3').cents);
});

test('debt and full / partial payment', () => {
  const d = tx('debt_me', 100000);
  const p1 = tx('received', 40000);
  let a = analyzeContact([d, p1]);
  assert.equal(a.bal.SYP, 60000);
  assert.equal(a.open.length, 1);
  assert.equal(a.open[0].remaining, 60000);
  assert.equal(a.open[0].status, 'partial');
  const p2 = tx('received', 60000);
  a = analyzeContact([d, p1, p2]);
  assert.equal(a.bal.SYP, 0);
  assert.equal(a.open.length, 0);
});

test('overpayment becomes credit for the payer', () => {
  const d = tx('debt_me', 50000);
  const p = tx('received', 80000);
  const a = analyzeContact([d, p]);
  assert.equal(a.bal.SYP, -30000); // عليك 300 للشخص
  const it = a.alloc.SYP.get(p.id);
  assert.equal(it.remaining, 30000);
});

test('two currencies never mix', () => {
  const a = analyzeContact([tx('debt_me', 100000, 'SYP'), tx('debt_on', 5000, 'USD'), tx('paid', 2000, 'USD')]);
  assert.equal(a.bal.SYP, 100000);
  assert.equal(a.bal.USD, -3000);
});

test('FIFO by oldest due and targeted payment', () => {
  const d1 = tx('debt_me', 10000, 'SYP', { dueDate: '2026-03-01' });
  const d2 = tx('debt_me', 10000, 'SYP', { dueDate: '2026-02-01' });
  const p = tx('received', 12000);
  let m = allocate([d1, d2, p]);
  assert.equal(m.get(d2.id).remaining, 0);
  assert.equal(m.get(d1.id).remaining, 8000);
  const p2 = tx('received', 5000, 'SYP', { targetId: d1.id });
  m = allocate([d1, d2, p2]);
  assert.equal(m.get(d1.id).remaining, 5000);
  assert.equal(debtStatus(m.get(d2.id)), 'unpaid');
});

test('opening balance is not cash', () => {
  const o = tx('opening', 70000, 'SYP', { direction: 'on' });
  assert.equal(o.effect, -70000);
  assert.equal(balanceOf([o]).SYP, -70000);
});

test('totals do not net between people', () => {
  const t = totals([{ SYP: 100, USD: 0 }, { SYP: -40, USD: 5 }]);
  assert.equal(t.me.SYP, 100);
  assert.equal(t.on.SYP, 40);
  assert.equal(t.me.USD, 5);
});

test('closure detection requires both currencies for full closure', () => {
  assert.deepEqual(detectClosure({ SYP: 100, USD: 0 }, { SYP: 0, USD: 0 }), { currencies: ['SYP', 'USD'], full: true });
  assert.deepEqual(detectClosure({ SYP: 100, USD: 5 }, { SYP: 0, USD: 5 }), { currencies: ['SYP'], full: false });
  assert.equal(detectClosure({ SYP: 0, USD: 5 }, { SYP: 0, USD: 6 }), null);
});

test('monthly statement carries forward balance', () => {
  const a = tx('debt_me', 100000, 'SYP', { occurredAt: new Date(2026, 0, 15, 12).toISOString() });
  const b = tx('received', 30000, 'SYP', { occurredAt: new Date(2026, 1, 3, 12).toISOString() });
  const c = tx('debt_me', 5000, 'SYP', { occurredAt: new Date(2026, 1, 20, 12).toISOString() });
  const d = tx('received', 1000, 'SYP', { occurredAt: new Date(2026, 2, 2, 12).toISOString() });
  const st = buildStatement([a, b, c, d], { period: { kind: 'month', y: 2026, m: 1 }, currency: 'SYP' });
  const s = st.sections[0];
  assert.equal(s.opening, 100000);
  assert.equal(s.rows.length, 2);
  assert.equal(s.closing, 75000);
  assert.equal(s.current, 74000);
  assert.equal(s.rows[1].running, 75000);
});

test('statement since last closure, and fallback when none', () => {
  const a = tx('debt_me', 1000);
  const b = tx('received', 1000);
  const c = tx('debt_me', 500);
  const closures = [{ currencies: ['SYP', 'USD'], full: true, afterKey: `${b.occurredAt}|${b.createdAt}|${String(b.ref).padStart(9, '0')}` }];
  let st = buildStatement([a, b, c], { period: { kind: 'closure' }, closures });
  assert.equal(st.sections[0].rows.length, 1);
  assert.equal(st.sections[0].opening, 0);
  st = buildStatement([a, b, c], { period: { kind: 'closure' }, closures: [] });
  assert.equal(st.period.noClosure, true);
  assert.equal(st.sections[0].rows.length, 3);
});

test('voided transactions do not count', () => {
  const a = tx('debt_me', 1000);
  const b = { ...tx('debt_me', 999), status: 'void' };
  assert.equal(balanceOf([a, b]).SYP, 1000);
  const st = buildStatement([a, b], { includeVoid: true });
  assert.equal(st.sections[0].rows.length, 2);
  assert.equal(st.sections[0].closing, 1000);
});

test('filter does not change balances', () => {
  const a = tx('debt_me', 1000);
  const b = tx('received', 400);
  const st = buildStatement([a, b], { filter: (t) => t.type === 'received' });
  assert.equal(st.sections[0].rows.length, 1);
  assert.equal(st.sections[0].closing, 600);
  assert.equal(st.filtered, true);
});

test('phones and arabic normalization', () => {
  assert.equal(intlPhone('0944 123 456'), '963944123456');
  assert.equal(intlPhone('+966 55 123 4567'), '966551234567');
  assert.equal(intlPhone('٠٩٤٤١٢٣٤٥٦'), '963944123456');
  assert.equal(norm('أحمد  الشامي'), 'احمد الشامي');
  assert.equal(norm('فاطمة'), norm('فاطمه'));
});

import { rateBase, rateLabel } from '../src/core/money.js';
test('single currency mode and other currencies', () => {
  setActiveCurrencies(['SAR']);
  const a = analyzeContact([tx('debt_me', 5000, 'SAR'), tx('received', 2000, 'SAR')]);
  assert.deepEqual(Object.keys(a.bal), ['SAR']);
  assert.equal(a.bal.SAR, 3000);
  assert.equal(rateBase('SYP', 'USD'), 'USD');
  assert.equal(rateBase('SAR', 'KWD'), 'KWD');
  assert.equal(rateLabel('SYP', 'USD', '118'), '1 دولار أمريكي = 118 ليرة سورية');
  setActiveCurrencies(['SYP', 'USD']);
});

test('statement counts documented discount separately', () => {
  const a = tx('debt_me', 35000, 'SYP');
  const b = tx('received', 6500, 'SYP');
  const d = { ...tx('settle', 2000, 'SYP', { effect: -2000 }), settleKind: 'discount' };
  const st = buildStatement([a, b, d], { currency: 'SYP' });
  const s = st.sections[0];
  assert.equal(s.discount, -2000);
  assert.equal(s.closing, 26500);
});

test('rates: zero and negative are rejected', () => {
  assert.equal(parseRate('0').ok, false);
  assert.equal(parseRate('-3.75').ok, false);
  assert.equal(parseRate('3.75').ok, true);
  assert.equal(convert(10000, 'USD', 'SAR', '3.75'), 37500); // 100$ = 375 ر.س
  assert.equal(convert(37500, 'SAR', 'USD', '3.75'), 10000);
});

test('payment terms and due dates', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(termDue({ kind: '1m' }, '2026-03-15'), '2026-04-15');
  assert.equal(termDue({ kind: '3m' }, '2026-03-15'), '2026-06-15');
  assert.equal(termDue({ kind: '6m' }, '2026-11-27'), '2027-05-27');
  assert.equal(termDue({ kind: 'custom', days: 45 }, '2026-01-01'), '2026-02-15');
  assert.equal(termDue(null, '2026-01-01'), null);
  // 3 دفعات خلال 3 أشهر = شهريًا
  const sch = buildSchedule(100000, 3, { kind: '3m' }, '2026-01-10');
  assert.deepEqual(sch.map((x) => x.due), ['2026-02-10', '2026-03-10', '2026-04-10']);
  assert.deepEqual(sch.map((x) => x.amount), [33333, 33333, 33334]);
  assert.equal(sch.reduce((a, x) => a + x.amount, 0), 100000);
  // بدون مدة: دفعات شهرية
  assert.deepEqual(buildSchedule(1000, 2, null, '2026-05-01').map((x) => x.due), ['2026-06-01', '2026-07-01']);
});

test('installments get paid in order and drive next due / overdue', () => {
  const d = tx('debt_me', 90000, 'SYP', { occurredAt: '2026-01-01T09:00:00.000Z' });
  d.installments = [{ due: '2026-02-01', amount: 30000 }, { due: '2026-03-01', amount: 30000 }, { due: '2026-04-01', amount: 30000 }];
  d.dueDate = '2026-02-01';
  let a = analyzeContact([d], '2026-02-15');
  assert.equal(a.open[0].overdue, true);
  assert.equal(a.open[0].overdueAmount, 30000);
  assert.equal(a.open[0].nextDue, '2026-02-01');
  const p = tx('received', 40000, 'SYP', { occurredAt: '2026-02-10T09:00:00.000Z' });
  a = analyzeContact([d, p], '2026-02-15');
  const o = a.open[0];
  assert.equal(o.remaining, 50000);
  assert.equal(o.overdue, false);
  assert.equal(o.nextDue, '2026-03-01');
  assert.equal(o.dueAmount, 20000); // باقي الدفعة الثانية
  const st = installmentsStatus(d, 40000, '2026-02-15');
  assert.deepEqual(st.map((x) => x.remaining), [0, 20000, 30000]);
  // تسديد كامل
  const p2 = tx('received', 50000, 'SYP', { occurredAt: '2026-02-12T09:00:00.000Z' });
  assert.equal(analyzeContact([d, p, p2], '2026-05-01').open.length, 0);
});

test('single due date works like a one-installment schedule', () => {
  const d = tx('debt_me', 5000, 'SYP', { dueDate: '2026-01-05' });
  const a = analyzeContact([d], '2026-01-10');
  assert.equal(a.open[0].overdue, true);
  assert.equal(a.open[0].nextDue, '2026-01-05');
  assert.equal(a.open[0].dueAmount, 5000);
});

// ---------- الصرف الذكي ----------
import { rateFromAmounts, solveExchange, roundStep, rateCheck, fxLedger, parsePct, avgRate } from '../src/core/fx.js';

test('fx: rate derived from two amounts, oriented strong currency first', () => {
  assert.equal(rateFromAmounts(100000, 'USD', 375000, 'SAR'), '3.75'); // 1000$ => 3750 ر.س
  assert.equal(rateFromAmounts(375000, 'SAR', 100000, 'USD'), '3.75');
  assert.equal(rateFromAmounts(10000, 'USD', 1185000, 'SYP'), '118.5');
});

test('fx: three-field calculator solves any missing field', () => {
  const r = solveExchange({ derive: 'result', amount: 100000, rate: '3.75', from: 'USD', to: 'SAR' });
  assert.equal(r.result, 375000);
  const a = solveExchange({ derive: 'amount', result: 375000, rate: '3.75', from: 'USD', to: 'SAR' });
  assert.equal(a.amount, 100000);
  const k = solveExchange({ derive: 'rate', amount: 100000, result: 375000, from: 'USD', to: 'SAR' });
  assert.equal(k.rate, '3.75');
});

test('fx: fee in your favour and rounding to step', () => {
  const pct = parsePct('1.5');
  assert.deepEqual(pct, { ok: true, bp: 150 });
  const r = solveExchange({ derive: 'result', amount: 10000, rate: '3.75', from: 'USD', to: 'SAR', fee: { mode: 'pct', bp: 100 } });
  assert.equal(r.gross, 37500); assert.equal(r.result, 37875); // +1%
  const f = solveExchange({ derive: 'result', amount: 10000, rate: '3.75', from: 'USD', to: 'SAR', fee: { mode: 'fixed', cents: 500 } });
  assert.equal(f.result, 38000);
  // الاستنتاج العكسي يتجاهل العمولة للوصول إلى السعر الأساسي
  const k = solveExchange({ derive: 'rate', amount: 10000, result: 38000, from: 'USD', to: 'SAR', fee: { mode: 'fixed', cents: 500 } });
  assert.equal(k.rate, '3.75');
  assert.equal(roundStep(37862, 5), 37860);
  assert.equal(roundStep(37863, 5), 37865);
  assert.equal(roundStep(37850, 100), 37900);
  const s = solveExchange({ derive: 'result', amount: 10333, rate: '3.75', from: 'USD', to: 'SAR', step: 100 });
  assert.equal(s.result, 38700); // 387.49 => 387
});

test('fx: rate check catches big differences and inverted rates', () => {
  assert.equal(rateCheck('3.8', '3.75').ok, true);
  const big = rateCheck('375', '3.75');
  assert.equal(big.ok, false);
  const inv = rateCheck('0.2667', '3.75');
  assert.equal(inv.ok, false); assert.equal(inv.inverted, true); assert.equal(inv.invRate.startsWith('3.74'), true);
});

test('fx: profit by average cost in national currency', () => {
  const X = (id, from, to, amount, result, d) => ({ id, from, to, amount, result, status: 'active', occurredAt: `2026-01-0${d}T10:00:00.000Z`, createdAt: `2026-01-0${d}T10:00:00.000Z` });
  const ex = [
    X('b1', 'SAR', 'USD', 37000, 10000, 1), // شراء 100$ بـ 370
    X('b2', 'SAR', 'USD', 38000, 10000, 2), // شراء 100$ بـ 380 => المتوسط 3.75
    X('s1', 'USD', 'SAR', 10000, 38500, 3), // بيع 100$ بـ 385 => ربح 10
  ];
  const L = fxLedger(ex, 'SAR');
  assert.equal(L.byId.s1.pnl, 1000);
  assert.equal(L.holdings.USD.qty, 10000);
  assert.equal(L.holdings.USD.cost, 37500);
  assert.equal(avgRate(L.holdings.USD, 'USD', 'SAR'), '3.75');
  // بيع أكثر من المتوفر: الزائد بلا ربح ويُعلَّم
  const L2 = fxLedger([...ex, X('s2', 'USD', 'SAR', 20000, 76000, 4)], 'SAR');
  assert.equal(L2.byId.s2.unmatched, true);
  assert.equal(L2.byId.s2.pnl, 38000 - 37500);
  // رصيد افتتاحي
  const L3 = fxLedger([X('s3', 'USD', 'SAR', 10000, 38000, 5)], 'SAR', { USD: { qty: 10000, rate: '3.7' } });
  assert.equal(L3.byId.s3.pnl, 1000);
});

// ---------- المصاريف المشتركة ----------
import { computeShares, memberBalances, settleSuggestions } from '../src/core/split.js';

test('split: equal, amounts and percents always sum to the expense', () => {
  const eq = computeShares(1000, 'equal', [{ m: 'me' }, { m: 'a' }, { m: 'b' }]);
  assert.deepEqual(eq.shares.map((x) => x.share), [334, 333, 333]);
  const am = computeShares(1000, 'amount', [{ m: 'me', value: 600 }, { m: 'a', value: 400 }]);
  assert.equal(am.ok, true);
  assert.equal(computeShares(1000, 'amount', [{ m: 'me', value: 600 }, { m: 'a', value: 300 }]).ok, false);
  const pc = computeShares(1001, 'percent', [{ m: 'me', value: 5000 }, { m: 'a', value: 3000 }, { m: 'b', value: 2000 }]);
  assert.equal(pc.shares.reduce((s, x) => s + x.share, 0), 1001);
  assert.equal(computeShares(1000, 'percent', [{ m: 'me', value: 5000 }, { m: 'a', value: 4000 }]).ok, false);
});

test('split: balances show share, paid and what is left, and settlements clear them', () => {
  const E = (amount, payer, shares, currency = 'SAR') => ({ status: 'active', amount, currency, split: { payer, shares } });
  const ex = [
    E(30000, 'me', [{ m: 'me', share: 10000 }, { m: 'a', share: 10000 }, { m: 'b', share: 10000 }]),
    E(6000, 'a', [{ m: 'a', share: 3000 }, { m: 'b', share: 3000 }]),
  ];
  const B = memberBalances(ex);
  assert.equal(B.me.SAR.net, 20000); // دفع 300 وحصته 100
  assert.equal(B.a.SAR.net, -7000); // دفع 60 وحصته 130
  assert.equal(B.b.SAR.net, -13000);
  const s = settleSuggestions(B, 'SAR');
  assert.deepEqual(s, [{ from: 'b', to: 'me', amount: 13000, currency: 'SAR' }, { from: 'a', to: 'me', amount: 7000, currency: 'SAR' }]);
  const B2 = memberBalances(ex, [{ from: 'a', to: 'me', amount: 7000, currency: 'SAR', status: 'active' }]);
  assert.equal(B2.a.SAR.net, 0);
  assert.equal(B2.me.SAR.net, 13000);
});

// ---------- التفقيط ----------
import { amountWordsAr, amountWordsEn } from '../src/core/words.js';
test('amount in words (Arabic and English)', () => {
  assert.equal(amountWordsAr(150000, 'SAR'), 'فقط ألف وخمسمئة ريال سعودي لا غير');
  assert.equal(amountWordsAr(100, 'SAR'), 'فقط ريال سعودي واحد لا غير');
  assert.equal(amountWordsAr(300, 'SAR'), 'فقط ثلاثة ريالات سعودية لا غير');
  assert.equal(amountWordsAr(2550, 'SAR'), 'فقط خمسة وعشرون ريالًا سعوديًا وخمسون هللةً لا غير');
  assert.equal(amountWordsAr(1100, 'SYP'), 'فقط إحدى عشرة ليرةً سوريةً لا غير');
  assert.equal(amountWordsAr(300000, 'USD'), 'فقط ثلاثة آلاف دولار أمريكي لا غير');
  assert.equal(amountWordsAr(25000000, 'SYP'), 'فقط مئتان وخمسون ألف ليرة سورية لا غير');
  assert.equal(amountWordsEn(150025, 'Saudi riyal'), 'One thousand five hundred Saudi riyals and 25/100 only');
});

// ---------- الاستيراد ----------
import { parseRows, cellAmount } from '../src/core/importer.js';
test('import: header detection, signed amounts, currencies and merge by name', () => {
  assert.equal(cellAmount('١٬٢٥٠٫٥'), 125050);
  assert.equal(cellAmount('(300)'), -30000);
  assert.equal(cellAmount(12.5), 1250);
  const rows = [
    ['قائمة العملاء'],
    ['الاسم', 'الجوال', 'النوع', 'لك', 'عليك', 'العملة'],
    ['أحمد', '0501234567', 'عميل', '1,500', '', 'ريال سعودي'],
    ['أحمد', '', 'عميل', '100', '', 'USD'],
    ['مؤسسة النور', '', 'مورد', '', '2400', ''],
    ['', '', '', '50', '', ''],
    ['خالد', '', '', 'abc', '', ''],
  ];
  const r = parseRows(rows, 'SAR');
  assert.equal(r.ok, true);
  assert.equal(r.records.length, 2);
  assert.deepEqual(r.records[0].balances, { SAR: 150000, USD: 10000 });
  assert.equal(r.records[1].kind, 'supplier');
  assert.equal(r.records[1].balances.SAR, -240000);
  assert.equal(r.errors.length, 2);
  const r2 = parseRows([['name', 'balance'], ['Ali', '-75']], 'SAR');
  assert.equal(r2.records[0].balances.SAR, -7500);
});

// ---------- التسجيل بجملة ----------
import { parseSentence } from '../src/core/sentence.js';
const SCTX = {
  currencies: ['SAR', 'USD'],
  contacts: [
    { id: 'a1', name: 'أحمد', kind: 'customer' },
    { id: 'k1', name: 'خالد العمر', kind: 'customer' },
    { id: 's1', name: 'سالم', kind: 'supplier' },
    { id: 'm1', name: 'محمد علي', kind: 'customer' },
    { id: 'm2', name: 'محمد سعيد', kind: 'customer' },
    { id: 'l1', name: 'ليلى', kind: 'customer' },
    { id: 'ali', name: 'علي', kind: 'customer' },
  ],
  categories: [
    { id: 'c1', key: 'rent', name: 'الإيجار' }, { id: 'c2', key: 'electricity', name: 'الكهرباء' },
    { id: 'c3', key: 'transport', name: 'النقل' }, { id: 'c9', key: 'other', name: 'مصاريف أخرى' },
  ],
};
const P = (s, ctx = SCTX) => parseSentence(s, ctx);
const pick = (r) => ({ kind: r.kind, type: r.type, amount: r.amount, contactId: r.contactId, newName: r.newName });

test('sentence: payments received and paid', () => {
  assert.deepEqual(pick(P('سجل دفعة 50 من أحمد')), { kind: 'tx', type: 'received', amount: 5000, contactId: 'a1', newName: '' });
  assert.deepEqual(pick(P('دفعة ٥٠ لأحمد')), { kind: 'tx', type: 'paid', amount: 5000, contactId: 'a1', newName: '' });
  assert.equal(P('قبضت من خالد العمر 75.5').amount, 7550);
  assert.equal(P('قبضت من خالد العمر 75.5').contactId, 'k1');
  assert.equal(P('أحمد دفع 100').type, 'received');
  assert.equal(P('دفعت للمورد سالم 1000 دولار').type, 'paid');
  assert.equal(P('دفعت للمورد سالم 1000 دولار').currency, 'USD');
  assert.equal(P('وصلني من سالم ألف وخمسمية ريال').amount, 150000);
  assert.equal(P('وصلني من سالم ألف وخمسمية ريال').currency, 'SAR');
  assert.equal(P('دفعة 300 من سالم').type, 'received');
  assert.equal(P('دفعة لسالم ٢ ألف').amount, 200000);
  const r = P('دفعة 50 لليلى'); assert.equal(r.contactId, 'l1'); assert.equal(r.type, 'paid');
});

test('sentence: debts in both directions', () => {
  const r = P('دين على أحمد 200 ثمن سكر');
  assert.deepEqual(pick(r), { kind: 'tx', type: 'debt_me', amount: 20000, contactId: 'a1', newName: '' });
  assert.equal(r.note, 'ثمن سكر');
  assert.equal(P('علي لسالم 500').type, 'debt_on');
  assert.equal(P('علي لسالم 500').contactId, 's1');
  assert.equal(P('دين علي لأحمد 70').type, 'debt_on');
  assert.equal(P('لي على أحمد 300').type, 'debt_me');
  assert.equal(P('أحمد عليه 300').type, 'debt_me');
  assert.equal(P('اشتريت من سالم بضاعة بـ 5 آلاف').type, 'debt_on');
  assert.equal(P('اشتريت من سالم بضاعة بـ 5 آلاف').amount, 500000);
  assert.equal(P('اشتريت من سالم بضاعة بـ 5 آلاف').note, 'بضاعة');
  assert.equal(P('أحمد أخذ 3 كيلو سكر بـ 45').amount, 4500);
  assert.equal(P('أحمد أخذ 3 كيلو سكر بـ 45').type, 'debt_me');
  assert.equal(P('سلفة لأحمد 100').type, 'debt_me');
  assert.equal(P('دين على علي 40').contactId, 'ali');
  assert.equal(P('دين على علي 40').type, 'debt_me');
  assert.equal(P('دفعة من علي 40').contactId, 'ali');
  assert.equal(P('دين لسالم 900').type, 'debt_on');
  assert.equal(P('دين 900 سالم').type, 'debt_on'); // مورد بلا اتجاه
});

test('sentence: ambiguous and new people', () => {
  const r = P('دفعة 20 من محمد');
  assert.equal(r.contactId, null);
  assert.deepEqual(r.candidates.sort(), ['m1', 'm2']);
  assert.equal(P('دفعة 20 من محمد علي').contactId, 'm1');
  const n = P('دين على حسن 150');
  assert.equal(n.newName, 'حسن'); assert.equal(n.contactId, null); assert.equal(n.type, 'debt_me'); assert.equal(n.newKind, 'customer');
  const n2 = P('دفعت لسامي 100');
  assert.equal(n2.newName, 'سامي'); assert.equal(n2.type, 'paid'); assert.equal(n2.newKind, 'supplier');
  assert.equal(P('دفعة من أبو محمود 50').newName, 'أبو محمود');
  assert.equal(P('أحمد 50').type, null);
  assert.equal(P('دفعة 50 من أحمد عن فاتورة 150').amount, 5000);
  assert.equal(P('دفعة 50 من أحمد عن فاتورة 150').note, 'فاتورة 150');
});

test('sentence: expenses, dates and currencies', () => {
  const e = P('مصروف كهرباء 150 أمس');
  assert.equal(e.kind, 'expense'); assert.equal(e.categoryId, 'c2'); assert.equal(e.daysAgo, 1); assert.equal(e.amount, 15000);
  assert.equal(P('دفعت 200 للكهرباء').kind, 'expense');
  assert.equal(P('دفعت 200 للكهرباء').categoryId, 'c2');
  assert.equal(P('صرفت 30 بنزين').categoryId, 'c3');
  const r = P('إيجار المحل 2000');
  assert.equal(r.kind, 'expense'); assert.equal(r.categoryId, 'c1'); assert.equal(r.note, 'المحل');
  assert.equal(P('مصروف 40 ضيافة').categoryId, null);
  assert.equal(P('مصروف 40 ضيافة').note, 'ضيافة');
  assert.equal(P('دفعة 50$ من أحمد').currency, 'USD');
  assert.equal(P('دفعة 50 ر.س من أحمد').currency, 'SAR');
  assert.equal(P('دفعة 1.500 من أحمد').amount, 150000);
  assert.equal(P('دفعة من أحمد 20 أول أمس').daysAgo, 2);
  assert.equal(P('دفعة من أحمد 20 قبل 3 أيام').daysAgo, 3);
  assert.equal(P('دفعة من أحمد 20').currency, null);
  assert.equal(P('').kind, null);
  assert.equal(P('received 50 from ahmad', { ...SCTX, contacts: [{ id: 'e1', name: 'Ahmad', kind: 'customer' }] }).type, 'received');
  assert.equal(P('paid 50 to ahmad', { ...SCTX, contacts: [{ id: 'e1', name: 'Ahmad', kind: 'customer' }] }).type, 'paid');
});
test('sentence: date words after the note do not stay in the note', () => {
  const r = P('دين على أحمد 150 ثمن سكر أمس');
  assert.equal(r.note, 'ثمن سكر'); assert.equal(r.daysAgo, 1);
});

// ---------- 1.4.4: الفاصلة العشرية وفواصل الآلاف ----------
import { normalizeSeparators } from '../src/core/money.js';
test('decimal comma vs thousands comma in written numbers', () => {
  assert.equal(parseAmount('12,5').cents, 1250);        // فاصلة عشرية (لوحة ألمانية/تركية)
  assert.equal(parseAmount('12,50').cents, 1250);
  assert.equal(parseAmount('0,5').cents, 50);
  assert.equal(parseAmount('0,375').cents, 37);          // صفر قبل الفاصلة: عشرية دائمًا
  assert.equal(parseAmount('1,250').cents, 125000);      // فاصلة آلاف
  assert.equal(parseAmount('1,250,000').cents, 125000000);
  assert.equal(parseAmount('1.250,50').cents, 125050);   // الصيغة الأوروبية
  assert.equal(parseAmount('1,250.50').cents, 125050);
  assert.equal(parseAmount('1.234.567').cents, 123456700);
  assert.equal(parseAmount('.5').cents, 50);
  assert.equal(parseAmount('١٢٫٥').cents, 1250);
  assert.equal(normalizeSeparators('١٬٢٥٠'), '1250');
});
test('typing keeps thousands formatting intact (clean is not locale-guessing)', () => {
  assert.equal(cleanAmountInput('1,23'), '123');   // حذف خانة من «1,234» أثناء الكتابة لا يتحول إلى 1.23
  assert.equal(cleanAmountInput('1,2345'), '12345');
  assert.equal(cleanAmountInput('.'), '0.');
});
test('exchange rate accepts decimal comma', () => {
  assert.equal(parseRate('3,75').text, '3.75');
  assert.equal(parseRate('14,500').text, '14500');
  assert.equal(parseRate('0,2667').text, '0.2667');
  assert.equal(parseRate('3.75').text, '3.75');
  assert.equal(parseRate('.5').text, '0.5');
});

// ---------- 1.5.0: الحركات المتكررة وميزانية المصاريف ----------
import { nextDue, dueDates } from '../src/core/recurring.js';
import { normalizeReminders, planReminders } from '../src/core/reminders.js';
import { budgetStatus, budgetAlert, budgetLevel } from '../src/core/budget.js';

test('الحركة الشهرية تحفظ يوم الشهر الأصلي حتى بعد شهر قصير', () => {
  assert.equal(nextDue('2026-01-31', 'monthly', '2026-01-31'), '2026-02-28');
  assert.equal(nextDue('2026-02-28', 'monthly', '2026-01-31'), '2026-03-31');
  assert.equal(nextDue('2026-12-15', 'monthly', '2026-12-15'), '2027-01-15');
  assert.equal(nextDue('2026-12-22', 'weekly', '2026-12-22'), '2026-12-29');
  assert.equal(nextDue('2028-02-29', 'yearly', '2028-02-29'), '2029-02-28');
  assert.equal(nextDue('2029-02-28', 'yearly', '2028-02-29'), '2030-02-28');
});

test('المواعيد المستحقة تُحسب حتى اليوم فقط وبحد أقصى', () => {
  const tpl = { freq: 'monthly', start: '2026-09-05', nextDue: '2026-10-05' };
  assert.deepEqual(dueDates(tpl, '2026-12-22'), { dates: ['2026-10-05', '2026-11-05', '2026-12-05'], next: '2027-01-05' });
  assert.deepEqual(dueDates(tpl, '2026-10-04'), { dates: [], next: '2026-10-05' });
  const weekly = { freq: 'weekly', start: '2026-01-01', nextDue: '2026-01-01' };
  const r = dueDates(weekly, '2026-12-22', 12);
  assert.equal(r.dates.length, 12);
  assert.equal(r.next, '2026-03-26'); // الباقي يُعالج في المرة التالية
});

test('ميزانية المصاريف: النسبة والمستوى لكل تصنيف وللإجمالي', () => {
  const b = { currency: 'SAR', total: 100000, cats: { rent: 50000, power: 20000, none: 0 } };
  const ex = [
    { id: '1', categoryId: 'rent', currency: 'SAR', amount: 30000, status: 'active' },
    { id: '2', categoryId: 'power', currency: 'SAR', amount: 21000, status: 'active' },
    { id: '3', categoryId: 'power', currency: 'USD', amount: 99999, status: 'active' }, // عملة أخرى لا تُحسب
    { id: '4', categoryId: 'rent', currency: 'SAR', amount: 99999, status: 'void' }, // ملغى لا يُحسب
  ];
  const st = budgetStatus(b, ex);
  assert.equal(st.spent, 51000);
  assert.deepEqual({ pct: st.total.pct, level: st.total.level, left: st.total.left }, { pct: 51, level: 'ok', left: 49000 });
  assert.deepEqual(st.cats.map((c) => [c.categoryId, c.pct, c.level]), [['rent', 60, 'ok'], ['power', 105, 'over']]);
  assert.equal(budgetLevel(80, 100), 'near');
  assert.equal(budgetLevel(100, 100), 'near');
  assert.equal(budgetLevel(101, 100), 'over');
  assert.equal(budgetStatus(null, ex), null);
  assert.equal(budgetStatus({ currency: 'SAR', total: 0, cats: {} }, ex), null);
});

test('تنبيه الميزانية يظهر عند بلوغ 80% وعند التجاوز فقط، لا مع كل مصروف', () => {
  const b = { currency: 'SAR', total: 0, cats: { rent: 100000 } };
  const e = (id, amount) => ({ id, categoryId: 'rent', currency: 'SAR', amount, status: 'active', occurredAt: '2026-12-10T10:00:00.000Z' });
  assert.equal(budgetAlert(b, [e('a', 50000)], e('b', 20000)), null); // 70%
  const near = budgetAlert(b, [e('a', 50000)], e('b', 30000)); // 80%
  assert.deepEqual([near.scope, near.level, near.pct], ['cat', 'near', 80]);
  assert.equal(budgetAlert(b, [e('a', 85000)], e('b', 5000)), null); // كان قريبًا وبقي قريبًا
  const over = budgetAlert(b, [e('a', 85000)], e('b', 20000));
  assert.deepEqual([over.level, over.spent, over.budget], ['over', 105000, 100000]);
  assert.equal(budgetAlert(b, [e('a', 105000)], e('b', 1000)), null); // متجاوز من قبل
  assert.equal(budgetAlert(b, [e('a', 50000)], { ...e('b', 60000), currency: 'USD' }), null);
  // المصروف موجود مسبقًا في قائمة الشهر (بعد الحفظ): لا يُحسب مرتين
  const saved = e('b', 30000);
  assert.equal(budgetAlert(b, [e('a', 50000), saved], saved).pct, 80);
  // تجاوز الإجمالي مع بقاء التصنيف بلا ميزانية
  const t = budgetAlert({ currency: 'SAR', total: 100000, cats: {} }, [e('a', 99000)], { ...e('b', 2000), categoryId: 'other' });
  assert.deepEqual([t.scope, t.level], ['total', 'over']);
});

// ---------- 1.5.2: سلامة النسخ المسترجَعة، والأرقام المكتوبة، وسقف الدين ----------
const { sanitizeBackup, safeAttachmentPath } = await import('../src/core/backupcheck.js');
const { safeImageData } = await import('../src/core/util.js');
const { amountText, digitsInt } = await import('../src/core/money.js');
const { creditState } = await import('../src/data/store.js');

const H64 = 'a'.repeat(64);
const okTx = { id: 't1', ref: 1, contactId: 'c1', type: 'debt_me', currency: 'SAR', amount: 1000, effect: 1000, occurredAt: '2026-01-01T10:00:00.000Z', createdAt: '2026-01-01T10:00:00.000Z', status: 'active', note: 'بضاعة' };
const okData = () => ({
  format: 'daftar-backup', version: 1,
  contacts: [{ id: 'c1', name: 'أحمد', phone: '0501234567', phoneIntl: '966501234567', kind: 'customer', createdAt: '2026-01-01T10:00:00.000Z', creditLimit: { amount: 5000, currency: 'SAR' }, payTerm: { kind: 'custom', days: 45 }, location: null }],
  txs: [{ ...okTx, installments: [{ due: '2026-02-01', amount: 500 }, { due: '2026-03-01', amount: 500 }] }], expenses: [], categories: [], closures: [], exchanges: [],
  attachments: [{ id: 'a1', path: 'attachments/a1.jpg', sha256: H64, mime: 'image/jpeg', kind: 'image', name: 'صورة.jpg', size: 10, thumb: 'data:image/jpeg;base64,AAAA', ownerId: 't1', createdAt: '2026-01-01T10:00:00.000Z' }],
  kv: [{ k: 'business', v: { name: 'محل', phone: '05', logo: 'data:image/png;base64,AAAA', countryCode: '966' } }, { k: 'settings', v: { lang: 'ar', currencies: ['SAR', 'USD'], fontScale: 1.12 } }],
});

test('نسخة سليمة تمرّ من التنقية دون أي تغيير في بياناتها', () => {
  const d = okData();
  const s = sanitizeBackup(d);
  assert.deepEqual(s.txs, d.txs);
  assert.deepEqual(s.attachments, d.attachments);
  assert.deepEqual(s.contacts[0].creditLimit, d.contacts[0].creditLimit);
  assert.deepEqual(s.contacts[0].payTerm, d.contacts[0].payTerm);
  assert.deepEqual(s.kv[0].v, { ...d.kv[0].v, address: '' });
  assert.deepEqual(s.kv[1], d.kv[1]);
});

test('مسارات المرفقات في ملف مسترجَع لا تخرج من مجلد المرفقات', () => {
  for (const p of ['../../databases/x.db', 'attachments/../../shared_prefs/a.xml', '/data/data/com.x/y', 'attachments/..', 'backups/pool/x', 'file:///sdcard/a.pdf', null, 5]) {
    const r = safeAttachmentPath(p, '../a/b');
    assert.match(r, /^attachments\/[A-Za-z0-9_-]+\.[a-z0-9]+$/, String(p));
  }
  assert.equal(safeAttachmentPath('attachments/0b1c-22.pdf', 'x'), 'attachments/0b1c-22.pdf');
  const d = okData();
  d.attachments[0].path = '../../evil.js'; d.attachments[0].sha256 = '../x'; d.attachments[0].mime = 'text/html"><b'; d.attachments[0].thumb = 'https://evil.example/x.png';
  const a = sanitizeBackup(d).attachments[0];
  assert.equal(a.path, 'attachments/a1.bin'); assert.equal(a.sha256, ''); assert.equal(a.mime, 'application/octet-stream'); assert.equal(a.thumb, null);
});

test('صورة الشعار تُقبل بصيغة data:image فقط', () => {
  assert.equal(safeImageData('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(safeImageData('x" onerror="alert(1)'), '');
  assert.equal(safeImageData('data:image/png;base64,AA" onerror="alert(1)'), '');
  assert.equal(safeImageData('data:image/svg+xml;base64,AAAA'), '');
  assert.equal(safeImageData('https://evil.example/a.png'), '');
  assert.equal(safeImageData(undefined), '');
});

test('ملف فيه مبالغ أو عملات غير صالحة يُرفض كاملًا، والكائنات الدخيلة تُهمل', () => {
  for (const patch of [{ amount: '1000' }, { amount: NaN }, { effect: 1.5 }, { currency: '__proto__' }, { currency: 5 }, { id: '' }]) {
    const d = okData(); d.txs[0] = { ...d.txs[0], ...patch };
    assert.throws(() => sanitizeBackup(d), /تالف/, JSON.stringify(patch));
  }
  const d = okData();
  d.txs[0].note = { html: '<img src=x onerror=alert(1)>' };
  d.contacts[0].name = { a: 1 };
  const s = sanitizeBackup(d);
  assert.equal(s.txs[0].note, ''); assert.equal(s.contacts[0].name, '؟');
  assert.throws(() => sanitizeBackup({ ...okData(), txs: { length: 1 } }), /تالف/);
  const p = sanitizeBackup({ ...okData(), txs: JSON.parse(`[${JSON.stringify(okTx).slice(0, -1)},"__proto__":{"polluted":1}}]`) });
  assert.equal(p.txs[0].polluted, undefined); assert.equal({}.polluted, undefined);
});

test('مبالغ ملف الاستيراد: الفاصلة العشرية والسالب بكل أشكاله', () => {
  assert.equal(cellAmount('12,50'), 1250);
  assert.equal(cellAmount('1.250,50'), 125050);
  assert.equal(cellAmount('1,250.50'), 125050);
  assert.equal(cellAmount('1,250'), 125000);
  assert.equal(cellAmount('١٬٢٥٠٫٥'), 125050);
  assert.equal(cellAmount('−100'), -10000);
  assert.equal(cellAmount('100-'), -10000);
  assert.equal(cellAmount('(100)'), -10000);
  assert.equal(cellAmount('.5'), 50);
  assert.equal(cellAmount('–'), 0);
  assert.equal(cellAmount('abc'), null);
});

test('حقول الأيام والمبالغ الصغيرة تقبل الأرقام العربية والأردية', () => {
  assert.equal(digitsInt('٤٥'), 45);
  assert.equal(digitsInt('۴۵ يوم'), 45);
  assert.equal(digitsInt(''), 0);
  assert.equal(amountText('١٢٫٥ ر.س'), '12٫5.');
  assert.equal(parseAmount(amountText('12,50')).cents, 1250);
  assert.equal(parseAmount(amountText('١٢٫٥')).cents, 1250);
  assert.equal(parseAmount(amountText('1,500')).cents, 150000);
});

test('رقم محلي قصير يبدأ بأرقام مفتاح الدولة لا يُعد دوليًا', () => {
  assert.equal(intlPhone('96512345', '965'), '96596512345'); // الكويت
  assert.equal(intlPhone('96812345', '968'), '96896812345'); // عُمان
  assert.equal(intlPhone('96551234567', '965'), '96551234567');
  assert.equal(intlPhone('966501234567', '966'), '966501234567');
});

test('سقف الدين: الرصيد المقدّم للعميل يُستهلك قبل احتساب الدين', () => {
  const c = { creditLimit: { amount: 100000, currency: 'SAR' } };
  assert.equal(creditState(c, { SAR: -500000 }, 120000).over, 0);
  assert.equal(creditState(c, { SAR: -50000 }, 170000).over, 20000);
  assert.equal(creditState(c, { SAR: 90000 }, 20000).over, 10000);
  assert.equal(creditState(c, { SAR: -50000 }).used, 0);
});

// ---------- الإشعارات ----------
test('الإشعارات: نقل الإعدادات القديمة ورفض القيم الفاسدة', () => {
  const old = normalizeReminders({ enabled: true, hour: 18, dayBefore: false, overdue: false, hideDetails: true });
  assert.deepEqual([old.times, old.beforeOn, old.lateOn, old.hideDetails], [['18:00'], false, false, true]);
  const def = normalizeReminders(undefined);
  assert.deepEqual([def.times, def.beforeOn, def.before, def.lateOn, def.late, def.enabled, def.days.length], [['09:00'], true, 1, true, 'every3', true, 7]);
  const bad = normalizeReminders({ times: ['25:00', '9:00', '<x>', '17:30', '08:15', '17:30'], late: 'x', before: 99, weeklyDay: 9, dailyTime: '99:99', idle: 7, days: [9, 'x', 5, 5, -1] });
  assert.deepEqual(bad.days, [5]);
  assert.equal(normalizeReminders({ days: [] }).days.length, 7);
  assert.deepEqual([bad.times, bad.late, bad.before, bad.weeklyDay, bad.dailyTime, bad.idle], [['08:15', '17:30'], 'every3', 1, 0, '21:00', 30]);
  assert.equal(normalizeReminders({ times: ['01:00', '02:00', '03:00', '04:00', '05:00'] }).times.length, 4);
});

const DUE = (p) => ({ txId: 't', contactId: 'c', name: 'أحمد', dir: 'me', currency: 'SAR', i: 1, n: 1, remaining: 1000, due: '2026-12-20', ...p });
const NOW = new Date(2026, 11, 28, 8, 0);
const plan = (r, p = {}) => planReminders({ r: normalizeReminders(r), now: NOW, ...p });
const days = (l, k) => l.filter((e) => e.kind === k).map((e) => e.day);

test('الإشعارات: المتأخرون يتكررون حسب الاختيار حتى السداد', () => {
  assert.equal(days(plan({ late: 'daily' }, { dues: [DUE()], horizon: 9 }), 'late').length, 10);
  const e3 = days(plan({ late: 'every3' }, { dues: [DUE()], horizon: 29 }), 'late');
  assert.equal(e3.length, 10);
  assert.deepEqual(e3.slice(1).map((d, i) => (new Date(d) - new Date(e3[i])) / 864e5), Array(9).fill(3));
  const w = days(plan({ late: 'weekly' }, { dues: [DUE()], horizon: 30 }), 'late');
  assert.ok(w.length >= 4 && w.every((d) => new Date(`${d}T12:00`).getDay() === 0));
  assert.equal(days(plan({ late: 'once' }, { dues: [DUE()] }), 'late').length, 0); // تأخر من قبل
  assert.deepEqual(days(plan({ late: 'once' }, { dues: [DUE({ due: '2026-12-30' })] }), 'late'), ['2026-12-31']);
  assert.equal(days(plan({ lateOn: false }, { dues: [DUE()] }), 'late').length, 0);
  assert.equal(days(plan({ late: 'daily' }, { dues: [DUE({ remaining: 0 })] }), 'late').length, 0); // سُدّد
});

test('الإشعارات: أول يوم تأخر يصل دائمًا، والمتأخرون يُجمعون في إشعار واحد', () => {
  const l = plan({ late: 'weekly', beforeOn: false, due: false }, { dues: [DUE({ due: '2026-12-29' }), DUE({ contactId: 'd', due: '2026-12-01' }), DUE({ contactId: 's', dir: 'on', due: '2026-12-01' })], horizon: 3 });
  const d30 = l.filter((e) => e.day === '2026-12-30');
  assert.equal(d30.length, 1);
  assert.equal(d30[0].items.length, 2); // العميلان معًا، والمورد ليس في يومه
});

test('الإشعارات: الأوقات المختارة، والوقت الذي مضى لا يُجدول', () => {
  const l = plan({ times: ['07:00', '09:30', '17:00'], late: 'daily' }, { dues: [DUE()], horizon: 1 });
  assert.deepEqual(l.map((e) => `${e.day} ${e.at.getHours()}:${e.at.getMinutes()}`), ['2026-12-28 9:30', '2026-12-28 17:0', '2026-12-29 7:0', '2026-12-29 9:30', '2026-12-29 17:0']);
  assert.ok(l.every((e) => e.at > NOW));
});

test('الإشعارات: قبل الموعد ويومه، والموردون يمكن إيقافهم', () => {
  const dues = [DUE({ due: '2027-01-05' }), DUE({ contactId: 's', dir: 'on', due: '2027-01-05' })];
  const l = plan({ before: 3, lateOn: false }, { dues });
  assert.deepEqual(l.map((e) => [e.kind, e.dir, e.day]), [['before', 'me', '2027-01-02'], ['before', 'on', '2027-01-02'], ['due', 'me', '2027-01-05'], ['due', 'on', '2027-01-05']]);
  assert.ok(plan({ suppliers: false }, { dues }).every((e) => e.dir === 'me'));
  assert.equal(plan({ enabled: false }, { dues }).length, 0);
});

test('الإشعارات: ديون بلا موعد، والمتكررة، والمسائي، والأسبوعي، والنسخ، والحد الأقصى', () => {
  const idle = [{ contactId: 'c', name: 'x', sums: { SAR: 5 }, base: '2026-12-10' }];
  assert.deepEqual(days(plan({ idle: 30 }, { idle }), 'idle'), ['2027-01-09', '2027-02-08']);
  assert.equal(days(plan({ idleOn: false }, { idle }), 'idle').length, 0);
  assert.deepEqual(days(plan({}, { recs: [{ id: 'r', nextDue: '2026-12-20' }] }), 'recurring'), ['2026-12-28']); // موعد فات ولم يُسجَّل
  assert.equal(days(plan({ daily: true }, {}), 'daily')[0], '2026-12-28');
  assert.equal(days(plan({ daily: true }, { hasEntryToday: true }), 'daily')[0], '2026-12-29');
  const w = days(plan({ weekly: true, weeklyDay: 4 }, {}), 'weekly');
  assert.ok(w.length >= 6 && w.every((d) => new Date(`${d}T12:00`).getDay() === 4));
  assert.deepEqual(days(plan({}, { backupBase: new Date(2026, 11, 28) }), 'backup'), ['2027-01-11']);
  assert.equal(plan({ late: 'daily', times: ['09:00', '12:00', '15:00', '18:00'] }, { dues: [DUE()], limit: 60 }).length, 60);
});

test('الإشعارات: أيام الراحة لا يصل فيها شيء، ولا يضيع ما يقع فيها', () => {
  const workdays = [0, 1, 2, 3, 4, 6]; // بلا الجمعة
  const fri = '2027-01-01';
  const l = plan({ days: workdays, late: 'once', before: 2 }, { dues: [DUE({ due: fri }), DUE({ contactId: 'x', due: '2026-12-31' })] });
  assert.ok(l.every((e) => e.at.getDay() !== 5));
  assert.deepEqual(l.map((e) => [e.kind, e.items[0].due, e.day, e.days]), [
    ['before', '2026-12-31', '2026-12-29', 2], ['before', fri, '2026-12-30', 2],
    ['due', '2026-12-31', '2026-12-31', 0], ['due', fri, '2026-12-31', 1], // موعد الجمعة يُذكَّر به الخميس
    ['late', '2026-12-31', '2027-01-02', undefined], // تأخر الجمعة يصل السبت
  ].map((x) => x));
  assert.ok(plan({ days: workdays, late: 'daily', daily: true }, { dues: [DUE()], recs: [{ id: 'r', nextDue: fri }] }).every((e) => e.at.getDay() !== 5));
  assert.deepEqual(days(plan({ days: workdays }, { recs: [{ id: 'r', nextDue: fri }] }), 'recurring'), ['2027-01-02']);
  // يوم واحد في الأسبوع: لا يضيع دين ولا يتكرر
  const one = plan({ days: [1], late: 'once', beforeOn: false, times: ['09:00'] }, { dues: [0, 1, 2, 3, 4, 5, 6].map((k) => DUE({ contactId: `c${k}`, due: `2027-01-0${k + 4 > 9 ? 9 : k + 4}` })) });
  const seen = one.filter((e) => e.kind === 'late').flatMap((e) => e.items.map((x) => x.contactId)).sort();
  assert.deepEqual(seen, ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
});

// ---------- البيع النقدي والسحب (1.8.0) ----------
import { drawOf, isCashType, debtTypeOf, cashTypeOf } from '../src/core/ledger.js';

test('cash sale does not change the balance and is not a debt', () => {
  assert.equal(effectFor('cash_me', 50000), 0);
  assert.equal(effectFor('cash_on', 50000), 0);
  assert.ok(isCashType('cash_me') && isCashType('cash_on') && !isCashType('debt_me') && !isCashType('received'));
  assert.equal(debtTypeOf('cash_me'), 'debt_me'); assert.equal(debtTypeOf('cash_on'), 'debt_on'); assert.equal(debtTypeOf('paid'), 'paid');
  assert.equal(cashTypeOf('debt_on'), 'cash_on'); assert.equal(cashTypeOf('received'), 'received');
  const list = [tx('debt_me', 60000), tx('cash_me', 100000), tx('received', 20000)];
  assert.equal(balanceOf(list).SYP, 40000);
  const a = analyzeContact(list);
  assert.equal(a.open.length, 1); // النقدي ليس دينًا مفتوحًا
  assert.equal(a.open[0].remaining, 40000);
  assert.equal(a.count, 3);
  assert.equal(detectClosure({ SYP: 40000 }, { SYP: 40000 }), null); // لا تصفير بسبب بيع نقدي
});

test('drawOf: cash + credit per side, paid-now counted as cash, period filter', () => {
  const jan = (d) => new Date(Date.UTC(2026, 0, d, 9)).toISOString();
  const feb = (d) => new Date(Date.UTC(2026, 1, d, 9)).toISOString();
  const list = [
    tx('cash_me', 700000, 'SYP', { occurredAt: jan(3) }),
    { ...tx('debt_me', 60000, 'SYP', { occurredAt: jan(5) }), paidNow: 40000 }, // اشترى بـ1000 ودفع 400
    tx('debt_me', 490000, 'SYP', { occurredAt: jan(9) }),
    tx('received', 300000, 'SYP', { occurredAt: jan(20) }),
    tx('cash_me', 999, 'SYP', { occurredAt: feb(2) }),
    tx('debt_on', 5000, 'SYP', { occurredAt: jan(7) }),
    tx('cash_on', 2500, 'SYP', { occurredAt: jan(8) }),
    tx('paid', 1000, 'SYP', { occurredAt: jan(9) }),
    tx('cash_me', 12300, 'USD', { occurredAt: jan(4) }),
    { ...tx('cash_me', 55555, 'SYP', { occurredAt: jan(6) }), status: 'void' },
    tx('opening', 77777, 'SYP', { occurredAt: jan(1), direction: 'me' }),
  ];
  const inJan = (x) => x.occurredAt >= jan(1) && x.occurredAt < feb(1);
  const d = drawOf(list, inJan);
  assert.deepEqual(d.SYP.me, { cash: 740000, credit: 550000, total: 1290000, paid: 300000, count: 3 });
  assert.deepEqual(d.SYP.on, { cash: 2500, credit: 5000, total: 7500, paid: 1000, count: 2 });
  assert.deepEqual(d.USD.me, { cash: 12300, credit: 0, total: 12300, paid: 0, count: 1 });
  assert.equal(drawOf(list).SYP.me.total, 1290000 + 999); // بلا مدة: كل الحركات
  assert.equal(drawOf([]).SYP, undefined);
  // الرصيد لا يتأثر بالنقدي ولا بالمدفوع عند الشراء
  assert.equal(balanceOf(list).SYP, 77777 + 60000 + 490000 - 300000 - 5000 + 1000);
});

test('statement: cash rows have no effect, draw totals per period, hideCash keeps balances', () => {
  const d = (n) => new Date(Date.UTC(2026, 2, n, 9)).toISOString();
  const list = [
    tx('debt_me', 100000, 'SYP', { occurredAt: d(1) }),
    tx('cash_me', 250000, 'SYP', { occurredAt: d(2) }),
    { ...tx('debt_me', 30000, 'SYP', { occurredAt: d(3) }), paidNow: 20000 },
    tx('received', 50000, 'SYP', { occurredAt: d(4) }),
  ];
  const st = buildStatement(list, { currency: 'SYP' });
  const s = st.sections[0];
  assert.equal(s.closing, 80000);
  assert.equal(s.rows.length, 4);
  assert.equal(s.rows[1].effect, 0);
  assert.equal(s.rows[1].running, 100000); // الرصيد الجاري لا يتحرك عند البيع النقدي
  assert.deepEqual(s.draw.me, { cash: 270000, credit: 130000, total: 400000, paid: 50000, count: 3 });
  const hid = buildStatement(list, { currency: 'SYP', hideCash: true });
  assert.equal(hid.sections[0].rows.length, 3);
  assert.equal(hid.sections[0].closing, 80000);
  assert.equal(hid.filtered, false); // إخفاء النقدي ليس فلترة للكشف
  assert.equal(hid.sections[0].draw.me.total, 400000);
  // المدة: بيع نقدي خارجها لا يُحسب في سحبها
  const part = buildStatement(list, { currency: 'SYP', period: { kind: 'range', from: '2026-03-03', to: '2026-03-31' } });
  assert.equal(part.sections[0].opening, 100000);
  assert.deepEqual(part.sections[0].draw.me, { cash: 20000, credit: 30000, total: 50000, paid: 50000, count: 1 });
});

test('sentence: "نقدي" with buy/sell becomes a cash sale; loans stay debts', () => {
  const ctx = { contacts: [{ id: 'c1', name: 'أحمد', kind: 'customer' }, { id: 's1', name: 'خالد', kind: 'supplier' }], categories: [], currencies: ['SAR'] };
  const ps = (s) => parseSentence(s, ctx);
  let r = ps('أحمد اشترى 500 نقدي');
  assert.deepEqual([r.kind, r.type, r.amount, r.contactId], ['tx', 'cash_me', 50000, 'c1']);
  r = ps('بعت أحمد 750 نقدا');
  assert.deepEqual([r.type, r.amount, r.contactId], ['cash_me', 75000, 'c1']);
  r = ps('اشتريت من خالد 300 كاش');
  assert.deepEqual([r.type, r.amount, r.contactId], ['cash_on', 30000, 's1']);
  r = ps('أحمد 200 نقدي');
  assert.deepEqual([r.type, r.sure], ['cash_me', true]);
  r = ps('خالد 200 نقدي');
  assert.equal(r.type, 'cash_on');
  r = ps('بيع نقدي لأحمد 120');
  assert.deepEqual([r.type, r.amount, r.note], ['cash_me', 12000, '']);
  // بلا «نقدي» يبقى كما كان
  assert.equal(ps('أحمد اشترى 500').type, 'debt_me');
  assert.equal(ps('دين على أحمد 200 ثمن سكر').type, 'debt_me');
  // القبض والدفع نقدًا يبقيان سدادًا، والسلفة النقدية تبقى دينًا
  assert.equal(ps('استلمت من أحمد 100 نقدا').type, 'received');
  assert.equal(ps('دفعت إلى خالد 1000 نقدي').type, 'paid');
  assert.equal(ps('سلفة نقدية لأحمد 500').type, 'debt_me');
  assert.equal(ps('استلف أحمد 500 نقدي').type, 'debt_me');
  // «نقدي» لا تتسرب إلى الملاحظة
  assert.equal(ps('أحمد اشترى 500 نقدي').note, '');
  // مصروف نقدي يبقى مصروفًا
  assert.equal(ps('مصروف كهرباء 150 نقدي').kind, 'expense');
});

test('backup restore keeps paid-now only when it is a positive integer', () => {
  const now = new Date().toISOString();
  const mk = (id, extra) => ({ id, ref: 1, contactId: 'c1', type: 'debt_me', currency: 'SAR', amount: 100, effect: 100, occurredAt: now, createdAt: now, status: 'active', note: '', ...extra });
  const out = sanitizeBackup({ contacts: [], kv: [], txs: [
    mk('a', { paidNow: 40000, nowBox: true }), mk('b', { paidNow: '40000', nowBox: true }), mk('c', { paidNow: 12.5 }), mk('d', { paidNow: 500, nowBox: 'yes' }),
    { ...mk('e'), type: 'cash_me', effect: 0, cash: true },
  ] }).txs;
  assert.deepEqual(out.map((x) => [x.paidNow, x.nowBox]), [[40000, true], [undefined, undefined], [undefined, undefined], [500, undefined], [undefined, undefined]]);
  assert.deepEqual([out[4].type, out[4].effect, out[4].cash], ['cash_me', 0, true]);
});
