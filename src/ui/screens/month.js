// دفتر الشهر: شريط السنة والشهر، تقسيم إجمالي المصاريف على الأسماء، الدفعات، صفحة كل شخص، الإقفال، وكشف الشهر PDF
import { html, useState, useRef, useEffect } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import {
  S, members, saveMember, removeMember, sharedCfg, saveSharedCfg, sharedPays, sharedMonth, monthNames, monthLocked, setMonthNames, saveSharedPay, voidSharedPay, lockMonth, busyInMonth,
  expensesIn, business, cashbox, cashLedger, can, kv, setKV,
} from '../../data/store.js';
import { useStore, Field, Seg, Toggle, CurrencySeg, AmountInput, DateInput, curShort, curName, catName, expTitle } from '../components.js';
import { openSheet, toast, toastError, confirmDialog, promptDialog, actionSheet, SheetHead, go, withBusy } from '../nav.js';
import { ME } from '../../core/split.js';
import { monthKey, rowPeople } from '../../core/shared.js';
import { fmt, parseAmount, centsToInput, primaryCurrency, activeCurrencies } from '../../core/money.js';
import { fmtDate, monthName, monthRange, isoToLocalInput, localInputToISO, nowISO, intlPhone, prettyIntl, safeFileName } from '../../core/util.js';
import { rawCell } from '../../export/cell.js';
import { catColor } from '../cats.js';
import { Drop } from '../drop.js';
import { Bar } from '../motion.js';
import { mName, isMe } from './split.js';
import { exportReport, finishDoc } from './reports.js';
import { writeTemp } from '../../platform/files.js';
import { shareToWhatsApp, openWhatsAppText, shareFiles, onAppState, platform } from '../../platform/native.js';

const ymOf = (key) => { const [y, m] = key.split('-').map(Number); return { y, m: m - 1 }; };
export const monthTitle = (key) => { const { y, m } = ymOf(key); return `${monthName(m)} ${y}`; };
/** مصاريف الشهر في دفتر واحد: المحل (الافتراضي) أو الشخصي */
export const monthExpenses = (key, book = 'shop') => { const { y, m } = ymOf(key); const { start, end } = monthRange(y, m); return expensesIn(start, end, { book }); };
export const monthPays = (key) => sharedPays().filter((p) => p.month === key && p.status !== 'void').sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
const money = (v, c) => `${fmt(Math.abs(v))}${c ? ` ${curShort(c)}` : ''}`;

// ======================= شريط السنة والشهر =======================
export function MonthBar({ value, onChange }) {
  const { y, m } = ymOf(value);
  const now = ymOf(monthKey());
  let first = now.y;
  const sums = {};
  for (const e of S.expenses.values()) {
    if (e.status !== 'active') continue;
    const k = monthKey(new Date(e.occurredAt));
    first = Math.min(first, Number(k.slice(0, 4)));
    if (k.startsWith(`${y}-`)) { sums[k] = sums[k] || {}; sums[k][e.currency] = (sums[k][e.currency] || 0) + e.amount; }
  }
  first = Math.min(Math.max(first, now.y - 30), y);
  const years = [];
  for (let i = now.y; i >= first; i--) years.push({ v: i, n: i });
  if (years.length === 1) years.push({ v: now.y - 1, n: now.y - 1 }); // ليسجّل مصاريف سنة سابقة
  const months = Array.from({ length: 12 }, (_, i) => {
    const k = `${y}-${String(i + 1).padStart(2, '0')}`;
    const c = sums[k] && (sums[k][primaryCurrency()] ? primaryCurrency() : Object.keys(sums[k])[0]);
    return { v: i, n: i + 1, l: monthName(i), off: y === now.y && i > now.m, sub: c ? fmt(sums[k][c]) : '' };
  });
  const set = (yy, mm) => onChange(`${yy}-${String(mm + 1).padStart(2, '0')}`);
  return html`<div class="mbar">
    <${Drop} label=${t('السنة')} text=${y} value=${y} options=${years} onChange=${(v) => set(v, v === now.y ? Math.min(m, now.m) : m)} />
    <${Drop} label=${t('الشهر')} text=${m + 1} value=${m} options=${months} onChange=${(v) => set(y, v)} />
    <h2 class="mname wrapname" key=${value}>${monthName(m)}</h2>
    ${monthLocked(value) && html`<span class="badge gray"><${Icon} name="lock" size=${13} />${t('مقفل')}</span>`}
  </div>`;
}

export function MonthTabs({ value, onChange }) {
  return html`<div class="mb12"><${Seg} value=${value} onChange=${onChange} options=${[{ v: 'expense', l: t('مصروف') }, { v: 'pay', l: t('دفعة من شخص') }]} /></div>`;
}

// ======================= حالة الشخص =======================
export function netWords(id, net, c) {
  if (!net) return t('مسدد');
  if (isMe(id)) return net > 0 ? t('لك {x}', { x: money(net, c) }) : t('عليك {x}', { x: money(net, c) });
  return net > 0 ? t('له {x}', { x: money(net, c) }) : t('عليه {x}', { x: money(net, c) });
}
const NetBadge = ({ id, net, c }) => html`<span class=${`badge net ${net > 0 ? 'ok' : net < 0 ? 'danger' : 'gray'}`}>${netWords(id, net, c)}</span>`;
const zero = { open: 0, share: 0, in: 0, out: 0, pocket: 0, net: 0 };
const curs = (mo) => { const k = Object.keys(mo.cur); return [...activeCurrencies().filter((c) => k.includes(c)), ...k.filter((c) => !activeCurrencies().includes(c))]; };

/** بطاقة الأسماء في صفحة المصاريف: نصيب كل شخص وما دفعه والباقي */
export function PeopleCard({ month }) {
  const mo = sharedMonth(month);
  const locked = monthLocked(month);
  if (!mo) {
    if (locked || !can('expense.create')) return null;
    // دعوة مختصرة في سطر واحد: التقسيم اختياري، فلا يأخذ مساحة ممن لا يحتاجه
    return html`<button class="invite mt12" onClick=${() => openSheet(NamesSheet, { month }, {})}>
      <span class="cashico"><${Icon} name="people" size=${19} /></span>
      <div class="grow"><div class="bold small">${t('قسّم مصاريف الشهر على الأسماء')}</div><div class="tiny muted">${t('اختياري، لمن يتشاركون المصاريف')}</div></div>
      <${Icon} name="chevL" size=${18} class="flipx faint" /></button>`;
  }
  const list = curs(mo).length ? curs(mo) : [primaryCurrency()];
  return html`<div class="card mt12 people">
    <div class="row between"><h3>${t('الأسماء')} <span class="muted small">(${mo.names.length})</span></h3>${!locked && html`<button class="link small" onClick=${() => openSheet(NamesSheet, { month }, {})}>${t('تعديل الأسماء')}</button>`}</div>
    ${rowPeople(mo).map((id, i) => html`<div class="prow" key=${id}>
      <button class="grow" onClick=${() => openPerson(id, month)}>
        ${list.map((c, n) => { const r = mo.cur[c]?.rows[id] || zero; const paid = r.in + r.pocket - r.out; const debt = r.share - Math.min(0, r.open); return html`
          <div class="row between gap8">${n ? html`<span></span>` : html`<b class="wrapname">${mName(id)}</b>`}<${NetBadge} id=${id} net=${r.net} c=${c} /></div>
          ${debt > 0 && html`<${Bar} pct=${r.net >= 0 ? 100 : Math.max(0, Math.floor((1 + r.net / debt) * 100))} delay=${i * 70} label=${mName(id)} />`}
          <div class="tiny muted mt4">${mo.names.includes(id) ? `${t('النصيب')} ${fmt(r.share)} · ` : ''}${t('دفع {x}', { x: fmt(paid) })}${r.open ? ` · ${t('سابقًا')} ${netWords(id, r.open)}` : ''}</div>`; })}
      </button>
      ${!locked && html`<button class="btn sm outline" aria-label=${`${t('دفعة')} ${mName(id)}`} onClick=${() => openPay({ month, m: id })}>${t('دفعة')}</button>`}
    </div>`)}
    <div class="btnrow mt12">
      <button class="btn sm wa" onClick=${() => openSend(month)}><${Icon} name="whatsapp" size=${18} />${t('إرسال الكشف')}</button>
      <button class="btn sm outline" onClick=${() => toggleLock(month)}><${Icon} name=${locked ? 'unlock' : 'lock'} size=${18} />${locked ? t('فتح الشهر') : t('إقفال الشهر')}</button>
    </div>
  </div>`;
}

export async function toggleLock(month) {
  const on = !monthLocked(month);
  const ok = await confirmDialog(on
    ? { title: t('إقفال {m}؟', { m: monthTitle(month) }), message: t('لن تتغير مصاريف هذا الشهر وما قبله ولا دفعاته. الباقي على كل شخص ينتقل وحده إلى الشهر التالي، ويمكنك فتح الشهر متى شئت.'), ok: t('إقفال') }
    : { title: t('فتح {m}؟', { m: monthTitle(month) }), message: t('يمكن بعدها تعديل هذا الشهر والشهور التي بعده.'), ok: t('فتح') });
  if (!ok) return;
  try { await lockMonth(month, on); toast(on ? t('أُقفل الشهر') : t('فُتح الشهر')); } catch (e) { toastError(e); }
}

// ======================= الأسماء =======================
function NamesSheet({ close, month }) {
  useStore();
  const cur = monthNames(month);
  const all = [ME, ...members().map((m) => m.id)];
  const [sel, setSel] = useState(() => (cur.length ? cur : all));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const cfg = sharedCfg();
  const show = (e) => setErr(t(e.message, e.params));
  const add = async () => {
    if (!name.trim()) return;
    setErr('');
    try { const m = await saveMember({ name, phone }); setSel((s) => [...s, m.id]); setName(''); setPhone(''); } catch (e) { show(e); }
  };
  const toggle = (id) => {
    setErr('');
    if (sel.includes(id) && busyInMonth(id, month)) { setErr(t('«{name}» له حركات في هذا الشهر، فلا يمكن إخراجه منه.', { name: mName(id) })); return; }
    setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  };
  const edit = async (id) => {
    setErr('');
    const old = members().find((m) => m.id === id);
    const r = await openSheet(NameEdit, { id, name: id === ME ? cfg.meName : old?.name, phone: old?.phone || '' }, { dialog: true });
    if (r === 'removed') setSel((s) => s.filter((x) => x !== id));
  };
  const save = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      if (name.trim()) { const m = await saveMember({ name, phone }); sel.push(m.id); }
      const order = all.concat(sel.filter((x) => !all.includes(x))).filter((x) => sel.includes(x));
      await setMonthNames(month, order);
      toast(order.length ? t('تم حفظ أسماء الشهر') : t('أُوقف التقسيم'));
      close(true);
    } catch (e) { setBusy(false); show(e); }
  };
  return html`<${SheetHead} title=${t('أسماء {m}', { m: monthTitle(month) })} close=${() => close()} />
    <div class="sh-body">
      <div class="hint mb8">${t('إجمالي مصاريف الشهر يُقسم بالتساوي على الأسماء المحددة. الشهر التالي يبدأ بالأسماء نفسها، والشهور السابقة لا تتغير.')}</div>
      <div class="list" style="box-shadow:none;border:1px solid var(--line)">
        ${all.map((id) => { const on = sel.includes(id); return html`<div class="item plain namerow" key=${id}>
          <button class="grow row gap8" role="checkbox" aria-checked=${on ? 'true' : 'false'} onClick=${() => toggle(id)}><span class=${`cbx ${on ? 'on' : ''}`}>${on && html`<${Icon} name="check" size=${15} stroke=${3} />`}</span><span class="grow"><b class="wrapname">${mName(id)}</b>${id !== ME && html`<div class=${`tiny num ${phoneOf(id) ? 'muted' : 'nophone'}`}>${phoneOf(id) || t('بلا رقم')}</div>`}</span></button>
          <button class="iconbtn" aria-label=${`${t('تعديل')} ${mName(id)}`} onClick=${() => edit(id)}><${Icon} name="edit" size=${18} /></button></div>`; })}
      </div>
      <div class="row gap8 mt12"><input class="input grow" value=${name} placeholder=${t('اسم جديد')} onInput=${(e) => { setName(e.target.value); setErr(''); }} onKeyDown=${(e) => e.key === 'Enter' && add()} />
        <input class="input ltr" style="width:44%;flex:none" type="tel" value=${phone} placeholder=${t('رقم واتساب')} onInput=${(e) => setPhone(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && add()} /></div>
      <button class="btn outline block mt8" disabled=${!name.trim()} onClick=${add}><${Icon} name="plus" size=${18} />${t('إضافة الاسم')}</button>
      ${cashbox() && html`<div class="row between gap8 mt16"><div><div class="small bold">${t('أضف الدفعات إلى رصيد الصندوق')}</div><div class="tiny muted">${t('صندوق المحل في أعلى صفحة المصاريف')}</div></div><${Toggle} label=${t('أضف الدفعات إلى رصيد الصندوق')} on=${cfg.cash !== false} onChange=${(v) => saveSharedCfg({ cash: v }).catch(toastError)} /></div>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${busy || (!cur.length && !sel.length)} onClick=${save}><${Icon} name="check" size=${20} />${sel.length || !cur.length ? t('حفظ') : t('إيقاف التقسيم')}</button></div>`;
}
export const openNames = (month) => openSheet(NamesSheet, { month }, {});

const phoneOf = (id) => members({ all: true }).find((m) => m.id === id)?.phone || '';

function NameEdit({ close, id, name: n0, phone: p0 }) {
  const [name, setName] = useState(n0 || '');
  const [phone, setPhone] = useState(p0);
  const [err, setErr] = useState('');
  const me = id === ME;
  const show = (e) => setErr(t(e.message, e.params));
  const save = async () => { try { if (me) await saveSharedCfg({ meName: name }); else await saveMember({ id, name, phone }); close(true); } catch (e) { show(e); } };
  const del = async () => {
    if (!(await confirmDialog({ title: t('حذف «{name}»؟', { name: n0 }), message: t('الشهور السابقة تبقى كما هي.'), ok: t('حذف'), danger: true }))) return;
    try { await removeMember(id); close('removed'); } catch (e) { show(e); }
  };
  return html`<div class="dialog" role="dialog"><h3>${me ? t('اسمك في الكشف') : t('تعديل الاسم')}</h3>
    <input class="input" value=${name} placeholder=${me ? t('أنا') : t('الاسم')} onInput=${(e) => setName(e.target.value)} />
    ${!me && html`<input class="input ltr mt8" type="tel" value=${phone} placeholder=${t('رقم واتساب')} onInput=${(e) => setPhone(e.target.value)} />`}
    ${err && html`<div class="err mt8">${err}</div>`}
    <div class="btnrow mt16">${!me && html`<button class="btn" style="color:var(--danger)" onClick=${del}>${t('حذف')}</button>`}<button class="btn" onClick=${() => close()}>${t('إلغاء')}</button><button class="btn primary" disabled=${!me && !name.trim()} onClick=${save}>${t('حفظ')}</button></div></div>`;
}

// ======================= الدفعة =======================
export const openPay = ({ month, m, id }) => import('./forms.js').then((x) => x.openEntry({ kind: 'pay', month, pay: { m, id } }));

export function PayForm({ close, month, m: m0, id, tabs }) {
  const orig = id ? sharedPays().find((p) => p.id === id) : null;
  const mo = sharedMonth(month);
  const people = [...new Set([...(mo ? rowPeople(mo) : []), ...(orig ? [orig.m] : [])])];
  const owes = (p, c) => Math.max(0, -(mo?.cur[c]?.rows[p]?.net || 0));
  const [m, setM] = useState(orig?.m || m0 || null);
  const [currency, setCurrency] = useState(() => orig?.currency || (m0 && activeCurrencies().find((c) => owes(m0, c))) || primaryCurrency());
  const [amount, setAmount] = useState(() => (orig ? centsToInput(orig.amount) : m0 && owes(m0, currency) ? centsToInput(owes(m0, currency)) : ''));
  const [kind, setKind] = useState(orig?.kind || 'in');
  const [note, setNote] = useState(orig?.note || '');
  const [when, setWhen] = useState(orig ? isoToLocalInput(orig.occurredAt) : null);
  const [more, setMore] = useState(!!orig);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const parsed = parseAmount(amount);
  const due = m ? owes(m, currency) : 0;
  const pick = (p) => { const auto = !amount || (m && parsed.ok && parsed.cents === owes(m, currency)); setM(p); if (auto && kind === 'in') setAmount(owes(p, currency) ? centsToInput(owes(p, currency)) : ''); };
  const save = async () => {
    if (saving) return;
    if (!m) { setErr(t('اختر الشخص')); return; }
    if (!parsed.ok) { setErr(t(parsed.error)); return; }
    if (when && isNaN(new Date(when))) { setErr(t('التاريخ غير صحيح')); return; }
    setSaving(true);
    try {
      await saveSharedPay({ id, m, amount: parsed.cents, currency, kind, month, note, occurredAt: when ? localInputToISO(when) : undefined });
      const r = sharedMonth(month)?.cur[currency]?.rows[m];
      toast(`${kind === 'in' ? t('حُسبت دفعة {name}', { name: mName(m) }) : t('سُجّل الاسترداد')} · ${netWords(m, r?.net || 0, currency)}`, 'ok', 3600);
      close(true);
    } catch (e) { setSaving(false); setErr(t(e.message, e.params)); }
  };
  const del = async () => {
    if (!(await confirmDialog({ title: t('حذف هذه الدفعة؟'), message: `${mName(orig.m)} · ${money(orig.amount, orig.currency)}`, ok: t('حذف'), danger: true }))) return;
    try { await voidSharedPay(id); toast(t('حُذفت الدفعة')); close(true); } catch (e) { toastError(e); }
  };
  return html`<${SheetHead} title=${orig ? t('تعديل الدفعة') : t('دفعة لمصاريف {m}', { m: monthTitle(month) })} close=${() => close()} />
    <div class="sh-body">
      ${tabs}
      <div class="amount-box"><${CurrencySeg} small value=${currency} extra=${orig ? [orig.currency] : []} onChange=${setCurrency} /><${AmountInput} value=${amount} onInput=${setAmount} autoFocus=${!m0 && !orig} onEnter=${save} /></div>
      <div class="flabel mt16 mb8">${kind === 'in' ? t('ممن الدفعة؟') : t('لمن رُدّ المبلغ؟')}</div>
      <div class="row wrap gap6">${people.map((p) => html`<button class=${`chip ${m === p ? 'on' : ''}`} onClick=${() => pick(p)}>${mName(p)}</button>`)}</div>
      ${m && kind === 'in' && html`<div class="hint mt8">${netWords(m, mo?.cur[currency]?.rows[m]?.net || 0, currency)}${due > 0 && parsed.cents !== due ? html` · <button class="link" onClick=${() => setAmount(centsToInput(due))}>${t('كامل الباقي')}</button>` : ''}</div>`}
      <div class="field mt16"><input class="input" placeholder=${t('ملاحظة (اختياري)')} value=${note} onInput=${(e) => setNote(e.target.value)} /></div>
      <button class="morebtn mt12" aria-expanded=${more ? 'true' : 'false'} onClick=${() => setMore(!more)}><span class="grow"><b class="small">${t('تفاصيل أكثر')}</b>${!more && html`<div class="tiny muted">${t('التاريخ، أو ردّ مبلغ لشخص')}</div>`}</span><${Icon} name="chevD" size=${18} class=${more ? 'flipy' : ''} /></button>
      ${more && html`<${Field} label=${t('التاريخ والوقت')} hint=${when ? '' : t('الآن (تلقائي)')}><${DateInput} type="datetime-local" value=${when || isoToLocalInput()} max=${isoToLocalInput()} onInput=${(e) => setWhen(e.target.value)} /></${Field}>
        <${Field} label=${t('نوع العملية')} hint=${kind === 'out' ? t('مبلغ أخذه من الصندوق، فيُخصم مما دفعه.') : ''}><${Seg} small value=${kind} onChange=${setKind} options=${[{ v: 'in', l: t('دفع للصندوق') }, { v: 'out', l: t('أخذ من الصندوق') }]} /></${Field}>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving || !parsed.ok || !m} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ الدفعة')}</button>
      ${orig && html`<button class="btn ghost block mt8" style="color:var(--danger)" onClick=${del}><${Icon} name="trash" size=${18} />${t('حذف')}</button>`}</div>`;
}

/** سطر دفعة في قائمة حركات الشهر */
export function PayRow({ p, plain }) {
  const out = p.kind === 'out';
  const tap = () => (monthLocked(p.month) ? toast(t('هذا الشهر مقفل. افتحه أولًا من صفحة المصاريف.'), 'warn') : openPay({ month: p.month, id: p.id }));
  return html`<button class="item" onClick=${tap}>
    <span class=${`tico ${out ? 'received' : 'debt_me'}`}><${Icon} name="handCoins" size=${20} /></span>
    <div class="grow"><div class="t1 wrapname">${plain ? (out ? t('أخذ من الصندوق') : t('دفع للصندوق')) : out ? t('{name} أخذ من الصندوق', { name: mName(p.m) }) : t('دفعة من {name}', { name: mName(p.m) })}</div><div class="t2 wrapname">${[p.note, plain ? fmtDate(p.occurredAt) : ''].filter(Boolean).join(' · ')}</div></div>
    <div class="end"><span class=${`num bold ${out ? 'cout' : 'cin'}`} dir="ltr">${out ? '−' : '+'}${fmt(p.amount)} ${curShort(p.currency)}</span></div></button>`;
}

// ======================= صفحة الشخص =======================
export const openPerson = (id, month) => openSheet(PersonSheet, { id, month }, { full: true });
function PersonSheet({ close, id, month }) {
  useStore();
  const mo = sharedMonth(month);
  const locked = monthLocked(month);
  if (!mo) return html`<${SheetHead} title=${mName(id)} close=${() => close()} />`;
  const list = curs(mo);
  const pays = monthPays(month).filter((p) => p.m === id);
  const pocket = monthExpenses(month).filter((e) => e.payer === id && !e.split);
  const line = (k, v, c, sign = '') => (v ? html`<div class="kv"><span class="k">${k}</span><span class="v num">${sign}${money(v, c)}</span></div>` : null);
  return html`<${SheetHead} title=${`${mName(id)} · ${monthTitle(month)}`} close=${() => close()} />
    <div class="sh-body">
      ${(list.length ? list : [primaryCurrency()]).map((c) => { const r = mo.cur[c]?.rows[id] || zero; return html`<div class="card mt8" style="padding:4px 16px">
        ${r.open ? html`<div class="kv"><span class="k">${t('من الشهر السابق')}</span><span class="v num">${netWords(id, r.open, c)}</span></div>` : null}
        <div class="kv"><span class="k">${t('النصيب من المصاريف')}</span><span class="v num">${money(r.share, c)}</span></div>
        ${line(t('دفع للصندوق'), r.in, c)}${line(t('دفع من جيبه'), r.pocket, c)}${line(t('أخذ من الصندوق'), r.out, c)}
        <div class="kv total"><span class="k">${t('الباقي')}</span><span class="v"><${NetBadge} id=${id} net=${r.net} c=${c} /></span></div></div>`; })}
      <div class="btnrow mt12">
        ${!locked && html`<button class="btn primary" onClick=${() => openPay({ month, m: id })}><${Icon} name="plus" size=${18} />${t('دفعة')}</button>`}
        ${id !== ME && html`<button class="btn wa" onClick=${() => openSend(month, id)}><${Icon} name="whatsapp" size=${20} />${t('إرسال')}</button>`}
      </div>
      ${pays.length > 0 && html`<div class="sec-title"><h2>${t('الدفعات')}</h2></div><div class="list">${pays.map((p) => html`<${PayRow} p=${p} plain=${true} key=${p.id} />`)}</div>`}
      ${pocket.length > 0 && html`<div class="sec-title"><h2>${t('دفعها من جيبه')}</h2></div><div class="list">${pocket.map((e) => html`<button class="item" key=${e.id} onClick=${() => { close(); go('expense', { id: e.id }); }}>
        <div class="grow"><div class="t1 wrapname">${expTitle(e)}</div><div class="t2">${fmtDate(e.occurredAt)}</div></div><div class="end"><b class="num">${money(e.amount, e.currency)}</b></div></button>`)}</div>`}
    </div>`;
}

/** نص واتساب لشخص: نصيبه وما دفعه والباقي عليه */
export function personText(id, month) {
  const mo = sharedMonth(month);
  const out = [t('مرحبًا {name}', { name: mName(id) }), t('حساب مصاريف {m}', { m: monthTitle(month) })];
  for (const c of curs(mo)) {
    const x = mo.cur[c];
    const r = x.rows[id] || zero;
    out.push('');
    if (curs(mo).length > 1) out.push(`${curName(c)}:`);
    out.push(`${t('إجمالي المصاريف')}: ${money(x.total, c)} (${t('عدد الأشخاص')}: ${mo.names.length})`);
    if (r.open) out.push(`${t('من الشهر السابق')}: ${r.open < 0 ? t('عليك {x}', { x: money(r.open, c) }) : t('لك {x}', { x: money(r.open, c) })}`);
    out.push(`${t('نصيبك')}: ${money(r.share, c)}`, t('دفعت {x}', { x: money(r.in + r.pocket - r.out, c) }));
    out.push(`*${r.net < 0 ? t('الباقي عليك {x}', { x: money(r.net, c) }) : r.net > 0 ? t('لك {x}', { x: money(r.net, c) }) : t('الحساب مسدد')}*`);
  }
  return out.join('\n');
}

/** نص المجموعة: الإجمالي ثم الباقي على كل شخص أو له */
export function groupText(month) {
  const mo = sharedMonth(month);
  const out = [`*${t('كشف مصاريف {m}', { m: monthTitle(month) })}*`];
  for (const c of curs(mo)) {
    const x = mo.cur[c];
    out.push('', `${t('إجمالي المصاريف')}: ${money(x.total, c)}`);
    if (x.equal && x.each) out.push(`${t('نصيب كل شخص')}: ${money(x.each, c)}`);
    for (const id of rowPeople(mo)) { const n = x.rows[id]?.net || 0; out.push(`• ${mName(id)}: ${n < 0 ? t('عليه {x}', { x: money(n, c) }) : n > 0 ? t('له {x}', { x: money(n, c) }) : t('مسدد')}`); }
  }
  return out.join('\n');
}

// ======================= الإرسال للأشخاص =======================
/** الكشف يُرسل للجميع، فيحتاج اسم صاحب الدفتر بدل «أنا». يعيد false إن ألغى */
async function needMyName(month) {
  const mo = sharedMonth(month);
  if (!mo || !rowPeople(mo).includes(ME) || sharedCfg().meName) return true;
  const n = await promptDialog({ title: t('اسمك في الكشف'), message: t('سيظهر بدل «أنا» لأن الكشف يُرسل للجميع.'), placeholder: t('مثال: أبو محمد'), ok: t('متابعة') });
  if (!n) return false;
  try { await saveSharedCfg({ meName: n }); return true; } catch (e) { toastError(e); return false; }
}
export async function openSend(month, only = null) {
  if (!sharedMonth(month) || (!monthExpenses(month).length && !monthPays(month).length)) { exportMonth(month); return; }
  if (await needMyName(month)) openSheet(SendSheet, { month, only }, { full: !only });
}

const SEQ_WAIT = 2500; // مهلة قبل فتح الشخص التالي، ليتمكن من الإيقاف

function SendSheet({ close, month, only }) {
  useStore();
  const mo = sharedMonth(month);
  const [mode, setMode] = useState('pdf');
  const [busy, setBusy] = useState(null);
  const [now, setNow] = useState({});
  const file = useRef(null);
  const sent = (kv('sharedSent') || {})[month] || {};
  const people = only ? [only] : rowPeople(mo).filter((id) => id !== ME);
  const cc = business()?.countryCode || '966';
  const pdf = async () => {
    if (file.current?.ver !== S.ver) file.current = { ver: S.ver, f: await monthPdfFile(month) };
    return file.current.f;
  };
  /** يفتح واتساب على شخص واحد (أو المجموعة)، ويعيد true إن فُتح */
  const go1 = async (id) => {
    if (busy) return false;
    const m = members({ all: true }).find((x) => x.id === id);
    if (id && !m?.phone) { await openSheet(NameEdit, { id, name: m?.name || '', phone: '' }, { dialog: true }); return false; }
    let ok = false;
    const phone = id ? intlPhone(m.phone, cc) : '';
    const text = id ? personText(id, month) : groupText(month);
    setBusy(id || 'group');
    try {
      if (mode === 'pdf') {
        const f = await pdf();
        try { await shareToWhatsApp({ file: f, phone, text }); } catch (e) { if (e?.code !== 'NOT_INSTALLED') throw e; toast(t('واتساب غير مثبت. اختر طريقة مشاركة أخرى.'), 'err'); await shareFiles({ files: [f], text, title: monthTitle(month) }); }
      } else await openWhatsAppText(phone, text);
      setNow((x) => ({ ...x, [id || 'group']: true }));
      await setKV('sharedSent', { ...(kv('sharedSent') || {}), [month]: { ...((kv('sharedSent') || {})[month] || {}), [id || 'group']: nowISO() } });
      if (file.current) file.current.ver = S.ver;
      ok = true;
    } catch (e) { toastError(e); }
    setBusy(null);
    return ok;
  };

  // ---- إرسال للكل بالتتابع: يُفتح واتساب على الأول، وعند الرجوع إلى التطبيق يُفتح التالي وحده بعد مهلة قصيرة ----
  const [seq, setSeq] = useState(null); // { ids, i, wait }، wait: رجع إلى التطبيق والتالي على وشك الفتح
  const run = useRef({ on: false, away: false, opening: false, timer: 0 }).current;
  const stopSeq = () => { run.on = false; clearTimeout(run.timer); setSeq(null); };
  const returned = () => setSeq((s) => (s && !s.wait ? { ...s, wait: true } : s));
  const step = async (ids, i) => {
    clearTimeout(run.timer);
    run.on = true;
    run.opening = true;
    setSeq({ ids, i, wait: false });
    const ok = await go1(ids[i]);
    run.opening = false;
    if (!run.on) return;
    if (!ok) { stopSeq(); return; }
    // لم يغادر التطبيق (قائمة مشاركة الآيفون تُفتح فوقه): ننتقل إلى التالي
    if (!run.away) run.timer = setTimeout(returned, 1500);
  };
  run.step = step;
  useEffect(() => {
    const off = onAppState((active) => {
      run.away = !active;
      clearTimeout(run.timer);
      if (!run.on) return;
      if (active) { if (!run.opening) returned(); } else setSeq((s) => (s && s.wait ? { ...s, wait: false } : s));
    });
    return () => { off(); run.on = false; clearTimeout(run.timer); };
  }, []);
  useEffect(() => {
    if (!seq?.wait) return undefined;
    if (seq.i + 1 >= seq.ids.length) { stopSeq(); toast(t('انتهى الإرسال للكل')); return undefined; }
    const tm = setTimeout(() => run.step(seq.ids, seq.i + 1), SEQ_WAIT);
    return () => clearTimeout(tm);
  }, [seq]);
  const withPhone = people.filter((id) => phoneOf(id));
  const left = withPhone.filter((id) => !sent[id]);
  const noPhone = people.length - withPhone.length;
  const seqNext = seq && seq.ids[seq.i + 1];
  const row = (id, name, sub, net) => { const done = sent[id]; return html`<div class=${`srow2 ${done ? 'done' : ''}`} key=${id}>
    <div class="grow"><div class="row gap6 wrap"><b class="wrapname">${name}</b>${net}</div><div class="tiny muted">${sub}${done ? html` · <span class="cin">✓ ${t('أُرسل {d}', { d: fmtDate(done) })}</span>` : ''}</div></div>
    <button class=${`btn sm ${done ? 'outline' : 'wa'}`} disabled=${!!busy} aria-label=${`${t('إرسال')} ${name}`} onClick=${() => go1(id === 'group' ? null : id)}>${busy === id ? html`<span class="spin"></span>` : html`<${Icon} name=${done ? 'check' : 'whatsapp'} size=${19} />`}${done && now[id] ? t('تم') : t('إرسال')}</button></div>`; };
  const n = people.filter((id) => sent[id]).length;
  return html`<${SheetHead} title=${t('إرسال كشف {m}', { m: monthTitle(month) })} close=${() => close()} />
    <div class="sh-body">
      <${Seg} value=${mode} onChange=${setMode} options=${[{ v: 'pdf', l: t('كشف PDF كامل') }, { v: 'text', l: t('رسالة قصيرة') }]} />
      <div class="hint mt8">${mode === 'pdf' ? t('ملف فيه كل المصاريف والدفعات، ومعه رسالة بحساب الشخص.') : t('نصيب الشخص وما دفعه والباقي عليه.')} ${platform === 'ios' && mode === 'pdf' ? t('على الآيفون: اختر واتساب ثم اسم الشخص.') : t('تُفتح محادثته في واتساب، وتضغط أنت زر الإرسال.')}</div>
      ${!only && people.length > 1 && html`<${Bar} pct=${Math.round((n / people.length) * 100)} label=${t('أُرسل')} /><div class="tiny muted mt4">${t('أُرسل إلى {n} من {m}', { n, m: people.length })}</div>`}
      ${seq ? html`<div class="seqcard mt12" role="status">
          <div class="row between gap8"><b class="wrapname">${seq.wait && seqNext ? t('التالي: {name}', { name: mName(seqNext) }) : t('الآن: {name}', { name: mName(seq.ids[seq.i]) })}</b><span class="num small muted">${seq.i + (seq.wait && seqNext ? 2 : 1)} / ${seq.ids.length}</span></div>
          <div class="tiny muted mt4">${seq.wait ? t('يُفتح واتساب عليه بعد لحظة.') : seqNext ? t('اضغط إرسال في واتساب ثم ارجع إلى هنا، فيُفتح التالي وحده.') : t('هذا آخر شخص. اضغط إرسال في واتساب.')}</div>
          <div class=${`seqbar ${seq.wait ? 'go' : ''}`}><i style=${`animation-duration:${SEQ_WAIT}ms`}></i></div>
          <div class="btnrow mt8"><button class="btn sm outline" onClick=${stopSeq}>${t('إيقاف الإرسال')}</button>${seqNext && html`<button class="btn sm wa" disabled=${!!busy} onClick=${() => step(seq.ids, seq.i + 1)}>${t('افتح التالي')}</button>`}</div>
        </div>`
        : !only && withPhone.length > 1 && html`<button class="btn wa block mt12" disabled=${!!busy} onClick=${() => step(left.length ? left : withPhone, 0)}><${Icon} name="whatsapp" size=${20} />${left.length ? t('إرسال للكل بالتتابع') : t('إعادة الإرسال للكل')}</button>
          ${noPhone > 0 && html`<div class="tiny muted mt4">${t('{n} بلا رقم. أضف الرقم ليشمله الإرسال.', { n: noPhone })}</div>`}`}
      <div class="card mt12" style="padding:2px 14px">
        ${people.map((id) => { const p = phoneOf(id); return row(id, mName(id), p ? html`<bdi class="num">${prettyIntl(intlPhone(p, cc))}</bdi>` : html`<span class="nophone">${t('أضف رقمه أولًا')}</span>`, curs(mo).map((c) => html`<${NetBadge} id=${id} net=${mo.cur[c]?.rows[id]?.net || 0} c=${c} />`)); })}
      </div>
      ${!only && html`<div class="card mt12" style="padding:2px 14px">${row('group', t('مجموعة واتساب'), t('أرسله مرة واحدة واختر المجموعة'), '')}</div>
        <button class="btn ghost block mt12" onClick=${() => exportMonth(month)}><${Icon} name="download" size=${18} />${t('حفظ أو مشاركة بطريقة أخرى')}</button>`}
    </div>`;
}

// ======================= كشف الشهر PDF =======================
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const INK = '#0B5D4E';

const docTitle = (month, book) => (book === 'personal' ? t('المصاريف الشخصية: {m}', { m: monthTitle(month) }) : t('كشف مصاريف {m}', { m: monthTitle(month) }));

/** مستند الشهر: الملخص، حساب الأشخاص، توزيع المصاريف، ثم كل المصاريف والدفعات */
export function buildMonthDoc(month, book = 'shop') {
  // الكشف الشخصي: قائمة مصاريف صاحب الدفتر وحده، بلا أشخاص ولا دفعات ولا صندوق
  const personal = book === 'personal';
  const mo = personal ? null : sharedMonth(month);
  const b = business() || {};
  const allEx = monthExpenses(month, book);
  const allPays = personal ? [] : monthPays(month);
  const list = [...new Set([...(mo ? curs(mo) : []), ...allEx.map((e) => e.currency)])];
  const used = list.filter((c) => allEx.some((e) => e.currency === c) || allPays.some((p) => p.currency === c) || (mo && Object.values(mo.cur[c]?.rows || {}).some((r) => r.net || r.open)));
  const sections = [];
  const pill = (net, c) => rawCell(`<span class="pill ${net < 0 ? 'neg' : net > 0 ? 'pos' : 'zero'}">${esc(net < 0 ? t('عليه {x}', { x: fmt(-net) }) : net > 0 ? t('له {x}', { x: fmt(net) }) : t('مسدد'))}</span>`);
  for (const c of used.length ? used : [primaryCurrency()]) {
    const x = mo?.cur[c];
    const shared = !!(x && mo.names.length);
    const ex = allEx.filter((e) => e.currency === c).reverse();
    const pays = allPays.filter((p) => p.currency === c).reverse();
    const total = ex.reduce((s, e) => s + e.amount, 0);
    const tag = used.length > 1 ? ` — ${curName(c)}` : '';
    const cards = [[t('إجمالي المصاريف'), money(total, c)]];
    if (shared) {
      cards.push([x.equal ? t('نصيب كل شخص') : t('عدد الأشخاص'), x.equal ? money(x.each, c) : String(mo.names.length)]);
      cards.push([t('دُفع للصندوق'), money(x.boxIn - x.boxOut, c)]);
      // الصندوق في الكشف هو نفسه الظاهر في أعلى صفحة المصاريف: قبل تحديد الرصيد ما تجمّع من الدفعات، وبعده الرصيد الفعلي (للشهر الجاري فقط)
      const real = cashLedger().box;
      const b = real ? cashLedger().bal[c] || 0 : x.box;
      if (!real) cards.push([b < 0 ? t('ناقص في الصندوق') : t('الباقي في الصندوق'), money(b, c), b < 0 ? 'on' : 'me']);
      else if (month === monthKey()) cards.push([b < 0 ? t('ناقص في الصندوق') : t('رصيد الصندوق'), money(b, c), b < 0 ? 'on' : 'me']);
    } else cards.push([t('عدد المصاريف'), String(ex.length)]);
    const cats = {};
    for (const e of ex) cats[e.categoryId] = (cats[e.categoryId] || 0) + e.amount;
    const catRows = Object.entries(cats).sort((p, q) => q[1] - p[1]);
    const max = catRows[0]?.[1] || 1;
    const bars = catRows.length > 1 ? `<div class="mbars">${catRows.map(([cid, v]) => { const k = S.categories.get(cid); return `<div><span class="n">${esc(catName(k))}</span><span class="b"><i style="width:${Math.max(2, Math.round((v / max) * 100))}%;background:${catColor(k)}"></i></span><span class="v num">${fmt(v)}</span><span class="p num">${total ? Math.round((v / total) * 100) : 0}%</span></div>`; }).join('')}</div>` : '';
    sections.push({ key: 'sum', summary: cards, gapAfter: true });
    if (shared) {
      const people = rowPeople(mo);
      const open = people.some((id) => x.rows[id]?.open);
      const cols = [{ key: 'n', label: t('الاسم'), width: open ? '26%' : '31%' }, ...(open ? [{ key: 'o', label: t('من الشهر السابق'), width: '19%', align: 'n' }] : []), { key: 's', label: t('النصيب'), width: open ? '16%' : '21%', align: 'n' }, { key: 'p', label: t('المدفوع'), width: open ? '16%' : '21%', align: 'n' }, { key: 'b', label: t('الباقي'), width: open ? '23%' : '27%', align: 'n' }];
      sections.push({ title: `${t('حساب الأشخاص')}${tag}`, color: INK, columns: cols, rows: people.map((id) => { const r = x.rows[id] || zero; const paid = r.in + r.pocket - r.out; return { cls: 'big', cells: { n: mName(id), o: r.open ? (r.open < 0 ? t('عليه {x}', { x: fmt(-r.open) }) : t('له {x}', { x: fmt(r.open) })) : '—', s: fmt(r.share), p: fmt(paid), b: pill(r.net, c) }, raw: { o: r.open / 100, s: r.share / 100, p: paid / 100, b: r.net / 100 } }; }) });
    }
    if (bars) sections.push({ title: `${t('أين صُرفت؟')}${tag}`, color: INK, html: bars, bare: true });
    if (ex.length) {
      sections.push({
        title: `${t('المصاريف')}${tag} (${ex.length})`, color: INK,
        columns: [{ key: 'd', label: t('التاريخ'), width: '15%' }, { key: 'n', label: t('البيان'), width: shared ? '31%' : '45%' }, { key: 'c', label: t('التصنيف'), width: shared ? '18%' : '20%' }, ...(shared ? [{ key: 'w', label: t('دفعها'), width: '17%' }] : []), { key: 'a', label: t('المبلغ'), width: '19%', align: 'n' }],
        rows: ex.map((e) => ({ cells: { d: fmtDate(e.occurredAt), c: e.categoryId ? catName(S.categories.get(e.categoryId)) : '—', n: [e.note || (e.payee ? '' : expTitle(e)), e.payee, shared && e.skip?.length && mo.names.some((m) => e.skip.includes(m)) ? t('على: {names}', { names: mo.names.filter((m) => !e.skip.includes(m)).map(mName).join('، ') }) : ''].filter(Boolean).join(' · '), w: e.payer ? mName(e.payer) : t('الصندوق'), a: fmt(e.amount) }, raw: { a: e.amount / 100 } })),
        end: [[t('الإجمالي'), money(total, c)]],
      });
    }
    if (pays.length) {
      const sum = pays.reduce((s, p) => s + (p.kind === 'out' ? -p.amount : p.amount), 0);
      sections.push({
        title: `${t('الدفعات')}${tag} (${pays.length})`, color: INK,
        columns: [{ key: 'd', label: t('التاريخ'), width: '15%' }, { key: 'n', label: t('الاسم'), width: '28%' }, { key: 't', label: t('البيان'), width: '38%' }, { key: 'a', label: t('المبلغ'), width: '19%', align: 'n' }],
        rows: pays.map((p) => ({ cells: { d: fmtDate(p.occurredAt), n: mName(p.m), t: [p.kind === 'out' ? t('أخذ من الصندوق') : t('دفع للصندوق'), p.note].filter(Boolean).join(' · '), a: `${p.kind === 'out' ? '−' : ''}${fmt(p.amount)}` }, raw: { a: (p.kind === 'out' ? -p.amount : p.amount) / 100 } })),
        end: [[t('الإجمالي'), `${sum < 0 ? '−' : ''}${money(sum, c)}`]],
      });
    }
  }
  const old = mo?.names.length ? allEx.filter((e) => e.split).length : 0;
  return { style: 'month', ...(old ? { notice: t('فيها {n} مقسّمة بالطريقة السابقة ولا تدخل في هذا التقسيم.', { n: old }) } : {}), title: docTitle(month, book), header: { shop: b.name, shopSub: b.phone, docLines: [`${t('تاريخ الإصدار')}: ${fmtDate(nowISO())}`] }, contLabel: monthTitle(month), sections };
}

/** ملف PDF جاهز للإرسال */
async function monthPdfFile(month) {
  const doc = finishDoc(buildMonthDoc(month));
  const { renderDocument } = await import('../../export/pdf.js');
  const r = await withBusy(t('جارٍ تجهيز الملف…'), (setP) => renderDocument(doc, { onProgress: (p) => setP(p) }));
  return writeTemp(`${safeFileName(t('كشف مصاريف {m}', { m: monthTitle(month) }))}.pdf`, r.pdf, 'application/pdf');
}

export async function exportMonth(month, book = 'shop') {
  const personal = book === 'personal';
  if (!monthExpenses(month, book).length && (personal || !monthPays(month).length)) { toast(t('لا توجد مصاريف في هذا الشهر'), 'warn'); return; }
  if (!personal && !(await needMyName(month))) return;
  const v = await actionSheet(docTitle(month, book), [{ value: 'pdf', label: 'PDF', sub: t('للإرسال أو الطباعة'), icon: 'file' }, { value: 'image', label: t('صورة'), sub: t('مناسبة لمجموعة واتساب'), icon: 'image' }, { value: 'xlsx', label: 'Excel', icon: 'sheet' }]);
  if (v) exportReport(v, buildMonthDoc(month, book), docTitle(month, book));
}
