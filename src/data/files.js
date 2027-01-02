// الصور والمستندات المحفوظة: تجميعها حسب القسم والشهر، وحذفها حذفًا فعليًا من الجوال
// كل ملف يتبع قسمًا واحدًا فقط (العملاء أو الموردين أو المصاريف) حسب العملية التي أُرفق بها، وشهره شهر تلك العملية
import { S, purgeAttachments } from './store.js';
import { dropFromLocalBackups } from './backup.js';
import { monthKey } from '../core/shared.js';
import { remove, listDir } from '../platform/files.js';

export const SECTIONS = ['customers', 'suppliers', 'expenses'];
const SUPPLIER_TYPES = new Set(['debt_on', 'paid', 'cash_on']);

const ownerOf = (a) => (a.ownerType === 'expense' ? S.expenses : S.txs).get(a.ownerId) || null;

export function fileSection(a) {
  if (a.ownerType === 'expense') return 'expenses';
  const tx = ownerOf(a);
  const kind = tx && S.contacts.get(tx.contactId)?.kind;
  // من هو عميل ومورد معًا: الملف يتبع جهة العملية نفسها
  if (kind === 'both') return SUPPLIER_TYPES.has(tx.type) ? 'suppliers' : 'customers';
  return kind === 'supplier' ? 'suppliers' : 'customers';
}
export const fileMonth = (a) => monthKey(new Date(ownerOf(a)?.occurredAt || a.createdAt || Date.now()));
export const isImage = (a) => a.kind === 'image';

/** ملفات قسم واحد. type: all | image | doc، وmonth اختياري */
export function filesOf(section, { type = 'all', month = null } = {}) {
  return [...S.attachments.values()]
    .filter((a) => fileSection(a) === section && (type === 'all' || (type === 'image') === isImage(a)) && (!month || fileMonth(a) === month))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** [{ month, ids, images, docs, bytes }] من الأحدث إلى الأقدم */
export function fileMonths(section, type = 'all') {
  const m = new Map();
  for (const a of filesOf(section, { type })) {
    const k = fileMonth(a);
    const g = m.get(k) || { month: k, ids: [], images: 0, docs: 0, bytes: 0 };
    g.ids.push(a.id);
    if (isImage(a)) g.images++; else g.docs++;
    g.bytes += a.size || 0;
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => (a.month < b.month ? 1 : -1));
}

export const sumFiles = (list) => list.reduce((s, g) => ({ n: s.n + g.ids.length, bytes: s.bytes + g.bytes }), { n: 0, bytes: 0 });
export function totalFiles() {
  let bytes = 0;
  for (const a of S.attachments.values()) bytes += a.size || 0;
  return { n: S.attachments.size, bytes };
}

/**
 * حذف نهائي لملفات قسم واحد: السجل أولًا ثم الملف نفسه. المبالغ والعمليات لا تتغير.
 * backups: يحذفها أيضًا من النسخ الاحتياطية المحفوظة على الجوال (وإلا بقيت فيها حتى تنتهي مدتها)
 */
export async function deleteFiles(section, ids, { backups = false } = {}) {
  // حماية من الخلط: لا يُحذف إلا ما يتبع القسم المطلوب
  const mine = ids.filter((id) => { const a = S.attachments.get(id); return a && fileSection(a) === section; });
  if (!mine.length) return { n: 0, bytes: 0 };
  const months = [...new Set(mine.map((id) => fileMonth(S.attachments.get(id))))].sort();
  const gone = await purgeAttachments(mine, { section, months });
  const kept = new Set([...S.attachments.values()].map((a) => a.path));
  for (const a of gone) if (a.path && !kept.has(a.path)) await remove(a.path);
  if (backups) await dropFromLocalBackups(gone);
  return { n: gone.length, bytes: gone.reduce((s, a) => s + (a.size || 0), 0) };
}

/** يزيل ملفات لا يتبعها أي سجل (بقايا عمليات حُذفت نهائيًا في إصدارات سابقة)، ويترك ما كُتب خلال آخر يوم وما يحتاجه التراجع */
export async function sweepFiles() {
  const used = new Set([...S.attachments.values()].map((a) => a.path));
  for (const u of S.undo) for (const e of u.entries || []) if (e.store === 'attachments') for (const v of [e.before, e.after]) if (v?.path) used.add(v.path);
  const cutoff = Date.now() - 864e5;
  let n = 0;
  for (const f of await listDir('attachments')) {
    if (f.type === 'directory' || used.has(`attachments/${f.name}`) || !f.mtime || f.mtime > cutoff) continue;
    await remove(`attachments/${f.name}`);
    n++;
  }
  return n;
}
