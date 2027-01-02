// عناصر مشتركة بين الشاشات
import { html } from '../h.js';
import { Icon } from '../icons.js';
import { t, lang } from '../i18n.js';
import { S, analysis, isOwner, creditState } from '../../data/store.js';
import { TypeIcon, typeLabel, Money, Bal, Avatar, KIND_LABEL, curShort, nonZero, isDiscount, FLOW_META, flowLabel, typeForFlow } from '../components.js';
import { openNewTx } from './forms.js';
import { fmtRelative, fmtDate, daysBetween, dayKey } from '../../core/util.js';
import { fmt } from '../../core/money.js';
import { go } from '../nav.js';

export function TxRow({ tx, showName = true, onClick, extra = null }) {
  const c = S.contacts.get(tx.contactId);
  const voided = tx.status === 'void';
  const label = html`<span class="tlabel">${typeLabel(tx)}</span>`;
  // دين دُفع جزء منه نقدًا عند الشراء: يظهر الجزء النقدي بجانب الملاحظة
  const sub = [tx.paidNow ? `${t('دُفع نقدًا')} ${fmt(tx.paidNow)}` : '', tx.note].filter(Boolean).join(' · ');
  return html`<button class=${`item tx ${tx.type} ${voided ? 'void' : ''}`} onClick=${onClick || (() => go('tx', { id: tx.id }))}>
    <${TypeIcon} type=${tx.type} />
    <div class="grow">
      <div class="t1 wrapname">${showName ? c?.name || '—' : label}</div>
      ${showName ? html`<div class="t2 wrapname">${label}${sub ? ` · ${sub}` : ''}</div>` : sub && html`<div class="t2 wrapname">${sub}</div>`}
      ${extra}
    </div>
    <div class="end">
      <span class="amt-type amt"><${Money} cents=${tx.amount} currency=${tx.currency} disc=${isDiscount(tx)} type=${tx.type} /></span>
      <span class="tiny faint">${voided ? t('ملغاة') : fmtRelative(tx.occurredAt)}</span>
      ${tx.attachmentCount > 0 && html`<span class="tiny faint row gap4"><${Icon} name="clip" size=${12} />${tx.attachmentCount}</span>`}
    </div>
  </button>`;
}

export function ContactRow({ c, a, onClick, hideBalance, quick, sub2 }) {
  const an = a || analysis(c.id);
  const overdue = an.open.filter((o) => o.overdue);
  const bals = nonZero(an.bal);
  const overLimit = (creditState(c, an.bal)?.over || 0) > 0;
  // في قائمة الأشخاص يكفي تاريخ آخر حركة بلا وقت، فيبقى السطر قصيرًا
  // sub2: نص يحلّ محل تاريخ آخر حركة (سحب الشهر عند الترتيب به)
  const sub = [c.phone, sub2 || (an.last ? fmtDate(an.last.occurredAt) : t('لا توجد حركات'))].filter(Boolean).join(' · ');
  const open = onClick || (() => go('person', { id: c.id }));
  // زرّا «+ بيع» (للمورد «+ شراء») و«− سداد» بجانب الاسم لتسجيل حركة مباشرة دون فتح صفحة الشخص
  const flowBtn = (f) => html`<button class=${`qflow flow ${f}`} aria-label=${`${t(flowLabel(f, c, an.bal))} — ${c.name}`}
    onClick=${(e) => { e.stopPropagation(); openNewTx({ contactId: c.id, type: typeForFlow(f, c, an.bal) }); }}><${Icon} name=${FLOW_META[f].icon} size=${18} stroke=${3.2} /></button>`;
  const body = html`
    <${Avatar} name=${c.name} />
    <div class="grow">
      <div class="t1 wrapname">${c.name}</div>
      <div class="t2">${sub}${overdue.length > 0 && !hideBalance && html` <span class="badge warn">${t('متأخر')}</span>`}${overLimit && !hideBalance && html` <span class="badge danger">${t('تجاوز السقف')}</span>`}</div>
    </div>
    ${!hideBalance && html`<div class="end">
      ${bals.length === 0 ? html`<${Bal} cents=${0} />` : bals.map((cur) => html`<${Bal} cents=${an.bal[cur]} currency=${cur} />`)}
    </div>`}`;
  if (!quick) return html`<button class="item" onClick=${open}>${body}</button>`;
  return html`<div class="item quick" role="button" tabindex="0" onClick=${open} onKeyDown=${(e) => { if (e.key === 'Enter') open(); }}>
    <${Avatar} name=${c.name} />
    <div class="grow">
      <div class="t1 wrapname">${c.name}</div>
      <div class="t2">${sub}${overdue.length > 0 && !hideBalance && html` <span class="badge warn">${t('متأخر')}</span>`}${overLimit && !hideBalance && html` <span class="badge danger">${t('تجاوز السقف')}</span>`}</div>
    </div>
    <div class="end">
      ${!hideBalance && (bals.length === 0 ? html`<${Bal} cents=${0} />` : bals.map((cur) => html`<${Bal} cents=${an.bal[cur]} currency=${cur} />`))}
      <div class="qflows">${flowBtn('in')}${flowBtn('out')}</div>
    </div>
  </div>`;
}

/** عدد الأيام بصياغة عربية صحيحة */
export function daysText(n) {
  if (n === 1) return t('يوم واحد');
  if (lang() !== 'ar') return t('{n} يوم', { n });
  if (n === 2) return 'يومين';
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يومًا`;
}

export function dueLabel(o) {
  const today = dayKey();
  const due = o.nextDue || o.t.dueDate;
  if (!due) return '';
  const d = daysBetween(due, today);
  if (d > 0) return t('متأخر {n}', { n: daysText(d) });
  if (d === 0) return t('يستحق اليوم');
  if (d === -1) return t('يستحق غدًا');
  if (d >= -30) return t('يستحق بعد {n}', { n: daysText(-d) });
  return t('يستحق {date}', { date: fmtDate(due) });
}

export function DueRow({ o }) {
  const late = o.overdue;
  return html`<button class="item" onClick=${() => go('tx', { id: o.t.id })}>
    <${Avatar} name=${o.contact?.name || S.contacts.get(o.t.contactId)?.name} />
    <div class="grow">
      <div class="t1 wrapname">${o.contact?.name || S.contacts.get(o.t.contactId)?.name}</div>
      <div class="t2">${o.direction === 'me' ? t('مستحق عليه') : t('مستحق له')}${o.installments?.length > 1 ? ` · ${t('دفعة {i} من {n}', { i: (o.installments.find((x) => x.remaining > 0)?.i || 1), n: o.installments.length })}` : ''}${o.t.note ? ` · ${o.t.note}` : ''}</div>
    </div>
    <div class="end">
      <span class="amt-type"><${Money} cents=${o.dueAmount || o.remaining} currency=${o.currency} /></span>
      <span class=${`badge ${late ? 'warn' : 'info'}`}>${dueLabel(o)}</span>
    </div>
  </button>`;
}

export function SectionTitle({ title, action, onAction }) {
  return html`<div class="sec-title"><h2>${title}</h2>${action && html`<button class="link" onClick=${onAction}>${action}</button>`}</div>`;
}

export function NotAllowed() {
  return html`<div class="empty"><div class="em-ic"><${Icon} name="lock" size=${30} /></div><h3>${t('غير متاح لحسابك')}</h3><p>${t('هذه الشاشة لصاحب المحل فقط.')}</p></div>`;
}

export { isOwner };
