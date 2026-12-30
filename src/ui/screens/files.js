// الصور والمستندات: حذفها حسب الشهر، وكل قسم (العملاء، الموردين، المصاريف) منفصل عن الآخر
import { html, useState, useEffect } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, isOwner } from '../../data/store.js';
import { useStore, Header, Seg, Toggle, Empty } from '../components.js';
import { openSheet, toast, toastError, withBusy, SheetHead } from '../nav.js';
import { bytesLabel } from '../../core/util.js';
import { SECTIONS, filesOf, fileMonths, sumFiles, deleteFiles, sweepFiles } from '../../data/files.js';
import { AttachmentCard, openAttachment } from '../attachments.js';
import { monthTitle } from './month.js';
import { NotAllowed } from './common.js';

const NAMES = { customers: 'العملاء', suppliers: 'الموردين', expenses: 'المصاريف' };
const size = (n) => html`<bdi class="num">${bytesLabel(n)}</bdi>`;
const parts = (g) => [g.images ? t('الصور: {n}', { n: g.images }) : '', g.docs ? t('المستندات: {n}', { n: g.docs }) : ''].filter(Boolean).join(' · ');

export function FilesScreen({ section = 'customers' }) {
  useStore();
  const [sec, setSec] = useState(section);
  const [type, setType] = useState('all');
  const [sel, setSel] = useState(() => new Set());
  useEffect(() => { sweepFiles().catch(() => {}); }, []);
  if (!isOwner()) return html`<${Header} title=${t('الصور والمستندات')} /><${NotAllowed} />`;
  const months = fileMonths(sec, type);
  const picked = months.filter((g) => sel.has(g.month));
  const total = sumFiles(months);
  const chosen = sumFiles(picked);
  const change = (fn) => (v) => { fn(v); setSel(new Set()); }; // الاختيار لا ينتقل من قسم إلى آخر
  const toggle = (k) => { const s = new Set(sel); if (s.has(k)) s.delete(k); else s.add(k); setSel(s); };
  const all = months.length > 0 && picked.length === months.length;
  const del = async () => {
    const r = await askDelete({ section: sec, type, months: picked.map((g) => g.month), sum: chosen });
    if (r) await runDelete(sec, picked.flatMap((g) => g.ids), r.backups, () => setSel(new Set()));
  };
  return html`<${Header} title=${t('الصور والمستندات')} />
    <div class="scroll"><div class="page">
      <${Seg} value=${sec} onChange=${change((v) => { setSec(v); setType('all'); })} options=${SECTIONS.map((v) => ({ v, l: t(NAMES[v]) }))} />
      <div class="mt8"><${Seg} small value=${type} onChange=${change(setType)} options=${[{ v: 'all', l: t('الكل') }, { v: 'image', l: t('الصور') }, { v: 'doc', l: t('المستندات') }]} /></div>
      ${months.length
        ? html`<div class="row between gap8 mt12 mb8"><div class="small"><b>${t('ملفات {s}', { s: t(NAMES[sec]) })}</b> <span class="muted">· <span class="num">${total.n}</span> · ${size(total.bytes)}</span></div>
            <button class="link bold" onClick=${() => setSel(all ? new Set() : new Set(months.map((g) => g.month)))}>${all ? t('إلغاء التحديد') : t('تحديد الكل')}</button></div>
          <div class="list">${months.map((g) => html`<div class="item plain filemonth" key=${`${sec}-${g.month}`}>
            <button class="grow row gap8" role="checkbox" aria-checked=${sel.has(g.month) ? 'true' : 'false'} aria-label=${monthTitle(g.month)} onClick=${() => toggle(g.month)}><span class=${`cbx ${sel.has(g.month) ? 'on' : ''}`}>${sel.has(g.month) && html`<${Icon} name="check" size=${15} stroke=${3} />`}</span>
              <span class="grow"><b>${monthTitle(g.month)}</b><span class="tiny muted fm-sub">${parts(g)} · ${size(g.bytes)}</span></span></button>
            <button class="btn sm outline" aria-label=${`${t('عرض')} ${monthTitle(g.month)}`} onClick=${() => openSheet(MonthFiles, { section: sec, type, month: g.month }, { full: true })}><${Icon} name="eye" size=${17} />${t('عرض')}</button>
          </div>`)}</div>
          <div class="hint mt12">${t('الشهر هو شهر العملية نفسها. الحذف يشمل الملفات فقط، والمبالغ والعمليات تبقى كما هي.')}</div>`
        : html`<${Empty} icon="image" title=${type === 'all' ? t('لا توجد ملفات في هذا القسم') : t('لا توجد نتائج')} text=${type === 'all' ? t('الصور والمستندات التي ترفقها بالعمليات تظهر هنا حسب شهرها.') : ''} />`}
    </div></div>
    ${chosen.n > 0 && html`<div class="selbar"><button class="btn danger block" onClick=${del}><${Icon} name="trash" size=${19} /><span class="dl"><span>${t('حذف ملفات {s}', { s: t(NAMES[sec]) })}</span><span class="dn">${t('الملفات: {n}', { n: chosen.n })} · ${size(chosen.bytes)}</span></span></button></div>`}`;
}

async function runDelete(section, ids, backups, done) {
  try {
    const r = await withBusy(t('جارٍ حذف الملفات…'), () => deleteFiles(section, ids, { backups }));
    if (done) done();
    toast(t('حُذفت الملفات: {n}', { n: r.n }));
  } catch (e) { toastError(e); }
}

const askDelete = (o) => openSheet(AskDelete, o, { dialog: true });
function AskDelete({ close, section, months, sum, name }) {
  const [backups, setBackups] = useState(false);
  return html`<div class="dialog" role="dialog">
    <h3>${name ? t('حذف هذا الملف؟') : t('حذف ملفات {s}؟', { s: t(NAMES[section]) })}</h3>
    <p>${name ? html`<bdi>${name}</bdi>` : html`${months.map(monthTitle).join('، ')}<br /><b>${t('الملفات: {n}', { n: sum.n })} · ${size(sum.bytes)}</b>`}</p>
    ${!name && html`<p class="small">${t('لا يُحذف شيء من القسمين الآخرين.')}</p>`}
    <div class="row between gap8 delbk"><div class="grow"><div class="small bold">${t('حذفها أيضًا من النسخ على هذا الجوال')}</div><div class="tiny muted">${backups ? t('تتحرر المساحة كلها الآن، ولا يمكن استرجاعها من الجوال.') : t('تبقى نسخة منها في النسخ السابقة حتى تنتهي مدتها.')}</div></div><${Toggle} on=${backups} onChange=${setBackups} /></div>
    <div class="btnrow mt16"><button class="btn" onClick=${() => close(null)}>${t('إلغاء')}</button><button class="btn danger" onClick=${() => close({ backups })}>${t('حذف')}</button></div>
  </div>`;
}

/** ملفات شهر واحد من قسم واحد: معاينتها وحذف واحد منها */
function MonthFiles({ close, section, type, month }) {
  useStore();
  const list = filesOf(section, { type, month });
  useEffect(() => { if (!list.length) close(); }, [list.length]);
  const who = (a) => (a.ownerType === 'expense' ? S.expenses.get(a.ownerId)?.note : S.contacts.get(S.txs.get(a.ownerId)?.contactId)?.name) || '';
  const one = async (a) => { const r = await askDelete({ section, name: a.name }); if (r) await runDelete(section, [a.id], r.backups); };
  return html`<${SheetHead} title=${`${t(NAMES[section])} · ${monthTitle(month)}`} close=${() => close()} />
    <div class="sh-body"><div class="atts">${list.map((a) => html`<div key=${a.id}><${AttachmentCard} att=${a} onOpen=${openAttachment} onRemove=${one} removeLabel=${t('حذف')} /><div class="tiny muted attwho">${who(a)}</div></div>`)}</div></div>`;
}
