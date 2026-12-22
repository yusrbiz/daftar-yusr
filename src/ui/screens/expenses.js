import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, expensesIn, categoriesList, can, isOwner, attachmentsOf, voidExpense, addAttachments, unlinkAttachment, userName, business } from '../../data/store.js';
import { useStore, Header, Empty, Money, Chips, curShort, curName, useProgressive, Seg } from '../components.js';
import { go, toast, toastError, promptDialog, actionSheet, openSheet, SheetHead } from '../nav.js';
import { openExpenseForm, catIcon } from './forms.js';
import { AttachmentGrid, AttachmentPicker } from '../attachments.js';
import { fmtDate, fmtRelative, monthLabel, monthRange, dayKey, norm, safeFileName, nowISO } from '../../core/util.js';
import { fmt, activeCurrencies } from '../../core/money.js';
import { exportReport } from './reports.js';
import { NotAllowed } from './common.js';
import { SharedCard, SplitDetail } from './split.js';
import { CashCard } from './cashbox.js';
import { BudgetCard } from './budget.js';

export function catName(c) {
  if (!c) return t('مصاريف أخرى');
  return c.key && !c.renamed ? t(c.name) : c.name;
}

export function ExpensesScreen({ pushed }) {
  useStore();
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const allowed = can('expense.view');
  const { start, end } = monthRange(ym.y, ym.m);
  const all = allowed ? expensesIn(start, end) : [];
  const nq = norm(q);
  const list = all.filter((e) => (cat === 'all' || e.categoryId === cat) && (!nq || norm(e.note).includes(nq) || norm(catName(S.categories.get(e.categoryId))).includes(nq) || fmt(e.amount).replace(/,/g, '').includes(nq.replace(/,/g, ''))));
  const { visible, sentinel } = useProgressive(list, 50);
  if (!allowed) return html`<${Header} title=${t('المصاريف')} backBtn=${!!pushed} /><${NotAllowed} />`;
  const totals = {};
  const byCat = {};
  for (const e of all) {
    totals[e.currency] = (totals[e.currency] || 0) + e.amount;
    const k = `${e.categoryId}|${e.currency}`;
    byCat[k] = (byCat[k] || 0) + e.amount;
  }
  const curs = [...new Set([...activeCurrencies(), ...Object.keys(totals)])];
  const shift = (n) => { const d = new Date(ym.y, ym.m + n, 1); setYm({ y: d.getFullYear(), m: d.getMonth() }); setCat('all'); };
  const cats = categoriesList(true);
  const catRows = Object.entries(byCat).map(([k, v]) => { const [cid, cur] = k.split('|'); return { cid, cur, v }; }).sort((a, b) => b.v - a.v);

  const exp = async () => {
    const v = await actionSheet(t('تصدير المصاريف'), [{ value: 'pdf', label: 'PDF', icon: 'file' }, { value: 'xlsx', label: 'Excel', icon: 'sheet' }]);
    if (!v) return;
    exportReport(v, buildExpensesDoc(all, `${monthLabel(ym.y, ym.m)}`), `${t('المصاريف')} ${ym.y}-${String(ym.m + 1).padStart(2, '0')}`);
  };

  return html`
    <${Header} title=${t('المصاريف')} backBtn=${!!pushed} actions=${html`
      ${isOwner() && html`<button class="iconbtn" aria-label=${t('تصدير')} onClick=${exp}><${Icon} name="share" /></button>`}
      <button class="iconbtn soft" aria-label=${t('إضافة مصروف')} onClick=${() => openExpenseForm({})}><${Icon} name="plus" /></button>`} />
    <div class="scroll"><div class=${`page ${pushed ? '' : 'withnav'}`}>
      <${CashCard} />
      <div class="monthnav mt12">
        <button class="iconbtn" onClick=${() => shift(-1)}><${Icon} name="chevR" class="flipx" /></button>
        <span class="m">${monthLabel(ym.y, ym.m)}</span>
        <button class="iconbtn" onClick=${() => shift(1)}><${Icon} name="chevL" class="flipx" /></button>
      </div>
      <div class="card mt12">
        <div class="muted small bold">${t('إجمالي مصاريف الشهر')}</div>
        ${curs.map((c) => html`<div class="row between mt8"><span class="small muted">${curs.length > 1 ? curName(c) : ''}</span><span class="xbold" style="font-size:1.4rem"><span class="num">${fmt(totals[c] || 0)}</span> ${curShort(c)}</span></div>`)}
        ${catRows.length > 0 && html`<div class="mt12">${catRows.slice(0, 6).map((r) => {
          const max = Math.max(...catRows.filter((x) => x.cur === r.cur).map((x) => x.v));
          return html`<button class="col gap4" style="width:100%;text-align:start;margin-top:8px" onClick=${() => setCat(r.cid)}>
            <div class="row between small"><span>${catName(S.categories.get(r.cid))}</span><span class="num bold">${fmt(r.v)} ${curShort(r.cur)}</span></div>
            <div class="barline"><div style=${`width:${Math.max(4, (r.v / max) * 100)}%`}></div></div></button>`;
        })}</div>`}
      </div>
      <${BudgetCard} expenses=${all} />
      <${SharedCard} />
      <div class="search mt12"><${Icon} name="search" size=${20} /><input class="input" placeholder=${t('ابحث في المصاريف')} value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
      <div class="mt12"><${Chips} value=${cat} onChange=${setCat} options=${[{ v: 'all', l: t('الكل') }, ...cats.filter((c) => !c.archived || all.some((e) => e.categoryId === c.id)).map((c) => ({ v: c.id, l: catName(c), icon: catIcon(c.icon) }))]} /></div>
      <div class="mt12">
        ${list.length === 0
          ? html`<${Empty} icon="receipt" title=${t('لا توجد مصاريف')} text=${t('سجّل الإيجار والكهرباء والنقل وغيرها بسرعة. تسديد دين المورد لا يُسجَّل هنا.')}>
              <button class="btn primary" onClick=${() => openExpenseForm({})}><${Icon} name="plus" size=${20} />${t('إضافة مصروف')}</button></${Empty}>`
          : html`<div class="list">${visible.map((e) => html`<${ExpenseRow} e=${e} />`)}</div>${sentinel}`}
      </div>
    </div></div>`;
}

function ExpenseRow({ e }) {
  const c = S.categories.get(e.categoryId);
  return html`<button class=${`item ${e.status === 'void' ? 'void' : ''}`} onClick=${() => go('expense', { id: e.id })}>
    <span class="tico exp"><${Icon} name=${catIcon(c?.icon)} size=${20} /></span>
    <div class="grow"><div class="t1 wrapname">${catName(c)}${e.split ? html` <span class="badge info">${t('مشترك')}</span>` : ''}</div><div class="t2 wrapname">${[e.note, fmtRelative(e.occurredAt)].filter(Boolean).join(' · ')}</div></div>
    <div class="end"><span class="amt-type amt"><${Money} cents=${e.amount} currency=${e.currency} /></span>${e.attachmentCount > 0 && html`<span class="tiny faint row gap4"><${Icon} name="clip" size=${12} />${e.attachmentCount}</span>`}</div>
  </button>`;
}

export function ExpenseScreen({ id }) {
  useStore();
  const e = S.expenses.get(id);
  if (!e) return html`<${Header} title=${t('مصروف')} /><${Empty} title=${t('غير موجود')} />`;
  const c = S.categories.get(e.categoryId);
  const owner = isOwner();
  const atts = attachmentsOf(id);
  const voided = e.status === 'void';
  const menu = async () => {
    const v = await actionSheet(t('مصروف رقم {ref}', { ref: e.ref }), [
      { value: 'correct', label: t('تصحيح'), icon: 'edit' },
      { value: 'void', label: t('إلغاء المصروف'), icon: 'ban', danger: true },
    ]);
    try {
      if (v === 'correct') { const n = await openExpenseForm({ correct: e }); if (n) go('expense', { id: n.id }); }
      if (v === 'void') {
        const reason = await promptDialog({ title: t('سبب الإلغاء'), placeholder: t('السبب'), ok: t('إلغاء المصروف') });
        if (reason) { await voidExpense(id, reason); toast(t('أُلغي المصروف')); }
      }
    } catch (er) { toastError(er); }
  };
  return html`
    <${Header} title=${t('مصروف رقم {ref}', { ref: e.ref })} actions=${owner && !voided && html`<button class="iconbtn" onClick=${menu}><${Icon} name="dots" /></button>`} />
    <div class="scroll"><div class="page">
      <div class="card hero-amt">
        <div class="row" style="justify-content:center"><span class="tico exp"><${Icon} name=${catIcon(c?.icon)} size=${20} /></span><b>${catName(c)}</b></div>
        <div class="big mt8" style=${voided ? 'text-decoration:line-through;color:var(--text-3)' : ''}><span class="num">${fmt(e.amount)}</span> <span style="font-size:1.2rem">${curShort(e.currency)}</span></div>
        ${voided && html`<span class="badge danger">${e.correctedBy ? t('مصحح') : t('ملغى')}</span>`}
      </div>
      ${voided && html`<div class="note danger mt12"><${Icon} name="ban" size=${18} /><span class="grow">${t('السبب')}: ${e.voidReason}${e.correctedBy ? html`<div><button class="btn sm outline mt8" onClick=${() => go('expense', { id: e.correctedBy })}>${t('فتح المصروف الصحيح')}</button></div>` : ''}</span></div>`}
      <div class="card mt12" style="padding:4px 16px">
        <div class="kv"><span class="k">${t('التاريخ')}</span><span class="v">${fmtDate(e.occurredAt, { time: true })}</span></div>
        ${e.note && html`<div class="kv"><span class="k">${t('الملاحظة')}</span><span class="v">${e.note}</span></div>`}
      </div>
      <${SplitDetail} e=${e} />
      <div class="sec-title"><h2>${t('المرفقات')}</h2></div>
      ${atts.length ? html`<${AttachmentGrid} list=${atts} onRemove=${owner ? async (a) => { const r = await promptDialog({ title: t('إلغاء ربط المرفق'), required: false, placeholder: t('السبب') }); if (r !== null) { await unlinkAttachment(a.id, r); toast(t('أُلغي ربط المرفق')); } } : null} />` : html`<div class="muted small" style="padding:0 4px">${t('لا توجد مرفقات')}</div>`}
      ${!voided && can('att.add', { createdBy: e.createdBy }) && html`<div class="mt12"><${AttachmentPicker} count=${atts.length} onAdd=${async (m) => { try { await addAttachments('expense', id, m); toast(t('أُضيف المرفق')); } catch (er) { toastError(er); } }} /></div>`}
    </div></div>`;
}

export function buildExpensesDoc(list, periodText) {
  const b = business() || {};
  const totals = {};
  const byCat = {};
  for (const e of list) {
    totals[e.currency] = (totals[e.currency] || 0) + e.amount;
    const k = `${catName(S.categories.get(e.categoryId))}|${e.currency}`;
    byCat[k] = (byCat[k] || 0) + e.amount;
  }
  return {
    title: t('تقرير المصاريف'),
    header: { shop: b.name, shopSub: b.phone, docLines: [`${t('تاريخ الإصدار')}: ${fmtDate(nowISO(), { time: true })}`], info: [[t('الفترة'), periodText], [t('عدد المصاريف'), String(list.length)]] },
    sections: [
      {
        title: t('الإجمالي حسب التصنيف'),
        summary: Object.keys(totals).map((c) => [`${t('الإجمالي')} (${curShort(c)})`, `${fmt(totals[c])} ${curShort(c)}`]),
        columns: [{ key: 'cat', label: t('التصنيف'), width: '60%' }, { key: 'amt', label: t('المبلغ'), width: '40%', align: 'n' }],
        rows: Object.entries(byCat).sort((a, b2) => b2[1] - a[1]).map(([k, v]) => { const [cat, cur] = k.split('|'); return { cells: { cat, amt: `${fmt(v)} ${curShort(cur)}` }, raw: { amt: v / 100 } }; }),
      },
      {
        title: t('التفاصيل'),
        columns: [
          { key: 'date', label: t('التاريخ'), width: '18%' }, { key: 'ref', label: t('الرقم'), width: '9%', align: 'c' },
          { key: 'cat', label: t('التصنيف'), width: '22%' }, { key: 'note', label: t('الملاحظة'), width: '31%' }, { key: 'amt', label: t('المبلغ'), width: '20%', align: 'n' },
        ],
        rows: [...list].reverse().map((e) => ({ cells: { date: fmtDate(e.occurredAt), ref: String(e.ref), cat: catName(S.categories.get(e.categoryId)), note: e.note || '', amt: `${fmt(e.amount)} ${curShort(e.currency)}` }, raw: { amt: e.amount / 100 } })),
      },
    ],
  };
}
