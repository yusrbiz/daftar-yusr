// استيراد العملاء والموردين وأرصدتهم من ملف Excel أو CSV
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { isOwner, importContacts, findExistingFor } from '../../data/store.js';
import { useStore, Header, Seg, curShort, curName } from '../components.js';
import { toast, toastError, withBusy, go, back } from '../nav.js';
import { parseRows } from '../../core/importer.js';
import { fmt, primaryCurrency } from '../../core/money.js';
import { writeTemp } from '../../platform/files.js';
import { saveFileAs } from '../../platform/native.js';
import { NotAllowed } from './common.js';

const MAX_FILE = 15 * 1024 * 1024;
const READ_LIMIT = 30000; // أطول وقت لقراءة الملف قبل اعتباره تالفًا

/** يقرأ الجدول في عامل معزول، فلا يجمّد ملفٌ تالف التطبيقَ ولا يصل إلى بياناته */
async function readTable(file) {
  if (file.size > MAX_FILE) throw new Error('الملف كبير جدًا. الحد الأقصى 15 ميغابايت.');
  const csv = /\.csv$/i.test(file.name) || file.type === 'text/csv';
  const buf = await file.arrayBuffer();
  const bad = () => new Error('تعذرت قراءة الملف. تأكد أنه ملف Excel أو CSV سليم.');
  return new Promise((resolve, reject) => {
    const w = new Worker('./vendor/sheet.worker.js');
    const end = (f, v) => { clearTimeout(timer); w.terminate(); f(v); };
    const timer = setTimeout(() => end(reject, bad()), READ_LIMIT);
    w.onmessage = (ev) => (ev.data?.rows ? end(resolve, ev.data.rows) : end(reject, bad()));
    w.onerror = () => end(reject, bad());
    w.postMessage({ buf, csv }, [buf]);
  });
}

async function downloadTemplate() {
  try {
    const XLSX = await import('xlsx');
    const head = [t('الاسم'), t('الجوال'), t('النوع'), t('عليه'), t('له'), t('العملة'), t('ملاحظة')];
    const pc = primaryCurrency();
    const aoa = [head, [t('محمد العلي'), '0501234567', t('عميل'), 1500, '', pc, ''], [t('مؤسسة النور'), '', t('مورد'), '', 2400, pc, '']];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = head.map(() => ({ wch: 18 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customers');
    wb.Workbook = { Views: [{ RTL: true }] };
    const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
    const file = await writeTemp(`${t('نموذج استيراد العملاء')}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await saveFileAs(file);
  } catch (e) { toastError(e); }
}

export function ImportScreen() {
  useStore();
  const [res, setRes] = useState(null);
  const [fileName, setFileName] = useState('');
  const [existing, setExisting] = useState('skip');
  const [busy, setBusy] = useState(false);
  if (!isOwner()) return html`<${Header} title=${t('استيراد من Excel')} /><${NotAllowed} />`;

  const pick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const rows = await withBusy(t('جارٍ قراءة الملف…'), () => readTable(f));
      const r = parseRows(rows, primaryCurrency());
      if (!r.ok) { toast(t(r.error), 'err', 5000); return; }
      setFileName(f.name);
      setRes(r);
    } catch (er) { toastError(er); }
  };
  const recs = res?.records || [];
  const dup = recs.filter((r) => findExistingFor(r));
  const withBal = recs.filter((r) => Object.values(r.balances).some(Boolean));
  const run = async () => {
    setBusy(true);
    try {
      const out = await importContacts(recs, { existing, note: t('رصيد افتتاحي (استيراد)') });
      toast(t('أُضيف {c} شخصًا و{n} رصيدًا افتتاحيًا', { c: out.contacts, n: out.txs }), 'ok', 4000);
      setRes(null);
      back();
      go('people', { filter: 'customers' });
    } catch (e) { toastError(e); }
    setBusy(false);
  };

  return html`<${Header} title=${t('استيراد من Excel')} />
    <div class="scroll"><div class="page">
      <div class="card">
        <b>${t('أضف عملاءك ومورديك وأرصدتهم دفعة واحدة')}</b>
        <div class="small muted mt8" style="line-height:1.8">${t('جهّز ملف Excel أو CSV فيه الأعمدة: الاسم، الجوال، النوع (عميل أو مورد)، لك، عليك، العملة، ملاحظة. يكفي الاسم والمبلغ، والباقي اختياري. تُسجَّل الأرصدة كرصيد افتتاحي، ويمكنك التراجع عن الاستيراد كله من «السجل».')}</div>
        <button class="btn outline block mt12" onClick=${downloadTemplate}><${Icon} name="download" size=${18} />${t('تنزيل نموذج Excel جاهز')}</button>
        <label class="btn primary block mt8"><${Icon} name="upload" size=${18} />${t('اختيار الملف')}<input type="file" accept=".xlsx,.xls,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange=${pick} /></label>
      </div>

      ${res && html`
        <div class="card mt12">
          <div class="row between"><b class="small wrapname">${fileName}</b><span class="badge info">${t('{n} شخص', { n: recs.length })}</span></div>
          <div class="tiny muted mt4">${t('{n} برصيد', { n: withBal.length })}${res.errors.length ? ` · ${t('{n} صف فيه خطأ', { n: res.errors.length })}` : ''}</div>
          ${dup.length > 0 && html`<div class="note warn mt12"><span class="grow">${t('{n} منهم موجودون مسبقًا في دفترك', { n: dup.length })}</span></div>
            <div class="mt8"><${Seg} small value=${existing} onChange=${setExisting} options=${[{ v: 'skip', l: t('تخطي الموجودين') }, { v: 'add', l: t('إضافة رصيدهم أيضًا') }]} /></div>`}
          ${res.errors.length > 0 && html`<div class="tiny mt12" style="color:var(--danger)">${res.errors.slice(0, 6).map((e) => html`<div>${t('الصف {r}', { r: e.row })}: ${t(e.error)}${e.name ? ` (${e.name})` : ''}</div>`)}${res.errors.length > 6 ? '…' : ''}</div>`}
        </div>
        <div class="list mt12">${recs.slice(0, 60).map((r) => { const ex = findExistingFor(r); return html`<div class=${`item plain ${ex && existing === 'skip' ? 'void' : ''}`}>
          <div class="grow"><div class="t1 wrapname">${r.name}${ex ? html` <span class="badge gray">${t('موجود')}</span>` : ''}</div><div class="t2">${[t(r.kind === 'supplier' ? 'مورد' : r.kind === 'both' ? 'عميل ومورد' : 'عميل'), r.phone].filter(Boolean).join(' · ')}</div></div>
          <div class="end">${Object.entries(r.balances).filter(([, v]) => v).map(([c, v]) => html`<span class="num bold" style=${`color:var(${v > 0 ? '--me' : '--on'})`}>${fmt(Math.abs(v))} ${curShort(c)}</span><span class="tiny muted">${v > 0 ? t('عليه') : t('له')}</span>`)}</div>
        </div>`; })}</div>
        ${recs.length > 60 && html`<div class="tiny muted center mt8">${t('و{n} آخرون', { n: recs.length - 60 })}</div>`}
        <button class="btn primary block mt12" disabled=${busy || !recs.length} onClick=${run}><${Icon} name="check" size=${20} />${t('استيراد {n} شخص', { n: existing === 'skip' ? recs.length - dup.length : recs.length })}</button>`}
    </div></div>`;
}
