// معاينة ملفات PDF داخل التطبيق (دون إنترنت)
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

let last = { bytes: null, doc: null };

async function getDoc(bytes) {
  if (last.bytes === bytes && last.doc) return last.doc;
  const task = pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false, standardFontDataUrl: './vendor/standard_fonts/' });
  const doc = await task.promise;
  last = { bytes, doc };
  return doc;
}

export async function pdfPageCount(bytes) {
  return (await getDoc(bytes)).numPages;
}

export async function renderPdfPage(bytes, n, widthPx) {
  const doc = await getDoc(bytes);
  const page = await doc.getPage(n);
  const vp1 = page.getViewport({ scale: 1 });
  const scale = widthPx / vp1.width;
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
  return canvas;
}
