// ميزانية المصاريف الشهرية: إجمالي اختياري + مبلغ لكل تصنيف، بعملة واحدة
// budgets = { currency, total, cats: { [categoryId]: cents } }

export const NEAR_PCT = 80;

export function budgetLevel(spent, budget) {
  if (!budget) return 'none';
  if (spent > budget) return 'over';
  return spent * 100 >= budget * NEAR_PCT ? 'near' : 'ok';
}

const line = (budget, spent) => ({ budget, spent, pct: Math.round((spent / budget) * 100), level: budgetLevel(spent, budget), left: budget - spent });

/** حالة الميزانية لقائمة مصاريف شهر واحد (الملغاة والعملات الأخرى لا تُحسب) */
export function budgetStatus(budgets, expenses) {
  if (!budgets || !budgets.currency) return null;
  const cur = budgets.currency;
  const by = {};
  let spent = 0;
  for (const e of expenses) {
    if (e.status === 'void' || e.currency !== cur) continue;
    spent += e.amount;
    by[e.categoryId] = (by[e.categoryId] || 0) + e.amount;
  }
  const cats = Object.entries(budgets.cats || {}).filter(([, v]) => v > 0).map(([categoryId, b]) => ({ categoryId, ...line(b, by[categoryId] || 0) }));
  const total = budgets.total > 0 ? line(budgets.total, spent) : null;
  if (!total && !cats.length) return null;
  return { currency: cur, spent, total, cats };
}

const RANK = { none: 0, ok: 1, near: 2, over: 3 };

/**
 * التنبيه بعد إضافة مصروف: يُقارن الحال قبله وبعده، وينبّه فقط عند بلوغ 80% أو عند التجاوز
 * (حتى لا يتكرر التنبيه مع كل مصروف). تصنيف المصروف مقدَّم على الإجمالي، والتجاوز مقدَّم على الاقتراب.
 */
export function budgetAlert(budgets, monthExpenses, added) {
  if (!budgets || !added || added.currency !== budgets.currency) return null;
  const after = budgetStatus(budgets, monthExpenses.some((e) => e.id === added.id) ? monthExpenses : [...monthExpenses, added]);
  const before = budgetStatus(budgets, monthExpenses.filter((e) => e.id !== added.id));
  if (!after) return null;
  const out = [];
  const cmp = (scope, a, b, categoryId) => {
    if (!a) return;
    if (RANK[a.level] >= RANK.near && RANK[a.level] > RANK[b ? b.level : 'ok']) out.push({ scope, categoryId, ...a });
  };
  cmp('cat', after.cats.find((c) => c.categoryId === added.categoryId), before && before.cats.find((c) => c.categoryId === added.categoryId), added.categoryId);
  cmp('total', after.total, before && before.total);
  if (!out.length) return null;
  out.sort((x, y) => RANK[y.level] - RANK[x.level] || (x.scope === 'cat' ? -1 : 1));
  return { ...out[0], currency: budgets.currency };
}
