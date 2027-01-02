// إنشاء مستندات PDF عربية متعددة الصفحات (الكشوف والتقارير)
// تُرسم الصفحات بخط التطبيق ثم تُحوَّل إلى PDF، فتظهر العربية واتجاهها بشكل صحيح دائمًا.

import { jsPDF } from 'jspdf';
import { toCanvas, getFontEmbedCSS } from 'html-to-image';
import { business } from '../data/store.js';
import { safeImageData } from '../core/util.js';
import { RAW } from './cell.js';

const PAGE_W = 794; // A4 بدقة 96
const PAGE_H = 1123;
const MARGIN = 38;
const FOOTER_H = 34;

let fontCSS = null;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}


const CSS = `
.pdfpage{width:${PAGE_W}px;height:${PAGE_H}px;background:#fff;color:#111827;font-family:'Cairo',Tahoma,sans-serif;position:relative;box-sizing:border-box;padding:${MARGIN}px ${MARGIN}px ${MARGIN + FOOTER_H}px;direction:rtl;font-size:13px;line-height:1.55;overflow:hidden}
.pdfpage.ltr{direction:ltr}
.pdfpage *{box-sizing:border-box}
.p-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:12px;border-bottom:2px solid #1D2129;margin-bottom:12px}
.p-shop{font-size:20px;font-weight:800;color:#1D2129;line-height:1.3}
.p-shop-sub{font-size:12px;color:#4B5563}
.p-doc{text-align:end}
.p-doc .t{font-size:18px;font-weight:800}
.p-doc .s{font-size:11.5px;color:#4B5563}
.p-info{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;background:#F3F6FA;border-radius:10px;padding:10px 14px;margin-bottom:12px}
.p-info div{display:flex;gap:6px;font-size:12.5px}
.p-info b{font-weight:700;color:#374151;white-space:nowrap}
.p-notice{border:1.5px solid #D97706;background:#FFF7E6;color:#92400E;border-radius:8px;padding:8px 12px;font-size:12px;font-weight:700;margin-bottom:10px}
.p-cont{display:flex;justify-content:space-between;font-size:12px;color:#4B5563;border-bottom:1px solid #D1D5DB;padding-bottom:6px;margin-bottom:10px}
.p-sec{font-size:15px;font-weight:800;margin:6px 0 6px;color:#111827;display:flex;align-items:center;gap:8px}
.p-sec:before{content:'';width:5px;height:16px;border-radius:3px;background:var(--sc,#1D2129);display:inline-block}
.p-sum{display:flex;gap:8px;margin-bottom:8px}
.p-sum{flex-wrap:wrap}
.p-html{margin:4px 0 10px;border:1px solid #E5E7EB;border-radius:10px;padding:8px}
.p-sum>div{flex:1;min-width:150px;border:1px solid #E5E7EB;border-radius:8px;padding:6px 10px}
.p-sum .l{font-size:11px;color:#6B7280;font-weight:700}
.p-sum .v{font-size:14px;font-weight:800}
table.p-t{width:100%;border-collapse:collapse;table-layout:fixed}
table.p-t th{background:#1D2129;color:#fff;font-weight:700;font-size:11.5px;padding:6px 6px;text-align:start}
table.p-t td{padding:5px 6px;border-bottom:1px solid #E5E7EB;font-size:12px;vertical-align:top;overflow-wrap:anywhere;word-break:break-word}
table.p-t td{background:var(--rowbg,#fff)}
table.p-t .n{text-align:end;white-space:nowrap;font-variant-numeric:tabular-nums}
table.p-t td{white-space:normal}
table.p-t td{white-space:pre-line}
table.p-t .c{text-align:center}
table.p-t tr.alt td{background:#EEF3F8}
table.p-t tr.void td{color:#9CA3AF;text-decoration:line-through}
table.p-t tr.strong td{font-weight:800;background:#EEF3F8}
.p-end{display:flex;justify-content:space-between;align-items:center;border-top:2px solid #1D2129;margin-top:6px;padding-top:6px;font-weight:800;font-size:13.5px}
.p-foot{position:absolute;left:${MARGIN}px;right:${MARGIN}px;bottom:${MARGIN - 10}px;height:${FOOTER_H}px;display:flex;justify-content:space-between;align-items:center;font-size:10.5px;color:#6B7280;border-top:1px solid #E5E7EB}
.s-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:22px}
.s-shop{font-size:34px;font-weight:800;color:#1D2129;line-height:1.25}
.s-meta{font-size:15px;font-weight:700;color:#1D2129;line-height:1.7;text-align:start}
.s-title{text-align:center;font-size:28px;font-weight:800;color:#1D2129;margin:6px 0 4px}
.s-client{text-align:center;font-size:19px;font-weight:700;color:#111827;margin-bottom:4px}
.s-period{text-align:center;font-size:12.5px;color:#6B7280;margin-bottom:18px}
table.p-t.st th{font-size:15px;text-align:center;padding:10px 6px;border-inline:1px solid rgba(255,255,255,.28);font-weight:800}
table.p-t.st th:first-child{border-start-start-radius:14px}
table.p-t.st th:last-child{border-start-end-radius:14px}
table.p-t.st td{padding:9px 10px;font-size:20px;font-weight:800;border-bottom:1px solid #CBD5E1;border-inline:1px solid #CBD5E1;vertical-align:middle;text-align:center}
table.p-t.st td:first-child{text-align:center}
table.p-t.st .ty{font-size:18px;font-weight:800;line-height:1.35}
table.p-t.st .dt{font-size:12.5px;font-weight:600;color:#6B7280;line-height:1.3}
table.p-t.st .ex{font-size:11.5px;font-weight:500;color:#6B7280;line-height:1.35}
table.p-t.st tr.alt td{background:#F1F5F9}
.p-box{border:1.5px solid #CBD5E1;border-radius:14px;overflow:hidden;margin-top:16px}
.p-box .r{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;font-size:19px;font-weight:700;color:#1D2129}
.p-box .r+.r{border-top:1px solid #CBD5E1}
.p-box .r b{font-size:26px;font-weight:800;color:#111827;white-space:nowrap}
.p-box .r b small{font-size:15px;font-weight:700;margin-inline:4px}
.p-box .r.net{background:#D6F2EC}
.p-box .r.disc span,.p-box .r.disc b{color:#C2362B}
.p-box .r.pay{background:#FFF4DB}
.p-box .r.pay span,.p-box .r.pay b{color:#9A6200}
.p-box .r.draw{background:#EEF0FF}
.p-box .r.draw span,.p-box .r.draw b{color:#3730A3}
.p-box .r.sub{font-size:13px;padding:7px 16px}
.p-box .r.sub b{font-size:15px}
.num{font-variant-numeric:tabular-nums}
.me{color:#0E7A4F}.on{color:#B4441D}
.brand{display:flex;align-items:center;gap:14px}
.brand img{width:64px;height:64px;object-fit:contain;border-radius:12px}
.brand .bsub{font-size:12.5px;color:#4B5563;font-weight:600;line-height:1.5;margin-top:2px}
.s-head .brand img{width:78px;height:78px}
.p-head{border-bottom-width:3px}
/* كشف مصاريف الشهر: هادئ وواضح، لون واحد ومسافات مريحة */
.pdfpage.month .p-shop{font-size:18px}
.pdfpage.month .p-doc .t{font-size:21px;color:#0B5D4E}
.pdfpage.month .p-head{border-bottom:0;padding-bottom:6px;margin-bottom:0;align-items:center}
.pdfpage.month .accent{margin:4px 0 16px;background:#0B5D4E;height:3px}
.pdfpage.month .p-sum{gap:10px;margin-bottom:4px}
.pdfpage.month .p-sum>div{background:#F1F7F5;border:0;border-radius:12px;padding:10px 14px}
.pdfpage.month .p-sum .l{color:#4B5B57;font-size:11.5px}
.pdfpage.month .p-sum .v{font-size:19px;line-height:1.45}
.pdfpage.month .p-sec{font-size:15.5px;margin:4px 0 8px}
.pdfpage.month table.p-t th{background:#E3F0EC!important;color:#0B5D4E;font-size:12px;padding:7px 10px}
.pdfpage.month table.p-t td{padding:7px 10px;font-size:12.5px;border-bottom:1px solid #E6ECEA}
.pdfpage.month table.p-t tr.alt td{background:#FAFCFB}
.pdfpage.month table.p-t tr.big td{font-size:14.5px;font-weight:700;padding:9px 10px;vertical-align:middle}
.pdfpage.month .p-end{border-top:1.5px solid #0B5D4E;color:#0B5D4E;font-size:14px;margin-top:0;padding:7px 10px 0}
.pdfpage.month .p-html{border:0;padding:0;margin:0}
.pill{display:inline-block;padding:2px 12px;border-radius:99px;font-weight:800;font-size:13px;white-space:nowrap}
.pill.neg{background:#FDEAE7;color:#B3261E}.pill.pos{background:#DDF3E6;color:#0E7A4F}.pill.zero{background:#EDF0F2;color:#4B5563}
.mbars{display:grid;grid-template-columns:1fr 1fr;gap:9px 28px}
.mbars>div{display:flex;align-items:center;gap:8px;font-size:12.5px}
.mbars .n{width:92px;font-weight:700;overflow-wrap:anywhere;line-height:1.3}
.mbars .b{flex:1;height:9px;border-radius:9px;background:#EDF1F0;overflow:hidden}
.mbars .b i{display:block;height:100%;border-radius:9px}
.mbars .v{font-weight:800;min-width:52px;text-align:end}
.mbars .p{color:#6B7280;width:32px;text-align:end;font-size:11.5px}
.accent{height:4px;border-radius:4px;background:linear-gradient(90deg,#16A34A,#F59E0B);margin:-10px 0 14px}
`;

/** ترويسة موحدة: الشعار واسم المحل والهاتف والعنوان */
function brandHTML(h, big) {
  const sub = [h.shopPhone || h.shopSub, h.address].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join(' · ');
  const logo = safeImageData(h.logo);
  return `<div class="brand">${logo ? `<img src="${logo}" alt="">` : ''}<div><div class="${big ? 's-shop' : 'p-shop'}">${esc(h.shop)}</div>${sub ? `<div class="bsub">${sub}</div>` : ''}</div></div>`;
}

function headerHTML(doc) {
  const h = doc.header || {};
  if (doc.style === 'statement') {
    return `<div class="s-head">${brandHTML(h, true)}<div class="s-meta">${(h.docLines || []).map((l) => `<div>${esc(l)}</div>`).join('')}</div></div>
    <div class="accent"></div>
    <div class="s-title">${esc(doc.title)}</div>
    <div class="s-client">${esc(h.clientLabel)}: ${esc(h.client)}</div>
    <div class="s-period">${esc(h.period)}</div>
    ${doc.notice ? `<div class="p-notice">${esc(doc.notice)}</div>` : ''}`;
  }
  return `<div class="p-head">
    ${brandHTML(h, false)}
    <div class="p-doc"><div class="t">${esc(doc.title)}</div>${(h.docLines || []).map((l) => `<div class="s">${esc(l)}</div>`).join('')}</div>
  </div>
  <div class="accent"></div>
  ${h.info && h.info.length ? `<div class="p-info">${h.info.map(([k, v]) => `<div><b>${esc(k)}:</b><span>${esc(v)}</span></div>`).join('')}</div>` : ''}
  ${doc.notice ? `<div class="p-notice">${esc(doc.notice)}</div>` : ''}`;
}

function contHTML(doc) {
  return `<div class="p-cont"><span>${esc(doc.header?.shop || '')} — ${esc(doc.title)}</span><span>${esc(doc.contLabel || '')}</span></div>`;
}

function sectionTopHTML(sec) {
  return `${sec.title ? `<div class="p-sec" style="${sec.color ? `--sc:${sec.color};color:${sec.color}` : ''}">${esc(sec.title)}</div>` : ''}
  ${sec.summary && sec.summary.length ? `<div class="p-sum">${sec.summary.map(([k, v, cls]) => `<div><div class="l">${esc(k)}</div><div class="v ${cls || ''}">${esc(v)}</div></div>`).join('')}</div>` : ''}
  ${sec.html ? `<div class="p-html">${sec.html}</div>` : ''}`;
}

function colgroup(sec) {
  return `<colgroup>${sec.columns.map((c) => `<col style="width:${c.width || 'auto'}">`).join('')}</colgroup>`;
}

function theadHTML(sec) {
  const bg = sec.color ? ` style="background:${sec.color}"` : '';
  return `<table class="p-t ${sec.box ? 'st' : ''}">${colgroup(sec)}<thead><tr>${sec.columns.map((c) => `<th class="${c.align || ''}"${bg}>${esc(c.label)}</th>`).join('')}</tr></thead></table>`;
}

function cellHTML(v) {
  return v && typeof v === 'object' ? v[RAW] ?? '' : esc(v ?? '');
}

function rowHTML(sec, r, i = 0) {
  return `<table class="p-t ${sec.box ? 'st' : ''}">${colgroup(sec)}<tbody><tr class="${r.cls || ''} ${i % 2 ? 'alt' : ''}">${sec.columns.map((c) => `<td class="${c.align || ''}">${cellHTML(r.cells[c.key])}</td>`).join('')}</tr></tbody></table>`;
}

function sectionEndHTML(sec) {
  if (sec.box) {
    return `<div class="p-box">${sec.box.map(([k, n, sym, cls]) => `<div class="r ${cls || ''}"><span>${esc(k)}</span><b class="num">${esc(n)}<small>${esc(sym)}</small></b></div>`).join('')}</div>`;
  }
  if (!sec.end || !sec.end.length) return '';
  // الرقم وحده من اليسار، والعملة بعده باتجاه الصفحة (كما في بقية الكشف)
  const val = (v, cls) => { const m = /^([−-]?[\d.,]+) (\D+)$/.exec(String(v)); return m ? `<span class="num ${cls || ''}">${esc(m[1])}</span> ${esc(m[2])}` : `<span class="num ${cls || ''}">${esc(v)}</span>`; };
  return `<div class="p-end"${sec.color ? ` style="border-top-color:${sec.color}"` : ''}>${sec.end.map(([k, v, cls]) => `<span>${esc(k)}: ${val(v, cls)}</span>`).join('')}</div>`;
}

export async function ensureFontCSS(node) {
  if (fontCSS != null) return fontCSS;
  try { fontCSS = await getFontEmbedCSS(node); } catch (_) { fontCSS = ''; }
  return fontCSS;
}

/** تقسيم المستند على صفحات A4 مع تكرار عناوين الجدول */
function paginate(doc, host) {
  const meas = document.createElement('div');
  meas.className = `pdfpage ${doc.dir === 'ltr' ? 'ltr' : ''} ${doc.style === 'month' ? 'month' : ''}`;
  meas.style.height = 'auto';
  host.appendChild(meas);
  const measure = (htmlStr) => {
    const d = document.createElement('div');
    d.style.display = 'flow-root'; // لتدخل الهوامش في القياس فلا يلامس آخر سطر التذييل
    d.innerHTML = htmlStr;
    meas.appendChild(d);
    const h = d.getBoundingClientRect().height;
    meas.removeChild(d);
    return h;
  };
  const contentH = PAGE_H - MARGIN * 2 - FOOTER_H;
  const headH = measure(headerHTML(doc));
  const contH = measure(contHTML(doc));
  const pages = [];
  let cur = null;
  let left = 0;
  const newPage = (first) => {
    cur = { blocks: [first ? headerHTML(doc) : contHTML(doc)] };
    pages.push(cur);
    left = contentH - (first ? headH : contH);
  };
  newPage(true);
  for (const sec of doc.sections) {
    const topHTML = sectionTopHTML(sec);
    const topH = measure(topHTML);
    const thead = sec.columns ? theadHTML(sec) : '';
    const theadH = thead ? measure(thead) : 0;
    const rows = (sec.rows || []).map((r, i) => rowHTML(sec, r, i));
    const firstRowH = rows.length ? measure(rows[0]) : 0;
    if (topH + theadH + firstRowH > left) newPage(false);
    cur.blocks.push(topHTML);
    left -= topH;
    if (rows.length) {
      cur.blocks.push(thead);
      left -= theadH;
    }
    const end = sectionEndHTML(sec);
    const endH = end ? measure(end) + 6 : 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rh = measure(r);
      // آخر سطر ينتقل مع الإجمالي حتى لا يبقى الإجمالي وحده في صفحة
      const need = i === rows.length - 1 && !sec.box ? rh + endH : rh;
      if (need > left) {
        newPage(false);
        cur.blocks.push(thead);
        left -= theadH;
      }
      cur.blocks.push(r);
      left -= rh;
    }
    if (end) {
      if (endH > left) newPage(false);
      cur.blocks.push(end);
      left -= endH;
    }
    if (sec.gapAfter !== false) { cur.blocks.push('<div style="height:14px"></div>'); left -= 14; }
  }
  host.removeChild(meas);
  return pages;
}

/**
 * يرسم المستند ويعيد { pdf: Uint8Array, images: [Blob], pageCount }
 * onProgress(0..1)
 */
export async function renderDocument(doc, { onProgress, images = false } = {}) {
  await document.fonts.ready;
  const host = document.createElement('div');
  host.className = 'offscreen';
  host.innerHTML = `<style>${CSS}</style>`;
  document.body.appendChild(host);
  try {
    // بيانات المحل الموحدة (الشعار والعنوان) لكل المستندات
    const b = business() || {};
    doc = { ...doc, header: { ...(doc.header || {}), logo: doc.header?.logo ?? b.logo ?? '', address: doc.header?.address ?? b.address ?? '', shop: doc.header?.shop || b.name || '' } };
    const pages = paginate(doc, host);
    const total = pages.length;
    const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    const out = [];
    for (let i = 0; i < total; i++) {
      const page = document.createElement('div');
      page.className = `pdfpage ${doc.dir === 'ltr' ? 'ltr' : ''} ${doc.style === 'month' ? 'month' : ''}`;
      page.innerHTML = pages[i].blocks.join('') + `<div class="p-foot"><span>${esc(doc.footerText || '')}</span><span>${esc((doc.pageLabel || 'صفحة {i} من {n}').replace('{i}', i + 1).replace('{n}', total))}</span></div>`;
      host.appendChild(page);
      const css = await ensureFontCSS(page);
      const canvas = await toCanvas(page, { pixelRatio: 2, width: PAGE_W, height: PAGE_H, backgroundColor: '#ffffff', fontEmbedCSS: css, cacheBust: false });
      const jpeg = canvas.toDataURL('image/jpeg', 0.9);
      if (i > 0) pdf.addPage('a4', 'portrait');
      pdf.addImage(jpeg, 'JPEG', 0, 0, 595.28, 841.89, undefined, 'FAST');
      if (images) out.push(await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92)));
      host.removeChild(page);
      onProgress && onProgress((i + 1) / total);
      await new Promise((r) => setTimeout(r, 0));
    }
    pdf.setProperties({ title: doc.fileTitle || doc.title, creator: 'دفتر الديون والمصاريف YUSR' });
    const bytes = new Uint8Array(pdf.output('arraybuffer'));
    return { pdf: bytes, images: out, pageCount: total };
  } finally {
    host.remove();
  }
}

/** معاينة سريعة: صور مصغّرة للصفحات */
export async function previewPages(pdfResult) {
  return pdfResult.images.map((b) => URL.createObjectURL(b));
}
