// الإحصائيات: شهر أو سنة أو مدة، للكل أو للعملاء أو للموردين أو لشخص واحد، مع رسوم بيانية وتصدير
import { html, useState, useMemo } from '../h.js';
import { Icon } from '../icons.js';
import { t, isEn } from '../i18n.js';
import { S, isOwner, business, expensesIn, exchangesList, settings, fxProfit } from '../../data/store.js';
import { useStore, Header, Chips, Seg, Money, Avatar, curShort, curName, KIND_LABEL, DateInput } from '../components.js';
import { go, actionSheet } from '../nav.js';
import { fmtDate, monthLabel, monthName, dayKey, addDays, nowISO, parseDay } from '../../core/util.js';
import { fmt, activeCurrencies } from '../../core/money.js';
import { isActive } from '../../core/ledger.js';
import { NotAllowed } from './common.js';
import { exportReport } from './reports.js';
import { pickContact } from './forms.js';
import { CHART_COLORS as CC } from '../charts.js';
import { fillTemplate } from './statement.js';
import { initPeriod, bounds, periodText, PeriodPicker } from '../period.js';
import { pct } from './draw.js';

const pad = (n) => String(n).padStart(2, '0');

/** تقسيم الفترة إلى أعمدة: أيام للشهر، أشهر للسنة، وحسب الطول للمدة */
function buckets(start, end) {
  const days = Math.round((end - start) / 864e5) + 1;
  const out = [];
  if (days <= 31) {
    for (let d = new Date(start); d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      const s = new Date(d); const e = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
      out.push({ s, e, label: String(d.getDate()) });
    }
  } else if (days <= 120) {
    for (let d = new Date(start); d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7)) {
      const e = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6, 23, 59, 59, 999);
      out.push({ s: new Date(d), e: e > end ? end : e, label: `${d.getDate()}/${d.getMonth() + 1}` });
    }
  } else {
    for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const e = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
      out.push({ s: d < start ? start : new Date(d), e: e > end ? end : e, label: days > 400 ? `${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}` : isEn() ? monthName(d.getMonth()).slice(0, 3) : String(d.getMonth() + 1) });
    }
  }
  return out;
}

const SCOPES = [
  { v: 'all', l: 'الكل' },
  { v: 'customers', l: 'العملاء' },
  { v: 'suppliers', l: 'الموردون' },
  { v: 'oneCustomer', l: 'عميل واحد' },
  { v: 'oneSupplier', l: 'مورد واحد' },
];

function inScope(c, scope, oneId) {
  if (scope === 'all') return true;
  if (scope === 'customers') return c.kind === 'customer' || c.kind === 'both';
  if (scope === 'suppliers') return c.kind === 'supplier' || c.kind === 'both';
  return c.id === oneId;
}

/** كل حسابات الإحصائيات (دالة نقية على البيانات الحالية) */
export function computeStats({ period, scope, oneId, cur }) {
  const contacts = [...S.contacts.values()].filter((c) => inScope(c, scope, oneId));
  const ids = new Set(contacts.map((c) => c.id));
  const { start, end } = bounds(period);
  const startISO = start ? start.toISOString() : null;
  const endISO = end ? end.toISOString() : null;
  const all = [...S.txs.values()].filter((x) => isActive(x) && ids.has(x.contactId) && x.currency === cur).sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : 0));
  const inP = (x) => (!startISO || x.occurredAt >= startISO) && (!endISO || x.occurredAt <= endISO);
  const sums = { debt_me: 0, debt_on: 0, received: 0, paid: 0, discount: 0, opening_me: 0, opening_on: 0, cash_me: 0, cash_on: 0 };
  const per = new Map();
  const bal = new Map();
  const balAt = () => { let me = 0; let on = 0; for (const v of bal.values()) { if (v > 0) me += v; else on -= v; } return { me, on }; };
  let first = start;
  if (!first) first = all.length ? new Date(all[0].occurredAt) : new Date();
  const last = end || new Date();
  const B = buckets(new Date(first.getFullYear(), first.getMonth(), first.getDate()), last);
  const series = { debt_me: B.map(() => 0), received: B.map(() => 0), debt_on: B.map(() => 0), paid: B.map(() => 0), balMe: B.map(() => 0), balOn: B.map(() => 0) };
  let opening = { me: 0, on: 0 };
  let bi = 0;
  let count = 0;
  const active = new Set();
  const flushTo = (iso) => {
    while (bi < B.length && B[bi].e.toISOString() < iso) {
      const b = balAt(); series.balMe[bi] = b.me; series.balOn[bi] = b.on; bi++;
    }
  };
  for (const x of all) {
    if (startISO && x.occurredAt < startISO) { bal.set(x.contactId, (bal.get(x.contactId) || 0) + x.effect); continue; }
    if (startISO && !opening.done) { opening = { ...balAt(), done: true }; }
    if (endISO && x.occurredAt > endISO) break;
    if (!startISO && !opening.done) opening = { me: 0, on: 0, done: true };
    flushTo(x.occurredAt);
    bal.set(x.contactId, (bal.get(x.contactId) || 0) + x.effect);
    count++;
    active.add(x.contactId);
    // السحب: me ما اشتراه منك (نقدًا وآجلًا)، on ما اشتريته منه
    const p = per.get(x.contactId) || { debts: 0, pays: 0, disc: 0, me: { cash: 0, credit: 0 }, on: { cash: 0, credit: 0 } };
    const k = x.type === 'opening' ? (x.direction === 'on' ? 'opening_on' : 'opening_me') : x.type === 'settle' ? 'discount' : x.type;
    sums[k] = (sums[k] || 0) + x.amount;
    if (x.type === 'debt_me' || x.type === 'debt_on') {
      const d = x.type === 'debt_me' ? p.me : p.on;
      d.credit += x.amount;
      if (x.paidNow) { d.cash += x.paidNow; sums[x.type === 'debt_me' ? 'cash_me' : 'cash_on'] += x.paidNow; }
    } else if (x.type === 'cash_me') p.me.cash += x.amount;
    else if (x.type === 'cash_on') p.on.cash += x.amount;
    if (x.type === 'debt_me' || x.type === 'debt_on' || x.type === 'opening') p.debts += x.amount;
    else if (x.type === 'received' || x.type === 'paid') p.pays += x.amount;
    else if (x.type === 'settle') p.disc += x.amount;
    per.set(x.contactId, p);
    if (bi < B.length && series[x.type]) series[x.type][bi] += x.amount;
  }
  if (!opening.done) opening = { ...balAt(), done: true };
  flushTo('9999');
  const closing = balAt();
  // الأرصدة لكل شخص: أول المدة وآخرها
  const rows = [];
  const openBy = new Map();
  const closeBy = new Map();
  for (const x of all) {
    if (startISO && x.occurredAt < startISO) openBy.set(x.contactId, (openBy.get(x.contactId) || 0) + x.effect);
    if (!endISO || x.occurredAt <= endISO) closeBy.set(x.contactId, (closeBy.get(x.contactId) || 0) + x.effect);
  }
  for (const c of contacts) {
    const o = openBy.get(c.id) || 0;
    const cl = closeBy.get(c.id) || 0;
    const p = per.get(c.id);
    if (!p && !o && !cl) continue;
    rows.push({ c, opening: o, closing: cl, debts: p?.debts || 0, pays: p?.pays || 0, disc: p?.disc || 0, me: p?.me || { cash: 0, credit: 0 }, on: p?.on || { cash: 0, credit: 0 } });
  }
  rows.sort((a, b) => Math.abs(b.closing) - Math.abs(a.closing));
  // ترتيب السحب: من الأكثر إلى الأقل، للعملاء (ما اشتروه منك) وللموردين (ما اشتريته منهم)
  const rank = (side) => rows.map((r) => ({ c: r.c, cash: r[side].cash, credit: r[side].credit, total: r[side].cash + r[side].credit })).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  const draw = { me: rank('me'), on: rank('on') };
  // المصاريف وتحويل العملة تخص المحل كله
  let expenses = 0;
  const exch = { out: 0, in: 0, n: 0 };
  if (scope === 'all') {
    for (const e of expensesIn(startISO, endISO, { book: 'shop' })) if (e.currency === cur) expenses += e.amount; // الشخصية ليست من مصاريف المحل
    for (const x of exchangesList()) {
      if ((startISO && x.occurredAt < startISO) || (endISO && x.occurredAt > endISO)) continue;
      if (x.from === cur) { exch.out += x.amount; exch.n++; }
      if (x.to === cur) { exch.in += x.result; exch.n++; }
    }
  }
  return { B, series, sums, opening, closing, rows, draw, count, activeN: active.size, expenses, exch, startISO, endISO };
}

export function StatsScreen() {
  useStore();
  const [period, setPeriod] = useState(initPeriod());
  const [scope, setScope] = useState('all');
  const [oneId, setOneId] = useState(null);
  const [cur, setCur] = useState(activeCurrencies()[0]);
  if (!isOwner()) return html`<${Header} title=${t('الإحصائيات')} /><${NotAllowed} />`;
  const curs = activeCurrencies();
  const one = oneId ? S.contacts.get(oneId) : null;
  const needsOne = (scope === 'oneCustomer' || scope === 'oneSupplier') && !one;
  const st = needsOne ? null : computeStats({ period, scope, oneId, cur });
  const sym = curShort(cur);
  const money = (v) => `${fmt(v)} ${sym}`;

  const chooseScope = async (v) => {
    setScope(v);
    if (v === 'oneCustomer' || v === 'oneSupplier') {
      const id = await pickContact(v === 'oneCustomer' ? 'customer' : 'supplier');
      if (id) setOneId(id); else if (!oneId) setScope('all');
    }
  };

  const kpis = st ? [
    [t(one ? 'ديون جديدة عليه' : 'ديون جديدة عليهم'), st.sums.debt_me, CC.debt_me],
    [t('مقبوضات'), st.sums.received, CC.received],
    [t(one ? 'ديون جديدة له' : 'ديون جديدة لهم'), st.sums.debt_on, CC.debt_on],
    [t('مدفوعات'), st.sums.paid, CC.paid],
    [t('خصومات'), st.sums.discount, CC.discount],
    ...(st.sums.cash_me ? [[t('مبيعات نقدية'), st.sums.cash_me, CC.cash]] : []),
    ...(st.sums.cash_on ? [[t('مشتريات نقدية'), st.sums.cash_on, CC.cash]] : []),
    ...(scope === 'all' ? [[t('مصاريف'), st.expenses, CC.expense]] : []),
  ] : [];
  // قوائم السحب الظاهرة حسب النطاق: العملاء ما اشتروه منك، والموردون ما اشتريته منهم
  const drawLists = st ? [
    ...(scope !== 'suppliers' && scope !== 'oneSupplier' && st.draw.me.length ? [{ side: 'me', title: one ? t('سحب العميل') : t('ترتيب العملاء حسب السحب'), list: st.draw.me }] : []),
    ...(scope !== 'customers' && scope !== 'oneCustomer' && st.draw.on.length ? [{ side: 'on', title: one ? t('مشترياتي منه') : t('ترتيب الموردين حسب مشترياتي'), list: st.draw.on }] : []),
  ] : [];

  const buildDoc = (format, details) => {
    const b = business() || {};
    const scopeText = one ? `${t(KIND_LABEL[one.kind])}: ${one.name}` : t(SCOPES.find((x) => x.v === scope)?.l);
    const doc = {
      title: t('الإحصائيات'),
      header: { shop: b.name, shopSub: b.phone, docLines: [`${t('تاريخ الإصدار')}: ${fmtDate(nowISO(), { time: true })}`], info: [[t('الفترة'), periodText(period)], [t('النطاق'), scopeText], [t('العملة'), curName(cur)]] },
      sections: [],
    };
    doc.sections.push({
      title: t('الملخص'),
      summary: [[t(one ? 'الرصيد عليه أول المدة' : 'الرصيد عليهم أول المدة'), money(st.opening.me)], [t(one ? 'الرصيد عليه آخر المدة' : 'الرصيد عليهم آخر المدة'), money(st.closing.me)], [t(one ? 'الرصيد له أول المدة' : 'الرصيد لهم أول المدة'), money(st.opening.on)], [t(one ? 'الرصيد له آخر المدة' : 'الرصيد لهم آخر المدة'), money(st.closing.on)]],
      columns: [{ key: 'k', label: t('البند'), width: '60%', xw: 30 }, { key: 'v', label: t('المبلغ'), width: '40%', align: 'n', xw: 18 }],
      rows: [...kpis.map(([k, v]) => ({ cells: { k, v: money(v) }, raw: { v: v / 100 } })), { cells: { k: t('عدد الحركات'), v: String(st.count) } }, { cells: { k: t('الأشخاص النشطون'), v: String(st.activeN) } },
        ...(st.exch.n ? [{ cells: { k: t('صرف عملات: خرج'), v: money(st.exch.out) } }, { cells: { k: t('صرف عملات: دخل'), v: money(st.exch.in) } }] : [])],
    });
    if (scope === 'all') {
      const fx = fxProfit(st.startISO, st.endISO);
      if (fx.count) doc.sections.push({ title: t('أرباح الصرف'), summary: [[t('عدد عمليات الصرف'), String(fx.count)], [t('صافي أرباح الصرف'), `${fx.pnl < 0 ? '−' : ''}${fmt(Math.abs(fx.pnl))} ${curShort(fx.national)}`]] });
    }
    for (const d of drawLists) {
      const sum = d.list.reduce((a, r) => ({ cash: a.cash + r.cash, credit: a.credit + r.credit, total: a.total + r.total }), { cash: 0, credit: 0, total: 0 });
      doc.sections.push({
        title: d.title,
        columns: [{ key: 'name', label: t('الاسم'), width: '34%', xw: 26 }, { key: 'cash', label: t('نقدي'), width: '22%', align: 'n', xw: 14 }, { key: 'credit', label: t('آجل'), width: '22%', align: 'n', xw: 14 }, { key: 'total', label: t('الإجمالي'), width: '22%', align: 'n', xw: 14 }],
        rows: d.list.map((r) => ({ cells: { name: r.c.name, cash: fmt(r.cash), credit: fmt(r.credit), total: fmt(r.total) }, raw: { cash: r.cash / 100, credit: r.credit / 100, total: r.total / 100 } })),
        end: [[t('نقدي'), money(sum.cash)], [t('آجل'), money(sum.credit)], [t('الإجمالي'), money(sum.total)]],
      });
    }
    if (st.rows.length) {
      doc.sections.push({
        title: one ? one.name : t('الأرصدة حسب الشخص'),
        columns: [{ key: 'name', label: t('الاسم'), width: '28%', xw: 26 }, { key: 'o', label: t('أول المدة'), width: '18%', align: 'n', xw: 14 }, { key: 'd', label: t('ديون'), width: '18%', align: 'n', xw: 14 }, { key: 'p', label: t('تسديدات'), width: '18%', align: 'n', xw: 14 }, { key: 'c', label: t('آخر المدة'), width: '18%', align: 'n', xw: 14 }],
        rows: st.rows.map((r) => ({ cells: { name: r.c.name, o: fmt(r.opening, { signed: true }), d: fmt(r.debts), p: fmt(r.pays + r.disc), c: fmt(r.closing, { signed: true }) }, raw: { o: r.opening / 100, d: r.debts / 100, p: (r.pays + r.disc) / 100, c: r.closing / 100 } })),
      });
    }
    if (details) {
      const typeWord = (x) => ({ debt_me: t('دين عليه'), debt_on: t('دين له'), received: t('استلمت'), paid: t('دفع'), cash_me: t('بيع نقدي'), cash_on: t('شراء نقدي'), opening: t('رصيد سابق'), settle: t('خصم / تسوية') }[x.type]);
      // البيع النقدي لا يغيّر الرصيد: مبلغه يُكتب في الوصف، وكذلك ما دُفع نقدًا عند الشراء بالدين
      const cashNote = (x) => (x.type === 'cash_me' || x.type === 'cash_on' ? ` · ${fmt(x.amount)} ${sym}` : x.paidNow ? ` · ${t('دُفع نقدًا')} ${fmt(x.paidNow)}` : '');
      for (const r of st.rows) {
        const list = [...(S.byContact.get(r.c.id) || [])].filter((x) => isActive(x) && x.currency === cur && (!st.startISO || x.occurredAt >= st.startISO) && (!st.endISO || x.occurredAt <= st.endISO));
        if (!list.length) continue;
        doc.sections.push({
          title: `${r.c.name}`,
          columns: [{ key: 'dt', label: t('التاريخ'), width: '20%', xw: 14 }, { key: 'ty', label: t('النوع'), width: '30%', xw: 18 }, { key: 'db', label: t('مدين'), width: '25%', align: 'n', xw: 14 }, { key: 'cr', label: t('دائن'), width: '25%', align: 'n', xw: 14 }],
          rows: list.map((x) => ({ cells: { dt: fmtDate(x.occurredAt), ty: `${typeWord(x)}${cashNote(x)}${x.note ? ` · ${x.note}` : ''}`, db: x.effect > 0 ? fmt(x.effect) : '-', cr: x.effect < 0 ? fmt(-x.effect) : '-' }, raw: { db: x.effect > 0 ? x.effect / 100 : null, cr: x.effect < 0 ? -x.effect / 100 : null } })),
          end: [[t('أول المدة'), fmt(r.opening, { signed: true })], [t('آخر المدة'), `${fmt(r.closing, { signed: true })} ${sym}`]],
        });
      }
    }
    return doc;
  };

  const doExport = async () => {
    const v = await actionSheet(t('تصدير الإحصائيات'), [
      { value: 'pdf', label: 'PDF', icon: 'file' },
      { value: 'pdfd', label: t('PDF مع تفاصيل حركات كل شخص'), icon: 'file' },
      { value: 'xlsx', label: 'Excel', icon: 'sheet' },
    ]);
    if (!v || !st) return;
    const format = v === 'xlsx' ? 'xlsx' : 'pdf';
    const doc = buildDoc(format, v === 'pdfd' || v === 'xlsx');
    const waText = one ? fillTemplate(t(settings().waTemplates.statement), { name: one.name, period: periodText(period) }) : '';
    exportReport(format, doc, `${t('الإحصائيات')} - ${one ? one.name : t(SCOPES.find((x) => x.v === scope)?.l)} - ${periodText(period)}`, { contact: one, waText });
  };

  return html`<${Header} title=${t('الإحصائيات')} actions=${st && html`<button class="iconbtn" aria-label=${t('تصدير')} onClick=${doExport}><${Icon} name="share" /></button>`} />
    <div class="scroll"><div class="page">
      <${PeriodPicker} value=${period} onChange=${setPeriod} />
      <div class="mt8"><${Chips} value=${scope} onChange=${chooseScope} options=${SCOPES.map((x) => ({ v: x.v, l: t(x.l) }))} /></div>
      ${(scope === 'oneCustomer' || scope === 'oneSupplier') && html`<button class="card row mt8" style="width:100%;padding:10px 14px;text-align:start" onClick=${() => chooseScope(scope)}>
        ${one ? html`<${Avatar} name=${one.name} size=${36} /><div class="grow bold wrapname">${one.name}</div><span class="small" style="color:var(--primary);font-weight:700">${t('تغيير')}</span>` : html`<${Icon} name="user" /><div class="grow">${t('اختر الشخص')}</div>`}
      </button>`}
      ${curs.length > 1 && html`<div class="mt8"><${Chips} value=${cur} onChange=${setCur} options=${curs.map((c) => ({ v: c, l: curName(c) }))} /></div>`}

      ${st && html`
        <div class="stat-grid mt12">${kpis.map(([k, v, col]) => html`<div class="stat"><span class="sbar" style=${`background:${col}`}></span><div class="tiny muted">${k}</div><div class="bold num">${fmt(v)} <small class="muted">${sym}</small></div></div>`)}</div>
        <div class="card mt12" style="padding:10px 14px">
          <div class="row between"><span class="small">${t(one ? 'الرصيد عليه' : 'الرصيد عليهم')}</span><span class="small muted">${fmt(st.opening.me)} ← <b class="num" style="color:var(--me)">${fmt(st.closing.me)}</b> ${sym}</span></div>
          <div class="row between mt8"><span class="small">${t(one ? 'الرصيد له' : 'الرصيد لهم')}</span><span class="small muted">${fmt(st.opening.on)} ← <b class="num" style="color:var(--on)">${fmt(st.closing.on)}</b> ${sym}</span></div>
          <div class="tiny muted mt8">${t('{n} حركة', { n: st.count })} · ${t('{n} شخص', { n: st.activeN })}${st.exch.n ? ` · ${t('صرف عملات')}: ${t('خرج')} ${fmt(st.exch.out)} / ${t('دخل')} ${fmt(st.exch.in)}` : ''}</div>
        </div>
        ${!st.count && html`<div class="card mt12 muted center small">${t('لا توجد حركات في هذه الفترة')}</div>`}
        ${scope === 'all' && html`<${FxStat} startISO=${st.startISO} endISO=${st.endISO} />`}
        ${drawLists.map((d) => html`<div class="sec-title"><h2>${d.title}</h2></div>
          <div class="list">${d.list.slice(0, 100).map((r, i) => html`<button class="item" onClick=${() => go('person', { id: r.c.id })}>
            ${!one && html`<span class="rankn num">${i + 1}</span>`}
            <div class="grow"><div class="t1 wrapname">${r.c.name}</div>
              <div class="t2">${t('نقدي')} ${fmt(r.cash)} · ${t('آجل')} ${fmt(r.credit)}</div>
              <div class="dbar cash thin mt4"><i style=${`width:${pct(r.cash, r.total)}%`}></i></div>
              <div class="dbar credit thin"><i style=${`width:${pct(r.credit, r.total)}%`}></i></div></div>
            <div class="end"><span class="num bold">${fmt(r.total)}</span><span class="tiny muted">${sym}</span></div></button>`)}</div>`)}
        ${st.rows.length > 0 && html`<div class="sec-title"><h2>${one ? t('ملخص الحساب') : t('الأرصدة حسب الشخص')}</h2></div>
          <div class="list">${st.rows.slice(0, 100).map((r) => html`<button class="item" onClick=${() => go('person', { id: r.c.id })}>
            <${Avatar} name=${r.c.name} /><div class="grow"><div class="t1 wrapname">${r.c.name}</div><div class="t2">${t('ديون')} ${fmt(r.debts)} · ${t('تسديدات')} ${fmt(r.pays + r.disc)}</div></div>
            <div class="end"><span class="num bold" style=${`color:${r.closing > 0 ? 'var(--me)' : r.closing < 0 ? 'var(--on)' : 'inherit'}`}>${fmt(Math.abs(r.closing))}</span><span class="tiny muted">${r.closing > 0 ? t('عليه') : r.closing < 0 ? t('له') : ''}</span></div></button>`)}</div>`}
        ${one && html`<button class="btn outline block mt12" onClick=${() => go('statement', { contactId: one.id })}><${Icon} name="file" size=${20} />${t('كشف حساب كامل لـ{name}', { name: one.name })}</button>`}
        <button class="btn primary block mt12" onClick=${doExport}><${Icon} name="share" size=${20} />${one ? t('تصدير وإرسال للعميل أو حفظ') : t('تصدير التقرير (PDF / Excel)')}</button>
        <div class="tiny muted mt8" style="padding:0 4px">${t('المبالغ محسوبة بعملة الدين؛ التسديد بعملة أخرى يُحسب بقيمته المكافئة.')}</div>`}
    </div></div>`;
}

/** أرباح الصرف خلال الفترة */
function FxStat({ startISO, endISO }) {
  const fx = fxProfit(startISO, endISO);
  if (!fx.count) return null;
  return html`<button class="card mt12 row" style="gap:10px;width:100%;text-align:start" onClick=${() => go('exchange')}>
    <span class="tico debt_me"><${Icon} name="coins" size=${20} /></span>
    <span class="grow"><b class="small">${t('أرباح الصرف')}</b><div class="tiny muted">${t('{n} عملية صرف', { n: fx.count })}${fx.unmatched ? ` · ${t('{n} بكمية أكبر من رصيدك', { n: fx.unmatched })}` : ''}</div></span>
    <b class="num" style=${`color:var(${fx.pnl >= 0 ? '--me' : '--danger'})`}>${fx.pnl < 0 ? '−' : ''}${fmt(Math.abs(fx.pnl))} ${curShort(fx.national)}</b>
  </button>`;
}
