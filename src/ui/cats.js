// تصنيفات المصاريف: الأيقونة واللون، والتصنيفات الجاهزة، والمصاريف المتكررة من السجل
import { t } from './i18n.js';
import { S, categoriesList, saveCategory } from '../data/store.js';
import { norm } from '../core/util.js';
import { activeCurrencies } from '../core/money.js';
import { actionSheet, promptDialog, toastError } from './nav.js';
import { catName } from './components.js';

const ICONS = { home: 'home', zap: 'zap', truck: 'truck', users: 'people', wrench: 'wrench', more: 'more', tag: 'tag', cart: 'cart', wifi: 'wifi', coffee: 'coffee', drop: 'drop', flame: 'flame', fuel: 'fuel', package: 'package', megaphone: 'megaphone', landmark: 'landmark' };
export const catIcon = (i) => ICONS[i] || 'tag';

const COLORS = {
  rent: '#0F9D8A', electricity: '#E89B00', transport: '#F26A2E', salaries: '#7A5AF8', maintenance: '#5B7083', other: '#8A93A2', groceries: '#1FA855', internet: '#1F7AE0',
  water: '#1599C4', gas: '#D9402F', fuel: '#A65A17', hospitality: '#D6457A', packaging: '#94703A', government: '#4456C7', ads: '#B62FC9',
};
const EXTRA = ['#0B8FA8', '#C2417A', '#5D8C1F', '#8A5BD1', '#C46A12', '#3F6FD1', '#B0413E', '#2F8F6B'];
/** لون ثابت لكل تصنيف: الجاهز بلونه، وما أضافه المستخدم بلون من القائمة لا يتغير */
export function catColor(c) {
  if (!c) return COLORS.other;
  if (COLORS[c.key]) return COLORS[c.key];
  let h = 0;
  for (const ch of String(c.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return EXTRA[h % EXTRA.length];
}

export const READY_CATS = [
  { key: 'groceries', name: 'مقاضي', icon: 'cart' }, { key: 'internet', name: 'الإنترنت', icon: 'wifi' }, { key: 'water', name: 'الماء', icon: 'drop' }, { key: 'gas', name: 'الغاز', icon: 'flame' },
  { key: 'fuel', name: 'الوقود', icon: 'fuel' }, { key: 'hospitality', name: 'الضيافة', icon: 'coffee' }, { key: 'packaging', name: 'التغليف', icon: 'package' },
  { key: 'government', name: 'رسوم حكومية', icon: 'landmark' }, { key: 'ads', name: 'الإعلانات', icon: 'megaphone' },
];
/** الجاهزة التي لم يضفها المستخدم بعد (بالمفتاح أو بالاسم) */
export function missingCats() {
  const all = categoriesList(true);
  const names = new Set(all.map((c) => norm(catName(c))));
  return READY_CATS.filter((r) => !all.some((c) => c.key === r.key) && !names.has(norm(t(r.name))));
}
export const addReadyCat = (r) => saveCategory({ key: r.key, name: r.name, icon: r.icon });

/** خيارات القائمة المنسدلة. selected: يظهر ولو كان مخفيًا */
export function catOptions(selected, none) {
  return [{ v: '', l: none || t('بدون تصنيف'), icon: 'tag' }, ...categoriesList(true).filter((c) => !c.archived || c.id === selected).map((c) => ({ v: c.id, l: catName(c), icon: catIcon(c.icon), color: catColor(c) }))];
}

/** إضافة تصنيف من نموذج المصروف: من الجاهزة أو باسم يكتبه المستخدم. يعيد التصنيف الجديد */
export async function openNewCategory() {
  try {
    const ready = missingCats();
    const v = ready.length ? await actionSheet(t('تصنيف جديد'), [{ value: 'custom', label: t('اسم آخر…'), icon: 'edit' }, ...ready.map((r) => ({ value: r.key, label: t(r.name), icon: catIcon(r.icon) }))]) : 'custom';
    if (!v) return null;
    if (v !== 'custom') return await addReadyCat(ready.find((r) => r.key === v));
    const n = await promptDialog({ title: t('تصنيف جديد'), placeholder: t('مثال: قرطاسية') });
    return n ? await saveCategory({ name: n }) : null;
  } catch (e) { toastError(e); return null; }
}

const recent = (days, personal = false) => { const from = new Date(Date.now() - days * 864e5).toISOString(); return [...S.expenses.values()].filter((e) => e.status === 'active' && !!e.personal === personal && e.occurredAt >= from).sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1)); };

/** المصاريف التي تتكرر بالمبلغ والتصنيف نفسيهما (مرتان فأكثر خلال 90 يومًا) لتُسجَّل بلمسة */
export function frequentExpenses(max = 4, personal = false) {
  const m = new Map();
  for (const e of recent(90, personal)) {
    if (String(e.id).startsWith('rec-') || S.categories.get(e.categoryId)?.archived || !activeCurrencies().includes(e.currency)) continue;
    const k = `${e.categoryId}|${norm(e.note)}|${e.amount}|${e.currency}`;
    const x = m.get(k) || { e, n: 0 };
    x.n++;
    m.set(k, x);
  }
  return [...m.values()].filter((x) => x.n > 1).sort((a, b) => b.n - a.n).slice(0, max).map((x) => x.e);
}

/** أسماء من دُفع لهم، الأحدث أولًا */
export function recentPayees(q = '', max = 6, personal = false) {
  const nq = norm(q);
  const out = new Map();
  for (const e of recent(730, personal)) { if (!e.payee) continue; const k = norm(e.payee); if (!out.has(k) && (!nq || (k.includes(nq) && k !== nq))) out.set(k, e.payee); if (out.size >= max) break; }
  return [...out.values()];
}
