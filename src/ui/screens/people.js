import { html, useState, useMemo } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, contactsList, can, isOwner, analysis, txsOf, archiveContact, deleteContact, creditState, closuresOf, lastClosureOf, business, settings, attachmentsOf } from '../../data/store.js';
import { useStore, Header, Chips, Empty, Bal, Avatar, KIND_LABEL, useProgressive, curName, curShort, curColor, curList, Money, balWords } from '../components.js';
import { ContactRow, TxRow, dueLabel, SectionTitle, daysText } from './common.js';
import { go, back, actionSheet, toast, toastError, confirmDialog, openSheet, SheetHead } from '../nav.js';
import { openContactForm, openNewTx, openSettleForm, openDiscountForm, termText } from './forms.js';
import { openInMaps, openDirections } from '../map.js';
import { FLOW_META, FLOWS, typeForFlow, flowHint, flowLabel, fitFont, fitLabel } from '../components.js';
import { DrawCard } from './draw.js';
import { fmtDate, fmtRelative, prettyIntl, intlPhone, daysBetween, dayKey } from '../../core/util.js';
import { lastClosure, sortKey, TX, isCashType, drawOf } from '../../core/ledger.js';
import { fmt, activeCurrencies } from '../../core/money.js';
import { openDrop } from '../drop.js';
import { Count } from '../motion.js';
import { monthKey } from '../../core/shared.js';
import { callPhone, openWhatsAppText } from '../../platform/native.js';
import { fillTemplate, openWaText } from './statement.js';
import { QuickBtn } from './quick.js';
import { Banners, GettingStarted, StartSteps } from './start.js';
import { RecurringDueCard } from './recurring.js';

function lastPeopleFilter() {
  try { const v = localStorage.getItem('daftar.pf'); if (v === 'customers' || v === 'suppliers') return v; } catch (_) { /* */ }
  return 'customers';
}

/**
 * أول صفحة العملاء أو الموردين، لكل عملة: الإجمالي (ما على العملاء أو ما للموردين) وبجانبه ما حُصّل أو سُدّد هذا الشهر،
 * وتحتهما شريط يبيّن المتأخر، ثم العدد والجهة المعاكسة إن وُجدت. يُحسب من أسماء هذه الصفحة فقط.
 */
function SideHero({ side, rows, onLate }) {
  const sup = side === 'suppliers';
  const T = {};
  const at = (c) => (T[c] = T[c] || { main: 0, other: 0, late: 0, n: 0, month: 0, cash: 0 });
  const now = monthKey();
  const payType = sup ? 'paid' : 'received'; // سداد العميل لي، أو سدادي للمورد
  const cashType = sup ? 'cash_on' : 'cash_me'; // بيع نقدي للعميل، أو شراء نقدي من المورد
  const debtType = sup ? 'debt_on' : 'debt_me';
  for (const { c: person, a } of rows) {
    for (const [c, v] of Object.entries(a.bal)) {
      if (!v) continue;
      const x = at(c);
      if (v > 0 !== sup) { x.main += Math.abs(v); x.n++; } else x.other += Math.abs(v);
    }
    for (const o of a.open) if (o.overdue && (o.direction === 'on') === sup) at(o.currency).late += o.overdueAmount;
    // محصَّل الشهر: من الآجل (سداد الديون) ومن النقدي (البيع النقدي وما دُفع عند الشراء)
    for (const x of txsOf(person.id)) {
      if (x.status !== 'active' || monthKey(new Date(x.occurredAt)) !== now) continue;
      if (x.type === payType) at(x.currency).month += x.amount;
      else if (x.type === cashType) at(x.currency).cash += x.amount;
      else if (x.type === debtType && x.paidNow) at(x.currency).cash += x.paidNow;
    }
  }
  const curs = [...new Set([...activeCurrencies().filter((c, i) => !i || T[c]), ...Object.keys(T)])];
  const fit = (v) => `font-size:${fitFont(1.62, fmt(v).length + 3, '50vw - 64px')}`;
  const l1 = t(sup ? 'إجمالي ما للموردين' : 'إجمالي ما على العملاء');
  const l2 = t(sup ? 'دُفع هذا الشهر' : 'حُصّل هذا الشهر');
  const lfit = fitLabel(Math.max(l1.length, l2.length));
  return html`<div class=${`mhero shero ${sup ? 'sup' : 'cus'}`}>
    ${curs.map((c) => {
      const x = T[c] || { main: 0, other: 0, late: 0, n: 0, month: 0, cash: 0 };
      const late = Math.min(x.late, x.main);
      const got = x.month + x.cash;
      const split = `${t('آجل')} ${fmt(x.month)} · ${t('نقدي')} ${fmt(x.cash)}`;
      return html`<div class="hcur" key=${c}>
        <div class="htiles">
          <div class="htile"><div class="hl" style=${lfit}>${l1}</div><div class="hv" style=${fit(x.main)}><${Count} v=${x.main} /> <small>${curShort(c)}</small></div>${got > 0 && html`<div class="hs" aria-hidden="true"> </div>`}</div>
          <div class="htile"><div class="hl" style=${lfit}>${l2}</div><div class="hv" style=${fit(got)}><${Count} v=${got} /> <small>${curShort(c)}</small></div>${got > 0 && html`<div class="hs num" style=${fitLabel(split.length, 0.74)}>${split}</div>`}</div>
        </div>
        ${late > 0 && html`<div class="slate" role="img" aria-label=${`${t('متأخر')} ${Math.round((late / x.main) * 100)}%`}><i style=${`width:${Math.max(4, (late / x.main) * 100)}%`}></i></div>`}
        <div class="hchips">
          <span class="hchip">${t(sup ? 'موردون لهم دين: {n}' : 'عملاء عليهم دين: {n}', { n: x.n })}</span>
          ${late > 0 && html`<button class="hchip bad" onClick=${onLate}>${t('متأخر')} <b class="num">${fmt(late)}</b></button>`}
          ${x.other > 0 && html`<span class="hchip">${t(sup ? 'عليهم' : 'لهم')} <b class="num">${fmt(x.other)}</b></span>`}
        </div>
      </div>`;
    })}
  </div>`;
}

/** نص سحب الشهر تحت الاسم عند الترتيب به: «سحب الشهر 1,300 ر.س» (لكل عملة فيها سحب) */
function drawText(draw, side) {
  if (!draw) return '';
  const k = side === 'suppliers' ? 'on' : 'me';
  const parts = Object.entries(draw).map(([cur, s]) => [cur, s[k].total || s[k === 'me' ? 'on' : 'me'].total]).filter(([, v]) => v > 0).map(([cur, v]) => `${fmt(v)} ${curShort(cur)}`);
  return parts.length ? `${t(side === 'suppliers' ? 'مشتريات الشهر' : 'سحب الشهر')} ${parts.join(' + ')}` : '';
}

export function PeopleScreen({ filter: f0, sort: s0, pushed, side }) {
  useStore();
  const [q, setQ] = useState('');
  // تبويب العملاء أو الموردين: القائمة محصورة في جهته، والشرائح للتصفية داخلها
  const [filter, setFilter0] = useState(f0 || (side ? 'all' : lastPeopleFilter()));
  const setFilter = (v) => { setFilter0(v); if (['customers', 'suppliers'].includes(v)) { try { localStorage.setItem('daftar.pf', v); } catch (_) { /* */ } } };
  const [sort, setSort] = useState(s0 || 'recent');
  const DEF_DIR = { recent: 'desc', balance: 'desc', draw: 'desc', debtDate: 'asc', due: 'asc', name: 'asc' };
  const [dir, setDir] = useState(DEF_DIR[s0 || 'recent']);
  // البحث يشمل العملاء والموردين معًا
  const onSide = (c) => (side === 'suppliers' ? c.kind === 'supplier' || c.kind === 'both' : c.kind !== 'supplier');
  const list0 = contactsList({ q, filter: q && (filter === 'customers' || filter === 'suppliers') ? 'all' : filter, sort, dir });
  const list = side && !q ? list0.filter(({ c }) => onSide(c)) : list0;
  const newKind = side ? (side === 'suppliers' ? 'supplier' : 'customer') : filter === 'suppliers' ? 'supplier' : 'customer';
  const { visible, sentinel } = useProgressive(list, 50);
  const owner = isOwner();
  const archive = filter === 'archived'; // الأرشيف صفحة مستقلة تُفتح من «المزيد»
  const filters = [
    ...(side ? [{ v: 'all', l: t('الكل'), icon: 'people' }] : [{ v: 'customers', l: t('العملاء'), icon: 'people' }, { v: 'suppliers', l: t('الموردون'), icon: 'truck' }]),
    { v: 'overdue', l: t('متأخر'), icon: 'clock' },
    { v: 'settled', l: t('مسوّى'), icon: 'check' },
  ];
  // عند القدوم من الرئيسية بفلتر «لك» أو «عليك» يظهر كشريحة مؤقتة يمكن إزالتها
  const tmp = { me: t('عليهم'), on: t('لهم') }[filter];
  if (tmp) filters.unshift({ v: filter, l: tmp, icon: 'filter' });
  // أسماء هذه الصفحة كلها (بلا تصفية) لحساب الإجمالي في أعلاها
  const sideRows = side && !q ? contactsList({}).filter(({ c }) => onSide(c)) : [];
  const pickSort = (v) => { setSort(v); setDir(DEF_DIR[v]); };
  const count = [...S.contacts.values()].filter((c) => !c.archived && (!side || onSide(c))).length;
  // صفحة العملاء هي أول ما يفتح عليه التطبيق: تحمل التنبيهات المهمة وبداية المستخدم الجديد
  const landing = side === 'customers' && !pushed;
  const fresh = landing && owner && S.contacts.size === 0; // بطاقة البداية والبيانات التجريبية لصاحب الدفتر فقط
  const DIR_TXT = {
    recent: { desc: 'الأحدث حركة أولًا', asc: 'الأقدم حركة أولًا' },
    balance: { desc: 'الأكبر مبلغًا أولًا', asc: 'الأصغر مبلغًا أولًا' },
    draw: { desc: 'الأكثر سحبًا هذا الشهر أولًا', asc: 'الأقل سحبًا هذا الشهر أولًا' },
    debtDate: { asc: 'الأقدم دَينًا أولًا', desc: 'الأحدث دَينًا أولًا' },
    due: { asc: 'الأقرب استحقاقًا أولًا', desc: 'الأبعد استحقاقًا أولًا' },
    name: { asc: 'الاسم من الألف إلى الياء', desc: 'الاسم من الياء إلى الألف' },
  };
  const sorts = [
    { v: 'recent', l: t('آخر حركة') },
    { v: 'balance', l: t('المبلغ') },
    ...(archive ? [] : [{ v: 'draw', l: t(side === 'suppliers' ? 'مشتريات الشهر' : 'سحب الشهر') }]),
    { v: 'debtDate', l: t('تاريخ الدين') },
    { v: 'due', l: t('الاستحقاق') },
    { v: 'name', l: t('الاسم') },
  ];
  return html`
    <${Header} title=${archive ? t('الأرشيف') : side ? t(side === 'suppliers' ? 'الموردين' : 'العملاء') : t('الأشخاص')} count=${archive ? null : count} countLabel=${archive ? '' : side ? t(side === 'suppliers' ? '{n} مورد' : '{n} عميل', { n: count }) : t('{n} شخص', { n: count })} backBtn=${!!pushed}
      actions=${!archive && html`<button class="iconbtn soft" aria-label=${t('تذكير جماعي عبر واتساب')} onClick=${() => chooseBulkReminder()}><${Icon} name="megaphone" /></button><${QuickBtn} />${can('contact.create') && html`<button class="iconbtn soft" aria-label=${side ? t(side === 'suppliers' ? 'إضافة مورد' : 'إضافة عميل') : t('إضافة شخص')} onClick=${() => openContactForm({ thenOpen: true, kind: newKind })}><${Icon} name="userPlus" /></button>`}`} />
    <div class="scroll"><div class=${`page ${pushed ? '' : 'withnav'}`}>
      ${landing && html`<${Banners} />`}
      ${side && !q && sideRows.length > 0 && html`<${SideHero} side=${side} rows=${sideRows} onLate=${() => setFilter('overdue')} />`}
      ${landing && owner && !q && html`<${RecurringDueCard} /><${StartSteps} />`}
      ${fresh ? html`<${GettingStarted} />` : html`
      <div class=${`search ${side && !q && sideRows.length > 0 ? 'mt12' : ''}`}><${Icon} name="search" size=${20} /><input class="input" placeholder=${t('ابحث بالاسم أو الرقم')} value=${q} onInput=${(e) => setQ(e.target.value)} />
        ${q && html`<button class="iconbtn clear" onClick=${() => setQ('')}><${Icon} name="x" size=${18} /></button>`}</div>
      <div class="sortbar mt12">
        ${!archive && html`<button class=${`sortbtn ${filter !== 'all' && filter !== 'customers' && filter !== 'suppliers' ? 'on' : ''}`} aria-haspopup="listbox" aria-label=${`${t('عرض')}: ${filters.find((o) => o.v === filter)?.l}`} onClick=${async (e) => { const v = await openDrop(e, { options: filters, value: filter }); if (v !== undefined) setFilter(v === filter && tmp ? lastPeopleFilter() : v); }}>
          <${Icon} name="filter" size=${16} />${filters.find((o) => o.v === filter)?.l}<${Icon} name="chevD" size=${15} class="chv" /></button>`}
        <button class="sortbtn" aria-haspopup="listbox" aria-label=${`${t('ترتيب')}: ${sorts.find((o) => o.v === sort)?.l}`} onClick=${async (e) => { const v = await openDrop(e, { options: sorts, value: sort }); if (v !== undefined) pickSort(v); }}>
          <${Icon} name="sort" size=${16} />${sorts.find((o) => o.v === sort)?.l}<${Icon} name="chevD" size=${15} class="chv" /></button>
        <button class="sortdir" aria-label=${`${t('عكس الترتيب')} — ${t(DIR_TXT[sort][dir])}`} onClick=${() => setDir(dir === 'asc' ? 'desc' : 'asc')}>
          <${Icon} name="up" size=${15} style=${dir === 'asc' ? '' : 'opacity:.3'} /><${Icon} name="down" size=${15} style=${dir === 'desc' ? '' : 'opacity:.3'} />
        </button>
      </div>
      ${filter === 'overdue' && list.length > 0 && html`<button class="btn wa block mt8" onClick=${openBulkReminder}><${Icon} name="megaphone" size=${20} />${t('تذكير الكل عبر واتساب')}</button>`}
      <div class="mt12">
        ${list.length === 0
          ? S.contacts.size === 0
            ? html`<${Empty} icon="userPlus" title=${t('لا يوجد أشخاص بعد')} text=${t('أضف عملاءك ومورديك لتسجيل ما لك وما عليك.')}>${can('contact.create') && html`<button class="btn primary" onClick=${() => openContactForm({ thenOpen: true, kind: newKind })}>${side ? t(side === 'suppliers' ? 'إضافة مورد' : 'إضافة عميل') : t('إضافة شخص')}</button>`}</${Empty}>`
            : side && !q && filter === 'all' && !list0.some(({ c }) => onSide(c))
              ? html`<${Empty} icon="userPlus" title=${t(side === 'suppliers' ? 'لا يوجد موردون بعد' : 'لا يوجد عملاء بعد')}>${can('contact.create') && html`<button class="btn primary" onClick=${() => openContactForm({ thenOpen: true, kind: newKind })}>${t(side === 'suppliers' ? 'إضافة مورد' : 'إضافة عميل')}</button>`}</${Empty}>`
            : archive && !q
              ? html`<${Empty} icon="archive" title=${t('لا يوجد أحد في الأرشيف')} text=${t('من تؤرشفه من صفحته يظهر هنا، وتستطيع إعادته في أي وقت.')} />`
            : html`<${Empty} icon="search" title=${t('لا توجد نتائج')} text=${q ? t('جرّب كتابة جزء من الاسم أو آخر أرقام الهاتف.') : t('لا يوجد أشخاص ضمن هذا الفلتر.')} />`
          : html`<div class="list">${visible.map(({ c, a, draw }) => html`<${ContactRow} c=${c} a=${a} hideBalance=${false} quick=${can('tx.create')} sub2=${sort === 'draw' ? drawText(draw, side) : ''} />`)}</div>${sentinel}`}
      </div>`}
    </div></div>`;
}

// ======================= صفحة الشخص =======================

export function PersonScreen({ id }) {
  useStore();
  const c = S.contacts.get(id);
  const [showVoid, setShowVoid] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [info, setInfo] = useState(false);
  const [flt, setFlt] = useState('all');
  // بعد تصفية الحساب تُرحَّل الحركات السابقة وتظهر الحركات الجديدة فقط
  const cls = c ? closuresOf(id) : [];
  const carried = (x) => { const cl = lastClosure(cls, x.currency); return !!(cl && sortKey(x) <= cl.afterKey); };
  const all = c ? [...txsOf(id)].reverse().filter((x) => showVoid || x.status !== 'void') : [];
  const a = c ? analysis(id) : null;
  const openMap = new Map((a?.open || []).map((o) => [o.t.id, o]));
  const paidIds = new Set();
  if (a) for (const map of Object.values(a.alloc)) for (const it of map.values()) if (TX[it.t.type]?.debt && it.remaining === 0) paidIds.add(it.t.id);
  const oldCount = all.filter(carried).length;
  const base = showOld || flt !== 'all' ? all : all.filter((x) => !carried(x));
  // عرض الآجل فقط أو النقدي فقط: البيع الذي دُفع جزء منه عند الشراء يظهر في الاثنين، لأن فيه جزءًا نقديًا وجزءًا آجلًا
  const isCredit = (x) => x.type === 'debt_me' || x.type === 'debt_on';
  const isCash = (x) => isCashType(x.type) || x.paidNow > 0;
  const txs = flt === 'open' ? base.filter((x) => openMap.has(x.id)) : flt === 'late' ? base.filter((x) => openMap.get(x.id)?.overdue) : flt === 'paid' ? base.filter((x) => paidIds.has(x.id))
    : flt === 'credit' ? base.filter(isCredit) : flt === 'cash' ? base.filter(isCash) : base;
  const { visible, sentinel } = useProgressive(txs, 40);
  if (!c) return html`<${Header} title=${t('غير موجود')} /><${Empty} title=${t('هذا الشخص غير موجود')} />`;
  const owner = isOwner();
  const voidCount = txsOf(id).filter((x) => x.status === 'void').length;
  const curs = curList(a.bal, txsOf(id));
  const cl = lastClosureOf(id, 'all');

  const menu = async () => {
    const v = await actionSheet(c.name, [
      owner && { value: 'edit', label: t('تعديل البيانات'), icon: 'edit' },
      owner && { value: 'archive', label: c.archived ? t('إلغاء الأرشفة') : t('أرشفة'), sub: c.archived ? '' : t('متاح فقط إذا كان الرصيد صفرًا'), icon: 'archive' },
      owner && { value: 'delete', label: t('حذف نهائي'), sub: t('متاح فقط إذا لم تُسجَّل عليه أي حركة'), icon: 'trash', danger: true },
    ]);
    try {
      if (v === 'edit') await openContactForm({ contact: c });
      if (v === 'archive') {
        if (!c.archived && !(await confirmDialog({ title: t('أرشفة {name}؟', { name: c.name }), message: t('يختفي من القائمة الرئيسية وتبقى كل بياناته في الأرشيف والتقارير.'), ok: t('أرشفة') }))) return;
        await archiveContact(id, !c.archived);
        toast(c.archived ? t('أُعيد إلى القائمة') : t('تمت الأرشفة'));
      }
      if (v === 'delete') {
        if (!(await confirmDialog({ title: t('حذف {name} نهائيًا؟', { name: c.name }), message: t('يُحذف الاسم من الدفتر. يمكنك التراجع من «السجل» ضمن آخر 50 عملية.'), ok: t('حذف'), danger: true }))) return;
        await deleteContact(id);
        back();
        toast(t('حُذف {name}', { name: c.name }));
      }
    } catch (e) { toastError(e); }
  };

  const waReminder = () => openWaText(c, reminderText(c, a));
  const call = async () => {
    if (!c.phone2) return callPhone(c.phone);
    const v = await actionSheet(t('اتصال'), [{ value: c.phone, label: c.phone, icon: 'phone' }, { value: c.phone2, label: c.phone2, sub: t('الرقم الثاني'), icon: 'phoneCall' }]);
    if (v) callPhone(v);
  };
  // ملخص المستحقات: إجمالي المستحق والمتأخر وأقرب موعد لكل عملة واتجاه
  const openInv = [...a.open].sort((x, y) => ((x.nextDue || '9') < (y.nextDue || '9') ? -1 : (x.nextDue || '9') > (y.nextDue || '9') ? 1 : 0));
  const dueSummary = [];
  for (const dir of ['me', 'on']) {
    for (const cur of curs) {
      const list = openInv.filter((o) => o.direction === dir && o.currency === cur);
      if (!list.length) continue;
      const total = list.reduce((x, o) => x + o.remaining, 0);
      const next = list.find((o) => o.nextDue) || null;
      const overdueAmt = list.reduce((x, o) => x + (o.overdueAmount || 0), 0);
      dueSummary.push({ dir, cur, total, next, overdueAmt, count: list.length });
    }
  }
  const lateParts = dueSummary.filter((d) => d.overdueAmt > 0).map((d) => `${fmt(d.overdueAmt)} ${curShort(d.cur)}`);
  // أقرب دفعة قادمة (غير متأخرة) من كل الديون المفتوحة
  let nextUp = null;
  for (const o of openInv) for (const x of o.installments) if (x.remaining > 0 && x.due && !x.overdue && (!nextUp || x.due < nextUp.due)) nextUp = { ...x, o };
  const dd = nextUp ? daysBetween(dayKey(), nextUp.due) : 0;
  const nextText = !nextUp ? '' : dd === 0 ? t('يستحق اليوم') : dd === 1 ? t('يستحق غدًا') : dd <= 30 ? t('أقرب سداد بعد {n}', { n: daysText(dd) }) : `${t('أقرب سداد')}: ${fmtDate(nextUp.due)}`;
  const summaryLine = [lateParts.length ? `${t('متأخر')} ${lateParts.join(' + ')}` : '', nextText].filter(Boolean).join(' · ');
  const newFlow = (f) => openNewTx({ contactId: id, type: typeForFlow(f, c, a.bal) });
  const cnt = { open: a.open.length, late: a.open.filter((o) => o.overdue).length, paid: paidIds.size };
  // زرّا «آجل» و«نقدي» يظهران لمن سُجّل له بيع أو شراء نقدي؛ غيره كل مبيعاته آجلة
  const hasCash = txsOf(id).some((x) => x.status !== 'void' && isCash(x));
  // إجمالي المعروض عند اختيار «آجل» أو «نقدي»، بالأرقام نفسها التي في بطاقة السحب لكل المدة
  const kindTotals = [];
  if (flt === 'credit' || flt === 'cash') {
    const d = drawOf(txsOf(id));
    for (const k of ['me', 'on']) for (const cur of Object.keys(d)) if (d[cur][k][flt] > 0) kindTotals.push({ k, cur, v: d[cur][k][flt] });
  }
  const bothSides = new Set(kindTotals.map((x) => x.k)).size > 1;
  const hasInfo = c.phone || c.phone2 || c.location || c.payTerm || c.creditLimit || (c.note && owner);
  const cs = creditState(c, a.bal);

  const rowExtra = (tx) => {
    const o = openMap.get(tx.id);
    if (o) {
      const paidN = o.installments.filter((x) => x.remaining === 0).length;
      const pct = Math.round(((o.original - o.remaining) / o.original) * 100);
      return html`<div class="row wrap gap6 mt4"><span class=${`badge ${o.overdue ? 'warn' : 'info'}`}>${t('متبقي')} ${fmt(o.remaining)}</span>${o.nextDue ? html`<span class=${`badge ${o.overdue ? 'warn' : 'info'}`}>${dueLabel(o)}</span>` : ''}${o.installments.length > 1 ? html`<span class="tiny muted">${t('مسدد {p} من {n} دفعات', { p: paidN, n: o.installments.length })}</span>` : ''}</div>
        ${(o.installments.length > 1 || pct > 0) && html`<div class="progress inst mt4"><div style=${`width:${pct}%`}></div></div>`}`;
    }
    if (paidIds.has(tx.id) && tx.status === 'active') return html`<div class="mt4"><span class="badge ok">${t('مسددة')}</span></div>`;
    return null;
  };

  return html`
    <${Header} title=${c.name} sub=${[t(KIND_LABEL[c.kind]), c.phone].filter(Boolean).join(' · ')}
      actions=${html`
        ${(c.phone || c.phone2) && html`<button class="iconbtn" aria-label=${t('اتصال')} onClick=${() => (c.phone ? call() : callPhone(c.phone2))}><${Icon} name="phone" /></button>`}
        ${owner && html`<button class="iconbtn" aria-label=${t('خيارات')} onClick=${menu}><${Icon} name="dots" /></button>`}`} />
    <div class="scroll"><div class="page">
      ${c.archived && html`<div class="banner info"><${Icon} name="archive" size=${18} />${t('هذا الشخص مؤرشف')}</div>`}
      <div class="card balcard" role="button" onClick=${() => dueSummary.length && setExpanded(!expanded)}>
        ${curs.length === 0 && html`<div class="center muted">${t('لا توجد حركات بعد. ابدأ بتسجيل أول حركة.')}</div>`}
        ${curs.map((x, i) => html`<div class=${`row between ${i ? 'mt12' : ''}`} style="align-items:center">
          <div class="small bold row gap6" style=${`color:${curColor(x)}`}><span class="cdot" style=${`background:${curColor(x)}`}></span>${curName(x)}</div>
          <${Bal} cents=${a.bal[x]} currency=${x} size=${fitFont(1.45, fmt(Math.abs(a.bal[x])).length + curShort(x).length + 1, '100vw - 72px')} />
        </div>`)}
        ${summaryLine && html`<div class=${`sumline mt12 ${lateParts.length ? 'late' : ''}`}><${Icon} name=${lateParts.length ? 'clock' : 'calendar'} size=${16} /><span class="grow">${summaryLine}</span>${dueSummary.length > 0 && html`<${Icon} name=${expanded ? 'chevD' : 'chevL'} size=${16} />`}</div>`}
        ${cs && html`<div class=${`limitbar mt12 ${cs.over ? 'over' : cs.pct >= 80 ? 'near' : ''}`}>
          <div class="row between small wrap gap6"><span>${t('سقف الدين')}: <b class="num">${fmt(cs.limit)}</b> ${curShort(cs.currency)}</span><b>${cs.over ? t('تجاوز السقف بـ {x}', { x: `${fmt(cs.over)} ${curShort(cs.currency)}` }) : t('المستخدَم {p}%', { p: cs.pct })}</b></div>
          <div class="progress mt4"><div style=${`width:${Math.min(100, cs.pct)}%`}></div></div>
        </div>`}
        ${expanded && dueSummary.map((d) => html`<div class="mt12" style="border-top:1px solid var(--line);padding-top:10px">
          <div class="row between"><span class="small">${d.dir === 'me' ? t('إجمالي المستحق عليه') : t('إجمالي المستحق له')}</span><b><${Money} cents=${d.total} currency=${d.cur} /></b></div>
          ${d.next && html`<div class="row between wrap gap6 mt8"><span class="small">${t('أقرب موعد سداد')}</span><span class="row wrap gap6"><b class="num small"><${Money} cents=${d.next.dueAmount} currency=${d.cur} /></b><span class=${`badge ${d.next.overdue ? 'warn' : 'info'}`}>${dueLabel(d.next)}</span></span></div>`}
          ${d.overdueAmt > 0 && html`<div class="row between mt8"><span class="small" style="color:var(--warn)">${t('متأخر')}</span><b class="num" style="color:var(--warn)"><${Money} cents=${d.overdueAmt} currency=${d.cur} /></b></div>`}
          <div class="tiny muted mt4">${t('{n} ديون مفتوحة', { n: d.count })}</div>
        </div>`)}
      </div>

      <div class="actions2 mt12">
        ${FLOWS.map((f) => html`<button class=${`actbtn flow ${f}`} onClick=${() => newFlow(f)}>
          <span class="fsign"><${Icon} name=${FLOW_META[f].icon} size=${28} stroke=${3.2} /></span><span class="grow"><div class="a1">${t(flowLabel(f, c, a.bal))}</div><div class="a2">${f === 'in' ? t('آجل أو نقدي') : t(flowHint(f, c, a.bal))}</div></span></button>`)}
      </div>

      <div class="iconrow mt12">
        <button onClick=${() => go('statement', { contactId: id })}><${Icon} name="file" size=${21} /><span>${t('كشف حساب')}</span></button>
        <button class="wa" onClick=${waReminder}><${Icon} name="whatsapp" size=${21} /><span>${t('واتساب')}</span></button>
        ${owner && html`<button onClick=${() => openDiscountForm(id)}><${Icon} name="scale" size=${21} /><span>${t('خصم')}</span></button>`}
        ${owner && html`<button onClick=${() => go('exchange', { contactId: id })}><${Icon} name="exchange" size=${21} /><span>${t('صرف عملة')}</span></button>`}
      </div>

      ${owner && html`<${DrawCard} contactId=${id} />`}

      ${hasInfo && html`<button class="infohead mt12" onClick=${() => setInfo(!info)}><${Icon} name="info" size=${17} /><span class="grow">${t('معلومات')}</span><${Icon} name=${info ? 'chevD' : 'chevL'} size=${16} /></button>`}
      ${hasInfo && info && html`<div class="card" style="padding:4px 16px">
        ${c.phone && html`<div class="kv"><span class="k">${t('الجوال')}</span><button class="v num link" onClick=${() => callPhone(c.phone)}>${c.phone}</button></div>`}
        ${c.phone2 && html`<div class="kv"><span class="k">${t('الرقم الثاني')}</span><button class="v num link" onClick=${() => callPhone(c.phone2)}>${c.phone2}</button></div>`}
        ${c.payTerm && html`<div class="kv"><span class="k">${t('مدة السداد')}</span><span class="v">${termText(c.payTerm)}</span></div>`}
        ${c.creditLimit && html`<div class="kv"><span class="k">${t('سقف الدين')}</span><span class="v num">${fmt(c.creditLimit.amount)} ${curShort(c.creditLimit.currency)}</span></div>`}
        ${c.location && html`<div class="kv"><span class="k">${t('العنوان')}</span><span class="v row gap6" style="align-items:center"><span class="wrapname small">${c.location.address || `${c.location.lat.toFixed(5)}, ${c.location.lng.toFixed(5)}`}</span>
          <button class="iconbtn" aria-label=${t('فتح في الخرائط')} onClick=${() => openInMaps(c.location, c.name)}><${Icon} name="mapPin" size=${18} /></button>
          <button class="iconbtn" aria-label=${t('الاتجاهات')} onClick=${() => openDirections(c.location)}><${Icon} name="navigate" size=${18} /></button></span></div>`}
        ${c.note && owner && html`<div class="kv"><span class="k">${t('ملاحظة')}</span><span class="v">${c.note}</span></div>`}
      </div>`}

      <div class="sec-title"><h2>${t('الحركات')}</h2>
        ${voidCount > 0 && html`<button class="link" onClick=${() => setShowVoid(!showVoid)}>${showVoid ? t('إخفاء الملغاة') : t('عرض الملغاة ({n})', { n: voidCount })}</button>`}</div>
      ${(cnt.open > 0 || cnt.paid > 0 || hasCash) && html`<div class="mb8"><${Chips} value=${flt} onChange=${setFlt} options=${[
        { v: 'all', l: t('الكل') }, ...(hasCash ? [{ v: 'credit', l: t('آجل') }, { v: 'cash', l: t('نقدي') }] : []),
        ...(cnt.open > 0 || cnt.paid > 0 ? [{ v: 'open', l: t('مفتوحة'), n: cnt.open || null }, ...(cnt.late ? [{ v: 'late', l: t('متأخرة'), n: cnt.late }] : []), { v: 'paid', l: t('مسددة'), n: cnt.paid || null }] : [])]} /></div>`}
      ${kindTotals.length > 0 && html`<div class="kindtot mb8"><span class="muted">${t('الإجمالي')}</span>
        <span class="row wrap gap6">${kindTotals.map((x) => html`<span>${bothSides ? `${t(x.k === 'me' ? 'بيع' : 'شراء')} ` : ''}<b class=${`num ${flt}`}>${fmt(x.v)}</b> <small>${curShort(x.cur)}</small></span>`)}</span></div>`}
      ${txs.length ? html`<div class="list">${visible.map((tx) => html`<${TxRow} tx=${tx} showName=${false} extra=${rowExtra(tx)} />`)}</div>${sentinel}` : html`<div class="card muted center small">${flt !== 'all' ? t('لا توجد حركات بهذا التصنيف') : oldCount ? t('لا توجد حركات جديدة بعد آخر تصفية') : t('لا توجد حركات')}</div>`}
      ${flt === 'all' && oldCount > 0 && html`<button class="btn outline block mt12" onClick=${() => setShowOld(!showOld)}><${Icon} name="archive" size=${18} />${showOld ? t('إخفاء الحركات المرحّلة') : t('الحركات المرحّلة قبل التصفية ({n})', { n: oldCount })}</button>
        ${cl && html`<div class="tiny muted center mt8">${t('آخر تصفية للحساب')}: ${fmtDate(cl.at, { time: true })}</div>`}`}
    </div></div>`;
}


/** نص التذكير عبر واتساب لشخص */
export function reminderText(c, a) {
  const st = settings();
  const curs = curList(a.bal, txsOf(c.id));
  const o = a.open.filter((x) => x.direction === 'me').sort((x, y) => ((x.nextDue || '9') < (y.nextDue || '9') ? -1 : 1))[0];
  if (o && o.nextDue) return fillTemplate(t(st.waTemplates.reminder), { name: c.name, date: fmtDate(o.nextDue), amount: `${fmt(o.dueAmount || o.remaining)} ${curShort(o.currency)}` });
  return fillTemplate(t(st.waTemplates.balance), { name: c.name, balance: curs.filter((x) => a.bal[x]).map((x) => balanceForCustomer(a.bal[x], x)).join(` ${t('و')} `) || t('مسوّى') });
}

/** تذكير جماعي: يفتح واتساب لكل متأخر بالتتابع */
function BulkReminderSheet({ close, list }) {
  const [i, setI] = useState(0);
  const [sent, setSent] = useState({});
  const b = business();
  const cur = list[i];
  const send = async () => {
    const { c, a } = cur;
    try {
      await openWhatsAppText(intlPhone(c.phone || '', b?.countryCode || '963'), reminderText(c, a));
      setSent({ ...sent, [c.id]: true });
      setI(i + 1);
    } catch (e) { toastError(e); }
  };
  return html`
    <${SheetHead} title=${t('تذكير جماعي عبر واتساب')} close=${() => close()} />
    <div class="sh-body">
      <div class="note info mb12"><${Icon} name="info" size=${18} /><span class="grow">${t('يُفتح واتساب لكل شخص برسالة جاهزة. أرسلها ثم ارجع للتطبيق للانتقال للتالي.')}</span></div>
      <div class="list">${list.map(({ c, a }, k) => html`<div class=${`item ${k === i ? 'on' : ''}`}>
        <${Avatar} name=${c.name} />
        <div class="grow"><div class="t1 wrapname">${c.name}</div><div class="t2">${c.phone || t('بدون رقم')}</div></div>
        <span class=${`badge ${sent[c.id] ? 'ok' : k === i ? 'info' : 'gray'}`}>${sent[c.id] ? t('أُرسل') : k === i ? t('التالي') : `${k + 1}`}</span>
      </div>`)}</div>
    </div>
    <div class="sh-foot">${cur
      ? html`<div class="btnrow"><button class="btn wa" onClick=${send}><${Icon} name="whatsapp" size=${22} />${t('إرسال إلى {name}', { name: cur.c.name })} (${i + 1}/${list.length})</button>
          <button class="btn outline" style="flex:none" onClick=${() => setI(i + 1)}>${t('تخطي')}</button></div>`
      : html`<button class="btn primary block" onClick=${() => close(true)}>${t('تم')} · ${t('أُرسل {n}', { n: Object.keys(sent).length })}</button>`}</div>`;
}

export function openBulkReminder(mode = 'overdue') {
  const list = mode === 'all'
    ? contactsList({ filter: 'me', sort: 'balance', dir: 'desc' }).filter(({ a }) => Object.values(a.bal).some((v) => v > 0))
    : contactsList({ filter: 'overdue', sort: 'due', dir: 'asc' }).filter(({ a }) => a.open.some((o) => o.overdue && o.direction === 'me'));
  if (!list.length) return toast(mode === 'all' ? t('لا يوجد أحد عليه دين لك') : t('لا يوجد متأخرون عليهم ديون لك'), 'err', 4000);
  return openSheet(BulkReminderSheet, { list }, { full: true });
}

/** اختيار من نرسل لهم التذكير */
export async function chooseBulkReminder() {
  const all = contactsList({ filter: 'me' }).filter(({ a }) => Object.values(a.bal).some((v) => v > 0)).length;
  const late = contactsList({ filter: 'overdue' }).filter(({ a }) => a.open.some((o) => o.overdue && o.direction === 'me')).length;
  const v = await actionSheet(t('تذكير جماعي عبر واتساب'), [
    { value: 'overdue', label: t('المتأخرون فقط'), sub: t('{n} شخص تجاوز تاريخ الاستحقاق', { n: late }), icon: 'clock' },
    { value: 'all', label: t('كل من عليه دين لك'), sub: t('{n} شخص', { n: all }), icon: 'user' },
  ]);
  if (v) openBulkReminder(v);
}

export function balanceForCustomer(cents, cur) {
  // صياغة من وجهة نظر العميل في الرسائل
  const amt = `${fmt(Math.abs(cents))} ${curShort(cur)}`;
  return cents > 0 ? `${amt} ${t('مستحقة عليكم')}` : `${amt} ${t('مستحقة لكم')}`;
}
