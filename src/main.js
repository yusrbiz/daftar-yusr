// نقطة البداية
import { html, render } from './ui/h.js';
import { App } from './ui/App.js';
import { load, S, hasLock, startOpenSession, subscribe, kv, setKV, isOnboarded, settings, migrateDeviceLock } from './data/store.js';
import { requestPersistence } from './data/db.js';
import { applyAppearance } from './ui/theme.js';
import { setApp, APP } from './ui/appstate.js';
import { appInfo, onBackButton, onAppState, minimizeApp, onNotificationTap, setSecureScreen, isNative, inExternalFlow, takeLaunchAction, onLaunchAction } from './platform/native.js';
import { navState, back, setTab, closeTopOverlay, go, openSheet, SheetHead } from './ui/nav.js';
import { logout, security, purgeTrash, maintainTxCache, cashLowNow, cashLedger } from './data/store.js';
import { toast } from './ui/nav.js';
import { curShort } from './ui/components.js';
import { fmt } from './core/money.js';
import { runDailyIfDue, setBackupAppVersion } from './data/backup.js';
import { rescheduleReminders } from './ui/reminders.js';
import { autoCheckUpdates } from './ui/screens/about.js';
import { cleanTemp } from './platform/files.js';
import { CHANGELOG } from './ui/changelog.js';
import { t, loadLang } from './ui/i18n.js';
import { dayKey } from './core/util.js';
import { runRecurringNow } from './ui/screens/recurring.js';
import { openQuickEntry } from './ui/screens/quick.js';
import { openSend } from './ui/screens/month.js';
import { isMonthKey } from './core/shared.js';
import { initWidget } from './ui/widget.js';

function fatal(e) {
  const el = document.getElementById('app');
  el.innerHTML = '<div style="padding:40px 24px;text-align:center;font-family:Cairo,sans-serif" dir="rtl"><h2>تعذر فتح الدفتر</h2><p style="color:#5A6474;line-height:1.8"></p><p style="color:#5A6474">أغلق التطبيق وأعد فتحه. بياناتك لم تُحذف.</p><button style="height:48px;padding:0 24px;border-radius:14px;border:0;background:#1F5E8E;color:#fff;font-weight:700">إعادة المحاولة</button></div>';
  el.querySelector('p').textContent = String(e?.message || e);
  el.querySelector('button').addEventListener('click', () => location.reload());
  document.getElementById('splash')?.remove();
}

// زر «تم / Enter» في لوحة المفاتيح يخفيها في الحقول النصية ذات السطر الواحد، فتظهر الأزرار التي كانت تحتها (مهم في الآيفون)
document.addEventListener('keydown', (e) => {
  const el = e.target;
  if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || !el || el.tagName !== 'INPUT' || el.classList.contains('amount-in')) return;
  if (['text', 'tel', 'search', 'number', 'email', 'url', ''].includes(el.type || '')) el.blur();
});

// زر «تسجيل» في أداة الشاشة الرئيسية يفتح التطبيق على «سجّل بجملة» (بعد فتح القفل إن وُجد)
let wantQuick = false;
function runQuick() {
  if (!wantQuick || !S.session || !isOnboarded()) return;
  wantQuick = false;
  if (!navState.overlays.length) openQuickEntry();
}
async function checkLaunch() {
  if ((await takeLaunchAction()) === 'quick') wantQuick = true;
  runQuick();
}

let postDone = false;
async function afterUnlock() {
  if (postDone || !S.session || !isOnboarded()) return;
  postDone = true;
  setTimeout(async () => {
    try {
      const r = await runDailyIfDue();
      if (r) setApp({ backup: { error: r.status === 'failed' ? r.error : null } });
    } catch (e) { console.warn('backup', e); }
    rescheduleReminders();
    runRecurringNow();
    cleanTemp().catch(() => {});
    purgeTrash().catch(() => {});
    setTimeout(() => maintainTxCache().catch((e) => console.warn('txcache', e)), 4000);
    // يُفحص المتجر عند كل فتح، ويظهر تنبيه إذا صدر إصدار جديد
    setTimeout(() => autoCheckUpdates().catch(() => {}), 2500);
    // ما الجديد بعد التحديث
    const seen = kv('lastSeenVersion');
    const v = APP.info.version;
    if (seen !== v) {
      setKV('lastSeenVersion', v).catch(() => {});
      if (seen && CHANGELOG[v]) openSheet(WhatsNew, { v }, {});
    }
  }, 1200);
}

function WhatsNew({ close, v }) {
  return html`<${SheetHead} title=${t('ما الجديد في الإصدار {v}', { v })} close=${close} />
    <div class="sh-body"><ul style="margin:0;padding-inline-start:20px;line-height:2">${CHANGELOG[v].map((n) => html`<li>${t(n)}</li>`)}</ul></div>
    <div class="sh-foot"><button class="btn primary block" onClick=${() => close()}>${t('رائع')}</button></div>`;
}

// لا توجد صفحة رئيسية: التطبيق يفتح على العملاء ما لم يختر المستخدم غيرها (ومن كان اختياره «الرئيسية» يفتح على العملاء)
const START_TABS = ['customers', 'suppliers', 'expenses'];
function startTab() { const v = settings().startTab; return START_TABS.includes(v) ? v : 'customers'; }

/**
 * بعد أن يحمّل النظام جسر التطبيق نشدّد سياسة الأمان: لا يعمل أي سكربت مكتوب داخل الصفحة نفسها.
 * (لا يمكن وضعها في index.html لأن بعض إصدارات WebView القديمة تحقن الجسر سكربتًا داخليًا)
 */
function lockDownScripts() {
  const m = document.createElement('meta');
  m.httpEquiv = 'Content-Security-Policy';
  m.content = "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; form-action 'none'";
  document.head.appendChild(m);
}

async function boot() {
  lockDownScripts();
  try {
    performance.mark('boot');
    await load();
    performance.mark('loaded');
  } catch (e) {
    fatal(e);
    return;
  }
  await loadLang(settings().lang);
  applyAppearance();
  const info = await appInfo();
  setApp({ info: { version: info.version, build: info.build } });
  setBackupAppVersion(info.version);
  try { await migrateDeviceLock(); } catch (_) { /* ignore */ }
  if (!hasLock()) startOpenSession();
  setSecureScreen(!!security().secureScreen);
  // شاشة البداية التي اختارها المستخدم من الإعدادات
  navState.tab = startTab();
  render(html`<${App} />`, document.getElementById('app'));
  performance.mark('rendered');
  document.getElementById('splash')?.remove();
  requestPersistence();

  let dailyTimer = null;
  // تنبيه انخفاض رصيد الصندوق: مرة واحدة لحظة نزوله عن الحد، ويتأخر قليلًا حتى لا تحجبه رسالة «تم الحفظ»
  let lowSeen = new Set(cashLowNow());
  let lowTimer = null;
  subscribe(() => {
    const lowNow = cashLowNow();
    const fresh = lowNow.filter((c) => !lowSeen.has(c));
    lowSeen = new Set(lowNow);
    if (fresh.length && S.session) {
      clearTimeout(lowTimer);
      lowTimer = setTimeout(() => { const bal = cashLedger().bal; toast(t('رصيد الصندوق منخفض: {v}', { v: fresh.map((c) => `${(bal[c] || 0) < 0 ? '−' : ''}${fmt(Math.abs(bal[c] || 0))} ${curShort(c)}`).join(' · ') }), 'warn', 5000); }, 1600);
    }
    if (!S.session && !hasLock() && isOnboarded()) startOpenSession();
    if (S.session) { afterUnlock(); rescheduleReminders(); runQuick(); } else postDone = false;
    // نسخة يومية آلية بعد أول عملية في اليوم
    const bs = kv('backupState') || {};
    // إذا فشلت المحاولة (مثل امتلاء الذاكرة) لا نعيدها كل ثوانٍ، بل بعد نصف ساعة أو عند فتح التطبيق
    const failedNow = bs.lastErrorAt && Date.now() - new Date(bs.lastErrorAt) < 30 * 60000;
    if (S.session && bs.lastDailyDay !== dayKey() && !failedNow) {
      clearTimeout(dailyTimer);
      dailyTimer = setTimeout(() => runDailyIfDue().then((r) => r && setApp({ backup: { error: r.status === 'failed' ? r.error : null } })).catch(() => {}), 20000);
    }
  });
  afterUnlock();

  onBackButton(() => {
    if (navState.busy) return; // عملية جارية (نسخ، استرجاع، تجهيز ملف): لا نغلق الشاشة تحتها
    if (hasLock() && !S.session) { minimizeApp(); return; } // التطبيق مقفل: لا يغيّر الرجوع ما خلف شاشة القفل
    if (closeTopOverlay()) return;
    if (back()) return;
    if (navState.tab !== startTab()) { setTab(startTab()); return; }
    minimizeApp();
  });

  let hiddenAt = 0;
  onAppState((active) => {
    if (!active) { hiddenAt = Date.now(); return; }
    const sec = security();
    if (hasLock() && S.session && hiddenAt) {
      // أثناء المشاركة أو اختيار ملف نمهل المستخدم 10 دقائق حتى لا يُقفل عليه في منتصف العمل، ثم يُقفل كالمعتاد
      const mins = inExternalFlow() ? Math.max(10, sec.autoLock ?? 1) : sec.autoLock ?? 1;
      if (Date.now() - hiddenAt >= mins * 60000) logout();
    }
    hiddenAt = 0;
    if (S.session) {
      runDailyIfDue().then((r) => r && setApp({ backup: { error: r.status === 'failed' ? r.error : null } })).catch(() => {});
      rescheduleReminders();
      runRecurringNow();
      setTimeout(() => autoCheckUpdates().catch(() => {}), 1500);
    }
    checkLaunch();
  });

  onNotificationTap((extra) => {
    const x = extra || {};
    if (x.txId && S.txs.has(x.txId)) go('tx', { id: x.txId });
    else if (x.person && S.contacts.has(x.person)) go('person', { id: x.person });
    else if (x.route === 'overdue') go('report', { kind: 'overdue', soon: !!x.soon });
    else if (x.route === 'receivables' || x.route === 'debtors') go('report', { kind: x.route });
    else if (x.route === 'backup' || x.route === 'recurring') go(x.route);
    else if (x.route === 'monthsend' && isMonthKey(x.month)) { setTab('expenses'); openSend(x.month); }
  });

  initWidget();
  onLaunchAction(checkLaunch);
  checkLaunch();
}

boot();
