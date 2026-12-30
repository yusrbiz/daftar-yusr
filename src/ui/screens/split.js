// المصاريف المشتركة: أكثر من شخص في دفتر المصاريف، تقسيم المصروف، والحصص والأرصدة والتسويات
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, members, memberSettles, splitBalances, saveMember, archiveMember, addMemberSettle, voidMemberSettle, memberName, business, sharedCfg } from '../../data/store.js';
import { useStore, Header, Field, Seg, Empty, Avatar, curShort, curName, CurrencySeg, AmountInput, expTitle } from '../components.js';
import { go, back, toast, toastError, confirmDialog, actionSheet, openSheet, SheetHead } from '../nav.js';
import { ME, computeShares, settleSuggestions } from '../../core/split.js';
import { fmt, parseAmount, centsToInput, activeCurrencies, primaryCurrency, toLatinDigits } from '../../core/money.js';
import { fmtDate, fmtRelative } from '../../core/util.js';
import { openWaText } from './statement.js';

/** اسم الشخص: صاحب الدفتر باسمه إن كتبه، وإلا «أنا» */
export const mName = (id) => (id === ME ? sharedCfg().meName || t('أنا') : memberName(id));
/** هل يُخاطَب بصيغة «عليك/لك»؟ (صاحب الدفتر ما دام لم يكتب اسمه) */
export const isMe = (id) => id === ME && !sharedCfg().meName;

/** نسبة حتى 100 بمنزلتين إلى نقاط أساس */
function parsePercent(text) {
  const s = toLatinDigits(text).replace(/[٫,،]/g, '.').replace(/[%٪\s]/g, '');
  if (!s) return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, f = ''] = s.split('.');
  const v = Number(i) * 100 + Number((f + '00').slice(0, 2));
  return v > 10000 ? NaN : v;
}

export function emptySplit() {
  const all = [ME, ...members().map((m) => m.id)];
  return { on: false, payer: ME, mode: 'equal', sel: all, vals: {} };
}

/** تحويل حالة المحرر إلى مدخل التخزين */
export function splitInput(sp) {
  if (!sp || !sp.on) return null;
  const parts = sp.sel.map((m) => ({ m, value: sp.mode === 'amount' ? (parseAmount(sp.vals[m] || '').ok ? parseAmount(sp.vals[m]).cents : 0) : sp.mode === 'percent' ? parsePercent(sp.vals[m]) : undefined }));
  return { payer: sp.payer, mode: sp.mode, parts };
}

export function splitFromExpense(e) {
  if (!e?.split) return null;
  const vals = {};
  for (const v of e.split.values || []) vals[v.m] = e.split.mode === 'amount' ? centsToInput(v.value) : (v.value / 100).toString();
  return { on: true, payer: e.split.payer, mode: e.split.mode, sel: e.split.shares.map((x) => x.m), vals };
}

/** محرر التقسيم داخل نموذج المصروف */
export function SplitEditor({ amount, currency, value, onChange }) {
  useStore();
  const sp = value;
  const set = (patch) => onChange({ ...sp, ...patch });
  const ms = members();
  const ids = [ME, ...ms.map((m) => m.id)];
  if (!sp.on) {
    return html`<button class="btn outline block mt12" onClick=${() => set({ on: true, sel: sp.sel.length ? sp.sel : ids })}><${Icon} name="people" size=${18} />${t('تقسيم المصروف مع آخرين')}</button>`;
  }
  const addMember = async () => { const m = await openMemberForm({}); if (m) onChange({ ...sp, sel: [...sp.sel, m.id] }); };
  const toggle = (id) => set({ sel: sp.sel.includes(id) ? sp.sel.filter((x) => x !== id) : [...sp.sel, id] });
  const inp = splitInput(sp);
  const r = amount > 0 && sp.sel.length ? computeShares(amount, sp.mode, inp.parts) : null;
  const shareOf = (id) => r?.ok ? r.shares.find((x) => x.m === id)?.share : null;
  return html`<div class="subcard mt12">
    <div class="row between"><b>${t('تقسيم المصروف')}</b><button class="link" onClick=${() => set({ on: false })}>${t('إلغاء التقسيم')}</button></div>
    <div class="flabel mt12 mb8">${t('من دفع المبلغ؟')}</div>
    <div class="row wrap gap6">${ids.map((id) => html`<button class=${`chip ${sp.payer === id ? 'on' : ''}`} onClick=${() => set({ payer: id })}>${mName(id)}</button>`)}</div>
    <div class="flabel mt12 mb8">${t('بين من يُقسَّم؟')}</div>
    <div class="row wrap gap6">
      ${ids.map((id) => html`<button class=${`chip ${sp.sel.includes(id) ? 'on' : ''}`} onClick=${() => toggle(id)}>${sp.sel.includes(id) && html`<${Icon} name="check" size=${14} />`}${mName(id)}</button>`)}
      <button class="chip" onClick=${addMember}><${Icon} name="userPlus" size=${14} />${t('شخص جديد')}</button>
    </div>
    <div class="mt12"><${Seg} small value=${sp.mode} onChange=${(v) => set({ mode: v, vals: {} })} options=${[{ v: 'equal', l: t('بالتساوي') }, { v: 'amount', l: t('مبالغ') }, { v: 'percent', l: t('نسب') }]} /></div>
    <div class="mt8">${sp.sel.map((id) => html`<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line);gap:8px">
      <span class="small grow">${mName(id)}</span>
      ${sp.mode === 'equal' ? '' : html`<input class="input ltr" style="width:110px;height:40px" inputmode="decimal" placeholder=${sp.mode === 'percent' ? '%' : '0'} value=${sp.vals[id] || ''} onInput=${(e) => set({ vals: { ...sp.vals, [id]: e.target.value } })} />`}
      <span class="num small bold" style="min-width:90px;text-align:end">${shareOf(id) != null ? `${fmt(shareOf(id))} ${curShort(currency)}` : '—'}</span>
    </div>`)}</div>
    ${r && !r.ok && html`<div class="err mt8">${t(r.error)}${r.diff ? ` (${sp.mode === 'percent' ? `${r.diff / 100}%` : `${fmt(Math.abs(r.diff))} ${curShort(currency)}`})` : ''}</div>`}
  </div>`;
}

/** تفاصيل التقسيم في شاشة المصروف */
export function SplitDetail({ e }) {
  if (!e.split) return null;
  return html`<div class="card mt12" style="padding:4px 16px">
    <div class="kv"><span class="k">${t('دفع المبلغ')}</span><span class="v bold">${mName(e.split.payer)}</span></div>
    ${e.split.shares.map((x) => html`<div class="kv"><span class="k">${t('حصة {name}', { name: mName(x.m) })}</span><span class="v num">${fmt(x.share)} ${curShort(e.currency)}</span></div>`)}
  </div>`;
}

function netText(net, cur, id) {
  if (!net) return html`<span class="tiny muted">${t('مسوّى')}</span>`;
  const me = id === ME;
  return net > 0
    ? html`<span class="amt" style="color:var(--me)"><span class="num">${fmt(net)}</span> ${curShort(cur)}<span class="tiny" style="display:block">${me ? t('مستحق لك') : t('مستحق له')}</span></span>`
    : html`<span class="amt" style="color:var(--on)"><span class="num">${fmt(-net)}</span> ${curShort(cur)}<span class="tiny" style="display:block">${me ? t('متبقٍ عليك') : t('متبقٍ عليه')}</span></span>`;
}

/** «أحمد يدفع لك» بدل «أحمد يدفع إلى أنا» */
function payText(from, to, past) {
  if (to === ME) return t(past ? '{a} دفع لك' : '{a} يدفع لك', { a: mName(from) });
  if (from === ME) return t(past ? 'دفعت إلى {b}' : 'تدفع إلى {b}', { b: mName(to) });
  return t(past ? '{a} دفع إلى {b}' : '{a} يدفع إلى {b}', { a: mName(from), b: mName(to) });
}

/** بطاقة مختصرة في شاشة المصاريف */
export function SharedCard() {
  useStore();
  const ms = members();
  if (!ms.length) {
    return html`<button class="card mt12 row" style="gap:10px;width:100%;text-align:start" onClick=${() => go('members')}>
      <span class="tico paid"><${Icon} name="people" size=${20} /></span>
      <span class="grow"><b class="small">${t('مصاريف مشتركة')}</b><div class="tiny muted">${t('أضف شركاءك أو أصدقاءك وقسّم المصاريف بينكم')}</div></span><${Icon} name="chevL" size=${18} /></button>`;
  }
  const B = splitBalances();
  const rows = [];
  for (const id of [ME, ...ms.map((m) => m.id)]) for (const [c, r] of Object.entries(B[id] || {})) if (r.net) rows.push({ id, c, net: r.net });
  return html`<div class="card mt12">
    <div class="row between"><b>${t('التقسيم السابق')}</b><button class="link" onClick=${() => go('members')}>${t('التفاصيل')}</button></div>
    ${rows.length ? rows.slice(0, 5).map((x) => html`<div class="row between mt8"><span class="small">${mName(x.id)}</span>${netText(x.net, x.c, x.id)}</div>`) : html`<div class="tiny muted mt8">${t('كل الحسابات مسوّاة')}</div>`}
  </div>`;
}

/** شاشة الأشخاص والأرصدة والتسويات */
export function MembersScreen() {
  useStore();
  const ms = members();
  const B = splitBalances();
  const curs = [...new Set([...activeCurrencies(), ...Object.values(B).flatMap((x) => Object.keys(x))])].filter((c) => Object.values(B).some((x) => x[c]));
  const settles = memberSettles().slice(0, 30);
  return html`<${Header} title=${t('المصاريف المشتركة')} actions=${html`<button class="iconbtn soft" aria-label=${t('إضافة شخص')} onClick=${() => openMemberForm({})}><${Icon} name="userPlus" /></button>`} />
    <div class="scroll"><div class="page">
      ${!ms.length ? html`<${Empty} icon="people" title=${t('لا يوجد أشخاص بعد')} text=${t('أضف من يشاركك المصاريف، ثم اختر «تقسيم المصروف» عند إضافة أي مصروف.')}>
          <button class="btn primary" onClick=${() => openMemberForm({})}><${Icon} name="userPlus" size=${20} />${t('إضافة شخص')}</button></${Empty}>` : html`
        ${curs.map((c) => { const sug = settleSuggestions(B, c); return html`
          <div class="sec-title"><h2>${t('الأرصدة')}${curs.length > 1 ? ` · ${curName(c)}` : ''}</h2></div>
          <div class="list">${[ME, ...ms.map((m) => m.id)].map((id) => { const r = B[id]?.[c] || { paid: 0, share: 0, net: 0, sent: 0, received: 0 }; return html`<button class="item" onClick=${() => id !== ME && go('member', { id })}>
            <${Avatar} name=${mName(id)} size=${38} />
            <div class="grow"><div class="t1">${mName(id)}</div><div class="t2">${id === ME ? t('حصتك') : t('حصته')} ${fmt(r.share)} · ${id === ME ? t('دفعت') : t('دفع')} ${fmt(r.paid)}${r.sent || r.received ? ` · ${t('تسويات')} ${fmt(r.sent - r.received)}` : ''}</div></div>
            <div class="end">${netText(r.net, c, id)}</div></button>`; })}</div>
          ${sug.length > 0 && html`<div class="card mt12"><div class="bold small mb8">${t('اقتراح التسوية')}</div>
            ${sug.map((s) => html`<div class="row between" style="padding:6px 0;gap:8px"><span class="small grow">${payText(s.from, s.to)} <b class="num">${fmt(s.amount)} ${curShort(c)}</b></span>
              <button class="btn sm outline" onClick=${() => openSettleSheet(s)}>${t('تسوية')}</button></div>`)}</div>`}`; })}
        ${!curs.length && html`<div class="card muted center small mt12">${t('لا توجد مصاريف مقسّمة بعد. عند إضافة مصروف اختر «تقسيم المصروف مع آخرين».')}</div>`}
        <button class="btn outline block mt12" onClick=${() => openSettleSheet({})}><${Icon} name="handCoins" size=${18} />${t('تسجيل تسوية')}</button>
        ${settles.length > 0 && html`<div class="sec-title"><h2>${t('التسويات')}</h2></div>
          <div class="list">${settles.map((s) => html`<div class=${`item plain ${s.status === 'void' ? 'void' : ''}`}>
            <span class="tico received"><${Icon} name="handCoins" size=${18} /></span>
            <div class="grow"><div class="t1">${payText(s.from, s.to, true)}</div><div class="t2">${fmtDate(s.occurredAt)}${s.note ? ` · ${s.note}` : ''}</div></div>
            <div class="end"><b class="num">${fmt(s.amount)} ${curShort(s.currency)}</b>${s.status !== 'void' && html`<button class="link tiny" onClick=${async () => { if (await confirmDialog({ title: t('إلغاء هذه التسوية؟'), ok: t('إلغاء التسوية'), danger: true })) { try { await voidMemberSettle(s.id); toast(t('أُلغيت التسوية')); } catch (e) { toastError(e); } } }}>${t('إلغاء')}</button>`}</div>
          </div>`)}</div>`}`}
    </div></div>`;
}

/** شاشة شخص في المصاريف المشتركة */
export function MemberScreen({ id }) {
  useStore();
  const m = members({ all: true }).find((x) => x.id === id);
  if (!m) return html`<${Header} title=${t('غير موجود')} /><${Empty} title=${t('هذا الشخص غير موجود')} />`;
  const B = splitBalances()[id] || {};
  const list = [...S.expenses.values()].filter((e) => e.status === 'active' && e.split && (e.split.payer === id || e.split.shares.some((x) => x.m === id))).sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
  const curs = Object.keys(B);
  const wa = () => {
    const b = business() || {};
    const lines = curs.map((c) => { const r = B[c]; return `${curName(c)}: ${t('حصتك')} ${fmt(r.share)} · ${t('دفعت')} ${fmt(r.paid + r.sent)}${r.received ? ` · ${t('استلمت')} ${fmt(r.received)}` : ''} · ${r.net < 0 ? t('المتبقي عليك') : r.net > 0 ? t('المستحق لك') : t('مسوّى')} ${r.net ? `${fmt(Math.abs(r.net))} ${curShort(c)}` : ''}`; });
    openWaText({ name: m.name, phone: m.phone }, `${t('مرحبًا {name}', { name: m.name })}\n${t('ملخص المصاريف المشتركة')}${b.name ? ` — ${b.name}` : ''}:\n${lines.join('\n')}`);
  };
  const menu = async () => {
    const v = await actionSheet(m.name, [{ value: 'edit', label: t('تعديل'), icon: 'edit' }, { value: 'arch', label: m.archived ? t('إلغاء الأرشفة') : t('أرشفة'), icon: 'archive' }]);
    try {
      if (v === 'edit') await openMemberForm({ member: m });
      if (v === 'arch') { await archiveMember(id, !m.archived); toast(m.archived ? t('أُعيد إلى القائمة') : t('تمت الأرشفة')); if (!m.archived) back(); }
    } catch (e) { toastError(e); }
  };
  return html`<${Header} title=${m.name} sub=${m.phone || ''} actions=${html`<button class="iconbtn" aria-label=${t('خيارات')} onClick=${menu}><${Icon} name="dots" /></button>`} />
    <div class="scroll"><div class="page">
      ${curs.length ? curs.map((c) => { const r = B[c]; return html`<div class="card mt12">
        ${curs.length > 1 && html`<div class="small bold mb8">${curName(c)}</div>`}
        <div class="row between"><span class="small">${t('إجمالي حصته')}</span><b class="num">${fmt(r.share)} ${curShort(c)}</b></div>
        <div class="row between mt8"><span class="small">${t('ما دفعه')}</span><b class="num">${fmt(r.paid)} ${curShort(c)}</b></div>
        ${(r.sent || r.received) && html`<div class="row between mt8"><span class="small">${t('التسويات')}</span><b class="num">${r.sent - r.received < 0 ? '−' : ''}${fmt(Math.abs(r.sent - r.received))} ${curShort(c)}</b></div>`}
        <div class="row between mt12" style="border-top:1px solid var(--line);padding-top:10px"><span class="bold">${r.net < 0 ? t('المتبقي عليه') : r.net > 0 ? t('المستحق له') : t('الرصيد')}</span>${netText(r.net, c)}</div>
      </div>`; }) : html`<div class="card muted center small">${t('لم يشارك في أي مصروف بعد')}</div>`}
      <div class="qtiles mt12">
        <button class="qtile" onClick=${() => openSettleSheet({ from: id, to: ME, currency: curs.find((c) => B[c].net < 0) || primaryCurrency(), amount: Math.abs(B[curs.find((c) => B[c].net < 0)]?.net || 0) })}><${Icon} name="handCoins" size=${22} /><span>${t('تسوية')}</span></button>
        <button class="qtile wa" onClick=${wa}><${Icon} name="whatsapp" size=${22} /><span>${t('رسالة واتساب')}</span></button>
      </div>
      <div class="sec-title"><h2>${t('المصاريف')}</h2><span class="tiny muted">${list.length}</span></div>
      ${list.length ? html`<div class="list">${list.map((e) => { const sh = e.split.shares.find((x) => x.m === id); return html`<button class="item" onClick=${() => go('expense', { id: e.id })}>
        <span class="tico exp"><${Icon} name="receipt" size=${18} /></span>
        <div class="grow"><div class="t1">${expTitle(e)}</div><div class="t2">${fmtRelative(e.occurredAt)} · ${t('دفع')}: ${mName(e.split.payer)}</div></div>
        <div class="end"><span class="tiny muted">${t('حصته')}</span><b class="num">${fmt(sh?.share || 0)} ${curShort(e.currency)}</b></div></button>`; })}</div>` : html`<div class="card muted center small">${t('لا توجد مصاريف')}</div>`}
    </div></div>`;
}

function MemberForm({ close, member }) {
  const [name, setName] = useState(member?.name || '');
  const [phone, setPhone] = useState(member?.phone || '');
  const [err, setErr] = useState('');
  const save = async () => { try { const m = await saveMember({ id: member?.id, name, phone }); toast(t('تم الحفظ')); close(m); } catch (e) { setErr(t(e.message)); } };
  return html`<${SheetHead} title=${member ? t('تعديل') : t('إضافة شخص للمصاريف')} close=${() => close()} />
    <div class="sh-body">
      <${Field} label=${t('الاسم')}><input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder=${t('مثال: أحمد')} /></${Field}>
      <${Field} label=${t('الجوال (اختياري)')}><input class="input ltr" type="tel" value=${phone} onInput=${(e) => setPhone(e.target.value)} /></${Field}>
      ${err && html`<div class="err">${err}</div>`}
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${!name.trim()} onClick=${save}>${t('حفظ')}</button></div>`;
}
export function openMemberForm({ member } = {}) { return openSheet(MemberForm, { member }, {}); }

function SettleSheet({ close, from: f0, to: t0, amount: a0, currency: c0 }) {
  const ids = [ME, ...members().map((m) => m.id)];
  const [from, setFrom] = useState(f0 || ids[1] || ME);
  const [to, setTo] = useState(t0 || ME);
  const [cur, setCur] = useState(c0 || primaryCurrency());
  const [amount, setAmount] = useState(a0 ? centsToInput(a0) : '');
  const [note, setNote] = useState('');
  const pa = parseAmount(amount);
  const save = async () => {
    try { await addMemberSettle({ from, to, amount: pa.cents, currency: cur, note }); toast(t('سُجّلت التسوية')); close(true); } catch (e) { toastError(e); }
  };
  return html`<${SheetHead} title=${t('تسجيل تسوية')} close=${() => close()} />
    <div class="sh-body">
      <div class="flabel mb8">${t('من دفع؟')}</div>
      <div class="row wrap gap6">${ids.map((id) => html`<button class=${`chip ${from === id ? 'on' : ''}`} onClick=${() => setFrom(id)}>${mName(id)}</button>`)}</div>
      <div class="flabel mt12 mb8">${t('إلى من؟')}</div>
      <div class="row wrap gap6">${ids.filter((id) => id !== from).map((id) => html`<button class=${`chip ${to === id ? 'on' : ''}`} onClick=${() => setTo(id)}>${mName(id)}</button>`)}</div>
      <div class="amount-box mt12"><${CurrencySeg} small value=${cur} onChange=${setCur} /><${AmountInput} value=${amount} onInput=${setAmount} /></div>
      <div class="field mt12"><input class="input" placeholder=${t('ملاحظة (اختياري)')} value=${note} onInput=${(e) => setNote(e.target.value)} /></div>
    </div>
    <div class="sh-foot"><button class="btn primary block" disabled=${!pa.ok || from === to} onClick=${save}><${Icon} name="check" size=${20} />${t('حفظ التسوية')}</button></div>`;
}
export function openSettleSheet(p = {}) { return openSheet(SettleSheet, p, {}); }
