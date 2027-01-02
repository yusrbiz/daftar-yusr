// الحالة المركزية للتطبيق وكل عمليات التعديل.
// الصلاحيات تُطبّق هنا (طبقة البيانات) وليس بإخفاء الأزرار فقط.
// لا يُعلن نجاح أي عملية إلا بعد اكتمال الحفظ المحلي فعليًا.

import * as db from './db.js';
import { uid, nowISO, dayKey, norm, normCompact, intlPhone, cleanPhone } from '../core/util.js';
import { CUR, activeCurrencies, setActiveCurrencies, parseRate, convert, pairKey } from '../core/money.js';
import { effectFor, analyzeContact, byChrono, sortKey, detectClosure, balanceOf, totals, USER_TYPES, isActive, lastClosure, termDue, isCashType, drawOf } from '../core/ledger.js';
import { FREQS, dueDates, nextDue } from '../core/recurring.js';
import { normalizeReminders } from '../core/reminders.js';
import { fxLedger, solveExchange, ROUND_STEPS } from '../core/fx.js';
import { computeShares, memberBalances, ME } from '../core/split.js';
import { sharedBook, namesOf, withNames, isLocked, isMonthKey, monthKey, shiftMonth } from '../core/shared.js';

export const S = {
  loaded: false,
  kv: {},
  contacts: new Map(),
  txs: new Map(),
  byContact: new Map(),
  expenses: new Map(),
  categories: new Map(),
  closures: new Map(),
  attachments: new Map(),
  exchanges: new Map(),
  undo: [],
  session: null,
  ver: 0,
};

const cver = new Map(); // نسخة بيانات كل شخص (لإعادة الحساب عند التغيير فقط)
const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { S.ver++; for (const f of listeners) { try { f(S.ver); } catch (e) { console.error(e); } } }

// تنفيذ عمليات الحفظ واحدة تلو الأخرى لمنع التكرار وتضارب الأرقام المرجعية
let chain = Promise.resolve();
function serial(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

export class AppError extends Error {
  constructor(message, code, params) { super(message); this.code = code; this.params = params; }
}
const fail = (m, c, p) => { throw new AppError(m, c, p); };

// ---------- القيم الافتراضية ----------
export const DEFAULT_SETTINGS = {
  theme: 'light', // النهاري هو الافتراضي؛ الليلي والتلقائي من الإعدادات
  fontScale: 1,
  lang: 'ar',
  currencies: ['SAR', 'USD'],
  inactiveDays: 60,
  compressPhotos: true,
  startTab: 'customers', // الشاشة التي يبدأ عليها التطبيق: customers | suppliers | expenses
  reminders: normalizeReminders(null), // التفاصيل في core/reminders.js
  waTemplates: {
    statement: 'مرحبًا [الاسم]، نرسل لك كشف حسابك لدى [اسم المحل] عن الفترة [الفترة]. يُرجى الاطلاع، وشكرًا لتعاملك معنا.',
    reminder: 'مرحبًا [الاسم]، تذكير ودي بأن المبلغ المتبقي المستحق بتاريخ [التاريخ] هو [المبلغ والعملة]. إذا تم السداد، يُرجى إبلاغنا لتحديث الحساب. شكرًا لك.',
    balance: 'مرحبًا [الاسم]، رصيد حسابك لدى [اسم المحل] حتى اليوم: [الرصيد]. شكرًا لتعاملك معنا.',
  },
};

const DEFAULT_CATEGORIES = [
  { key: 'rent', name: 'الإيجار', icon: 'home' },
  { key: 'electricity', name: 'الكهرباء', icon: 'zap' },
  { key: 'groceries', name: 'مقاضي', icon: 'cart' },
  { key: 'internet', name: 'الإنترنت', icon: 'wifi' },
  { key: 'transport', name: 'النقل', icon: 'truck' },
  { key: 'salaries', name: 'الرواتب', icon: 'users' },
  { key: 'maintenance', name: 'الصيانة', icon: 'wrench' },
  { key: 'other', name: 'مصاريف أخرى', icon: 'more' },
];

// ---------- التحميل ----------
export async function load() {
  await db.openDB();
  const [kv, contacts, txr, expenses, categories, closures, attachments, exchanges, undo] = await Promise.all([
    db.getAll('kv'), db.getAll('contacts'), db.loadTxsFast(), db.getAll('expenses'), db.getAll('categories'), db.getAll('closures'), db.getAll('attachments'),
    db.getAll('exchanges'), db.getAll('undo'),
  ]);
  const txs = txr.txs;
  txCacheState = { fast: txr.fast, dirty: txr.dirty };
  performance.mark('db-read');
  S.kv = Object.fromEntries(kv.map((r) => [r.k, r.v]));
  S.contacts = new Map(contacts.map((c) => [c.id, c]));
  S.txs = new Map(txs.map((t) => [t.id, t]));
  S.expenses = new Map(expenses.map((e) => [e.id, e]));
  S.categories = new Map(categories.map((c) => [c.id, c]));
  S.closures = new Map(closures.map((c) => [c.id, c]));
  S.attachments = new Map(attachments.map((a) => [a.id, a]));
  S.exchanges = new Map(exchanges.map((x) => [x.id, x]));
  S.undo = undo.sort((a, b) => (a.at < b.at ? 1 : -1));
  setActiveCurrencies(settings().currencies);
  rebuildIndex();
  performance.mark('indexed');
  if (!S.kv.device) {
    const device = { id: uid(), createdAt: nowISO(), label: deviceLabel() };
    await db.writeBatch([{ store: 'kv', op: 'put', value: { k: 'device', v: device } }]);
    S.kv.device = device;
  }
  S.loaded = true;
  emit();
}

function deviceLabel() {
  const ua = navigator.userAgent || '';
  const m = ua.match(/Android [\d.]+;\s*([^;)]+)/);
  return m ? m[1].replace(/Build.*/, '').trim() : 'هذا الجهاز';
}

function rebuildIndex() {
  S.byContact = new Map();
  for (const t of S.txs.values()) {
    if (t.status === 'deleted') continue; // المحذوفات في السلة فقط
    if (!S.byContact.has(t.contactId)) S.byContact.set(t.contactId, []);
    S.byContact.get(t.contactId).push(t);
  }
  for (const list of S.byContact.values()) list.sort(byChrono);
  cver.clear();
  analysisCache.clear();
}

function indexTx(t) {
  const list = S.byContact.get(t.contactId) || [];
  const i = list.findIndex((x) => x.id === t.id);
  if (t.status === 'deleted') { if (i >= 0) list.splice(i, 1); }
  else if (i >= 0) list[i] = t; else list.push(t);
  list.sort(byChrono);
  S.byContact.set(t.contactId, list);
  cver.set(t.contactId, (cver.get(t.contactId) || 0) + 1);
}

// ---------- القراءة ----------
export const kv = (k) => S.kv[k];
export const settings = () => ({ ...DEFAULT_SETTINGS, ...(S.kv.settings || {}), reminders: normalizeReminders(S.kv.settings?.reminders), waTemplates: { ...DEFAULT_SETTINGS.waTemplates, ...(S.kv.settings?.waTemplates || {}) } });
export const business = () => S.kv.business || null;
export const isOnboarded = () => !!S.kv.business;

export function txsOf(contactId) { return S.byContact.get(contactId) || []; }

const analysisCache = new Map();

// ---------- ذاكرة الفتح السريع ----------
let txCacheState = { fast: false, dirty: -1 };
/** يعيد بناء النسخة المجمّعة عند الحاجة (بعد الفتح بثوانٍ، دون إزعاج المستخدم) */
export function maintainTxCache(force = false) {
  return serial(async () => {
    const need = force || !txCacheState.fast || txCacheState.dirty > 300;
    if (!need || S.txs.size === 0 && txCacheState.fast) return false;
    await db.writeTxSnapshot([...S.txs.values()]);
    txCacheState = { fast: true, dirty: 0 };
    return true;
  });
}
export function analysis(contactId) {
  const v = cver.get(contactId) || 0;
  const c = analysisCache.get(contactId);
  const today = dayKey();
  if (c && c.v === v && c.today === today) return c.a;
  const a = analyzeContact(txsOf(contactId), today);
  analysisCache.set(contactId, { v, today, a });
  return a;
}

/** التصفير يبقى قائمًا ما دامت الحركة التي صفّرت الحساب سارية؛ فإن أُلغيت أو حُذفت أو عُدّل مبلغها لم تعد الفترة مقفلة */
function closureStands(c) {
  if (c.kind !== 'auto') return (c.settleTxIds || []).every((id) => isActive(S.txs.get(id)));
  if (!c.lastTxId) return true;
  const last = S.txs.get(c.lastTxId);
  if (!last || !isActive(last)) return false;
  if (!last.editedAt) return true;
  const upTo = balanceOf(txsOf(c.contactId).filter((x) => x.id === last.id || sortKey(x) <= c.afterKey));
  return c.currencies.every((k) => !upTo[k]);
}
export function closuresOf(contactId) {
  return [...S.closures.values()].filter((c) => c.contactId === contactId && closureStands(c));
}

export function lastClosureOf(contactId, currency = 'all') {
  return lastClosure(closuresOf(contactId), currency);
}

let totalsCache = null;
export function homeTotals() {
  if (totalsCache && totalsCache.ver === S.ver && totalsCache.day === dayKey()) return totalsCache.v;
  const bals = [];
  const open = [];
  for (const c of S.contacts.values()) {
    const a = analysis(c.id);
    bals.push(a.bal);
    for (const o of a.open) open.push({ ...o, contact: c });
  }
  const tot = totals(bals);
  const used = {};
  for (const c of activeCurrencies()) used[c] = false;
  for (const t of S.txs.values()) if (t.status !== 'deleted') used[t.currency] = true;
  const v = { ...tot, open, used };
  totalsCache = { ver: S.ver, day: dayKey(), v };
  return v;
}

/** سحب الشخص في الشهر الحالي لكل عملة: ما اشتراه منك (me) وما اشتريته منه (on)، نقدًا وآجلًا */
export function monthDrawOf(contactId, now = new Date()) {
  const a = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const b = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999).toISOString();
  return drawOf(txsOf(contactId), (x) => x.occurredAt >= a && x.occurredAt <= b);
}

export function contactsList({ q = '', filter = 'all', sort = 'recent', dir } = {}) {
  const nq = norm(q);
  const nqc = normCompact(q);
  const digits = cleanPhone(q).replace(/\+/g, '');
  const res = [];
  for (const c of S.contacts.values()) {
    if (filter === 'archived' ? !c.archived : c.archived) continue;
    if (nq) {
      const hit = norm(c.name).includes(nq) || normCompact(c.name).includes(nqc) || (digits.length >= 3 && (c.phone || '').replace(/\D/g, '').includes(digits)) || norm(c.note || '').includes(nq);
      if (!hit) continue;
    }
    const a = analysis(c.id);
    const vals = Object.values(a.bal);
    const zero = vals.every((v) => v === 0);
    if (filter === 'me' && !vals.some((v) => v > 0)) continue;
    if (filter === 'on' && !vals.some((v) => v < 0)) continue;
    if (filter === 'customers' && !(c.kind === 'customer' || c.kind === 'both')) continue;
    if (filter === 'suppliers' && !(c.kind === 'supplier' || c.kind === 'both')) continue;
    if (filter === 'settled' && !(zero && a.count > 0)) continue;
    if (filter === 'overdue' && !a.open.some((o) => o.overdue)) continue;
    res.push({ c, a });
  }
  // dir: 'desc' = الأكبر/الأحدث أولًا، 'asc' = الأصغر/الأقدم أولًا (الافتراضي حسب نوع الترتيب)
  const d = dir || (sort === 'name' || sort === 'debtDate' || sort === 'due' ? 'asc' : 'desc');
  const sign = d === 'asc' ? 1 : -1;
  const prim = activeCurrencies()[0];
  const mag = (a) => Math.abs(a.bal[prim] || 0) || Object.values(a.bal).reduce((s2, v) => s2 + Math.abs(v), 0) / 1e6;
  const oldest = (a) => { let m = ''; for (const o of a.open) { const k = o.t.occurredAt; if (!m || k < m) m = k; } return m; };
  const nearest = (a) => { let m = ''; for (const o of a.open) { const k = o.nextDue; if (k && (!m || k < m)) m = k; } return m; };
  // العناصر الفارغة (بلا دين مفتوح/استحقاق) تبقى في آخر القائمة دائمًا
  const byStr = (get) => res.sort((x, y) => {
    const a = get(x), b = get(y);
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    return a < b ? -sign : a > b ? sign : 0;
  });
  if (sort === 'draw') {
    // الأكثر سحبًا هذا الشهر: بالعملة الأساسية أولًا، ومن لم يسحب شيئًا يبقى في آخر القائمة دائمًا
    const val = (d) => { const p = d[prim]; const one = (s) => s.me.total + s.on.total; return (p ? one(p) : 0) || Object.values(d).reduce((s2, s) => s2 + one(s), 0) / 1e6; };
    for (const r of res) { r.draw = monthDrawOf(r.c.id); r.drawV = val(r.draw); }
    res.sort((x, y) => (!x.drawV !== !y.drawV ? (x.drawV ? -1 : 1) : sign * (x.drawV - y.drawV)));
  } else if (sort === 'name') res.sort((x, y) => sign * x.c.name.localeCompare(y.c.name, 'ar'));
  else if (sort === 'balance') res.sort((x, y) => sign * (mag(x.a) - mag(y.a)));
  else if (sort === 'debtDate') byStr((r) => oldest(r.a));
  else if (sort === 'due') byStr((r) => nearest(r.a));
  else res.sort((x, y) => sign * (x.a.last?.occurredAt || x.c.createdAt).localeCompare(y.a.last?.occurredAt || y.c.createdAt));
  return res;
}

/** تحذير من تشابه الأسماء أو تكرار الرقم (دون منع الإضافة) */
export function findSimilar(name, phone, exceptId) {
  const n = normCompact(name);
  const p = cleanPhone(phone).replace(/\D/g, '').slice(-9);
  const out = [];
  for (const c of S.contacts.values()) {
    if (c.id === exceptId) continue;
    const cn = normCompact(c.name);
    const samePhone = p.length >= 7 && (c.phone || '').replace(/\D/g, '').slice(-9) === p;
    const sameName = n && (cn === n || (n.length >= 4 && (cn.includes(n) || n.includes(cn))));
    if (samePhone || sameName) out.push({ c, samePhone, sameName });
  }
  return out;
}

export function recentTxs(limit = 8, userId = null) {
  const all = [...S.txs.values()].filter((t) => t.status !== 'deleted' && (!userId || t.createdBy === userId));
  // الأحدث تسجيلًا أولًا، وعند التساوي (استيراد أو بيانات تجريبية) الأحدث تاريخًا ثم الأعلى رقمًا
  all.sort((a, b) => (a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? 1 : -1)
    : a.occurredAt !== b.occurredAt ? (a.occurredAt < b.occurredAt ? 1 : -1) : (b.ref || 0) - (a.ref || 0)));
  return all.slice(0, limit);
}

export function attachmentsOf(ownerId) {
  return [...S.attachments.values()].filter((a) => a.ownerId === ownerId && a.status !== 'unlinked').sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}

export function categoriesList(includeArchived = false) {
  return [...S.categories.values()].filter((c) => includeArchived || !c.archived).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
}

export function userName(id) {
  if (!id || id === 'owner') return 'صاحب المحل';
  const u = (S.kv.users || []).find((x) => x.id === id);
  return u ? u.name : 'مستخدم';
}

// ---------- الجلسة والصلاحيات ----------
export function session() { return S.session || { userId: 'owner', name: 'صاحب المحل', role: 'owner', perms: {} }; }
export function isOwner() { return session().role === 'owner'; }

export function can(action, ctx = {}) {
  const u = session();
  if (u.role === 'owner') return true;
  switch (action) {
    case 'tx.create':
    case 'tx.view':
    case 'contact.view':
    case 'appearance':
      return true;
    case 'att.add':
      return !!ctx.createdBy && ctx.createdBy === u.userId;
    case 'contact.create':
      return !!u.perms?.addContacts;
    case 'expense.create':
    case 'expense.view':
      return !!u.perms?.addExpenses;
    default:
      return false;
  }
}

function assertCan(action, ctx) {
  if (!can(action, ctx)) fail('هذه العملية غير مسموحة لحسابك. اطلب من صاحب المحل.', 'FORBIDDEN');
}

function actor() {
  const u = session();
  return { by: u.userId, byName: u.name, device: S.kv.device?.id || '' };
}

function auditOp(action, entity, entityId, extra = {}) {
  const a = actor();
  return {
    store: 'audit',
    op: 'add',
    value: { id: uid(), at: nowISO(), userId: a.by, userName: a.byName, device: a.device, deviceLabel: S.kv.device?.label || '', action, entity, entityId, ...extra },
  };
}

const kvOp = (k, v) => ({ store: 'kv', op: 'put', value: { k, v } });

// ---------- سجل التراجع: آخر 50 عملية ----------
export const UNDO_MAX = 50;
const UNDO_STORES = new Set(['contacts', 'txs', 'expenses', 'categories', 'closures', 'attachments', 'exchanges', 'kv']);
const UNDO_KV = new Set(['rates', 'ratesAt', 'settings', 'business', 'fxOpening', 'members', 'memberSettles', 'cashbox', 'cashMoves', 'budgets', 'shared', 'sharedPays']);
const opKey = (op) => (op.op === 'delete' ? op.key : op.store === 'kv' ? op.value.k : op.value.id);

/** يحفظ صورة كل سجل قبل التعديل وبعده، ليمكن التراجع عن العملية لاحقًا */
async function undoOps(ops, meta) {
  const entries = [];
  const seen = new Set();
  for (const op of ops) {
    if (!UNDO_STORES.has(op.store) || !['put', 'add', 'delete'].includes(op.op)) continue;
    const key = opKey(op);
    if (op.store === 'kv' && !UNDO_KV.has(key)) continue;
    const id = `${op.store}|${key}`;
    const after = op.op === 'delete' ? null : op.value;
    if (seen.has(id)) { const e = entries.find((x) => `${x.store}|${x.key}` === id); e.after = after; continue; }
    seen.add(id);
    const before = (await db.getOne(op.store, key)) ?? null;
    entries.push({ store: op.store, key, before, after });
  }
  if (!entries.length) return [];
  const rec = { id: uid(), at: nowISO(), by: actor().by, ...meta, entries };
  const out = [{ store: 'undo', op: 'put', value: rec }];
  const keep = [rec, ...S.undo];
  for (const old of keep.slice(UNDO_MAX)) out.push({ store: 'undo', op: 'delete', key: old.id });
  return { ops: out, list: keep.slice(0, UNDO_MAX) };
}

async function commit(ops, apply, undo) {
  let u = null;
  if (undo) {
    u = await undoOps(ops, undo);
    if (u && u.ops) ops = [...ops, ...u.ops];
  }
  await db.writeBatch(ops);
  apply();
  if (u && u.list) S.undo = u.list;
  emit();
}

export function undoList() { return S.undo; }

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** التراجع عن عملية: إعادة كل سجل إلى حالته قبلها، بشرط ألا يكون قد تغيّر بعدها */
export function undoOperation(id) {
  return serial(async () => {
    assertCan('undo');
    const rec = S.undo.find((r) => r.id === id);
    if (!rec) fail('العملية غير موجودة في سجل التراجع');
    if (rec.undoneAt) fail('تم التراجع عن هذه العملية مسبقًا');
    for (const e of rec.entries) {
      const cur = (await db.getOne(e.store, e.key)) ?? null;
      if (!same(cur, e.after)) fail('تغيّرت هذه البيانات بعد هذه العملية. تراجع أولًا عن العمليات الأحدث المرتبطة بها.', 'UNDO_CONFLICT');
    }
    // لا نحذف شخصًا أو تصنيفًا ما زالت عليه حركات أو مصاريف أخرى
    const removing = new Set(rec.entries.filter((e) => !e.before).map((e) => `${e.store}|${e.key}`));
    for (const e of rec.entries) {
      if (e.before) continue;
      if (e.store === 'contacts') {
        const others = [...S.txs.values()].filter((t) => t.contactId === e.key && !removing.has(`txs|${t.id}`));
        if (others.length) fail('لهذا الشخص حركات أخرى. احذفها أو تراجع عنها أولًا.', 'UNDO_CONFLICT');
      }
      if (e.store === 'categories') {
        const others = [...S.expenses.values()].filter((x) => x.categoryId === e.key && !removing.has(`expenses|${x.id}`));
        if (others.length) fail('على هذا التصنيف مصاريف أخرى.', 'UNDO_CONFLICT');
      }
    }
    const ops = rec.entries.map((e) => (e.before ? { store: e.store, op: 'put', value: e.before } : { store: e.store, op: 'delete', key: e.key }));
    const done = { ...rec, undoneAt: nowISO(), undoneBy: actor().by };
    ops.push({ store: 'undo', op: 'put', value: done });
    ops.push(auditOp('undo', 'undo', rec.id, { extra: { kind: rec.kind, label: rec.label } }));
    await db.writeBatch(ops);
    await load();
    return done;
  });
}

// ---------- الإعداد الأول ----------
export function setupBusiness({ name, phone, countryCode, currencies, lang }) {
  return serial(async () => {
    if (!name || !name.trim()) fail('اكتب اسم المحل');
    const b = { name: name.trim(), phone: (phone || '').trim(), countryCode: countryCode || '963', createdAt: nowISO() };
    const curList = [...new Set((currencies || []).filter((c) => CUR[c]))];
    const st = { ...(S.kv.settings || {}), currencies: curList.length ? curList : ['SAR'], ...(lang ? { lang } : {}) };
    const ops = [kvOp('business', b), kvOp('counters', S.kv.counters || { tx: 1000, exp: 0, stmt: 0 }), kvOp('settings', st)];
    const cats = [];
    if (!S.categories.size) {
      DEFAULT_CATEGORIES.forEach((c, i) => {
        const rec = { id: uid(), key: c.key, name: c.name, icon: c.icon, order: i, archived: false, createdAt: nowISO() };
        cats.push(rec);
        ops.push({ store: 'categories', op: 'put', value: rec });
      });
    }
    ops.push(auditOp('business.setup', 'business', 'business', { after: b }));
    await commit(ops, () => {
      S.kv.business = b;
      S.kv.counters = S.kv.counters || { tx: 1000, exp: 0, stmt: 0 };
      S.kv.settings = st;
      setActiveCurrencies(st.currencies);
      for (const c of cats) S.categories.set(c.id, c);
    });
  });
}

export function saveBusiness(patch) {
  return serial(async () => {
    assertCan('settings');
    const before = business();
    const b = { ...before, ...patch };
    if (!b.name || !b.name.trim()) fail('اكتب اسم المحل');
    const lite = (x) => (x && x.logo ? { ...x, logo: '[logo]' } : x);
    await commit([kvOp('business', b), auditOp('business.edit', 'business', 'business', { before: lite(before), after: lite(b) })], () => { S.kv.business = b; }, { kind: 'business.edit', name: b.name });
  });
}

/** العملات المستخدمة فعليًا (لها حركات أو مصاريف غير ملغاة) */
export function usedCurrencies() {
  const set = new Set();
  for (const t of S.txs.values()) if (t.status !== 'void' && t.status !== 'deleted') set.add(t.currency);
  for (const e of S.expenses.values()) if (e.status !== 'void') set.add(e.currency);
  return set;
}

export function setCurrencies(list) {
  return serial(async () => {
    assertCan('settings');
    const clean = [...new Set((list || []).filter((c) => CUR[c]))].slice(0, 2);
    if (!clean.length) fail('اختر عملة واحدة على الأقل');
    const used = usedCurrencies();
    const removed = [...used].filter((c) => !clean.includes(c));
    if (removed.length) fail('لا يمكن إزالة عملة عليها حركات: {list}', undefined, { list: removed.map((c) => CUR[c].name).join('، ') });
    const before = S.kv.settings || {};
    const next = { ...before, currencies: clean };
    await commit([kvOp('settings', next), auditOp('settings.currencies', 'settings', 'currencies', { before: { currencies: before.currencies }, after: { currencies: clean } })], () => {
      S.kv.settings = next;
      setActiveCurrencies(clean);
      cver.clear();
      analysisCache.clear();
    }, { kind: 'currencies', list: clean });
  });
}

export function saveSettings(patch, { appearanceOnly = false } = {}) {
  return serial(async () => {
    assertCan(appearanceOnly ? 'appearance' : 'settings');
    const before = S.kv.settings || {};
    const next = { ...before, ...patch };
    const ops = [kvOp('settings', next)];
    if (!appearanceOnly) ops.push(auditOp('settings.edit', 'settings', 'settings', { before: patch && Object.fromEntries(Object.keys(patch).map((k) => [k, before[k]])), after: patch }));
    await commit(ops, () => { S.kv.settings = next; });
  });
}

export function setKV(k, v, { audit = false } = {}) {
  return serial(async () => {
    const ops = [kvOp(k, v)];
    if (audit) ops.push(auditOp(`kv.${k}`, 'settings', k, {}));
    await commit(ops, () => { S.kv[k] = v; });
  });
}

// ---------- الأشخاص ----------
/** تنظيف بيانات الموقع ومدة السداد */
function cleanLocation(l) {
  if (!l) return null;
  const lat = Number(l.lat), lng = Number(l.lng);
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, address: (l.address || '').trim() };
}
export const TERM_KINDS = ['none', '1m', '3m', '6m', 'custom'];
function cleanTerm(p) {
  if (!p || !TERM_KINDS.includes(p.kind) || p.kind === 'none') return null;
  if (p.kind === 'custom') {
    const d = Math.round(Number(p.days));
    if (!d || d < 1 || d > 3650) fail('اكتب مدة السداد بالأيام (من 1 إلى 3650)');
    return { kind: 'custom', days: d };
  }
  return { kind: p.kind };
}

/** سقف الدين للعميل: مبلغ وعملة، أو لا شيء */
function cleanLimit(l) {
  if (!l || !l.amount) return null;
  if (!Number.isSafeInteger(l.amount) || l.amount <= 0) fail('اكتب سقف الدين مبلغًا أكبر من صفر');
  if (!CUR[l.currency]) fail('اختر العملة');
  return { amount: l.amount, currency: l.currency };
}
/** حالة سقف الدين: المستخدَم منه ونسبته، وهل تجاوزه العميل. extra: دين جديد يُضاف قبل الحفظ */
export function creditState(contact, bal, extra = 0) {
  const l = contact && contact.creditLimit;
  if (!l || !l.amount) return null;
  // الرصيد المقدّم للعميل يُستهلك أولًا: من له 500 واشترى بـ 600 يصبح دينه 100
  const used = Math.max(0, ((bal && bal[l.currency]) || 0) + extra);
  return { limit: l.amount, currency: l.currency, used, pct: Math.round((used / l.amount) * 100), over: Math.max(0, used - l.amount) };
}

export function addContact({ name, phone, phone2, kind, note, location, payTerm, creditLimit }) {
  return serial(async () => {
    assertCan('contact.create');
    if (!name || !name.trim()) fail('اكتب اسم الشخص');
    const b = business();
    const c = {
      id: uid(),
      name: name.trim(),
      phone: cleanPhone(phone || ''),
      phoneIntl: phone ? intlPhone(phone, b?.countryCode || '963') : '',
      phone2: cleanPhone(phone2 || ''),
      kind: kind || 'customer',
      note: (note || '').trim(),
      location: cleanLocation(location),
      payTerm: cleanTerm(payTerm),
      creditLimit: cleanLimit(creditLimit),
      archived: false,
      createdAt: nowISO(),
      updatedAt: nowISO(),
      createdBy: actor().by,
    };
    await commit([{ store: 'contacts', op: 'add', value: c }, auditOp('contact.create', 'contact', c.id, { after: c })], () => { S.contacts.set(c.id, c); }, { kind: 'contact.create', name: c.name });
    return c;
  });
}

export function updateContact(id, patch) {
  return serial(async () => {
    assertCan('contact.edit');
    const before = S.contacts.get(id);
    if (!before) fail('الشخص غير موجود');
    const b = business();
    const next = { ...before, ...patch, updatedAt: nowISO() };
    if (!next.name || !next.name.trim()) fail('اكتب اسم الشخص');
    next.name = next.name.trim();
    if ('phone' in patch) {
      next.phone = cleanPhone(patch.phone || '');
      next.phoneIntl = next.phone ? intlPhone(next.phone, b?.countryCode || '963') : '';
    }
    if ('phone2' in patch) next.phone2 = cleanPhone(patch.phone2 || '');
    if ('location' in patch) next.location = cleanLocation(patch.location);
    if ('payTerm' in patch) next.payTerm = cleanTerm(patch.payTerm);
    if ('creditLimit' in patch) next.creditLimit = cleanLimit(patch.creditLimit);
    await commit([{ store: 'contacts', op: 'put', value: next }, auditOp('contact.edit', 'contact', id, { before, after: next })], () => { S.contacts.set(id, next); }, { kind: 'contact.edit', name: next.name });
    return next;
  });
}

export function archiveContact(id, archived) {
  return serial(async () => {
    assertCan('contact.archive');
    const before = S.contacts.get(id);
    if (!before) fail('الشخص غير موجود');
    if (archived) {
      const a = analysis(id);
      if (Object.values(a.bal).some((v) => v !== 0)) fail('لا يمكن أرشفة شخص رصيده غير صفر. سوِّ الحساب أولًا.');
    }
    const next = { ...before, archived: !!archived, archivedAt: archived ? nowISO() : null, updatedAt: nowISO() };
    await commit([{ store: 'contacts', op: 'put', value: next }, auditOp(archived ? 'contact.archive' : 'contact.unarchive', 'contact', id, {})], () => { S.contacts.set(id, next); }, { kind: archived ? 'contact.archive' : 'contact.unarchive', name: next.name });
  });
}

/** الحذف النهائي متاح فقط لشخص لم تُسجَّل عليه أي حركة (ولا حتى ملغاة أو في السلة) */
export function canDeleteContact(id) {
  for (const t of S.txs.values()) if (t.contactId === id) return false;
  for (const c of S.closures.values()) if (c.contactId === id) return false;
  return true;
}

export function deleteContact(id) {
  return serial(async () => {
    assertCan('contact.archive');
    const before = S.contacts.get(id);
    if (!before) fail('الشخص غير موجود');
    if (!canDeleteContact(id)) fail('لا يمكن حذف شخص سُجّلت عليه حركات، حتى الملغاة أو التي في السلة. يمكنك أرشفته بدلًا من ذلك.');
    await commit([{ store: 'contacts', op: 'delete', key: id }, auditOp('contact.delete', 'contact', id, { before })], () => { S.contacts.delete(id); }, { kind: 'contact.delete', name: before.name });
  });
}

// ---------- الحركات ----------
function nextCounter(name, start = 0) {
  const c = { tx: 1000, exp: 0, stmt: 0, ...(S.kv.counters || {}) };
  c[name] = (c[name] ?? start) + 1;
  return c;
}

const txMeta = (kind, t) => ({ kind, ref: t.ref, type: t.type, settleKind: t.settleKind, amount: t.amount, currency: t.currency, name: S.contacts.get(t.contactId)?.name || '' });

function attachmentOps(metas, ownerType, ownerId) {
  const a = actor();
  return (metas || []).map((m) => ({
    store: 'attachments',
    op: 'put',
    value: { ...m, ownerType, ownerId, createdAt: m.createdAt || nowISO(), by: a.by, status: 'active' },
  }));
}

/** جدول الدفعات: يُقبل لديون فقط، ومجموعه يساوي المبلغ تمامًا */
function cleanSchedule(list, amount, type) {
  if (!Array.isArray(list) || list.length < 2) return null;
  if (!['debt_me', 'debt_on', 'opening'].includes(type)) return null;
  if (list.length > 60) fail('عدد الدفعات كبير جدًا');
  const out = list.map((x) => ({ due: String(x.due || ''), amount: x.amount }));
  for (const x of out) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x.due)) fail('اختر تاريخ استحقاق لكل دفعة');
    if (!Number.isSafeInteger(x.amount) || x.amount <= 0) fail('مبلغ كل دفعة يجب أن يكون أكبر من صفر');
  }
  if (out.reduce((a, x) => a + x.amount, 0) !== amount) fail('مجموع الدفعات لا يساوي مبلغ الفاتورة');
  return out.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
}

/** فحص الحركة وبناؤها دون حفظ (يُستخدم للمعاينة أيضًا) */
export function prepareTx(input) {
  const type = input.type;
  if (!['debt_me', 'debt_on', 'received', 'paid', 'cash_me', 'cash_on', 'opening', 'settle'].includes(type)) fail('اختر نوع الحركة');
  const contact = S.contacts.get(input.contactId);
  if (!contact) fail('اختر الشخص');
  if (!CUR[input.currency]) fail('اختر العملة');
  let amount = input.amount;
  let pay = null;
  if (input.pay && input.pay.currency && input.pay.currency !== input.currency) {
    if (type !== 'received' && type !== 'paid') fail('تحويل العملة متاح للتسديد فقط');
    const r = parseRate(input.pay.rate || '');
    if (!r.ok) fail(r.error);
    if (!Number.isSafeInteger(input.pay.amount) || input.pay.amount <= 0) fail('أدخل المبلغ المدفوع');
    amount = convert(input.pay.amount, input.pay.currency, input.currency, r.text);
    pay = { currency: input.pay.currency, amount: input.pay.amount, rate: r.text };
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) fail('أدخل مبلغًا أكبر من صفر');
  // جزء دُفع نقدًا عند الشراء بالدين: يُحسب في السحب، والمبلغ المسجَّل هو الباقي على الحساب فقط
  let paidNow = 0;
  if (input.paidNow) {
    if (type !== 'debt_me' && type !== 'debt_on') fail('الدفع الآن متاح مع الدين فقط');
    if (!Number.isSafeInteger(input.paidNow) || input.paidNow < 0) fail('أدخل المبلغ المدفوع');
    paidNow = input.paidNow;
  }
  const occurredAt = input.occurredAt || nowISO();
  if (isNaN(new Date(occurredAt))) fail('تاريخ الحركة غير صحيح');
  const prevList = txsOf(contact.id);
  const prev = balanceOf(prevList);
  if (type === 'settle') {
    if (!prev[input.currency]) fail('لا يوجد رصيد بهذه العملة لتسويته');
    if (amount > Math.abs(prev[input.currency])) fail('مبلغ التسوية أكبر من الرصيد الحالي');
  }
  const effect = effectFor(type, amount, { direction: input.direction, balance: prev[input.currency] });
  const next = { ...prev, [input.currency]: (prev[input.currency] || 0) + effect };
  return { contact, type, amount, pay, occurredAt, effect, prev, next, paidNow };
}

export function addTx(input) {
  return serial(async () => {
    if (input.id && S.txs.has(input.id)) return S.txs.get(input.id); // منع التكرار
    if (input.type === 'opening' || input.type === 'settle') assertCan('tx.special');
    else assertCan('tx.create');
    const p = prepareTx(input);
    const a = actor();
    const createdAt = nowISO();
    const cl = lastClosureOf(p.contact.id, input.currency);
    // البيع النقدي لا يغيّر الرصيد، فلا تمنعه فترة مقفلة
    const inClosed = !isCashType(p.type) && !!(cl && p.occurredAt <= cl.at);
    if (inClosed) {
      if (!isOwner()) fail('تاريخ الحركة يقع ضمن فترة مقفلة لهذا الحساب. اطلب من صاحب المحل تسجيلها.', 'CLOSED');
      if (!input.closedReason) fail('هذه الحركة تقع ضمن فترة مقفلة. اكتب سبب تسجيلها.', 'CLOSED_PERIOD');
    }
    const counters = nextCounter('tx', 1000);
    const t = {
      id: input.id || uid(),
      ref: counters.tx,
      contactId: p.contact.id,
      type: p.type,
      currency: input.currency,
      amount: p.amount,
      effect: p.effect,
      occurredAt: p.occurredAt,
      createdAt,
      dueDate: input.dueDate || null,
      note: (input.note || '').trim(),
      status: 'active',
      createdBy: a.by,
      device: a.device,
      attachmentCount: (input.attachments || []).length,
    };
    if (p.pay) { t.payCurrency = p.pay.currency; t.payAmount = p.pay.amount; t.rate = p.pay.rate; }
    if (typeof input.cash === 'boolean') t.cash = input.cash;
    if (p.paidNow) { t.paidNow = p.paidNow; if (typeof input.nowBox === 'boolean') t.nowBox = input.nowBox; }
    if (isCashType(p.type)) t.dueDate = null;
    const sched = cleanSchedule(input.installments, p.amount, p.type);
    if (sched) { t.installments = sched; t.dueDate = sched[0].due; }
    if (input.targetId) t.targetId = input.targetId;
    if (input.type === 'opening') t.direction = input.direction === 'on' ? 'on' : 'me';
    if (input.type === 'settle') { t.settleKind = input.settleKind || 'discount'; t.reason = (input.reason || '').trim(); }
    if (input.oldSyp) t.oldSyp = input.oldSyp;
    if (input.correctionOf) t.correctionOf = input.correctionOf;
    if (inClosed) { t.closedPeriodEntry = true; t.closedReason = input.closedReason; }

    const ops = [kvOp('counters', counters), { store: 'txs', op: 'add', value: t }, ...attachmentOps(input.attachments, 'tx', t.id)];
    ops.push(auditOp(inClosed ? 'tx.create.closed' : 'tx.create', 'tx', t.id, { after: t, reason: input.closedReason || '' }));
    // سعر الصرف المعدّل يُحفظ داخل الحركة فقط؛ ولا يصبح «السعر الحالي» إلا إذا لم يكن هناك سعر محفوظ
    let rates = null;
    let ratesAt = null;
    if (p.pay && !(S.kv.rates || {})[pairKey(p.pay.currency, input.currency)]) {
      rates = { ...(S.kv.rates || {}), [pairKey(p.pay.currency, input.currency)]: p.pay.rate };
      ratesAt = { ...(S.kv.ratesAt || {}), [pairKey(p.pay.currency, input.currency)]: nowISO() };
      ops.push(kvOp('rates', rates), kvOp('ratesAt', ratesAt));
    }
    // نقطة تصفير تلقائية إذا أصبح الرصيد صفرًا وكانت الحركة الأحدث
    const list = txsOf(p.contact.id);
    const isLatest = !list.length || byChrono(list[list.length - 1], t) < 0;
    let closure = null;
    if (isLatest) {
      const zeroed = detectClosure(p.prev, p.next);
      if (zeroed) {
        closure = {
          id: uid(), contactId: p.contact.id, currencies: zeroed.currencies, full: zeroed.full, at: t.occurredAt, afterKey: sortKey(t), lastTxId: t.id,
          createdAt, by: a.by, kind: 'auto', balancesBefore: p.prev, balancesAfter: p.next, txCount: list.length + 1,
        };
        ops.push({ store: 'closures', op: 'add', value: closure });
        ops.push(auditOp('closure.auto', 'closure', closure.id, { after: closure }));
      }
    }
    await commit(ops, () => {
      S.kv.counters = counters;
      if (rates) { S.kv.rates = rates; S.kv.ratesAt = ratesAt; }
      S.txs.set(t.id, t);
      indexTx(t);
      for (const op of ops) if (op.store === 'attachments') S.attachments.set(op.value.id, op.value);
      if (closure) S.closures.set(closure.id, closure);
    }, txMeta('tx.create', t));
    return t;
  });
}

/** إلغاء حركة مع بقاء الأصل في السجل (لا يوجد حذف نهائي) */
export function voidTx(id, reason) {
  return serial(async () => {
    assertCan('tx.void');
    const before = S.txs.get(id);
    if (!before) fail('الحركة غير موجودة');
    if (before.status === 'void') fail('الحركة ملغاة مسبقًا');
    if (!reason || !reason.trim()) fail('اكتب سبب الإلغاء');
    const a = actor();
    const cl = lastClosureOf(before.contactId, before.currency);
    const inClosed = !!(cl && before.occurredAt <= cl.at);
    const next = { ...before, status: 'void', voidReason: reason.trim(), voidedAt: nowISO(), voidedBy: a.by };
    await commit([{ store: 'txs', op: 'put', value: next }, auditOp(inClosed ? 'tx.void.closed' : 'tx.void', 'tx', id, { before, after: next, reason })], () => {
      S.txs.set(id, next);
      indexTx(next);
    }, txMeta('tx.void', before));
    return next;
  });
}

/** تعديل حركة في مكانها (المبلغ، التاريخ، الملاحظة، النوع، الاستحقاق) مع حفظ القيم السابقة في سجل التعديلات */
export function editTx(id, input) {
  return serial(async () => {
    assertCan('tx.correct');
    const before = S.txs.get(id);
    if (!before) fail('الحركة غير موجودة');
    if (before.status !== 'active') fail('لا يمكن تعديل حركة ملغاة أو محذوفة');
    // نحسب الحركة كأن الأصلية غير موجودة
    const hidden = { ...before, status: 'deleted' };
    S.txs.set(id, hidden); indexTx(hidden);
    let p;
    try {
      p = prepareTx({
        ...input,
        contactId: before.contactId,
        type: input.type || before.type,
        direction: input.direction || before.direction,
        occurredAt: input.occurredAt || before.occurredAt,
        // إذا لم يُذكر «الدفع الآن» يبقى كما كان ما دامت الحركة دينًا
        paidNow: input.paidNow !== undefined ? input.paidNow : ['debt_me', 'debt_on'].includes(input.type || before.type) ? before.paidNow : 0,
      });
    } catch (e) {
      S.txs.set(id, before); indexTx(before);
      throw e;
    }
    const a = actor();
    const next = {
      ...before,
      type: p.type, currency: input.currency, amount: p.amount, effect: p.effect, occurredAt: p.occurredAt,
      dueDate: input.dueDate !== undefined ? input.dueDate || null : before.dueDate,
      note: input.note !== undefined ? (input.note || '').trim() : before.note,
      editedAt: nowISO(), editedBy: a.by, editCount: (before.editCount || 0) + 1,
    };
    delete next.payCurrency; delete next.payAmount; delete next.rate;
    if (p.pay) { next.payCurrency = p.pay.currency; next.payAmount = p.pay.amount; next.rate = p.pay.rate; }
    if (input.targetId !== undefined) { if (input.targetId) next.targetId = input.targetId; else delete next.targetId; }
    if (p.type !== 'received' && p.type !== 'paid') delete next.targetId;
    if (typeof input.cash === 'boolean') next.cash = input.cash;
    else if (isCashType(p.type) !== isCashType(before.type)) delete next.cash; // تغيّر معنى خانة الصندوق بين الدين والنقدي
    delete next.paidNow; delete next.nowBox;
    if (p.paidNow) {
      next.paidNow = p.paidNow;
      if (typeof input.nowBox === 'boolean') next.nowBox = input.nowBox; else if (typeof before.nowBox === 'boolean') next.nowBox = before.nowBox;
    }
    if (isCashType(p.type)) next.dueDate = null;
    if (input.installments !== undefined) {
      const sched = cleanSchedule(input.installments, p.amount, p.type);
      if (sched) { next.installments = sched; next.dueDate = sched[0].due; } else delete next.installments;
    } else if (next.installments && (next.installments.reduce((a, x) => a + x.amount, 0) !== p.amount || !['debt_me', 'debt_on', 'opening'].includes(p.type))) {
      delete next.installments; // تغيّر المبلغ: يُلغى الجدول القديم حتى لا يختلف عن الفاتورة
    }
    if (p.type === 'settle' && input.reason !== undefined) next.reason = (input.reason || '').trim();
    const ops = [{ store: 'txs', op: 'put', value: next }, auditOp('tx.edit', 'tx', id, { before, after: next, reason: input.reason || '' })];
    try {
      await commit(ops, () => {
        S.txs.set(id, next); indexTx(next);
      }, txMeta('tx.edit', next));
    } catch (e) {
      S.txs.set(id, before); indexTx(before);
      throw e;
    }
    return next;
  });
}

/** حذف حركة: تنتقل إلى سلة المحذوفات (تُسترجع خلال 30 يومًا) ولا تُحسب في أي رصيد أو كشف */
export function deleteTx(id) {
  return serial(async () => {
    assertCan('tx.void');
    const before = S.txs.get(id);
    if (!before) fail('الحركة غير موجودة');
    if (before.status === 'deleted') return before;
    const a = actor();
    const next = { ...before, status: 'deleted', statusBefore: before.status, deletedAt: nowISO(), deletedBy: a.by };
    await commit([{ store: 'txs', op: 'put', value: next }, auditOp('tx.delete', 'tx', id, { before, after: next })], () => {
      S.txs.set(id, next); indexTx(next);
    }, txMeta('tx.delete', before));
    return next;
  });
}

export function restoreTx(id) {
  return serial(async () => {
    assertCan('tx.void');
    const before = S.txs.get(id);
    if (!before || before.status !== 'deleted') fail('الحركة غير موجودة في سلة المحذوفات');
    if (!S.contacts.get(before.contactId)) fail('الشخص غير موجود');
    const next = { ...before, status: before.statusBefore || 'active', restoredAt: nowISO() };
    delete next.statusBefore; delete next.deletedAt; delete next.deletedBy;
    await commit([{ store: 'txs', op: 'put', value: next }, auditOp('tx.restore', 'tx', id, { before, after: next })], () => {
      S.txs.set(id, next); indexTx(next);
    }, txMeta('tx.restore', next));
    return next;
  });
}

export const TRASH_DAYS = 30;
export function trashList() {
  return [...S.txs.values()].filter((t) => t.status === 'deleted').sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));
}

/** حذف نهائي للمحذوفات الأقدم من 30 يومًا (أو حركة واحدة عند الطلب) */
export function purgeTrash({ id = null, all = false } = {}) {
  return serial(async () => {
    const cutoff = new Date(Date.now() - TRASH_DAYS * 864e5).toISOString();
    const list = [...S.txs.values()].filter((t) => t.status === 'deleted' && (id ? t.id === id : all || (t.deletedAt || '') < cutoff));
    if (!list.length) return 0;
    const ops = [];
    const attIds = [];
    for (const t of list) {
      ops.push({ store: 'txs', op: 'delete', key: t.id });
      for (const x of S.attachments.values()) if (x.ownerId === t.id) { ops.push({ store: 'attachments', op: 'delete', key: x.id }); attIds.push(x.id); }
    }
    ops.push(auditOp('tx.purge', 'tx', id || '', { extra: { count: list.length } }));
    await commit(ops, () => {
      for (const t of list) S.txs.delete(t.id);
      for (const k of attIds) S.attachments.delete(k);
    });
    return list.length;
  });
}

/** تصحيح حركة: إلغاء الأصل وإنشاء حركة صحيحة مرتبطة به */
export function correctTx(id, input, reason) {
  return serial(async () => {
    assertCan('tx.correct');
    const orig = S.txs.get(id);
    if (!orig) fail('الحركة غير موجودة');
    if (orig.status === 'void') fail('لا يمكن تصحيح حركة ملغاة');
    if (!reason || !reason.trim()) fail('اكتب سبب التصحيح');
    const a = actor();
    // نحسب الحركة الجديدة كأن الأصلية غير موجودة
    const voided = { ...orig, status: 'void', voidReason: `تصحيح: ${reason.trim()}`, voidedAt: nowISO(), voidedBy: a.by };
    S.txs.set(id, voided); indexTx(voided);
    let p;
    try {
      p = prepareTx({ ...input, contactId: orig.contactId });
    } catch (e) {
      S.txs.set(id, orig); indexTx(orig);
      throw e;
    }
    const counters = nextCounter('tx', 1000);
    const createdAt = nowISO();
    const t = {
      id: uid(), ref: counters.tx, contactId: orig.contactId, type: p.type, currency: input.currency, amount: p.amount, effect: p.effect,
      occurredAt: p.occurredAt, createdAt, dueDate: input.dueDate || null, note: (input.note || '').trim(), status: 'active',
      createdBy: a.by, device: a.device, correctionOf: id, attachmentCount: orig.attachmentCount || 0,
    };
    if (p.pay) { t.payCurrency = p.pay.currency; t.payAmount = p.pay.amount; t.rate = p.pay.rate; }
    if (typeof input.cash === 'boolean') t.cash = input.cash; else if (typeof orig.cash === 'boolean' && isCashType(orig.type) === isCashType(p.type)) t.cash = orig.cash;
    if (p.paidNow) { t.paidNow = p.paidNow; if (typeof input.nowBox === 'boolean') t.nowBox = input.nowBox; }
    if (isCashType(p.type)) t.dueDate = null;
    if (orig.direction) t.direction = input.direction || orig.direction;
    if (orig.settleKind) { t.settleKind = orig.settleKind; t.reason = orig.reason; }
    voided.correctedBy = t.id;
    const cl = lastClosureOf(orig.contactId, orig.currency);
    const inClosed = !!(cl && (orig.occurredAt <= cl.at || t.occurredAt <= cl.at));
    // نقل المرفقات إلى الحركة الجديدة مع بقاء ربطها بالأصل في السجل
    const atts = attachmentsOf(id).map((x) => ({ ...x, ownerId: t.id, movedFrom: id }));
    const ops = [
      kvOp('counters', counters),
      { store: 'txs', op: 'put', value: voided },
      { store: 'txs', op: 'add', value: t },
      ...atts.map((x) => ({ store: 'attachments', op: 'put', value: x })),
      auditOp(inClosed ? 'tx.correct.closed' : 'tx.correct', 'tx', id, { before: orig, after: t, reason }),
    ];
    try {
      await commit(ops, () => {
        S.kv.counters = counters;
        S.txs.set(id, voided); indexTx(voided);
        S.txs.set(t.id, t); indexTx(t);
        for (const x of atts) S.attachments.set(x.id, x);
      }, txMeta('tx.correct', t));
    } catch (e) {
      S.txs.set(id, orig); indexTx(orig);
      throw e;
    }
    return t;
  });
}

/** تسوية/إقفال حساب: خصم متفق عليه أو تنازل، وتسجيل نقطة تصفير */
export function settleAccount(contactId, { currencies, kind, reason, amounts = {}, note }) {
  return serial(async () => {
    assertCan('tx.special');
    const contact = S.contacts.get(contactId);
    if (!contact) fail('الشخص غير موجود');
    if (!reason || !reason.trim()) fail('اكتب سبب التسوية');
    const a = actor();
    const list = txsOf(contactId);
    const prev = balanceOf(list);
    let counters = { tx: 1000, exp: 0, stmt: 0, ...(S.kv.counters || {}) };
    const createdAt = nowISO();
    const occurredAt = nowISO();
    const newTxs = [];
    const next = { ...prev };
    for (const cur of currencies) {
      const bal = prev[cur] || 0;
      if (!bal) continue;
      const amt = amounts[cur] != null ? amounts[cur] : Math.abs(bal);
      if (!Number.isSafeInteger(amt) || amt <= 0) fail('مبلغ التسوية غير صحيح');
      if (amt > Math.abs(bal)) fail('مبلغ التسوية أكبر من الرصيد');
      counters = { ...counters, tx: counters.tx + 1 };
      const eff = bal > 0 ? -amt : amt;
      next[cur] = bal + eff;
      newTxs.push({
        id: uid(), ref: counters.tx, contactId, type: 'settle', currency: cur, amount: amt, effect: eff, occurredAt, createdAt,
        dueDate: null, note: (note ?? reason).trim(), reason: reason.trim(), settleKind: kind || 'discount', status: 'active', createdBy: a.by, device: a.device, attachmentCount: 0,
      });
    }
    const zeroCurs = currencies.filter((c) => !next[c]);
    if (!newTxs.length && !zeroCurs.length) fail('لا يوجد ما يُسوّى');
    const ops = [kvOp('counters', counters), ...newTxs.map((t) => ({ store: 'txs', op: 'add', value: t }))];
    const allZero = Object.values(next).every((v) => !v);
    let closure = null;
    const lastT = newTxs[newTxs.length - 1] || list[list.length - 1];
    if (zeroCurs.length && lastT) {
      closure = {
        id: uid(), contactId, currencies: allZero ? Object.keys(next) : zeroCurs, full: allZero, at: lastT.occurredAt, afterKey: sortKey(lastT), lastTxId: lastT.id,
        createdAt, by: a.by, kind: 'manual', reason: reason.trim(), settleKind: kind, balancesBefore: prev, balancesAfter: next,
        txCount: list.length + newTxs.length, settleTxIds: newTxs.map((t) => t.id),
      };
      ops.push({ store: 'closures', op: 'add', value: closure });
    }
    ops.push(auditOp('account.settle', 'contact', contactId, { before: prev, after: next, reason, extra: { kind, closureId: closure?.id } }));
    await commit(ops, () => {
      S.kv.counters = counters;
      for (const t of newTxs) { S.txs.set(t.id, t); indexTx(t); }
      if (closure) S.closures.set(closure.id, closure);
    }, { kind: 'account.settle', settleKind: kind, name: contact.name, amounts: Object.fromEntries(newTxs.map((t) => [t.currency, t.amount])) });
    return { txs: newTxs, closure };
  });
}

// ---------- المرفقات ----------
export function addAttachments(ownerType, ownerId, metas) {
  return serial(async () => {
    const owner = ownerType === 'tx' ? S.txs.get(ownerId) : S.expenses.get(ownerId);
    if (!owner) fail('العملية غير موجودة');
    assertCan('att.add', { createdBy: owner.createdBy });
    const ops = attachmentOps(metas, ownerType, ownerId);
    const store = ownerType === 'tx' ? 'txs' : 'expenses';
    const updated = { ...owner, attachmentCount: (owner.attachmentCount || 0) + metas.length };
    ops.push({ store, op: 'put', value: updated });
    for (const m of metas) ops.push(auditOp('attachment.add', 'attachment', m.id, { after: { name: m.name, size: m.size, ownerType, ownerId } }));
    await commit(ops, () => {
      for (const op of ops) if (op.store === 'attachments') S.attachments.set(op.value.id, op.value);
      if (ownerType === 'tx') { S.txs.set(ownerId, updated); indexTx(updated); } else S.expenses.set(ownerId, updated);
    }, { kind: 'attachment.add', ref: owner.ref, count: metas.length });
  });
}

export function unlinkAttachment(id, reason) {
  return serial(async () => {
    assertCan('att.unlink');
    const before = S.attachments.get(id);
    if (!before) fail('المرفق غير موجود');
    const next = { ...before, status: 'unlinked', unlinkedAt: nowISO(), unlinkReason: reason || '' };
    const ops = [{ store: 'attachments', op: 'put', value: next }, auditOp('attachment.unlink', 'attachment', id, { before: { name: before.name, ownerId: before.ownerId }, reason })];
    const owner = before.ownerType === 'tx' ? S.txs.get(before.ownerId) : S.expenses.get(before.ownerId);
    let upd = null;
    if (owner) {
      upd = { ...owner, attachmentCount: Math.max(0, (owner.attachmentCount || 1) - 1) };
      ops.push({ store: before.ownerType === 'tx' ? 'txs' : 'expenses', op: 'put', value: upd });
    }
    await commit(ops, () => {
      S.attachments.set(id, next);
      if (upd) { if (before.ownerType === 'tx') { S.txs.set(upd.id, upd); indexTx(upd); } else S.expenses.set(upd.id, upd); }
    }, { kind: 'attachment.unlink', name: before.name });
  });
}

/** حذف نهائي لسجلات مرفقات (الملفات نفسها يحذفها data/files.js). يعيد السجلات المحذوفة */
export function purgeAttachments(ids, extra = {}) {
  return serial(async () => {
    assertCan('att.unlink');
    const gone = [...new Set(ids)].map((id) => S.attachments.get(id)).filter(Boolean);
    if (!gone.length) return [];
    const goneIds = new Set(gone.map((a) => a.id));
    // عدد المرفقات الظاهر على كل عملية
    const owners = new Map();
    for (const a of gone) {
      const store = a.ownerType === 'expense' ? 'expenses' : 'txs';
      const o = S[store].get(a.ownerId);
      if (o && !owners.has(o.id)) owners.set(o.id, { store, next: { ...o, attachmentCount: attachmentsOf(o.id).filter((x) => !goneIds.has(x.id)).length } });
    }
    const ops = gone.map((a) => ({ store: 'attachments', op: 'delete', key: a.id }));
    for (const { store, next } of owners.values()) ops.push({ store, op: 'put', value: next });
    // سجل التراجع: نزيل منه الملفات المحذوفة ونوحّد العدد، حتى يبقى التراجع عن العمليات نفسها ممكنًا
    const undo = [];
    for (const u of S.undo) {
      const touched = (u.entries || []).some((e) => (e.store === 'attachments' ? goneIds.has(e.key) : owners.has(e.key)));
      if (!touched) { undo.push(u); continue; }
      const fix = (v, n) => (v ? { ...v, attachmentCount: n } : v);
      const entries = u.entries.filter((e) => !(e.store === 'attachments' && goneIds.has(e.key)))
        .map((e) => (owners.has(e.key) && ['txs', 'expenses'].includes(e.store) ? { ...e, before: fix(e.before, owners.get(e.key).next.attachmentCount), after: fix(e.after, owners.get(e.key).next.attachmentCount) } : e));
      // «إضافة مرفق» أو «إزالته» لا يبقى فيها ما يُتراجع عنه
      if (/^attachment\./.test(u.kind) && !entries.some((e) => e.store === 'attachments')) { ops.push({ store: 'undo', op: 'delete', key: u.id }); continue; }
      // «إضافة مرفقات» حُذف بعضها: التراجع عنها ينقص الباقي منها فقط
      if (u.kind === 'attachment.add') { const n = entries.filter((e) => e.store === 'attachments').length; for (const e of entries) if (e.store !== 'attachments' && e.before) e.before = { ...e.before, attachmentCount: Math.max(0, (e.after?.attachmentCount || 0) - n) }; }
      const nu = { ...u, entries };
      undo.push(nu);
      ops.push({ store: 'undo', op: 'put', value: nu });
    }
    ops.push(auditOp('attachment.purge', 'attachment', '', { extra: { ...extra, count: gone.length, bytes: gone.reduce((s, a) => s + (a.size || 0), 0) } }));
    await commit(ops, () => {
      for (const id of goneIds) S.attachments.delete(id);
      for (const { store, next } of owners.values()) { S[store].set(next.id, next); if (store === 'txs') indexTx(next); }
      S.undo = undo;
    });
    return gone;
  });
}

// ---------- الاستيراد من ملف ----------
/** يطابق سجلًا مستوردًا مع شخص موجود بالاسم أو الجوال */
export function findExistingFor(rec) {
  const nn = norm(rec.name);
  const ph = cleanPhone(rec.phone || '');
  for (const c of S.contacts.values()) {
    if (c.archived) continue;
    if (norm(c.name) === nn || (ph && ph.length >= 7 && (c.phone === ph || c.phone2 === ph))) return c;
  }
  return null;
}

/**
 * استيراد العملاء والموردين وأرصدتهم كأرصدة افتتاحية، في عملية واحدة يمكن التراجع عنها.
 * existing: 'skip' يتخطى الموجودين، 'add' يضيف رصيدًا افتتاحيًا لهم. note: نص البيان المترجم.
 */
export function importContacts(records, { existing = 'skip', note = '' } = {}) {
  return serial(async () => {
    assertCan('contact.create');
    assertCan('tx.special');
    const b = business();
    const a = actor();
    const counters = { ...(S.kv.counters || { tx: 1000, exp: 0, stmt: 0 }) };
    const newContacts = [];
    const newTxs = [];
    let skipped = 0;
    const now = nowISO();
    for (const rec of records) {
      if (!rec.name || !rec.name.trim()) continue;
      let c = findExistingFor(rec) || newContacts.find((x) => norm(x.name) === norm(rec.name));
      if (c && existing === 'skip' && !newContacts.includes(c)) { skipped++; continue; }
      if (!c) {
        c = {
          id: uid(), name: rec.name.trim(), phone: cleanPhone(rec.phone || ''), phoneIntl: rec.phone ? intlPhone(rec.phone, b?.countryCode || '963') : '', phone2: '',
          kind: ['customer', 'supplier', 'both'].includes(rec.kind) ? rec.kind : 'customer', note: (rec.note || '').trim(), location: null, payTerm: null,
          archived: false, createdAt: now, updatedAt: now, createdBy: a.by, imported: true,
        };
        newContacts.push(c);
      }
      for (const [cur, v] of Object.entries(rec.balances || {})) {
        if (!v || !CUR[cur]) continue;
        counters.tx = (counters.tx || 1000) + 1;
        const amount = Math.abs(v);
        const direction = v < 0 ? 'on' : 'me';
        newTxs.push({ id: uid(), ref: counters.tx, contactId: c.id, type: 'opening', direction, currency: cur, amount, effect: effectFor('opening', amount, { direction }), occurredAt: now, createdAt: now, dueDate: null, note, status: 'active', createdBy: a.by, device: a.device, attachmentCount: 0, imported: true });
      }
    }
    if (!newContacts.length && !newTxs.length) return { contacts: 0, txs: 0, skipped };
    const curs = new Set(newTxs.map((x) => x.currency));
    const ops = [
      ...newContacts.map((c) => ({ store: 'contacts', op: 'add', value: c })),
      ...newTxs.map((x) => ({ store: 'txs', op: 'add', value: x })),
      kvOp('counters', counters),
      auditOp('import', 'contact', 'import', { extra: { contacts: newContacts.length, txs: newTxs.length } }),
    ];
    await commit(ops, () => {
      S.kv.counters = counters;
      for (const c of newContacts) S.contacts.set(c.id, c);
      for (const x of newTxs) { S.txs.set(x.id, x); indexTx(x); }
    }, { kind: 'import', amount: newTxs.length, name: `${newContacts.length}` });
    return { contacts: newContacts.length, txs: newTxs.length, skipped, foreign: [...curs].filter((c) => !activeCurrencies().includes(c)) };
  });
}

// ---------- البيانات التجريبية ----------
export function hasDemoData() {
  for (const c of S.contacts.values()) if (c.demo) return true;
  return false;
}

/** بيانات تجريبية للتجربة، تُحذف كلها بضغطة. names: أسماء مترجمة من الواجهة */
export function seedDemo(names) {
  return serial(async () => {
    assertCan('settings');
    const cur = activeCurrencies()[0];
    const a = actor();
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(11, 0, 0, 0); return d.toISOString(); };
    const dk = (n) => dayKey(new Date(day(n)));
    const people = [
      { name: names.c1, kind: 'customer' }, { name: names.c2, kind: 'customer' }, { name: names.s1, kind: 'supplier' },
    ].map((p) => ({ id: uid(), name: p.name, phone: '', phoneIntl: '', phone2: '', kind: p.kind, note: '', location: null, payTerm: null, archived: false, createdAt: nowISO(), updatedAt: nowISO(), createdBy: a.by, demo: true }));
    const counters = { ...(S.kv.counters || { tx: 1000, exp: 0, stmt: 0 }) };
    const ops = [];
    const mk = (ci, type, amount, n, extra = {}) => {
      counters.tx = (counters.tx || 1000) + 1;
      const t = { id: uid(), ref: counters.tx, contactId: people[ci].id, type, currency: cur, amount, effect: effectFor(type, amount), occurredAt: day(n), createdAt: day(n), dueDate: extra.dueDate || null, note: extra.note || '', status: 'active', createdBy: a.by, device: a.device, attachmentCount: 0, demo: true };
      if (extra.installments) { t.installments = extra.installments; t.dueDate = extra.installments[0].due; }
      ops.push({ store: 'txs', op: 'add', value: t });
    };
    mk(0, 'debt_me', 150000, -40, { note: names.n1, dueDate: dk(-10) });
    mk(0, 'received', 50000, -12);
    mk(1, 'debt_me', 90000, -20, { note: names.n2, installments: [{ due: dk(-5), amount: 30000 }, { due: dk(25), amount: 30000 }, { due: dk(55), amount: 30000 }] });
    mk(2, 'debt_on', 240000, -15, { note: names.n3, dueDate: dk(15) });
    mk(2, 'paid', 100000, -3);
    for (const c of people) ops.unshift({ store: 'contacts', op: 'add', value: c });
    ops.push(kvOp('counters', counters), auditOp('demo.load', 'settings', 'demo', {}));
    await db.writeBatch(ops);
    await load();
  });
}

export function clearDemo() {
  return serial(async () => {
    assertCan('settings');
    const ids = new Set([...S.contacts.values()].filter((c) => c.demo).map((c) => c.id));
    const ops = [];
    for (const id of ids) ops.push({ store: 'contacts', op: 'delete', key: id });
    for (const t of S.txs.values()) if (t.demo || ids.has(t.contactId)) ops.push({ store: 'txs', op: 'delete', key: t.id });
    for (const c of S.closures.values()) if (ids.has(c.contactId)) ops.push({ store: 'closures', op: 'delete', key: c.id });
    const gone = new Set(ops.filter((o) => o.store === 'txs').map((o) => o.key));
    for (const x of S.attachments.values()) if (gone.has(x.ownerId)) ops.push({ store: 'attachments', op: 'delete', key: x.id });
    for (const u of S.undo) if (u.entries?.some((e) => (e.store === 'txs' && ids.has((e.after || e.before)?.contactId)) || (e.store === 'contacts' && ids.has(e.key)))) ops.push({ store: 'undo', op: 'delete', key: u.id });
    ops.push(auditOp('demo.clear', 'settings', 'demo', {}));
    await db.writeBatch(ops);
    await load();
  });
}

// ---------- المصاريف المشتركة ----------
export function members({ all = false } = {}) { return (S.kv.members || []).filter((m) => all || !m.archived); }
export function memberName(id) {
  if (id === ME) return sharedCfg().meName || 'أنا';
  return (S.kv.members || []).find((m) => m.id === id)?.name || '؟';
}
export function memberSettles() { return S.kv.memberSettles || []; }

/** يتحقق من التقسيم ويعيد { payer, mode, shares, values } أو null */
function cleanSplit(split, amount) {
  if (!split) return null;
  const ids = new Set([ME, ...(S.kv.members || []).map((m) => m.id)]);
  if (!ids.has(split.payer)) fail('اختر من دفع المبلغ');
  const parts = (split.parts || []).filter((p) => ids.has(p.m));
  const r = computeShares(amount, split.mode, parts);
  if (!r.ok) fail(r.error);
  const out = { payer: split.payer, mode: ['equal', 'amount', 'percent'].includes(split.mode) ? split.mode : 'equal', shares: r.shares };
  if (out.mode !== 'equal') out.values = parts.map((p) => ({ m: p.m, value: p.value }));
  // مصروف لي وحدي ليس مشتركًا
  if (r.shares.length === 1 && r.shares[0].m === ME && split.payer === ME) return null;
  return out;
}

export function saveMember({ id, name, phone }) {
  return serial(async () => {
    assertCan('expense.create');
    if (!name || !name.trim()) fail('اكتب الاسم');
    const list = [...(S.kv.members || [])];
    const nn = norm(name);
    if (nn === norm('أنا') || (sharedCfg().meName && nn === norm(sharedCfg().meName)) || list.some((m) => m.id !== id && !m.archived && norm(m.name) === nn)) fail('يوجد شخص بهذا الاسم في المصاريف المشتركة');
    let rec;
    const i = id ? list.findIndex((m) => m.id === id) : -1;
    if (i >= 0) { rec = { ...list[i], name: name.trim(), phone: (phone || '').trim() }; list[i] = rec; }
    else { rec = { id: uid(), name: name.trim(), phone: (phone || '').trim(), archived: false, createdAt: nowISO() }; list.push(rec); }
    await commit([kvOp('members', list), auditOp(i >= 0 ? 'member.edit' : 'member.create', 'member', rec.id, { after: rec })], () => { S.kv.members = list; }, { kind: i >= 0 ? 'member.edit' : 'member.create', name: rec.name });
    return rec;
  });
}

export function archiveMember(id, archived = true) {
  return serial(async () => {
    assertCan('expense.create');
    const list = [...(S.kv.members || [])];
    const i = list.findIndex((m) => m.id === id);
    if (i < 0) fail('الشخص غير موجود');
    if (archived) {
      const B = memberBalances([...S.expenses.values()], memberSettles())[id] || {};
      if (Object.values(B).some((r) => r.net !== 0)) fail('رصيده ليس صفرًا. سجّل التسوية أولًا.');
    }
    list[i] = { ...list[i], archived: !!archived };
    await commit([kvOp('members', list), auditOp('member.archive', 'member', id, {})], () => { S.kv.members = list; }, { kind: 'member.archive', name: list[i].name });
  });
}

/** تسوية بين شخصين في المصاريف المشتركة: from يدفع إلى to */
export function addMemberSettle({ from, to, amount, currency, note, occurredAt }) {
  return serial(async () => {
    assertCan('expense.create');
    const ids = new Set([ME, ...(S.kv.members || []).map((m) => m.id)]);
    if (!ids.has(from) || !ids.has(to) || from === to) fail('اختر شخصين مختلفين');
    if (!CUR[currency]) fail('اختر العملة');
    if (!Number.isSafeInteger(amount) || amount <= 0) fail('أدخل مبلغًا أكبر من صفر');
    const counters = nextCounter('mset', 0);
    const rec = { id: uid(), ref: counters.mset, from, to, amount, currency, note: (note || '').trim(), occurredAt: occurredAt || nowISO(), createdAt: nowISO(), status: 'active', by: actor().by };
    const list = [rec, ...memberSettles()];
    await commit([kvOp('counters', counters), kvOp('memberSettles', list), auditOp('member.settle', 'member', rec.id, { after: rec })], () => { S.kv.counters = counters; S.kv.memberSettles = list; },
      { kind: 'member.settle', amount, currency, name: `${memberName(from)} ← ${memberName(to)}` });
    return rec;
  });
}

export function voidMemberSettle(id) {
  return serial(async () => {
    assertCan('expense.void');
    const list = memberSettles().map((x) => (x.id === id ? { ...x, status: 'void', voidedAt: nowISO() } : x));
    await commit([kvOp('memberSettles', list), auditOp('member.settle.void', 'member', id, {})], () => { S.kv.memberSettles = list; }, { kind: 'member.settle.void' });
  });
}

let splitCache = { ver: -1, data: null };
export function splitBalances() {
  if (splitCache.ver !== S.ver) splitCache = { ver: S.ver, data: memberBalances([...S.expenses.values()], memberSettles()) };
  return splitCache.data;
}

// ---------- دفتر المصاريف المشترك (تقسيم إجمالي الشهر على الأسماء) ----------
export function sharedCfg() { return S.kv.shared || { months: {}, lockedThrough: '', cash: true, meName: '' }; }
export function sharedPays() { return S.kv.sharedPays || []; }
/** أسماء الشهر، أو [] إن لم يكن فيه تقسيم */
export function monthNames(key) { return namesOf(sharedCfg().months, key) || []; }
export function monthLocked(key) { return isLocked(sharedCfg(), key); }

let sharedCache = { ver: -1, until: '', data: null };
/** حساب كل الشهور حتى الشهر الحالي (أو الشهر المطلوب إن كان بعده) */
export function sharedLedger(upto = '') {
  const now = monthKey();
  const until = upto > now ? upto : now;
  if (sharedCache.ver !== S.ver || sharedCache.until !== until) {
    sharedCache = { ver: S.ver, until, data: sharedBook({ expenses: S.expenses.values(), pays: sharedPays(), cfg: sharedCfg(), until }) };
  }
  return sharedCache.data;
}
/** حساب شهر واحد، أو null إن لم يكن فيه تقسيم ولا رصيد منقول */
export function sharedMonth(key) {
  const m = sharedLedger(key).get(key);
  if (!m) return null;
  return m.names.length || Object.values(m.cur).some((x) => Object.values(x.rows).some((r) => r.net || r.in || r.out)) ? m : null;
}

function assertMonthOpen(isoOrKey) {
  const k = isMonthKey(isoOrKey) ? isoOrKey : monthKey(new Date(isoOrKey));
  if (monthLocked(k)) fail('هذا الشهر مقفل. افتحه أولًا من صفحة المصاريف.');
}
/** من دفع المصروف من جيبه، ومن لا يُحسب عليه */
function cleanPayer(input) {
  const ids = new Set([ME, ...(S.kv.members || []).map((m) => m.id)]);
  const out = {};
  if (input.payer && input.payer !== 'box') {
    if (!ids.has(input.payer)) fail('اختر من دفع المبلغ');
    out.payer = input.payer;
    out.cash = false; // دُفع من جيب شخص، فلا يُخصم من الصندوق
  }
  const skip = [...new Set(input.skip || [])].filter((m) => ids.has(m));
  if (skip.length) out.skip = skip;
  return out;
}
export const PAY_METHODS = ['cash', 'card', 'bank'];
/** طريقة الدفع (النقد وحده يُخصم من الصندوق) واسم من دُفع له */
function cleanMethod(e, input) {
  if (!e.payer && (input.method === 'card' || input.method === 'bank')) { e.method = input.method; e.cash = false; }
  const payee = String(input.payee || '').trim().slice(0, 80);
  if (payee) e.payee = payee;
}
/** الشهور التي فيها مصاريف أو دفعات */
function activeMonths() {
  const out = new Set();
  for (const e of S.expenses.values()) if (e.status === 'active' && !e.personal) out.add(monthKey(new Date(e.occurredAt)));
  for (const p of sharedPays()) if (p.status !== 'void') out.add(p.month);
  return out;
}
/** للشخص دفعات أو مصاريف دفعها من جيبه في هذا الشهر؟ */
export function busyInMonth(id, key) {
  return sharedPays().some((p) => p.status !== 'void' && p.month === key && p.m === id)
    || [...S.expenses.values()].some((e) => e.status === 'active' && e.payer === id && monthKey(new Date(e.occurredAt)) === key);
}

/** تحديد أسماء الشهر. قائمة فارغة توقف التقسيم من هذا الشهر */
export function setMonthNames(key, names) {
  return serial(async () => {
    assertCan('expense.create');
    if (!isMonthKey(key)) fail('التاريخ غير صحيح');
    assertMonthOpen(key);
    const ids = new Set([ME, ...(S.kv.members || []).map((m) => m.id)]);
    const list = [...new Set(names)].filter((m) => ids.has(m));
    for (const m of monthNames(key)) if (!list.includes(m) && busyInMonth(m, key)) fail('«{name}» له حركات في هذا الشهر، فلا يمكن إخراجه منه.', null, { name: memberName(m) });
    const before = S.kv.shared || null;
    const cfg = sharedCfg();
    let next = { ...cfg, months: withNames(cfg.months, key, list, activeMonths()) };
    // إيقاف قبل أي استعمال: تعود المصاريف عادية كأن التقسيم لم يبدأ
    if (!list.length && Object.keys(next.months).length === 1 && !sharedPays().some((p) => p.status !== 'void')) next = { ...next, months: {} };
    await commit([kvOp('shared', next), auditOp('shared.names', 'member', key, { before, after: next })], () => { S.kv.shared = next; }, { kind: 'shared.names', name: key });
    return list;
  });
}

export function saveSharedCfg(patch) {
  return serial(async () => {
    assertCan('expense.create');
    const next = { ...sharedCfg() };
    if ('meName' in patch) next.meName = String(patch.meName || '').trim().slice(0, 60);
    if ('cash' in patch) next.cash = !!patch.cash;
    if (next.meName && members().some((m) => norm(m.name) === norm(next.meName))) fail('يوجد شخص بهذا الاسم في المصاريف المشتركة');
    await commit([kvOp('shared', next)], () => { S.kv.shared = next; }, { kind: 'shared.edit' });
  });
}

/** دفعة من شخص لصندوق الشهر (in) أو استرداده مبلغًا منه (out). id موجود = تعديل */
export function saveSharedPay({ id, m, amount, currency, kind = 'in', month, note, occurredAt }) {
  return serial(async () => {
    assertCan('expense.create');
    if (m !== ME && !(S.kv.members || []).some((x) => x.id === m)) fail('اختر الشخص');
    if (!CUR[currency]) fail('اختر العملة');
    if (!Number.isSafeInteger(amount) || amount <= 0) fail('أدخل مبلغًا أكبر من صفر');
    if (!isMonthKey(month)) fail('التاريخ غير صحيح');
    if (!namesOf(sharedCfg().months, month)) fail('لم يبدأ التقسيم في هذا الشهر');
    const list = sharedPays();
    const before = id ? list.find((x) => x.id === id) : null;
    if (id && (!before || before.status === 'void')) fail('الدفعة غير موجودة');
    if (before) assertMonthOpen(before.month);
    assertMonthOpen(month);
    const at = occurredAt || (before ? before.occurredAt : nowISO());
    if (isNaN(new Date(at))) fail('التاريخ غير صحيح');
    const counters = before ? null : nextCounter('spay', 0);
    const rec = { ...(before || { id: uid(), ref: counters.spay, createdAt: nowISO(), createdBy: actor().by, status: 'active' }), m, amount, currency, kind: kind === 'out' ? 'out' : 'in', month, note: (note || '').trim(), occurredAt: at };
    if (before) rec.editedAt = nowISO();
    const next = before ? list.map((x) => (x.id === id ? rec : x)) : [rec, ...list];
    const k = before ? 'shared.pay.edit' : 'shared.pay';
    await commit([...(counters ? [kvOp('counters', counters)] : []), kvOp('sharedPays', next), auditOp(k, 'member', rec.id, { before, after: rec })], () => { if (counters) S.kv.counters = counters; S.kv.sharedPays = next; }, { kind: k, amount, currency, name: memberName(m) });
    return rec;
  });
}

export function voidSharedPay(id) {
  return serial(async () => {
    assertCan('expense.void');
    const before = sharedPays().find((x) => x.id === id);
    if (!before || before.status === 'void') fail('الدفعة غير موجودة');
    assertMonthOpen(before.month);
    const next = sharedPays().map((x) => (x.id === id ? { ...x, status: 'void', voidedAt: nowISO() } : x));
    await commit([kvOp('sharedPays', next), auditOp('shared.pay.void', 'member', id, { before })], () => { S.kv.sharedPays = next; }, { kind: 'shared.pay.void', amount: before.amount, currency: before.currency, name: memberName(before.m) });
  });
}

/** إقفال الشهر (وما قبله) أو فتحه (وما بعده) */
export function lockMonth(key, on = true) {
  return serial(async () => {
    assertCan('expense.void');
    if (!isMonthKey(key)) fail('التاريخ غير صحيح');
    const next = { ...sharedCfg(), lockedThrough: on ? key : shiftMonth(key, -1) };
    await commit([kvOp('shared', next), auditOp(on ? 'shared.lock' : 'shared.unlock', 'member', key, {})], () => { S.kv.shared = next; }, { kind: on ? 'shared.lock' : 'shared.unlock', name: key });
  });
}

/** حذف اسم: يُحذف نهائيًا إن لم يُستعمل، وإلا يُخفى إذا كان حسابه مسددًا */
export function removeMember(id) {
  return serial(async () => {
    assertCan('expense.create');
    const m = (S.kv.members || []).find((x) => x.id === id);
    if (!m) fail('الشخص غير موجود');
    const cfg = sharedCfg();
    const now = monthKey();
    const cur = sharedLedger().get(now);
    if (cur && Object.values(cur.cur).some((x) => (x.rows[id]?.net || 0) !== 0)) fail('رصيد «{name}» ليس صفرًا. سجّل دفعته أولًا.', null, { name: m.name });
    const old = memberBalances([...S.expenses.values()], memberSettles())[id] || {};
    if (Object.values(old).some((r) => r.net !== 0)) fail('رصيده ليس صفرًا. سجّل التسوية أولًا.');
    if (busyInMonth(id, now)) fail('«{name}» له حركات في هذا الشهر، فلا يمكن إخراجه منه.', null, { name: m.name });
    const used = sharedPays().some((p) => p.m === id) || memberSettles().some((x) => x.from === id || x.to === id)
      || [...S.expenses.values()].some((e) => e.payer === id || (e.skip || []).includes(id) || (e.split && (e.split.payer === id || e.split.shares.some((x) => x.m === id))))
      || Object.entries(cfg.months).some(([k, v]) => k < now && v.includes(id));
    // يخرج من أسماء الشهر الحالي وما بعده، والشهور السابقة تبقى كما كانت
    let months = cfg.months;
    if (monthNames(now).includes(id) && !monthLocked(now)) months = withNames(months, now, monthNames(now).filter((x) => x !== id), activeMonths());
    for (const k of Object.keys(months)) if (k > now) months = { ...months, [k]: months[k].filter((x) => x !== id) };
    const next = { ...cfg, months };
    const list = used ? S.kv.members.map((x) => (x.id === id ? { ...x, archived: true } : x)) : S.kv.members.filter((x) => x.id !== id);
    await commit([kvOp('members', list), kvOp('shared', next), auditOp('member.archive', 'member', id, { before: m })], () => { S.kv.members = list; S.kv.shared = next; }, { kind: 'member.archive', name: m.name });
  });
}

// ---------- المصاريف ----------
export function addExpense(input) {
  return serial(async () => {
    if (input.id && S.expenses.has(input.id)) return S.expenses.get(input.id);
    assertCan('expense.create');
    if (!CUR[input.currency]) fail('اختر العملة');
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) fail('أدخل مبلغًا أكبر من صفر');
    if (input.categoryId && !S.categories.has(input.categoryId)) fail('اختر التصنيف');
    const a = actor();
    const counters = nextCounter('exp', 0);
    const e = {
      id: input.id || uid(), ref: counters.exp, amount: input.amount, currency: input.currency, categoryId: input.categoryId || '',
      note: (input.note || '').trim(), occurredAt: input.occurredAt || nowISO(), createdAt: nowISO(), status: 'active',
      createdBy: a.by, device: a.device, attachmentCount: (input.attachments || []).length,
    };
    if (input.oldSyp) e.oldSyp = input.oldSyp;
    if (input.correctionOf) e.correctionOf = input.correctionOf;
    if (input.cash === false) e.cash = false;
    if (input.personal) {
      // مصروف شخصي: خارج دفتر المحل، فلا يُقسم ولا يُخصم من الصندوق ولا يمنعه إقفال الشهر
      e.personal = true;
      e.cash = false;
      cleanMethod(e, { payee: input.payee });
    } else {
      assertMonthOpen(e.occurredAt);
      const split = cleanSplit(input.split, e.amount);
      if (split) e.split = split; else Object.assign(e, cleanPayer(input));
      cleanMethod(e, input);
    }
    const ops = [kvOp('counters', counters), { store: 'expenses', op: 'add', value: e }, ...attachmentOps(input.attachments, 'expense', e.id), auditOp('expense.create', 'expense', e.id, { after: e })];
    await commit(ops, () => {
      S.kv.counters = counters;
      S.expenses.set(e.id, e);
      for (const op of ops) if (op.store === 'attachments') S.attachments.set(op.value.id, op.value);
    }, { kind: 'expense.create', ref: e.ref, amount: e.amount, currency: e.currency, name: e.note || S.categories.get(e.categoryId)?.name || '' });
    return e;
  });
}

export function voidExpense(id, reason) {
  return serial(async () => {
    assertCan('expense.void');
    const before = S.expenses.get(id);
    if (!before) fail('المصروف غير موجود');
    if (!before.personal) assertMonthOpen(before.occurredAt);
    if (!reason || !reason.trim()) fail('اكتب سبب الإلغاء');
    const next = { ...before, status: 'void', voidReason: reason.trim(), voidedAt: nowISO(), voidedBy: actor().by };
    await commit([{ store: 'expenses', op: 'put', value: next }, auditOp('expense.void', 'expense', id, { before, after: next, reason })], () => { S.expenses.set(id, next); }, { kind: 'expense.void', ref: before.ref, amount: before.amount, currency: before.currency, name: before.note || S.categories.get(before.categoryId)?.name || '' });
  });
}

export function correctExpense(id, input, reason) {
  return serial(async () => {
    assertCan('expense.void');
    const orig = S.expenses.get(id);
    if (!orig) fail('المصروف غير موجود');
    if (!reason || !reason.trim()) fail('اكتب سبب التصحيح');
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) fail('أدخل مبلغًا أكبر من صفر');
    const a = actor();
    const counters = nextCounter('exp', 0);
    const e = {
      id: uid(), ref: counters.exp, amount: input.amount, currency: input.currency, categoryId: input.categoryId || '', note: (input.note || '').trim(),
      occurredAt: input.occurredAt || orig.occurredAt, createdAt: nowISO(), status: 'active', createdBy: a.by, device: a.device, correctionOf: id, attachmentCount: orig.attachmentCount || 0,
    };
    const personal = input.personal !== undefined ? !!input.personal : !!orig.personal;
    if (!orig.personal) assertMonthOpen(orig.occurredAt);
    if (personal) {
      e.personal = true;
      e.cash = false;
      cleanMethod(e, { payee: input.payee });
    } else {
      assertMonthOpen(e.occurredAt);
      if ((input.cash !== undefined ? input.cash : orig.cash) === false) e.cash = false;
      const split = cleanSplit(input.split, e.amount);
      if (split) e.split = split; else Object.assign(e, cleanPayer(input));
      cleanMethod(e, input);
    }
    const voided = { ...orig, status: 'void', voidReason: `تصحيح: ${reason.trim()}`, voidedAt: nowISO(), voidedBy: a.by, correctedBy: e.id };
    const atts = attachmentsOf(id).map((x) => ({ ...x, ownerId: e.id, movedFrom: id }));
    await commit([
      kvOp('counters', counters), { store: 'expenses', op: 'put', value: voided }, { store: 'expenses', op: 'add', value: e },
      ...atts.map((x) => ({ store: 'attachments', op: 'put', value: x })), auditOp('expense.correct', 'expense', id, { before: orig, after: e, reason }),
    ], () => {
      S.kv.counters = counters; S.expenses.set(id, voided); S.expenses.set(e.id, e);
      for (const x of atts) S.attachments.set(x.id, x);
    }, { kind: 'expense.correct', ref: e.ref, amount: e.amount, currency: e.currency, name: e.note || S.categories.get(e.categoryId)?.name || '' });
    return e;
  });
}

export function saveCategory({ id, name, icon, key }) {
  return serial(async () => {
    assertCan('settings');
    if (!name || !name.trim()) fail('اكتب اسم التصنيف');
    const before = id ? S.categories.get(id) : null;
    const rec = before ? { ...before, name: name.trim(), icon: icon || before.icon, renamed: true } : { id: uid(), ...(key ? { key } : {}), name: name.trim(), icon: icon || 'tag', order: S.categories.size, archived: false, createdAt: nowISO() };
    await commit([{ store: 'categories', op: 'put', value: rec }, auditOp(before ? 'category.edit' : 'category.create', 'category', rec.id, { before, after: rec })], () => { S.categories.set(rec.id, rec); }, { kind: before ? 'category.edit' : 'category.create', name: rec.name });
    return rec;
  });
}

export function archiveCategory(id, archived) {
  return serial(async () => {
    assertCan('settings');
    const before = S.categories.get(id);
    if (!before) return;
    const rec = { ...before, archived: !!archived };
    await commit([{ store: 'categories', op: 'put', value: rec }, auditOp('category.archive', 'category', id, {})], () => { S.categories.set(id, rec); }, { kind: 'category.archive', name: rec.name });
  });
}

/** book: 'shop' مصاريف المحل فقط، 'personal' الشخصية فقط، وبدونه الكل */
export function expensesIn(startISO, endISO, { includeVoid = false, book } = {}) {
  const u = session();
  return [...S.expenses.values()]
    .filter((e) => (includeVoid || e.status !== 'void') && (!startISO || e.occurredAt >= startISO) && (!endISO || e.occurredAt <= endISO) && (!book || (book === 'personal') === !!e.personal))
    .filter((e) => u.role === 'owner' || e.createdBy === u.userId)
    .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
}

// ---------- ميزانية المصاريف الشهرية ----------
export const budgets = () => S.kv.budgets || null;

/** حفظ الميزانية: إجمالي اختياري ومبلغ لكل تصنيف. null يلغيها */
export function saveBudgets(input) {
  return serial(async () => {
    assertCan('settings');
    let next = null;
    if (input) {
      if (!CUR[input.currency]) fail('اختر العملة');
      const ok = (v) => Number.isSafeInteger(v) && v > 0;
      const cats = {};
      for (const [id, v] of Object.entries(input.cats || {})) if (ok(v) && S.categories.has(id)) cats[id] = v;
      const total = ok(input.total) ? input.total : 0;
      if (total || Object.keys(cats).length) next = { currency: input.currency, total, cats };
    }
    await commit([kvOp('budgets', next), auditOp('budget.edit', 'settings', 'budgets', { before: S.kv.budgets || null, after: next })], () => { S.kv.budgets = next; }, { kind: 'budget.edit' });
    return next;
  });
}

// ---------- الحركات المتكررة (إيجار، راتب، قسط شهري…) ----------
export const recurringList = () => S.kv.recurring || [];

/** هل ما زال القالب صالحًا للتسجيل؟ (التصنيف أو الشخص موجود وغير مؤرشف) */
export function recurringValid(tpl) {
  if (tpl.kind === 'expense') return S.categories.has(tpl.categoryId);
  const c = S.contacts.get(tpl.contactId);
  return !!c && !c.archived;
}

export function saveRecurring(input) {
  return serial(async () => {
    assertCan('settings');
    const list = recurringList();
    const before = input.id ? list.find((x) => x.id === input.id) : null;
    if (!['expense', 'tx'].includes(input.kind)) fail('اختر نوع الحركة');
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) fail('أدخل مبلغًا أكبر من صفر');
    if (!CUR[input.currency]) fail('اختر العملة');
    if (input.kind === 'expense' && !S.categories.has(input.categoryId)) fail('اختر التصنيف');
    if (input.kind === 'tx') {
      if (!S.contacts.has(input.contactId)) fail('اختر الشخص');
      if (!USER_TYPES.includes(input.type)) fail('اختر نوع الحركة');
    }
    if (!FREQS.includes(input.freq)) fail('اختر التكرار');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.start || '')) fail('اختر تاريخ أول موعد');
    const sameSchedule = before && before.start === input.start && before.freq === input.freq;
    const rec = {
      id: before ? before.id : uid(), kind: input.kind, title: (input.title || '').trim(), amount: input.amount, currency: input.currency,
      categoryId: input.kind === 'expense' ? input.categoryId : null, contactId: input.kind === 'tx' ? input.contactId : null, type: input.kind === 'tx' ? input.type : null,
      note: (input.note || '').trim(), freq: input.freq, start: input.start, mode: input.mode === 'remind' ? 'remind' : 'auto', active: input.active !== false,
      nextDue: sameSchedule ? before.nextDue : input.start, createdAt: before ? before.createdAt : nowISO(), updatedAt: nowISO(),
    };
    // إعادة تشغيل قالب متوقف: لا تُسجَّل المواعيد التي فاتت أثناء التوقف
    if (before && !before.active && rec.active) { const today = dayKey(); while (rec.nextDue < today) rec.nextDue = nextDue(rec.nextDue, rec.freq, rec.start); }
    const next = before ? list.map((x) => (x.id === rec.id ? rec : x)) : [...list, rec];
    await commit([kvOp('recurring', next), auditOp(before ? 'recurring.edit' : 'recurring.create', 'settings', rec.id, { after: rec })], () => { S.kv.recurring = next; });
    return rec;
  });
}

export function deleteRecurring(id) {
  return serial(async () => {
    assertCan('settings');
    const next = recurringList().filter((x) => x.id !== id);
    await commit([kvOp('recurring', next), auditOp('recurring.delete', 'settings', id, {})], () => { S.kv.recurring = next; });
  });
}

function setRecurringNext(id, next) {
  return serial(async () => {
    const list = recurringList().map((x) => (x.id === id ? { ...x, nextDue: next, lastRunAt: nowISO() } : x));
    await commit([kvOp('recurring', list)], () => { S.kv.recurring = list; });
  });
}

/** تسجيل موعد واحد من قالب متكرر. الرقم المعرّف ثابت لكل موعد فلا تتكرر الحركة مهما أُعيدت المحاولة */
function createFromRecurring(tpl, date, closedReason, paidNow = false) {
  const id = `rec-${tpl.id}-${date}`;
  const [y, m, d] = date.split('-').map(Number);
  // فاتورة دُفعت قبل موعدها تُسجَّل بتاريخ اليوم
  const occurredAt = date === dayKey() || (paidNow && date > dayKey()) ? nowISO() : new Date(y, m - 1, d, 12, 0, 0).toISOString();
  const note = tpl.note || tpl.title || '';
  if (tpl.kind === 'expense') return addExpense({ id, amount: tpl.amount, currency: tpl.currency, categoryId: tpl.categoryId, note, occurredAt });
  const c = S.contacts.get(tpl.contactId);
  const isDebt = tpl.type === 'debt_me' || tpl.type === 'debt_on';
  return addTx({ id, contactId: tpl.contactId, type: tpl.type, currency: tpl.currency, amount: tpl.amount, note, occurredAt, closedReason, dueDate: isDebt ? termDue(c?.payTerm || null, date) || null : null });
}

let recBusy = false;
const recFailed = new Set(); // قوالب تلقائية تعذّر تسجيلها في هذه الجلسة: تظهر للمستخدم ليعالجها
/**
 * يسجّل القوالب «التلقائية» المستحقة بتاريخ استحقاقها (عند فتح التطبيق أو العودة إليه).
 * قوالب «التذكير» تبقى في قائمة المستحقات حتى يسجّلها المستخدم أو يتخطاها.
 */
export async function runRecurring(today = dayKey()) {
  if (recBusy || !S.session) return [];
  recBusy = true;
  const made = [];
  try {
    for (const tpl of recurringList()) {
      if (!tpl.active || tpl.mode !== 'auto' || !tpl.nextDue || tpl.nextDue > today || !recurringValid(tpl)) continue;
      const { dates, next } = dueDates(tpl, today);
      try {
        for (const d of dates) made.push({ tpl, date: d, rec: await createFromRecurring(tpl, d) });
        await setRecurringNext(tpl.id, next);
        recFailed.delete(tpl.id);
      } catch (e) { recFailed.add(tpl.id); console.warn('recurring', e); }
    }
  } finally { recBusy = false; }
  return made;
}

/** المستحقات التي تنتظر المستخدم: تذكيرات حان موعدها، وقوالب تلقائية تعذّر تسجيلها */
export function recurringPending(today = dayKey()) {
  const out = [];
  for (const tpl of recurringList()) {
    if (!tpl.active || !tpl.nextDue || tpl.nextDue > today) continue;
    if (tpl.mode === 'auto' && recurringValid(tpl) && !recFailed.has(tpl.id)) continue; // تُسجَّل تلقائيًا بعد لحظات
    out.push({ tpl, date: tpl.nextDue, more: dueDates(tpl, today, 24).dates.length - 1 });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** تسجيل أقرب موعد مستحق من قالب تذكير، أو تخطيه بلا تسجيل */
export async function settleRecurring(id, record, closedReason = 'حركة متكررة') {
  const tpl = recurringList().find((x) => x.id === id);
  if (!tpl || !tpl.nextDue) fail('الحركة المتكررة غير موجودة');
  let rec = null;
  if (record) {
    if (!recurringValid(tpl)) fail(tpl.kind === 'expense' ? 'تصنيف هذه الحركة المتكررة لم يعد موجودًا. عدّلها أولًا.' : 'صاحب هذه الحركة المتكررة مؤرشف أو محذوف. عدّلها أولًا.');
    // المستخدم يؤكد التسجيل بنفسه، فلا يمنعه أن الموعد يسبق آخر تصفير للحساب
    rec = await createFromRecurring(tpl, tpl.nextDue, closedReason, true);
  }
  await setRecurringNext(id, nextDue(tpl.nextDue, tpl.freq, tpl.start));
  return rec;
}

// ---------- أسعار الصرف الحالية وتحويل العملة ----------
/** السعر الحالي لزوج عملتين بصيغة «1 الأقوى = السعر الأخرى» */
export function currentRate(a, b) { return a && b && a !== b ? (S.kv.rates || {})[pairKey(a, b)] || '' : ''; }

export function setRate(a, b, rateText) {
  return serial(async () => {
    assertCan('settings');
    if (!CUR[a] || !CUR[b] || a === b) fail('اختر عملتين مختلفتين');
    const r = parseRate(rateText || '');
    if (!r.ok) fail(r.error);
    const rates = { ...(S.kv.rates || {}), [pairKey(a, b)]: r.text };
    const ratesAt = { ...(S.kv.ratesAt || {}), [pairKey(a, b)]: nowISO() };
    await commit([kvOp('rates', rates), kvOp('ratesAt', ratesAt), auditOp('rates.edit', 'settings', pairKey(a, b), { after: { rate: r.text } })], () => { S.kv.rates = rates; S.kv.ratesAt = ratesAt; }, { kind: 'rate.set', pair: pairKey(a, b), rate: r.text });
  });
}

export function exchangesList({ includeDeleted = false } = {}) {
  return [...S.exchanges.values()].filter((x) => includeDeleted || x.status !== 'deleted').sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
}

/** تاريخ آخر تحديث للسعر الحالي (أو آخر استخدام له) */
export function rateUpdatedAt(a, b) {
  if (!a || !b || a === b) return null;
  const k = pairKey(a, b);
  let at = (S.kv.ratesAt || {})[k] || null;
  if (!at) for (const x of S.exchanges.values()) if (x.status !== 'deleted' && pairKey(x.from, x.to) === k && (!at || x.occurredAt > at)) at = x.occurredAt;
  return at;
}

/** آخر الأسعار المستخدمة لزوج عملتين (من عمليات الصرف والدفع بعملة مختلفة)، بلا تكرار */
export function rateHistory(a, b, limit = 5) {
  if (!a || !b || a === b) return [];
  const k = pairKey(a, b);
  const all = [];
  for (const x of S.exchanges.values()) if (x.status !== 'deleted' && pairKey(x.from, x.to) === k) all.push({ rate: x.rate, at: x.occurredAt });
  for (const t of S.txs.values()) if (t.status === 'active' && t.rate && t.payCurrency && pairKey(t.payCurrency, t.currency) === k) all.push({ rate: t.rate, at: t.occurredAt });
  all.sort((x, y) => (x.at < y.at ? 1 : -1));
  const out = [];
  const seen = new Set();
  for (const r of all) { if (seen.has(r.rate)) continue; seen.add(r.rate); out.push(r); if (out.length >= limit) break; }
  return out;
}

/** الرصيد الافتتاحي للعملات الأجنبية (لحساب أرباح الصرف) */
export function fxOpening() { return S.kv.fxOpening || {}; }
export function setFxOpening(cur, qty, rate) {
  return serial(async () => {
    assertCan('exchange');
    if (!CUR[cur]) fail('اختر العملة');
    const next = { ...(S.kv.fxOpening || {}) };
    if (!qty) delete next[cur];
    else {
      if (!Number.isSafeInteger(qty) || qty < 0) fail('أدخل مبلغًا صحيحًا');
      const r = parseRate(rate || '');
      if (!r.ok) fail(r.error);
      next[cur] = { qty, rate: r.text };
    }
    await commit([kvOp('fxOpening', next), auditOp('fx.opening', 'settings', cur, { after: next[cur] || null })], () => { S.kv.fxOpening = next; }, { kind: 'fx.opening', currency: cur, amount: qty || 0 });
  });
}

let fxCache = { ver: -1, nat: '', data: null };
/** دفتر أرباح الصرف (مخزّن حتى يتغير شيء) */
export function fxBook() {
  const nat = activeCurrencies()[0];
  if (fxCache.ver !== S.ver || fxCache.nat !== nat) fxCache = { ver: S.ver, nat, data: fxLedger([...S.exchanges.values()], nat, fxOpening()) };
  return { national: nat, ...fxCache.data };
}

/** إجمالي أرباح الصرف خلال فترة */
export function fxProfit(startISO, endISO) {
  const b = fxBook();
  let pnl = 0;
  let count = 0;
  let unmatched = 0;
  for (const x of S.exchanges.values()) {
    if (x.status === 'deleted') continue;
    if ((startISO && x.occurredAt < startISO) || (endISO && x.occurredAt > endISO)) continue;
    const r = b.byId[x.id];
    count++;
    if (r) { pnl += r.pnl; if (r.unmatched) unmatched++; }
  }
  return { pnl, count, unmatched, national: b.national };
}

/** تحويل عملة (صرف): من عملة إلى أخرى بسعر قابل للتعديل، ويُحفظ كقيد صرف في السجل */
export function addExchange(input) {
  return serial(async () => {
    if (input.id && S.exchanges.has(input.id)) return S.exchanges.get(input.id);
    assertCan('exchange');
    const { from, to } = input;
    if (!CUR[from] || !CUR[to]) fail('اختر العملتين');
    if (from === to) fail('اختر عملتين مختلفتين');
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) fail('أدخل مبلغًا أكبر من صفر');
    const r = parseRate(input.rate || '');
    if (!r.ok) fail(r.error);
    const fee = input.fee && (input.fee.bp || input.fee.cents) ? (input.fee.mode === 'pct' ? { mode: 'pct', bp: input.fee.bp } : { mode: 'fixed', cents: input.fee.cents }) : null;
    const step = ROUND_STEPS.includes(input.step) ? input.step : 0;
    const calc = solveExchange({ derive: 'result', amount: input.amount, rate: r.text, from, to, fee, step });
    if (calc.error) fail(calc.error);
    let result = calc.result;
    if (Number.isSafeInteger(input.result) && input.result > 0) {
      // الناتج كما كتبه المستخدم، بشرط أن يتوافق مع السعر
      const tol = Math.max(2, step, Math.round(input.result * 0.0002));
      if (Math.abs(input.result - calc.result) > tol) fail('الناتج لا يتوافق مع المبلغ وسعر الصرف');
      result = input.result;
    }
    if (!result || result <= 0) fail('الناتج صفر. تحقق من المبلغ وسعر الصرف.');
    const occurredAt = input.occurredAt || nowISO();
    if (isNaN(new Date(occurredAt))) fail('التاريخ غير صحيح');
    const a = actor();
    const counters = nextCounter('exch', 0);
    const x = {
      id: input.id || uid(), ref: counters.exch, from, to, amount: input.amount, rate: r.text, result,
      note: (input.note || '').trim(), occurredAt, createdAt: nowISO(), status: 'active', createdBy: a.by, device: a.device,
    };
    if (fee) x.fee = { ...fee, amount: Math.max(0, Math.min(result, fee.mode === 'pct' ? Math.round((calc.gross * fee.bp) / 10000) : fee.cents)) };
    if (step) x.step = step;
    if (input.contactId && S.contacts.has(input.contactId)) x.contactId = input.contactId;
    const ops = [kvOp('counters', counters), { store: 'exchanges', op: 'add', value: x }, auditOp('exchange.create', 'exchange', x.id, { after: x })];
    let rates = null;
    let ratesAt = null;
    if (input.updateRate || !currentRate(from, to)) {
      rates = { ...(S.kv.rates || {}), [pairKey(from, to)]: r.text };
      ratesAt = { ...(S.kv.ratesAt || {}), [pairKey(from, to)]: nowISO() };
      ops.push(kvOp('rates', rates), kvOp('ratesAt', ratesAt));
    }
    await commit(ops, () => {
      S.kv.counters = counters;
      S.exchanges.set(x.id, x);
      if (rates) { S.kv.rates = rates; S.kv.ratesAt = ratesAt; }
    }, { kind: 'exchange.create', ref: x.ref, amount: x.amount, currency: from, to, result });
    return x;
  });
}

export function deleteExchange(id) {
  return serial(async () => {
    assertCan('exchange');
    const before = S.exchanges.get(id);
    if (!before) fail('العملية غير موجودة');
    if (before.status === 'deleted') return before;
    const next = { ...before, status: 'deleted', deletedAt: nowISO(), deletedBy: actor().by };
    await commit([{ store: 'exchanges', op: 'put', value: next }, auditOp('exchange.delete', 'exchange', id, { before, after: next })], () => { S.exchanges.set(id, next); },
      { kind: 'exchange.delete', ref: before.ref, amount: before.amount, currency: before.from, to: before.to, result: before.result });
    return next;
  });
}

// ---------- إصدارات الكشوف ----------
// ======================= الصندوق =======================
// رصيد النقد الموجود في المحل لكل عملة: يبدأ بمبلغ يعدّه المستخدم، ثم تُضاف إليه كل حركة نقدية بعد ذلك:
// قبض نقدي (+)، صرف نقدي (−)، المصاريف (−)، تحويل العملة (− من عملة و+ للأخرى)، والإيداع والسحب والجرد اليدوي.
const IN_TYPES = new Set(['received', 'debt_on', 'cash_me']);
const OUT_TYPES = new Set(['paid', 'debt_me', 'cash_on']);
/** اتجاه الحركة في الصندوق: 1 يدخل، −1 يخرج، 0 لا تمرّ به */
export const cashSign = (type) => (IN_TYPES.has(type) ? 1 : OUT_TYPES.has(type) ? -1 : 0);
export function cashbox() { return S.kv.cashbox && S.kv.cashbox.startedAt ? S.kv.cashbox : null; }
export function cashMoves() { return S.kv.cashMoves || []; }
/** هل تمرّ الحركة بالصندوق؟ القبض والتسديد نقدًا افتراضيًا، والديون (بضاعة أو قرض) والبيع النقدي لا، ما لم يغيّرها المستخدم */
export function txCash(t) { return typeof t.cash === 'boolean' ? t.cash : t.type === 'received' || t.type === 'paid'; }
export function expenseCash(e) { return e.cash !== false && !e.personal; }

let cashCache = { ver: -1, data: null };
export function cashLedger() {
  if (cashCache.ver === S.ver && cashCache.data) return cashCache.data;
  const box = cashbox();
  const bal = {};
  const entries = [];
  if (box) {
    const from = box.startedAt;
    const add = (e) => { if (!e.amount) return; bal[e.currency] = (bal[e.currency] || 0) + e.amount; entries.push(e); };
    for (const [cur, v] of Object.entries(box.opening || {})) bal[cur] = (bal[cur] || 0) + (v || 0);
    for (const t of S.txs.values()) {
      if (t.status !== 'active' || t.occurredAt < from) continue;
      // ما دُفع نقدًا عند الشراء بالدين: يدخل الصندوق من العميل ويخرج منه للمورد، إذا اختار المستخدم ذلك
      if (t.paidNow && t.nowBox) add({ src: 'tx', id: t.id, at: t.occurredAt, currency: t.currency, amount: (t.type === 'debt_me' ? 1 : -1) * t.paidNow, contactId: t.contactId, type: t.type, note: t.note });
      if (!txCash(t)) continue;
      const sign = cashSign(t.type);
      if (!sign) continue;
      add({ src: 'tx', id: t.id, at: t.occurredAt, currency: t.payCurrency || t.currency, amount: sign * (t.payAmount || t.amount), contactId: t.contactId, type: t.type, note: t.note });
    }
    for (const e of S.expenses.values()) {
      if (e.status !== 'active' || e.occurredAt < from || !expenseCash(e)) continue;
      add({ src: 'expense', id: e.id, at: e.occurredAt, currency: e.currency, amount: -e.amount, categoryId: e.categoryId, note: e.note });
    }
    for (const x of S.exchanges.values()) {
      if (x.status === 'deleted' || x.occurredAt < from) continue;
      add({ src: 'exchange', id: x.id, at: x.occurredAt, currency: x.from, amount: -x.amount, other: x.to, note: x.note });
      add({ src: 'exchange', id: x.id, at: x.occurredAt, currency: x.to, amount: x.result, other: x.from, note: x.note });
    }
    if (sharedCfg().cash !== false) {
      for (const p of sharedPays()) {
        if (p.status === 'void' || p.occurredAt < from) continue;
        add({ src: 'shared', id: p.id, at: p.occurredAt, currency: p.currency, amount: p.kind === 'out' ? -p.amount : p.amount, member: p.m, note: p.note });
      }
    }
    for (const m of cashMoves()) {
      if (m.status === 'void' || m.occurredAt < from) continue;
      add({ src: 'move', id: m.id, at: m.occurredAt, currency: m.currency, amount: m.amount, kind: m.kind, note: m.note });
    }
    entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }
  cashCache = { ver: S.ver, data: { box, bal, entries } };
  return cashCache.data;
}

/** بدء الصندوق (أو البدء من جديد) بالمبلغ الموجود فعلًا الآن لكل عملة */
export function startCashbox(opening) {
  return serial(async () => {
    assertCan('settings');
    const clean = {};
    for (const [cur, v] of Object.entries(opening || {})) {
      if (!CUR[cur]) continue;
      if (!Number.isSafeInteger(v) || v < 0) fail('أدخل مبلغًا صحيحًا');
      clean[cur] = v;
    }
    const before = S.kv.cashbox || null;
    const next = { startedAt: nowISO(), opening: clean, ...(before?.low ? { low: before.low } : {}) };
    await commit([kvOp('cashbox', next), auditOp('cash.start', 'settings', 'cashbox', { before, after: next })], () => { S.kv.cashbox = next; }, { kind: 'cash.start', amounts: clean });
    return next;
  });
}

/** حد التنبيه: إن نزل رصيد العملة عنه يُنبَّه المستخدم. صفر = بلا تنبيه */
export function setCashLow(currency, cents) {
  return serial(async () => {
    assertCan('settings');
    const box = cashbox();
    if (!box) fail('ابدأ الصندوق أولًا');
    if (!CUR[currency]) fail('اختر العملة');
    if (!Number.isSafeInteger(cents) || cents < 0) fail('أدخل مبلغًا صحيحًا');
    if ((box.low?.[currency] || 0) === cents) return;
    const low = { ...(box.low || {}) };
    if (cents) low[currency] = cents; else delete low[currency];
    const next = { ...box, low };
    if (!Object.keys(low).length) delete next.low;
    await commit([kvOp('cashbox', next), auditOp('cash.low', 'settings', 'cashbox', { before: box, after: next })], () => { S.kv.cashbox = next; }, { kind: 'cash.low', amount: cents, currency });
  });
}
/** العملات التي نزل رصيد صندوقها الآن عن حد التنبيه */
export function cashLowNow() {
  const L = cashLedger();
  const low = L.box?.low || {};
  return Object.keys(low).filter((c) => (L.bal[c] || 0) < low[c]);
}

/** إيداع أو سحب يدوي، أو تسوية جرد (kind: in | out | adjust) */
export function addCashMove({ kind, amount, currency, note, occurredAt }) {
  return serial(async () => {
    assertCan('expense.create');
    if (!cashbox()) fail('ابدأ الصندوق أولًا');
    if (!['in', 'out', 'adjust'].includes(kind)) fail('نوع العملية غير صحيح');
    if (!CUR[currency]) fail('اختر العملة');
    if (!Number.isSafeInteger(amount) || amount === 0 || (kind !== 'adjust' && amount < 0)) fail('أدخل مبلغًا أكبر من صفر');
    const at = occurredAt || nowISO();
    if (isNaN(new Date(at))) fail('التاريخ غير صحيح');
    const a = actor();
    const m = { id: uid(), kind, amount: kind === 'out' ? -Math.abs(amount) : kind === 'in' ? Math.abs(amount) : amount, currency, note: (note || '').trim(), occurredAt: at, createdAt: nowISO(), createdBy: a.by, status: 'active' };
    const next = [...cashMoves(), m];
    await commit([kvOp('cashMoves', next), auditOp(`cash.${kind}`, 'settings', m.id, { after: m })], () => { S.kv.cashMoves = next; }, { kind: `cash.${kind}`, amount: Math.abs(m.amount), currency });
    return m;
  });
}

/** جرد الصندوق: يُدخل المستخدم المبلغ الموجود فعلًا، فيُسجَّل الفرق تسوية */
export function countCash(currency, actual, note = 'جرد الصندوق') {
  if (!Number.isSafeInteger(actual) || actual < 0) return Promise.reject(new Error('أدخل المبلغ الموجود فعلًا'));
  const diff = actual - (cashLedger().bal[currency] || 0);
  if (!diff) return Promise.resolve(null);
  return addCashMove({ kind: 'adjust', amount: diff, currency, note });
}

export function voidCashMove(id) {
  return serial(async () => {
    assertCan('expense.void');
    const list = cashMoves();
    const m = list.find((x) => x.id === id);
    if (!m) fail('العملية غير موجودة');
    const next = list.map((x) => (x.id === id ? { ...x, status: 'void', voidedAt: nowISO() } : x));
    await commit([kvOp('cashMoves', next), auditOp('cash.void', 'settings', id, { before: m })], () => { S.kv.cashMoves = next; }, { kind: 'cash.void', amount: Math.abs(m.amount), currency: m.currency });
  });
}

export function logStatement(meta) {
  return serial(async () => {
    assertCan('statement.export');
    const counters = nextCounter('stmt', 0);
    const rec = { id: uid(), ref: counters.stmt, createdAt: nowISO(), by: actor().by, ...meta };
    await commit([kvOp('counters', counters), { store: 'statements', op: 'add', value: rec }, auditOp('statement.export', 'statement', rec.id, { after: { contactId: meta.contactId, period: meta.periodLabel, format: meta.format } })], () => { S.kv.counters = counters; });
    return rec;
  });
}

export function peekStatementRef() {
  return ((S.kv.counters || {}).stmt || 0) + 1;
}

// ---------- سجل التدقيق ----------
export async function loadAudit() {
  assertCan('audit.view');
  const list = await db.getAll('audit');
  return list.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export async function auditFor(entityId) {
  const list = await db.getAll('audit');
  return list.filter((a) => a.entityId === entityId).sort((a, b) => (a.at < b.at ? -1 : 1));
}

export function addAuditEntry(action, entity, entityId, extra) {
  return serial(async () => { await db.writeBatch([auditOp(action, entity, entityId, extra)]); });
}

// ---------- الأمان والمستخدمون ----------
export function security() { return S.kv.security || { lock: false, autoLock: 1, secureScreen: false }; }
/** القفل مفعّل: يُفتح التطبيق ببصمة الجوال أو وجهك أو رمز قفل الشاشة */
export function hasLock() { const s = security(); return !!(s.lock || s.owner); }
export function employees() { return (S.kv.users || []).filter((u) => !u.deleted); }

/** الإصدارات السابقة كانت تقفل برمز خاص بالتطبيق: يتحول تلقائيًا إلى قفل الجوال ويُحذف الرمز */
export async function migrateDeviceLock() {
  const s = S.kv.security;
  if (!s || (!s.owner && s.biometric === undefined)) return false;
  const sec = { lock: !!(s.lock || s.owner), autoLock: s.autoLock ?? 1, secureScreen: !!s.secureScreen };
  await setKV('security', sec);
  await addAuditEntry('security.lock.migrate', 'security', 'owner', {});
  return true;
}

export function setDeviceLock(on) {
  return serial(async () => {
    assertCan('security');
    const sec = { lock: !!on, autoLock: security().autoLock ?? 1, secureScreen: !!security().secureScreen };
    await commit([kvOp('security', sec), auditOp(on ? 'security.lock.on' : 'security.lock.off', 'security', 'owner', {})], () => { S.kv.security = sec; });
  });
}

export function saveSecurity(patch) {
  return serial(async () => {
    assertCan('security');
    const sec = { ...security(), ...patch };
    await commit([kvOp('security', sec), auditOp('security.edit', 'security', 'owner', { after: patch })], () => { S.kv.security = sec; });
  });
}

/** بعد نجاح تحقق الجوال (أو عندما يكون قفل الشاشة متوقفًا في الجوال) */
export async function unlockApp() {
  S.session = { userId: 'owner', name: 'صاحب المحل', role: 'owner', perms: {} };
  emit();
  try { await addAuditEntry('login', 'user', 'owner', {}); } catch (_) { /* لا يمنع الفتح */ }
}

export function startOpenSession() {
  // بدون قفل: المستخدم هو صاحب المحل
  S.session = { userId: 'owner', name: 'صاحب المحل', role: 'owner', perms: {} };
}

export function logout() {
  S.session = null;
  emit();
}

// ---------- الاسترجاع ----------
/** استبدال كل البيانات ببيانات نسخة احتياطية (بعد التحقق وأخذ نسخة حماية) */
export function replaceAllData(data) {
  return serial(async () => {
    assertCan('backup');
    const keepKV = ['security', 'device', 'backupSecret', 'lockState', 'backupState', 'lastSeenVersion', 'drive'];
    const kvRecords = (data.kv || []).filter((r) => !keepKV.includes(r.k));
    // الموظفون يُسترجعون بدون رموز: يحتاجون رمزًا جديدًا
    for (const r of kvRecords) {
      if (r.k === 'users') r.v = (r.v || []).map((u) => ({ ...u, pin: null, active: false, needsPin: true }));
    }
    // ضمان عدم تكرار الأرقام المرجعية
    const maxTx = Math.max(1000, ...(data.txs || []).map((t) => t.ref || 0));
    const maxExp = Math.max(0, ...(data.expenses || []).map((e) => e.ref || 0));
    const cnt = kvRecords.find((r) => r.k === 'counters');
    const counters = { tx: maxTx, exp: maxExp, stmt: 0, ...(cnt?.v || {}) };
    counters.tx = Math.max(counters.tx, maxTx);
    counters.exp = Math.max(counters.exp, maxExp);
    const ops = [];
    for (const s of ['contacts', 'txs', 'expenses', 'categories', 'closures', 'attachments', 'audit', 'statements', 'exchanges', 'undo']) ops.push({ store: s, op: 'clear' });
    for (const k of Object.keys(S.kv)) if (!keepKV.includes(k)) ops.push({ store: 'kv', op: 'delete', key: k });
    for (const r of kvRecords) if (r.k !== 'counters') ops.push({ store: 'kv', op: 'put', value: r });
    ops.push(kvOp('counters', counters));
    for (const s of ['contacts', 'txs', 'expenses', 'categories', 'closures', 'attachments', 'audit', 'statements', 'exchanges']) {
      for (const v of data[s] || []) ops.push({ store: s, op: 'put', value: v });
    }
    await db.writeBatch(ops);
    await load();
  });
}

export function snapshotForBackup() {
  return {
    kv: Object.entries(S.kv)
      .filter(([k]) => !['security', 'backupSecret', 'lockState', 'device', 'drive'].includes(k))
      .map(([k, v]) => [k, k === 'users' ? (v || []).map((u) => ({ ...u, pin: null })) : v])
      .map(([k, v]) => ({ k, v })),
    contacts: [...S.contacts.values()],
    txs: [...S.txs.values()],
    expenses: [...S.expenses.values()],
    categories: [...S.categories.values()],
    closures: [...S.closures.values()],
    attachments: [...S.attachments.values()],
    exchanges: [...S.exchanges.values()],
  };
}

export { isActive };
