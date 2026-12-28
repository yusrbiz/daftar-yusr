// سند قبض / سند صرف / إشعار دين: مستند مرتب بترويسة موحدة، يُرسل صورة أو PDF
import { toCanvas } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { ensureFontCSS } from './pdf.js';
import { safeImageData } from '../core/util.js';

const W = 860;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
.rcpt{width:${W}px;background:#fff;color:#111827;font-family:'Cairo',Tahoma,sans-serif;box-sizing:border-box;padding:0;direction:rtl;position:relative}
.rcpt.ltr{direction:ltr}
.rcpt *{box-sizing:border-box}
.rc-top{background:#1D2129;color:#fff;padding:30px 44px 28px;display:flex;justify-content:space-between;align-items:center;gap:20px}
.rc-brand{display:flex;align-items:center;gap:16px;min-width:0}
.rc-brand img{width:76px;height:76px;object-fit:contain;border-radius:16px;background:#fff;padding:6px}
.rc-shop{font-size:30px;font-weight:800;line-height:1.3}
.rc-sub{font-size:16px;opacity:.82;margin-top:2px;line-height:1.5}
.rc-sub .ph{direction:ltr;unicode-bidi:plaintext}
.rc-kind{border:1.5px solid rgba(255,255,255,.35);border-radius:16px;padding:10px 20px;text-align:center;white-space:nowrap}
.rc-kind b{display:block;font-size:26px;font-weight:800}
.rc-kind span{font-size:15px;opacity:.9}
.rc-accent{height:6px;background:linear-gradient(90deg,#16A34A,#F59E0B)}
.rc-body{padding:26px 44px 10px}
.rc-row{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:13px 0;border-bottom:1.5px dashed #D5DEE8;font-size:21px}
.rc-row .k{color:#4B5563;font-weight:600}
.rc-row .v{font-weight:800;text-align:end}
.rc-amt{margin:22px 0 8px;border-radius:20px;background:#ECFDF3;border:2px solid #A7E3C0;padding:20px 26px;text-align:center}
.rc-amt .l{font-size:18px;color:#15803D;font-weight:700}
.rc-amt .n{font-size:52px;font-weight:800;color:#15803D;line-height:1.25;white-space:nowrap}
.rc-amt .n small{font-size:26px;margin-inline-start:8px}
.rc-amt .w{font-size:17px;color:#374151;font-weight:700;margin-top:6px;line-height:1.5}
.rc-amt.out{background:#FFF7ED;border-color:#FCD9A8}
.rc-amt.out .l,.rc-amt.out .n{color:#C2410C}
.rc-amt{position:relative}
.rc-stamp{position:absolute;inset-inline-start:18px;top:16px;transform:rotate(-10deg);border:3px solid #16A34A;color:#16A34A;border-radius:12px;padding:3px 12px;font-size:19px;font-weight:800;opacity:.9;background:rgba(255,255,255,.75)}
.rc-stamp.part{border-color:#D97706;color:#D97706}
.rc-bal{margin-top:16px;border-radius:16px;background:#F3F4F6;padding:14px 22px}
.rc-bal .r{display:flex;justify-content:space-between;font-size:19px;padding:5px 0;gap:12px}
.rc-bal .r b{white-space:nowrap}
.rc-sch{margin-top:16px;border-radius:16px;border:1.5px solid #E5E7EB;overflow:hidden}
.rc-sch .h{background:#F3F4F6;font-weight:800;font-size:17px;padding:10px 18px}
.rc-sch .r{display:flex;justify-content:space-between;gap:12px;padding:9px 18px;font-size:18px;border-top:1px solid #E5E7EB}
.rc-sch .r .st{font-size:15px;font-weight:700;color:#6B7280}
.rc-sch .r.ok .st{color:#16A34A}.rc-sch .r.late .st{color:#C2410C}
.rc-foot{padding:18px 44px 26px;display:flex;justify-content:space-between;color:#6B7280;font-size:15px}
.num{font-variant-numeric:tabular-nums}
`;

function html(r) {
  const logo = safeImageData(r.logo);
  const sub = [r.shopPhone ? `<span class="ph">${esc(r.shopPhone)}</span>` : '', r.address ? esc(r.address) : ''].filter(Boolean).join(' · ');
  return `
    <div class="rc-top">
      <div class="rc-brand">${logo ? `<img src="${logo}" alt="">` : ''}<div><div class="rc-shop">${esc(r.shop)}</div>${sub ? `<div class="rc-sub">${sub}</div>` : ''}</div></div>
      <div class="rc-kind"><b>${esc(r.title)}</b><span>${esc(r.refLabel)}</span></div>
    </div>
    <div class="rc-accent"></div>
    <div class="rc-body">
      <div class="rc-row"><span class="k">${esc(r.dateLabel)}</span><span class="v num">${esc(r.date)}</span></div>
      <div class="rc-row"><span class="k">${esc(r.nameLabel)}</span><span class="v">${esc(r.name)}</span></div>
      ${r.note ? `<div class="rc-row"><span class="k">${esc(r.noteLabel)}</span><span class="v">${esc(r.note)}</span></div>` : ''}
      ${(r.rows || []).map(([k, v]) => `<div class="rc-row"><span class="k">${esc(k)}</span><span class="v num">${esc(v)}</span></div>`).join('')}
      <div class="rc-amt ${r.out ? 'out' : ''}">${r.stamp ? `<div class="rc-stamp ${r.stamp.cls || ''}">${esc(r.stamp.text)}</div>` : ''}<div class="l">${esc(r.amountLabel)}</div><div class="n num">${esc(r.amount)}<small>${esc(r.sym)}</small></div>
        ${r.words ? `<div class="w">${esc(r.words)}</div>` : ''}
        ${r.extra ? `<div class="l" style="margin-top:6px;font-weight:600">${esc(r.extra)}</div>` : ''}</div>
      ${r.schedule?.length ? `<div class="rc-sch"><div class="h">${esc(r.scheduleTitle)}</div>${r.schedule.map((x) => `<div class="r ${x.cls || ''}"><span class="num">${esc(x.label)}</span><span><b class="num">${esc(x.amount)}</b> <span class="st">${esc(x.status)}</span></span></div>`).join('')}</div>` : ''}
      ${r.balances?.length ? `<div class="rc-bal">${r.balances.map(([k, v]) => `<div class="r"><span>${esc(k)}</span><b class="num">${esc(v)}</b></div>`).join('')}</div>` : ''}
    </div>
    <div class="rc-foot"><span>${esc(r.footer)}</span><span>${esc(r.thanks)}</span></div>`;
}

async function toCanvasEl(r, scale) {
  await document.fonts.ready;
  const host = document.createElement('div');
  host.className = 'offscreen';
  host.innerHTML = `<style>${CSS}</style>`;
  document.body.appendChild(host);
  try {
    const el = document.createElement('div');
    el.className = `rcpt ${r.dir === 'ltr' ? 'ltr' : ''}`;
    el.innerHTML = html(r);
    host.appendChild(el);
    const css = await ensureFontCSS(el);
    return await toCanvas(el, { pixelRatio: scale, width: W, height: el.offsetHeight, backgroundColor: '#ffffff', fontEmbedCSS: css, cacheBust: false });
  } finally {
    host.remove();
  }
}

/** يرسم المستند ويعيد Blob بصيغة JPEG */
export async function renderReceipt(r) {
  const canvas = await toCanvasEl(r, 1.6);
  return await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
}

/** نفس المستند كملف PDF (صفحة بعرض A4 وارتفاع حسب المحتوى) */
export async function renderReceiptPdf(r) {
  const canvas = await toCanvasEl(r, 2);
  const wPt = 595.28;
  const hPt = (canvas.height / canvas.width) * wPt;
  const pdf = new jsPDF({ unit: 'pt', format: [wPt, Math.max(hPt, 200)], compress: true });
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, wPt, hPt, undefined, 'FAST');
  pdf.setProperties({ title: r.title, creator: 'دفتر الديون والمصاريف YUSR' });
  return new Uint8Array(pdf.output('arraybuffer'));
}
