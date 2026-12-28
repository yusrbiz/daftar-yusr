// قراءة ملف الجدول في عامل منفصل (Web Worker): ملف تالف أو مصنوع لإيذاء التطبيق
// لا يستطيع تجميد الواجهة ولا العبث ببيانات التطبيق، لأن العامل معزول ويُنهى بعد القراءة
import * as XLSX from 'xlsx';

const MAX_ROWS = 20000;

self.onmessage = (ev) => {
  try {
    const { buf, csv } = ev.data;
    const wb = csv
      ? XLSX.read(new TextDecoder('utf-8').decode(buf).replace(/^\uFEFF/, ''), { type: 'string', raw: true })
      : XLSX.read(new Uint8Array(buf), { type: 'array', sheetRows: MAX_ROWS });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }) : [];
    // نعيد قيمًا بسيطة فقط (نص أو رقم)
    self.postMessage({ rows: rows.slice(0, MAX_ROWS).map((r) => Array.from(r, (v) => (typeof v === 'number' || typeof v === 'string' ? v : v == null ? '' : String(v)))) });
  } catch (e) {
    self.postMessage({ error: String((e && e.message) || e) });
  }
};
