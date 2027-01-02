// التقارير الضرورية فقط، مع إمكانية فتح تفاصيل كل رقم والتصدير PDF وExcel
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, analysis, homeTotals, isOwner, business, expensesIn, settings, txsOf } from '../../data/store.js';
import { useStore, Header, Chips, Seg, Empty, Bal, Money, Avatar, curShort, curName, typeLabel, MenuItem, TypeIcon, DateInput } from '../components.js';
import { go, actionSheet, toast, toastError, withBusy, openSheet, SheetHead } from '../nav.js';
import { fmtDate, monthLabel, monthRange, dayKey, daysBetween, safeFileName, nowISO } from '../../core/util.js';
import { fmt, activeCurrencies } from '../../core/money.js';
import { writeTemp } from '../../platform/files.js';
import { saveFileAs, shareFiles, shareToWhatsApp } from '../../platform/native.js';
import { langDir } from '../i18n.js';
import { NotAllowed, dueLabel, daysText } from './common.js';
import { catName } from './expenses.js';

/** اتجاه المستند وتذييله الموحّد */
export function finishDoc(doc) {
  doc.dir = doc.dir || langDir();
  doc.footerText = doc.footerText || `\u2068${business()?.name || ''}\u2069 · \u2068${t('دفتر الديون والمصاريف YUSR')}\u2069`;
  doc.pageLabel = t('صفحة {i} من {n}');
  return doc;
}

/** تصدير تقرير: يعرض خيارات الحفظ أو المشاركة */
export async function exportReport(format, doc, baseName, { contact = null, waText = '' } = {}) {
  try {
    finishDoc(doc);
    const name = safeFileName(`${baseName} - ${dayKey()}`);
    let file;
    let extra = [];
    if (format === 'image') {
      const { renderDocument } = await import('../../export/pdf.js');
      const r = await withBusy(t('جارٍ تجهيز الملف…'), (setP) => renderDocument(doc, { onProgress: (p) => setP(p), images: true }));
      const files = [];
      for (let i = 0; i < r.images.length; i++) files.push(await writeTemp(`${name}${r.images.length > 1 ? ` - ${i + 1}` : ''}.jpg`, new Uint8Array(await r.images[i].arrayBuffer()), 'image/jpeg'));
      [file, ...extra] = files;
    } else if (format === 'xlsx') {
      const { documentToXlsx, XLSX_MIME } = await import('../../export/excel.js');
      file = await writeTemp(`${name}.xlsx`, documentToXlsx(doc), XLSX_MIME);
    } else {
      const { renderDocument } = await import('../../export/pdf.js');
      const r = await withBusy(t('جارٍ تجهيز الملف…'), (setP) => renderDocument(doc, { onProgress: (p) => setP(p) }));
      file = await writeTemp(`${name}.pdf`, r.pdf, 'application/pdf');
    }
    const how = await actionSheet(file.name, [
      contact && { value: 'wa', label: t('إرسال إلى {name} عبر واتساب', { name: contact.name }), sub: contact.phone || t('بدون رقم: اختر المستلم داخل واتساب'), icon: 'whatsapp' },
      { value: 'save', label: t('حفظ على الجوال'), icon: 'download' },
      { value: 'share', label: t('مشاركة'), icon: 'share' },
    ]);
    if (how === 'save') { for (const f of [file, ...extra]) await saveFileAs(f); toast(t('تم الحفظ')); }
    if (how === 'share') await shareFiles({ files: [file, ...extra], title: doc.title });
    if (how === 'wa') {
      const { intlPhone } = await import('../../core/util.js');
      try {
        await shareToWhatsApp({ file, phone: contact.phone ? intlPhone(contact.phone, business()?.countryCode || '963') : '', text: waText });
        toast(t('فُتح واتساب. راجع المستلم وأكّد الإرسال هناك.'), 'ok', 4000);
      } catch (e) {
        if (e?.code === 'NOT_INSTALLED') { toast(t('واتساب غير مثبت. اختر طريقة مشاركة أخرى.'), 'err'); await shareFiles({ files: [file], title: doc.title, text: waText }); } else throw e;
      }
    }
  } catch (e) {
    if (e?.code !== 'CANCELED') toastError(e);
  }
}

function PeriodPicker({ value, onChange }) {
  const p = value;
  const shift = (n) => { const d = new Date(p.y, p.m + n, 1); onChange({ ...p, y: d.getFullYear(), m: d.getMonth() }); };
  return html`<div>
    <${Seg} small value=${p.kind} onChange=${(k) => onChange({ ...p, kind: k })} options=${[{ v: 'month', l: t('شهر') }, { v: 'range', l: t('مدة') }, { v: 'all', l: t('الكل') }]} />
    ${p.kind === 'month' && html`<div class="monthnav mt8"><button class="iconbtn" onClick=${() => shift(-1)}><${Icon} name="chevR" class="flipx" /></button><span class="m">${monthLabel(p.y, p.m)}</span><button class="iconbtn" onClick=${() => shift(1)}><${Icon} name="chevL" class="flipx" /></button></div>`}
    ${p.kind === 'range' && html`<div class="row mt8"><${DateInput} required type="date" value=${p.from} onInput=${(e) => onChange({ ...p, from: e.target.value })} /><${DateInput} required type="date" value=${p.to} onInput=${(e) => onChange({ ...p, to: e.target.value })} /></div>`}
  </div>`;
}

function periodBounds(p) {
  if (p.kind === 'month') return monthRange(p.y, p.m);
  if (p.kind === 'range') {
    const [a, b] = p.from <= p.to ? [p.from, p.to] : [p.to, p.from];
    const [fy, fm, fd] = a.split('-').map(Number);
    const [ty, tm, td] = b.split('-').map(Number);
    return { start: new Date(fy, fm - 1, fd).toISOString(), end: new Date(ty, tm - 1, td, 23, 59, 59, 999).toISOString() };
  }
  return { start: null, end: null };
}
function periodText(p) {
  if (p.kind === 'month') return `${monthLabel(p.y, p.m)}`;
  if (p.kind === 'range') return `${fmtDate(p.from)} — ${fmtDate(p.to)}`;
  return t('كل الفترات');
}
function initPeriod() {
  const d = new Date();
  return { kind: 'month', y: d.getFullYear(), m: d.getMonth(), from: dayKey(new Date(d.getFullYear(), d.getMonth(), 1)), to: dayKey() };
}

function baseDoc(title, info) {
  const b = business() || {};
  return { title, header: { shop: b.name, shopSub: b.phone, docLines: [`${t('تاريخ الإصدار')}: ${fmtDate(nowISO(), { time: true })}`], info }, sections: [] };
}

const REPORTS = [
  { kind: 'stats', icon: 'pie', title: 'الإحصائيات والرسوم البيانية', sub: 'شهر أو سنة أو مدة: للكل أو للعملاء أو للموردين أو لشخص واحد' },
  { kind: 'receivables', icon: 'scale', title: 'إجمالي الذمم', sub: 'مجموع ما عليهم وما لهم لكل عملة، مع كل الأرصدة' },
  { kind: 'debtors', icon: 'inArrow', title: 'أكبر المدينين', sub: 'من عليهم أكبر المبالغ لك' },
  { kind: 'overdue', icon: 'clock', title: 'الديون المتأخرة', sub: 'المتبقي من كل دين تجاوز موعده' },
  { kind: 'activity', icon: 'chart', title: 'حركة الفترة', sub: 'الديون الجديدة والتسديدات، مفصولة عن الافتتاحي والتسويات' },
  { kind: 'expenses', icon: 'receipt', title: 'المصاريف حسب الشهر والتصنيف', sub: 'إجماليات المصاريف لكل عملة' },
  { kind: 'inactive', icon: 'calClock', title: 'أرصدة بلا حركة', sub: 'أشخاص لديهم رصيد ولم تحدث لهم حركة منذ مدة' },
];

export function ReportsScreen() {
  if (!isOwner()) return html`<${Header} title=${t('التقارير')} /><${NotAllowed} />`;
  return html`<${Header} title=${t('التقارير')} />
    <div class="scroll"><div class="page">
      <div class="list">${REPORTS.map((r) => html`<${MenuItem} icon=${r.icon} title=${t(r.title)} sub=${t(r.sub)} onClick=${() => (r.kind === 'stats' ? go('stats') : go('report', { kind: r.kind }))} />`)}</div>
      <div class="note info mt16"><${Icon} name="info" size=${18} /><span class="grow">${t('لا يعرض التطبيق صافي ربح للمحل، لأنه لا يسجّل المبيعات النقدية والمخزون وكل عناصر الربح.')}</span></div>
    </div></div>`;
}

export function ReportScreen({ kind, soon }) {
  useStore();
  const [cur, setCur] = useState(activeCurrencies()[0]);
  const [period, setPeriod] = useState(initPeriod());
  const [days, setDays] = useState(settings().inactiveDays || 60);
  const [dueSoon, setDueSoon] = useState(!!soon);
  const [book, setBook] = useState('shop'); // تقرير المصاريف: المحل أو الشخصية، كلٌّ وحده
  if (!isOwner()) return html`<${Header} title=${t('التقارير')} /><${NotAllowed} />`;
  const meta = REPORTS.find((r) => r.kind === kind) || REPORTS[0];
  const curs = activeCurrencies();
  const curChips = curs.length > 1 ? html`<div class="mt8"><${Chips} value=${cur} onChange=${setCur} options=${curs.map((c) => ({ v: c, l: curName(c) }))} /></div>` : null;
  let body = null;
  let doc = null;
  const today = dayKey();

  if (kind === 'receivables' || kind === 'debtors') {
    const rows = [];
    for (const c of S.contacts.values()) {
      const a = analysis(c.id);
      const v = a.bal[cur] || 0;
      if (!v) continue;
      if (kind === 'debtors' && v <= 0) continue;
      rows.push({ c, v });
    }
    rows.sort((x, y) => (kind === 'debtors' ? y.v - x.v : Math.abs(y.v) - Math.abs(x.v)));
    const list = kind === 'debtors' ? rows.slice(0, 50) : rows;
    const tot = homeTotals();
    body = html`
      ${curChips}
      ${kind === 'receivables' && html`<div class="sum mt12">
        <div class="sum-tile me"><span class="lbl">${t('عليهم')}</span><span class="amt"><span class="num">${fmt(tot.me[cur] || 0)}</span></span><span class="cnt">${t('{n} شخص', { n: tot.countMe[cur] || 0 })}</span></div>
        <div class="sum-tile on"><span class="lbl">${t('لهم')}</span><span class="amt"><span class="num">${fmt(tot.on[cur] || 0)}</span></span><span class="cnt">${t('{n} شخص', { n: tot.countOn[cur] || 0 })}</span></div>
      </div>`}
      <div class="list mt12">${list.length ? list.map(({ c, v }, i) => html`<button class="item" onClick=${() => go('person', { id: c.id })}>
        ${kind === 'debtors' ? html`<span class="avatar" style="background:var(--surface-3)">${i + 1}</span>` : html`<${Avatar} name=${c.name} />`}
        <div class="grow"><div class="t1 wrapname">${c.name}</div><div class="t2">${c.phone || ''}</div></div>
        <div class="end"><${Bal} cents=${v} currency=${cur} /></div></button>`) : html`<div class="item plain muted">${t('لا توجد أرصدة')}</div>`}</div>`;
    doc = baseDoc(t(meta.title), [[t('العملة'), curName(cur)], [t('التاريخ'), fmtDate(nowISO())]]);
    doc.sections.push({
      title: curName(cur),
      summary: kind === 'receivables' ? [[t('مجموع عليهم'), `${fmt(tot.me[cur] || 0)} ${curShort(cur)}`], [t('مجموع لهم'), `${fmt(tot.on[cur] || 0)} ${curShort(cur)}`]] : [],
      columns: [{ key: 'i', label: '#', width: '8%', align: 'c' }, { key: 'name', label: t('الاسم'), width: '42%' }, { key: 'phone', label: t('الهاتف'), width: '22%' }, { key: 'bal', label: t('الرصيد'), width: '28%', align: 'n' }],
      rows: list.map(({ c, v }, i) => ({ cells: { i: String(i + 1), name: c.name, phone: c.phone || '', bal: `${fmt(Math.abs(v))} ${curShort(cur)} ${v > 0 ? t('عليه') : t('له')}` }, raw: { bal: v / 100 } })),
    });
  }

  if (kind === 'overdue') {
    // المبلغ الذي حلّ أجله من الدين (القسط المتأخر أو القادم)، وليس كامل المتبقي من دين مقسّط
    const dueNow = (o) => (o.overdue ? o.overdueAmount : o.dueAmount) || o.remaining;
    const open = homeTotals().open.filter((o) => o.nextDue && (o.overdue || (dueSoon && daysBetween(today, o.nextDue) <= 7)));
    open.sort((a, b) => (a.nextDue < b.nextDue ? -1 : 1));
    const byCur = {};
    for (const o of open) byCur[o.currency] = (byCur[o.currency] || 0) + (o.direction === 'me' ? (o.overdue ? o.overdueAmount : o.dueAmount) : 0);
    body = html`
      <div class="row between card mt12" style="padding:10px 14px"><span class="small">${t('إظهار ما يستحق خلال 7 أيام')}</span><button class=${`toggle ${dueSoon ? 'on' : ''}`} onClick=${() => setDueSoon(!dueSoon)}></button></div>
      <div class="card mt12">${Object.keys(byCur).length ? Object.entries(byCur).map(([c, v]) => html`<div class="row between"><span class="muted small">${t('المتبقي المستحق عليهم')} (${curName(c)})</span><b><span class="num">${fmt(v)}</span> ${curShort(c)}</b></div>`) : html`<div class="muted center">${t('لا توجد ديون متأخرة')}</div>`}</div>
      ${open.length > 0 && html`<div class="list mt12">${open.map((o) => html`<button class="item" onClick=${() => go('tx', { id: o.t.id })}>
        <${Avatar} name=${o.contact.name} /><div class="grow"><div class="t1 wrapname">${o.contact.name}</div><div class="t2">#${o.t.ref} · ${o.direction === 'me' ? t('عليه') : t('له')} · ${t('الأصلي')} ${fmt(o.original)}${dueNow(o) !== o.remaining ? ` · ${t('المتبقي')} ${fmt(o.remaining)}` : ''}</div></div>
        <div class="end"><span class="amt-type"><${Money} cents=${dueNow(o)} currency=${o.currency} /></span><span class=${`badge ${o.overdue ? 'warn' : 'info'}`}>${dueLabel(o)}</span></div></button>`)}</div>`}`;
    doc = baseDoc(t(meta.title), [[t('التاريخ'), fmtDate(nowISO())]]);
    doc.sections.push({
      title: t('الديون المتأخرة والمتبقي منها'),
      columns: [{ key: 'name', label: t('الاسم'), width: '26%' }, { key: 'ref', label: t('الرقم'), width: '9%', align: 'c' }, { key: 'due', label: t('الاستحقاق'), width: '17%' }, { key: 'late', label: t('التأخير'), width: '14%' }, { key: 'orig', label: t('الأصلي'), width: '16%', align: 'n' }, { key: 'rem', label: t('المتبقي'), width: '18%', align: 'n' }],
      rows: open.map((o) => ({ cells: { name: o.contact.name, ref: String(o.t.ref), due: fmtDate(o.nextDue), late: dueLabel(o), orig: `${fmt(o.original)} ${curShort(o.currency)}`, rem: `${fmt(o.remaining)} ${curShort(o.currency)}` }, raw: { orig: o.original / 100, rem: o.remaining / 100 } })),
    });
  }

  if (kind === 'activity') {
    const { start, end } = periodBounds(period);
    const txs = [...S.txs.values()].filter((x) => x.status !== 'void' && x.status !== 'deleted' && (!start || (x.occurredAt >= start && x.occurredAt <= end))).sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
    const sums = {};
    const add = (k, c, v) => { sums[c] = sums[c] || { debt_me: 0, debt_on: 0, received: 0, paid: 0, opening_me: 0, opening_on: 0, settle: 0, cash_me: 0, cash_on: 0 }; sums[c][k] += v; };
    for (const x of txs) {
      if (x.paidNow) add(x.type === 'debt_me' ? 'cash_me' : 'cash_on', x.currency, x.paidNow); // ما دُفع نقدًا عند الشراء بالدين
      if (x.type === 'received' || x.type === 'paid') add(x.type, x.payCurrency || x.currency, x.payAmount || x.amount); // النقد بعملته الأصلية
      else if (x.type === 'opening') add(x.direction === 'on' ? 'opening_on' : 'opening_me', x.currency, x.amount);
      else add(x.type, x.currency, x.amount);
    }
    const s = sums[cur] || { debt_me: 0, debt_on: 0, received: 0, paid: 0, opening_me: 0, opening_on: 0, settle: 0, cash_me: 0, cash_on: 0 };
    const LINES = [['debt_me', 'ديون جديدة عليهم'], ['debt_on', 'ديون جديدة لهم'], ['received', 'قبض نقدي'], ['paid', 'دفع نقدي'], ...(s.cash_me ? [['cash_me', 'مبيعات نقدية']] : []), ...(s.cash_on ? [['cash_on', 'مشتريات نقدية']] : []), ['opening_me', 'أرصدة افتتاحية عليهم'], ['opening_on', 'أرصدة افتتاحية لهم'], ['settle', 'خصومات وتنازلات (ليست نقدًا)']];
    const shown = txs.filter((x) => (x.payCurrency || x.currency) === cur || x.currency === cur);
    body = html`
      <div class="mt12"><${PeriodPicker} value=${period} onChange=${setPeriod} /></div>${curChips}
      <div class="card mt12" style="padding:4px 16px">${LINES.map(([k, l]) => html`<div class="kv"><span class="k">${t(l)}</span><span class="v"><span class="num">${fmt(s[k])}</span> ${curShort(cur)}</span></div>`)}</div>
      <div class="tiny muted mt8" style="padding:0 4px">${t('القبض والدفع يُحسبان بعملة الدفع الفعلية حتى عند تسوية دين بعملة أخرى.')}</div>
      <div class="list mt12">${shown.slice(0, 200).map((x) => html`<button class="item" onClick=${() => go('tx', { id: x.id })}><${TypeIcon} type=${x.type} /><div class="grow"><div class="t1 wrapname">${S.contacts.get(x.contactId)?.name}</div><div class="t2">${typeLabel(x)} · ${fmtDate(x.occurredAt)} · #${x.ref}</div></div><div class="end"><span class="amt-type"><${Money} cents=${x.payAmount || x.amount} currency=${x.payCurrency || x.currency} type=${x.type} /></span></div></button>`)}
        ${!shown.length && html`<div class="item plain muted">${t('لا توجد حركات في هذه الفترة')}</div>`}</div>`;
    doc = baseDoc(t(meta.title), [[t('الفترة'), periodText(period)], [t('العملة'), curName(cur)]]);
    doc.sections.push({ title: t('الملخص'), columns: [{ key: 'k', label: t('البند'), width: '60%' }, { key: 'v', label: t('المبلغ'), width: '40%', align: 'n' }], rows: LINES.map(([k, l]) => ({ cells: { k: t(l), v: `${fmt(s[k])} ${curShort(cur)}` }, raw: { v: s[k] / 100 } })) });
    doc.sections.push({
      title: t('الحركات'),
      columns: [{ key: 'date', label: t('التاريخ'), width: '16%' }, { key: 'ref', label: t('الرقم'), width: '9%', align: 'c' }, { key: 'name', label: t('الاسم'), width: '27%' }, { key: 'type', label: t('النوع'), width: '28%' }, { key: 'amt', label: t('المبلغ'), width: '20%', align: 'n' }],
      rows: shown.map((x) => ({ cells: { date: fmtDate(x.occurredAt), ref: String(x.ref), name: S.contacts.get(x.contactId)?.name || '', type: typeLabel(x), amt: `${fmt(x.payAmount || x.amount)} ${curShort(x.payCurrency || x.currency)}` }, raw: { amt: (x.payAmount || x.amount) / 100 } })),
    });
  }

  if (kind === 'expenses') {
    const { start, end } = periodBounds(period);
    const hasPersonal = [...S.expenses.values()].some((e) => e.personal && e.status !== 'void');
    const bk = hasPersonal ? book : 'shop';
    const list = expensesIn(start, end, { book: bk });
    const byCat = {};
    const byMonth = {};
    for (const e of list) {
      if (e.currency !== cur) continue;
      byCat[e.categoryId] = (byCat[e.categoryId] || 0) + e.amount;
      const mk = dayKey(e.occurredAt).slice(0, 7); // الشهر بالتوقيت المحلي مثل بقية التقرير
      byMonth[mk] = (byMonth[mk] || 0) + e.amount;
    }
    const total = Object.values(byCat).reduce((a, b) => a + b, 0);
    body = html`
      ${hasPersonal && html`<div class="mt12"><${Seg} small value=${bk} onChange=${setBook} options=${[{ v: 'shop', l: t('مصاريف المحل') }, { v: 'personal', l: t('مصاريف شخصية') }]} /></div>`}
      <div class="mt12"><${PeriodPicker} value=${period} onChange=${setPeriod} /></div>${curChips}
      <div class="card mt12"><div class="muted small">${t('الإجمالي')}</div><div class="xbold" style="font-size:1.5rem"><span class="num">${fmt(total)}</span> ${curShort(cur)}</div></div>
      <div class="sec-title"><h2>${t('حسب التصنيف')}</h2></div>
      <div class="list">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([cid, v]) => html`<div class="item plain"><div class="grow t1">${catName(S.categories.get(cid))}</div><div class="end"><b><span class="num">${fmt(v)}</span> ${curShort(cur)}</b><span class="tiny muted">${total ? Math.round((v / total) * 100) : 0}%</span></div></div>`)}
        ${!total && html`<div class="item plain muted">${t('لا توجد مصاريف')}</div>`}</div>
      ${Object.keys(byMonth).length > 1 && html`<div class="sec-title"><h2>${t('حسب الشهر')}</h2></div>
        <div class="list">${Object.entries(byMonth).sort().map(([mk, v]) => html`<div class="item plain"><div class="grow t1">${mk.slice(5)}/${mk.slice(0, 4)}</div><b><span class="num">${fmt(v)}</span> ${curShort(cur)}</b></div>`)}</div>`}`;
    doc = baseDoc(t(meta.title), [[t('الفترة'), periodText(period)], [t('العملة'), curName(cur)], ...(hasPersonal ? [[t('نوع المصروف'), t(bk === 'personal' ? 'شخصي' : 'المحل')]] : [])]);
    doc.sections.push({ title: t('حسب التصنيف'), summary: [[t('الإجمالي'), `${fmt(total)} ${curShort(cur)}`]], columns: [{ key: 'k', label: t('التصنيف'), width: '60%' }, { key: 'v', label: t('المبلغ'), width: '40%', align: 'n' }], rows: Object.entries(byCat).map(([cid, v]) => ({ cells: { k: catName(S.categories.get(cid)), v: `${fmt(v)} ${curShort(cur)}` }, raw: { v: v / 100 } })) });
    doc.sections.push({ title: t('حسب الشهر'), columns: [{ key: 'k', label: t('الشهر'), width: '60%' }, { key: 'v', label: t('المبلغ'), width: '40%', align: 'n' }], rows: Object.entries(byMonth).sort().map(([mk, v]) => ({ cells: { k: `${mk.slice(5)}/${mk.slice(0, 4)}`, v: `${fmt(v)} ${curShort(cur)}` }, raw: { v: v / 100 } })) });
  }

  if (kind === 'inactive') {
    const rows = [];
    for (const c of S.contacts.values()) {
      const a = analysis(c.id);
      const nz = Object.keys(a.bal).filter((k) => a.bal[k]);
      if (!nz.length || !a.last) continue;
      const d = daysBetween(dayKey(new Date(a.last.occurredAt)), today);
      if (d >= days) rows.push({ c, a, d, nz });
    }
    rows.sort((x, y) => y.d - x.d);
    body = html`
      <div class="mt12"><${Chips} value=${days} onChange=${setDays} options=${[30, 60, 90, 180].map((n) => ({ v: n, l: t('{n} يومًا', { n }) }))} /></div>
      <div class="list mt12">${rows.length ? rows.map(({ c, a, d, nz }) => html`<button class="item" onClick=${() => go('person', { id: c.id })}><${Avatar} name=${c.name} />
        <div class="grow"><div class="t1 wrapname">${c.name}</div><div class="t2">${t('آخر حركة قبل {n}', { n: daysText(d) })}</div></div>
        <div class="end">${nz.map((k) => html`<${Bal} cents=${a.bal[k]} currency=${k} />`)}</div></button>`) : html`<div class="item plain muted">${t('لا يوجد')}</div>`}</div>`;
    doc = baseDoc(t(meta.title), [[t('بلا حركة منذ'), t('{n} يومًا', { n: days })]]);
    doc.sections.push({
      title: t(meta.title),
      columns: [{ key: 'name', label: t('الاسم'), width: '34%' }, { key: 'last', label: t('آخر حركة'), width: '22%' }, { key: 'days', label: t('الأيام'), width: '12%', align: 'c' }, { key: 'bal', label: t('الرصيد'), width: '32%', align: 'n' }],
      rows: rows.map(({ c, a, d, nz }) => ({ cells: { name: c.name, last: fmtDate(a.last.occurredAt), days: String(d), bal: nz.map((k) => `${fmt(Math.abs(a.bal[k]))} ${curShort(k)} ${a.bal[k] > 0 ? t('عليه') : t('له')}`).join(' / ') } })),
    });
  }

  const doExport = async () => {
    const v = await actionSheet(t('تصدير التقرير'), [{ value: 'pdf', label: 'PDF', icon: 'file' }, { value: 'xlsx', label: 'Excel', icon: 'sheet' }]);
    if (v && doc) exportReport(v, doc, t(meta.title));
  };

  return html`<${Header} title=${t(meta.title)} actions=${html`<button class="iconbtn" aria-label=${t('تصدير')} onClick=${doExport}><${Icon} name="share" /></button>`} />
    <div class="scroll"><div class="page">${body}</div></div>`;
}
