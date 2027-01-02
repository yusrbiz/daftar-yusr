import { html, useState, useEffect } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, analysis, isOwner, can, deleteTx, restoreTx, trashList, purgeTrash, TRASH_DAYS, attachmentsOf, addAttachments, unlinkAttachment, userName, auditFor, lastClosureOf } from '../../data/store.js';
import { useStore, Header, TypeIcon, typeLabel, Money, Bal, Empty, curShort, curName, rateText } from '../components.js';
import { go, back, toast, toastError, promptDialog, actionSheet, confirmDialog } from '../nav.js';
import { openEditTx } from './forms.js';
import { AttachmentGrid, AttachmentPicker } from '../attachments.js';
import { fmtDate, fmtTime } from '../../core/util.js';
import { fmt } from '../../core/money.js';
import { debtStatus, installmentsStatus, isCashType } from '../../core/ledger.js';
import { dueLabel } from './common.js';
import { actionLabel } from './audit.js';
import { canReceipt, sendReceipt, canNotice, sendDebtNotice, amountWords } from '../receipt.js';

const STATUS = { unpaid: 'غير مسدد', partial: 'مسدد جزئيًا', paid: 'مسدد بالكامل' };

export function TxScreen({ id }) {
  useStore();
  const tx = S.txs.get(id);
  const [hist, setHist] = useState([]);
  useEffect(() => { auditFor(id).then(setHist).catch(() => {}); }, [id, S.ver]);
  if (!tx) return html`<${Header} title=${t('الحركة')} /><${Empty} title=${t('الحركة غير موجودة')} />`;
  const deleted = tx.status === 'deleted';
  const c = S.contacts.get(tx.contactId);
  const owner = isOwner();
  const atts = attachmentsOf(tx.id);
  const a = analysis(tx.contactId);
  const it = a.alloc[tx.currency]?.get(tx.id);
  const isDebt = ['debt_me', 'debt_on', 'opening'].includes(tx.type);
  const voided = tx.status === 'void';
  const cl = lastClosureOf(tx.contactId, tx.currency);
  const inClosed = cl && tx.occurredAt <= cl.at;
  const canAtt = can('att.add', { createdBy: tx.createdBy }) && !voided;
  const createdDiff = Math.abs(new Date(tx.createdAt) - new Date(tx.occurredAt)) > 3 * 60 * 1000;
  const inst = isDebt && !voided && !deleted && it ? installmentsStatus(tx, it.original - it.remaining) : [];

  const menu = async () => {
    const v = await actionSheet(t('حركة رقم {ref}', { ref: tx.ref }), [
      { value: 'edit', label: t('تعديل الحركة'), sub: t('المبلغ، التاريخ، الملاحظة، النوع'), icon: 'edit' },
      { value: 'del', label: t('حذف الحركة'), sub: t('تنتقل إلى سلة المحذوفات ويمكن استرجاعها خلال 30 يومًا'), icon: 'trash', danger: true },
    ]);
    try {
      if (v === 'edit') await openEditTx(tx);
      if (v === 'del') {
        const ok = await confirmDialog({ title: t('حذف الحركة رقم {ref}؟', { ref: tx.ref }), message: t('لن تُحسب في الرصيد ولا تظهر في الكشوف. يمكنك استرجاعها من «سلة المحذوفات» خلال 30 يومًا.'), ok: t('حذف'), danger: true });
        if (!ok) return;
        await deleteTx(tx.id);
        toast(t('حُذفت الحركة'));
        back();
      }
    } catch (e) { toastError(e); }
  };

  const onAdd = async (metas) => {
    try { await addAttachments('tx', tx.id, metas); toast(t('أُضيف المرفق')); } catch (e) { toastError(e); }
  };
  const onRemove = owner ? async (att) => {
    const reason = await promptDialog({ title: t('إلغاء ربط المرفق'), message: t('يبقى الإجراء مسجلًا في سجل التعديلات.'), placeholder: t('السبب'), required: false, ok: t('إلغاء الربط') });
    if (reason === null) return;
    try { await unlinkAttachment(att.id, reason); toast(t('أُلغي ربط المرفق')); } catch (e) { toastError(e); }
  } : null;

  return html`
    <${Header} title=${t('حركة رقم {ref}', { ref: tx.ref })} actions=${owner && !voided && !deleted && html`<button class="iconbtn" aria-label=${t('خيارات')} onClick=${menu}><${Icon} name="dots" /></button>`} />
    <div class="scroll"><div class="page">
      <div class="card hero-amt">
        <div class="row" style="justify-content:center"><${TypeIcon} type=${tx.type} /><span class="bold">${typeLabel(tx)}</span></div>
        <div class="big mt8" style=${voided ? 'text-decoration:line-through;color:var(--text-3)' : ''}><span class="num">${fmt(tx.amount)}</span> <span style="font-size:1.2rem">${curShort(tx.currency)}</span></div>
        <button class="btn ghost sm mt8" onClick=${() => go('person', { id: tx.contactId })}>${c?.name || '—'}</button>
        <div class="row wrap" style="justify-content:center;gap:6px">
          ${voided && html`<span class="badge danger">${tx.correctedBy ? t('مصححة') : t('ملغاة')}</span>`}
          ${tx.correctionOf && html`<button class="badge info" onClick=${() => go('tx', { id: tx.correctionOf })}>${t('تصحيح للحركة رقم {ref}', { ref: S.txs.get(tx.correctionOf)?.ref || '' })}</button>`}
          ${inClosed && html`<span class="badge gray">${t('ضمن فترة مقفلة')}</span>`}
          ${tx.editedAt && html`<span class="badge info">${t('عُدّلت')} · ${fmtDate(tx.editedAt)}</span>`}
          ${deleted && html`<span class="badge danger">${t('في سلة المحذوفات')}</span>`}
          ${tx.closedPeriodEntry && html`<span class="badge warn">${t('سُجّلت بعد الإقفال')}</span>`}
        </div>
      </div>

      ${deleted && html`<div class="note danger mt12"><${Icon} name="trash" size=${18} /><span class="grow">${t('هذه الحركة محذوفة ولا تُحسب في الرصيد.')}
        <div class="mt8"><button class="btn sm primary" onClick=${async () => { try { await restoreTx(tx.id); toast(t('استُرجعت الحركة')); } catch (e) { toastError(e); } }}>${t('استرجاع')}</button></div></span></div>`}
      ${voided && html`<div class="note danger mt12"><${Icon} name="ban" size=${18} /><span class="grow">
        <b>${tx.correctedBy ? t('هذه الحركة مصححة') : t('هذه الحركة ملغاة')}</b><div>${t('السبب')}: ${tx.voidReason}</div>
        <div class="tiny">${t(userName(tx.voidedBy))} · ${fmtDate(tx.voidedAt, { time: true })}</div>
        ${tx.correctedBy && html`<button class="btn sm outline mt8" onClick=${() => go('tx', { id: tx.correctedBy })}>${t('فتح الحركة الصحيحة')}</button>`}
      </span></div>`}

      ${canReceipt(tx) && html`<button class="btn wa block mt12" onClick=${() => sendReceipt(tx)}><${Icon} name="whatsapp" size=${22} />${tx.type === 'received' ? t('إرسال سند قبض') : t('إرسال سند صرف')}</button>`}
      ${canNotice(tx) && html`<button class="btn wa block mt12" onClick=${() => sendDebtNotice(tx)}><${Icon} name="whatsapp" size=${22} />${t('إرسال إشعار دين')}</button>`}
      ${tx.status === 'active' && amountWords(tx.amount, tx.currency) && html`<div class="tiny muted center mt8">${amountWords(tx.amount, tx.currency)}</div>`}
      <div class="card mt12" style="padding:4px 16px">
        <div class="kv"><span class="k">${t('تاريخ العملية')}</span><span class="v">${fmtDate(tx.occurredAt, { time: true })}</span></div>
        ${createdDiff && html`<div class="kv"><span class="k">${t('وقت التسجيل')}</span><span class="v">${fmtDate(tx.createdAt, { time: true })}</span></div>`}
        ${tx.dueDate && !(tx.installments?.length > 1) && html`<div class="kv"><span class="k">${t('الاستحقاق')}</span><span class="v">${fmtDate(tx.dueDate)}</span></div>`}
        ${tx.paidNow && html`<div class="kv"><span class="k">${t('ثمن الشراء')}</span><span class="v"><${Money} cents=${tx.amount + tx.paidNow} currency=${tx.currency} /></span></div>
          <div class="kv"><span class="k">${t('دُفع نقدًا عند الشراء')}</span><span class="v"><${Money} cents=${tx.paidNow} currency=${tx.currency} /></span></div>
          <div class="kv"><span class="k">${t('الباقي على الحساب')}</span><span class="v"><${Money} cents=${tx.amount} currency=${tx.currency} /></span></div>`}
        ${isCashType(tx.type) && html`<div class="kv"><span class="k">${t('الأثر على الرصيد')}</span><span class="v">${t('لا يغيّر الرصيد، ويُحسب في السحب')}</span></div>`}
        ${tx.note && html`<div class="kv"><span class="k">${t('الملاحظة')}</span><span class="v">${tx.note}</span></div>`}
        ${tx.payCurrency && html`<div class="kv"><span class="k">${t('المبلغ المدفوع')}</span><span class="v"><${Money} cents=${tx.payAmount} currency=${tx.payCurrency} /></span></div>
          <div class="kv"><span class="k">${t('سعر الصرف')}</span><span class="v">${rateText(tx.payCurrency, tx.currency, tx.rate)}</span></div>
          <div class="kv"><span class="k">${t('قيمة التسوية')}</span><span class="v"><${Money} cents=${tx.amount} currency=${tx.currency} /></span></div>`}
        ${tx.oldSyp && html`<div class="kv"><span class="k">${t('المبلغ بالليرة القديمة')}</span><span class="v num">${fmt(tx.oldSyp)}</span></div>`}
        ${tx.type === 'settle' && tx.reason && html`<div class="kv"><span class="k">${t('سبب التسوية')}</span><span class="v">${tx.reason}</span></div>`}
        ${tx.closedReason && html`<div class="kv"><span class="k">${t('سبب التسجيل بعد الإقفال')}</span><span class="v">${tx.closedReason}</span></div>`}
        <div class="kv"><span class="k">${t('الرقم المرجعي')}</span><span class="v num">#${tx.ref}</span></div>
      </div>
      ${inst.length > 1 && html`<div class="sec-title"><h2>${t('جدول الدفعات')}</h2></div>
        <div class="list">${inst.map((x) => html`<div class="item plain">
          <span class=${`tico ${x.remaining === 0 ? 'debt_me' : x.overdue ? 'debt_on' : 'exp'}`}><${Icon} name=${x.remaining === 0 ? 'ok' : 'clock'} size=${18} /></span>
          <div class="grow"><div class="t1">${t('دفعة {i}', { i: x.i })} · ${fmtDate(x.due)}</div><div class="t2">${x.remaining === 0 ? t('مسددة') : x.paid ? t('مسدد {a} · الباقي {b}', { a: fmt(x.paid), b: fmt(x.remaining) }) : x.overdue ? dueLabel({ nextDue: x.due, t: tx }) : t('غير مسددة')}</div></div>
          <div class="end"><${Money} cents=${x.amount} currency=${tx.currency} /></div></div>`)}</div>`}

      ${!voided && it && isDebt && html`<div class="card mt12">
        <div class="row between"><b>${t('حالة الدين')}</b><span class=${`badge ${debtStatus(it) === 'paid' ? 'ok' : debtStatus(it) === 'partial' ? 'info' : 'warn'}`}>${t(STATUS[debtStatus(it)])}</span></div>
        <div class="st-head mt12">
          <div class="st-box"><div class="l">${t('المبلغ الأصلي')}</div><b class="num">${fmt(it.original)}</b></div>
          <div class="st-box"><div class="l">${t('المتبقي')}</div><b class="num">${fmt(it.remaining)}</b></div>
        </div>
        ${it.matched.length > 0 && html`<div class="tiny muted mt12">${t('سُدّد من')}:</div>
          ${it.matched.map((m) => { const o = S.txs.get(m.id); return html`<button class="row between small" style="width:100%;padding:6px 0" onClick=${() => go('tx', { id: m.id })}><span>${o ? typeLabel(o) : ''} #${o?.ref}</span><span class="num">${fmt(m.amount)}</span></button>`; })}`}
      </div>`}
      ${!voided && it && !isDebt && it.matched.length > 0 && html`<div class="card mt12">
        <b>${t('توزيع المبلغ')}</b>
        ${it.matched.map((m) => { const o = S.txs.get(m.id); return html`<button class="row between small" style="width:100%;padding:6px 0" onClick=${() => go('tx', { id: m.id })}><span>${o ? typeLabel(o) : ''} #${o?.ref}</span><span class="num">${fmt(m.amount)}</span></button>`; })}
        ${it.remaining > 0 && html`<div class="row between small"><span class="muted">${t('مبلغ زائد (رصيد مقدّم)')}</span><span class="num">${fmt(it.remaining)}</span></div>`}
      </div>`}

      <div class="sec-title"><h2>${t('المرفقات')} ${atts.length ? `(${atts.length})` : ''}</h2></div>
      ${atts.length ? html`<${AttachmentGrid} list=${atts} onRemove=${onRemove} />` : html`<div class="muted small" style="padding:0 4px">${t('لا توجد مرفقات')}</div>`}
      ${canAtt && html`<div class="mt12"><${AttachmentPicker} count=${atts.length} onAdd=${onAdd} /></div>`}

      ${owner && hist.length > 0 && html`<div class="sec-title"><h2>${t('سجل هذه الحركة')}</h2></div>
        <div class="card" style="padding:4px 16px">${hist.map((h) => html`<div class="kv"><span class="k">${actionLabel(h.action)}${h.reason ? html`<div class="tiny">${h.reason}</div>` : ''}${h.action === 'tx.edit' && html`<div class="tiny muted">${editDiff(h.before, h.after)}</div>`}</span><span class="v small">${t(h.userName)}<div class="tiny muted">${fmtDate(h.at, { time: true })}</div></span></div>`)}</div>`}
    </div></div>`;
}

/** وصف مختصر لما تغيّر في التعديل */
export function editDiff(b, a) {
  if (!b || !a) return '';
  const out = [];
  if (b.amount !== a.amount || b.currency !== a.currency) out.push(`${t('المبلغ')}: ${fmt(b.amount)} ${curShort(b.currency)} ← ${fmt(a.amount)} ${curShort(a.currency)}`);
  if (b.occurredAt !== a.occurredAt) out.push(`${t('التاريخ')}: ${fmtDate(b.occurredAt)} ← ${fmtDate(a.occurredAt)}`);
  if (b.type !== a.type) out.push(`${t('النوع')}: ${typeLabel(b)} ← ${typeLabel(a)}`);
  if ((b.note || '') !== (a.note || '')) out.push(`${t('الملاحظة')}: ${b.note || '—'} ← ${a.note || '—'}`);
  if ((b.dueDate || '') !== (a.dueDate || '')) out.push(`${t('الاستحقاق')}: ${b.dueDate ? fmtDate(b.dueDate) : '—'} ← ${a.dueDate ? fmtDate(a.dueDate) : '—'}`);
  return out.join(' · ');
}

// ======================= سلة المحذوفات =======================
export function TrashBody() {
  useStore();
  const list = trashList();
  const left = (x) => Math.max(0, TRASH_DAYS - Math.floor((Date.now() - new Date(x.deletedAt)) / 864e5));
  return html`<div class="tiny muted mb8">${t('تُحذف نهائيًا بعد 30 يومًا')}</div>
      ${!list.length ? html`<${Empty} icon="trash" title=${t('السلة فارغة')} text=${t('الحركات التي تحذفها تظهر هنا، ويمكنك استرجاعها خلال 30 يومًا.')} />`
        : html`<div class="list">${list.map((x) => { const c = S.contacts.get(x.contactId); return html`<div class="item trash-item">
            <div class="row1"><${TypeIcon} type=${x.type} />
              <div class="grow"><div class="t1 wrapname">${c?.name || '—'}</div>
                <div class="t2">${typeLabel(x)} · ${fmtDate(x.occurredAt)}${x.note ? ` · ${x.note}` : ''}</div></div>
              <span class="amt"><${Money} cents=${x.amount} currency=${x.currency} /></span></div>
            <div class="row between mt8"><span class="tiny faint">${t('حُذفت')} ${fmtDate(x.deletedAt)} · ${t('تبقى {n} يومًا', { n: left(x) })}</span>
              <div class="row gap6">
                <button class="btn sm outline" aria-label=${t('حذف نهائي')} onClick=${async () => { if (await confirmDialog({ title: t('حذف نهائي؟'), message: t('لا يمكن التراجع عن الحذف النهائي.'), ok: t('حذف نهائي'), danger: true })) { await purgeTrash({ id: x.id }); toast(t('حُذفت نهائيًا')); } }}><${Icon} name="trash" size=${16} /></button>
                <button class="btn sm primary" onClick=${async () => { try { await restoreTx(x.id); toast(t('استُرجعت الحركة')); } catch (e) { toastError(e); } }}><${Icon} name="undo" size=${16} />${t('استرجاع')}</button>
              </div></div>
          </div>`; })}</div>`}`;
}
