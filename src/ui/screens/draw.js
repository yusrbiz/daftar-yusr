// بطاقة «السحب» في صفحة الشخص: كم اشترى في شهر أو سنة أو مدة، نقدًا وآجلًا، دون النظر إلى البضاعة
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { txsOf } from '../../data/store.js';
import { drawOf } from '../../core/ledger.js';
import { fmt, activeCurrencies } from '../../core/money.js';
import { curShort, curName, curColor } from '../components.js';
import { initPeriod, bounds, periodText, PeriodPicker } from '../period.js';

/** سحب الشخص في مدة (دالة نقية على حركاته) */
export function drawIn(txs, period) {
  const { start, end } = bounds(period);
  const a = start ? start.toISOString() : null;
  const b = end ? end.toISOString() : null;
  return drawOf(txs, (x) => (!a || x.occurredAt >= a) && (!b || x.occurredAt <= b));
}

export function DrawCard({ contactId }) {
  const [period, setPeriod] = useState(initPeriod());
  const [pick, setPick] = useState(false);
  const txs = txsOf(contactId);
  const all = drawOf(txs);
  // الجهات التي سُجّل فيها بيع أو شراء: me ما اشتراه منك، on ما اشتريته منه
  const sides = ['me', 'on'].filter((k) => Object.values(all).some((s) => s[k].count > 0));
  if (!sides.length) return null;
  const d = drawIn(txs, period);
  const order = activeCurrencies();
  const curs = Object.keys(all).sort((x, y) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99));
  const title = sides.length === 2 ? t('السحب والمشتريات') : sides[0] === 'me' ? t('سحب العميل') : t('مشترياتي منه');
  const blocks = [];
  for (const k of sides) for (const cur of curs) {
    if (!all[cur][k].count) continue;
    blocks.push({ k, cur, v: d[cur]?.[k] || { cash: 0, credit: 0, total: 0, paid: 0, count: 0 } });
  }
  return html`<div class="card drawcard mt12">
    <button class="dhead" onClick=${() => setPick(!pick)} aria-expanded=${pick}>
      <span class="row gap6"><${Icon} name="chart" size=${19} /><b>${title}</b></span>
      <span class="dper">${periodText(period)}<${Icon} name="chevD" size=${16} style=${pick ? 'transform:rotate(180deg)' : ''} /></span>
    </button>
    ${pick && html`<div class="mt8"><${PeriodPicker} value=${period} onChange=${setPeriod} /></div>`}
    ${blocks.map(({ k, cur, v }) => html`<div class="dsec">
      ${(sides.length > 1 || curs.length > 1) && html`<div class="tiny bold mb8 row gap6" style=${`color:${curColor(cur)}`}>${sides.length > 1 ? t(k === 'me' ? 'ما اشتراه منك' : 'ما اشتريته منه') : ''}${curs.length > 1 ? ` ${curName(cur)}` : ''}</div>`}
      <div class="row between" style="align-items:baseline"><span class="small muted">${t('الإجمالي')}</span><span class="dtot"><span class="num">${fmt(v.total)}</span> <small>${curShort(cur)}</small></span></div>
      ${v.total > 0 && html`<div class="drawbar mt8"><i style=${`width:${Math.round((v.cash / v.total) * 100)}%`}></i></div>`}
      <div class="dleg mt8">
        <span><span class="dot" style="background:var(--c-cash)"></span>${t('نقدي')} <b class="num">${fmt(v.cash)}</b></span>
        <span><span class="dot" style="background:var(--c-in)"></span>${t('آجل')} <b class="num">${fmt(v.credit)}</b></span>
      </div>
      <div class="tiny muted mt8">${v.count ? `${t(k === 'me' ? 'سدّد في المدة' : 'دفعتُ له في المدة')} ${fmt(v.paid)} · ${t('عدد مرات الشراء')} ${v.count}` : t(k === 'me' ? 'لا يوجد سحب في هذه المدة' : 'لا توجد مشتريات في هذه المدة')}</div>
    </div>`)}
  </div>`;
}
