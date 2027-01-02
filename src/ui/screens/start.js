// تنبيهات أعلى صفحة العملاء وبداية المستخدم الجديد (كانت في الصفحة الرئيسية قبل حذفها)
import { html } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, homeTotals, isOwner, kv, hasDemoData, seedDemo, clearDemo, setKV, settings } from '../../data/store.js';
import { daysText } from './common.js';
import { go, confirmDialog, toast, toastError, withBusy } from '../nav.js';
import { useApp, setApp } from '../appstate.js';
import { enableNotifications } from '../reminders.js';
import { isNative } from '../../platform/native.js';
import { daysBetween, dayKey } from '../../core/util.js';
import { openContactForm } from './forms.js';
import { startUpdateFlow } from './about.js';

const OFFSITE_DAYS = 14;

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
export function Banners() {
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

/** بداية المستخدم الجديد (تظهر في صفحة العملاء ما دام الدفتر فارغًا): ثلاث خطوات، أو بيانات تجريبية */
export function GettingStarted() {
  const steps = [
    [t('أضف أول عميل أو مورد'), t('اسمه ورقمه فقط، والباقي اختياري')],
    [t('سجّل حركته'), t('زرّان فقط: «+ بيع» آجلًا أو نقدًا، و«− سداد» لما يُسدَّد')],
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
export function StartSteps() {
  if (kv('startDone') || hasDemoData()) return null;
  const done = [S.contacts.size > 0, S.txs.size > 0, (S.kv.counters?.stmt || 0) > 0];
  if (done.every(Boolean)) return null;
  const labels = [t('أضف أول شخص'), t('سجّل أول حركة'), t('أرسل أول كشف حساب')];
  return html`<div class="card startmini mt12">
    <div class="row between"><b class="small">${t('خطوات البداية')} · ${done.filter(Boolean).length}/3</b><button class="iconbtn" aria-label=${t('إخفاء')} onClick=${() => setKV('startDone', true)}><${Icon} name="x" size=${16} /></button></div>
    <div class="row gap6 mt8">${labels.map((l, i) => html`<span class=${`stepchip ${done[i] ? 'ok' : ''}`}>${done[i] && html`<${Icon} name="check" size=${13} />`}${l}</span>`)}</div>
  </div>`;
}
