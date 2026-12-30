// الصندوق: رصيد النقد الموجود في المحل لكل عملة، وحركاته (قبض وصرف نقدي، مصاريف، تحويل عملة، إيداع وسحب وجرد)
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, cashbox, cashLedger, startCashbox, addCashMove, countCash, voidCashMove, setCashLow, can, isOwner } from '../../data/store.js';
import { useStore, Header, Empty, AmountInput, CurrencySeg, Field, curShort, curName, useProgressive, DateInput, expTitle } from '../components.js';
import { go, toast, toastError, confirmDialog, actionSheet, openSheet, SheetHead } from '../nav.js';
import { fmt, parseAmount, activeCurrencies, primaryCurrency, centsToInput } from '../../core/money.js';
import { fmtRelative, fmtDate, dayKey, isoToLocalInput, localInputToISO } from '../../core/util.js';
import { mName } from './split.js';
import { NotAllowed } from './common.js';

const signed = (v, cur) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))} ${curShort(cur)}`;

function boxCurrencies(bal) {
  return [...new Set([...activeCurrencies(), ...Object.keys(bal).filter((c) => bal[c])])];
}

/**
 * تعديل رصيد الصندوق مباشرة من أعلى صفحة المصاريف: يكتب المستخدم المبلغ الموجود الآن بعملة واحدة.
 * أول مرة يبدأ به الصندوق، وبعدها يُسجَّل الفرق «تعديل الرصيد». preset: رصيد مقترح قبل بدء الصندوق
 */
export const editBox = (currency, preset = 0) => openSheet(BoxSheet, { currency, preset });
function BoxSheet({ close, currency, preset }) {
  const L = cashLedger();
  const now = L.box ? L.bal[currency] || 0 : preset;
  const [val, setVal] = useState(now > 0 ? centsToInput(now) : '');
  const low0 = L.box?.low?.[currency] || 0;
  const [low, setLow] = useState(low0 ? centsToInput(low0) : ''); // حد التنبيه: فارغ = بلا تنبيه
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    const raw = (val || '').trim();
    const p = parseAmount(raw);
    const want = p.ok ? p.cents : /^[0.]+$/.test(raw) ? 0 : null; // صفر مقبول هنا: صندوق فارغ
    if (want === null) { setErr(t(p.error)); return; }
    const lp = parseAmount(low || '');
    const lowWant = lp.ok ? lp.cents : !(low || '').trim() || /^[0.]+$/.test(low.trim()) ? 0 : null;
    if (lowWant === null) { setErr(t(lp.error)); return; }
    setSaving(true);
    try {
      if (!L.box) await startCashbox({ [currency]: want });
      else await countCash(currency, want, 'تعديل الرصيد');
      await setCashLow(currency, lowWant);
      toast(t('حُفظ رصيد الصندوق'));
      close(true);
    } catch (e) { setSaving(false); setErr(t(e.message)); }
  };
  return html`<${SheetHead} title=${t('رصيد الصندوق')} close=${() => close()} />
    <div class="sh-body">
      <p class="small muted" style="margin-top:0;line-height:1.8">${L.box ? t('اكتب المبلغ الموجود في الصندوق الآن، فيتعدّل الرصيد عليه.') : t('اكتب المبلغ الموجود في الصندوق الآن. بعدها يُخصم منه كل مصروف جديد تلقائيًا.')}</p>
      <${Field} label=${curName(currency)} hint=${now < 0 ? t('الرصيد الآن بالسالب: {v}', { v: `−${fmt(-now)} ${curShort(currency)}` }) : ''}><div class="amount-box"><${AmountInput} value=${val} onInput=${(v) => { setVal(v); setErr(''); }} autoFocus onEnter=${save} /></div></${Field}>
      <${Field} label=${t('نبّهني إذا نزل الرصيد عن')} hint=${t('اختياري. اتركه فارغًا إن لم ترد تنبيهًا.')}><div class="lowrow"><input class="input num" inputmode="decimal" autocomplete="off" aria-label=${t('نبّهني إذا نزل الرصيد عن')} placeholder=${t('بلا تنبيه')} value=${low} onInput=${(e) => { setLow(e.target.value); setErr(''); }} /><span class="muted small">${curShort(currency)}</span></div></${Field}>
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
      ${L.box && html`<button class="link bold mt16 row gap6" onClick=${() => { close(); go('cashbox'); }}><${Icon} name="list" size=${17} />${t('حركات الصندوق: إيداع وسحب')}</button>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ')}</button></div>`;
}

function entryInfo(e) {
  if (e.src === 'tx') {
    const name = S.contacts.get(e.contactId)?.name || '';
    return { icon: e.amount > 0 ? 'plus' : 'minus', title: e.amount > 0 ? t('قبض من {n}', { n: name }) : t('صرف إلى {n}', { n: name }), open: () => go('tx', { id: e.id }) };
  }
  if (e.src === 'expense') return { icon: 'receipt', title: t('مصروف: {c}', { c: expTitle(e) }), dup: true, open: () => go('expense', { id: e.id }) };
  if (e.src === 'shared') return { icon: 'handCoins', title: e.amount > 0 ? t('دفعة من {name}', { name: mName(e.member) }) : t('{name} أخذ من الصندوق', { name: mName(e.member) }), open: () => {} };
  if (e.src === 'exchange') return { icon: 'exchange', title: t('تحويل عملة: {a} ← {b}', { a: curName(e.amount < 0 ? e.currency : e.other), b: curName(e.amount < 0 ? e.other : e.currency) }), open: () => go('exchange') };
  // تعديل الرصيد من صفحة المصاريف يظهر باسمه، بلا مصطلح «تسوية جرد»
  const edited = e.kind === 'adjust' && e.note === 'تعديل الرصيد';
  const titles = { in: t('إيداع في الصندوق'), out: t('سحب من الصندوق'), adjust: edited ? t('تعديل الرصيد') : t('تسوية جرد') };
  return { icon: e.kind === 'in' ? 'plus' : e.kind === 'out' ? 'minus' : edited ? 'edit' : 'scale', title: titles[e.kind] || '', dup: edited, open: () => moveActions(e) };
}

async function moveActions(e) {
  if (!can('expense.void')) return;
  const v = await actionSheet(entryInfo(e).title, [{ value: 'void', label: t('إلغاء هذه العملية'), icon: 'trash', danger: true }]);
  if (v !== 'void') return;
  const ok = await confirmDialog({ title: t('إلغاء العملية؟'), message: signed(e.amount, e.currency), danger: true, ok: t('إلغاء العملية') });
  if (!ok) return;
  try { await voidCashMove(e.id); toast(t('أُلغيت العملية')); } catch (x) { toastError(x); }
}

export function CashboxScreen() {
  useStore();
  const [cur, setCur] = useState('all');
  const L = cashLedger();
  const curs = boxCurrencies(L.bal);
  const list = cur === 'all' ? L.entries : L.entries.filter((e) => e.currency === cur);
  const { visible, sentinel } = useProgressive(list, 60);
  if (!can('expense.view')) return html`<${Header} title=${t('الصندوق')} backBtn=${true} /><${NotAllowed} />`;
  if (!L.box) {
    return html`<${Header} title=${t('الصندوق')} backBtn=${true} />
      <div class="scroll"><div class="page"><${Empty} icon="wallet" title=${t('لم تبدأ الصندوق بعد')} text=${t('أدخل المبلغ الموجود في الصندوق الآن، ويُحسب بعدها كل قبض وصرف نقدي ومصروف تلقائيًا.')}>
        ${isOwner() && html`<button class="btn primary" onClick=${() => openSheet(StartSheet, {})}>${t('ابدأ الصندوق')}</button>`}</${Empty}></div></div>`;
  }
  const menu = async () => {
    const v = await actionSheet(t('الصندوق'), [
      { value: 'count', label: t('جرد الصندوق'), sub: t('أدخل المبلغ الموجود فعلًا، ويُسجَّل الفرق'), icon: 'scale' },
      isOwner() && { value: 'restart', label: t('البدء من جديد'), sub: t('رصيد جديد من الآن، والحركات السابقة لا تُحسب'), icon: 'undoOp' },
    ].filter(Boolean));
    if (v === 'count') openSheet(CountSheet, {});
    if (v === 'restart') openSheet(StartSheet, { restart: true });
  };
  let lastDay = '';
  return html`<${Header} title=${t('الصندوق')} backBtn=${true} actions=${html`<button class="iconbtn" aria-label=${t('المزيد')} onClick=${menu}><${Icon} name="more" /></button>`} />
    <div class="scroll"><div class="page">
      <div class="card cashhead">
        <div class="tiny muted">${t('الموجود في الصندوق الآن')}</div>
        ${curs.map((c) => html`<div class=${`cashbig num ${(L.bal[c] || 0) < 0 ? 'neg' : ''}`}>${(L.bal[c] || 0) < 0 ? '−' : ''}${fmt(Math.abs(L.bal[c] || 0))} <span class="cur">${curName(c)}</span></div>`)}
        ${curs.some((c) => (L.bal[c] || 0) < 0) && html`<div class="note warn mt8"><${Icon} name="warn" size=${18} /><span class="grow small">${t('الرصيد بالسالب: غالبًا هناك قبض لم يُسجَّل أو صرف سُجّل مرتين. اعمل جردًا لتصحيحه.')}</span></div>`}
        <div class="tiny faint mt8">${t('منذ {d}', { d: fmtDate(L.box.startedAt) })}</div>
        <div class="cashacts mt12">
          <button class="btn flow in" onClick=${() => openSheet(MoveSheet, { kind: 'in' })}><span class="fsign"><${Icon} name="plus" size=${20} stroke=${3.2} /></span>${t('إيداع')}</button>
          <button class="btn flow out" onClick=${() => openSheet(MoveSheet, { kind: 'out' })}><span class="fsign"><${Icon} name="minus" size=${20} stroke=${3.2} /></span>${t('سحب')}</button>
          <button class="btn outline" onClick=${() => openSheet(CountSheet, {})}><${Icon} name="scale" size=${20} />${t('جرد')}</button>
        </div>
      </div>
      <div class="note info mt12"><${Icon} name="info" size=${18} /><span class="grow tiny">${t('يُحسب تلقائيًا: القبض والتسديد النقدي، والمصاريف، وتحويل العملة. الدين (بضاعة أو قرض) لا يمرّ بالصندوق إلا إذا فعّلت ذلك في نموذج الحركة.')}</span></div>
      ${curs.length > 1 && html`<div class="row wrap gap6 mt12">${[{ v: 'all', l: t('الكل') }, ...curs.map((c) => ({ v: c, l: curName(c) }))].map((o) => html`<button class=${`chip ${cur === o.v ? 'on' : ''}`} onClick=${() => setCur(o.v)}>${o.l}</button>`)}</div>`}
      ${list.length
        ? html`<div class="list mt12">${visible.map((e) => {
            const d = dayKey(e.at);
            const head = d !== lastDay ? (lastDay = d, html`<div class="item plain daysep tiny muted">${fmtDate(e.at)}</div>`) : null;
            const info = entryInfo(e);
            return html`${head}<button class="item" onClick=${info.open}>
              <span class=${`tico ${e.amount > 0 ? 'received' : 'paid'}`}><${Icon} name=${info.icon} size=${18} /></span>
              <div class="grow"><div class="t1 wrapname">${info.title}</div>${e.note && !info.dup && html`<div class="t2 wrapname">${e.kind === 'adjust' ? t(e.note) : e.note}</div>`}<div class="tiny faint">${fmtRelative(e.at)}</div></div>
              <span class=${`num bold ${e.amount > 0 ? 'cin' : 'cout'}`}>${signed(e.amount, e.currency)}</span>
            </button>`;
          })}${sentinel}</div>`
        : html`<${Empty} icon="wallet" title=${t('لا توجد حركات نقدية بعد')} text=${t('كل قبض أو صرف نقدي أو مصروف تسجّله يظهر هنا.')} />`}
    </div></div>`;
}

function StartSheet({ close, restart }) {
  const curs = activeCurrencies();
  const L = cashLedger();
  const [vals, setVals] = useState(() => Object.fromEntries(curs.map((c) => [c, restart && L.bal[c] > 0 ? centsToInput(L.bal[c]) : ''])));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const opening = {};
    for (const c of curs) {
      const p = parseAmount(vals[c] || '0');
      if (!p.ok && (vals[c] || '').trim()) { setErr(t(p.error)); return; }
      opening[c] = p.ok ? p.cents : 0;
    }
    if (restart) {
      const ok = await confirmDialog({ title: t('البدء من جديد؟'), message: t('يبدأ الصندوق برصيد جديد من الآن، والحركات السابقة لا تُحسب فيه. حركاتك نفسها لا تُحذف.') });
      if (!ok) return;
    }
    setSaving(true);
    try { await startCashbox(opening); toast(t('بدأ الصندوق')); close(true); if (!restart) go('cashbox'); } catch (e) { setSaving(false); setErr(t(e.message)); }
  };
  return html`<${SheetHead} title=${restart ? t('البدء من جديد') : t('ابدأ الصندوق')} close=${() => close()} />
    <div class="sh-body">
      <p class="small muted" style="margin-top:0;line-height:1.8">${t('عُدّ النقد الموجود في الصندوق الآن واكتبه هنا. من هذه اللحظة يُضاف كل قبض نقدي ويُخصم كل صرف ومصروف تلقائيًا.')}</p>
      ${curs.map((c, i) => html`<${Field} label=${curName(c)}><div class="amount-box"><${AmountInput} value=${vals[c]} onInput=${(v) => setVals({ ...vals, [c]: v })} autoFocus=${i === 0} onEnter=${save} /></div></${Field}>`)}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ')}</button></div>`;
}

/** إيداع أو سحب مباشرة من أعلى صفحة المصاريف */
export const openMove = (kind, currency) => openSheet(MoveSheet, { kind, currency });
function MoveSheet({ close, kind, currency: c0 }) {
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(c0 || primaryCurrency());
  const [note, setNote] = useState('');
  const [when, setWhen] = useState(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const parsed = parseAmount(amount);
  const save = async () => {
    if (saving) return;
    if (!parsed.ok) { setErr(t(parsed.error)); return; }
    setSaving(true);
    try {
      await addCashMove({ kind, amount: parsed.cents, currency, note, occurredAt: when ? localInputToISO(when) : undefined });
      toast(kind === 'in' ? t('سُجّل الإيداع') : t('سُجّل السحب'));
      close(true);
    } catch (e) { setSaving(false); setErr(t(e.message)); }
  };
  return html`<${SheetHead} title=${kind === 'in' ? t('إيداع في الصندوق') : t('سحب من الصندوق')} close=${() => close()} />
    <div class="sh-body">
      <div class="amount-box">
        <${CurrencySeg} small value=${currency} onChange=${setCurrency} />
        <${AmountInput} value=${amount} onInput=${setAmount} autoFocus onEnter=${save} />
      </div>
      <div class="field mt12"><input class="input" placeholder=${kind === 'in' ? t('مثال: إضافة رأس مال، مبيعات نقدية') : t('مثال: سحب شخصي، إيداع في البنك')} value=${note} onInput=${(e) => setNote(e.target.value)} /></div>
      <${Field} label=${t('التاريخ والوقت')} hint=${when ? '' : t('الآن (تلقائي)')}><${DateInput} type="datetime-local" value=${when || isoToLocalInput()} max=${isoToLocalInput()} onInput=${(e) => setWhen(e.target.value)} /></${Field}>
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving || !parsed.ok} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ')}</button></div>`;
}

function CountSheet({ close }) {
  const L = cashLedger();
  const curs = boxCurrencies(L.bal);
  const [currency, setCurrency] = useState(curs[0]);
  const [amount, setAmount] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const parsed = parseAmount(amount);
  const expected = L.bal[currency] || 0;
  const diff = parsed.ok ? parsed.cents - expected : null;
  const save = async () => {
    if (saving) return;
    if (!parsed.ok) { setErr(t(parsed.error)); return; }
    setSaving(true);
    try {
      const m = await countCash(currency, parsed.cents);
      toast(m ? t('سُجّل فرق الجرد') : t('الصندوق مطابق'));
      close(true);
    } catch (e) { setSaving(false); setErr(t(e.message)); }
  };
  return html`<${SheetHead} title=${t('جرد الصندوق')} close=${() => close()} />
    <div class="sh-body">
      <p class="small muted" style="margin-top:0;line-height:1.8">${t('عُدّ النقد الموجود فعلًا واكتبه. إن اختلف عن الرصيد المحسوب يُسجَّل الفرق «تسوية جرد».')}</p>
      ${curs.length > 1 && html`<div class="row wrap gap6 mb8">${curs.map((c) => html`<button class=${`chip ${currency === c ? 'on' : ''}`} onClick=${() => setCurrency(c)}>${curName(c)}</button>`)}</div>`}
      <div class="preview"><div class="pr"><span class="muted">${t('الرصيد المحسوب')}</span><b class="num">${expected < 0 ? '−' : ''}${fmt(Math.abs(expected))} ${curShort(currency)}</b></div></div>
      <${Field} label=${t('الموجود فعلًا')}><div class="amount-box"><${AmountInput} value=${amount} onInput=${setAmount} autoFocus onEnter=${save} /></div></${Field}>
      ${diff !== null && html`<div class=${`note ${diff === 0 ? 'ok' : 'warn'} mt8`}><${Icon} name=${diff === 0 ? 'check' : 'info'} size=${18} /><span class="grow small">${diff === 0 ? t('مطابق للرصيد المحسوب') : diff > 0 ? t('زيادة {v} عن المحسوب', { v: `${fmt(diff)} ${curShort(currency)}` }) : t('نقص {v} عن المحسوب', { v: `${fmt(-diff)} ${curShort(currency)}` })}</span></div>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving || !parsed.ok} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ الجرد')}</button></div>`;
}
