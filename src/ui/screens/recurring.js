// الحركات المتكررة: إيجار، راتب، قسط شهري… تُسجَّل تلقائيًا في موعدها أو يذكّر بها التطبيق
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, recurringList, recurringPending, recurringValid, saveRecurring, deleteRecurring, settleRecurring, runRecurring, categoriesList, analysis, isOwner } from '../../data/store.js';
import { useStore, Header, Empty, Field, Seg, Toggle, CurrencySeg, AmountInput, DateInput, curShort, FLOW_META, FLOWS, flowOf, flowLabel, typeForFlow, flowHint, catName } from '../components.js';
import { go, toast, toastError, confirmDialog, openSheet, SheetHead } from '../nav.js';
import { pickContact } from './forms.js';
import { catIcon, catColor, catOptions } from '../cats.js';
import { DropField } from '../drop.js';
import { toastExpenseSaved } from './budget.js';
import { NotAllowed, daysText } from './common.js';
import { FREQS } from '../../core/recurring.js';
import { fmt, parseAmount, centsToInput, primaryCurrency } from '../../core/money.js';
import { dayKey, fmtDate, addDays, daysBetween } from '../../core/util.js';

const FREQ_TXT = { weekly: 'كل أسبوع', monthly: 'كل شهر', yearly: 'كل سنة' };

/** اسم الحركة المتكررة: الاسم المختصر، وإلا التصنيف أو اسم الشخص */
export function recTitle(r) {
  if (r.title) return r.title;
  if (r.kind === 'expense') return catName(S.categories.get(r.categoryId));
  return S.contacts.get(r.contactId)?.name || t('حركة متكررة');
}
function recSub(r) {
  const what = r.kind === 'expense' ? t('مصروف') : `${t(flowLabel(flowOf(r.type), S.contacts.get(r.contactId)))}${r.title ? ` — ${S.contacts.get(r.contactId)?.name || ''}` : ''}`;
  return `${what} · ${t(FREQ_TXT[r.freq])}`;
}
const money = (r) => `${fmt(r.amount)} ${curShort(r.currency)}`;

/** يسجّل التلقائي المستحق ويُعلم المستخدم بما سُجّل (عند فتح التطبيق والعودة إليه وبعد حفظ قالب) */
export async function runRecurringNow() {
  try {
    const made = await runRecurring();
    if (made.length === 1) toast(t('سُجّلت تلقائيًا: {x}', { x: `${recTitle(made[0].tpl)} ${money(made[0].tpl)}` }), 'ok', 4500);
    else if (made.length > 1) toast(t('سُجّلت تلقائيًا {n} حركات متكررة', { n: made.length }), 'ok', 4500);
  } catch (e) { console.warn('recurring', e); }
}

/** بطاقة «حان موعدها»: تذكيرات تنتظر التسجيل أو التخطي (في الرئيسية وفي شاشة المتكررات) */
export function RecurringDueCard() {
  const [busy, setBusy] = useState(null);
  if (!isOwner()) return null;
  const pend = recurringPending();
  if (!pend.length) return null;
  const act = async (p, record) => {
    if (busy) return;
    setBusy(p.tpl.id);
    try {
      const rec = await settleRecurring(p.tpl.id, record, t('حركة متكررة'));
      if (!record) toast(t('تم تخطي هذا الموعد'));
      else if (p.tpl.kind === 'expense') toastExpenseSaved(rec, t('سُجّلت: {x}', { x: recTitle(p.tpl) }));
      else toast(t('سُجّلت: {x}', { x: recTitle(p.tpl) }));
    } catch (e) { toastError(e); }
    setBusy(null);
  };
  return html`<div class="card mt12 recdue">
    <div class="row gap6 small bold"><${Icon} name="calClock" size=${17} />${t('حركات متكررة حان موعدها')}</div>
    ${pend.map((p) => html`<div class="recrow">
      <div class="grow"><div class="bold wrapname">${recTitle(p.tpl)}</div>
        <div class="tiny muted">${money(p.tpl)} · ${fmtDate(p.date)}${p.more > 0 ? ` · ${t('ومواعيد أخرى بعده: {n}', { n: p.more })}` : ''}</div></div>
      <button class="btn sm primary" disabled=${busy === p.tpl.id} onClick=${() => act(p, true)}>${t('تسجيل')}</button>
      <button class="btn sm outline" disabled=${busy === p.tpl.id} onClick=${() => act(p, false)}>${t('تخطي')}</button>
    </div>`)}
  </div>`;
}

/** فواتير الشهر القادم المسجّلة كمصاريف متكررة: بزر «دفعت» تُسجَّل فورًا وينتقل موعدها */
export function UpcomingCard() {
  const [busy, setBusy] = useState(null);
  if (!isOwner()) return null;
  const today = dayKey();
  const list = recurringList().filter((r) => r.active && r.kind === 'expense' && r.nextDue && r.nextDue <= addDays(today, 31) && recurringValid(r)).sort((a, b) => (a.nextDue < b.nextDue ? -1 : 1));
  if (!list.length) return null;
  const when = (d) => { const n = daysBetween(today, d); return n < 0 ? t('متأخرة {d}', { d: daysText(-n) }) : n === 0 ? t('اليوم') : n === 1 ? t('غدًا') : t('بعد {d}', { d: daysText(n) }); };
  const paid = async (r) => {
    if (busy) return;
    setBusy(r.id);
    try { const rec = await settleRecurring(r.id, true, t('حركة متكررة')); toastExpenseSaved(rec, t('سُجّلت: {x}', { x: recTitle(r) })); } catch (e) { toastError(e); }
    setBusy(null);
  };
  return html`<div class="card mt12">
    <div class="row between"><h3>${t('فواتير قادمة')}</h3><button class="link small" onClick=${() => go('recurring')}>${t('الكل')}</button></div>
    ${list.slice(0, 4).map((r) => html`<div class="recrow" key=${r.id}><div class="grow"><div class="bold wrapname">${recTitle(r)}</div><div class=${`tiny ${r.nextDue < today ? 'cout' : 'muted'}`}>${when(r.nextDue)} · ${fmtDate(r.nextDue)}</div></div>
      <b class="num" style="flex:none">${money(r)}</b><button class="btn sm outline" disabled=${busy === r.id} onClick=${() => paid(r)}>${t('دفعت')}</button></div>`)}
  </div>`;
}

function RecurringForm({ close, tpl }) {
  const editing = !!tpl;
  const cats = categoriesList();
  const today = dayKey();
  const [kind, setKind] = useState(tpl?.kind || 'expense');
  const [amount, setAmount] = useState(tpl ? centsToInput(tpl.amount) : '');
  const [currency, setCurrency] = useState(tpl?.currency || primaryCurrency());
  const [cat, setCat] = useState(tpl?.categoryId || cats.find((c) => c.key === 'rent')?.id || cats[0]?.id);
  const [contactId, setContactId] = useState(tpl?.contactId || null);
  const [flow, setFlow] = useState(tpl?.type ? flowOf(tpl.type) : 'in');
  const [title, setTitle] = useState(tpl?.title || '');
  const [freq, setFreq] = useState(tpl?.freq || 'monthly');
  const [start, setStart] = useState(tpl?.start || today);
  const [mode, setMode] = useState(tpl?.mode || 'auto');
  const [active, setActive] = useState(tpl ? tpl.active : true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const contact = contactId ? S.contacts.get(contactId) : null;
  const parsed = parseAmount(amount);
  // المصروف يُسجَّل تلقائيًا في العادة، وحركة العميل أو المورد يُفضَّل فيها التذكير حتى يتأكد صاحب المحل أنها تمّت
  const pickKind = (v) => { setKind(v); if (!editing) setMode(v === 'tx' ? 'remind' : 'auto'); };
  const choose = async () => { const id = await pickContact(); if (id) setContactId(id); };

  const save = async () => {
    if (saving) return;
    setErr('');
    if (!parsed.ok) { setErr(t(parsed.error)); return; }
    if (kind === 'tx' && !contact) { setErr(t('اختر الشخص أولًا')); return; }
    if (!start) { setErr(t('اختر تاريخ أول موعد')); return; }
    setSaving(true);
    try {
      const keep = tpl && tpl.kind === 'tx' && tpl.contactId === contactId && flowOf(tpl.type) === flow;
      const type = kind === 'tx' ? (keep ? tpl.type : typeForFlow(flow, contact, analysis(contact.id).bal)) : null;
      await saveRecurring({ id: tpl?.id, kind, amount: parsed.cents, currency, categoryId: cat, contactId, type, title, note: tpl?.note || '', freq, start, mode, active });
      toast(t('تم الحفظ'));
      close(true);
      runRecurringNow();
    } catch (e) { setSaving(false); setErr(t(e.message)); }
  };
  const del = async () => {
    if (!(await confirmDialog({ title: t('حذف الحركة المتكررة؟'), message: t('الحركات التي سُجّلت منها سابقًا تبقى كما هي.'), ok: t('حذف'), danger: true }))) return;
    try { await deleteRecurring(tpl.id); toast(t('تم الحذف')); close(true); } catch (e) { toastError(e); }
  };
  const past = start && start < today;

  return html`
    <${SheetHead} title=${editing ? t('تعديل حركة متكررة') : t('حركة متكررة جديدة')} close=${() => close()} />
    <div class="sh-body">
      <${Seg} value=${kind} onChange=${pickKind} options=${[{ v: 'expense', l: t('مصروف') }, { v: 'tx', l: t('عميل أو مورد') }]} />
      <div class="amount-box mt12">
        <${CurrencySeg} small value=${currency} extra=${tpl ? [tpl.currency] : []} onChange=${setCurrency} />
        <${AmountInput} value=${amount} onInput=${setAmount} autoFocus=${!editing} />
      </div>
      ${kind === 'expense' && html`<div class="mt12"><${DropField} label=${t('التصنيف')} value=${cat} onChange=${setCat} options=${catOptions(cat).slice(1)} /></div>`}
      ${kind === 'tx' && html`<div class="mt16">
        <button class="btn outline block" onClick=${choose}><${Icon} name="user" size=${18} /><span class="wrapname">${contact ? contact.name : t('اختر الشخص')}</span></button>
        <div class="mt12"><${Seg} value=${flow} onChange=${setFlow} options=${FLOWS.map((f) => ({ v: f, l: `${FLOW_META[f].sign} ${t(flowLabel(f, contact, contact ? analysis(contact.id).bal : null))}` }))} /></div>
        ${contact && html`<div class="hint mt8">${t(flowHint(flow, contact, analysis(contact.id).bal))}</div>`}
      </div>`}
      <${Field} label=${t('اسم مختصر (اختياري)')}><input class="input" value=${title} onInput=${(e) => setTitle(e.target.value)} placeholder=${t('مثال: إيجار المحل')} /></${Field}>
      <${Field} label=${t('التكرار')}><${Seg} small value=${freq} onChange=${setFreq} options=${FREQS.map((f) => ({ v: f, l: t(FREQ_TXT[f]) }))} /></${Field}>
      <${Field} label=${t('أول موعد')} hint=${past ? (mode === 'auto' ? t('هذا الموعد مضى: تُسجَّل حركته فور الحفظ بتاريخه.') : t('هذا الموعد مضى: يظهر فور الحفظ ضمن ما حان موعده.')) : ''}>
        <${DateInput} value=${start} min=${addDays(today, -62)} onInput=${(e) => setStart(e.target.value)} />
      </${Field}>
      <${Field} label=${t('طريقة التسجيل')} hint=${mode === 'auto' ? t('تُسجَّل الحركة تلقائيًا بتاريخ موعدها عند فتح التطبيق.') : t('يصلك تذكير في موعدها، وتسجّلها أنت بضغطة واحدة.')}>
        <${Seg} small value=${mode} onChange=${setMode} options=${[{ v: 'auto', l: t('تسجيل تلقائي') }, { v: 'remind', l: t('تذكير فقط') }]} />
      </${Field}>
      ${editing && html`<div class="row between mt16"><div><div class="small bold">${t('مفعّلة')}</div><div class="tiny muted">${t('أوقفها مؤقتًا دون حذفها')}</div></div><${Toggle} on=${active} onChange=${setActive} /></div>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot">
      <button class="btn primary block" disabled=${saving} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ')}</button>
      ${editing && html`<button class="btn ghost block mt8" style="color:var(--danger)" onClick=${del}><${Icon} name="trash" size=${18} />${t('حذف')}</button>`}
    </div>`;
}

export function openRecurringForm(tpl) {
  return openSheet(RecurringForm, { tpl }, { full: true });
}

export function RecurringScreen() {
  useStore();
  if (!isOwner()) return html`<${Header} title=${t('الحركات المتكررة')} /><${NotAllowed} />`;
  const list = recurringList();
  return html`<${Header} title=${t('الحركات المتكررة')} actions=${html`<button class="iconbtn soft" aria-label=${t('إضافة حركة متكررة')} onClick=${() => openRecurringForm()}><${Icon} name="plus" /></button>`} />
    <div class="scroll"><div class="page">
      <${RecurringDueCard} />
      ${list.length === 0
        ? html`<${Empty} icon="calClock" title=${t('لا توجد حركات متكررة')} text=${t('أضف الإيجار أو الراتب أو القسط الشهري مرة واحدة، فيسجّله التطبيق في موعده أو يذكّرك به.')}>
            <button class="btn primary" onClick=${() => openRecurringForm()}><${Icon} name="plus" size=${20} />${t('إضافة حركة متكررة')}</button></${Empty}>`
        : html`<div class="list mt12">${list.map((r) => html`<button class="item" style=${r.active ? '' : 'opacity:.55'} onClick=${() => openRecurringForm(r)}>
            <span class=${`tico ${r.kind === 'expense' ? 'exp' : r.type}`} style=${r.kind === 'expense' ? `--tc:${catColor(S.categories.get(r.categoryId))}` : ''}><${Icon} name=${r.kind === 'expense' ? catIcon(S.categories.get(r.categoryId)?.icon) : FLOW_META[flowOf(r.type)].icon} size=${20} /></span>
            <div class="grow"><div class="t1 wrapname">${recTitle(r)}</div><div class="t2 wrapname">${recSub(r)}</div>
              <div class="row wrap gap6 mt4"><span class=${`badge ${r.mode === 'auto' ? 'info' : 'gray'}`}>${r.mode === 'auto' ? t('تلقائي') : t('تذكير')}</span>
                ${!r.active ? html`<span class="badge gray">${t('متوقفة')}</span>` : !recurringValid(r) ? html`<span class="badge danger">${t('تحتاج تعديلًا')}</span>` : html`<span class="tiny muted">${t('الموعد القادم')}: ${fmtDate(r.nextDue)}</span>`}</div></div>
            <div class="end"><span class="amt"><span class="num">${fmt(r.amount)}</span> ${curShort(r.currency)}</span></div>
          </button>`)}</div>
          <div class="hint mt12">${t('الحركة التلقائية تُسجَّل بتاريخ موعدها عند فتح التطبيق، حتى لو فتحته بعد الموعد بأيام.')}</div>`}
    </div></div>`;
}
