// تحويل العملة (صرف) وأسعار الصرف الحالية، وسجل العمليات مع التراجع عن آخر 50 عملية
import { html, useState, useMemo } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, isOwner, addExchange, deleteExchange, exchangesList, currentRate, setRate, undoList, undoOperation, UNDO_MAX, rateHistory, rateUpdatedAt, fxBook, fxProfit, fxOpening, setFxOpening } from '../../data/store.js';
import { useStore, Header, Field, Toggle, Money, curShort, curName, curColor, typeLabel, Empty, Seg, DateInput } from '../components.js';
import { toast, toastError, confirmDialog, go, actionSheet, openSheet, SheetHead } from '../nav.js';
import { CATALOG, CUR, activeCurrencies, parseAmount, convert, parseRate, rateBase, rateQuote, fmt, centsToInput } from '../../core/money.js';
import { solveExchange, parsePct, rateCheck, ROUND_STEPS, avgRate } from '../../core/fx.js';
import { uid, fmtDate, isoToLocalInput, localInputToISO, fmtRelative } from '../../core/util.js';
import { AmountInput } from '../components.js';
import { NotAllowed } from './common.js';

function CurSelect({ value, onChange, exclude }) {
  const act = activeCurrencies();
  const list = [...act, ...CATALOG.map((c) => c.code).filter((c) => !act.includes(c))];
  return html`<select class="select" value=${value} onChange=${(e) => onChange(e.target.value)}>
    ${list.map((c) => html`<option value=${c} disabled=${c === exclude}>${curName(c)} — ${CUR[c].short}</option>`)}
  </select>`;
}

const STEP_LABEL = (st) => (st ? (st >= 100 ? String(st / 100) : (st / 100).toFixed(2)) : '');
const loadStep = (c) => { try { return Number(localStorage.getItem(`daftar.fxStep.${c}`)) || 0; } catch (_) { return 0; } };
const saveStep = (c, v) => { try { localStorage.setItem(`daftar.fxStep.${c}`, String(v)); } catch (_) { /* */ } };

export function ExchangeScreen({ contactId } = {}) {
  useStore();
  const act = activeCurrencies();
  const national = act[0];
  const [from, setFrom] = useState(act[1] || (national === 'USD' ? 'SAR' : 'USD'));
  const [to, setTo] = useState(national);
  const [amountTxt, setAmountTxt] = useState('');
  const [rateTxt, setRateTxt] = useState(null);
  const [resultTxt, setResultTxt] = useState('');
  const [order, setOrder] = useState([]);
  const [feeMode, setFeeMode] = useState('none');
  const [feeTxt, setFeeTxt] = useState('');
  const [step, setStepV] = useState(() => loadStep(to));
  const [showExtra, setShowExtra] = useState(false);
  const [note, setNote] = useState('');
  const [when, setWhen] = useState(null);
  const [upd, setUpd] = useState(true);
  const [saving, setSaving] = useState(false);
  const formId = useMemo(() => uid(), [S.exchanges.size]);
  if (!isOwner()) return html`<${Header} title=${t('تحويل عملة')} /><${NotAllowed} />`;

  const contact = contactId ? S.contacts.get(contactId) : null;
  const cur = currentRate(from, to);
  const curAt = rateUpdatedAt(from, to);
  const hist = rateHistory(from, to, 5);
  const ref = cur || hist[0]?.rate || '';
  const rate = rateTxt != null ? rateTxt : cur;
  const mark = (f) => setOrder((o) => [f, ...o.filter((x) => x !== f)]);
  // المبلغان مدخلان أساسيان: إذا كتبهما المستخدم يُستنتج السعر، إلا إذا عدّل السعر بعدهما
  const iA = order.indexOf('amount');
  const iR = order.indexOf('result');
  const iK = order.indexOf('rate');
  const derive = iA >= 0 && iR >= 0 ? (iK >= 0 && iK < iA && iK < iR ? 'result' : 'rate') : iR >= 0 ? 'amount' : 'result';

  const pa = parseAmount(amountTxt);
  const pres = parseAmount(resultTxt);
  const pct = parsePct(feeTxt);
  const fixed = parseAmount(feeTxt);
  const fee = feeMode === 'pct' && pct.ok && pct.bp ? { mode: 'pct', bp: pct.bp } : feeMode === 'fixed' && fixed.ok ? { mode: 'fixed', cents: fixed.cents } : null;
  const feeErr = feeMode === 'pct' && !pct.ok ? pct.error : '';
  const useStep = derive === 'result' ? step : 0;
  const sol = solveExchange({ derive, amount: pa.ok ? pa.cents : 0, rate, result: pres.ok ? pres.cents : 0, from, to, fee, step: useStep });
  const amount = derive === 'amount' ? sol.amount : (pa.ok ? pa.cents : 0);
  const finalRate = derive === 'rate' ? sol.rate : (parseRate(rate || '').ok ? parseRate(rate).text : '');
  const result = derive === 'result' ? sol.result : (pres.ok ? pres.cents : 0);
  const rateErr = rate && derive !== 'rate' && !parseRate(rate).ok ? parseRate(rate).error : '';
  const err = sol.error || rateErr || feeErr;
  const ready = amount > 0 && result > 0 && !!finalRate && !err;

  const base = rateBase(from, to);
  const quote = rateQuote(from, to);
  const book = fxBook();
  const held = from !== national ? (book.holdings[from] || { qty: 0, cost: 0 }) : null;
  const hasFx = from !== national && (!!fxOpening()[from] || [...S.exchanges.values()].some((x) => x.status !== 'deleted' && (x.from === from || x.to === from)));
  const short = held && hasFx && amount > held.qty;
  let pnl = null;
  if (ready && from !== national && to === national && held && held.qty >= amount && held.qty > 0) pnl = result - Math.round((held.cost * amount) / held.qty);
  const changed = derive !== 'rate' && rateTxt != null && finalRate && finalRate !== cur;
  const disp = (f, v) => (derive === f ? (v > 0 ? centsToInput(v) : '') : null);

  const swap = () => { setFrom(to); setTo(from); setRateTxt(null); setResultTxt(''); setOrder((o) => o.filter((x) => x === 'amount')); setStepV(loadStep(from)); };
  const pickFrom = (c) => { setFrom(c); setRateTxt(null); setOrder((o) => o.filter((x) => x !== 'rate')); };
  const pickTo = (c) => { setTo(c); setRateTxt(null); setOrder((o) => o.filter((x) => x !== 'rate')); setStepV(loadStep(c)); };
  const setStep = (v) => { setStepV(v); saveStep(to, v); };
  const list = exchangesList().filter((x) => !contactId || x.contactId === contactId).slice(0, 100);

  const save = async () => {
    if (saving || !ready) return;
    // حماية من الخطأ: سعر يختلف كثيرًا عن آخر سعر، أو مكتوب معكوسًا
    if (ref && derive !== 'rate') {
      const chk = rateCheck(finalRate, ref);
      if (!chk.ok) {
        // السعر المعكوس مقرّبًا بعدد منازل السعر المرجعي
        const dec = Math.max(2, (ref.split('.')[1] || '').length);
        const inv = chk.inverted ? String(Number(Number(chk.invRate).toFixed(dec))) : '';
        const invSame = chk.inverted && inv === ref;
        const v = await actionSheet(t('هل تقصد {r}؟', { r: chk.inverted ? inv : ref }), [
          chk.inverted && !invSame && { value: 'inv', label: t('استخدم {r}', { r: inv }), sub: t('يبدو أنك كتبت السعر معكوسًا'), icon: 'refresh' },
          { value: 'ref', label: t('استخدم {r}', { r: ref }), sub: invSame ? t('يبدو أنك كتبت السعر معكوسًا') : t('آخر سعر محفوظ لهاتين العملتين'), icon: 'check' },
          { value: 'keep', label: t('متابعة بسعر {r}', { r: finalRate }), sub: t('يختلف عن آخر سعر بنسبة {p}%', { p: chk.diff }), icon: 'warn' },
        ]);
        if (!v) return;
        if (v === 'inv' || v === 'ref') { setRateTxt(v === 'inv' ? inv : ref); mark('rate'); return; }
      }
    }
    const lines = [
      `${t('تدفع')}: ${fmt(amount)} ${curShort(from)}`,
      `${t('سعر الصرف')}: 1 ${curName(base)} = ${finalRate} ${curName(quote)}`,
      sol.fee ? `${t('العمولة والتقريب')}: ${sol.fee > 0 ? '+' : '−'}${fmt(Math.abs(sol.fee))} ${curShort(to)}` : '',
      `${t('تستلم')}: ${fmt(result)} ${curShort(to)}`,
      pnl != null ? `${pnl >= 0 ? t('ربح متوقع') : t('خسارة متوقعة')}: ${fmt(Math.abs(pnl))} ${curShort(national)}` : '',
      short ? t('تنبيه: رصيدك من {c} حسب عمليات الصرف {q} فقط', { c: curName(from), q: fmt(held.qty) }) : '',
    ].filter(Boolean);
    const ok = await confirmDialog({ title: t('تأكيد تحويل العملة'), message: lines.join('\n'), ok: t('حفظ') });
    if (!ok) return;
    setSaving(true);
    try {
      const x = await addExchange({ id: formId, from, to, amount, rate: finalRate, result, fee, step: useStep, note, contactId, occurredAt: when ? localInputToISO(when) : undefined, updateRate: derive === 'rate' ? false : (changed ? upd : false) });
      toast(t('حُفظ قيد الصرف رقم {ref}', { ref: x.ref }));
      setAmountTxt(''); setResultTxt(''); setNote(''); setWhen(null); setRateTxt(null); setOrder([]);
    } catch (e) { toastError(e); }
    setSaving(false);
  };

  const calcTag = (f) => derive === f && html`<span class="badge info" style="margin-inline-start:6px">${t('محسوب')}</span>`;
  return html`<${Header} title=${t('تحويل عملة (صرف)')} sub=${contact ? contact.name : ''} />
    <div class="scroll"><div class="page">
      <div class="card">
        <div class="row" style="align-items:flex-end;gap:8px">
          <div class="grow"><${Field} label=${t('تدفع')} hint=${t('يخرج من صندوقك')}><${CurSelect} value=${from} exclude=${to} onChange=${pickFrom} /></${Field}></div>
          <button class="iconbtn" style="margin-bottom:28px" aria-label=${t('تبديل')} onClick=${swap}><${Icon} name="exchange" /></button>
          <div class="grow"><${Field} label=${t('تستلم')} hint=${t('يدخل صندوقك')}><${CurSelect} value=${to} exclude=${from} onChange=${pickTo} /></${Field}></div>
        </div>

        <div class=${`amount-box mt8 ${derive === 'amount' ? 'derived' : ''}`}>
          <div class="flabel center">${t('المبلغ الذي تدفعه')} (${curName(from)})${calcTag('amount')}</div>
          <${AmountInput} value=${disp('amount', amount) ?? amountTxt} onInput=${(v) => { setAmountTxt(v); mark('amount'); }} onEnter=${save} />
        </div>
        ${short && html`<div class="note warn mt8"><${Icon} name="warn" size=${18} /><span class="grow">${t('رصيدك من {c} حسب عمليات الصرف {q} فقط', { c: curName(from), q: fmt(held.qty) })}</span><button class="link" onClick=${() => openSheet(OpeningSheet, { cur: from })}>${t('رصيد افتتاحي')}</button></div>`}

        <div class="field mt12">
          <label>${t('سعر الصرف')}${calcTag('rate')}</label>
          <div class=${`row ${derive === 'rate' ? 'derived' : ''}`}><span class="small muted" style="white-space:nowrap">1 ${curName(base)} =</span>
            <input class="input ltr" inputmode="decimal" placeholder="0" value=${derive === 'rate' ? (sol.rate || '') : (rate || '')} onInput=${(e) => { setRateTxt(e.target.value); mark('rate'); }} />
            <span class="small muted" style="white-space:nowrap">${curName(quote)}</span></div>
          ${rateErr ? html`<div class="err">${t(rateErr)}</div>` : html`<div class="hint">${cur ? t('السعر الحالي {r} · آخر تحديث {d}', { r: cur, d: curAt ? fmtRelative(curAt) : '—' }) : t('لا يوجد سعر حالي محفوظ لهذه العملتين')}</div>`}
          ${hist.length > 0 && html`<div class="chips mt8">${hist.map((h) => html`<button class=${`chip ${finalRate === h.rate ? 'on' : ''}`} onClick=${() => { setRateTxt(h.rate); mark('rate'); }}><span class="num">${h.rate}</span><span class="n">${fmtDate(h.at)}</span></button>`)}</div>`}
        </div>

        <div class=${`amount-box mt12 ${derive === 'result' ? 'derived' : ''}`}>
          <div class="flabel center">${t('المبلغ الذي تستلمه')} (${curName(to)})${calcTag('result')}</div>
          <${AmountInput} value=${disp('result', result) ?? resultTxt} onInput=${(v) => { setResultTxt(v); mark('result'); }} onEnter=${save} />
        </div>
        <div class="tiny muted center mt4">${t('اكتب أي قيمتين من الثلاث، ويُحسب الثالث تلقائيًا')}</div>
        ${sol.error && html`<div class="err center mt8">${t(sol.error)}</div>`}

        <button class="link mt12" onClick=${() => setShowExtra(!showExtra)}><${Icon} name=${showExtra ? 'chevD' : 'chevL'} size=${16} />${t('العمولة والتقريب')}${(fee || step) ? ' •' : ''}</button>
        ${showExtra && html`<div class="subcard mt8">
          <div class="flabel mb8">${t('العمولة (لصالحك، تُضاف إلى ما تستلمه)')}</div>
          <${Seg} small value=${feeMode} onChange=${(v) => { setFeeMode(v); setFeeTxt(''); }} options=${[{ v: 'none', l: t('بدون') }, { v: 'pct', l: t('نسبة %') }, { v: 'fixed', l: t('مبلغ ثابت') }]} />
          ${feeMode !== 'none' && html`<div class="row mt8"><input class="input ltr" inputmode="decimal" placeholder="0" value=${feeTxt} onInput=${(e) => setFeeTxt(e.target.value)} /><span class="small muted" style="white-space:nowrap">${feeMode === 'pct' ? '%' : curShort(to)}</span></div>`}
          ${feeErr && html`<div class="err">${t(feeErr)}</div>`}
          <div class="flabel mt12 mb8">${t('تقريب الناتج')}</div>
          <select class="select" value=${step} onChange=${(e) => setStep(Number(e.target.value))}>
            ${ROUND_STEPS.map((st) => html`<option value=${st}>${st ? t('لأقرب {s}', { s: STEP_LABEL(st) }) : t('بدون تقريب')}</option>`)}
          </select>
        </div>`}

        ${ready && html`<div class="preview mt12">
          ${sol.fee !== 0 && html`<div class="pr small"><span>${t('بسعر الصرف')}</span><span class="num">${fmt(sol.gross)} ${curShort(to)}</span></div>
            <div class="pr small"><span>${t('العمولة والتقريب')}</span><span class="num">${sol.fee > 0 ? '+' : '−'}${fmt(Math.abs(sol.fee))}</span></div>`}
          <div class="pr"><span class="bold">${t('تستلم')}</span><b style="font-size:1.25rem"><span class="num">${fmt(result)}</span> ${curShort(to)}</b></div>
          ${pnl != null && html`<div class="pr small"><span>${pnl >= 0 ? t('ربح متوقع') : t('خسارة متوقعة')}</span><b class="num" style=${`color:var(${pnl >= 0 ? '--me' : '--danger'})`}>${fmt(Math.abs(pnl))} ${curShort(national)}</b></div>`}
        </div>`}

        ${changed && cur && html`<div class="row between mt12"><span class="small">${t('اعتماد هذا السعر سعرًا حاليًا')}</span><${Toggle} on=${upd} onChange=${setUpd} /></div>`}
        <div class="field mt12"><input class="input" placeholder=${t('ملاحظة (اختياري) — مثال: صرف من الصندوق')} value=${note} onInput=${(e) => setNote(e.target.value)} /></div>
        <${Field} label=${t('التاريخ والوقت')} hint=${when ? '' : t('الآن (تلقائي)')}><${DateInput} type="datetime-local" value=${when || isoToLocalInput()} max=${isoToLocalInput()} onInput=${(e) => setWhen(e.target.value)} /></${Field}>
        <button class="btn primary block mt12" disabled=${saving || !ready} onClick=${save}><${Icon} name="check" size=${20} />${t('حفظ قيد الصرف')}</button>
      </div>

      <${HoldingsCard} />

      <div class="sec-title"><h2>${t('سجل عمليات الصرف')}</h2></div>
      ${list.length ? html`<div class="list">${list.map((x) => { const r = book.byId[x.id]; const c = x.contactId ? S.contacts.get(x.contactId) : null; return html`<div class="item plain">
          <span class="tico exp"><${Icon} name="exchange" size=${18} /></span>
          <div class="grow"><div class="t1"><span class="num">${fmt(x.amount)}</span> ${curShort(x.from)} ← <span class="num">${fmt(x.result)}</span> ${curShort(x.to)}</div>
            <div class="t2">#${x.ref} · ${fmtDate(x.occurredAt, { time: true })} · 1 ${curShort(rateBase(x.from, x.to))} = ${x.rate} ${curShort(rateQuote(x.from, x.to))}${x.fee?.amount ? ` · ${t('عمولة')} ${fmt(x.fee.amount)}` : ''}${c ? ` · ${c.name}` : ''}${x.note ? ` · ${x.note}` : ''}</div>
            ${r && x.to === book.national && x.from !== book.national && html`<div class="tiny" style=${`color:var(${r.pnl >= 0 ? '--me' : '--danger'})`}>${r.pnl >= 0 ? t('ربح') : t('خسارة')} <b class="num">${fmt(Math.abs(r.pnl))}</b> ${curShort(book.national)}${r.unmatched ? ` · ${t('الكمية أكبر من رصيدك')}` : ''}</div>`}</div>
          <button class="iconbtn" aria-label=${t('حذف')} onClick=${async () => { if (await confirmDialog({ title: t('حذف قيد الصرف رقم {ref}؟', { ref: x.ref }), message: t('يمكنك التراجع عنه لاحقًا من «سجل العمليات».'), ok: t('حذف'), danger: true })) { try { await deleteExchange(x.id); toast(t('حُذف القيد')); } catch (e) { toastError(e); } } }}><${Icon} name="trash" size=${18} /></button>
        </div>`; })}</div>` : html`<div class="card muted center small">${t('لا توجد عمليات صرف بعد')}</div>`}
    </div></div>`;
}

/** رصيد العملات الأجنبية بمتوسط تكلفتها، وأرباح الصرف هذا الشهر */
function HoldingsCard() {
  const book = fxBook();
  const nat = book.national;
  const now = new Date();
  const m = fxProfit(new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), null);
  const all = fxProfit(null, null);
  const hs = Object.entries(book.holdings);
  if (!all.count && !hs.length) return html`<div class="card mt12 row" style="gap:10px"><span class="tico debt_me"><${Icon} name="coins" size=${20} /></span><div class="grow small muted">${t('بعد أول عملية صرف يظهر هنا رصيد كل عملة ومتوسط تكلفتها وأرباح الصرف.')}</div><button class="btn sm outline" onClick=${() => openSheet(OpeningSheet, {})}>${t('رصيد افتتاحي')}</button></div>`;
  return html`<div class="card mt12">
    <div class="row between wrap gap6"><div class="bold">${t('رصيد العملات وأرباح الصرف')}</div><button class="link" onClick=${() => openSheet(OpeningSheet, {})}>${t('رصيد افتتاحي')}</button></div>
    <div class="row between mt8"><span class="small">${t('أرباح الصرف هذا الشهر')}</span><b class="num" style=${`color:var(${m.pnl >= 0 ? '--me' : '--danger'})`}>${m.pnl < 0 ? '−' : ''}${fmt(Math.abs(m.pnl))} ${curShort(nat)}</b></div>
    <div class="row between mt4"><span class="small muted">${t('كل الأرباح')}</span><span class="num small">${all.pnl < 0 ? '−' : ''}${fmt(Math.abs(all.pnl))} ${curShort(nat)}</span></div>
    ${hs.map(([c, h]) => html`<div class="row between mt8" style="border-top:1px solid var(--line);padding-top:8px">
      <span class="small"><span class="cdot" style=${`background:${curColor(c)}`}></span> ${curName(c)}</span>
      <span style="display:flex;flex-direction:column;align-items:flex-end;gap:2px"><b class="num">${fmt(h.qty)} ${curShort(c)}</b><span class="tiny muted">${t('متوسط التكلفة')}: 1 ${curShort(rateBase(c, nat))} = ${avgRate(h, c, nat) || '—'} ${curShort(rateQuote(c, nat))}</span></span>
    </div>`)}
  </div>`;
}

function OpeningSheet({ close, cur: c0 }) {
  const nat = activeCurrencies()[0];
  const foreign = [...activeCurrencies(), ...CATALOG.map((c) => c.code)].filter((c, i, a) => c !== nat && a.indexOf(c) === i);
  const [cur, setCur] = useState(c0 && c0 !== nat ? c0 : foreign[0]);
  const op = fxOpening()[cur] || {};
  const [qty, setQty] = useState(op.qty ? centsToInput(op.qty) : '');
  const [rate, setRate] = useState(op.rate || currentRate(cur, nat) || '');
  const pick = (c) => { setCur(c); const o = fxOpening()[c] || {}; setQty(o.qty ? centsToInput(o.qty) : ''); setRate(o.rate || currentRate(c, nat) || ''); };
  const save = async () => {
    const q = qty ? parseAmount(qty) : { ok: true, cents: 0 };
    if (!q.ok) { toast(t(q.error), 'err'); return; }
    try { await setFxOpening(cur, q.cents, rate); toast(t('حُفظ الرصيد الافتتاحي')); close(); } catch (e) { toastError(e); }
  };
  return html`<${SheetHead} title=${t('الرصيد الافتتاحي للعملات')} close=${close} />
    <div class="sh-body">
      <div class="tiny muted mb8">${t('كمية العملة الموجودة لديك قبل أول عملية صرف، ومتوسط سعر شرائها. يُستخدم فقط لحساب أرباح الصرف.')}</div>
      <${Field} label=${t('العملة')}><select class="select" value=${cur} onChange=${(e) => pick(e.target.value)}>${foreign.map((c) => html`<option value=${c}>${curName(c)} — ${CUR[c].short}</option>`)}</select></${Field}>
      <div class="amount-box"><div class="flabel center">${t('الكمية')} (${curName(cur)})</div><${AmountInput} value=${qty} onInput=${setQty} /></div>
      <${Field} label=${t('متوسط سعر الشراء')}><div class="row"><span class="small muted" style="white-space:nowrap">1 ${curName(rateBase(cur, nat))} =</span><input class="input ltr" inputmode="decimal" value=${rate} onInput=${(e) => setRate(e.target.value)} /><span class="small muted" style="white-space:nowrap">${curName(rateQuote(cur, nat))}</span></div></${Field}>
    </div>
    <div class="sh-foot"><button class="btn primary block" onClick=${save}>${t('حفظ')}</button></div>`;
}

// ======================= أسعار الصرف الحالية =======================
export function RatesCard() {
  useStore();
  const act = activeCurrencies();
  const [from, setFrom] = useState(act[1] || 'USD');
  const [to, setTo] = useState(act[0] === (act[1] || 'USD') ? 'SAR' : act[0]);
  const [val, setVal] = useState(null);
  const cur = currentRate(from, to);
  const v = val != null ? val : cur;
  const base = rateBase(from, to);
  const quote = rateQuote(from, to);
  const saved = Object.entries(S.kv.rates || {});
  const save = async () => { try { await setRate(from, to, v); setVal(null); toast(t('حُفظ السعر الحالي')); } catch (e) { toastError(e); } };
  return html`<div class="card mt12">
    <div class="bold">${t('أسعار الصرف الحالية')}</div>
    <div class="tiny muted mb8">${t('تُستخدم تلقائيًا عند الدفع بعملة مختلفة وعند تحويل العملة، ويمكن تعديلها لكل عملية.')}</div>
    <div class="row gap6"><div class="grow"><${CurSelect} value=${from} exclude=${to} onChange=${(c) => { setFrom(c); setVal(null); }} /></div><div class="grow"><${CurSelect} value=${to} exclude=${from} onChange=${(c) => { setTo(c); setVal(null); }} /></div></div>
    <div class="row mt8"><span class="small muted" style="white-space:nowrap">1 ${curName(base)} =</span><input class="input ltr" inputmode="decimal" placeholder="0" value=${v} onInput=${(e) => setVal(e.target.value)} /><span class="small muted" style="white-space:nowrap">${curName(quote)}</span></div>
    <button class="btn primary block mt12" onClick=${save}>${t('حفظ السعر')}</button>
    ${saved.length > 0 && html`<div class="mt12">${saved.map(([k, r]) => { const [a, b] = k.split('-'); return html`<div class="row between small" style="padding:4px 0;border-top:1px solid var(--line)"><span>1 ${curName(a)}</span><b class="num">${r} ${curShort(b)}</b></div>`; })}</div>`}
  </div>`;
}

// ======================= سجل العمليات والتراجع =======================
const KIND_TEXT = {
  'tx.create': 'إضافة حركة', 'tx.edit': 'تعديل حركة', 'tx.void': 'إلغاء حركة', 'tx.delete': 'حذف حركة', 'tx.restore': 'استرجاع حركة', 'tx.correct': 'تصحيح حركة',
  'account.settle': 'خصم / تسوية', 'contact.create': 'إضافة شخص', 'contact.edit': 'تعديل بيانات شخص', 'contact.archive': 'أرشفة شخص', 'contact.unarchive': 'إلغاء أرشفة شخص', 'contact.delete': 'حذف شخص',
  'expense.create': 'إضافة مصروف', 'expense.void': 'إلغاء مصروف', 'expense.correct': 'تصحيح مصروف', 'category.create': 'إضافة تصنيف', 'category.edit': 'تعديل تصنيف', 'category.archive': 'أرشفة تصنيف',
  'exchange.create': 'تحويل عملة', 'exchange.delete': 'حذف قيد صرف', 'rate.set': 'تعديل سعر الصرف', 'currencies': 'تغيير العملات', 'business.edit': 'تعديل بيانات المحل',
  'attachment.add': 'إضافة مرفق', 'attachment.unlink': 'إلغاء ربط مرفق', 'budget.edit': 'تعديل ميزانية المصاريف',
  'fx.opening': 'الرصيد الافتتاحي للعملات', 'member.create': 'إضافة شخص للمصاريف', 'member.edit': 'تعديل شخص في المصاريف', 'member.archive': 'أرشفة شخص في المصاريف',
  'member.settle': 'تسوية في المصاريف المشتركة', 'member.settle.void': 'إلغاء تسوية', 'import': 'استيراد من ملف',
  'shared.names': 'تعديل أسماء الشهر', 'shared.edit': 'إعدادات تقسيم المصاريف', 'shared.pay': 'دفعة من شخص للمصاريف', 'shared.pay.edit': 'تعديل دفعة', 'shared.pay.void': 'حذف دفعة', 'shared.lock': 'إقفال شهر', 'shared.unlock': 'فتح شهر',
  'cash.start': 'بدء الصندوق', 'cash.low': 'حد تنبيه الصندوق', 'cash.in': 'إيداع في الصندوق', 'cash.out': 'سحب من الصندوق', 'cash.adjust': 'تسوية جرد', 'cash.void': 'إلغاء عملية صندوق',
};
const KIND_ICON = { cash: 'wallet', fx: 'coins', member: 'people', shared: 'people', import: 'upload', tx: 'list', account: 'scale', contact: 'user', expense: 'receipt', category: 'tag', exchange: 'exchange', rate: 'coins', currencies: 'coins', business: 'store', attachment: 'clip', budget: 'piggy' };

function undoDetail(r) {
  const parts = [];
  if (r.ref) parts.push(`#${r.ref}`);
  if (r.type) parts.push(typeLabel({ type: r.type, settleKind: r.settleKind }));
  if (r.name) parts.push(/^(expense|category)/.test(r.kind) ? t(r.name) : r.name); // أسماء التصنيفات الجاهزة تُترجم
  if (r.amount && r.currency) parts.push(`${fmt(r.amount)} ${curShort(r.currency)}${r.to && r.result ? ` ← ${fmt(r.result)} ${curShort(r.to)}` : ''}`);
  if (r.amounts) parts.push(Object.entries(r.amounts).map(([c, v]) => `${fmt(v)} ${curShort(c)}`).join(' + '));
  if (r.rate) parts.push(r.rate);
  if (r.list) parts.push(r.list.map((c) => curShort(c)).join(' + '));
  return parts.join(' · ');
}

export function UndoBody() {
  useStore();
  const [busy, setBusy] = useState(null);
  if (!isOwner()) return html`<${NotAllowed} />`;
  const list = undoList();
  const firstOpen = list.find((r) => !r.undoneAt);
  const run = async (r) => {
    const ok = await confirmDialog({ title: t('التراجع عن «{x}»؟', { x: t(KIND_TEXT[r.kind] || r.kind) }), message: `${undoDetail(r)}\n${t('ستعود البيانات كما كانت قبل هذه العملية مباشرة، ويُسجَّل التراجع في سجل التعديلات.')}`, ok: t('تراجع') });
    if (!ok) return;
    setBusy(r.id);
    try { await undoOperation(r.id); toast(t('تم التراجع')); } catch (e) { toastError(e); }
    setBusy(null);
  };
  return html`
      <div class="note info"><${Icon} name="info" size=${18} /><span class="grow">${t('آخر {n} عملية على الدفتر. يمكنك التراجع عن أي عملية ما لم تتغيّر بياناتها بعدها؛ ابدأ بالأحدث عند الشك.', { n: UNDO_MAX })}</span></div>
      ${list.length ? html`<div class="list mt12">${list.map((r) => html`<div class=${`item plain ${r.undoneAt ? 'void' : ''}`}>
          <span class=${`tico ${r.undoneAt ? 'exp' : 'debt_me'}`}><${Icon} name=${KIND_ICON[String(r.kind).split('.')[0]] || 'list'} size=${18} /></span>
          <div class="grow"><div class="t1">${t(KIND_TEXT[r.kind] || r.kind)}</div><div class="t2 wrapname">${undoDetail(r)}</div>
            <div class="tiny faint">${fmtRelative(r.at)}${r.undoneAt ? ` · ${t('تم التراجع')} ${fmtRelative(r.undoneAt)}` : ''}</div></div>
          ${!r.undoneAt && html`<button class=${`btn sm ${r === firstOpen ? 'primary' : 'outline'}`} disabled=${!!busy} onClick=${() => run(r)}><${Icon} name="undoOp" size=${16} />${busy === r.id ? '…' : t('تراجع')}</button>`}
        </div>`)}</div>` : html`<${Empty} icon="undoOp" title=${t('لا توجد عمليات بعد')} text=${t('كل عملية تسجّلها من الآن تظهر هنا ويمكن التراجع عنها.')} />`}
`;
}
