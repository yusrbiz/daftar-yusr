// كشف الحساب: اختيار الفترة، العرض، الإرسال عبر واتساب، الحفظ على الجوال، الطباعة، Excel
import { html, useState, useEffect, useMemo, useRef } from '../h.js';
import { Icon } from '../icons.js';
import { t, lang, langDir, isRtl } from '../i18n.js';
import { S, txsOf, closuresOf, business, settings, logStatement, peekStatementRef, attachmentsOf, updateContact, isOwner } from '../../data/store.js';
import { buildStatement, sectionHasContent, isCashType } from '../../core/ledger.js';
import { fmt, activeCurrencies } from '../../core/money.js';
import { fmtDate, fmtTime, monthLabel, dayKey, intlPhone, prettyIntl, safeFileName, norm, nowISO, phoneHint } from '../../core/util.js';
import { useStore, Header, Chips, Seg, Empty, Bal, Money, TypeIcon, typeLabel, curShort, curName, curColor, curHex, Toggle, Field, rateText, curList, isDiscount, DateInput } from '../components.js';
import { go, openSheet, SheetHead, toast, toastError, actionSheet, withBusy } from '../nav.js';
import { writeTemp, makeShareable, DATA } from '../../platform/files.js';
import { shareToWhatsApp, shareFiles, saveFileAs, printPdf, openFileExternal, openWhatsAppText } from '../../platform/native.js';
import { NotAllowed } from './common.js';
import { rawCell } from '../../export/cell.js';

export function fillTemplate(tpl, v) {
  return String(tpl || '')
    .replaceAll('[الاسم]', v.name ?? '')
    .replaceAll('[اسم المحل]', v.shop ?? business()?.name ?? '')
    .replaceAll('[الفترة]', v.period ?? '')
    .replaceAll('[التاريخ]', v.date ?? '')
    .replaceAll('[المبلغ والعملة]', v.amount ?? '')
    .replaceAll('[الرصيد]', v.balance ?? '');
}

// ---------- وصف الفترة ----------
export function periodLabel(p, st) {
  if (!p || p.kind === 'all') return t('كامل الحساب');
  if (p.kind === 'month') return `${monthLabel(p.y, p.m)}`;
  if (p.kind === 'range') return `${t('من')} ${fmtDate(p.from)} ${t('إلى')} ${fmtDate(p.to)}`;
  if (p.kind === 'closure') {
    const cl = st?.period?.closure;
    return cl ? `${t('من بعد آخر تصفير')} (${fmtDate(cl.at)})` : t('كامل الحساب (لا يوجد تصفير سابق)');
  }
  return '';
}

function periodFileLabel(p) {
  if (!p || p.kind === 'all') return t('كامل الحساب');
  if (p.kind === 'month') return `${p.y}-${String(p.m + 1).padStart(2, '0')}`;
  if (p.kind === 'range') return `${p.from}_${p.to}`;
  return t('بعد آخر تصفير');
}

// وصف الحركة كما يظهر للعميل (كلمة واحدة واضحة؛ الاتجاه يظهر من العمود)
function typeWord(tx) {
  return {
    debt_me: t('دين'), debt_on: t('دين'), received: t('دفعة'), paid: t('دفعة'),
    cash_me: t('بيع نقدي'), cash_on: t('شراء نقدي'),
    opening: t('رصيد سابق'), settle: tx.settleKind === 'discount' ? t('خصم') : t('تسوية'),
  }[tx.type];
}
function extraLines(tx, withNotes, withCash = true) {
  const out = [];
  // البيع النقدي لا يدخل في عمودي المدين والدائن: مبلغه يُكتب هنا
  if (isCashType(tx.type)) out.push(`${fmt(tx.amount)} ${curShort(tx.currency)} · ${t('مدفوع نقدًا، لا يدخل في الرصيد')}`);
  if (withCash && tx.paidNow) out.push(`${t('دُفع نقدًا عند الشراء')} ${fmt(tx.paidNow)} ${curShort(tx.currency)}`);
  if (tx.payCurrency) out.push(`${t('دُفع')} ${fmt(tx.payAmount)} ${curShort(tx.payCurrency)} · ${rateText(tx.payCurrency, tx.currency, tx.rate)}`);
  if (withNotes && tx.note) out.push(tx.note);
  if (tx.status === 'void') out.push(`[${t('ملغاة')}]`);
  return out;
}

const LRI = '⁦';
const PDI = '⁩';
const iso = (x) => `${LRI}${x}${PDI}`;
const escH = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** إجماليات قسم العملة: إجمالي الدفعات، الإجمالي بعد الدفعات، الخصم، الصافي */
export function secTotals(s) {
  const disc = s.discount || 0;
  let paid = 0;
  for (const r of s.rows) {
    if (r.void) continue;
    const tx = r.t;
    if (tx.type === 'received' || tx.type === 'paid' || (tx.type === 'settle' && tx.settleKind !== 'discount')) paid += Math.abs(tx.effect);
  }
  return { paid, before: s.closing - disc, disc, net: s.closing };
}
/** هل في الكشف بيع نقدي أو دفع عند الشراء؟ (يحدد ظهور خيار إخفاء النقدي) */
export const hasCashInfo = (st) => st.sections.some((s) => s.draw && (s.draw.me.cash > 0 || s.draw.on.cash > 0));
/**
 * سطور «إجمالي السحب في المدة» لقسم العملة: ما اشتراه منك، وما اشتريته منه.
 * مع إخفاء النقدي يبقى الآجل وحده حتى يطابق الإجمالي ما يظهر في الكشف.
 */
export function drawLines(s, withCash = true) {
  const out = [];
  if (!s.draw) return out;
  for (const k of ['me', 'on']) {
    const d = s.draw[k];
    const total = withCash ? d.total : d.credit;
    if (!total) continue;
    out.push({ label: t(k === 'me' ? 'إجمالي السحب في المدة' : 'إجمالي مشترياتي منه في المدة'), total, cash: withCash ? d.cash : 0, credit: d.credit });
  }
  return out;
}
/** عنوان الصافي بصياغة العميل */
export function netLabel(net, name) {
  if (net > 0) return t('الصافي المستحق على {name}', { name });
  if (net < 0) return t('الصافي المستحق لـ{name}', { name });
  return t('الرصيد صفر');
}

/** بناء نموذج المستند (PDF/Excel) من الكشف */
export function buildStatementDoc({ contact, st, period, ref, opts, filterDesc }) {
  const b = business() || {};
  const doc = {
    dir: langDir(),
    style: 'statement',
    title: t('كشف حساب'),
    fileTitle: `${t('كشف حساب')} - ${contact.name}`,
    header: {
      shop: b.name,
      shopPhone: b.phone || '',
      docLines: [`${t('رقم الكشف')}: ${iso(ref)}`, iso(fmtDate(nowISO()))],
      client: contact.name,
      clientLabel: t('اسم العميل'),
      period: periodLabel(period, st),
      info: [
        [t('الاسم'), contact.name],
        [t('الفترة'), periodLabel(period, st)],
        ...(opts.internalNote && contact.note ? [[t('ملاحظة'), contact.note]] : []),
      ],
    },
    notice: st.filtered
      ? `${t('تنبيه: هذا كشف مفلتر وليس كشفًا كاملًا')} — ${filterDesc}`
      : st.period.noClosure && period.kind === 'closure' ? t('لا يوجد تصفير سابق لهذا الحساب، لذلك يعرض الكشف كامل الحساب.') : '',
    contLabel: contact.name,
    footerText: `\u2068${b.name || ''}\u2069 · \u2068${t('دفتر الديون والمصاريف YUSR')}\u2069`,
    pageLabel: t('صفحة {i} من {n}'),
    sections: [],
  };
  const visible = st.sections.filter(sectionHasContent);
  visible.forEach((s, idx) => {
    const cur = s.currency;
    const sym = curShort(cur);
    const tot = secTotals(s);
    const rows = [];
    if (s.opening !== 0) {
      rows.push({ cells: { type: rawCell(`<div class="ty">${escH(t('رصيد سابق'))}</div>`), debit: s.opening > 0 ? fmt(s.opening) : '-', credit: s.opening < 0 ? fmt(-s.opening) : '-' },
        raw: { type: t('رصيد سابق'), debit: s.opening > 0 ? s.opening / 100 : null, credit: s.opening < 0 ? -s.opening / 100 : null } });
    }
    const withCash = opts.cash !== false;
    for (const r of s.rows) {
      const tx = r.t;
      if (!r.void && tx.type === 'settle' && tx.settleKind === 'discount') continue; // يظهر في خانة الخصم
      if (!withCash && isCashType(tx.type)) continue; // كشف بلا بيع نقدي: الأرصدة لا تتغير
      const extra = extraLines(tx, opts.notes, withCash);
      const dt = fmtDate(tx.occurredAt);
      rows.push({
        cls: r.void ? 'void' : '',
        cells: {
          type: rawCell(`<div class="ty">${escH(typeWord(tx))}</div><div class="dt">${escH(iso(dt))}</div>${extra.map((e) => `<div class="ex">${escH(e)}</div>`).join('')}`),
          debit: !r.void && tx.effect > 0 ? fmt(tx.effect) : '-',
          credit: !r.void && tx.effect < 0 ? fmt(-tx.effect) : '-',
        },
        raw: { type: `${typeWord(tx)} ${dt}${extra.length ? ` · ${extra.join(' · ')}` : ''}`, debit: !r.void && tx.effect > 0 ? tx.effect / 100 : null, credit: !r.void && tx.effect < 0 ? -tx.effect / 100 : null },
      });
    }
    const val = (c) => [fmt(Math.abs(c)), sym];
    doc.sections.push({
      color: idx === 0 ? '#1D2129' : curHex(cur),
      title: visible.length > 1 ? `${curName(cur)} (${sym})` : '',
      columns: [
        { key: 'type', label: t('نوع العملية'), width: '34%', xw: 30 },
        { key: 'debit', label: `${t('مدين')} (${t('عليه')})`, width: '33%', align: 'c', xw: 16 },
        { key: 'credit', label: `${t('دائن')} (${t('له')})`, width: '33%', align: 'c', xw: 16 },
      ],
      rows,
      box: [
        ...drawLines(s, withCash).flatMap((d) => [[d.label, ...val(d.total), 'draw'], ...(d.cash ? [[`${t('نقدي')} ${fmt(d.cash)} · ${t('آجل')} ${fmt(d.credit)}`, '', '', 'sub']] : [])]),
        [t('إجمالي الدفعات'), ...val(tot.paid), 'pay'],
        [t('الإجمالي بعد الدفعات'), ...val(tot.before), ''],
        [t('الخصم'), ...val(tot.disc), tot.disc ? 'disc' : ''],
        [netLabel(tot.net, contact.name), ...val(tot.net), 'net'],
        ...(s.current !== s.closing ? [[t('الرصيد الحالي اليوم'), ...val(s.current), 'sub']] : []),
      ],
    });
  });
  if (!doc.sections.length) doc.sections.push({ title: '', summary: [[t('الرصيد'), t('لا توجد حركات في هذه الفترة')]] });
  return doc;
}

// ======================= الشاشة =======================
export function StatementScreen({ contactId }) {
  useStore();
  const c = S.contacts.get(contactId);
  const now = new Date();
  // إذا صُفّي الحساب سابقًا يبدأ الكشف من بعد آخر تصفية (الحركات السابقة مرحّلة)
  const [kind, setKind] = useState(() => (closuresOf(contactId).some((x) => x.full) ? 'closure' : 'all'));
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [from, setFrom] = useState(dayKey(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(dayKey());
  const [currency, setCurrency] = useState('all');
  const [typeF, setTypeF] = useState('all');
  const [q, setQ] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [includeVoid, setIncludeVoid] = useState(false);
  const [limit, setLimit] = useState(150); // عرض آخر الحركات أولًا مع زر للأقدم (سرعة مع الحسابات الكبيرة)

  if (!isOwner()) return html`<${Header} title=${t('كشف حساب')} /><${NotAllowed} />`;
  if (!c) return html`<${Header} title=${t('كشف حساب')} /><${Empty} title=${t('غير موجود')} />`;

  const period = kind === 'month' ? { kind, y: ym.y, m: ym.m } : kind === 'range' ? { kind, from: from <= to ? from : to, to: from <= to ? to : from } : { kind };
  const txs = txsOf(contactId);
  const closures = closuresOf(contactId);
  const nq = norm(q);
  const filterFns = [];
  const fdesc = [];
  if (typeF !== 'all') {
    const groups = { debts: ['debt_me', 'debt_on'], payments: ['received', 'paid'], cash: ['cash_me', 'cash_on'], other: ['opening', 'settle'] };
    filterFns.push((x) => groups[typeF].includes(x.type));
    fdesc.push({ debts: t('الديون فقط'), payments: t('التسديدات فقط'), cash: t('البيع النقدي فقط'), other: t('الافتتاحي والتسويات فقط') }[typeF]);
  }
  if (nq) {
    const digits = nq.replace(/[^0-9.]/g, '');
    filterFns.push((x) => norm(x.note || '').includes(nq) || String(x.ref) === nq.replace('#', '') || (digits && (fmt(x.amount).replace(/,/g, '').includes(digits))) || fmtDate(x.occurredAt).includes(nq));
    fdesc.push(`${t('بحث')}: «${q}»`);
  }
  const filter = filterFns.length ? (x) => filterFns.every((f) => f(x)) : null;
  const st = buildStatement(txs, { period, closures, currency, filter, includeVoid });
  const curs = curList(st.current, txs);
  const filterDesc = fdesc.join('، ');

  const shortcuts = [
    { v: 'thisMonth', l: t('هذا الشهر') },
    { v: 'lastMonth', l: t('الشهر السابق') },
    { v: 'thisYear', l: t('هذه السنة') },
  ];
  const applyShortcut = (v) => {
    const d = new Date();
    if (v === 'thisMonth') { setKind('month'); setYm({ y: d.getFullYear(), m: d.getMonth() }); }
    if (v === 'lastMonth') { const p = new Date(d.getFullYear(), d.getMonth() - 1, 1); setKind('month'); setYm({ y: p.getFullYear(), m: p.getMonth() }); }
    if (v === 'thisYear') { setKind('range'); setFrom(`${d.getFullYear()}-01-01`); setTo(dayKey()); }
  };
  const shiftMonth = (n) => { const d = new Date(ym.y, ym.m + n, 1); setYm({ y: d.getFullYear(), m: d.getMonth() }); };

  const exportFlow = (mode) => openSheet(ExportSheet, { mode, contact: c, st, period, filterDesc }, { full: true });

  const more = async () => {
    const v = await actionSheet(t('خيارات الكشف'), [
      { value: 'print', label: t('طباعة'), icon: 'printer' },
      { value: 'share', label: t('مشاركة بتطبيق آخر'), icon: 'share' },
      { value: 'excel', label: t('تصدير Excel'), icon: 'sheet' },
      { value: 'images', label: t('حفظ كصور'), icon: 'image' },
      { value: 'void', label: includeVoid ? t('إخفاء الحركات الملغاة') : t('إظهار الحركات الملغاة'), icon: 'ban' },
    ]);
    if (v === 'void') setIncludeVoid(!includeVoid);
    else if (v) exportFlow(v);
  };

  return html`
    <${Header} title=${t('كشف حساب')} sub=${c.name} actions=${html`
      <button class="iconbtn" aria-label=${t('بحث')} onClick=${() => setShowSearch(!showSearch)}><${Icon} name="search" /></button>
      <button class="iconbtn" aria-label=${t('خيارات')} onClick=${more}><${Icon} name="dots" /></button>`} />
    <div class="scroll"><div class="page withbar">
      <${Seg} small value=${kind} onChange=${setKind} options=${[{ v: 'all', l: t('الكل') }, { v: 'month', l: t('شهر') }, { v: 'range', l: t('مدة') }, { v: 'closure', l: t('بعد التصفير') }]} />
      ${kind === 'month' && html`<div class="monthnav mt8">
        <button class="iconbtn" onClick=${() => shiftMonth(-1)}><${Icon} name="chevR" class="flipx" /></button>
        <span class="m">${monthLabel(ym.y, ym.m)}</span>
        <button class="iconbtn" onClick=${() => shiftMonth(1)}><${Icon} name="chevL" class="flipx" /></button>
      </div>`}
      ${kind === 'range' && html`<div class="mt8"><${Chips} options=${shortcuts} value=${null} onChange=${applyShortcut} /></div>`}
      ${kind === 'range' && html`<div class="row mt8">
        <div class="grow"><div class="flabel">${t('من')}</div><${DateInput} required type="date" value=${from} onInput=${(e) => setFrom(e.target.value)} /></div>
        <div class="grow"><div class="flabel">${t('إلى')}</div><${DateInput} required type="date" value=${to} onInput=${(e) => setTo(e.target.value)} /></div>
      </div>`}
      ${curs.length > 1 && html`<div class="mt8"><${Chips} value=${currency} onChange=${setCurrency} options=${[{ v: 'all', l: t('كل العملات') }, ...curs.map((x) => ({ v: x, l: curName(x) }))]} /></div>`}
      ${showSearch && html`<div class="mt8">
        <div class="search"><${Icon} name="search" size=${20} /><input class="input" placeholder=${t('ابحث بالمبلغ أو الملاحظة أو التاريخ أو الرقم')} value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
        <div class="mt8"><${Chips} value=${typeF} onChange=${setTypeF} options=${[{ v: 'all', l: t('كل الحركات') }, { v: 'debts', l: t('الديون') }, { v: 'payments', l: t('التسديدات') }, ...(hasCashInfo(st) ? [{ v: 'cash', l: t('البيع النقدي') }] : []), { v: 'other', l: t('افتتاحي وتسويات') }]} /></div>
      </div>`}

      ${kind === 'closure' && st.period.noClosure && html`<div class="note info mt12"><${Icon} name="info" size=${18} /><span class="grow">${t('لا يوجد تصفير سابق لهذا الحساب، لذلك يُعرض كامل الحساب.')}</span></div>`}
      ${kind === 'closure' && st.period.closure && html`<div class="note ok mt12"><${Icon} name="ok" size=${18} /><span class="grow">${t('آخر تصفير')}: <b>${fmtDate(st.period.closure.at, { time: true })}</b></span></div>`}
      ${st.filtered && html`<div class="note warn mt12"><${Icon} name="filter" size=${18} /><span class="grow">${t('نتائج مفلترة')}: ${filterDesc}. ${t('الأرصدة لا تتغير بالبحث.')}</span></div>`}

      ${st.sections.filter(sectionHasContent).length === 0 && html`<${Empty} icon="file" title=${t('لا توجد حركات')} text=${t('لا توجد حركات في هذه الفترة.')} />`}
      ${st.sections.filter(sectionHasContent).map((s) => html`<div class="card mt12 sec-cur" style=${`padding:0;--cc:${curColor(s.currency)}`}>
        <div style="padding:14px 14px 4px">
          ${curs.length > 1 && html`<div class="bold mb8 row gap6" style=${`color:${curColor(s.currency)}`}><span class="cdot" style=${`background:${curColor(s.currency)}`}></span>${curName(s.currency)} ${curShort(s.currency)}</div>`}
          ${s.opening !== 0 && html`<div class="st-box row between"><span class="l">${t('رصيد بداية الفترة')}</span><${Bal} cents=${s.opening} currency=${s.currency} /></div>`}
        </div>
        ${s.rows.length > limit && html`<button class="btn ghost sm block" style="margin:4px 0" onClick=${() => setLimit(limit + 500)}><${Icon} name="chevD" size=${16} style="transform:rotate(180deg)" />${t('عرض الحركات الأقدم ({n})', { n: s.rows.length - limit })}</button>`}
        ${s.rows.slice(-limit).map((r) => html`<button class=${`st-row ${r.void ? 'void' : ''}`} style="width:100%;text-align:start" onClick=${() => go('tx', { id: r.t.id })}>
          <div class="row gap6" style="min-width:0"><${TypeIcon} type=${r.t.type} size=${16} />
            <div class="grow"><div class="bold small wrapname">${typeLabel(r.t)}${r.t.note ? ` · ${r.t.note}` : ''}</div>
            <div class="tiny muted">${fmtDate(r.t.occurredAt, { time: true })}${r.t.paidNow ? ` · ${t('دُفع نقدًا')} ${fmt(r.t.paidNow)}` : ''}${r.t.attachmentCount ? ' · 📎' : ''}${r.void ? ` · ${t('ملغاة')}` : ''}</div></div></div>
          <div style="text-align:end"><div class="amt-type"><${Money} cents=${r.t.amount} currency=${r.t.currency} disc=${isDiscount(r.t)} type=${r.t.type} /></div></div>
        </button>`)}
        ${(() => {
          const tt = secTotals(s);
          return html`<div class="sumbox">
            ${drawLines(s).map((d) => html`<div class="srow draw"><span>${d.label}${d.cash ? html`<div class="tiny">${t('نقدي')} ${fmt(d.cash)} · ${t('آجل')} ${fmt(d.credit)}</div>` : ''}</span><b class="num">${fmt(d.total)} ${curShort(s.currency)}</b></div>`)}
            <div class="srow pay"><span>${t('إجمالي الدفعات')}</span><b class="num">${fmt(tt.paid)} ${curShort(s.currency)}</b></div>
            <div class="srow"><span>${t('الإجمالي بعد الدفعات')}</span><b class="num">${fmt(Math.abs(tt.before))} ${curShort(s.currency)}</b></div>
            <div class=${`srow ${tt.disc ? 'disc' : ''}`}><span>${t('الخصم')}</span><b class="num">${fmt(Math.abs(tt.disc))} ${curShort(s.currency)}</b></div>
            <div class="srow net"><span>${netLabel(tt.net, c.name)}</span><b class="num">${fmt(Math.abs(tt.net))} ${curShort(s.currency)}</b></div>
          </div>`;
        })()}
        ${s.current !== s.closing && html`<div class="tiny muted" style="padding:0 14px 12px">${t('الرصيد الحالي اليوم')}: <${Bal} cents=${s.current} currency=${s.currency} /></div>`}
      </div>`)}
    </div></div>
    <div class="bar-bottom"><div class="btnrow">
      <button class="btn wa" onClick=${() => exportFlow('wa')}><${Icon} name="whatsapp" size=${22} />${t('إرسال عبر واتساب')}</button>
      <button class="btn outline" onClick=${() => exportFlow('save')}><${Icon} name="download" size=${20} />${t('حفظ على الجوال')}</button>
    </div></div>`;
}

// ======================= نافذة التصدير والمعاينة =======================
function ExportSheet({ close, mode, contact, st, period, filterDesc }) {
  const stg = settings();
  const [format, setFormat] = useState(mode === 'excel' ? 'xlsx' : mode === 'images' ? 'images' : 'pdf');
  const [notes, setNotes] = useState(true);
  const [internalNote, setInternalNote] = useState(false);
  const [cash, setCash] = useState(true); // إظهار البيع النقدي وإجمالي السحب في الملف
  const cashInfo = hasCashInfo(st);
  const [gen, setGen] = useState(null); // {pdf, images, urls, files}
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [phone, setPhone] = useState(contact.phone || '');
  const [savePhone, setSavePhone] = useState(false);
  const pLabel = periodLabel(period, st);
  const [msg, setMsg] = useState(fillTemplate(t(stg.waTemplates.statement), { name: contact.name, period: pLabel }));
  const periodAtts = useMemo(() => {
    const ids = new Set(st.sections.flatMap((s) => s.rows.map((r) => r.t.id)));
    return [...ids].flatMap((id) => attachmentsOf(id));
  }, []);
  const [pickedAtts, setPickedAtts] = useState([]);
  const ref = useMemo(() => peekStatementRef(), []);
  const intl = intlPhone(phone, business()?.countryCode || '963');

  // كل تغيير في الخيارات يبدأ تجهيزًا جديدًا، ونتيجة التجهيز الأقدم تُهمل حتى لا تحلّ محل الأحدث
  const turn = useRef(0);
  const urlsRef = useRef([]);
  useEffect(() => () => { turn.current = -1; urlsRef.current.forEach((u) => URL.revokeObjectURL(u)); }, []);
  const generate = async () => {
    const my = ++turn.current;
    const live = () => turn.current === my;
    setBusy(true); setErr(''); setProgress(0); setGen(null);
    try {
      const doc = buildStatementDoc({ contact, st, period, ref, opts: { notes, internalNote, cash }, filterDesc });
      const base = safeFileName(`${t('كشف حساب')} - ${contact.name} - ${periodFileLabel(period)} - ${dayKey()}`);
      let main;
      const files = [];
      let urls = [];
      if (format === 'xlsx') {
        const { documentToXlsx, XLSX_MIME } = await import('../../export/excel.js');
        const bytes = documentToXlsx(doc);
        main = await writeTemp(`${base}.xlsx`, bytes, XLSX_MIME);
        files.push(main);
      } else {
        const { renderDocument } = await import('../../export/pdf.js');
        const r = await renderDocument(doc, { onProgress: (p) => live() && setProgress(p), images: true });
        if (!live()) return;
        urls = r.images.map((b) => URL.createObjectURL(b));
        urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
        urlsRef.current = urls;
        if (format === 'images') {
          for (let i = 0; i < r.images.length; i++) {
            const bytes = new Uint8Array(await r.images[i].arrayBuffer());
            files.push(await writeTemp(`${base} - ${i + 1}.jpg`, bytes, 'image/jpeg'));
          }
          main = files[0];
        } else {
          main = await writeTemp(`${base}.pdf`, r.pdf, 'application/pdf');
          files.push(main);
        }
      }
      if (!live()) return;
      setGen({ main, files, urls, doc, base });
    } catch (e) {
      if (live()) setErr(t(e.message || String(e)));
    }
    if (live()) setBusy(false);
  };

  useEffect(() => { generate(); }, [format, notes, internalNote, cash]);

  const log = (how) => logStatement({
    contactId: contact.id, periodLabel: pLabel, period, format, how, fileName: gen?.main?.name,
    filtered: st.filtered, filterDesc, balances: Object.fromEntries(st.sections.map((s) => [s.currency, { opening: s.opening, closing: s.closing }])),
  }).catch(() => {});

  const attFiles = async () => Promise.all(pickedAtts.map((a) => makeShareable(a.path, a.name, a.mime, DATA)));

  const sendWa = async () => {
    if (!gen) return;
    try {
      if (savePhone && phone && phone !== contact.phone) await updateContact(contact.id, { phone });
      const extra = [...gen.files.slice(1), ...(await attFiles())];
      await shareToWhatsApp({ file: gen.main, extra, phone: intl, text: msg });
      log('whatsapp');
      toast(t('فُتح واتساب. راجع المستلم وأكّد الإرسال هناك.'), 'ok', 4000);
      close(true);
    } catch (e) {
      if (e?.code === 'NOT_INSTALLED') {
        toast(t('واتساب غير مثبت. اختر طريقة مشاركة أخرى.'), 'err');
        await shareOther();
      } else toastError(e);
    }
  };
  const shareOther = async () => {
    if (!gen) return;
    try {
      await shareFiles({ files: [...gen.files, ...(await attFiles())], text: msg, title: t('كشف حساب') });
      log('share');
    } catch (e) { if (!/cancel/i.test(e?.message || '')) toastError(e); }
  };
  const save = async () => {
    if (!gen) return;
    try {
      for (const f of gen.files) await saveFileAs(f);
      log('save');
      toast(t('تم حفظ الكشف على الجوال'));
      const open = await actionSheet(t('تم الحفظ'), [{ value: 'open', label: t('فتح الملف'), icon: 'file' }, { value: 'done', label: t('تم'), icon: 'check' }]);
      if (open === 'open') await openFileExternal(gen.main).catch((e) => toastError(e?.code === 'NO_APP' ? t('لا يوجد تطبيق لفتح الملف') : e));
      close(true);
    } catch (e) { if (e?.code !== 'CANCELED') toastError(e); }
  };
  const print = async () => {
    if (!gen) return;
    try { await printPdf(gen.main, gen.base); log('print'); } catch (e) { toastError(e); }
  };

  const title = { wa: t('إرسال عبر واتساب'), save: t('حفظ على الجوال'), share: t('مشاركة الكشف'), print: t('طباعة الكشف'), excel: t('تصدير Excel'), images: t('حفظ كصور') }[mode];
  return html`
    <${SheetHead} title=${title} close=${() => close()} />
    <div class="sh-body">
      <div class="card flat" style="padding:12px 14px">
        <div class="bold wrapname">${contact.name}</div>
        <div class="small muted">${pLabel} · ${t('كشف رقم {n}', { n: ref })}</div>
        ${st.filtered && html`<div class="badge warn mt8">${t('كشف مفلتر')}</div>`}
      </div>

      ${mode !== 'print' && mode !== 'excel' && html`<div class="mt12"><${Seg} small value=${format} onChange=${setFormat} options=${[{ v: 'pdf', l: 'PDF' }, { v: 'images', l: t('صور') }, { v: 'xlsx', l: 'Excel' }]} /></div>`}

      <div class="card flat mt12" style="padding:6px 14px">
        <div class="row between" style="padding:8px 0"><span class="small">${t('إظهار ملاحظات الحركات')}</span><${Toggle} on=${notes} onChange=${setNotes} /></div>
        ${cashInfo && html`<div class="row between" style="padding:8px 0;border-top:1px solid var(--line)"><span class="small">${t('إظهار البيع النقدي')}<div class="tiny muted">${t('لا يغيّر الرصيد؛ أطفئه ليظهر الآجل فقط')}</div></span><${Toggle} on=${cash} onChange=${setCash} /></div>`}
        ${contact.note && html`<div class="row between" style="padding:8px 0;border-top:1px solid var(--line)"><span class="small">${t('إضافة الملاحظة الداخلية للشخص')}</span><${Toggle} on=${internalNote} onChange=${setInternalNote} /></div>`}
      </div>

      <div class="flabel mt16 mb8">${t('معاينة')}</div>
      ${busy && html`<div class="card center"><div class="spinner" style="margin:0 auto 10px"></div><div class="small">${t('جارٍ تجهيز الكشف…')}</div>
        <div class="progress mt8"><div style=${`width:${Math.round(progress * 100)}%`}></div></div></div>`}
      ${err && html`<div class="note danger"><${Icon} name="alert" size=${18} /><span class="grow">${err}</span></div>`}
      ${!busy && gen && (gen.urls.length
        ? html`<div class="pages-preview">${gen.urls.map((u) => html`<img src=${u} alt="" />`)}</div><div class="tiny muted">${t('{n} صفحة', { n: gen.urls.length })}</div>`
        : html`<div class="card flat row"><${Icon} name="sheet" size=${28} /><div class="grow small wrapname">${gen.main.name}</div></div>`)}

      ${mode === 'wa' && html`
        <${Field} label=${t('المستلم')} hint=${intl ? `${t('واتساب')}: ${prettyIntl(intl)} — ${t('تأكد من الرقم قبل الإرسال')}` : t('لا يوجد رقم. أضف الرقم أو اختر المستلم داخل واتساب.')}>
          <input class="input ltr" type="tel" value=${phone} onInput=${(e) => setPhone(e.target.value)} placeholder=${phoneHint(business()?.countryCode)} />
        </${Field}>
        ${phone && phone !== contact.phone && html`<div class="row between mt8"><span class="small">${t('حفظ الرقم في بيانات الشخص')}</span><${Toggle} on=${savePhone} onChange=${setSavePhone} /></div>`}
        <${Field} label=${t('الرسالة')}><textarea class="textarea" value=${msg} onInput=${(e) => setMsg(e.target.value)}></textarea></${Field}>`}

      ${(mode === 'wa' || mode === 'share') && periodAtts.length > 0 && html`<div class="card flat mt12" style="padding:10px 14px">
        <div class="small bold mb8">${t('إرسال مرفقات محددة مع الكشف (اختياري)')}</div>
        ${periodAtts.slice(0, 30).map((a) => html`<label class="row between" style="padding:6px 0"><span class="small wrapname grow">${a.name}</span>
          <input type="checkbox" checked=${pickedAtts.some((x) => x.id === a.id)} onChange=${(e) => setPickedAtts(e.target.checked ? [...pickedAtts, a] : pickedAtts.filter((x) => x.id !== a.id))} /></label>`)}
      </div>`}
    </div>
    <div class="sh-foot">
      ${mode === 'wa' && html`<div class="btnrow"><button class="btn wa" disabled=${!gen || busy} onClick=${sendWa}><${Icon} name="whatsapp" size=${22} />${t('إرسال')}</button><button class="btn outline" style="flex:none;width:56px" disabled=${!gen || busy} onClick=${shareOther} aria-label=${t('مشاركة')}><${Icon} name="share" /></button></div>`}
      ${(mode === 'save' || mode === 'excel' || mode === 'images') && html`<button class="btn primary block" disabled=${!gen || busy} onClick=${save}><${Icon} name="download" size=${20} />${t('حفظ')}</button>`}
      ${mode === 'share' && html`<button class="btn primary block" disabled=${!gen || busy} onClick=${shareOther}><${Icon} name="share" size=${20} />${t('مشاركة')}</button>`}
      ${mode === 'print' && html`<button class="btn primary block" disabled=${!gen || busy} onClick=${print}><${Icon} name="printer" size=${20} />${t('طباعة')}</button>`}
    </div>`;
}

// ======================= رسالة واتساب نصية =======================
function WaTextSheet({ close, contact, text }) {
  const [phone, setPhone] = useState(contact.phone || '');
  const [msg, setMsg] = useState(text);
  const intl = intlPhone(phone, business()?.countryCode || '963');
  const send = async () => {
    try {
      await openWhatsAppText(intl, msg);
      toast(t('فُتح واتساب. أكمل الإرسال هناك.'));
      close(true);
    } catch (e) { toastError(e); }
  };
  return html`
    <${SheetHead} title=${t('رسالة واتساب')} close=${() => close()} />
    <div class="sh-body">
      <${Field} label=${t('المستلم')} hint=${intl ? prettyIntl(intl) : t('بدون رقم: اختر المستلم داخل واتساب')}><input class="input ltr" type="tel" value=${phone} onInput=${(e) => setPhone(e.target.value)} /></${Field}>
      <${Field} label=${t('الرسالة')} hint=${t('يمكنك تعديل النص قبل الإرسال')}><textarea class="textarea" style="min-height:140px" value=${msg} onInput=${(e) => setMsg(e.target.value)}></textarea></${Field}>
    </div>
    <div class="sh-foot"><button class="btn wa block" onClick=${send}><${Icon} name="whatsapp" size=${22} />${t('فتح واتساب')}</button></div>`;
}

export function openWaText(contact, text) {
  return openSheet(WaTextSheet, { contact, text }, {});
}
