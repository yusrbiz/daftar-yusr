// تخزين الملفات داخل مساحة التطبيق (المرفقات، النسخ الاحتياطية، الكشوف المصدّرة)

import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { isNative, fileSrc } from './native.js';
import { bytesToBase64, base64ToBytes, sha256 } from '../core/crypto.js';

export const DATA = Directory.Data;
export const CACHE = Directory.Cache;

const CHUNK = 3 * 1024 * 1024; // مضاعف 3 حتى يبقى base64 سليمًا عند الإلحاق

/** كتابة بايتات إلى ملف (على دفعات للملفات الكبيرة) */
export async function writeBytes(path, bytes, directory = DATA) {
  if (bytes.length <= CHUNK) {
    const r = await Filesystem.writeFile({ path, data: bytesToBase64(bytes), directory, recursive: true });
    return r.uri;
  }
  const first = await Filesystem.writeFile({ path, data: bytesToBase64(bytes.subarray(0, CHUNK)), directory, recursive: true });
  for (let i = CHUNK; i < bytes.length; i += CHUNK) {
    await Filesystem.appendFile({ path, data: bytesToBase64(bytes.subarray(i, i + CHUNK)), directory });
  }
  return first.uri;
}

export async function writeText(path, text, directory = DATA) {
  const r = await Filesystem.writeFile({ path, data: text, directory, encoding: Encoding.UTF8, recursive: true });
  return r.uri;
}

export async function readText(path, directory = DATA) {
  const r = await Filesystem.readFile({ path, directory, encoding: Encoding.UTF8 });
  return typeof r.data === 'string' ? r.data : await r.data.text();
}

export async function readBytes(path, directory = DATA) {
  const r = await Filesystem.readFile({ path, directory });
  if (typeof r.data === 'string') return base64ToBytes(r.data);
  return new Uint8Array(await r.data.arrayBuffer());
}

export async function exists(path, directory = DATA) {
  try {
    await Filesystem.stat({ path, directory });
    return true;
  } catch (_) {
    return false;
  }
}

export async function stat(path, directory = DATA) {
  try {
    return await Filesystem.stat({ path, directory });
  } catch (_) {
    return null;
  }
}

export async function remove(path, directory = DATA) {
  try { await Filesystem.deleteFile({ path, directory }); } catch (_) { /* غير موجود */ }
}

export async function copyFile(from, to, directory = DATA, toDirectory = DATA) {
  try {
    await Filesystem.copy({ from, to, directory, toDirectory });
  } catch (e) {
    // بديل: قراءة ثم كتابة (بعض البيئات لا تنشئ المجلدات تلقائيًا عند النسخ)
    const bytes = await readBytes(from, directory);
    await writeBytes(to, bytes, toDirectory);
  }
}

export async function listDir(path, directory = DATA) {
  try {
    const r = await Filesystem.readdir({ path, directory });
    return r.files || [];
  } catch (_) {
    return [];
  }
}

export async function uriOf(path, directory = DATA) {
  const r = await Filesystem.getUri({ path, directory });
  return r.uri;
}

/** تجهيز كائن ملف للمشاركة/الحفظ: على الجوال مسار حقيقي، وفي المتصفح Blob */
export async function makeShareable(path, name, mime, directory = DATA, blob = null) {
  const uri = await uriOf(path, directory);
  let b = blob;
  if (!isNative && !b) b = new Blob([await readBytes(path, directory)], { type: mime });
  return { uri, path, name, mime, blob: b, directory };
}

/** حفظ ملف مؤقت (للمشاركة أو الحفظ على الجوال) */
export async function writeTemp(name, bytes, mime) {
  const path = `out/${Date.now()}-${name}`;
  await writeBytes(path, bytes, CACHE);
  return makeShareable(path, name, mime, CACHE, isNative ? null : new Blob([bytes], { type: mime }));
}

export async function cleanTemp() {
  const files = await listDir('out', CACHE);
  const cutoff = Date.now() - 24 * 3600 * 1000;
  for (const f of files) {
    if ((f.mtime || 0) < cutoff) await remove(`out/${f.name}`, CACHE);
  }
  // الإصدارات السابقة كانت تحفظ نسخة من كل كشف صادر في هذا المجلد ولا تستعملها، فتكبر مساحة التطبيق بلا فائدة
  for (const f of await listDir('statements', DATA)) await remove(`statements/${f.name}`, DATA);
}

/** عنوان يمكن وضعه في <img src> لعرض ملف محفوظ */
export async function displayUrl(path, mime, directory = DATA) {
  if (isNative) return fileSrc(await uriOf(path, directory));
  const bytes = await readBytes(path, directory);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

export async function hashFile(path, directory = DATA) {
  return sha256(await readBytes(path, directory));
}
