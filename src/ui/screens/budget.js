// ميزانية المصاريف الشهرية: شاشة تحديدها، وبطاقة التقدّم في صفحة المصاريف، والتنبيه بعد حفظ مصروف
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, budgets, saveBudgets, categoriesList, expensesIn, isOwner } from '../../data/store.js';
import { useStore, Header, Field, CurrencySeg, curShort, curName } from '../components.js';
import { go, back, toast, toastError, confirmDialog } from '../nav.js';
import { budgetStatus, budgetAlert, NEAR_PCT } from '../../core/budget.js';
import { fmt, parseAmount, centsToInput, cleanAmountInput, primaryCurrency, activeCurrencies } from '../../core/money.js';
import { monthRange } from '../../core/util.js';
import { catIcon } from './forms.js';
import { NotAllowed } from './common.js';

const catName = (c) => (!c ? t('مصاريف أخرى') : c.key && !c.renamed ? t(c.name) : c.name);

/** بطاقة «ميزانية الشهر» في صفحة المصاريف: المصروف من كل ميزانية ونسبته */
export function BudgetCard({ expenses }) {
  const st = budgetStatus(budgets(), expenses);
  const owner = isOwner();
  if (!st) {
    return owner ? html`<button class="btn ghost block mt8" onClick=${() => go('budget')}><${Icon} name="piggy" size=${18} />${t('تحديد ميزانية شهرية للمصاريف')}</button>` : null;
  }
  const sym = curShort(st.currency);
  const row = (name, x) => html`<div class=${`bline ${x.level}`}>
    <div class="row between small gap8"><span class="wrapname">${name}</span><span class="num" style="flex:none"><b>${fmt(x.spent)}</b> / ${fmt(x.budget)} ${sym}</span></div>
    <div class="progress mt4"><div style=${`width:${Math.min(100, Math.max(x.spent ? 3 : 0, x.pct))}%`}></div></div>
    <div class="tiny mt4 btxt">${x.level === 'over' ? t('تجاوزت الميزانية بـ {x}', { x: `${fmt(-x.left)} ${sym}` }) : t('المتبقي {x} · {p}%', { x: `${fmt(x.left)} ${sym}`, p: x.pct })}</div>
  </div>`;
  return html`<div class="card mt12">
    <div class="row between"><div class="muted small bold">${t('ميزانية الشهر')}</div>${owner && html`<button class="link small" onClick=${() => go('budget')}>${t('تعديل')}</button>`}</div>
    ${st.total && row(t('كل المصاريف'), st.total)}
    ${st.cats.map((c) => row(catName(S.categories.get(c.categoryId)), c))}
  </div>`;
}

/** تنبيه الميزانية المستحق بعد حفظ مصروف في الشهر الحالي، أو null */
export function budgetNotice(e) {
  const b = budgets();
  if (!b || !e || e.status === 'void') return null;
  const d = new Date(e.occurredAt);
  const now = new Date();
  if (d.getFullYear() !== now.getFullYear() || d.getMonth() !== now.getMonth()) return null;
  const { start, end } = monthRange(now.getFullYear(), now.getMonth());
  const al = budgetAlert(b, expensesIn(start, end), e);
  if (!al) return null;
  const sym = curShort(al.currency);
  const p = { cat: catName(S.categories.get(al.categoryId)), spent: `${fmt(al.spent)} ${sym}`, budget: `${fmt(al.budget)} ${sym}`, pct: al.pct };
  const text = al.scope === 'cat'
    ? (al.level === 'over' ? t('تجاوزت ميزانية «{cat}» هذا الشهر: {spent} من {budget}', p) : t('اقتربت من ميزانية «{cat}»: {spent} من {budget} ({pct}%)', p))
    : (al.level === 'over' ? t('تجاوزت ميزانية المصاريف هذا الشهر: {spent} من {budget}', p) : t('اقتربت من ميزانية المصاريف: {spent} من {budget} ({pct}%)', p));
  return { text, level: al.level };
}

/** إشعار الحفظ، ويحلّ محله تنبيه الميزانية إن بلغ المصروف 80% منها أو تجاوزها */
export function toastExpenseSaved(e, okText) {
  const n = budgetNotice(e);
  if (n) toast(n.text, n.level === 'over' ? 'err' : 'warn', 6500);
  else toast(okText);
}

export function BudgetScreen() {
  useStore();
  const b0 = budgets();
  const cats = categoriesList();
  const [cur, setCur] = useState(b0?.currency || primaryCurrency());
  const [total, setTotal] = useState(b0?.total ? centsToInput(b0.total) : '');
  const [vals, setVals] = useState(() => Object.fromEntries(Object.entries(b0?.cats || {}).map(([k, v]) => [k, centsToInput(v)])));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  if (!isOwner()) return html`<${Header} title=${t('ميزانية المصاريف')} /><${NotAllowed} />`;
  const cents = (s) => { const p = parseAmount(s || ''); return p.ok ? p.cents : 0; };
  const sum = cats.reduce((x, c) => x + cents(vals[c.id]), 0);
  const save = async () => {
    if (saving) return;
    setErr('');
    for (const s of [total, ...cats.map((c) => vals[c.id])]) {
      if (s && s.trim() && !parseAmount(s).ok) { setErr(t('اكتب المبالغ أرقامًا أكبر من صفر، أو اترك الخانة فارغة')); return; }
    }
    setSaving(true);
    try {
      await saveBudgets({ currency: cur, total: cents(total), cats: Object.fromEntries(cats.map((c) => [c.id, cents(vals[c.id])])) });
      toast(t('تم حفظ الميزانية'));
      back();
    } catch (e) { setSaving(false); setErr(t(e.message)); }
  };
  const clear = async () => {
    if (!(await confirmDialog({ title: t('إلغاء الميزانية؟'), message: t('تُحذف مبالغ الميزانية فقط، والمصاريف المسجّلة لا تتأثر.'), ok: t('إلغاء الميزانية'), cancel: t('رجوع'), danger: true }))) return;
    try { await saveBudgets(null); toast(t('أُلغيت الميزانية')); back(); } catch (e) { toastError(e); }
  };
  const amountIn = (value, onChange) => html`<input class="input ltr" inputmode="decimal" style="width:132px;flex:none;text-align:center" value=${value || ''} placeholder="—" onInput=${(e) => onChange(cleanAmountInput(e.target.value))} />`;
  return html`<${Header} title=${t('ميزانية المصاريف')} />
    <div class="scroll"><div class="page">
      <div class="note info"><${Icon} name="piggy" size=${18} /><span class="grow">${t('حدّد مبلغًا شهريًا للتصنيفات التي تريد مراقبتها. يظهر التقدّم في صفحة المصاريف، وينبّهك التطبيق عند بلوغ {p}% وعند التجاوز.', { p: NEAR_PCT })}</span></div>
      ${activeCurrencies().length > 1 && html`<div class="mt12"><${CurrencySeg} small value=${cur} onChange=${setCur} /></div>
        <div class="hint mt8">${t('تُحسب الميزانية من المصاريف المسجّلة بهذه العملة فقط.')}</div>`}
      <div class="card mt12">
        <div class="row between gap8"><div><div class="bold">${t('إجمالي الشهر (اختياري)')}</div><div class="tiny muted">${t('حدّ أعلى لكل المصاريف معًا')}</div></div>${amountIn(total, setTotal)}</div>
      </div>
      <div class="sec-title"><h2>${t('لكل تصنيف')}</h2><span class="small muted">${curName(cur)}</span></div>
      <div class="card" style="padding:6px 14px">
        ${cats.map((c) => html`<div class="row gap8 brow"><span class="tico exp" style="width:34px;height:34px;border-radius:11px"><${Icon} name=${catIcon(c.icon)} size=${17} /></span><span class="grow wrapname">${catName(c)}</span>${amountIn(vals[c.id], (v) => setVals({ ...vals, [c.id]: v }))}</div>`)}
      </div>
      ${sum > 0 && html`<div class="hint mt8">${t('مجموع التصنيفات')}: <b class="num">${fmt(sum)}</b> ${curShort(cur)}</div>`}
      ${err && html`<div class="note danger mt12"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
      <button class="btn primary block mt16" disabled=${saving} onClick=${save}><${Icon} name="check" size=${20} />${saving ? t('جارٍ الحفظ…') : t('حفظ')}</button>
      ${b0 && html`<button class="btn ghost block mt8" style="color:var(--danger)" onClick=${clear}>${t('إلغاء الميزانية')}</button>`}
    </div></div>`;
}
