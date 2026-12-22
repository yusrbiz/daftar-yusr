// الحركات المتكررة (إيجار، راتب، قسط شهري…): حساب المواعيد فقط، بلا تخزين
// القالب: { id, kind: 'expense'|'tx', amount, currency, categoryId | (contactId, type), title, note,
//           freq: 'weekly'|'monthly'|'yearly', start: 'YYYY-MM-DD', nextDue, mode: 'auto'|'remind', active }

export const FREQS = ['weekly', 'monthly', 'yearly'];

const pad = (n) => String(n).padStart(2, '0');
const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();

/**
 * الموعد التالي بعد موعد معيّن. anchor هو أول موعد: يحفظ يوم الشهر الأصلي،
 * فالإيجار المحدد يوم 31 يُستحق آخر فبراير ثم يعود إلى 31 مارس.
 */
export function nextDue(cur, freq, anchor) {
  const c = parse(cur);
  const a = parse(anchor || cur);
  if (freq === 'weekly') { c.setDate(c.getDate() + 7); return toKey(c); }
  if (freq === 'yearly') {
    const y = c.getFullYear() + 1;
    return toKey(new Date(y, a.getMonth(), Math.min(a.getDate(), lastDay(y, a.getMonth()))));
  }
  const first = new Date(c.getFullYear(), c.getMonth() + 1, 1);
  return toKey(new Date(first.getFullYear(), first.getMonth(), Math.min(a.getDate(), lastDay(first.getFullYear(), first.getMonth()))));
}

/** المواعيد المستحقة حتى اليوم (بحد أقصى max)، والموعد الذي يليها */
export function dueDates(tpl, today, max = 12) {
  const dates = [];
  let d = tpl.nextDue;
  while (d && d <= today && dates.length < max) { dates.push(d); d = nextDue(d, tpl.freq, tpl.start); }
  return { dates, next: d };
}
