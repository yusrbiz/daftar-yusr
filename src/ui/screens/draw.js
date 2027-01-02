// بطاقة «السحب» في صفحة الشخص: كم اشترى في شهر أو سنة أو مدة، نقدًا وآجلًا، دون النظر إلى البضاعة،
// وكم حُصّل منه في المدة نفسها. تظهر سطرًا واحدًا مطويًا، وتُفتح بالضغط لاختيار المدة ورؤية التفصيل.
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

/** المدة السابقة للمقارنة: الشهر السابق أو السنة السابقة. المدة المحددة و«الكل» بلا مقارنة */
export function prevPeriod(p) {
  if (p.kind === 'month') { const d = new Date(p.y, p.m - 1, 1); return { ...p, y: d.getFullYear(), m: d.getMonth() }; }
  if (p.kind === 'year') return { ...p, y: p.y - 1 };
  return null;
}

const ZERO = { cash: 0, credit: 0, total: 0, paid: 0, count: 0 };

export function DrawCard({ contactId }) {
  const [period, setPeriod] = useState(initPeriod());
  const [open, setOpen] = useState(false);
  const txs = txsOf(contactId);
  const all = drawOf(txs);
  // الجهات التي سُجّل فيها بيع أو شراء أو سداد: me ما اشتراه منك وما حُصّل منه، on ما اشتريته منه وما دفعته له
  const used = (s) => s.count > 0 || s.paid > 0;
  const sides = ['me', 'on'].filter((k) => Object.values(all).some((s) => used(s[k])));
  if (!sides.length) return null;
  const d = drawIn(txs, period);
  const pp = prevPeriod(period);
  const before = pp ? drawIn(txs, pp) : null;
  const order = activeCurrencies();
  const curs = Object.keys(all).sort((x, y) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99));
  const blocks = [];
  for (const k of sides) for (const cur of curs) {
    if (!used(all[cur][k])) continue;
    blocks.push({ k, cur, v: d[cur]?.[k] || ZERO, was: before ? (before[cur]?.[k] || ZERO).total : null });
  }
  // السطر المطوي: أول جهة وعملة (سحب العميل بالعملة الأساسية غالبًا). المحصَّل = النقدي + ما سُدّد من الآجل
  const top = blocks[0];
  const me = top.k === 'me';
  return html`<div class="card drawcard mt12">
    <button class="dhead" onClick=${() => setOpen(!open)} aria-expanded=${open}>
      <span class="dttl"><${Icon} name="chart" size=${18} /><b>${t(me ? 'السحب' : 'مشترياتي')}</b><span class="dper">${periodText(period)}</span></span>
      <span class="dsum"><span><b class="num">${fmt(top.v.total)}</b> <small>${curShort(top.cur)}</small></span><span class="dgotx">${t(me ? 'حُصّل' : 'دفعتُ')} <b class="num">${fmt(top.v.paid + top.v.cash)}</b></span>
        <${Icon} name="chevD" size=${16} style=${open ? 'transform:rotate(180deg)' : ''} /></span>
    </button>
    ${open && html`<div class="mt12"><${PeriodPicker} value=${period} onChange=${setPeriod} /></div>`}
    ${open && blocks.map(({ k, cur, v, was }) => html`<div class="dsec">
      ${(sides.length > 1 || curs.length > 1) && html`<div class="tiny bold mb8 row gap6" style=${`color:${curColor(cur)}`}>${sides.length > 1 ? t(k === 'me' ? 'ما اشتراه منك' : 'ما اشتريته منه') : ''}${curs.length > 1 ? ` ${curName(cur)}` : ''}</div>`}
      <div class="row between" style="align-items:baseline"><span class="small muted">${t('الإجمالي')}</span><span class="dtot"><span class="num">${fmt(v.total)}</span> <small>${curShort(cur)}</small></span></div>
      ${[['cash', 'نقدي', v.cash], ['credit', 'آجل', v.credit]].map(([cls, label, val]) => html`<div class="dline mt8">
        <div class="dleg"><span><span class=${`dot ${cls}`}></span>${t(label)}</span><b class="num">${fmt(val)}</b></div>
        <div class=${`dbar ${cls} mt4`}><i style=${`width:${pct(val, v.total)}%`}></i></div>
      </div>`)}
      <div class="dleg dpaid"><span>${t(k === 'me' ? 'سدّد من الآجل' : 'دفعتُ من الآجل')}</span><b class="num">${fmt(v.paid)}</b></div>
      <div class="tiny muted mt8">${[
        v.count ? `${t('عدد مرات الشراء')} ${v.count}` : t(k === 'me' ? 'لا يوجد سحب في هذه المدة' : 'لا توجد مشتريات في هذه المدة'),
        was != null ? `${t(period.kind === 'year' ? 'السنة السابقة' : 'الشهر السابق')} ${fmt(was)}` : '',
      ].filter(Boolean).join(' · ')}</div>
    </div>`)}
  </div>`;
}
