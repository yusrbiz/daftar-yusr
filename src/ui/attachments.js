// المرفقات: الاختيار، الحفظ داخل مساحة التطبيق، المعاينة
import { html, useState, useEffect, useRef } from './h.js';
import { external } from '../platform/native.js';
import { Icon } from './icons.js';
import { t } from './i18n.js';
import { uid, nowISO, bytesLabel, fmtDate } from '../core/util.js';
import { sha256 } from '../core/crypto.js';
import { writeBytes, readBytes, stat, displayUrl, makeShareable, DATA } from '../platform/files.js';
import { isNative, openFileExternal, shareFiles, saveFileAs } from '../platform/native.js';
import { openSheet, toast, toastError, SheetHead } from './nav.js';
import { settings } from '../data/store.js';

export const MAX_SIZE = 20 * 1024 * 1024;
export const MAX_FILES = 10;
const TYPES = {
  image: { exts: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'bmp'], icon: 'image' },
  pdf: { exts: ['pdf'], icon: 'file' },
  doc: { exts: ['doc', 'docx', 'odt', 'rtf'], icon: 'file' },
  sheet: { exts: ['xls', 'xlsx', 'ods', 'csv'], icon: 'sheet' },
  text: { exts: ['txt'], icon: 'file' },
};
const MIMES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp',
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ods: 'application/vnd.oasis.opendocument.spreadsheet', csv: 'text/csv', txt: 'text/plain',
};
export const ACCEPT = ['image/*', 'application/pdf', ...Object.values(MIMES), ...Object.keys(MIMES).map((e) => '.' + e)].filter((v, i, a) => a.indexOf(v) === i).join(',');
export const ACCEPT_LABEL = 'الصور، PDF، Word، Excel، الملفات النصية — حتى 20 ميغابايت للملف';

function extOf(name) {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]{1,5})$/);
  return m ? m[1] : '';
}

export function kindOf(mime, name) {
  const ext = extOf(name);
  for (const [k, v] of Object.entries(TYPES)) if (v.exts.includes(ext)) return k;
  if ((mime || '').startsWith('image/')) return 'image';
  if (mime === 'application/pdf') return 'pdf';
  return null;
}

/** فتح منتقي الملفات. mode: camera | images | files */
export function pickFiles(mode = 'files') {
  return external(() => new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (mode === 'camera') { input.accept = 'image/*'; input.setAttribute('capture', 'environment'); }
    else if (mode === 'images') { input.accept = 'image/*'; input.multiple = true; }
    else if (mode === 'backup') { input.accept = '*/*'; }
    else { input.accept = ACCEPT; input.multiple = true; }
    input.style.display = 'none';
    let done = false;
    const finish = (files) => { if (done) return; done = true; resolve(files); input.remove(); };
    input.onchange = () => finish([...(input.files || [])]);
    // إذا ألغى المستخدم: حدث «cancel» في الإصدارات الحديثة، ومهلة بعد العودة في القديمة (كافية لملف كبير أو صورة تُنزَّل من السحابة)
    input.addEventListener('cancel', () => finish([]));
    window.addEventListener('focus', () => setTimeout(() => finish([]), 6000), { once: true });
    document.body.appendChild(input);
    input.click();
  }));
}

async function compressImage(file, maxSide = 2200, quality = 0.85) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
    if (blob && blob.size < file.size) return new Uint8Array(await blob.arrayBuffer());
  } catch (_) { /* نحتفظ بالأصل */ }
  return null;
}

async function makeThumb(bytes, mime) {
  try {
    const blob = new Blob([bytes], { type: mime });
    const bmp = await createImageBitmap(blob);
    const s = 240 / Math.max(bmp.width, bmp.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * Math.min(1, s)));
    c.height = Math.max(1, Math.round(bmp.height * Math.min(1, s)));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  } catch (_) {
    return null;
  }
}

async function pdfThumb(bytes) {
  try {
    const { renderPdfPage } = await import('./pdfview.js');
    const canvas = await renderPdfPage(bytes, 1, 240);
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch (_) {
    return null;
  }
}

/** حفظ الملفات المختارة داخل مساحة التطبيق. يعيد {metas, rejected} */
export async function storeFiles(files, existingCount = 0) {
  const metas = [];
  const rejected = [];
  const st = settings();
  for (const f of files) {
    if (existingCount + metas.length >= MAX_FILES) { rejected.push({ name: f.name, reason: t('الحد الأقصى {n} ملفات للعملية', { n: MAX_FILES }) }); continue; }
    const kind = kindOf(f.type, f.name);
    if (!kind) { rejected.push({ name: f.name, reason: t('نوع الملف غير مدعوم') }); continue; }
    if (f.size > MAX_SIZE) { rejected.push({ name: f.name, reason: t('الملف أكبر من 20 ميغابايت') }); continue; }
    let bytes = new Uint8Array(await f.arrayBuffer());
    let mime = f.type || MIMES[extOf(f.name)] || 'application/octet-stream';
    let name = f.name || `ملف-${Date.now()}`;
    if (kind === 'image' && st.compressPhotos && f.size > 1.5 * 1024 * 1024 && !/heic|heif|gif/.test(mime)) {
      const c = await compressImage(f);
      if (c) { bytes = c; mime = 'image/jpeg'; if (!/\.jpe?g$/i.test(name)) name = name.replace(/\.[^.]+$/, '') + '.jpg'; }
    }
    const id = uid();
    const ext = extOf(name) || (MIMES && Object.keys(MIMES).find((k) => MIMES[k] === mime)) || 'bin';
    const path = `attachments/${id}.${ext}`;
    const hash = await sha256(bytes);
    await writeBytes(path, bytes, DATA);
    // التحقق من أن الملف كُتب فعلًا قبل اعتباره محفوظًا
    const s = await stat(path, DATA);
    if (!s) throw new Error(t('تعذر حفظ الملف {name} على الجوال', { name }));
    if (isNative && s.size && s.size !== bytes.length) throw new Error(t('لم يكتمل حفظ الملف {name}', { name }));
    let thumb = null;
    if (kind === 'image') thumb = await makeThumb(bytes, mime);
    else if (kind === 'pdf') thumb = await pdfThumb(bytes);
    metas.push({ id, name, mime, kind, size: bytes.length, sha256: hash, path, thumb, createdAt: nowISO() });
  }
  return { metas, rejected };
}

/** واجهة إضافة مرفقات: كاميرا / صور / ملف */
export async function addFilesFlow(mode, existingCount = 0) {
  const files = await pickFiles(mode);
  if (!files.length) return [];
  try {
    const { metas, rejected } = await storeFiles(files, existingCount);
    if (rejected.length) toast(rejected.map((r) => `${r.name}: ${r.reason}`).join('\n'), 'err', 5000);
    return metas;
  } catch (e) {
    toastError(e);
    return [];
  }
}

export function AttachmentPicker({ onAdd, count = 0, compact }) {
  const add = async (mode) => { const m = await addFilesFlow(mode, count); if (m.length) onAdd(m); };
  return html`<div class="att-add">
    <button class="btn sm outline" onClick=${() => add('camera')}><${Icon} name="camera" size=${18} />${t('تصوير')}</button>
    <button class="btn sm outline" onClick=${() => add('images')}><${Icon} name="image" size=${18} />${t('من الصور')}</button>
    <button class="btn sm outline" onClick=${() => add('files')}><${Icon} name="clip" size=${18} />${t('ملف')}</button>
  </div>`;
}

export function AttachmentCard({ att, onOpen, onRemove, removeLabel }) {
  const icon = TYPES[att.kind]?.icon || 'fileAny';
  return html`<div class="att">
    <button class="th" onClick=${() => onOpen && onOpen(att)}>${att.thumb ? html`<img src=${att.thumb} alt="" />` : html`<${Icon} name=${icon} size=${34} />`}</button>
    <div class="meta">
      <div class="nm">${att.name}</div>
      <div class="sz">${(att.kind || '').toUpperCase()} · ${bytesLabel(att.size)} · ${fmtDate(att.createdAt)}</div>
      ${onRemove && html`<button class="btn sm ghost" style="height:30px;padding:0;color:var(--danger)" onClick=${() => onRemove(att)}>${removeLabel || t('إزالة')}</button>`}
    </div>
  </div>`;
}

export function AttachmentGrid({ list, onRemove }) {
  if (!list.length) return null;
  return html`<div class="atts">${list.map((a) => html`<${AttachmentCard} att=${a} onOpen=${openAttachment} onRemove=${onRemove} />`)}</div>`;
}

/** فتح مرفق: الصور وPDF داخل التطبيق، والباقي بتطبيق مناسب */
export async function openAttachment(att) {
  const s = await stat(att.path, DATA);
  if (!s) { toast(t('الملف غير موجود على هذا الجهاز. استرجعه من نسخة احتياطية.'), 'err', 4500); return; }
  if (att.kind === 'image' || att.kind === 'pdf') {
    openSheet(Viewer, { att }, { bare: true });
    return;
  }
  try {
    const f = await makeShareable(att.path, att.name, att.mime, DATA);
    await openFileExternal(f);
  } catch (e) {
    toastError(e?.code === 'NO_APP' ? t('لا يوجد تطبيق على الجوال يفتح هذا النوع. يمكنك مشاركته أو حفظه.') : e);
  }
}

function Viewer({ close, att }) {
  const [url, setUrl] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [err, setErr] = useState(null);
  const holder = useRef();
  const pdfBytes = useRef(null);

  useEffect(() => {
    (async () => {
      try {
        if (att.kind === 'image') setUrl(await displayUrl(att.path, att.mime, DATA));
        else {
          pdfBytes.current = await readBytes(att.path, DATA);
          const { pdfPageCount } = await import('./pdfview.js');
          setPages(await pdfPageCount(pdfBytes.current));
        }
      } catch (e) { setErr(String(e.message || e)); }
    })();
  }, []);

  useEffect(() => {
    if (att.kind !== 'pdf' || !pages || !holder.current) return;
    let alive = true;
    (async () => {
      try {
        const { renderPdfPage } = await import('./pdfview.js');
        const w = Math.min(window.innerWidth * 2, 1600) * zoom;
        const canvas = await renderPdfPage(pdfBytes.current, page, w);
        if (!alive || !holder.current) return;
        canvas.style.width = `${window.innerWidth * zoom}px`;
        holder.current.replaceChildren(canvas);
      } catch (e) { if (alive) setErr(String(e.message || e)); }
    })();
    return () => { alive = false; };
  }, [page, pages, zoom]);

  const share = async () => {
    try { await shareFiles({ files: [await makeShareable(att.path, att.name, att.mime, DATA)], title: att.name }); } catch (e) { if (e?.message && !/cancel/i.test(e.message)) toastError(e); }
  };
  const save = async () => {
    try { await saveFileAs(await makeShareable(att.path, att.name, att.mime, DATA)); toast(t('تم حفظ الملف')); } catch (e) { if (e?.code !== 'CANCELED') toastError(e); }
  };

  const openOther = async () => {
    try { await openFileExternal(await makeShareable(att.path, att.name, att.mime, DATA)); } catch (e) { toastError(e?.code === 'NO_APP' ? t('لا يوجد تطبيق على الجوال يفتح هذا النوع. يمكنك مشاركته أو حفظه.') : e); }
  };

  return html`<div class="viewer">
    <div class="vtop">
      <button class="iconbtn" aria-label=${t('إغلاق')} onClick=${() => close()}><${Icon} name="x" /></button>
      <div class="grow ellipsis bold">${att.name}</div>
      <button class="iconbtn" onClick=${save} aria-label=${t('حفظ')}><${Icon} name="download" /></button>
      <button class="iconbtn" onClick=${share} aria-label=${t('مشاركة')}><${Icon} name="share" /></button>
    </div>
    <div class="vbody">
      ${err && html`<div style="color:#fff;padding:24px;text-align:center;line-height:1.8">${err}<div class="mt12"><button class="btn primary" onClick=${openOther}>${t('فتح بتطبيق آخر')}</button></div></div>`}
      ${att.kind === 'image' && url && !err && html`<img src=${url} alt=${att.name} onError=${() => setErr(t('هذا الجوال لا يعرض هذا النوع من الصور داخل التطبيق.'))} style=${`width:${100 * zoom}%;max-width:${zoom === 1 ? '100%' : 'none'};margin:auto`} />`}
      ${att.kind === 'pdf' && html`<div ref=${holder} style="background:#fff;margin:auto"></div>`}
    </div>
    <div class="vbot">
      <button class="iconbtn" onClick=${() => setZoom((z) => Math.max(1, z - 0.5))}>−</button>
      <span class="num">${Math.round(zoom * 100)}%</span>
      <button class="iconbtn" onClick=${() => setZoom((z) => Math.min(4, z + 0.5))}>+</button>
      ${att.kind === 'pdf' && pages > 1 && html`
        <button class="iconbtn" disabled=${page <= 1} onClick=${() => setPage((p) => Math.max(1, p - 1))}><${Icon} name="chevR" class="flipx" /></button>
        <span class="num">${page} / ${pages}</span>
        <button class="iconbtn" disabled=${page >= pages} onClick=${() => setPage((p) => Math.min(pages, p + 1))}><${Icon} name="chevL" class="flipx" /></button>`}
    </div>
  </div>`;
}
