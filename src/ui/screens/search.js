// البحث في كل الحركات: بالمبلغ أو الملاحظة أو الاسم أو رقم الحركة
import { html, useState, useMemo } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S } from '../../data/store.js';
import { useStore, Header, Empty, Chips, useProgressive } from '../components.js';
import { TxRow } from './common.js';
import { norm, normCompact } from '../../core/util.js';
import { cleanAmountInput } from '../../core/money.js';

export function SearchScreen() {
  useStore();
  const [q, setQ] = useState('');
  const [type, setType] = useState('all');
  const res = useMemo(() => searchTxs(q, type), [q, type, S.ver]);
  const { visible, sentinel } = useProgressive(res, 60);
  return html`<${Header} title=${t('بحث في الحركات')} />
    <div class="scroll"><div class="page">
      <div class="search"><${Icon} name="search" size=${20} /><input class="input" autofocus placeholder=${t('مبلغ، ملاحظة، اسم، أو رقم الحركة')} value=${q} onInput=${(e) => setQ(e.target.value)} />
        ${q && html`<button class="iconbtn clear" onClick=${() => setQ('')}><${Icon} name="x" size=${18} /></button>`}</div>
      <div class="mt12"><${Chips} value=${type} onChange=${setType} options=${[{ v: 'all', l: t('كل الحركات') }, { v: 'debts', l: t('الديون') }, { v: 'payments', l: t('التسديدات') }, { v: 'other', l: t('افتتاحي وتسويات') }]} /></div>
      <div class="mt12">
        ${!q.trim()
          ? html`<${Empty} icon="search" title=${t('ابحث في كل الحركات')} text=${t('اكتب مبلغًا مثل 350000، أو كلمة من الملاحظة، أو اسم الشخص، أو رقم الحركة.')} />`
          : res.length
            ? html`<div class="tiny muted mb8">${t('{n} نتيجة', { n: res.length })}</div><div class="list">${visible.map((tx) => html`<${TxRow} tx=${tx} />`)}</div>${sentinel}`
            : html`<${Empty} icon="search" title=${t('لا توجد نتائج')} />`}
      </div>
    </div></div>`;
}

export function searchTxs(q, type = 'all') {
  const raw = (q || '').trim();
  if (!raw) return [];
  const nq = norm(raw);
  const nqc = normCompact(raw);
  const digits = cleanAmountInput(raw).replace(/[^\d.]/g, '');
  const ref = raw.replace(/^#/, '');
  const out = [];
  for (const tx of S.txs.values()) {
    if (tx.status === 'deleted') continue;
    if (type === 'debts' && !['debt_me', 'debt_on'].includes(tx.type)) continue;
    if (type === 'payments' && !['received', 'paid'].includes(tx.type)) continue;
    if (type === 'other' && !['opening', 'settle'].includes(tx.type)) continue;
    const c = S.contacts.get(tx.contactId);
    let hit = false;
    if (digits && digits.length >= 2) {
      const amt = String(tx.amount / 100);
      const amt2 = String((tx.amount / 100).toFixed(2));
      if (amt === digits || amt2 === digits || amt.startsWith(digits)) hit = true;
      if (tx.payAmount && String(tx.payAmount / 100).startsWith(digits)) hit = true;
    }
    if (!hit && /^\d+$/.test(ref) && String(tx.ref) === ref) hit = true;
    if (!hit && tx.note && (norm(tx.note).includes(nq) || normCompact(tx.note).includes(nqc))) hit = true;
    if (!hit && c && (norm(c.name).includes(nq) || normCompact(c.name).includes(nqc))) hit = true;
    if (hit) out.push(tx);
  }
  out.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
  return out;
}
