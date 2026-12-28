import { html, useState } from '../h.js';
import { QuickBar } from './quick.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, business, homeTotals, recentTxs, isOwner, session, hasLock, logout, can, kv, analysis, hasDemoData, seedDemo, clearDemo, setKV, settings } from '../../data/store.js';
import { useStore, Money, Empty, curName, curShort, curColor, Avatar, Bal, fitFont } from '../components.js';
import { activeCurrencies } from '../../core/money.js';
import { TxRow, DueRow, SectionTitle, daysText } from './common.js';
import { go, setTab, openSheet, confirmDialog, toast, toastError, withBusy } from '../nav.js';
import { useApp, setApp } from '../appstate.js';
import { enableNotifications } from '../reminders.js';
import { isNative } from '../../platform/native.js';
import { fmtRelative, daysBetween, dayKey, fmtDate } from '../../core/util.js';
import { fmt } from '../../core/money.js';
import { openNewTx, openContactForm, openExpenseForm } from './forms.js';
import { startUpdateFlow } from './about.js';
import { openBulkReminder } from './people.js';
import { RecurringDueCard } from './recurring.js';

function StatusLine() {
  const bs = kv('backupState') || {};
  const local = bs.lastDailyAt ? fmtRelative(bs.lastDailyAt) : null;
  const off = [bs.lastOffsiteAt, bs.lastDriveAt, bs.lastFolderAt].filter(Boolean).sort().pop();
  const stale = !off || daysBetween(dayKey(new Date(off)), dayKey()) > OFFSITE_DAYS;
  return html`<div class="status-line">
    <span class=${`dot ${stale && S.txs.size ? 'warn' : ''}`}></span>
    <span>${t('محفوظ على الجهاز')}${local ? ` · ${t('آخر نسخة')}: ${local}` : ''}</span>
  </div>`;
}

export const OFFSITE_DAYS = 14;

// سؤال الإشعارات: يظهر مرة، وإذا أغلقه المستخدم لا يعود إلا بعد شهر
const NOTIF_ASK = 'daftar.notifAsk';
const notifAskDue = () => { try { return Date.now() - Number(localStorage.getItem(NOTIF_ASK) || 0) > 30 * 864e5; } catch (_) { return false; } };
const snoozeNotif = () => { try { localStorage.setItem(NOTIF_ASK, String(Date.now())); } catch (_) { /* */ } setApp({}); };
async function askNotif() {
  try {
    if ((await enableNotifications()) === 'granted') { toast(t('تم تشغيل الإشعارات')); return; }
    snoozeNotif();
    go('reminders'); // رُفض الإذن: الشاشة تشرح كيف يُسمح به من إعدادات الجوال
  } catch (e) { toastError(e); }
}

/** تنبيه واحد فقط في كل مرة، بترتيب الأهمية */
function Banners() {
  const app = useApp();
  const bs = kv('backupState') || {};
  if (app.update?.available || app.update?.downloaded) {
    return html`<div class="banner info"><${Icon} name="sparkles" size=${18} /><span class="grow">${app.update.downloaded ? t('تم تنزيل التحديث، أعد التشغيل لتطبيقه') : t('يتوفر إصدار جديد من التطبيق')}</span>
      <button class="btn primary" onClick=${startUpdateFlow}>${app.update.downloaded ? t('إعادة التشغيل') : t('تحديث')}</button></div>`;
  }
  if (app.backup?.error && isOwner()) {
    return html`<div class="banner warn"><${Icon} name="warn" size=${18} /><span class="grow">${t('فشل النسخ الاحتياطي اليومي ويحتاج إعادة محاولة')}</span><button class="btn outline" onClick=${() => go('backup')}>${t('عرض')}</button></div>`;
  }
  if (isOwner() && hasDemoData()) {
    return html`<div class="banner info"><${Icon} name="sparkles" size=${18} /><span class="grow">${t('هذه بيانات تجريبية للتجربة فقط')}</span><button class="btn outline" onClick=${removeDemo}>${t('حذفها')}</button></div>`;
  }
  if (isNative && isOwner() && app.notif && app.notif !== 'granted' && settings().reminders.enabled && notifAskDue() && homeTotals().open.some((o) => o.direction === 'me')) {
    return html`<div class="banner info"><${Icon} name="bell" size=${18} /><span class="grow">${t('هل تريد إشعارًا عند تأخر العملاء عن السداد؟')}</span>
      <button class="btn primary" onClick=${askNotif}>${t('نعم')}</button><button class="iconbtn" aria-label=${t('لاحقًا')} onClick=${snoozeNotif}><${Icon} name="x" size=${18} /></button></div>`;
  }
  if (isOwner() && S.txs.size >= 5) {
    const off = [bs.lastOffsiteAt, bs.lastDriveAt, bs.lastFolderAt].filter(Boolean).sort().pop();
    const days = off ? daysBetween(dayKey(new Date(off)), dayKey()) : null;
    if (days == null || days > OFFSITE_DAYS) {
      return html`<div class="banner warn"><${Icon} name="drive" size=${18} /><span class="grow">${days == null ? t('لا توجد نسخة محفوظة خارج الجوال بعد') : t('آخر نسخة خارج الجوال قبل {n}', { n: daysText(days) })}</span>
        <button class="btn outline" onClick=${() => go('backup')}>${t('احفظ الآن')}</button></div>`;
    }
  }
  return null;
}

function SummaryCard() {
  const tot = homeTotals();
  const curs = [...new Set([...activeCurrencies(), ...Object.keys(tot.me).filter((c) => tot.me[c] || tot.on[c])])];
  const multi = curs.length > 1;
  return html`<div class="card">
    ${curs.map((c) => html`<div class="cur-block">
      ${multi && html`<div class="cur-label" style=${`color:${curColor(c)}`}><span class="cdot" style=${`background:${curColor(c)}`}></span>${curName(c)} ${curShort(c)}</div>`}
      <div class="sum">
        <button class="sum-tile me" onClick=${() => go('people', { filter: 'me' })}>
          <span class="lbl"><${Icon} name="inArrow" size=${17} />${t('عليهم')}</span>
          <span class="amt" style=${`font-size:${fitFont(1.45, fmt(tot.me[c] || 0).length, '50vw - 69px')}`}><span class="num">${fmt(tot.me[c] || 0)}</span> <small style=${`font-size:.6em;color:${curColor(c)}`}>${curShort(c)}</small></span>
          <span class="cnt">${tot.countMe[c] ? t('{n} شخص', { n: tot.countMe[c] }) : t('لا يوجد')}</span>
        </button>
        <button class="sum-tile on" onClick=${() => go('people', { filter: 'on' })}>
          <span class="lbl"><${Icon} name="outArrow" size=${17} />${t('لهم')}</span>
          <span class="amt" style=${`font-size:${fitFont(1.45, fmt(tot.on[c] || 0).length, '50vw - 69px')}`}><span class="num">${fmt(tot.on[c] || 0)}</span> <small style=${`font-size:.6em;color:${curColor(c)}`}>${curShort(c)}</small></span>
          <span class="cnt">${tot.countOn[c] ? t('{n} شخص', { n: tot.countOn[c] }) : t('لا يوجد')}</span>
        </button>
      </div>
    </div>`)}
  </div>`;
}

async function removeDemo() {
  if (!(await confirmDialog({ title: t('حذف البيانات التجريبية؟'), message: t('تُحذف الأسماء والحركات التجريبية وكل ما أضفته عليها. بياناتك الأخرى لا تتأثر.'), ok: t('حذف'), danger: true }))) return;
  try { await withBusy(t('جارٍ الحذف…'), () => clearDemo()); toast(t('حُذفت البيانات التجريبية')); } catch (e) { toastError(e); }
}

async function loadDemo() {
  try {
    await withBusy(t('جارٍ التجهيز…'), () => seedDemo({
      c1: t('محمد العلي (تجريبي)'), c2: t('خالد السالم (تجريبي)'), s1: t('مؤسسة النور (تجريبي)'),
      n1: t('بضاعة بالدين'), n2: t('تقسيط على 3 دفعات'), n3: t('شراء بضاعة'),
    }));
    toast(t('أُضيفت بيانات تجريبية، يمكنك حذفها في أي وقت'));
  } catch (e) { toastError(e); }
}

/** شاشة البداية للمستخدم الجديد: ثلاث خطوات، أو بيانات تجريبية */
function GettingStarted() {
  const steps = [
    [t('أضف أول عميل أو مورد'), t('اسمه ورقمه فقط، والباقي اختياري')],
    [t('سجّل حركته'), t('زرّان فقط: «+ دين» للدين الجديد، و«− سداد» لما يُسدَّد')],
    [t('أرسل له كشف حساب'), t('PDF أو صورة عبر واتساب')],
  ];
  return html`<div class="card start">
    <div class="hero-ic"><${Icon} name="book" size=${34} /></div>
    <h2 class="center">${t('ابدأ في 3 خطوات')}</h2>
    ${steps.map(([a, b], i) => html`<div class="step"><span class="sn">${i + 1}</span><div><b>${a}</b><div class="tiny muted">${b}</div></div></div>`)}
    <button class="btn primary block mt16" onClick=${() => openContactForm({ thenOpen: true })}><${Icon} name="userPlus" size=${20} />${t('إضافة شخص')}</button>
    <div class="or"><span>${t('أو جرّب التطبيق أولًا')}</span></div>
    <button class="btn outline block" onClick=${loadDemo}><${Icon} name="sparkles" size=${18} />${t('جرّب ببيانات تجريبية')}</button>
    <div class="tiny muted center mt8">${t('تُحذف البيانات التجريبية بضغطة واحدة متى شئت')}</div>
  </div>`;
}

/** متابعة خطوات البداية حتى تكتمل */
function StartSteps() {
  if (kv('startDone') || hasDemoData()) return null;
  const done = [S.contacts.size > 0, S.txs.size > 0, (S.kv.counters?.stmt || 0) > 0];
  if (done.every(Boolean)) return null;
  const labels = [t('أضف أول شخص'), t('سجّل أول حركة'), t('أرسل أول كشف حساب')];
  return html`<div class="card startmini mt12">
    <div class="row between"><b class="small">${t('خطوات البداية')} · ${done.filter(Boolean).length}/3</b><button class="iconbtn" aria-label=${t('إخفاء')} onClick=${() => setKV('startDone', true)}><${Icon} name="x" size=${16} /></button></div>
    <div class="row gap6 mt8">${labels.map((l, i) => html`<span class=${`stepchip ${done[i] ? 'ok' : ''}`}>${done[i] && html`<${Icon} name="check" size=${13} />`}${l}</span>`)}</div>
  </div>`;
}

const loadTab = () => { try { return localStorage.getItem('daftar.homeTab') || 'recent'; } catch (_) { return 'recent'; } };

function OwnerHome() {
  const [tab, setTab0] = useState(loadTab);
  const setTabX = (v) => { setTab0(v); try { localStorage.setItem('daftar.homeTab', v); } catch (_) { /* */ } };
  const tot = homeTotals();
  const today = dayKey();
  const dues = tot.open
    .filter((o) => o.nextDue && (o.overdue || daysBetween(today, o.nextDue) <= 7))
    .sort((a, b) => (a.nextDue < b.nextDue ? -1 : 1));
  // شريط واحد للمتأخر لك (يظهر فقط عند وجود متأخر)
  const lateMine = tot.open.filter((o) => o.direction === 'me' && o.overdue);
  const lateByCur = {};
  for (const o of lateMine) lateByCur[o.currency] = (lateByCur[o.currency] || 0) + o.overdueAmount;
  const lateN = new Set(lateMine.map((o) => o.t.contactId)).size;
  const debtors = topDebtors(6);
  const recent = recentTxs(8);
  if (!S.contacts.size) return html`<${GettingStarted} />`;
  const tabs = [
    recent.length && { v: 'recent', l: t('آخر الحركات') },
    dues.length && { v: 'dues', l: t('الاستحقاقات'), n: dues.length },
    debtors.length && { v: 'top', l: t('أكبر الأرصدة') },
  ].filter(Boolean);
  const cur = tabs.find((x) => x.v === tab) ? tab : tabs[0]?.v;
  return html`
    <${SummaryCard} />
    <${QuickBar} />
    <${RecurringDueCard} />
    <${StartSteps} />
    ${lateMine.length > 0 && html`<div class="alertstrip mt12">
      <button class="grow row gap8" onClick=${() => go('report', { kind: 'overdue' })}>
        <span class="tico debt_on"><${Icon} name="clock" size=${18} /></span>
        <span class="grow" style="text-align:start"><b>${t('متأخر عليهم')}: ${Object.entries(lateByCur).map(([c, v]) => `${fmt(v)} ${curShort(c)}`).join(' + ')}</b><span class="tiny" style="display:block">${t('{n} شخص', { n: lateN })} · ${t('التفاصيل')}</span></span>
      </button>
      <button class="iconbtn wa" aria-label=${t('تذكير كل المتأخرين عبر واتساب')} onClick=${() => openBulkReminder()}><${Icon} name="megaphone" size=${20} /></button>
    </div>`}
    ${tabs.length > 0 && html`<div class="hometabs mt16">${tabs.map((x) => html`<button class=${cur === x.v ? 'on' : ''} onClick=${() => setTabX(x.v)}>${x.l}${x.n ? html` <span class="n">${x.n}</span>` : ''}</button>`)}</div>`}
    ${cur === 'recent' && html`<div class="list mt8">${recent.map((tx) => html`<${TxRow} tx=${tx} />`)}</div>`}
    ${cur === 'dues' && html`<div class="list mt8">${dues.slice(0, 8).map((o) => html`<${DueRow} o=${o} />`)}</div>
      ${dues.length > 8 && html`<button class="btn ghost block mt8" onClick=${() => go('report', { kind: 'overdue' })}>${t('عرض الكل')}</button>`}`}
    ${cur === 'top' && html`<div class="list mt8">${debtors.map(({ c, bal }) => html`<button class="item" onClick=${() => go('person', { id: c.id })}>
        <${Avatar} name=${c.name} /><div class="grow"><div class="t1 wrapname">${c.name}</div></div>
        <div class="end">${Object.keys(bal).filter((x) => bal[x] > 0).map((x) => html`<${Bal} cents=${bal[x]} currency=${x} />`)}</div>
      </button>`)}</div>
      <button class="btn ghost block mt8" onClick=${() => go('people', { filter: 'me', sort: 'balance' })}>${t('الكل')}</button>`}
  `;
}

function topDebtors(n) {
  const arr = [];
  for (const c of S.contacts.values()) {
    if (c.archived) continue;
    const a = analysis(c.id);
    if (Object.values(a.bal).some((v) => v > 0)) arr.push({ c, bal: a.bal });
  }
  const curs = activeCurrencies();
  arr.sort((x, y) => {
    for (const c of curs) { const d = Math.max(0, y.bal[c] || 0) - Math.max(0, x.bal[c] || 0); if (d) return d; }
    return 0;
  });
  return arr.slice(0, n);
}

function EmployeeHome() {
  const u = session();
  const mine = recentTxs(15, u.userId);
  return html`
    <${QuickBar} />
    <div class="card mt12">
      <div class="bold" style="font-size:1.1rem">${t('مرحبًا {name}', { name: u.name })}</div>
      <div class="muted small">${t('يمكنك تسجيل الديون والتسديدات وإرفاق مستنداتها.')}</div>
      <div class="col mt12">
        <button class="btn primary block" onClick=${() => openNewTx({})}><${Icon} name="plus" size=${20} />${t('حركة جديدة')}</button>
        ${can('contact.create') && html`<button class="btn outline block" onClick=${() => openContactForm({})}><${Icon} name="userPlus" size=${20} />${t('إضافة شخص')}</button>`}
        ${can('expense.create') && html`<button class="btn outline block" onClick=${() => openExpenseForm({})}><${Icon} name="receipt" size=${20} />${t('إضافة مصروف')}</button>`}
      </div>
    </div>
    <${SectionTitle} title=${t('حركاتي الأخيرة')} />
    ${mine.length ? html`<div class="list">${mine.map((tx) => html`<${TxRow} tx=${tx} />`)}</div>` : html`<div class="card muted center">${t('لم تسجّل أي حركة بعد')}</div>`}
  `;
}

export function HomeScreen() {
  useStore();
  const b = business();
  const owner = isOwner();
  return html`
    <div class="top">
      <div class="t-wrap" style="padding:0 10px">
        <h1 class="wrapname">${b?.name || t('دفتر الديون والمصاريف YUSR')}</h1>
        ${owner ? html`<${StatusLine} />` : html`<div class="t-sub">${t('حساب الموظف')}: ${session().name}</div>`}
      </div>
      <button class="iconbtn" aria-label=${t('بحث في الحركات')} onClick=${() => go('search')}><${Icon} name="search" /></button>
      ${hasLock() && html`<button class="iconbtn" aria-label=${t('قفل')} onClick=${() => logout()}><${Icon} name="lock" /></button>`}
    </div>
    <div class="scroll"><div class="page withnav">
      <${Banners} />
      ${owner ? html`<${OwnerHome} />` : html`<${EmployeeHome} />`}
    </div></div>`;
}
