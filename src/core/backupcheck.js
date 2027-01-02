// تنقية ملف النسخة الاحتياطية قبل استرجاعه.
// الملف قد يصل من خارج التطبيق (واتساب، بريد…)، فلا نثق بأي مسار أو صورة أو رقم فيه:
// المسارات تُبنى من جديد داخل مجلد المرفقات فقط، والصور تُقبل بصيغة data:image وحدها، والمبالغ أعداد صحيحة أو يُرفض الملف.
import { safeImageData, cleanPhone } from './util.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CUR_RE = /^[A-Z]{3}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const PATH_RE = /^attachments\/[A-Za-z0-9_-]{1,120}(\.[a-z0-9]{1,8})?$/;
const MIME_RE = /^[\w.+-]{1,60}\/[\w.+-]{1,120}$/;

export class BackupError extends Error {}
const bad = () => { throw new BackupError('الملف تالف: فيه سجلات غير صالحة. لم يُسترجع شيء.'); };

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'number' ? String(v) : '');
const int = (v) => (Number.isSafeInteger(v) ? v : bad());
const cur = (v) => (typeof v === 'string' && CUR_RE.test(v) ? v : bad());

/** نسخة من السجل بلا مفاتيح خطرة ولا كائنات غير متوقعة. nested: الحقول المسموح أن تكون كائنات */
function plain(r, nested = {}) {
  if (!isObj(r) || typeof r.id !== 'string' || !r.id || r.id.length > 200) bad();
  const out = {};
  for (const k of Object.keys(r)) {
    if (BAD_KEYS.has(k)) continue;
    const v = r[k];
    if (v !== null && typeof v === 'object') {
      if (!nested[k]) continue;
      const x = nested[k](v);
      if (x !== undefined) out[k] = x;
    } else out[k] = v;
  }
  return out;
}

const list = (v, f) => (Array.isArray(v) ? v.filter(isObj).map(f) : []);
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
/** { SAR: 100 } : أرصدة أو مبالغ حسب العملة */
const byCur = (v) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k, n]) => CUR_RE.test(k) && Number.isSafeInteger(n))) : {});

const cleanTx = (r) => {
  const t = plain(r, { installments: (v) => list(v, (x) => ({ due: str(x.due), amount: int(x.amount) })) });
  t.currency = cur(t.currency); t.amount = int(t.amount); t.effect = int(t.effect);
  t.contactId = str(t.contactId); t.type = str(t.type); t.status = str(t.status) || 'active';
  t.occurredAt = str(t.occurredAt); t.createdAt = str(t.createdAt) || t.occurredAt; t.note = str(t.note);
  if (t.installments && !t.installments.length) delete t.installments;
  if (t.payCurrency != null || t.payAmount != null) { t.payCurrency = cur(t.payCurrency); t.payAmount = int(t.payAmount); t.rate = str(t.rate); }
  // ما دُفع نقدًا عند الشراء بالدين: عدد صحيح موجب أو يُهمل
  if (t.paidNow != null && !(Number.isSafeInteger(t.paidNow) && t.paidNow > 0)) { delete t.paidNow; delete t.nowBox; }
  if (t.nowBox != null && typeof t.nowBox !== 'boolean') delete t.nowBox;
  return t;
};
const cleanContact = (r) => {
  const c = plain(r, {
    location: (l) => (Number.isFinite(l.lat) && Number.isFinite(l.lng) ? { lat: l.lat, lng: l.lng, address: str(l.address) } : null),
    payTerm: (p) => ({ kind: str(p.kind), ...(Number.isSafeInteger(p.days) ? { days: p.days } : {}) }),
    creditLimit: (l) => (Number.isSafeInteger(l.amount) && CUR_RE.test(l.currency) ? { amount: l.amount, currency: l.currency } : null),
  });
  c.name = str(c.name) || '؟'; c.note = str(c.note); c.kind = str(c.kind) || 'customer';
  c.phone = cleanPhone(str(c.phone)); c.phone2 = cleanPhone(str(c.phone2)); c.phoneIntl = str(c.phoneIntl).replace(/\D/g, '');
  c.createdAt = str(c.createdAt);
  return c;
};
const cleanExpense = (r) => {
  const e = plain(r, {
    skip: strings,
    split: (s) => ({ payer: str(s.payer), mode: str(s.mode), shares: list(s.shares, (x) => ({ m: str(x.m), share: int(x.share) })), ...(Array.isArray(s.values) ? { values: list(s.values, (x) => ({ m: str(x.m), value: Number.isSafeInteger(x.value) ? x.value : 0 })) } : {}) }),
  });
  e.currency = cur(e.currency); e.amount = int(e.amount);
  if (e.skip && !e.skip.length) delete e.skip;
  if (e.personal !== true) delete e.personal;
  for (const k of ['payer', 'payee', 'method']) if (e[k] != null && typeof e[k] !== 'string') delete e[k];
  e.categoryId = str(e.categoryId); e.note = str(e.note); e.status = str(e.status) || 'active';
  e.occurredAt = str(e.occurredAt); e.createdAt = str(e.createdAt) || e.occurredAt;
  return e;
};
const cleanExchange = (r) => {
  const x = plain(r, { fee: (f) => ({ mode: f.mode === 'pct' ? 'pct' : 'fixed', bp: Number.isSafeInteger(f.bp) ? f.bp : 0, cents: Number.isSafeInteger(f.cents) ? f.cents : 0, amount: Number.isSafeInteger(f.amount) ? f.amount : 0 }) });
  x.from = cur(x.from); x.to = cur(x.to); x.amount = int(x.amount); x.result = int(x.result); x.rate = str(x.rate);
  x.note = str(x.note); x.occurredAt = str(x.occurredAt); x.createdAt = str(x.createdAt) || x.occurredAt;
  return x;
};
const cleanClosure = (r) => {
  const c = plain(r, { currencies: strings, balancesBefore: byCur, balancesAfter: byCur, settleTxIds: strings });
  c.contactId = str(c.contactId); c.currencies = strings(c.currencies); c.at = str(c.at); c.afterKey = str(c.afterKey);
  return c;
};
const cleanCategory = (r) => { const c = plain(r); c.name = str(c.name) || '؟'; c.icon = str(c.icon) || 'tag'; return c; };

// أنواع الملفات التي يحفظها التطبيق مرفقات؛ وما عداها يُسترجع بامتداد محايد فلا يُفتح صفحةً أو برنامجًا
const EXTS = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'heic', 'heif', 'avif', 'bmp', 'tif', 'tiff', 'pdf', 'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'csv', 'txt', 'bin']);
const extOf = (p) => (typeof p === 'string' && (p.match(/\.([a-z0-9]{1,8})$/i) || [])[1] || '').toLowerCase();
export const safeAttachmentPath = (path, id) => {
  if (typeof path === 'string' && PATH_RE.test(path) && EXTS.has(extOf(path))) return path;
  const ext = extOf(path);
  return `attachments/${String(id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120) || 'file'}.${EXTS.has(ext) ? ext : 'bin'}`;
};
const cleanAttachment = (r) => {
  const a = plain(r);
  a.path = safeAttachmentPath(a.path, a.id);
  a.sha256 = HASH_RE.test(a.sha256) ? a.sha256 : '';
  a.mime = MIME_RE.test(a.mime) ? a.mime : 'application/octet-stream';
  a.thumb = safeImageData(a.thumb) || null;
  a.name = str(a.name) || 'file'; a.kind = str(a.kind); a.ownerId = str(a.ownerId); a.createdAt = str(a.createdAt);
  a.size = Number.isSafeInteger(a.size) && a.size >= 0 ? a.size : 0;
  return a;
};

const LANGS = ['ar', 'en', 'ur', 'tr', 'de'];
const cleanKV = {
  business: (b) => {
    if (!isObj(b)) bad();
    return { ...plain({ id: 'b', ...b }), id: undefined, name: str(b.name) || '؟', phone: str(b.phone), address: str(b.address), countryCode: str(b.countryCode).replace(/\D/g, '') || '963', logo: safeImageData(b.logo) };
  },
  settings: (s) => {
    if (!isObj(s)) return {};
    const out = { ...s };
    if (!LANGS.includes(out.lang)) delete out.lang;
    if (!(typeof out.fontScale === 'number' && out.fontScale >= 0.5 && out.fontScale <= 2)) delete out.fontScale;
    if (Array.isArray(out.currencies)) out.currencies = out.currencies.filter((c) => typeof c === 'string' && CUR_RE.test(c)); else delete out.currencies;
    for (const k of ['reminders', 'waTemplates', 'widget']) if (k in out && !isObj(out[k])) delete out[k];
    if (out.waTemplates) out.waTemplates = Object.fromEntries(Object.entries(out.waTemplates).filter(([k, v]) => !BAD_KEYS.has(k) && typeof v === 'string'));
    return out;
  },
  counters: (c) => (isObj(c) ? Object.fromEntries(Object.entries(c).filter(([k, v]) => !BAD_KEYS.has(k) && Number.isSafeInteger(v))) : {}),
  cashMoves: (v) => list(v, (m) => ({ ...plain(m), amount: int(m.amount), currency: cur(m.currency) })),
  memberSettles: (v) => list(v, (m) => ({ ...plain(m), amount: int(m.amount), currency: cur(m.currency) })),
  members: (v) => list(v, (m) => ({ ...plain(m), name: str(m.name) || '؟', phone: str(m.phone) })),
  shared: (v) => {
    if (!isObj(v)) return null;
    const months = isObj(v.months) ? Object.fromEntries(Object.entries(v.months).filter(([k]) => MONTH_RE.test(k)).map(([k, n]) => [k, [...new Set(strings(n))]])) : {};
    return { months, lockedThrough: MONTH_RE.test(v.lockedThrough) ? v.lockedThrough : '', cash: v.cash !== false, meName: str(v.meName).slice(0, 60) };
  },
  sharedPays: (v) => list(v, (m) => ({ ...plain(m), m: str(m.m), kind: m.kind === 'out' ? 'out' : 'in', month: MONTH_RE.test(m.month) ? m.month : bad(), amount: int(m.amount), currency: cur(m.currency), note: str(m.note), occurredAt: str(m.occurredAt) })),
  recurring: (v) => list(v, (m) => ({ ...plain(m), amount: int(m.amount), currency: cur(m.currency) })),
  cashbox: (v) => (isObj(v) ? { startedAt: str(v.startedAt), opening: byCur(v.opening), ...(isObj(v.low) && Object.keys(byCur(v.low)).length ? { low: byCur(v.low) } : {}) } : null),
  budgets: (v) => (isObj(v) && CUR_RE.test(v.currency) ? { currency: v.currency, total: Number.isSafeInteger(v.total) ? v.total : 0, cats: isObj(v.cats) ? Object.fromEntries(Object.entries(v.cats).filter(([k, n]) => !BAD_KEYS.has(k) && Number.isSafeInteger(n))) : {} } : null),
};

const CLEAN = { contacts: cleanContact, txs: cleanTx, expenses: cleanExpense, categories: cleanCategory, closures: cleanClosure, attachments: cleanAttachment, exchanges: cleanExchange };

/** يعيد نسخة نظيفة من بيانات الملف، أو يرمي خطأ مفهومًا إذا كانت فيه سجلات تالفة */
export function sanitizeBackup(data) {
  const out = { ...data };
  for (const [k, f] of Object.entries(CLEAN)) {
    if (data[k] != null && !Array.isArray(data[k])) bad();
    out[k] = (data[k] || []).map(f);
  }
  for (const k of ['audit', 'statements']) out[k] = (Array.isArray(data[k]) ? data[k] : []).filter((r) => isObj(r) && typeof r.id === 'string' && r.id);
  out.kv = (Array.isArray(data.kv) ? data.kv : []).filter((r) => isObj(r) && typeof r.k === 'string' && !BAD_KEYS.has(r.k))
    .map((r) => {
      const v = cleanKV[r.k] ? cleanKV[r.k](r.v) : r.v;
      if (r.k === 'business') delete v.id;
      return { k: r.k, v };
    });
  return out;
}
