// اختيار المدة (شهر، سنة، مدة محددة، الكل): يُستخدم في الإحصائيات وفي بطاقة السحب بصفحة الشخص
import { html } from './h.js';
import { Icon } from './icons.js';
import { t } from './i18n.js';
import { Seg, DateInput } from './components.js';
import { fmtDate, monthLabel, dayKey, parseDay } from '../core/util.js';

export function initPeriod() {
  const d = new Date();
  return { kind: 'month', y: d.getFullYear(), m: d.getMonth(), from: dayKey(new Date(d.getFullYear(), d.getMonth(), 1)), to: dayKey() };
}

/** حدود الفترة بالتوقيت المحلي */
export function bounds(p) {
  if (p.kind === 'month') return { start: new Date(p.y, p.m, 1), end: new Date(p.y, p.m + 1, 0, 23, 59, 59, 999) };
  if (p.kind === 'year') return { start: new Date(p.y, 0, 1), end: new Date(p.y, 11, 31, 23, 59, 59, 999) };
  if (p.kind === 'range') {
    const [a, b] = p.from <= p.to ? [p.from, p.to] : [p.to, p.from];
    const e = parseDay(b); e.setHours(23, 59, 59, 999);
    return { start: parseDay(a), end: e };
  }
  return { start: null, end: null };
}

export function periodText(p) {
  if (p.kind === 'month') return monthLabel(p.y, p.m);
  if (p.kind === 'year') return t('سنة {y}', { y: p.y });
  if (p.kind === 'range') return `${fmtDate(p.from)} — ${fmtDate(p.to)}`;
  return t('كل الفترات');
}

export function PeriodPicker({ value: p, onChange }) {
  const shift = (n) => {
    if (p.kind === 'year') return onChange({ ...p, y: p.y + n });
    const d = new Date(p.y, p.m + n, 1);
    onChange({ ...p, y: d.getFullYear(), m: d.getMonth() });
  };
  return html`<div>
    <${Seg} small value=${p.kind} onChange=${(k) => onChange({ ...p, kind: k })} options=${[{ v: 'month', l: t('شهر') }, { v: 'year', l: t('سنة') }, { v: 'range', l: t('مدة') }, { v: 'all', l: t('الكل') }]} />
    ${(p.kind === 'month' || p.kind === 'year') && html`<div class="monthnav mt8"><button class="iconbtn" onClick=${() => shift(-1)}><${Icon} name="chevR" class="flipx" /></button><span class="m">${p.kind === 'year' ? p.y : monthLabel(p.y, p.m)}</span><button class="iconbtn" onClick=${() => shift(1)}><${Icon} name="chevL" class="flipx" /></button></div>`}
    ${p.kind === 'range' && html`<div class="row mt8"><${DateInput} required type="date" value=${p.from} onInput=${(e) => onChange({ ...p, from: e.target.value })} /><${DateInput} required type="date" value=${p.to} onInput=${(e) => onChange({ ...p, to: e.target.value })} /></div>`}
  </div>`;
}
