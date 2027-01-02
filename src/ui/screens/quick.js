// التسجيل بجملة: يكتب المستخدم «دفعة 50 من أحمد» فتظهر بطاقة تأكيد قبل الحفظ
import { html, useState, useEffect, useMemo, useRef } from '../h.js';
import { Icon } from '../icons.js';
import { t, lang } from '../i18n.js';
import { S, addTx, addContact, addExpense, categoriesList, can, prepareTx, recentTxs, analysis, creditState } from '../../data/store.js';
import { activeCurrencies, primaryCurrency, fmt } from '../../core/money.js';
import { uid, dayKey, fmtDate } from '../../core/util.js';
import { termDue, isCashType, debtTypeOf, cashTypeOf } from '../../core/ledger.js';
import { parseSentence } from '../../core/sentence.js';
import { FLOW_META, FLOWS, flowOf, flowLabel, typeForFlow, Avatar, Bal, CurrencySeg, Seg, curShort, curName, KIND_LABEL } from '../components.js';
import { openSheet, toast, SheetHead } from '../nav.js';
import { pickContact, openNewTx, openExpenseForm, lastCurrency, confirmLimit, CatField } from './forms.js';
import { speechAvailable, speechListen } from '../../platform/native.js';

function exampleName() {
  const last = recentTxs(1)[0];
  const c = last ? S.contacts.get(last.contactId) : [...S.contacts.values()].find((x) => !x.archived);
  return c ? c.name.split(/\s+/).slice(0, 2).join(' ') : t('أحمد'); // كلمتان: «مؤسسة» أو «أبو» وحدها ليست اسمًا
}

function QuickEntry({ close, text: text0 = '', listen: listen0 = false }) {
  const formId = useMemo(() => uid(), []);
  const created = useRef(null);
  const ref = useRef();
  const [text, setText] = useState(text0);
  const [ov, setOv] = useState({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [mic, setMic] = useState(false);
  const [listening, setListening] = useState(false);
  const textRef = useRef(text0);
  // الإدخال الصوتي: يُفتح الاستماع، ثم يُضاف ما قيل إلى الجملة فتُفهم مثل المكتوبة تمامًا
  const listen = async () => {
    if (listening) return;
    setListening(true); setErr('');
    try {
      const said = (await speechListen({ lang: lang() === 'ar' ? 'ar-SA' : 'en-US', prompt: t('قل الجملة: النوع والمبلغ والاسم') })).trim();
      if (said) { const cur = textRef.current.trim(); setText(cur ? `${cur} ${said}` : said); setOv({}); }
    } catch (e) { setErr(t(e?.message || 'تعذر تشغيل الإدخال الصوتي على هذا الجهاز')); }
    setListening(false);
  };
  useEffect(() => {
    speechAvailable().then((ok) => { setMic(ok); if (ok && listen0) listen(); });
    if (!listen0) setTimeout(() => ref.current && ref.current.focus(), 250);
  }, []);

  const ctx = useMemo(() => ({ contacts: [...S.contacts.values()].filter((c) => !c.archived), categories: categoriesList(), currencies: activeCurrencies() }), []);
  const p = useMemo(() => parseSentence(text, ctx), [text]);
  const canTx = can('tx.create');
  const canExp = can('expense.view') && can('expense.create');
  const name0 = useMemo(exampleName, []);
  const examples = [
    t('دفعة 50 من {name}', { name: name0 }),
    t('دين على {name} 200 ثمن سكر', { name: name0 }),
    t('دفعت إلى {name} 1000', { name: name0 }),
    t('{name} اشترى 300 نقدي', { name: name0 }),
    t('مصروف كهرباء 150 أمس'),
  ];

  // القيم الفعلية: ما فهمه المحلل، مع ما غيّره المستخدم في البطاقة
  const kind = ov.kind || p.kind;
  const picked = ov.contactId !== undefined;
  const contactId = picked ? ov.contactId : p.contactId;
  const contact = contactId ? S.contacts.get(contactId) : null;
  const newName = !picked && !contact ? p.newName : '';
  const newKind = ov.newKind || p.newKind || 'customer';
  // زرّا «+ بيع» و«− سداد»: النوع الداخلي من الجملة، أو من جهة الشخص إذا غيّره المستخدم
  const flowPick = ov.flow || null;
  // «نقدي» في الجملة = بيع نقدي؛ وبدونها آجل
  const pBase = debtTypeOf(p.type);
  const baseType = kind !== 'tx' ? null : flowPick ? (pBase && flowOf(pBase) === flowPick && !ov.contactId ? pBase : typeForFlow(flowPick, contact || { kind: newKind }, contact ? analysis(contact.id).bal : {})) : pBase;
  const saleCash = ov.sale ? ov.sale === 'cash' : isCashType(p.type);
  const type = baseType && flowOf(baseType) === 'in' && saleCash ? cashTypeOf(baseType) : baseType;
  const candidates = !picked && !contact ? p.candidates.map((id) => S.contacts.get(id)).filter(Boolean) : [];
  const currency = ov.currency || p.currency || (contact && lastCurrency(contact.id)) || primaryCurrency();
  // التصنيف اختياري: ما ذُكر في الجملة أو اختاره المستخدم فقط
  const categoryId = ov.categoryId ?? p.categoryId ?? '';
  const amount = p.amount;
  const occurredAt = p.daysAgo ? new Date(Date.now() - p.daysAgo * 864e5).toISOString() : null;
  const allowed = kind === 'expense' ? canExp : canTx;
  const ready = !!(amount && kind && allowed && (kind === 'expense' || (type && (contact || newName))));

  let preview = null;
  if (kind === 'tx' && type && contact && amount) {
    try { const r = prepareTx({ type, contactId: contact.id, currency, amount, occurredAt: occurredAt || undefined }); preview = r; } catch { preview = null; }
  }

  const missing = [];
  if (text.trim()) {
    if (!amount) missing.push(t('لم أجد المبلغ في الجملة. اكتبه بالأرقام.'));
    if (!kind) missing.push(t('اختر نوع العملية.'));
    if (kind === 'tx' && !type) missing.push(t('اختر نوع العملية.'));
    if (kind === 'tx' && !contact && !newName && !candidates.length) missing.push(t('اختر الشخص.'));
    if (kind && !allowed) missing.push(t('لا تملك صلاحية تسجيل هذا النوع.'));
  }

  textRef.current = text;
  const onText = (v) => { setText(v); setOv({}); setErr(''); };
  const setType = (v) => setOv({ ...ov, kind: v === 'expense' ? 'expense' : 'tx', flow: v === 'expense' ? null : v });
  const choose = async () => { const id = await pickContact(); if (id) setOv({ ...ov, contactId: id }); };

  const openFull = () => {
    close();
    const pre = { amount: amount || undefined, currency, note: p.note, when: occurredAt || undefined };
    if (kind === 'expense') openExpenseForm({ pre: { ...pre, categoryId } });
    else openNewTx({ contactId: contact?.id || created.current?.id, type: type || undefined, pre: { ...pre, newName: newName || undefined } });
  };

  const save = async () => {
    if (!ready || saving) return;
    setSaving(true); setErr('');
    try {
      if (kind === 'expense') {
        const e = await addExpense({ id: formId, amount, currency, categoryId, note: p.note, occurredAt: occurredAt || undefined });
        import('./budget.js').then((m) => m.toastExpenseSaved(e, t('تم حفظ المصروف · رقم {ref}', { ref: e.ref })));
      } else {
        let cid = contact?.id;
        if (!cid) {
          if (!created.current) created.current = await addContact({ name: newName, kind: newKind });
          cid = created.current.id;
        }
        const c = S.contacts.get(cid);
        const isDebt = type === 'debt_me' || type === 'debt_on';
        if (type === 'debt_me' && c?.creditLimit && c.creditLimit.currency === currency) {
          const cs = creditState(c, analysis(cid).bal, amount);
          if (cs.over > 0 && !(await confirmLimit(c, cs))) { setSaving(false); return; }
        }
        const due = isDebt ? termDue(c?.payTerm || null, dayKey(occurredAt ? new Date(occurredAt) : new Date())) : null;
        const tx = await addTx({ id: formId, contactId: cid, type, currency, amount, note: p.note, occurredAt: occurredAt || undefined, dueDate: due || null });
        if (type === 'received' || type === 'paid') {
          const { sendReceipt } = await import('../receipt.js');
          toast(t('تم الحفظ · رقم {ref}', { ref: tx.ref }), 'ok', 5000, { label: type === 'received' ? t('إرسال سند قبض') : t('إرسال سند صرف'), run: () => sendReceipt(tx) });
        } else toast(t('تم الحفظ على الجهاز · رقم {ref}', { ref: tx.ref }));
      }
      close(true);
    } catch (e) {
      setSaving(false);
      // حركة بتاريخ داخل فترة مقفلة تحتاج سببًا: النموذج الكامل يتولى ذلك
      if (e.code === 'CLOSED_PERIOD' || e.code === 'CLOSED') { openFull(); return; }
      setErr(t(e.message || String(e)));
    }
  };

  const typeOpts = [...(canTx ? FLOWS : []), ...(canExp ? ['expense'] : [])];
  const typeOn = kind === 'expense' ? 'expense' : flowOf(baseType);
  const showCard = !!text.trim();

  return html`
    <${SheetHead} title=${t('سجّل بجملة')} close=${() => close()} />
    <div class="sh-body">
      <div class="qwrap">
        <textarea ref=${ref} class=${`textarea qinput ${mic ? 'withmic' : ''}`} rows="2" placeholder=${t('مثال: دفعة 50 من {name}', { name: name0 })} value=${text}
          onInput=${(e) => onText(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } }}></textarea>
        ${mic && html`<button class=${`qmic ${listening ? 'on' : ''}`} aria-label=${t('تسجيل بالصوت')} onClick=${listen}><${Icon} name="mic" size=${22} /></button>`}
      </div>
      <div class="hint mt8">${mic ? t('اكتب كما تتكلم، أو اضغط الميكروفون وقل الجملة: النوع والمبلغ والاسم.') : t('اكتب كما تتكلم: النوع والمبلغ والاسم. يمكنك الكتابة بالصوت من ميكروفون لوحة المفاتيح.')}</div>
      ${lang() !== 'ar' && lang() !== 'en' && html`<div class="hint">${t('يفهم التسجيل بجملة العربية والإنجليزية حاليًا.')}</div>`}

      ${!showCard && html`<div class="flabel mt16 mb8">${t('جرّب مثالًا')}</div>
        <div class="col gap6">${examples.map((ex) => html`<button class="qex" onClick=${() => onText(ex)}><${Icon} name="edit" size=${16} /><span>${ex}</span></button>`)}</div>`}

      ${showCard && html`<div class="card qcard mt12">
        <div class="flabel mb8">${t('فهمتُ العملية هكذا')}${p.sure && kind ? '' : html` <span class="qwarn">${t('تأكد منها')}</span>`}</div>
        <div class="qtypes">${typeOpts.map((ty) => html`<button class=${`qt ${ty === 'expense' ? ty : `flow ${ty}`} ${typeOn === ty ? 'on' : ''}`} onClick=${() => setType(ty)}>
          ${ty === 'expense' ? html`<${Icon} name="receipt" size=${16} />` : html`<span class="fsign"><${Icon} name=${FLOW_META[ty].icon} size=${16} stroke=${3.2} /></span>`}<span>${ty === 'expense' ? t('مصروف') : t(flowLabel(ty, contact || (newName ? { kind: newKind } : null), contact ? analysis(contact.id).bal : {}))}</span></button>`)}</div>
        ${typeOn === 'in' && html`<div class="mt8"><${Seg} small value=${saleCash ? 'cash' : 'credit'} onChange=${(v) => setOv({ ...ov, sale: v })} options=${[{ v: 'credit', l: t('آجل') }, { v: 'cash', l: t('نقدي') }]} /></div>
          ${saleCash && html`<div class="hint mt8">${t('بيع أو شراء نقدي: يُحسب في السحب ولا يغيّر الرصيد')}</div>`}`}

        <div class="qamount mt12">
          ${amount ? html`<b class="num">${fmt(amount)}</b> <span class="muted">${curName(currency)} ${curShort(currency)}</span>` : html`<span class="muted">${t('المبلغ؟')}</span>`}
        </div>
        ${amount && html`<div class="mt8"><${CurrencySeg} small value=${currency} extra=${p.currency ? [p.currency] : []} onChange=${(c) => setOv({ ...ov, currency: c })} /></div>`}
        ${p.multiAmount && html`<div class="hint mt8">${t('في الجملة أكثر من رقم؛ تأكد من المبلغ.')}</div>`}

        ${kind === 'tx' && html`<div class="mt12">
          ${contact && html`<button class="qperson" onClick=${choose}>
            <${Avatar} name=${contact.name} size=${38} />
            <div class="grow"><div class="bold wrapname">${contact.name}</div>
              <div class="small qbal">${preview
                ? html`<div class="row gap6 mt4"><span class="muted">${t('الرصيد الآن')}</span><${Bal} cents=${preview.prev[currency] || 0} currency=${currency} /></div>
                    <div class="row gap6 mt4"><span class="muted">${t('بعد الحفظ')}</span><${Bal} cents=${preview.next[currency] || 0} currency=${currency} /></div>`
                : html`<span class="muted">${t(KIND_LABEL[contact.kind] || '')}</span>`}</div></div>
            <span class="small qlink">${t('تغيير')}</span></button>`}
          ${!contact && newName && html`<div class="qperson">
            <span class="tico received"><${Icon} name="userPlus" size=${18} /></span>
            <div class="grow"><div class="bold wrapname">${t('شخص جديد: {name}', { name: newName })}</div>
              <div class="small muted">${t('سيُضاف عند الحفظ بصفته')} <button class="qlink" onClick=${() => setOv({ ...ov, newKind: newKind === 'customer' ? 'supplier' : 'customer' })}>${t(KIND_LABEL[newKind])}</button></div></div>
            <button class="small qlink" onClick=${choose}>${t('شخص آخر')}</button></div>`}
          ${!contact && !newName && candidates.length > 0 && html`<div class="flabel mb8">${t('أي شخص تقصد؟')}</div>
            <div class="col gap6">${candidates.map((c) => html`<button class="qperson" onClick=${() => setOv({ ...ov, contactId: c.id })}><${Avatar} name=${c.name} size=${34} /><span class="grow bold wrapname">${c.name}</span></button>`)}
            <button class="btn ghost block" onClick=${choose}>${t('شخص آخر')}</button></div>`}
          ${!contact && !newName && !candidates.length && html`<button class="btn outline block" onClick=${choose}><${Icon} name="user" size=${18} />${t('اختر الشخص')}</button>`}
        </div>`}

        ${kind === 'expense' && html`<div class="mt12"><${CatField} value=${categoryId} onChange=${(v) => setOv({ ...ov, categoryId: v })} /></div>`}

        ${(occurredAt || p.note) && html`<div class="qmeta mt12">
          ${occurredAt && html`<div><${Icon} name="calendar" size=${16} /> ${fmtDate(occurredAt)}</div>`}
          ${p.note && html`<div><${Icon} name="edit" size=${16} /> ${p.note}</div>`}
        </div>`}
        ${missing.length > 0 && html`<div class="note warn mt12"><${Icon} name="info" size=${18} /><span class="grow">${missing.join(' ')}</span></div>`}
      </div>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
    </div>
    <div class="sh-foot">
      <button class="btn primary block" disabled=${!ready || saving} onClick=${save}>
        ${saving ? t('جارٍ الحفظ…') : html`<${Icon} name="check" size=${20} />${t('حفظ')}${amount ? html` · <span class="num">${fmt(amount)}</span> ${curShort(currency)}` : ''}`}
      </button>
      ${showCard && kind && html`<button class="btn ghost block mt8" onClick=${openFull}>${t('تعديل في النموذج الكامل')}</button>`}
    </div>`;
}

export function openQuickEntry(text = '', listen = false) {
  return openSheet(QuickEntry, { text, listen }, { full: true });
}

/**
 * زر التسجيل بالصوت في أعلى العملاء والموردين والمصاريف (بجانب زر التذكير).
 * يفتح «سجّل بجملة» ويبدأ الاستماع فورًا. على جهاز بلا إدخال صوتي يفتحها للكتابة، وأيقونته تتغير تبعًا لذلك.
 */
export function QuickBtn() {
  const [mic, setMic] = useState(false);
  useEffect(() => { speechAvailable().then(setMic); }, []);
  if (!can('tx.create') && !(can('expense.view') && can('expense.create'))) return null;
  return html`<button class="iconbtn soft qbtn" aria-label=${mic ? t('تسجيل بالصوت') : t('سجّل بجملة')} onClick=${() => openQuickEntry('', mic)}><${Icon} name=${mic ? 'mic' : 'sparkles'} /></button>`;
}
