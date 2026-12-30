import { html, Fragment, useState, useRef } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, can, isOwner, attachmentsOf, voidExpense, addAttachments, unlinkAttachment, cashLedger, monthLocked, sharedMonth, memberSettles, budgets } from '../../data/store.js';
import { useStore, Header, Empty, Money, curShort, curName, useProgressive, Seg, catName, expTitle, fitFont, fitLabel } from '../components.js';
import { go, toast, toastError, promptDialog, actionSheet, navState } from '../nav.js';
import { openExpenseForm, openEntry } from './forms.js';
import { catIcon, catColor, catOptions } from '../cats.js';
import { DropField } from '../drop.js';
import { Count, Ring, slideTo, useSwipe } from '../motion.js';
import { AttachmentGrid, AttachmentPicker } from '../attachments.js';
import { fmtDate, monthName, dayKey, norm } from '../../core/util.js';
import { monthKey, shiftMonth, sharersOf } from '../../core/shared.js';
import { fmt, activeCurrencies } from '../../core/money.js';
import { NotAllowed } from './common.js';
import { SharedCard, SplitDetail, mName } from './split.js';
import { editBox, openMove } from './cashbox.js';
import { QuickBtn } from './quick.js';
import { BudgetCard } from './budget.js';
import { UpcomingCard } from './recurring.js';
import { MonthBar, PeopleCard, PayRow, monthExpenses, monthPays, exportMonth, openSend, toggleLock } from './month.js';

/** بقي في الدفتر مصاريف قُسّمت بالطريقة السابقة (كل مصروف وحده)؟ */
export const hasOldSplit = () => memberSettles().length > 0 || [...S.expenses.values()].some((e) => e.split && e.status === 'active');

export { catName };

/** مقارنة بالشهر السابق: الشهر الجاري يُقارن بالفترة نفسها منه، لا بالشهر كاملًا */
function trend(key, cur, total, book = 'shop') {
  const [y, m] = key.split('-').map(Number);
  const now = new Date();
  const live = key === monthKey(now);
  const days = live ? now.getDate() : new Date(y, m, 0).getDate();
  const prevKey = shiftMonth(key, -1);
  const prev = monthExpenses(prevKey, book).filter((e) => e.currency === cur && (!live || new Date(e.occurredAt).getDate() <= days)).reduce((s, e) => s + e.amount, 0);
  const p = prev ? Math.round(((total - prev) / prev) * 100) : null;
  const pct = p !== null && p <= 300 ? p : null; // شهر سابق شبه فارغ: النسبة لا تعني شيئًا
  return { avg: Math.round(total / days), pct, prev: monthName(Number(prevKey.slice(5)) - 1), live };
}

/** أعمدة صغيرة: كم صُرف في كل يوم من الشهر */
function DayBars({ list, month }) {
  const [y, m] = month.split('-').map(Number);
  const n = new Date(y, m, 0).getDate();
  const d = Array(n).fill(0);
  for (const e of list) d[new Date(e.occurredAt).getDate() - 1] += e.amount;
  const max = Math.max(...d);
  if (d.filter(Boolean).length < 3) return null;
  const today = month === monthKey() ? new Date().getDate() : 0;
  return html`<div class="daybars" aria-hidden="true">${d.map((v, i) => html`<i key=${i} class=${`${v ? '' : 'z'} ${i + 1 === today ? 'now' : ''}`} style=${`height:${v ? Math.max(14, Math.sqrt(v / max) * 100) : 8}%;animation-delay:${i * 14}ms`}></i>`)}</div>`;
}

function SummaryCard({ month, all, mo }) {
  const totals = {};
  let old = 0;
  for (const e of all) { totals[e.currency] = (totals[e.currency] || 0) + e.amount; if (e.split && mo?.names.length) old++; }
  // رصيد الصندوق بجانب المصاريف: النقد الموجود الآن. قبل تحديده يظهر ما تجمّع من دفعات الأشخاص إن وُجدت
  const L = cashLedger();
  const curs = [...new Set([...activeCurrencies().filter((c, i) => !i || totals[c] || mo?.cur[c] || L.bal[c]), ...Object.keys(totals)])];
  const name = monthName(Number(month.slice(5)) - 1);
  const boxOf = (c) => (L.box ? L.bal[c] || 0 : mo?.names.length ? mo.cur[c]?.box || 0 : null);
  const openBox = (c) => (isOwner() ? editBox(c, boxOf(c) || 0) : L.box ? go('cashbox') : null);
  const fit = (v) => `font-size:${fitFont(1.62, fmt(v).length + 3, '50vw - 54px')}`;
  return html`<div class="mhero">${curs.map((c, i) => {
    const x = mo?.names.length ? mo.cur[c] || { each: 0, box: 0, equal: true, total: 0, rows: {} } : null;
    const total = totals[c] || 0;
    const tr = total ? trend(month, c, total) : null;
    // كم سُدّد من أنصبة الشهر: ما زاد على نصيب شخص لا يُحسب عن غيره
    const share = x ? Object.values(x.rows).reduce((s, r) => s + r.share, 0) : 0;
    const paid = x ? Object.values(x.rows).reduce((s, r) => s + Math.max(0, Math.min(r.share, r.open + r.in + r.pocket - r.out)), 0) : 0;
    const sym = curShort(c);
    const box = boxOf(c);
    const lowAt = L.box?.low?.[c] || 0;
    const low = box !== null && box >= 0 && lowAt > 0 && box < lowAt; // نزل عن الحد الذي حدده المستخدم
    const lblExp = t('مصاريف {m}', { m: name });
    const lblBox = t('رصيد الصندوق');
    // التسميتان بحجم واحد يكفي أطولهما في سطر واحد (مع قلم التعديل). شارة «منخفض» معلّقة على طرف البلاطة فلا تزاحم التسمية
    const lfit = fitLabel(Math.max(lblExp.length, lblBox.length + (isOwner() ? 4 : 0)));
    return html`<div class="hcur" key=${c}>
      <div class="htiles">
        <div class="htile">
          <div class="hl" style=${lfit}>${lblExp}</div>
          <div class="hv" style=${fit(total)}><${Count} v=${total} /> <small>${sym}</small></div>
        </div>
        <button class=${`htile hbox ${box !== null && (box < 0 || low) ? 'neg' : ''}`} onClick=${() => openBox(c)} aria-label=${t('تعديل رصيد الصندوق')}>
          ${low && html`<span class="hlow">${t('منخفض')}</span>`}
          <div class="hl" style=${lfit}><span class="grow">${lblBox}</span>${isOwner() && html`<${Icon} name="edit" size=${14} />`}</div>
          ${box === null
            ? html`<div class="hset"><${Icon} name="plus" size=${17} stroke=${3} />${t('حدّد الرصيد')}</div>`
            : html`<div class="hv" style=${fit(box)}><bdi dir="ltr">${box < 0 ? '−' : ''}<${Count} v=${Math.abs(box)} /></bdi> <small>${sym}</small></div>`}
        </button>
      </div>
      ${L.box && can('expense.create') && html`<div class="hacts">
        <button class="hact" onClick=${() => openMove('in', c)}><${Icon} name="plus" size=${16} stroke=${3} />${t('إيداع')}</button>
        <button class="hact" onClick=${() => openMove('out', c)}><${Icon} name="minus" size=${16} stroke=${3} />${t('سحب')}</button>
      </div>`}
      ${x && html`<div class="row between gap8 hshare"><div class="heach grow">${x.equal ? html`${t('على كل شخص')} <b><${Count} v=${x.each} /> ${sym}</b>` : html`${t('مقسومة على')} <b class="num">${mo.names.length}</b>`}</div>${share > 0 && html`<${Ring} size=${64} pct=${Math.floor((paid / share) * 100)} label=${t('سُدّد')} />`}</div>`}
      ${!x && i === 0 && html`<${DayBars} list=${all.filter((e) => e.currency === c)} month=${month} key=${month} />`}
      ${tr && html`<div class="hchips">
        ${tr && html`<span class="hchip">${t('المعدل اليومي')} <b class="num">${fmt(Math.round(tr.avg / 100) * 100)}</b></span>`}
        ${tr && tr.pct !== null && tr.pct !== 0 && html`<span class="hchip" title=${tr.live ? t('مقارنة بالفترة نفسها في {m}', { m: tr.prev }) : ''}><i class=${`arr ${tr.pct > 0 ? 'up' : 'dn'}`}></i><b class="num">${Math.abs(tr.pct)}%</b> ${t('عن {m}', { m: tr.prev })}</span>`}</div>`}
    </div>`; })}
    ${old > 0 && html`<div class="tiny mt8" style="opacity:.85">${t('فيها {n} مقسّمة بالطريقة السابقة ولا تدخل في هذا التقسيم.', { n: old })}</div>`}
  </div>`;
}

/** أعلى دفتر المصاريف الشخصية: الإجمالي وحده بلون مختلف، بلا صندوق ولا تقسيم */
function PersonalCard({ month, all }) {
  const totals = {};
  for (const e of all) totals[e.currency] = (totals[e.currency] || 0) + e.amount;
  const curs = [...new Set([...activeCurrencies().filter((c, i) => !i || totals[c]), ...Object.keys(totals)])];
  const name = monthName(Number(month.slice(5)) - 1);
  return html`<div class="mhero phero">${curs.map((c, i) => {
    const total = totals[c] || 0;
    const tr = total ? trend(month, c, total, 'personal') : null;
    return html`<div class="hcur" key=${c}>
      <div class="hl">${t('مصاريف شخصية: {m}', { m: name })}</div>
      <div class="hv" style=${`font-size:${fitFont(2.15, fmt(total).length + 3, '100vw - 70px')}`}><${Count} v=${total} /> <small>${curShort(c)}</small></div>
      ${i === 0 && html`<${DayBars} list=${all.filter((e) => e.currency === c)} month=${month} key=${month} />`}
      <div class="hchips">
        <span class="hchip"><${Icon} name="wallet" size=${15} />${t('لا تُخصم من صندوق المحل')}</span>
        ${tr && html`<span class="hchip">${t('المعدل اليومي')} <b class="num">${fmt(Math.round(tr.avg / 100) * 100)}</b></span>`}
        ${tr && tr.pct !== null && tr.pct !== 0 && html`<span class="hchip"><i class=${`arr ${tr.pct > 0 ? 'up' : 'dn'}`}></i><b class="num">${Math.abs(tr.pct)}%</b> ${t('عن {m}', { m: tr.prev })}</span>`}
      </div>
    </div>`; })}
  </div>`;
}

/** أين صُرفت؟ شريط ملوّن مختصر، وبالضغط يظهر كل تصنيف أو كل من دُفع له */
function BreakdownCard({ all, onPick }) {
  const [open, setOpen] = useState(false);
  const [by, setBy] = useState('cat');
  const cur = activeCurrencies().find((c) => all.some((e) => e.currency === c)) || all[0]?.currency;
  const [pick, setPick] = useState(null);
  const curs = [...new Set(all.map((e) => e.currency))];
  const c = curs.includes(pick) ? pick : cur;
  if (!all.length) return null;
  const list = all.filter((e) => e.currency === c);
  const total = list.reduce((s, e) => s + e.amount, 0);
  const sum = (f) => { const m = {}; for (const e of list) { const k = f(e); if (k !== null) m[k] = (m[k] || 0) + e.amount; } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const cats = sum((e) => e.categoryId || '');
  const payees = sum((e) => e.payee || null);
  const methods = sum((e) => (e.payer ? null : e.method || (e.cash === false ? 'card' : 'cash')));
  const pct = (v) => (total ? Math.round((v / total) * 100) : 0);
  if (cats.length < 2 && !payees.length && !open) return null;
  const M = { cash: t('نقدًا'), card: t('بطاقة'), bank: t('تحويل') };
  const rows = by === 'payee' ? payees.map(([k, v]) => ({ k, l: k, v, color: 'var(--c-exp)' })) : cats.map(([k, v]) => ({ k, l: catName(S.categories.get(k)), v, color: catColor(S.categories.get(k)) }));
  const max = rows[0]?.v || 1;
  return html`<div class="card mt12 breakdown">
    <button class="row between" style="width:100%;text-align:start" aria-expanded=${open ? 'true' : 'false'} onClick=${() => setOpen(!open)}><h3>${t('أين صُرفت؟')}</h3><${Icon} name="chevD" size=${18} class=${`faint ${open ? 'flipy' : ''}`} /></button>
    ${!open && html`<div class="stackbar mt8">${cats.map(([k, v], i) => html`<i key=${k} style=${`flex:${v};animation-delay:${i * 60}ms;background:${catColor(S.categories.get(k))}`}></i>`)}</div>
      <div class="row wrap legend mt8">${cats.slice(0, 4).map(([k, v]) => html`<span class="tiny" key=${k}><i style=${`background:${catColor(S.categories.get(k))}`}></i>${catName(S.categories.get(k))} <b class="num">${pct(v)}%</b></span>`)}</div>`}
    ${open && html`
      ${curs.length > 1 && html`<div class="mt8"><${Seg} small value=${c} onChange=${setPick} options=${curs.map((x) => ({ v: x, l: curName(x) }))} /></div>`}
      ${payees.length > 0 && html`<div class="mt8"><${Seg} small value=${by} onChange=${setBy} options=${[{ v: 'cat', l: t('التصنيف') }, { v: 'payee', l: t('دُفع لمن') }]} /></div>`}
      ${rows.map((r, i) => html`<button class="col gap4 brk" key=${r.k} onClick=${() => onPick(by, r.k)}><div class="row between small gap8"><span class="wrapname">${r.l}</span><span class="num bold" style="flex:none">${fmt(r.v)} ${curShort(c)} <span class="muted">${pct(r.v)}%</span></span></div><div class="barline"><div style=${`width:${Math.max(3, (r.v / max) * 100)}%;background:${r.color};animation-delay:${i * 45}ms`}></div></div></button>`)}
      ${methods.length > 1 && html`<div class="tiny muted mt12">${methods.map(([k, v]) => `${M[k]} ${fmt(v)}`).join(' · ')}</div>`}`}
  </div>`;
}

export function ExpensesScreen({ pushed }) {
  useStore();
  const [month, setMonth] = useState(() => navState.expMonth || monthKey());
  // دفتران منفصلان: مصاريف المحل (فيها الصندوق والتقسيم)، والمصاريف الشخصية لصاحب الدفتر
  const [book, setBook0] = useState(() => navState.expBook || 'shop');
  const personal = book === 'personal';
  const [cat, setCat] = useState('all');
  const [payee, setPayee] = useState('');
  const [q, setQ] = useState('');
  const allowed = can('expense.view');
  const all = allowed ? monthExpenses(month, book) : [];
  const mo = allowed && !personal ? sharedMonth(month) : null;
  const nq = norm(q);
  const plain = cat === 'all' && !nq && !payee;
  const match = (e) => (cat === 'all' || (e.categoryId || '') === cat) && (!payee || e.payee === payee) && (!nq || [e.note, e.payee, e.payer ? mName(e.payer) : '', e.categoryId ? catName(S.categories.get(e.categoryId)) : ''].some((x) => norm(x || '').includes(nq)) || fmt(e.amount).replace(/,/g, '').includes(nq.replace(/,/g, '')));
  const items = [...all.filter(match).map((e) => ({ at: e.occurredAt, e })), ...(allowed && !personal && cat === 'all' && !payee ? monthPays(month).filter((p) => !nq || norm(mName(p.m)).includes(nq) || norm(p.note || '').includes(nq)).map((p) => ({ at: p.occurredAt, p })) : [])].sort((a, b) => (a.at < b.at ? 1 : -1));
  const { visible, sentinel } = useProgressive(items, 50);
  const scroller = useRef();
  const lastY = useRef(0);
  const idle = useRef(0);
  const [hide, setHide] = useState(false); // الزر العائم يختفي أثناء النزول ليظهر المبلغ خلفه، ويعود عند التوقف أو الصعود
  const swipe = useSwipe((n) => { const k = shiftMonth(month, document.documentElement.dir === 'rtl' ? -n : n); if (k <= monthKey()) go2(k); });
  if (!allowed) return html`<${Header} title=${t('المصاريف')} backBtn=${!!pushed} /><${NotAllowed} />`;
  const go2 = (k) => {
    if (k === month) return;
    slideTo(k > month ? 'next' : 'prev', () => { navState.expMonth = k === monthKey() ? null : k; setMonth(k); setCat('all'); setPayee(''); setQ(''); scroller.current?.scrollTo(0, 0); });
  };
  const onScroll = (e) => { clearTimeout(idle.current); idle.current = setTimeout(() => setHide(false), 900); const y = e.currentTarget.scrollTop; const d = y - lastY.current; if (Math.abs(d) < 8) return; lastY.current = y; setHide(d > 0 && y > 120); };
  const setBook = (b) => { if (b === book) return; navState.expBook = b === 'shop' ? null : b; setBook0(b); setCat('all'); setPayee(''); setQ(''); scroller.current?.scrollTo(0, 0); };
  const locked = !personal && monthLocked(month); // الإقفال يخص كشف المحل المرسل للأشخاص
  const dayTotals = {};
  const dayCount = {}; // مجموع اليوم يظهر فقط إن كان فيه أكثر من مصروف
  for (const { at, e } of items) { if (!e) continue; const d = dayKey(at); dayCount[d] = (dayCount[d] || 0) + 1; dayTotals[d] = dayTotals[d] || {}; dayTotals[d][e.currency] = (dayTotals[d][e.currency] || 0) + e.amount; }
  const usedCats = new Set(all.map((e) => e.categoryId || ''));
  const catOpts = [{ v: 'all', l: t('الكل'), icon: 'filter' }, ...catOptions(null).filter((o) => usedCats.has(o.v))];
  let last = '';
  return html`
    <${Header} title=${t('المصاريف')} backBtn=${!!pushed} actions=${html`${isOwner() && html`<button class="iconbtn soft" aria-label=${t('كشف الشهر PDF')} onClick=${() => (mo ? openSend(month) : exportMonth(month, book))}><${Icon} name="share" /></button>`}<${QuickBtn} />`} />
    <${MonthBar} value=${month} onChange=${go2} />
    <div class="booktabs" role="tablist">
      <button class=${`bk shop ${book === 'shop' ? 'on' : ''}`} role="tab" aria-selected=${book === 'shop' ? 'true' : 'false'} onClick=${() => setBook('shop')}><${Icon} name="store" size=${18} /><span>${t('مصاريف المحل')}</span></button>
      <button class=${`bk personal ${book === 'personal' ? 'on' : ''}`} role="tab" aria-selected=${book === 'personal' ? 'true' : 'false'} onClick=${() => setBook('personal')}><${Icon} name="user" size=${18} /><span>${t('مصاريف شخصية')}</span></button>
    </div>
    <div class="scroll monthview" ref=${scroller} onScroll=${onScroll} ...${swipe}><div class=${`page fabpage ${pushed ? '' : 'withnav'}`} key=${`${month}${book}`}>
      ${locked && !mo && html`<div class="note mb12"><${Icon} name="lock" size=${18} /><span class="grow">${t('هذا الشهر مقفل، فلا تتغير مصاريفه ولا دفعاته.')}</span><button class="link" onClick=${() => toggleLock(month)}>${t('فتح')}</button></div>`}
      ${personal ? html`<${PersonalCard} month=${month} all=${all} />` : html`<${SummaryCard} month=${month} all=${all} mo=${mo} />`}
      ${!personal && html`<${PeopleCard} month=${month} />`}
      ${!personal && month === monthKey() && html`<${UpcomingCard} />`}
      <${BreakdownCard} all=${all} onPick=${(by, k) => { if (by === 'payee') { setPayee(k); setCat('all'); } else { setCat(k); setPayee(''); } }} key=${`${month}${book}`} />
      ${!personal && month === monthKey() && budgets() && html`<${BudgetCard} expenses=${all} />`}
      ${!personal && hasOldSplit() && html`<${SharedCard} />`}
      ${(all.length > 0 || !plain) && html`<div class="filters mt16">
        <div class="search"><${Icon} name="search" size=${20} /><input class="input" placeholder=${t('ابحث في المصاريف')} value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
        ${catOpts.length > 2 && html`<${DropField} small value=${cat} onChange=${(v) => { setCat(v); setPayee(''); }} options=${catOpts} />`}
      </div>`}
      ${payee && html`<div class="row gap6 mt8"><button class="chip on" onClick=${() => setPayee('')}>${t('دُفع لمن')}: ${payee}<${Icon} name="x" size=${14} /></button></div>`}
      <div class="mt12">
        ${items.length === 0
          ? html`<${Empty} icon="receipt" title=${plain ? (personal ? t('لا توجد مصاريف شخصية في هذا الشهر') : t('لا توجد مصاريف في هذا الشهر')) : t('لا توجد نتائج')} text=${!plain || locked ? '' : personal ? t('سجّل هنا مصاريفك الخاصة كالبيت والسيارة. لا تدخل في مصاريف المحل ولا في صندوقه.') : t('اضغط زر + في الأسفل، واكتب المبلغ وملاحظة قصيرة. تسديد دين المورد لا يُسجَّل هنا.')} />`
          : html`<div class="list explist">${visible.map(({ at, e, p }) => {
              const d = dayKey(at);
              const head = d !== last ? (last = d, html`<div class="item plain daysep tiny" key=${`d${d}`}><span class="grow"><b class="num">${fmtDate(at)}</b></span>${dayTotals[d] && dayCount[d] > 1 && html`<b>${Object.entries(dayTotals[d]).map(([c, v], i) => html`<${Fragment} key=${c}>${i ? ' · ' : ''}<span class="num">${fmt(v)}</span> ${curShort(c)}<//>`)}</b>`}</div>`) : null;
              return html`${head}${e ? html`<${ExpenseRow} e=${e} key=${e.id} />` : html`<${PayRow} p=${p} key=${p.id} />`}`;
            })}</div>${sentinel}`}
      </div>
    </div></div>
    ${!locked && can('expense.create') && html`<button class=${`efab ${pushed ? 'low' : ''} ${hide ? 'hide' : ''} ${all.length ? '' : 'call'}`} aria-label=${personal ? t('إضافة مصروف شخصي') : t('إضافة مصروف')} onClick=${() => openEntry({ month, personal })}><${Icon} name="plus" size=${28} stroke=${3} /></button>`}`;
}

function ExpenseRow({ e }) {
  const c = S.categories.get(e.categoryId);
  const title = expTitle(e);
  const sub = [c && catName(c) !== title ? catName(c) : '', e.payee && e.payee !== title ? e.payee : '', e.payer ? t('دفعها {name}', { name: mName(e.payer) }) : ''].filter(Boolean).join(' · ');
  return html`<button class=${`item ${e.status === 'void' ? 'void' : ''}`} onClick=${() => go('expense', { id: e.id })}>
    <span class="tico exp" style=${c ? `--tc:${catColor(c)}` : '--tc:var(--c-nocat)'}><${Icon} name=${c ? catIcon(c.icon) : 'receipt'} size=${19} /></span>
    <div class="grow"><div class="t1 wrapname">${title}${e.split ? html` <span class="badge info">${t('مشترك')}</span>` : ''}</div>${sub && html`<div class="t2 wrapname">${sub}</div>`}</div>
    <div class="end"><span class="amt-type amt"><${Money} cents=${e.amount} currency=${e.currency} /></span>${e.attachmentCount > 0 && html`<span class="tiny faint row gap4"><${Icon} name="clip" size=${12} />${e.attachmentCount}</span>`}</div>
  </button>`;
}

export function ExpenseScreen({ id }) {
  useStore();
  const e = S.expenses.get(id);
  if (!e) return html`<${Header} title=${t('مصروف')} /><${Empty} title=${t('غير موجود')} />`;
  const c = S.categories.get(e.categoryId);
  const owner = isOwner() && (e.personal || !monthLocked(monthKey(new Date(e.occurredAt))));
  const atts = attachmentsOf(id);
  const voided = e.status === 'void';
  const mo = e.personal ? null : sharedMonth(monthKey(new Date(e.occurredAt)));
  const on = mo && mo.names.length && !e.split ? sharersOf(e, mo.names) : [];
  const M = { card: t('بطاقة'), bank: t('تحويل') };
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
    <${Header} title=${t('مصروف رقم {ref}', { ref: e.ref })} actions=${owner && !voided && html`<button class="iconbtn" aria-label=${t('خيارات')} onClick=${menu}><${Icon} name="dots" /></button>`} />
    <div class="scroll"><div class="page">
      <div class="card hero-amt">
        <div class="row" style="justify-content:center"><span class="tico exp" style=${c ? `--tc:${catColor(c)}` : '--tc:var(--c-nocat)'}><${Icon} name=${c ? catIcon(c.icon) : 'receipt'} size=${20} /></span><b class="wrapname">${expTitle(e)}</b></div>
        <div class="big mt8" style=${voided ? 'text-decoration:line-through;color:var(--text-3)' : ''}><span class="num">${fmt(e.amount)}</span> <span style="font-size:1.2rem">${curShort(e.currency)}</span></div>
        ${voided && html`<span class="badge danger">${e.correctedBy ? t('مصحح') : t('ملغى')}</span>`}
      </div>
      ${voided && html`<div class="note danger mt12"><${Icon} name="ban" size=${18} /><span class="grow">${t('السبب')}: ${e.voidReason}${e.correctedBy ? html`<div><button class="btn sm outline mt8" onClick=${() => go('expense', { id: e.correctedBy })}>${t('فتح المصروف الصحيح')}</button></div>` : ''}</span></div>`}
      <div class="card mt12" style="padding:4px 16px">
        <div class="kv"><span class="k">${t('التاريخ')}</span><span class="v">${fmtDate(e.occurredAt, { time: true })}</span></div>
        <div class="kv"><span class="k">${t('التصنيف')}</span><span class="v">${catName(c)}</span></div>
        ${e.personal && html`<div class="kv"><span class="k">${t('نوع المصروف')}</span><span class="v">${t('شخصي')}</span></div>`}
        ${e.payee && html`<div class="kv"><span class="k">${t('دُفع لمن')}</span><span class="v">${e.payee}</span></div>`}
        ${(on.length > 0 || e.payer) && html`<div class="kv"><span class="k">${t('دفعها')}</span><span class="v">${e.payer ? mName(e.payer) : t('الصندوق')}</span></div>`}
        ${M[e.method] && html`<div class="kv"><span class="k">${t('طريقة الدفع')}</span><span class="v">${M[e.method]}</span></div>`}
        ${on.length > 0 && html`<div class="kv"><span class="k">${t('يُحسب على')}</span><span class="v">${on.length === mo.names.length ? t('الجميع ({n})', { n: on.length }) : on.map(mName).join('، ')}</span></div>`}
      </div>
      <${SplitDetail} e=${e} />
      <div class="sec-title"><h2>${t('المرفقات')}</h2></div>
      ${atts.length ? html`<${AttachmentGrid} list=${atts} onRemove=${owner ? async (a) => { const r = await promptDialog({ title: t('إلغاء ربط المرفق'), required: false, placeholder: t('السبب') }); if (r !== null) { await unlinkAttachment(a.id, r); toast(t('أُلغي ربط المرفق')); } } : null} />` : html`<div class="muted small" style="padding:0 4px">${t('لا توجد مرفقات')}</div>`}
      ${!voided && can('att.add', { createdBy: e.createdBy }) && html`<div class="mt12"><${AttachmentPicker} count=${atts.length} onAdd=${async (m) => { try { await addAttachments('expense', id, m); toast(t('أُضيف المرفق')); } catch (er) { toastError(er); } }} /></div>`}
    </div></div>`;
}
