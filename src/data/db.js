// غلاف بسيط لقاعدة IndexedDB المحلية داخل التطبيق (على الجوال فقط)

const DB_NAME = 'daftar-db';
const DB_VERSION = 3;
export const STORES = ['kv', 'contacts', 'txs', 'expenses', 'categories', 'closures', 'attachments', 'audit', 'statements', 'backups', 'txsnap', 'txdirty', 'exchanges', 'undo'];
// exchanges: عمليات تحويل العملة (صرف)، undo: آخر 50 عملية قابلة للتراجع
// txsnap: نسخة مجمّعة من الحركات (1000 حركة في السجل الواحد) لفتح التطبيق بسرعة مع كثرة العمليات
// txdirty: الحركات التي تغيّرت بعد آخر تجميع

let dbp = null;

export function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) {
        if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === 'kv' ? 'k' : 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const drop = () => { dbp = null; };
      db.onversionchange = () => { db.close(); drop(); };
      db.onclose = drop; // قد يغلق النظام الاتصال والتطبيق في الخلفية (الآيفون خصوصًا): نفتحه من جديد عند أول طلب
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('تعذر فتح قاعدة البيانات'));
    req.onblocked = () => reject(new Error('قاعدة البيانات مشغولة، أغلق التطبيق وأعد فتحه'));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}

const lost = (e) => !!e && (e.name === 'InvalidStateError' || (e.name === 'UnknownError' && /connection|server lost/i.test(String(e.message))));
/** ينفّذ الطلب، وإن كان الاتصال بقاعدة البيانات قد انقطع يفتحه من جديد ويعيد المحاولة مرة واحدة (المعاملة الفاشلة لا تكتب شيئًا) */
async function withDB(run) {
  try { return await run(await openDB()); } catch (e) {
    if (!lost(e)) throw e;
    dbp = null;
    return run(await openDB());
  }
}

export async function getAll(store) {
  return withDB((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  }));
}

export async function getOne(store, key) {
  return withDB((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

/**
 * كتابة ذرّية: كل العمليات تنجح معًا أو تفشل معًا.
 * ops: [{ store, op: 'put'|'add'|'delete'|'clear', value?, key? }]
 * لا يُعلن النجاح إلا بعد اكتمال المعاملة فعليًا (oncomplete).
 */
/** كل تعديل على الحركات يُسجَّل أيضًا في سجل التغييرات ضمن نفس المعاملة */
function withTxJournal(ops) {
  if (!ops.some((o) => o.store === 'txs')) return ops;
  const out = [];
  for (const o of ops) {
    out.push(o);
    if (o.store !== 'txs') continue;
    if (o.op === 'put' || o.op === 'add') out.push({ store: 'txdirty', op: 'put', value: { id: o.value.id, v: o.value } });
    else if (o.op === 'delete') out.push({ store: 'txdirty', op: 'put', value: { id: o.key, v: null } });
    else if (o.op === 'clear') { out.push({ store: 'txsnap', op: 'clear' }); out.push({ store: 'txdirty', op: 'clear' }); }
  }
  return out;
}

export async function count(store) {
  return withDB((db) => new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).count();
    req.onsuccess = () => resolve(req.result || 0);
    req.onerror = () => reject(req.error);
  }));
}

/** قراءة سريعة لكل الحركات: من النسخة المجمّعة + التغييرات، مع تحقق من العدد. تعيد {txs, fast, dirty} */
export async function loadTxsFast() {
  try {
    const [snap, dirty, n] = await Promise.all([getAll('txsnap'), getAll('txdirty'), count('txs')]);
    const meta = snap.find((r) => r.id === 'meta');
    if (meta) {
      const m = new Map();
      for (const r of snap) if (r.rows) for (const t of r.rows) m.set(t.id, t);
      for (const d of dirty) { if (d.v) m.set(d.id, d.v); else m.delete(d.id); }
      if (m.size === n) return { txs: [...m.values()], fast: true, dirty: dirty.length };
    }
  } catch (_) { /* نرجع للقراءة الكاملة */ }
  return { txs: await getAll('txs'), fast: false, dirty: -1 };
}

/** إعادة بناء النسخة المجمّعة من الحركات الحالية (في معاملة واحدة) */
export async function writeTxSnapshot(txs) {
  const ops = [{ store: 'txsnap', op: 'clear' }, { store: 'txdirty', op: 'clear' }];
  const CH = 1000;
  for (let i = 0; i < txs.length; i += CH) ops.push({ store: 'txsnap', op: 'put', value: { id: `c${i / CH}`, rows: txs.slice(i, i + CH) } });
  ops.push({ store: 'txsnap', op: 'put', value: { id: 'meta', count: txs.length, at: new Date().toISOString() } });
  return rawBatch(ops);
}

export async function writeBatch(ops) {
  return rawBatch(withTxJournal(ops));
}

async function rawBatch(ops) {
  if (!ops.length) return;
  const stores = [...new Set(ops.map((o) => o.store))];
  return withDB((db) => new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(stores, 'readwrite', { durability: 'strict' });
    } catch (e) {
      tx = db.transaction(stores, 'readwrite');
    }
    tx.oncomplete = () => resolve();
    // عند خطأ في طلب واحد لا يكون خطأ المعاملة قد سُجّل بعد، فنأخذه من الطلب نفسه حتى تظهر الرسالة الصحيحة
    tx.onerror = (ev) => reject(normalizeError(tx.error || ev?.target?.error));
    tx.onabort = () => reject(normalizeError(tx.error || new Error('أُلغيت عملية الحفظ')));
    try {
      for (const o of ops) {
        const st = tx.objectStore(o.store);
        if (o.op === 'put') st.put(o.value);
        else if (o.op === 'add') st.add(o.value);
        else if (o.op === 'delete') st.delete(o.key);
        else if (o.op === 'clear') st.clear();
      }
    } catch (e) {
      try { tx.abort(); } catch (_) { /* ignore */ }
      reject(normalizeError(e));
    }
  }));
}

function normalizeError(e) {
  if (!e) return new Error('خطأ غير معروف في الحفظ');
  if (e.name === 'QuotaExceededError') {
    const err = new Error('مساحة التخزين على الجوال ممتلئة. احذف بعض الملفات من الجوال ثم أعد المحاولة. لم يُحفظ أي شيء من هذه العملية.');
    err.code = 'QUOTA';
    return err;
  }
  if (e.name === 'ConstraintError') {
    const err = new Error('هذه العملية محفوظة مسبقًا');
    err.code = 'DUPLICATE';
    return err;
  }
  return e instanceof Error ? e : new Error(String(e.message || e));
}

export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch (_) { /* ignore */ }
  return false;
}

export async function storageEstimate() {
  try {
    if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
  } catch (_) { /* ignore */ }
  return null;
}
