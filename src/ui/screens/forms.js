// نماذج الإدخال: حركة جديدة، شخص، مصروف، رصيد افتتاحي، تسوية
import { html, useState, useEffect, useMemo, useRef } from '../h.js';
import { SplitEditor, emptySplit, splitInput, splitFromExpense } from './split.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import {
  S, addTx, correctTx, editTx, addContact, updateContact, findSimilar, analysis, txsOf, prepareTx, can, isOwner, creditState,
  addExpense, correctExpense, settleAccount, kv, settings, contactsList, business, attachmentsOf, cashbox, cashSign,
} from '../../data/store.js';
import { parseAmount, centsToInput, cleanAmountInput, amountText, digitsInt, fmt, convert, parseRate, rateLabel, activeCurrencies, primaryCurrency, rateBase, rateQuote, pairKey } from '../../core/money.js';
import { uid, isoToLocalInput, localInputToISO, fmtDate, intlPhone, prettyIntl, dayKey, phoneHint } from '../../core/util.js';
import { allocate, termDue, buildSchedule, isCashType, debtTypeOf, cashTypeOf } from '../../core/ledger.js';
import { currentRate } from '../../data/store.js';
import {
  TYPE_META, TypeIcon, typeLabel, FLOW_META, FLOWS, flowOf, flowLabel, typeForFlow, AmountInput, CurrencySeg, Seg, Field, Bal, Avatar, Toggle, curShort, curName, Money, balWords, SETTLE_KINDS, KIND_LABEL, Chips, Empty, nonZero, DateInput, catName } from '../components.js';
import { openSheet, toast, toastError, confirmDialog, promptDialog, SheetHead, go } from '../nav.js';
import { AttachmentPicker, AttachmentGrid } from '../attachments.js';
import { remove as removeFile } from '../../platform/files.js';
import { catIcon, catOptions, frequentExpenses, recentPayees, openNewCategory } from '../cats.js';
import { DropField } from '../drop.js';
import { MonthTabs, PayForm } from './month.js';
import { monthNames } from '../../data/store.js';
import { monthKey } from '../../core/shared.js';
import { mName } from './split.js';

const USER_TYPES = ['debt_me', 'debt_on', 'received', 'paid'];

function cleanupFiles(metas) {
  for (const m of metas) removeFile(m.path);
}

// ======================= اختيار الشخص =======================
function ContactPicker({ close, kind }) {
  const [q, setQ] = useState('');
  const ref = useRef();
  useEffect(() => { setTimeout(() => ref.current && ref.current.focus(), 200); }, []);
  const list = contactsList({ q, sort: 'recent', filter: kind === 'customer' ? 'customers' : kind === 'supplier' ? 'suppliers' : 'all' }).slice(0, 80);
  return html`
    <${SheetHead} title=${t('اختر الشخص')} close=${close} />
    <div class="sh-body">
      <div class="search mb12"><${Icon} name="search" size=${20} /><input ref=${ref} class="input" placeholder=${t('ابحث بالاسم أو الرقم')} value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
      ${can('contact.create') && !kind && html`<button class="btn outline block mb12" onClick=${async () => { const c = await openContactForm({ name: q }); if (c) close(c.id); }}><${Icon} name="userPlus" size=${20} />${q ? t('إضافة «{name}» كشخص جديد', { name: q }) : t('إضافة شخص جديد')}</button>`}
      <div class="list">${list.map(({ c, a }) => html`<button class="item" onClick=${() => close(c.id)}>
        <${Avatar} name=${c.name} /><div class="grow"><div class="t1 wrapname">${c.name}</div><div class="t2">${c.phone || t(KIND_LABEL[c.kind])}</div></div>
        <div class="end">${nonZero(a.bal).map((x) => html`<${Bal} cents=${a.bal[x]} currency=${x} />`)}</div>
      </button>`)}
      ${!list.length && html`<div class="item plain muted">${t('لا توجد نتائج')}</div>`}</div>
    </div>`;
}

export function pickContact(kind) {
  return openSheet(ContactPicker, { kind }, {});
}

/** وصف مدة السداد */
export const TERM_OPTS = [{ v: 'none', l: 'بدون' }, { v: '1m', l: 'شهر' }, { v: '3m', l: '3 أشهر' }, { v: '6m', l: '6 أشهر' }, { v: 'custom', l: 'مدة أخرى' }];
export function termText(term) {
  if (!term || term.kind === 'none') return t('بدون مدة سداد');
  if (term.kind === 'custom') return t('{n} يومًا', { n: term.days });
  return t(TERM_OPTS.find((o) => o.v === term.kind)?.l || '');
}

// ======================= حركة جديدة =======================
function TxForm({ close, contactId: cid0, type: type0, correct, edit, pre }) {
  const st = settings();
  const formId = useMemo(() => uid(), []);
  const orig = edit || correct || null;
  const editing = !!edit;
  const [contactId, setContactId] = useState(orig?.contactId || cid0 || null);
  // نوع خاص (رصيد افتتاحي أو تسوية) يبقى كما هو عند التعديل؛ وغيره يُختار بزرّي «+ بيع» (أو «+ شراء») و«− سداد»
  // والبيع يُسجَّل «آجل» أو «نقدي»
  const origBase = orig ? debtTypeOf(orig.type) : null;
  const fixedType = orig && editing && !USER_TYPES.includes(origBase) ? orig.type : null;
  const origFlow = orig && USER_TYPES.includes(origBase) ? flowOf(origBase) : null;
  const [flow, setFlow] = useState(origFlow || flowOf(debtTypeOf(type0)) || 'in');
  const [sale, setSale] = useState((orig ? isCashType(orig.type) : isCashType(type0) || pre?.sale === 'cash') ? 'cash' : 'credit');
  const [nowAmt, setNowAmt] = useState(orig?.paidNow ? centsToInput(orig.paidNow) : '');
  const [nowBoxOv, setNowBoxOv] = useState(null);
  const [currency, setCurrency] = useState(orig?.currency || pre?.currency || lastCurrency(cid0) || primaryCurrency());
  // في دين دُفع جزء منه نقدًا يظهر في الخانة كامل ثمن الشراء (الباقي على الحساب + المدفوع)
  const [amount, setAmount] = useState(orig ? centsToInput(orig.payAmount || orig.amount + (orig.paidNow || 0)) : pre?.amount ? centsToInput(pre.amount) : '');
  const [when, setWhen] = useState(orig ? isoToLocalInput(orig.occurredAt) : pre?.when ? isoToLocalInput(pre.when) : null);
  const [due, setDue] = useState(orig?.dueDate || '');
  const [note, setNote] = useState(orig?.note || pre?.note || '');
  const [atts, setAtts] = useState([]);
  const [more, setMore] = useState(editing || !!orig?.targetId || !!pre?.when);
  const [payPick, setPayPick] = useState(orig?.payCurrency || null);
  const [rateOverride, setRate] = useState(orig?.rate || null);
  // مدة السداد والدفعات (للديون)
  const [termPick, setTermPick] = useState(null);
  const [customDays, setCustomDays] = useState('');
  const [parts, setParts] = useState(orig?.installments?.length || 1);
  const [dueEdits, setDueEdits] = useState(() => (orig?.installments ? Object.fromEntries(orig.installments.map((x, i) => [i, x.due])) : {}));
  const [dueTouched, setDueTouched] = useState(!!orig);
  const [targetId, setTargetId] = useState(orig?.targetId || '');
  const [cashOv, setCashOv] = useState(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const saved = useRef(false);
  const attsRef = useRef(atts);
  attsRef.current = atts;
  useEffect(() => () => { if (!saved.current) cleanupFiles(attsRef.current); }, []);

  const contact = contactId ? S.contacts.get(contactId) : null;
  const an = contact ? analysis(contactId) : null;
  // النوع الداخلي: يحفظ نوع الحركة الأصلية ما دام الاتجاه نفسه، ونوع الطلب الأول قبل أي تغيير
  const baseType = fixedType || (origFlow && origFlow === flow ? origBase : !orig && type0 && flowOf(debtTypeOf(type0)) === flow ? debtTypeOf(type0) : typeForFlow(flow, contact, an?.bal));
  // «+ بيع» يُسجَّل آجلًا أو نقدًا؛ والمدفوع الآن جزء من ثمن الشراء بالدين
  const inSale = !fixedType && (baseType === 'debt_me' || baseType === 'debt_on');
  const total0 = parseAmount(amount);
  const nowParsed = inSale && sale === 'credit' && String(nowAmt).trim() ? parseAmount(nowAmt) : null;
  const nowCents = nowParsed && nowParsed.ok ? nowParsed.cents : 0;
  const allNow = nowCents > 0 && total0.ok && nowCents === total0.cents; // دفع الثمن كله الآن = بيع نقدي
  const cashMode = inSale && (sale === 'cash' || allNow);
  const type = cashMode ? cashTypeOf(baseType) : baseType;
  const isCash = isCashType(type);
  const isPayment = type === 'received' || type === 'paid';
  const isDebt = type === 'debt_me' || type === 'debt_on';
  const partNow = isDebt && nowCents > 0; // دين دُفع جزء منه نقدًا
  // هل تمرّ الحركة بالصندوق؟ القبض والتسديد نقدًا افتراضيًا، والدين (بضاعة أو قرض) والبيع النقدي لا يمرّان به ما لم يُفعَّل الزر
  // الزر نفسه داخل «خيارات أخرى» حتى لا يزحم النموذج؛ ومن لا يفتحها تُحفظ حركته بالقيمة الافتراضية
  const boxOn = !!cashbox() && (!!flowOf(type) || isCash);
  const cashVal = cashOv ?? (orig && typeof orig.cash === 'boolean' && orig.type === type ? orig.cash : type === 'received' || type === 'paid');
  const nowBoxVal = nowBoxOv ?? (orig && typeof orig.nowBox === 'boolean' ? orig.nowBox : false);
  // اتجاه المبلغ في الصندوق: ما يدفعه العميل يدخل، وما تدفعه للمورد يخرج
  const boxIn = partNow ? type === 'debt_me' : cashSign(type) > 0;
  const payList = [...new Set([...activeCurrencies(), ...(orig?.payCurrency ? [orig.payCurrency] : [])])];
  const payCurrency = payPick && payPick !== currency ? payPick : null;
  const canCross = isPayment && payList.length > 1;
  const xc = isPayment && !!payCurrency;
  const curRate = payCurrency ? currentRate(payCurrency, currency) : '';
  const rate = rateOverride != null ? rateOverride : curRate;
  const rBase = payCurrency ? rateBase(payCurrency, currency) : null;
  const rQuote = payCurrency ? rateQuote(payCurrency, currency) : null;
  const parsed = total0;
  let cents = parsed.ok ? parsed.cents : 0;
  let settleCents = cents;
  let rateErr = '';
  if (xc && cents) {
    const r = parseRate(rate);
    if (!r.ok) rateErr = r.error;
    else { try { settleCents = convert(cents, payCurrency, currency, r.text); } catch (e) { rateErr = e.message; } }
  }

  // الاستحقاق التلقائي من مدة سداد الشخص، مع إمكانية التغيير لهذه الفاتورة
  const contactTerm = contact?.payTerm || null;
  const term = termPick === null ? contactTerm : termPick === 'custom' ? { kind: 'custom', days: Math.max(1, digitsInt(customDays) || contactTerm?.days || 30) } : { kind: termPick };
  const termKind = termPick === null ? contactTerm?.kind || 'none' : termPick;
  const startKey = dayKey(when ? new Date(localInputToISO(when)) : new Date());
  const autoDue = isDebt ? termDue(term, startKey) : null;
  const effDue = dueTouched ? due : autoDue || '';
  // ما يُسجَّل على الحساب: في الدين مع «دفع الآن» هو الباقي فقط
  const nowErr = isDebt && nowCents > cents && cents ? 'المدفوع الآن أكبر من المبلغ' : '';
  const acct = isDebt ? Math.max(0, cents - nowCents) : settleCents;
  const schedule = isDebt && parts > 1 && acct ? buildSchedule(acct, parts, term, startKey).map((x, i) => ({ ...x, due: dueEdits[i] || x.due })) : null;

  // معاينة الرصيد بعد الحفظ
  let preview = null;
  if (contact && acct && !rateErr && !nowErr) {
    try {
      const p = prepareTx({ contactId, type, currency, amount: acct, direction: 'me' });
      const prevBal = p.prev[currency] || 0;
      let nextBal = p.next[currency] || 0;
      if (orig && orig.status !== 'void' && orig.currency === currency) nextBal -= orig.effect;
      preview = { prev: prevBal, next: nextBal };
    } catch (_) { preview = null; }
  }

  // الديون المفتوحة بنفس العملة (لتسديد دين محدد)
  const openDebts = an ? an.open.filter((o) => o.currency === currency && ((type === 'received' && o.direction === 'me') || (type === 'paid' && o.direction === 'on'))) : [];
  let allocPreview = [];
  if (isPayment && contact && settleCents && !rateErr) {
    const fake = { id: '__new', ref: 0, type, currency, amount: settleCents, effect: type === 'received' ? -settleCents : settleCents, occurredAt: new Date().toISOString(), createdAt: new Date().toISOString(), status: 'active', targetId: targetId || undefined };
    const list = txsOf(contactId).filter((x) => x.currency === currency && x.status !== 'void' && (!orig || x.id !== orig.id));
    const before = allocate(list);
    const after = allocate([...list, fake]);
    for (const [id, it] of after) {
      if (id === '__new') continue;
      const b = before.get(id);
      if (b && b.remaining !== it.remaining && ['debt_me', 'debt_on', 'opening'].includes(it.t.type)) allocPreview.push({ t: it.t, paid: b.remaining - it.remaining, remaining: it.remaining });
    }
    const self = after.get('__new');
    if (self && self.remaining > 0) allocPreview.push({ credit: self.remaining });
  }

  const typeHint = contact ? hintFor(type, contact.name) : isCash ? t('بيع أو شراء نقدي: يُحسب في السحب ولا يغيّر الرصيد') : flowOf(type) ? t(flow === 'in' ? 'دين جديد: بيع أو شراء بالدين' : 'سداد: مبلغ سدّده لك الشخص أو دفعته له') : t(TYPE_META[type].hint);

  const save = async (closedReason) => {
    if (saving) return;
    setErr('');
    if (!contact) { setErr(t('اختر الشخص أولًا')); return; }
    if (!parsed.ok) { setErr(t(parsed.error)); return; }
    if (nowErr) { setErr(t(nowErr)); return; }
    if (xc && rateErr) { setErr(rateErr); return; }
    if (xc && !(parseRate(rate).scaled > 0n)) { setErr(t('سعر الصرف يجب أن يكون أكبر من صفر')); return; }
    // المبلغ أكبر من المتبقي؟ يُسأل المستخدم: تسجيل الزيادة رصيدًا أو الرفض
    let over = 0;
    let owed = 0;
    if (isPayment) {
      const base = (an.bal[currency] || 0) - (orig && orig.status === 'active' && orig.currency === currency ? orig.effect : 0);
      owed = type === 'received' ? Math.max(0, base) : Math.max(0, -base);
      over = Math.max(0, settleCents - owed);
    }
    // عند إعادة الحفظ بعد كتابة سبب الفترة المقفلة لا يُسأل المستخدم الأسئلة نفسها مرة ثانية
    const asked = typeof closedReason === 'string';
    const overLines = over ? `\n${t('المتبقي بعملة الدين')}: ${fmt(owed)} ${curShort(currency)}\n${t('الزيادة')}: ${fmt(over)} ${curShort(currency)} — ${type === 'received' ? t('تُسجَّل رصيدًا مقدّمًا لصالح {name}', { name: contact.name }) : t('تُسجَّل رصيدًا لك عند {name}', { name: contact.name })}` : '';
    if (asked) { /* سبق التأكيد */ } else if (xc) {
      const ok = await confirmDialog({
        title: over ? t('المبلغ المكافئ أكبر من المتبقي') : t('تأكيد التسديد بعملة مختلفة'),
        message: `${t('المبلغ المدفوع')}: ${fmt(cents)} ${curShort(payCurrency)}\n${t('سعر الصرف')}: 1 ${curName(rBase)} = ${parseRate(rate).text} ${curName(rQuote)}\n${t('المبلغ المكافئ بعملة الدين')}: ${fmt(settleCents)} ${curShort(currency)}${overLines}\n${t('الرصيد بعد الحفظ')}: ${preview ? balWords(preview.next, currency) : ''}`,
        ok: over ? t('تسجيل الزيادة رصيدًا') : t('تأكيد وحفظ'),
        cancel: over ? t('رفض') : undefined,
      });
      if (!ok) return;
    } else if (over) {
      const ok = await confirmDialog({
        title: owed ? t('المبلغ أكبر من المتبقي') : t('لا يوجد دين بهذه العملة'),
        message: `${t('المبلغ')}: ${fmt(settleCents)} ${curShort(currency)}${overLines}`,
        ok: t('تسجيل الزيادة رصيدًا'),
        cancel: t('رفض'),
      });
      if (!ok) return;
    }
    if (schedule && schedule.some((x) => !x.due)) { setErr(t('اختر تاريخ استحقاق لكل دفعة')); return; }
    // سقف الدين: تنبيه قبل حفظ دين يتجاوز السقف المحدد للعميل
    if (type === 'debt_me' && !closedReason && contact.creditLimit && contact.creditLimit.currency === currency) {
      const base = (an.bal[currency] || 0) - (orig && orig.status === 'active' && orig.currency === currency ? orig.effect : 0);
      const cs = creditState(contact, { [currency]: base }, acct);
      if (cs.over > 0 && !(await confirmLimit(contact, cs))) return;
    }
    setSaving(true);
    try {
      const input = {
        id: formId, contactId, type, currency, amount: acct,
        paidNow: isDebt ? nowCents : 0,
        nowBox: partNow && boxOn ? nowBoxVal : undefined,
        occurredAt: when ? localInputToISO(when) : undefined,
        dueDate: !isPayment && !isCash ? (schedule ? schedule[0].due : effDue || null) : null, note, attachments: atts,
        installments: isDebt ? (schedule || (editing ? [] : undefined)) : undefined,
        targetId: isPayment && targetId ? targetId : undefined,
        pay: xc ? { currency: payCurrency, amount: cents, rate } : null,
        cash: boxOn && !partNow ? cashVal : undefined,
        closedReason,
      };
      let tx;
      if (editing) {
        tx = await editTx(orig.id, { ...input, occurredAt: when ? localInputToISO(when) : orig.occurredAt, direction: orig.direction });
        if (atts.length) { const { addAttachments } = await import('../../data/store.js'); await addAttachments('tx', tx.id, atts); }
        saved.current = true;
        toast(t('حُفظ التعديل'));
        close(tx);
        return;
      }
      if (orig) {
        const reason = await promptDialog({ title: t('سبب التصحيح'), message: t('ستبقى الحركة الأصلية في السجل مع علامة «مصححة».'), placeholder: t('مثال: خطأ في المبلغ') });
        if (!reason) { setSaving(false); return; }
        tx = await correctTx(orig.id, input, reason);
        // المرفقات الجديدة المضافة أثناء التصحيح
        if (atts.length) { const { addAttachments } = await import('../../data/store.js'); await addAttachments('tx', tx.id, atts); }
      } else {
        tx = await addTx(input);
      }
      saved.current = true;
      if (!orig && (tx.type === 'received' || tx.type === 'paid')) {
        const { sendReceipt } = await import('../receipt.js');
        toast(t('تم الحفظ · رقم {ref}', { ref: tx.ref }), 'ok', 5000, { label: tx.type === 'received' ? t('إرسال سند قبض') : t('إرسال سند صرف'), run: () => sendReceipt(tx) });
      } else toast(t('تم الحفظ على الجهاز · رقم {ref}', { ref: tx.ref }));
      close(tx);
    } catch (e) {
      setSaving(false);
      if (e.code === 'CLOSED_PERIOD') {
        const reason = await promptDialog({ title: t('فترة مقفلة'), message: t('تاريخ هذه الحركة يقع قبل آخر تصفير للحساب. سيُسجَّل ذلك في سجل التعديلات. اكتب السبب:'), placeholder: t('السبب') });
        if (reason) save(reason);
        return;
      }
      setErr(t(e.message || String(e)));
    }
  };

  return html`
    <${SheetHead} title=${editing ? t('تعديل الحركة رقم {ref}', { ref: orig.ref }) : orig ? t('تصحيح الحركة رقم {ref}', { ref: orig.ref }) : t('حركة جديدة')} close=${() => close()} />
    <div class="sh-body">
      ${contact
        ? html`<button class="card row" style="width:100%;padding:12px 14px;text-align:start" onClick=${async () => { if (orig) return; const id = await pickContact(); if (id) { setContactId(id); setTargetId(''); } }}>
            <${Avatar} name=${contact.name} />
            <div class="grow"><div class="bold wrapname">${contact.name}</div>
              <div class="small">${nonZero(an.bal).length ? nonZero(an.bal).map((c) => html`<${Bal} cents=${an.bal[c]} currency=${c} /> `) : html`<span class="muted">${t('الرصيد مسوّى')}</span>`}</div>
            </div>
            ${!orig && html`<span class="small" style="color:var(--primary);font-weight:700">${t('تغيير')}</span>`}
          </button>`
        : pre?.newName
          ? html`<button class="btn outline block" style="height:58px" onClick=${async () => { const c = await openContactForm({ name: pre.newName }); if (c) setContactId(c.id); }}><${Icon} name="userPlus" size=${20} />${t('إضافة «{name}» كشخص جديد', { name: pre.newName })}</button>
            <button class="btn ghost block mt8" onClick=${async () => { const id = await pickContact(); if (id) setContactId(id); }}>${t('اختر الشخص')}</button>`
          : html`<button class="btn outline block" style="height:58px" onClick=${async () => { const id = await pickContact(); if (id) { setContactId(id); const lc = lastCurrency(id); if (lc && !pre?.currency) setCurrency(lc); } }}><${Icon} name="user" size=${20} />${t('اختر الشخص')}</button>`}

      ${!fixedType && html`<div class="types flows mt12">
        ${FLOWS.map((f) => html`<button class=${`type-btn flow ${f} ${flow === f ? 'on' : ''}`} onClick=${() => { setFlow(f); setTargetId(''); setCashOv(null); }}>
          <span class="fsign"><${Icon} name=${FLOW_META[f].icon} size=${24} stroke=${3.2} /></span><span class="a1">${t(flowLabel(f, contact, an?.bal))}</span></button>`)}
      </div>`}
      ${fixedType && html`<div class="card flat mt12 row" style="padding:10px 14px;gap:8px"><${TypeIcon} type=${type} size=${18} /><b>${typeLabel(orig || { type })}</b></div>`}
      ${inSale && html`<div class="mt8"><${Seg} small value=${sale} onChange=${(v) => { setSale(v); setCashOv(null); if (v === 'cash') setNowAmt(''); }} options=${[{ v: 'credit', l: t('آجل') }, { v: 'cash', l: t('نقدي') }]} /></div>`}
      <div class="hint mt8">${typeHint}</div>

      <div class="amount-box mt12">
        ${isPayment && activeCurrencies().length > 1
          ? html`<div class="flabel center">${t('عملة الدين')}</div>`
          : null}
        <${CurrencySeg} small value=${currency} extra=${orig ? [orig.currency] : []} onChange=${(c) => { setCurrency(c); setTargetId(''); setRate(null); setPayPick(null); }} />
        ${canCross && html`<div class="flabel center mt8">${t('عملة الدفع')}</div>
          <${Seg} small value=${payCurrency || currency} onChange=${(c) => { setPayPick(c === currency ? null : c); setRate(null); }} options=${payList.map((c) => ({ v: c, l: html`<span>${curName(c)} ${curShort(c)}</span>` }))} />`}
        ${xc && html`<div class="flabel center mt8">${t('المبلغ المدفوع بـ{cur}', { cur: curName(payCurrency) })}</div>`}
        <${AmountInput} value=${amount} onInput=${setAmount} autoFocus=${!orig && !!contact} onEnter=${() => save()} />
        <div class="center muted small">${xc ? `${curName(payCurrency)} ${curShort(payCurrency)}` : `${curName(currency)} ${curShort(currency)}`}</div>
      </div>

      ${xc && html`<div class="card mt12" style="padding:12px 14px">
        <div class="field"><label>${t('سعر الصرف')}</label>
          <div class="row"><span class="small muted" style="white-space:nowrap">1 ${curName(rBase)} =</span>
          <input class="input ltr" inputmode="decimal" placeholder="0" value=${rate} onInput=${(e) => setRate(e.target.value)} />
          <span class="small muted" style="white-space:nowrap">${curName(rQuote)}</span></div>
          ${rateErr && cents ? html`<div class="err">${t(rateErr)}</div>` : html`<div class="hint">${curRate ? t('يُملأ تلقائيًا بالسعر الحالي ({r})، وتعديله هنا لهذه العملية فقط.', { r: curRate }) : t('لا يوجد سعر حالي محفوظ؛ سيُعتمد هذا السعر سعرًا حاليًا.')}</div>`}
        </div>
        ${cents && !rateErr ? html`<div class="preview mt8"><div class="pr"><span>${t('المبلغ المكافئ بعملة الدين')}</span><b><${Money} cents=${settleCents} currency=${currency} /></b></div></div>` : null}
      </div>`}

      ${inSale && sale === 'credit' && html`<div class="card flat mt12" style="padding:10px 14px">
        <div class="row between" style="gap:10px"><span><b class="small">${t('دفع الآن (اختياري)')}</b>
          <div class="tiny muted">${nowErr ? html`<span style="color:var(--danger)">${t(nowErr)}</span>` : allNow ? t('دُفع الثمن كله: تُسجَّل بيعًا نقديًا لا يغيّر الرصيد') : partNow && cents ? t('يبقى على الحساب {x}', { x: `${fmt(acct)} ${curShort(currency)}` }) : t('جزء من الثمن دُفع نقدًا عند الشراء')}</div></span>
          <input class="input ltr" inputmode="decimal" autocomplete="off" style="max-width:128px;text-align:center" placeholder="0" aria-label=${t('دفع الآن (اختياري)')} value=${nowAmt} onInput=${(e) => setNowAmt(cleanAmountInput(e.target.value))} /></div>
      </div>`}

      ${isDebt && !more && (parts > 1 || effDue) && html`<div class="hint mt8">${parts > 1 ? `${t('عدد الدفعات')}: ${parts}` : `${t('الاستحقاق')}: ${fmtDate(effDue)}`}${contactTerm && termPick === null ? ` · ${t('مدة السداد')}: ${termText(contactTerm)}` : ''}</div>`}
      <div class="field mt12">
        <input class="input" placeholder=${t('ملاحظة (اختياري) — مثال: بضاعة، فاتورة 15')} value=${note} onInput=${(e) => setNote(e.target.value)} />
      </div>

      <div class="mt12"><${AttachmentPicker} count=${atts.length} onAdd=${(m) => setAtts([...atts, ...m])} /></div>
      ${atts.length > 0 && html`<div class="mt12"><${AttachmentGrid} list=${atts} onRemove=${(a) => { removeFile(a.path); setAtts(atts.filter((x) => x.id !== a.id)); }} /></div>`}

      <button class="row mt12 small" style="color:var(--primary);font-weight:700;padding:6px 2px" onClick=${() => setMore(!more)}>
        <${Icon} name="chevD" size=${18} style=${more ? 'transform:rotate(180deg)' : ''} />${isDebt ? t('مدة السداد والتاريخ وخيارات أخرى') : isCash ? t('تاريخ العملية وخيارات أخرى') : t('التاريخ والاستحقاق وخيارات أخرى')}
      </button>
      ${more && html`<div class="card" style="padding:14px">
        <${Field} label=${t('تاريخ العملية ووقتها')} hint=${when ? t('حركة بتاريخ سابق: يُحفظ وقت التسجيل الفعلي أيضًا') : t('الآن (تلقائي)')}>
          <${DateInput} type="datetime-local" value=${when || isoToLocalInput()} max=${isoToLocalInput()} onInput=${(e) => setWhen(e.target.value)} />
        </${Field}>
        ${isDebt && html`<div class="mt12" style="padding-top:12px;border-top:1px solid var(--line)">
          <div class="row between"><div class="bold">${t('مدة السداد')}</div>${contactTerm && termPick === null && html`<span class="tiny muted">${t('افتراضي {name}', { name: contact?.name || '' })}</span>`}</div>
          <div class="mt8"><${Chips} value=${termKind} onChange=${(v) => { setTermPick(v); setDueTouched(false); setDueEdits({}); }} options=${TERM_OPTS.map((o) => ({ v: o.v, l: t(o.l) }))} /></div>
          ${termKind === 'custom' && html`<div class="row mt8"><input class="input ltr" inputmode="numeric" style="max-width:120px" placeholder=${String(contactTerm?.days || 30)} value=${customDays} onInput=${(e) => { setCustomDays(e.target.value); setTermPick('custom'); setDueTouched(false); setDueEdits({}); }} /><span class="small muted">${t('يومًا')}</span></div>`}
          <div class="row between mt12"><span class="small bold">${t('عدد الدفعات')}</span>
            <div class="row gap6"><button class="iconbtn" aria-label="-" disabled=${parts <= 1} onClick=${() => { setParts(Math.max(1, parts - 1)); setDueEdits({}); }}><${Icon} name="minus" size=${18} /></button>
            <b class="num" style="min-width:28px;text-align:center">${parts}</b>
            <button class="iconbtn" aria-label="+" disabled=${parts >= 24} onClick=${() => { setParts(Math.min(24, parts + 1)); setDueEdits({}); }}><${Icon} name="plus" size=${18} /></button></div></div>
          ${parts === 1 && html`<${Field} label=${t('تاريخ الاستحقاق')} hint=${effDue ? (dueTouched ? t('تاريخ محدد لهذه الفاتورة') : t('محسوب تلقائيًا من مدة السداد، ويمكنك تغييره')) : t('بدون تاريخ استحقاق')}>
            <div class="row"><${DateInput} type="date" value=${effDue} onInput=${(e) => { setDue(e.target.value); setDueTouched(true); }} />${effDue && html`<button class="iconbtn" aria-label=${t('مسح')} onClick=${() => { setDue(''); setDueTouched(true); }}><${Icon} name="x" /></button>`}</div>
          </${Field}>`}
          ${schedule && html`<div class="mt8">${schedule.map((x, i) => html`<div class="row between" style="padding:6px 0;border-top:1px solid var(--line)">
              <span class="small">${t('دفعة {i}', { i: i + 1 })}</span>
              <${DateInput} type="date" style="max-width:170px" value=${x.due || ''} onInput=${(e) => setDueEdits({ ...dueEdits, [i]: e.target.value })} />
              <b class="num small">${fmt(x.amount)} ${curShort(currency)}</b></div>`)}
            <div class="hint">${t('الدفعات متساوية، وكل دفعة تُسدَّد تلقائيًا بالتسديدات بالترتيب.')}</div></div>`}
          ${parts > 1 && !acct && html`<div class="hint">${t('أدخل المبلغ لعرض جدول الدفعات')}</div>`}
        </div>`}
        ${boxOn && html`<div class="row between mt12" style="gap:10px;padding-top:12px;border-top:1px solid var(--line)">
          <span class="row gap6"><${Icon} name="wallet" size=${20} /><span><b class="small">${partNow ? t(boxIn ? 'المدفوع الآن يدخل الصندوق' : 'المدفوع الآن يخرج من الصندوق') : t(boxIn ? 'يدخل الصندوق' : 'يخرج من الصندوق')}</b>
            <div class="tiny muted">${(partNow ? nowBoxVal : cashVal) ? t('مبلغ نقدي يُحسب في رصيد الصندوق') : isCash || partNow ? t('لا يغيّر رصيد الصندوق') : t('بضاعة أو تحويل بنكي، لا يغيّر الصندوق')}</div></span></span>
          ${partNow ? html`<${Toggle} on=${nowBoxVal} onChange=${(v) => setNowBoxOv(v)} />` : html`<${Toggle} on=${cashVal} onChange=${(v) => setCashOv(v)} />`}
        </div>`}
        ${!isPayment && !isDebt && !isCash && html`<${Field} label=${t('تاريخ الاستحقاق (اختياري)')} hint=${t('يظهر في التذكيرات والديون المتأخرة')}>
          <div class="row"><${DateInput} type="date" value=${due} onInput=${(e) => { setDue(e.target.value); setDueTouched(true); }} />${due && html`<button class="iconbtn" onClick=${() => { setDue(''); setDueTouched(true); }}><${Icon} name="x" /></button>`}</div>
        </${Field}>`}
        ${isPayment && openDebts.length > 0 && html`<${Field} label=${t('تسديد دين محدد (اختياري)')} hint=${t('بدون اختيار: يُسدَّد الأقدم استحقاقًا أولًا')}>
          <select class="select" value=${targetId} onChange=${(e) => setTargetId(e.target.value)}>
            <option value="">${t('تلقائي — الأقدم استحقاقًا')}</option>
            ${openDebts.map((o) => html`<option value=${o.t.id}>#${o.t.ref} · ${fmt(o.remaining)} ${curShort(o.currency)}${o.t.dueDate ? ' · ' + fmtDate(o.t.dueDate) : ''}${o.t.note ? ' · ' + o.t.note : ''}</option>`)}
          </select>
        </${Field}>`}
      </div>`}

      ${preview && html`<div class="preview mt12">
        ${partNow && html`<div class="pr"><span class="muted">${t('ثمن الشراء')}</span><span class="num">${fmt(cents)} ${curShort(currency)}</span></div>
          <div class="pr"><span class="muted">${t('دُفع نقدًا')}</span><span class="num">${fmt(nowCents)} ${curShort(currency)}</span></div>`}
        <div class="pr"><span class="muted">${t('الرصيد الحالي')}</span><${Bal} cents=${preview.prev} currency=${currency} /></div>
        <div class="pr"><span class="bold">${isCash ? t('بعد الحفظ (لا يتغيّر)') : t('بعد الحفظ')}</span><${Bal} cents=${preview.next} currency=${currency} /></div>
        ${allocPreview.map((x) => x.credit
          ? html`<div class="pr tiny"><span class="muted">${t('مبلغ زائد يصبح رصيدًا مقدّمًا')}</span><span class="num">${fmt(x.credit)} ${curShort(currency)}</span></div>`
          : null)}
      </div>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot">
      <button class="btn primary block" disabled=${saving || !contact || !parsed.ok} onClick=${() => save()}>
        ${saving ? t('جارٍ الحفظ…') : html`<${Icon} name="check" size=${20} />${t('حفظ')}${parsed.ok ? html` · <span class="num">${fmt(cents)}</span> ${curShort(xc ? payCurrency : currency)}` : ''}`}
      </button>
    </div>`;
}

/** سؤال التأكيد عند تجاوز سقف الدين */
export function confirmLimit(contact, cs) {
  return confirmDialog({
    title: t('تجاوز سقف الدين'),
    message: t('سيصبح دين {name} {total} وسقفه {limit}. هل تريد المتابعة؟', { name: contact.name, total: `${fmt(cs.used)} ${curShort(cs.currency)}`, limit: `${fmt(cs.limit)} ${curShort(cs.currency)}` }),
    ok: t('متابعة'),
    cancel: t('رجوع'),
  });
}

function hintFor(type, name) {
  switch (type) {
    case 'debt_me': return t('مبلغ مستحق لك على {name}', { name });
    case 'debt_on': return t('مبلغ مستحق لـ{name} عليك', { name });
    case 'received': return t('استلمت مبلغًا من {name}', { name });
    case 'paid': return t('دفعت مبلغًا إلى {name}', { name });
    case 'cash_me': return t('بيع نقدي لـ{name}: يُحسب في سحبه ولا يغيّر رصيده', { name });
    case 'cash_on': return t('شراء نقدي من {name}: يُحسب في مشترياتك منه ولا يغيّر رصيده', { name });
    default: return '';
  }
}

export function lastCurrency(contactId) {
  if (!contactId) return null;
  const list = txsOf(contactId);
  return list.length ? list[list.length - 1].currency : null;
}

export function openNewTx({ contactId, type, pre } = {}) {
  return openSheet(TxForm, { contactId, type, pre }, { full: true });
}
export function openCorrectTx(tx) {
  return openSheet(TxForm, { correct: tx }, { full: true });
}
export function openEditTx(tx) {
  return openSheet(TxForm, { edit: tx }, { full: true });
}

// ======================= شخص =======================
function ContactForm({ close, contact, name: name0, kind: kind0 }) {
  const editing = !!contact;
  const [name, setName] = useState(contact?.name || name0 || '');
  const [phone, setPhone] = useState(contact?.phone || '');
  const [phone2, setPhone2] = useState(contact?.phone2 || '');
  const [showPhone2, setShowPhone2] = useState(!!contact?.phone2);
  const [kind, setKind] = useState(contact?.kind || kind0 || 'customer');
  const [location, setLocation] = useState(contact?.location || null);
  const [termKind, setTermKind] = useState(contact?.payTerm?.kind || 'none');
  const [termDays, setTermDays] = useState(contact?.payTerm?.days ? String(contact.payTerm.days) : '');
  const [note, setNote] = useState(contact?.note || '');
  const [limit, setLimit] = useState(contact?.creditLimit ? centsToInput(contact.creditLimit.amount) : '');
  const [limitCur, setLimitCur] = useState(contact?.creditLimit?.currency || primaryCurrency());
  const [withOpening, setWithOpening] = useState(false);
  const [opCur, setOpCur] = useState(primaryCurrency());
  const [opDir, setOpDir] = useState('me');
  const [opAmt, setOpAmt] = useState('');
  const [opDate, setOpDate] = useState(dayKey());
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const similar = name.trim().length >= 2 || phone.length >= 7 ? findSimilar(name, phone, contact?.id) : [];
  const b = business();

  const save = async () => {
    if (saving) return;
    setErr('');
    if (!name.trim()) { setErr(t('اكتب اسم الشخص')); return; }
    if (similar.length && !editing) {
      const s = similar[0];
      const ok = await confirmDialog({
        title: s.samePhone ? t('الرقم مسجّل لشخص آخر') : t('يوجد اسم مشابه'),
        message: t('«{name}» موجود مسبقًا. إذا كان شخصًا مختلفًا أضفه، ويفضّل كتابة ما يميّزه (الرقم أو ملاحظة مثل اسم الحي أو المهنة).', { name: s.c.name }),
        ok: t('إضافة شخص جديد'),
        cancel: t('رجوع'),
      });
      if (!ok) return;
    }
    let op = null;
    if (withOpening && !editing) {
      const p = parseAmount(opAmt);
      if (!p.ok) { setErr(t('أدخل مبلغ الرصيد الافتتاحي أو ألغِ الخيار')); return; }
      op = p.cents;
    }
    const payTerm = termKind === 'none' ? null : termKind === 'custom' ? { kind: 'custom', days: digitsInt(termDays) } : { kind: termKind };
    let creditLimit = null;
    if (kind !== 'supplier' && limit.trim()) {
      const p = parseAmount(limit);
      if (!p.ok) { setErr(t('اكتب سقف الدين رقمًا أكبر من صفر أو اتركه فارغًا')); return; }
      creditLimit = { amount: p.cents, currency: limitCur };
    }
    setSaving(true);
    try {
      let c;
      if (op && !opDate) { setSaving(false); setErr(t('اختر التاريخ')); return; }
      if (editing) c = await updateContact(contact.id, { name, phone, phone2, kind, note, location, payTerm, creditLimit });
      else {
        c = await addContact({ name, phone, phone2, kind, note, location, payTerm, creditLimit });
        if (op) {
          const [y, m, d] = opDate.split('-').map(Number);
          await addTx({ id: uid(), contactId: c.id, type: 'opening', currency: opCur, amount: op, direction: opDir, occurredAt: new Date(y, m - 1, d, 0, 0, 1).toISOString(), note: t('رصيد افتتاحي') });
        }
      }
      toast(editing ? t('تم حفظ التعديلات') : t('تمت إضافة {name}', { name: c.name }));
      close(c);
    } catch (e) {
      setSaving(false);
      setErr(t(e.message));
    }
  };

  return html`
    <${SheetHead} title=${editing ? t('تعديل بيانات الشخص') : t('إضافة شخص')} close=${() => close()} />
    <div class="sh-body">
      ${!editing && html`<button class="btn outline block mb12" onClick=${async () => {
        try {
          const { pickPhoneContact } = await import('../../platform/native.js');
          const r = await pickPhoneContact();
          if (r?.name) setName(r.name);
          if (r?.phone) setPhone(String(r.phone).replace(/[^\d+]/g, ''));
        } catch (e) { if (e?.code !== 'CANCELED') toastError(e); }
      }}><${Icon} name="contactBook" size=${20} />${t('اختيار من جهات الاتصال')}</button>`}
      <${Field} label=${t('الاسم')}><input class="input" value=${name} autofocus onInput=${(e) => setName(e.target.value)} placeholder=${t('مثال: أبو أحمد — محل الخضار')} /></${Field}>
      <${Field} label=${t('رقم الهاتف (اختياري)')} hint=${phone ? `${t('واتساب')}: ${prettyIntl(intlPhone(phone, b?.countryCode))}` : t('يُستخدم لإرسال الكشوف عبر واتساب')}>
        <input class="input ltr" type="tel" inputmode="tel" value=${phone} onInput=${(e) => setPhone(e.target.value)} placeholder=${phoneHint(b?.countryCode)} />
      </${Field}>
      ${showPhone2
        ? html`<${Field} label=${t('رقم ثانٍ (اختياري)')}><div class="row"><input class="input ltr" type="tel" inputmode="tel" value=${phone2} onInput=${(e) => setPhone2(e.target.value)} placeholder=${phoneHint(b?.countryCode)} /><button class="iconbtn" aria-label=${t('إزالة')} onClick=${() => { setPhone2(''); setShowPhone2(false); }}><${Icon} name="x" /></button></div></${Field}>`
        : html`<button class="link mt8" onClick=${() => setShowPhone2(true)}>+ ${t('إضافة رقم ثانٍ')}</button>`}
      ${similar.length > 0 && html`<div class="note warn mt12"><${Icon} name="warn" size=${18} /><span class="grow">${similar.slice(0, 3).map((s) => html`<div><b>${s.c.name}</b> ${s.samePhone ? t('(نفس الرقم)') : t('(اسم مشابه)')}</div>`)}<div class="tiny">${t('لن يُدمج أي حساب تلقائيًا.')}</div></span></div>`}
      <${Field} label=${t('نوع التعامل')}>
        <${Seg} value=${kind} onChange=${setKind} options=${[{ v: 'customer', l: t('عميل') }, { v: 'supplier', l: t('مورد') }, { v: 'both', l: t('كلاهما') }]} />
      </${Field}>
      <${Field} label=${t('مدة السداد')} hint=${t('تُستخدم تلقائيًا لتاريخ استحقاق كل فاتورة جديدة، ويمكن تغييرها لكل فاتورة')}>
        <${Chips} value=${termKind} onChange=${setTermKind} options=${TERM_OPTS.map((o) => ({ v: o.v, l: t(o.l) }))} />
        ${termKind === 'custom' && html`<div class="row mt8"><input class="input ltr" inputmode="numeric" style="max-width:120px" value=${termDays} onInput=${(e) => setTermDays(e.target.value)} placeholder="45" /><span class="small muted">${t('يومًا')}</span></div>`}
      </${Field}>
      ${kind !== 'supplier' && html`<${Field} label=${t('سقف الدين (اختياري)')} hint=${t('ينبّهك التطبيق قبل تسجيل دين يتجاوز هذا المبلغ')}>
        <div class="row gap8" style="align-items:center"><input class="input ltr" inputmode="decimal" style="max-width:170px" value=${limit} onInput=${(e) => setLimit(amountText(e.target.value))} placeholder="0" />
          ${activeCurrencies().length > 1 ? html`<div class="grow"><${CurrencySeg} small value=${limitCur} onChange=${setLimitCur} /></div>` : html`<span class="small muted">${curName(limitCur)}</span>`}</div>
      </${Field}>`}
      <div class="field"><label>${t('العنوان على الخريطة (اختياري)')}</label>
        ${location
          ? html`<div class="card flat row" style="padding:10px 12px"><${Icon} name="mapPin" size=${20} /><div class="grow small"><div class="wrapname">${location.address || t('تم تحديد الموقع')}</div><div class="tiny muted ltr">${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}</div></div>
              <button class="btn sm outline" onClick=${async () => { const { pickLocation } = await import('../map.js'); const r = await pickLocation(location, name); if (r?.removed) setLocation(null); else if (r) setLocation(r); }}>${t('تعديل')}</button></div>`
          : html`<button class="btn outline block" onClick=${async () => { const { pickLocation } = await import('../map.js'); const r = await pickLocation(null, name); if (r && !r.removed) setLocation(r); }}><${Icon} name="mapPin" size=${20} />${t('تحديد الموقع بدبوس')}</button>`}
      </div>
      <${Field} label=${t('ملاحظة داخلية (اختياري)')} hint=${t('لا تظهر في الكشوف المرسلة')}>
        <input class="input" value=${note} onInput=${(e) => setNote(e.target.value)} placeholder=${t('مثال: الحي، المهنة')} />
      </${Field}>
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ')}</button></div>`;
}

export async function openContactForm({ contact, name, thenOpen, kind } = {}) {
  const c = await openSheet(ContactForm, { contact, name, kind }, { full: true });
  if (c && thenOpen) go('person', { id: c.id });
  return c;
}

// ======================= رصيد افتتاحي =======================
function OpeningForm({ close, contactId }) {
  const c = S.contacts.get(contactId);
  const [cur, setCur] = useState(primaryCurrency());
  const [dir, setDir] = useState('me');
  const [amt, setAmt] = useState('');
  const [date, setDate] = useState(dayKey());
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const p = parseAmount(amt);
    if (!p.ok) { setErr(t(p.error)); return; }
    if (!date) { setErr(t('اختر التاريخ')); return; }
    setSaving(true);
    try {
      const [y, m, d] = date.split('-').map(Number);
      const tx = await addTx({ id: uid(), contactId, type: 'opening', currency: cur, amount: p.cents, direction: dir, occurredAt: new Date(y, m - 1, d, 0, 0, 1).toISOString(), note: note || t('رصيد افتتاحي') });
      toast(t('تم حفظ الرصيد الافتتاحي'));
      close(tx);
    } catch (e) {
      setSaving(false);
      if (e.code === 'CLOSED_PERIOD') setErr(t('التاريخ يقع ضمن فترة مقفلة. اختر تاريخًا بعد آخر تصفير.'));
      else setErr(t(e.message));
    }
  };
  return html`
    <${SheetHead} title=${t('رصيد افتتاحي')} close=${() => close()} />
    <div class="sh-body">
      <div class="note info mb12"><${Icon} name="info" size=${18} /><span class="grow">${t('رصيد سابق لـ{name} قبل استخدام التطبيق. لا يُعتبر مبلغًا مقبوضًا ولا مصروفًا.', { name: c?.name })}</span></div>
      <${Seg} value=${dir} onChange=${setDir} options=${[{ v: 'me', l: t('لك عليه') }, { v: 'on', l: t('له عليك') }]} />
      <div class="amount-box mt12"><${CurrencySeg} small value=${cur} onChange=${setCur} /><${AmountInput} value=${amt} onInput=${setAmt} autoFocus /></div>
      <${Field} label=${t('بتاريخ')}><${DateInput} required type="date" value=${date} onInput=${(e) => setDate(e.target.value)} /></${Field}>
      <${Field} label=${t('ملاحظة')}><input class="input" value=${note} onInput=${(e) => setNote(e.target.value)} placeholder=${t('مثال: من الدفتر الورقي')} /></${Field}>
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving} onClick=${save}>${t('حفظ الرصيد الافتتاحي')}</button></div>`;
}

export function openOpeningForm(contactId) {
  return openSheet(OpeningForm, { contactId }, { full: true });
}

// ======================= التسوية والإقفال =======================
function SettleForm({ close, contactId, top }) {
  const c = S.contacts.get(contactId);
  const an = analysis(contactId);
  const nonzero = nonZero(an.bal);
  const [sel, setSel] = useState(nonzero);
  const [kind, setKind] = useState('discount');
  const [reason, setReason] = useState('');
  const [amts, setAmts] = useState(Object.fromEntries(nonzero.map((x) => [x, centsToInput(Math.abs(an.bal[x]))])));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setErr('');
    if (nonzero.length && !sel.length) { setErr(t('اختر العملة')); return; }
    if (nonzero.length && !reason.trim()) { setErr(t('اكتب سبب التسوية')); return; }
    const amounts = {};
    for (const x of sel) {
      const p = parseAmount(amts[x]);
      if (!p.ok) { setErr(t(p.error)); return; }
      amounts[x] = p.cents;
    }
    const lines = sel.map((x) => `${curName(x)}: ${fmt(amounts[x])} ${curShort(x)} (${t('الرصيد')} ${balWords(an.bal[x], x)})`).join('\n');
    const ok = await confirmDialog({
      title: nonzero.length ? t('تأكيد التسوية') : t('تسجيل نقطة تصفير'),
      message: nonzero.length ? `${t(SETTLE_KINDS[kind])}\n${lines}\n${t('لا تُسجَّل كمبلغ نقدي مقبوض.')}` : t('سيُسجَّل تصفير الحساب الآن، ويمكنك لاحقًا عرض الحركات الجديدة فقط.'),
      ok: t('تأكيد'),
    });
    if (!ok) return;
    setSaving(true);
    try {
      const r = await settleAccount(contactId, { currencies: nonzero.length ? sel : Object.keys(an.bal), kind, reason: reason || t('تصفير الحساب'), amounts });
      toast(r.closure ? t('تمت التسوية وتسجيل نقطة التصفير') : t('تمت التسوية'));
      close(r);
    } catch (e) { setSaving(false); setErr(t(e.message)); }
  };

  return html`
    <${SheetHead} title=${t('خصم / تسوية')} close=${() => close()} />
    <div class="sh-body">
      <div class="bold wrapname mb8">${c?.name}</div>
      ${top}
      ${nonzero.length === 0
        ? html`<div class="note ok"><${Icon} name="ok" size=${18} /><span class="grow">${t('الحساب مصفّر بالعملتين. يمكنك تسجيل نقطة تصفير لعرض الحركات الجديدة فقط لاحقًا.')}</span></div>`
        : html`
          <div class="note info mb12"><${Icon} name="info" size=${18} /><span class="grow">${t('التسوية تُسجَّل كحركة صريحة (خصم أو تنازل) مع السبب، ولا تحذف أي حركة سابقة.')}</span></div>
          ${nonzero.map((x) => html`<div class="card flat" style="padding:12px 14px;margin-bottom:8px">
            <div class="row between"><div><div class="bold">${curName(x)}</div><${Bal} cents=${an.bal[x]} currency=${x} /></div>
              <${Toggle} on=${sel.includes(x)} onChange=${(v) => setSel(v ? [...sel, x] : sel.filter((y) => y !== x))} /></div>
            ${sel.includes(x) && html`<div class="field mt8"><label>${t('مبلغ التسوية')}</label><input class="input ltr" inputmode="decimal" value=${amts[x]} onInput=${(e) => setAmts({ ...amts, [x]: e.target.value })} /></div>`}
          </div>`)}
          ${nonzero.length === 2 && sel.length === 1 && html`<div class="hint mb8">${t('تسوية عملة واحدة لا تعني تصفير الحساب بالكامل؛ يبقى رصيد العملة الأخرى ظاهرًا.')}</div>`}
          <${Field} label=${t('نوع التسوية')}>
            <select class="select" value=${kind} onChange=${(e) => setKind(e.target.value)}>${Object.entries(SETTLE_KINDS).map(([k, v]) => html`<option value=${k}>${t(v)}</option>`)}</select>
          </${Field}>
          <${Field} label=${t('السبب')}><input class="input" value=${reason} onInput=${(e) => setReason(e.target.value)} placeholder=${t('مثال: خصم متفق عليه عند الإغلاق')} /></${Field}>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving} onClick=${save}>${nonzero.length ? t('تسوية') : t('تسجيل نقطة تصفير')}</button></div>`;
}

export function openSettleForm(contactId) {
  return openSheet(DiscountSettleForm, { contactId, mode0: 'full' }, { full: true });
}

/** نافذة واحدة: خصم جزء من المبلغ، أو تصفير الحساب وإقفاله */
function DiscountSettleForm({ close, contactId, mode0 }) {
  const has = nonZero(analysis(contactId).bal).length > 0;
  const [mode, setMode] = useState(has ? mode0 || 'part' : 'full');
  const top = has ? html`<div class="mb12"><${Seg} value=${mode} onChange=${setMode} options=${[{ v: 'part', l: t('خصم جزء من المبلغ') }, { v: 'full', l: t('تصفير وإقفال الحساب') }]} /></div>` : null;
  return mode === 'part' ? html`<${DiscountForm} close=${close} contactId=${contactId} top=${top} />` : html`<${SettleForm} close=${close} contactId=${contactId} top=${top} />`;
}

// ======================= خصم سريع =======================
function DiscountForm({ close, contactId, top }) {
  const c = S.contacts.get(contactId);
  const an = analysis(contactId);
  const nonzero = nonZero(an.bal);
  const [cur, setCur] = useState(nonzero[0] || primaryCurrency());
  const [amt, setAmt] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const bal = an.bal[cur] || 0;
  const p = parseAmount(amt);
  const save = async () => {
    setErr('');
    if (!bal) { setErr(t('لا يوجد رصيد في هذه العملة للتخفيض منه')); return; }
    if (!p.ok) { setErr(t(p.error)); return; }
    if (p.cents > Math.abs(bal)) { setErr(t('مبلغ الخصم أكبر من الرصيد')); return; }
    setSaving(true);
    try {
      await settleAccount(contactId, { currencies: [cur], kind: 'discount', reason: reason.trim() || t('خصم'), note: reason.trim(), amounts: { [cur]: p.cents } });
      toast(t('تم تسجيل الخصم'));
      close(true);
    } catch (e) { setSaving(false); setErr(t(e.message)); }
  };
  return html`
    <${SheetHead} title=${t('خصم / تسوية')} close=${() => close()} />
    <div class="sh-body">
      <div class="bold wrapname mb8">${c?.name}</div>
      ${top}
      ${nonzero.length === 0
        ? html`<div class="note info"><${Icon} name="info" size=${18} /><span class="grow">${t('لا يوجد رصيد للتخفيض منه')}</span></div>`
        : html`
          ${nonzero.length > 1 && html`<${CurrencySeg} small value=${cur} onChange=${setCur} />`}
          <div class="card flat mt8" style="padding:12px 14px"><div class="row between"><span class="small">${t('الرصيد الحالي')}</span><${Bal} cents=${bal} currency=${cur} /></div></div>
          <div class="amount-box mt12"><${AmountInput} value=${amt} onInput=${setAmt} autoFocus /></div>
          ${p.ok && html`<div class="hint center mt8">${t('الباقي بعد الخصم')}: <b class="num">${fmt(Math.abs(bal) - Math.min(p.cents, Math.abs(bal)))}</b> ${curShort(cur)}</div>`}
          <${Field} label=${t('ملاحظة (اختياري)')}><input class="input" value=${reason} onInput=${(e) => setReason(e.target.value)} placeholder=${t('مثال: خصم متفق عليه')} /></${Field}>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving || !nonzero.length} onClick=${save}>${t('تسجيل الخصم')}</button></div>`;
}

export function openDiscountForm(contactId) {
  return openSheet(DiscountSettleForm, { contactId, mode0: 'part' }, { full: true });
}

// ======================= مصروف =======================
const METHOD_TXT = { cash: 'نقدًا', card: 'بطاقة', bank: 'تحويل' };

function ExpenseForm({ close, correct, pre, tabs }) {
  const orig = correct || null;
  const formId = useMemo(() => uid(), []);
  const [amount, setAmount] = useState(orig ? centsToInput(orig.amount) : pre?.amount ? centsToInput(pre.amount) : '');
  const [currency, setCurrency] = useState(orig?.currency || pre?.currency || primaryCurrency());
  const [cat, setCat] = useState(orig?.categoryId || pre?.categoryId || ''); // اختياري: لا يُحدَّد إلا إذا اختاره المستخدم
  const [note, setNote] = useState(orig?.note || pre?.note || '');
  const [when, setWhen] = useState(orig ? isoToLocalInput(orig.occurredAt) : pre?.when ? isoToLocalInput(pre.when) : null);
  const [atts, setAtts] = useState([]);
  const [split, setSplit] = useState(() => (orig && splitFromExpense(orig)) || emptySplit());
  const [payer, setPayer] = useState(orig?.payer || 'box');
  const [skip, setSkip] = useState(orig?.skip || []);
  const [method, setMethod] = useState(orig ? orig.method || (orig.cash === false && !orig.payer && !orig.split ? 'card' : 'cash') : 'cash');
  const [payee, setPayee] = useState(orig?.payee || '');
  const [personal, setPersonal] = useState(!!(orig ? orig.personal : pre?.personal)); // مصروف شخصي: خارج دفتر المحل
  const [more, setMore] = useState(!!(orig && (orig.payee || orig.method || orig.skip || orig.split)) || !!kv('expMore'));
  const boxOn = !!cashbox();
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const saved = useRef(false);
  const attsRef = useRef(atts);
  attsRef.current = atts;
  useEffect(() => () => { if (!saved.current) cleanupFiles(attsRef.current); }, []);
  const parsed = parseAmount(amount);
  const cents = parsed.ok ? parsed.cents : 0;
  // أسماء الشهر الذي يقع فيه تاريخ المصروف
  const oldSplit = !!orig?.split;
  const names = oldSplit || personal ? [] : monthNames(monthKey(when ? new Date(when) : new Date()));
  const people = payer !== 'box' && !names.includes(payer) && orig?.payer === payer ? [...names, payer] : names;
  const who = people.includes(payer) ? payer : 'box';
  const freq = useMemo(() => (orig || pre?.amount ? [] : frequentExpenses(4, personal)), [personal]);
  const fillFrom = (e) => { setAmount(centsToInput(e.amount)); setCurrency(e.currency); setCat(e.categoryId); setNote(e.note || ''); if (e.payee) setPayee(e.payee); };
  const toggleMore = () => { const v = !more; setMore(v); import('../../data/store.js').then((m) => m.setKV('expMore', v)); };

  const save = async () => {
    if (saving) return;
    if (!parsed.ok) { setErr(t(parsed.error)); return; }
    if (when && isNaN(new Date(when))) { setErr(t('التاريخ غير صحيح')); return; }
    setSaving(true);
    try {
      const input = {
        id: formId, amount: cents, currency, categoryId: cat, note, occurredAt: when ? localInputToISO(when) : undefined, attachments: atts, split: splitInput(split),
        cash: oldSplit ? undefined : who === 'box' ? method === 'cash' : false, payer: who, skip: skip.filter((m) => names.includes(m)), method, payee,
        personal: oldSplit ? false : personal,
      };
      let e;
      if (orig) {
        const reason = await promptDialog({ title: t('سبب التصحيح'), placeholder: t('مثال: خطأ في المبلغ') });
        if (!reason) { setSaving(false); return; }
        e = await correctExpense(orig.id, input, reason);
      } else e = await addExpense(input);
      saved.current = true;
      import('./budget.js').then((m) => m.toastExpenseSaved(e, t('تم حفظ المصروف')));
      close(e);
    } catch (ex) { setSaving(false); setErr(t(ex.message, ex.params)); }
  };
  const sugg = more ? recentPayees(payee, 6, personal) : [];
  const brief = [when ? fmtDate(localInputToISO(when)) : '', personal ? '' : who === 'box' && method !== 'cash' ? t(METHOD_TXT[method]) : '', payee, atts.length ? `${t('المرفقات')} ${atts.length}` : ''].filter(Boolean).join(' · ');

  return html`
    <${SheetHead} title=${orig ? t('تصحيح مصروف') : personal ? t('مصروف شخصي') : t('إضافة مصروف')} close=${() => close()} />
    <div class="sh-body">
      ${tabs}
      <div class="amount-box">
        <${CurrencySeg} small value=${currency} extra=${orig ? [orig.currency] : []} onChange=${setCurrency} />
        <${AmountInput} value=${amount} onInput=${setAmount} autoFocus onEnter=${save} />
      </div>
      ${freq.length > 0 && !amount && html`<div class="flabel mt12 mb8">${t('مصاريف تكررها كثيرًا')}</div>
        <div class="row wrap gap6">${freq.map((e) => html`<button class="chip soft" onClick=${() => fillFrom(e)}>${e.note || catName(S.categories.get(e.categoryId))} <b class="num">${fmt(e.amount)}</b></button>`)}</div>`}
      <div class="field mt12"><input class="input big" placeholder=${t('ما المصروف؟ مثال: فاتورة كهرباء')} value=${note} onInput=${(e) => setNote(e.target.value)} /></div>
      <div class=${`dropgrid mt12 ${names.length ? '' : 'one'}`}>
        ${names.length > 0 && html`<${DropField} label=${t('من دفع؟')} value=${who} onChange=${setPayer} options=${[{ v: 'box', l: t('الصندوق'), icon: 'wallet' }, ...people.map((m) => ({ v: m, l: mName(m), icon: 'user' }))]} />`}
        <${CatField} value=${cat} onChange=${setCat} />
      </div>
      ${who !== 'box' && html`<div class="hint mt8">${t('يُسجَّل في حساب {name} ويُخصم من نصيبه.', { name: mName(who) })}</div>`}
      <button class="morebtn mt12" aria-expanded=${more ? 'true' : 'false'} onClick=${toggleMore}><span class="grow"><b class="small">${t('تفاصيل أكثر')}</b>${!more && html`<div class="tiny muted wrapname">${brief || t('التاريخ، طريقة الدفع، دُفع لمن، صورة الفاتورة')}</div>`}</span><${Icon} name="chevD" size=${18} class=${more ? 'flipy' : ''} /></button>
      ${more && html`
        <${Field} label=${t('التاريخ والوقت')} hint=${when ? '' : t('الآن (تلقائي)')}><${DateInput} type="datetime-local" value=${when || isoToLocalInput()} max=${isoToLocalInput()} onInput=${(e) => setWhen(e.target.value)} /></${Field}>
        ${!oldSplit && html`<${Field} label=${t('نوع المصروف')} hint=${personal ? t('شخصي: لا يُقسم على أحد ولا يُخصم من صندوق المحل.') : ''}>
          <${Seg} small value=${personal ? 'personal' : 'shop'} onChange=${(v) => setPersonal(v === 'personal')} options=${[{ v: 'shop', l: t('المحل') }, { v: 'personal', l: t('شخصي') }]} /></${Field}>`}
        ${who === 'box' && !oldSplit && !personal && html`<${Field} label=${t('طريقة الدفع')} hint=${boxOn ? (method === 'cash' ? t('يُخصم من رصيد الصندوق') : t('دُفع بالبطاقة أو تحويل، لا يغيّر الصندوق')) : ''}>
          <${Seg} small value=${method} onChange=${setMethod} options=${Object.entries(METHOD_TXT).map(([v, l]) => ({ v, l: t(l) }))} /></${Field}>`}
        <${Field} label=${t('دُفع لمن؟ (اختياري)')}><input class="input" value=${payee} placeholder=${t('مثال: شركة الكهرباء')} onInput=${(e) => setPayee(e.target.value)} /></${Field}>
        ${sugg.length > 0 && html`<div class="row wrap gap6 mt8">${sugg.map((x) => html`<button class="chip soft" onClick=${() => setPayee(x)}>${x}</button>`)}</div>`}
        ${names.length > 1 && html`<div class="flabel mt16 mb8">${t('يُحسب على')}</div>
          <div class="row wrap gap6">${names.map((m) => { const on = !skip.includes(m); return html`<button class=${`chip ${on ? 'on' : ''}`} aria-pressed=${on ? 'true' : 'false'} onClick=${() => { const next = on ? [...skip, m] : skip.filter((x) => x !== m); if (names.some((x) => !next.includes(x))) setSkip(next); }}>${on && html`<${Icon} name="check" size=${14} />`}${mName(m)}</button>`; })}</div>
          <div class="hint mt8">${t('أزل من لا علاقة له بهذا المصروف، فيُقسم على الباقين.')}</div>`}
        <div class="flabel mt16 mb8">${t('المرفقات')}</div>
        <${AttachmentPicker} count=${atts.length} onAdd=${(m) => setAtts([...atts, ...m])} />
        ${oldSplit && html`<${SplitEditor} amount=${cents} currency=${currency} value=${split} onChange=${setSplit} />`}
        ${atts.length > 0 && html`<div class="mt12"><${AttachmentGrid} list=${atts} onRemove=${(a) => { removeFile(a.path); setAtts(atts.filter((x) => x.id !== a.id)); }} /></div>`}`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${saving || !parsed.ok} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ المصروف')}</button></div>`;
}

/** نافذة الإدخال: مصروف أو دفعة من شخص (التبويبان يظهران فقط إذا كان في الشهر تقسيم) */
function EntrySheet({ close, kind = 'expense', month, pre, pay }) {
  const [k, setK] = useState(kind);
  const tabs = !pre?.personal && monthNames(month).length > 0 ? html`<${MonthTabs} value=${k} onChange=${setK} />` : null;
  return k === 'pay' ? html`<${PayForm} close=${close} month=${month} tabs=${pay?.id ? null : tabs} ...${pay || {}} />` : html`<${ExpenseForm} close=${close} pre=${pre} tabs=${tabs} />`;
}
/** month: الشهر المعروض. إن لم يكن الشهر الحالي فالتاريخ الافتراضي آخر يوم فيه */
export function openEntry({ kind = 'expense', month = monthKey(), pay, personal = false } = {}) {
  const [y, m] = month.split('-').map(Number);
  const pre = month === monthKey() ? (personal ? { personal } : undefined) : { when: new Date(y, m, 0, 12, 0).toISOString(), personal };
  return openSheet(EntrySheet, { kind, month, pre, pay }, { full: true });
}

export { catIcon };

/** حقل التصنيف: قائمة منسدلة فيها «بدون تصنيف» والتصنيفات وإضافة تصنيف جديد */
export function CatField({ value, onChange }) {
  const pick = async (v) => { if (v !== '+') { onChange(v); return; } const c = await openNewCategory(); if (c) onChange(c.id); };
  return html`<${DropField} label=${t('التصنيف (اختياري)')} value=${value || ''} onChange=${pick} options=${[...catOptions(value), isOwner() && { v: '+', l: t('تصنيف جديد'), icon: 'plus', act: true }]} />`;
}


export function openExpenseForm({ correct, pre } = {}) {
  if (!correct && !pre) return openEntry();
  return openSheet(ExpenseForm, { correct, pre }, { full: true });
}
