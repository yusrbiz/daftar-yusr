// تصدير Excel من نفس نموذج المستند المستخدم في PDF
import * as XLSX from 'xlsx';

function sheetName(s, used) {
  // شروط Excel: بلا رموز معينة، ولا يبدأ الاسم أو ينتهي بفاصلة عليا، ولا يتكرر ولو اختلفت حالة الأحرف
  const n = String(s || 'Sheet').replace(/[\\/?*[\]:\u0000-\u001f]/g, ' ').slice(0, 28).replace(/^['\s]+|['\s]+$/g, '') || 'Sheet';
  let k = n;
  let i = 2;
  while (used.has(k.toLowerCase())) k = `${n.slice(0, 25)} ${i++}`;
  used.add(k.toLowerCase());
  return k;
}

/** doc: نفس بنية renderDocument. يعيد Uint8Array لملف xlsx */
export function documentToXlsx(doc) {
  const wb = XLSX.utils.book_new();
  const used = new Set();
  const head = [[doc.header?.shop || ''], [doc.title || ''], ...(doc.header?.docLines || []).map((l) => [l]), ...(doc.header?.info || []).map(([k, v]) => [k, v])];
  if (doc.notice) head.push([doc.notice]);
  const sections = doc.sections.length ? doc.sections : [{ title: doc.title, columns: [], rows: [] }];
  for (const sec of sections) {
    const aoa = [...head, []];
    if (sec.title) aoa.push([sec.title]);
    for (const [k, v] of sec.summary || []) aoa.push([k, v]);
    if (sec.summary?.length) aoa.push([]);
    if (sec.columns?.length) {
      aoa.push(sec.columns.map((c) => c.label));
      for (const r of sec.rows || []) {
        aoa.push(sec.columns.map((c) => {
          const raw = r.raw && r.raw[c.key];
          return raw !== undefined && raw !== null ? raw : r.cells[c.key] ?? '';
        }));
      }
    }
    for (const [k, v] of sec.end || []) aoa.push([k, v]);
    if (sec.box) { aoa.push([]); for (const [k, n, sym] of sec.box) aoa.push([k, `${n} ${sym}`]); }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = (sec.columns?.length ? sec.columns : [{}, {}]).map((c) => ({ wch: c.xw || 18 }));
    XLSX.utils.book_append_sheet(wb, ws, sheetName(sec.title || doc.title, used));
  }
  wb.Workbook = { Views: [{ RTL: doc.dir !== 'ltr' }] };
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Uint8Array(out);
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
