// النسخ الاحتياطي والاسترجاع
// - نسخة يومية تلقائية على الجهاز، يُحتفظ بآخر 30 نسخة ناجحة فقط بعد التحقق منها
// - نسخة يدوية «نسخ احتياطي الآن» لا تستهلك أماكن النسخ اليومية
// - تصدير نسخة كاملة (مع المرفقات الفعلية) إلى مكان يختاره صاحب المحل (Google Drive، جهاز آخر ...) دون كلمة سر
// - استرجاع آمن: تحقق، ملخص، نسخة حماية، استرجاع البيانات والمرفقات، ثم إعادة حساب الأرصدة ومقارنتها

import * as db from './db.js';
import { S, snapshotForBackup, replaceAllData, setKV, addAuditEntry, analysis } from './store.js';
import { uid, nowISO, dayKey } from '../core/util.js';
import { sha256, decryptWithPassword, readEncryptedHeader } from '../core/crypto.js';
import { writeText, readText, writeBytes, readBytes, exists, remove, copyFile, listDir, writeTemp, DATA } from '../platform/files.js';
import { balanceOf } from '../core/ledger.js';
import { sanitizeBackup } from '../core/backupcheck.js';
import { writeFileToFolder, listBackupFolder, deleteFromFolder, backupFolderOk, driveAuth, withDrive, driveUpload, driveList, driveDelete } from '../platform/native.js';

export const FORMAT = 'daftar-backup';
export const VERSION = 1;
const KEEP_DAILY = 30;
const KEEP_MANUAL = 10;
const KEEP_SAFETY = 3;
let running = null;
let appVersion = '1.0.0';
export function setBackupAppVersion(v) { appVersion = v; }

export async function listBackups() {
  const all = await db.getAll('backups');
  return all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

async function saveRec(rec) {
  await db.writeBatch([{ store: 'backups', op: 'put', value: rec }]);
}

function countsOf(d) {
  return {
    contacts: (d.contacts || []).length,
    txs: (d.txs || []).length,
    expenses: (d.expenses || []).length,
    attachments: (d.attachments || []).filter((a) => a.status !== 'unlinked').length,
    attachmentsAll: (d.attachments || []).length,
    closures: (d.closures || []).length,
  };
}

/** لقطة كاملة من البيانات (بدون كلمات مرور أو رموز) */
export async function buildSnapshot() {
  const snap = snapshotForBackup();
  const [audit, statements] = await Promise.all([db.getAll('audit'), db.getAll('statements')]);
  const data = { format: FORMAT, version: VERSION, appVersion, createdAt: nowISO(), ...snap, audit, statements };
  let until = '';
  for (const arr of [data.txs, data.expenses, data.audit]) for (const r of arr) { const v = r.createdAt || r.at || ''; if (v > until) until = v; }
  data.dataUntil = until || data.createdAt;
  const balances = {};
  const byC = {};
  for (const t of data.txs) (byC[t.contactId] = byC[t.contactId] || []).push(t);
  for (const [cid, list] of Object.entries(byC)) balances[cid] = balanceOf(list);
  data.checks = { counts: countsOf(data), balances };
  return data;
}

function stampName(iso) { return iso.replace(/[:.]/g, '-'); }

/** إنشاء نسخة محلية: kind = daily | manual | safety */
export async function createLocalBackup(kind = 'daily', onProgress) {
  if (running) return running;
  running = (async () => {
    const createdAt = nowISO();
    const rec = { id: uid(), kind, day: dayKey(), createdAt, status: 'running' };
    await saveRec(rec);
    try {
      const data = await buildSnapshot();
      const json = JSON.stringify(data);
      const hash = await sha256(json);
      const path = `backups/${kind}/${stampName(createdAt)}_${rec.id}.json`;
      await writeText(path, json);
      // التحقق: قراءة الملف من جديد ومقارنة البصمة
      const back = await readText(path);
      if ((await sha256(back)) !== hash) throw new Error('فشل التحقق من سلامة ملف النسخة');
      // المرفقات الفعلية في مستودع مشترك حسب البصمة (لا تتكرر لكل نسخة)
      const atts = data.attachments || [];
      const hashes = [];
      const missing = [];
      let attBytes = 0;
      for (let i = 0; i < atts.length; i++) {
        const a = atts[i];
        if (!a.sha256) continue;
        const pool = `backups/pool/${a.sha256}`;
        if (!(await exists(pool))) {
          if (!(await exists(a.path))) { missing.push(a.name); continue; }
          await copyFile(a.path, pool);
          const h = await sha256(await readBytes(pool));
          if (h !== a.sha256) { await remove(pool); missing.push(a.name); continue; }
        }
        hashes.push(a.sha256);
        attBytes += a.size || 0;
        onProgress && onProgress((i + 1) / atts.length);
      }
      Object.assign(rec, {
        status: missing.length ? 'partial' : 'ok',
        verified: true,
        path,
        sha256: hash,
        size: json.length + attBytes,
        counts: data.checks.counts,
        dataUntil: data.dataUntil,
        attHashes: [...new Set(hashes)],
        missing,
        finishedAt: nowISO(),
      });
      await saveRec(rec);
      await prune();
      if (kind === 'daily' || kind === 'manual') {
        const bs = { ...(S.kv.backupState || {}) };
        bs.lastLocalAt = rec.finishedAt;
        if (kind === 'daily') { bs.lastDailyAt = rec.finishedAt; bs.lastDailyDay = rec.day; }
        bs.lastError = missing.length ? 'partial' : null;
        await setKV('backupState', bs);
      }
      return rec;
    } catch (e) {
      rec.status = 'failed';
      rec.error = e.code === 'QUOTA' || /quota|space|ENOSPC/i.test(String(e.message)) ? 'مساحة الجوال ممتلئة' : String(e.message || e);
      rec.finishedAt = nowISO();
      await saveRec(rec);
      const bs = { ...(S.kv.backupState || {}), lastError: rec.error, lastErrorAt: rec.finishedAt };
      await setKV('backupState', bs).catch(() => {});
      return rec;
    }
  })();
  try { return await running; } finally { running = null; }
}

export function isBackupRunning() { return !!running; }

/** حذف النسخ الزائدة: لا يُحذف أقدم نسخة يومية إلا بعد نجاح النسخة الجديدة والتحقق منها */
async function prune() {
  const all = await listBackups();
  const del = [];
  const keep = (kind, n) => {
    // النسخ «الجزئية» (نقصها مرفق مفقود) تُعد معها، وإلا تراكمت نسخة كل يوم بلا حذف. ونبقي دائمًا آخر نسخة كاملة
    const done = all.filter((b) => b.kind === kind && (b.status === 'ok' || b.status === 'partial')).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const lastFull = done.find((b) => b.status === 'ok');
    del.push(...done.slice(n).filter((b) => b !== lastFull));
  };
  keep('daily', KEEP_DAILY);
  keep('manual', KEEP_MANUAL);
  keep('safety', KEEP_SAFETY);
  // سجلات المحاولات الفاشلة القديمة (لا تحتوي بيانات): نبقي آخر 10 فقط
  const failed = all.filter((b) => b.status === 'failed').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  if (failed.length > 10) del.push(...failed.slice(10));
  // نسخ عالقة "قيد النسخ" منذ أكثر من ساعة
  for (const b of all) if (b.status === 'running' && Date.now() - new Date(b.createdAt) > 3600000) del.push(b);
  const ops = [];
  for (const b of del) {
    if (b.path) await remove(b.path);
    ops.push({ store: 'backups', op: 'delete', key: b.id });
  }
  if (ops.length) await db.writeBatch(ops);
  // تنظيف مستودع المرفقات: نحذف فقط ما لا تحتاجه أي نسخة متبقية
  const remaining = (await listBackups()).filter((b) => b.status === 'ok' || b.status === 'partial');
  const needed = new Set(remaining.flatMap((b) => b.attHashes || []));
  const pool = await listDir('backups/pool');
  for (const f of pool) if (!needed.has(f.name)) await remove(`backups/pool/${f.name}`);
}

/** يزيل ملفات حذفها المستخدم من النسخ المحفوظة على الجوال، إن لم يبقَ مرفق آخر بالبصمة نفسها */
export async function dropFromLocalBackups(items) {
  if (running) await running;
  const used = new Set([...S.attachments.values()].map((a) => a.sha256));
  const del = new Map(items.filter((a) => a.sha256 && !used.has(a.sha256)).map((a) => [a.sha256, a.size || 0]));
  if (!del.size) return;
  const ops = [];
  for (const b of await listBackups()) {
    const hit = (b.attHashes || []).filter((h) => del.has(h));
    if (hit.length) ops.push({ store: 'backups', op: 'put', value: { ...b, attHashes: b.attHashes.filter((h) => !del.has(h)), size: Math.max(0, (b.size || 0) - hit.reduce((s, h) => s + del.get(h), 0)) } });
  }
  if (ops.length) await db.writeBatch(ops);
  for (const h of del.keys()) await remove(`backups/pool/${h}`);
}

/** النسخة اليومية الآلية: تعمل عند فتح التطبيق والعودة إليه وبعد أول عملية في اليوم */
let dailyRun = null;
export function runDailyIfDue() {
  // نداءان متزامنان (فتح التطبيق ثم أول عملية) يشتركان في المحاولة نفسها، فلا تُرفع النسخة مرتين
  if (!dailyRun) dailyRun = dailyIfDue().finally(() => { dailyRun = null; });
  return dailyRun;
}
async function dailyIfDue() {
  if (!S.kv.business) return null;
  if (!S.txs.size && !S.contacts.size && !S.expenses.size) return null;
  const all = await listBackups();
  const today = dayKey();
  let rec = null;
  if (!all.some((b) => b.kind === 'daily' && b.day === today && (b.status === 'ok' || b.status === 'partial'))) {
    rec = await createLocalBackup('daily');
  }
  // نسخة يومية في المجلد الذي اختاره صاحب المحل (إن وُجد)
  try { await runFolderBackupIfDue(); } catch (e) { console.warn('folder backup', e); }
  try { await runDriveBackupIfDue(); } catch (e) { console.warn('drive backup', e); }
  return rec;
}

const FOLDER_KEEP = 30;
const FOLDER_PREFIX = 'دفتر-الديون-يومي-';

export async function runFolderBackupIfDue(force = false) {
  const st = S.kv.autoFolder;
  if (!st?.uri) return null;
  const bs = S.kv.backupState || {};
  if (!force && bs.lastFolderDay === dayKey()) return null;
  if (!(await backupFolderOk(st.uri))) {
    await setKV('backupState', { ...bs, folderError: 'لم يعد التطبيق يملك إذن الكتابة في مجلد النسخ. اختره من جديد.' });
    return null;
  }
  let r;
  const name = `${FOLDER_PREFIX}${dayKey()}-${Date.now().toString().slice(-5)}.daftar`;
  try {
    r = await exportBackup();
    await writeFileToFolder(st.uri, { ...r.file, name });
  } catch (e) {
    await setKV('backupState', { ...(S.kv.backupState || {}), folderError: String(e.message || e), folderErrorAt: nowISO() });
    throw e;
  }
  // الاحتفاظ بآخر 30 نسخة في المجلد فقط (نحذف الأقدم بعد نجاح الجديدة)
  try {
    const files = (await listBackupFolder(st.uri)).filter((f) => f.name.startsWith(FOLDER_PREFIX) && f.name.endsWith('.daftar'));
    files.sort((a, b) => (a.name < b.name ? 1 : -1));
    for (const f of files.slice(FOLDER_KEEP)) await deleteFromFolder(f.uri);
  } catch (_) { /* التنظيف غير ضروري لنجاح النسخة */ }
  await setKV('backupState', { ...(S.kv.backupState || {}), lastFolderAt: nowISO(), lastFolderDay: dayKey(), folderError: null });
  return { name, size: r.size };
}

// ---------- Google Drive: نسخة يومية في مجلد التطبيق الخفي الخاص بحساب المستخدم ----------
const DRIVE_KEEP = 30;
export const DRIVE_PREFIX = 'daftar-';

/** إذن الحساب المربوط نفسه دون أي نافذة. إن تعذر بالاسم نجرب الحساب الافتراضي، ولا نقبله إلا إذا كان هو المربوط */
async function driveToken(account) {
  try { return await driveAuth({ interactive: false, account }); } catch (e) {
    if (!account || !['NEED_CONSENT', 'AUTH_FAILED'].includes(e?.code)) throw e;
    const r = await driveAuth({ interactive: false }).catch(() => null);
    if (r && String(r.email).toLowerCase() === account.toLowerCase()) return r;
    throw e;
  }
}

let driveRun = null;
/** ترفع النسخة إلى Drive. نداءان متزامنان (اليومي و«نسخ الآن») يشتركان في الرفع نفسه */
export function runDriveBackupIfDue(force = false) {
  if (!driveRun) driveRun = driveBackup(force).finally(() => { driveRun = null; });
  return driveRun;
}
async function driveBackup(force) {
  const st = S.kv.drive;
  if (!st?.email) return null;
  const bs = S.kv.backupState || {};
  if (!force && bs.lastDriveDay === dayKey()) return null;
  const account = String(st.email).includes('@') ? st.email : '';
  let name;
  try {
    const auth = await driveToken(account);
    const r = await exportBackup();
    name = `${DRIVE_PREFIX}${dayKey()}-${Date.now().toString().slice(-5)}.daftar`;
    // لا يعود الرفع بنجاح إلا بعد مطابقة حجم الملف وبصمته عند Google مع الملف على الجوال
    await withDrive(auth, account, (token) => driveUpload(token, r.file, name));
    // الاحتفاظ بآخر 30 نسخة فقط (الحذف بعد نجاح الرفع)
    try {
      const files = (await driveList(auth.token)).filter((f) => f.name.startsWith(DRIVE_PREFIX) && f.name.endsWith('.daftar'));
      files.sort((a, b) => (a.createdTime < b.createdTime ? 1 : -1));
      for (const f of files.slice(DRIVE_KEEP)) await driveDelete(auth.token, f.id);
    } catch (_) { /* التنظيف غير ضروري لنجاح النسخة */ }
    await setKV('backupState', { ...(S.kv.backupState || {}), lastDriveAt: nowISO(), lastDriveDay: dayKey(), driveError: null });
    return { name, size: r.size };
  } catch (e) {
    const msg = e?.code === 'NEED_CONSENT' ? 'انتهت صلاحية الربط. اضغط «ربط Google Drive» من جديد.' : String(e.message || e);
    if (e?.data?.detail) console.warn('drive', e.data.detail);
    await setKV('backupState', { ...(S.kv.backupState || {}), driveError: msg, driveErrorAt: nowISO() });
    throw e;
  }
}

// ---------- التصدير (ملف مضغوط كامل دون كلمة سر) ----------
const loadZip = async () => (await import('jszip')).default;

export async function exportBackup(onProgress) {
  const JSZip = await loadZip();
  const data = await buildSnapshot();
  const zip = new JSZip();
  zip.file('data.json', JSON.stringify(data));
  const atts = data.attachments || [];
  const missing = [];
  for (let i = 0; i < atts.length; i++) {
    const a = atts[i];
    let bytes = null;
    if (await exists(a.path)) bytes = await readBytes(a.path);
    else if (a.sha256 && (await exists(`backups/pool/${a.sha256}`))) bytes = await readBytes(`backups/pool/${a.sha256}`);
    if (!bytes) { missing.push(a.name); continue; }
    if (a.sha256 && (await sha256(bytes)) !== a.sha256) { missing.push(a.name); continue; }
    zip.file(`attachments/${a.sha256 || a.id}`, bytes, { compression: 'STORE' });
    onProgress && onProgress(0.6 * ((i + 1) / Math.max(1, atts.length)));
  }
  zip.file('daftar.json', JSON.stringify({ app: 'daftar', format: FORMAT, createdAt: data.createdAt, dataUntil: data.dataUntil, appVersion, counts: data.checks.counts, shop: data.kv.find((r) => r.k === 'business')?.v?.name || '' }));
  const zbytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } }, (m) => onProgress && onProgress(0.6 + 0.4 * (m.percent / 100)));
  // نفتح الملف الناتج كما سيُفتح عند الاسترجاع، فلا تُحفظ خارج الجوال نسخة لا يمكن استرجاعها
  const check = await openBackupFile(zbytes);
  const want = data.checks.counts;
  if (['contacts', 'txs', 'expenses', 'attachmentsAll'].some((k) => check.summary.counts[k] !== want[k])) throw new Error('تعذر التحقق من سلامة النسخة. حاول مرة أخرى.');
  onProgress && onProgress(1);
  const name = `دفتر-الديون-نسخة-${dayKey()}.daftar`;
  const file = await writeTemp(name, zbytes, 'application/octet-stream');
  return { file, missing, counts: data.checks.counts, size: zbytes.length };
}

export async function markOffsite(name) {
  const bs = { ...(S.kv.backupState || {}), lastOffsiteAt: nowISO(), lastOffsiteName: name };
  await setKV('backupState', bs);
  await addAuditEntry('backup.export', 'backup', name, {});
}

// ---------- قراءة نسخة للاسترجاع ----------
/** يعيد { encrypted, header } لفحص الملف قبل طلب كلمة السر */
export function inspectFile(bytes) {
  const h = readEncryptedHeader(bytes);
  if (h) return { encrypted: true, header: h.header };
  // النسخ الجديدة: ملف مضغوط عادي بلا كلمة سر
  if (bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return { encrypted: false, zip: true };
  try {
    const text = new TextDecoder().decode(bytes.subarray(0, 200));
    if (text.includes(`"format":"${FORMAT}"`)) return { encrypted: false };
  } catch (_) { /* ignore */ }
  return null;
}

/** فك الملف وتحضيره للاسترجاع */
export async function openBackupFile(bytes, password) {
  const info = inspectFile(bytes);
  if (!info) throw new Error('هذا الملف ليس نسخة احتياطية من دفتر الديون والمصاريف YUSR');
  let data;
  let getAtt;
  if (info.encrypted || info.zip) {
    // النسخ القديمة مشفّرة بكلمة سر، والجديدة ملف مضغوط مباشرة
    const zbytes = info.encrypted ? (await decryptWithPassword(bytes, password)).bytes : bytes;
    const JSZip = await loadZip();
    const zip = await JSZip.loadAsync(zbytes);
    const f = zip.file('data.json');
    if (!f) throw new Error('الملف تالف: لا يحتوي البيانات');
    data = JSON.parse(await f.async('string'));
    getAtt = async (a) => { const z = zip.file(`attachments/${a.sha256 || a.id}`); return z ? z.async('uint8array') : null; };
  } else {
    data = JSON.parse(new TextDecoder().decode(bytes));
    getAtt = async (a) => (a.sha256 && (await exists(`backups/pool/${a.sha256}`)) ? readBytes(`backups/pool/${a.sha256}`) : null);
  }
  return prepare(data, getAtt);
}

export async function openLocalBackup(rec) {
  const json = await readText(rec.path);
  if (rec.sha256 && (await sha256(json)) !== rec.sha256) throw new Error('ملف النسخة تالف (لا يطابق البصمة المحفوظة)');
  const data = JSON.parse(json);
  return prepare(data, async (a) => (a.sha256 && (await exists(`backups/pool/${a.sha256}`)) ? readBytes(`backups/pool/${a.sha256}`) : null));
}

function prepare(data, getAtt) {
  if (!data || data.format !== FORMAT) throw new Error('هذا الملف ليس نسخة احتياطية من دفتر الديون والمصاريف YUSR');
  if ((data.version || 0) > VERSION) throw new Error('هذه النسخة من إصدار أحدث من التطبيق. حدّث التطبيق من المتجر ثم أعد المحاولة.');
  const counts = countsOf(data);
  const expected = data.checks?.counts;
  if (expected && (expected.txs !== counts.txs || expected.contacts !== counts.contacts || expected.expenses !== counts.expenses)) {
    throw new Error('الملف غير مكتمل: عدد السجلات لا يطابق المسجل داخله');
  }
  data = sanitizeBackup(data);
  const business = data.kv.find((r) => r.k === 'business')?.v;
  return { data, getAtt, summary: { createdAt: data.createdAt, dataUntil: data.dataUntil, counts, shop: business?.name || '', appVersion: data.appVersion } };
}

/** تنفيذ الاسترجاع بعد تأكيد المستخدم */
export async function performRestore(prepared, sourceLabel, onProgress) {
  const { data, getAtt } = prepared;
  // 1) نسخة حماية من البيانات الحالية
  if (S.txs.size || S.contacts.size || S.expenses.size) {
    const safety = await createLocalBackup('safety');
    if (safety.status === 'failed') { const er = new Error('تعذر أخذ نسخة حماية من البيانات الحالية: {error}. لم يُسترجع شيء.'); er.params = { error: safety.error }; throw er; }
  }
  // 2) المرفقات الفعلية
  const atts = data.attachments || [];
  const missing = [];
  for (let i = 0; i < atts.length; i++) {
    const a = atts[i];
    const bytes = await getAtt(a);
    if (!bytes || (a.sha256 && (await sha256(bytes)) !== a.sha256)) { missing.push(a.name); continue; }
    await writeBytes(a.path, bytes, DATA);
    onProgress && onProgress(0.7 * ((i + 1) / Math.max(1, atts.length)));
  }
  // 3) البيانات
  await replaceAllData(data);
  onProgress && onProgress(0.9);
  // 4) إعادة حساب الأرصدة ومقارنتها بما في النسخة
  const mismatches = [];
  const expected = data.checks?.balances || {};
  for (const [cid, bal] of Object.entries(expected)) {
    const now = analysis(cid).bal;
    for (const k of Object.keys(bal)) if ((now[k] || 0) !== (bal[k] || 0)) mismatches.push({ cid, cur: k, expected: bal[k], got: now[k] || 0 });
  }
  await addAuditEntry('restore', 'backup', sourceLabel, { extra: { createdAt: data.createdAt, counts: countsOf(data), missingAttachments: missing.length, mismatches: mismatches.length } });
  onProgress && onProgress(1);
  return { missing, mismatches, counts: countsOf(data) };
}
