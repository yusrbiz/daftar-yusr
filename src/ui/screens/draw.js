// بطاقة «السحب» في صفحة الشخص: كم اشترى في شهر أو سنة أو مدة، نقدًا وآجلًا، دون النظر إلى البضاعة،
// وكم حُصّل منه في المدة نفسها: من الآجل (سداد ديونه) ومن النقدي (بيع نقدي وما دفعه عند الشراء)
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { txsOf } from '../../data/store.js';
import { drawOf } from '../../core/ledger.js';
import { fmt, activeCurrencies } from '../../core/money.js';
import { curShort, curName, curColor } from '../components.js';
import { initPeriod, bounds, periodText, PeriodPicker } from '../period.js';

/** نسبة الجزء من الإجمالي لعرض الشريط (أقل ظهور 3% حتى لا يختفي مبلغ صغير) */
export const pct = (part, total) => (total > 0 && part > 0 ? Math.max(3, Math.round((part / total) * 100)) : 0);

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
  // الجهات التي سُجّل فيها بيع أو شراء أو سداد: me ما اشتراه منك وما حُصّل منه، on ما اشتريته منه وما دفعته له
  const used = (s) => s.count > 0 || s.paid > 0;
  const sides = ['me', 'on'].filter((k) => Object.values(all).some((s) => used(s[k])));
  if (!sides.length) return null;
  const d = drawIn(txs, period);
  const order = activeCurrencies();
  const curs = Object.keys(all).sort((x, y) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99));
  const title = sides.length === 2 ? t('السحب والمشتريات') : sides[0] === 'me' ? t('سحب العميل') : t('مشترياتي منه');
  const blocks = [];
  for (const k of sides) for (const cur of curs) {
    if (!used(all[cur][k])) continue;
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
      ${[['cash', 'نقدي', v.cash], ['credit', 'آجل', v.credit]].map(([cls, label, val]) => html`<div class="dline mt8">
        <div class="dleg"><span><span class=${`dot ${cls}`}></span>${t(label)}</span><b class="num">${fmt(val)}</b></div>
        <div class=${`dbar ${cls} mt4`}><i style=${`width:${pct(val, v.total)}%`}></i></div>
      </div>`)}
      <div class="tiny muted mt8">${v.count ? `${t('عدد مرات الشراء')} ${v.count}` : t(k === 'me' ? 'لا يوجد سحب في هذه المدة' : 'لا توجد مشتريات في هذه المدة')}</div>
      <div class="dgot">
        <div class="row between" style="align-items:baseline"><span class="small bold">${t(k === 'me' ? 'حُصّل منه في المدة' : 'دفعتُ له في المدة')}</span><b><span class="num">${fmt(v.paid + v.cash)}</span> <small>${curShort(cur)}</small></b></div>
        <div class="small muted mt4">${t('من الآجل')} <b class="num">${fmt(v.paid)}</b> · ${t('من النقدي')} <b class="num">${fmt(v.cash)}</b></div>
      </div>
    </div>`)}
  </div>`;
}
