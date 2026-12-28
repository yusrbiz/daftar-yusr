// استيراد العملاء والموردين وأرصدتهم من جدول (Excel أو CSV) — دوال نقية قابلة للاختبار
import { CATALOG, toLatinDigits, normalizeSeparators } from './money.js';
import { norm } from './util.js';

const H = {
  name: ['الاسم', 'اسم', 'اسم العميل', 'اسم المورد', 'العميل', 'المورد', 'الشخص', 'name', 'customer', 'client', 'supplier'],
  phone: ['الجوال', 'الهاتف', 'رقم الجوال', 'رقم الهاتف', 'الرقم', 'جوال', 'هاتف', 'موبايل', 'phone', 'mobile', 'tel', 'telephone'],
  kind: ['النوع', 'نوع', 'الصفة', 'type', 'kind'],
  me: ['لك', 'المستحق لك', 'دين لي', 'مدين', 'عليه', 'receivable', 'owes me', 'debit'],
  on: ['عليك', 'المستحق عليك', 'دين علي', 'دين عليّ', 'دائن', 'له', 'payable', 'i owe', 'credit'],
  balance: ['الرصيد', 'المبلغ', 'balance', 'amount'],
  currency: ['العملة', 'currency', 'cur'],
  note: ['ملاحظة', 'ملاحظات', 'البيان', 'note', 'notes'],
};

const clean = (s) => norm(String(s ?? '')).replace(/[«»"'()\[\]:]/g, '').replace(/\s+/g, ' ').trim();
const HN = Object.fromEntries(Object.entries(H).map(([k, list]) => [k, list.map(clean)]));

/** تحديد صف العناوين وأعمدة كل حقل */
export function detectColumns(rows) {
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const map = {};
    (rows[r] || []).forEach((cell, i) => {
      const c = clean(cell);
      if (!c) return;
      for (const [k, list] of Object.entries(HN)) if (map[k] == null && list.includes(c)) { map[k] = i; break; }
    });
    if (map.name != null && (map.me != null || map.on != null || map.balance != null || map.phone != null)) return { headerRow: r, map };
  }
  return null;
}

/** مبلغ من خلية: رقم أو نص بأرقام عربية؛ السالب بعلامة - أو بين قوسين. يعيد سنتات موقّعة أو null */
export function cellAmount(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : null;
  const raw = toLatinDigits(String(v)).trim();
  if (!raw) return 0;
  if (!/\d/.test(raw)) return /^[-–—]+$/.test(raw) ? 0 : null;
  // الفاصلة قد تكون عشرية (12,50) أو للآلاف (1,250)، والسالب بعلامة قبل الرقم أو بعده أو بين قوسين
  let s = raw.replace(/[−–—]/g, '-').replace(/[^\d.,٫٬،\-()]/g, '');
  const neg = /^-|-$|^\(.*\)$/.test(s);
  s = normalizeSeparators(s.replace(/[-()]/g, '')).replace(/^\./, '0.');
  if (!/^\d+(\.\d{1,2})?\d*$/.test(s)) return null;
  const n = Math.round(Number(s) * 100);
  return Number.isSafeInteger(n) ? (neg ? -n : n) : null;
}

export function cellCurrency(v, fallback) {
  const s = clean(v);
  if (!s) return fallback;
  for (const c of CATALOG) {
    if ([c.code, c.name, c.short, c.enName, c.en].map(clean).includes(s)) return c.code;
  }
  for (const c of CATALOG) if (s.length > 2 && (clean(c.name).startsWith(s) || s.startsWith(clean(c.name).split(' ')[0]))) return c.code;
  return null;
}

function cellKind(v, me, on) {
  const s = clean(v);
  if (/مورد|supplier|vendor/.test(s) && /عميل|customer|client/.test(s)) return 'both';
  if (/مورد|supplier|vendor/.test(s)) return 'supplier';
  if (/عميل|customer|client/.test(s)) return 'customer';
  return on > 0 && !me ? 'supplier' : 'customer';
}

/**
 * يحوّل صفوف الجدول إلى سجلات مدمجة بالاسم:
 * [{ name, phone, kind, note, balances: {SAR: cents موقّع}, rows: [n] }] و errors: [{row, error}]
 */
export function parseRows(rows, primary) {
  const det = detectColumns(rows);
  if (!det) return { ok: false, error: 'لم أجد عمود «الاسم» وعمود المبلغ في الصف الأول من الملف' };
  const { headerRow, map } = det;
  const get = (row, k) => (map[k] == null ? '' : row[map[k]]);
  const out = new Map();
  const errors = [];
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    if (!row.some((x) => String(x ?? '').trim())) continue;
    const name = String(get(row, 'name') ?? '').trim();
    if (!name) { errors.push({ row: r + 1, error: 'بدون اسم' }); continue; }
    const me = cellAmount(get(row, 'me'));
    const on = cellAmount(get(row, 'on'));
    const bal = cellAmount(get(row, 'balance'));
    if (me == null || on == null || bal == null) { errors.push({ row: r + 1, error: 'مبلغ غير صحيح', name }); continue; }
    const cur = cellCurrency(get(row, 'currency'), primary);
    if (!cur) { errors.push({ row: r + 1, error: 'عملة غير معروفة', name }); continue; }
    const net = Math.abs(me) - Math.abs(on) + bal;
    const key = norm(name);
    const rec = out.get(key) || { name, phone: '', kind: '', note: '', balances: {}, rows: [] };
    const pv = get(row, 'phone');
    // خلية رقمية تفقد الصفر الأول (0501234567 تصبح 501234567)
    let phone = typeof pv === 'number' ? String(Math.round(pv)) : String(pv ?? '').trim();
    if (typeof pv === 'number' && phone.length === 9) phone = `0${phone}`;
    if (phone && !rec.phone) rec.phone = toLatinDigits(phone).replace(/[^\d+]/g, '');
    const note = String(get(row, 'note') ?? '').trim();
    if (note && !rec.note) rec.note = note;
    if (!rec.kind || map.kind != null) rec.kind = cellKind(get(row, 'kind'), Math.abs(me), Math.abs(on));
    if (net) rec.balances[cur] = (rec.balances[cur] || 0) + net;
    rec.rows.push(r + 1);
    out.set(key, rec);
  }
  return { ok: true, records: [...out.values()], errors, map };
}
