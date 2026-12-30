// واجهة موحّدة لخدمات الجوال، مع بدائل تعمل في المتصفح أثناء التطوير والاختبار

import { Capacitor, registerPlugin, SystemBars, CapacitorHttp } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Share } from '@capacitor/share';
import { LocalNotifications } from '@capacitor/local-notifications';
import { AppUpdate, AppUpdateAvailability, FlexibleUpdateInstallStatus } from '@capawesome/capacitor-app-update';
import { BiometricAuth, BiometryType } from '@aparajita/capacitor-biometric-auth';

export const isNative = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform();
const DaftarNative = registerPlugin('DaftarNative');
// إضافة أصلية ثانية (أندرويد فقط): الإدخال الصوتي وأداة الشاشة الرئيسية
const DaftarExtras = registerPlugin('DaftarExtras');
const hasExtras = isNative && platform === 'android';

// أثناء نوافذ خارجية (اختيار حساب Google، اختيار ملف، المشاركة…) لا يُقفل التطبيق عند العودة
let extDepth = 0;
let extUntil = 0;
export function inExternalFlow() { return extDepth > 0 || Date.now() < extUntil; }
export async function external(fn) {
  extDepth++;
  try { return await fn(); } finally { extDepth--; extUntil = Date.now() + 3000; }
}

export function fileSrc(uri) {
  return Capacitor.convertFileSrc(uri);
}

// ---------- دورة حياة التطبيق ----------
export function onBackButton(handler) {
  if (!isNative) return () => {};
  const p = App.addListener('backButton', handler);
  return () => p.then((h) => h.remove());
}

export function onAppState(handler) {
  if (isNative) {
    const p = App.addListener('appStateChange', ({ isActive }) => handler(isActive));
    return () => p.then((h) => h.remove());
  }
  const f = () => handler(document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', f);
  return () => document.removeEventListener('visibilitychange', f);
}

export async function appInfo() {
  if (!isNative) return { version: '1.0.0', build: '1', name: 'دفتر الديون والمصاريف YUSR', id: 'com.yaserh.daftar' };
  try { return await App.getInfo(); } catch (_) { return { version: '?', build: '?' }; }
}

export async function minimizeApp() {
  if (isNative) { try { await App.minimizeApp(); } catch (_) { await App.exitApp(); } }
}

export async function setBarsStyle(dark) {
  if (!isNative) return;
  try { await SystemBars.setStyle({ style: dark ? 'DARK' : 'LIGHT' }); } catch (_) { /* ignore */ }
}

export async function setSecureScreen(enabled) {
  if (!isNative) return;
  try { await DaftarNative.setSecure({ enabled: !!enabled }); } catch (_) { /* ignore */ }
}

// ---------- المشاركة والحفظ ----------
function webDownload(blobOrUrl, fileName) {
  const a = document.createElement('a');
  a.href = typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl);
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 1000);
}

/** إرسال ملف إلى واتساب مباشرة. يعيد {app} أو يرمي خطأ code=NOT_INSTALLED */
export async function shareToWhatsApp({ file, extra = [], phone, text }) {
  if (isNative) return external(() => DaftarNative.shareWhatsApp({ path: file?.uri, paths: extra.map((f) => f.uri), mimeType: file?.mime, phone: phone || '', text: text || '' }));
  for (const f of extra) if (f.blob) webDownload(f.blob, f.name);
  // في المتصفح: تنزيل الملف وفتح محادثة واتساب بالنص
  if (file?.blob) webDownload(file.blob, file.name);
  window.open(`https://wa.me/${phone || ''}?text=${encodeURIComponent(text || '')}`, '_blank');
  return { app: 'web' };
}

/** فتح محادثة واتساب بنص فقط */
export async function openWhatsAppText(phone, text) {
  if (isNative) {
    try { return await external(() => DaftarNative.shareWhatsApp({ phone: phone || '', text })); } catch (e) { /* fallback below */ }
  }
  window.open(`https://wa.me/${phone || ''}?text=${encodeURIComponent(text || '')}`, '_blank');
  return { app: 'web' };
}

/** مشاركة عامة بقائمة النظام */
export async function shareFiles({ files = [], text, title }) {
  if (isNative) {
    return external(() => Share.share({ title, text, files: files.map((f) => f.uri), dialogTitle: title || 'مشاركة' }));
  }
  for (const f of files) if (f.blob) webDownload(f.blob, f.name);
  return {};
}

/** حفظ ملف على الجوال: يفتح واجهة الحفظ الرسمية ليختار المستخدم المكان (التنزيلات، Google Drive ...) */
export async function saveFileAs(file) {
  if (isNative) {
    return external(() => DaftarNative.saveAs({ path: file.uri, mimeType: file.mime, fileName: file.name }));
  }
  webDownload(file.blob, file.name);
  return { uri: 'download', bytes: file.blob?.size };
}

export async function openFileExternal(file) {
  if (isNative) return DaftarNative.openFile({ path: file.uri, mimeType: file.mime || '*/*' });
  if (file.blob) window.open(URL.createObjectURL(file.blob), '_blank');
  return {};
}

export async function printPdf(file, jobName) {
  if (isNative) return DaftarNative.printPdf({ path: file.uri, jobName });
  const url = URL.createObjectURL(file.blob);
  const w = window.open(url, '_blank');
  if (w) setTimeout(() => { try { w.print(); } catch (_) { /* ignore */ } }, 800);
  return {};
}

export function callPhone(phone) {
  window.open(`tel:${phone}`, '_system');
}

// ---------- قفل الجوال (بصمة، وجه، أو رمز قفل الشاشة) ----------
// لا يحفظ التطبيق أي رمز: نظام الجوال هو من يتحقق
export async function deviceAuthInfo() {
  if (!isNative) return { available: false, secure: false, bio: false };
  try {
    const r = await BiometricAuth.checkBiometry();
    const secure = !!r.deviceIsSecure;
    return { available: secure || !!r.isAvailable, secure, bio: !!r.isAvailable, face: r.biometryType === BiometryType.faceAuthentication };
  } catch (_) {
    return { available: false, secure: false, bio: false };
  }
}

/** يطلب من الجوال التحقق؛ يعيد { ok, code } */
export async function deviceAuth({ reason, title } = {}) {
  if (!isNative) return { ok: false, code: 'unsupported' };
  return external(async () => {
    try {
      await BiometricAuth.authenticate({
        reason: reason || title || '',
        allowDeviceCredential: true,
        androidTitle: title || reason || '',
        androidSubtitle: reason && title ? reason : undefined,
        androidConfirmationRequired: false,
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, code: e?.code || 'error' };
    }
  });
}

// ---------- الإشعارات المحلية ----------
export async function notifPermission(request = false) {
  if (!isNative) return 'denied';
  try {
    let p = await LocalNotifications.checkPermissions();
    if (p.display !== 'granted' && request) p = await LocalNotifications.requestPermissions();
    return p.display;
  } catch (_) {
    return 'denied';
  }
}

export async function ensureNotifChannel(names = {}) {
  if (!isNative) return;
  try {
    await LocalNotifications.createChannel({
      id: 'reminders',
      name: names.name || 'تذكيرات الديون',
      description: names.description || 'تذكير بالديون المستحقة والمتأخرة',
      importance: 4,
      visibility: 0,
    });
  } catch (_) { /* ignore */ }
}

export async function scheduleNotifications(list) {
  if (!isNative) return;
  try {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    if (list.length) await LocalNotifications.schedule({ notifications: list });
  } catch (e) {
    console.warn('notifications', e);
  }
}

/** إشعار فوري (للتجربة من صفحة الإعدادات) */
export async function showNotification(n) {
  if (!isNative) throw needNative();
  await LocalNotifications.schedule({ notifications: [n] });
}

/** صفحة إشعارات التطبيق في إعدادات الجوال (عند رفض الإذن سابقًا لا يعرض النظام السؤال مرة أخرى) */
export async function openNotificationSettings() {
  if (!isNative) throw needNative();
  await DaftarNative.openNotificationSettings();
}

export function onNotificationTap(handler) {
  if (!isNative) return () => {};
  const p = LocalNotifications.addListener('localNotificationActionPerformed', (ev) => handler(ev.notification?.extra || {}));
  return () => p.then((h) => h.remove());
}

// ---------- تحديثات Google Play ----------
export async function checkStoreUpdate() {
  if (!isNative) return { available: false };
  try {
    const info = await AppUpdate.getAppUpdateInfo();
    return {
      available: info.updateAvailability === AppUpdateAvailability.UPDATE_AVAILABLE,
      inProgress: info.updateAvailability === AppUpdateAvailability.UPDATE_IN_PROGRESS,
      flexible: !!info.flexibleUpdateAllowed,
      immediate: !!info.immediateUpdateAllowed,
      priority: info.updatePriority || 0,
      version: info.availableVersionName || info.availableVersionCode,
      downloaded: info.installStatus === FlexibleUpdateInstallStatus.DOWNLOADED,
    };
  } catch (e) {
    // يحدث هذا إذا لم يكن التطبيق مثبتًا من متجر Google Play
    return { available: false, error: String(e?.message || e) };
  }
}

// ---------- صفحة التطبيق على App Store (الآيفون) ----------
// رقم التطبيق في App Store لا يُعرف إلا بعد نشره، فنسأل Apple عنه بمعرّف الحزمة ونحفظه
let iosStoreCache = null;
export async function iosStoreInfo() {
  if (platform !== 'ios') return null;
  if (iosStoreCache) return iosStoreCache;
  try {
    const r = await CapacitorHttp.get({ url: `https://itunes.apple.com/lookup?bundleId=com.yaserh.daftar&t=${Date.now()}` });
    const d = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    const app = d?.results?.[0];
    if (app?.trackId) iosStoreCache = { id: String(app.trackId), url: app.trackViewUrl || `https://apps.apple.com/app/id${app.trackId}` };
  } catch (_) { /* لا إنترنت أو لم يُنشر بعد */ }
  return iosStoreCache;
}
async function openIosStore() {
  const info = await iosStoreInfo();
  if (info) { try { await AppUpdate.openAppStore({ appId: info.id }); return; } catch (_) { window.open(info.url, '_blank'); return; } }
  try { await AppUpdate.openAppStore({ appId: '6849979807' }); } catch (_) { window.open('https://apps.apple.com/app/id6849979807', '_blank'); }
}

export async function startStoreUpdate(info, onDownloaded) {
  if (!isNative) return;
  if (platform === 'ios') { await openIosStore(); return; }
  if (info?.downloaded) { await AppUpdate.completeFlexibleUpdate(); return; }
  if (info?.immediate && (info.priority >= 4 || !info.flexible)) {
    await AppUpdate.performImmediateUpdate();
    return;
  }
  if (info?.flexible) {
    const h = await AppUpdate.addListener('onFlexibleUpdateStateChange', (st) => {
      if (st.installStatus === FlexibleUpdateInstallStatus.DOWNLOADED) {
        onDownloaded && onDownloaded();
        h.remove();
      }
    });
    await AppUpdate.startFlexibleUpdate();
    return;
  }
  await AppUpdate.openAppStore();
}

export async function completeStoreUpdate() {
  if (isNative) await AppUpdate.completeFlexibleUpdate();
}

/** صفحة كتابة التقييم في المتجر */
export async function openRatePage() {
  if (platform === 'ios') { window.open('https://apps.apple.com/app/id6849979807?action=write-review', '_blank'); return; }
  await openStorePage();
}

export async function openStorePage() {
  if (platform === 'ios') { await openIosStore(); return; }
  if (isNative) { try { await AppUpdate.openAppStore(); return; } catch (_) { /* fallthrough */ } }
  window.open('https://play.google.com/store/apps/details?id=com.yaserh.daftar', '_blank');
}

// ---------- مجلد النسخ التلقائية ----------
export async function pickBackupFolder() {
  if (!isNative) return { uri: 'web-folder', name: 'Downloads' };
  return external(() => DaftarNative.pickFolder());
}
export async function backupFolderOk(uri) {
  if (!isNative) return uri === 'web-folder';
  try { return (await DaftarNative.folderStatus({ uri })).ok; } catch (_) { return false; }
}
export async function writeFileToFolder(uri, file) {
  if (!isNative) { webDownload(file.blob, file.name); return { bytes: file.blob?.size }; }
  return DaftarNative.writeToFolder({ uri, path: file.uri, name: file.name, mimeType: file.mime });
}
export async function listBackupFolder(uri) {
  if (!isNative) return [];
  return (await DaftarNative.listFolder({ uri })).files || [];
}
export async function deleteFromFolder(docUri) {
  if (!isNative) return;
  await DaftarNative.deleteInFolder({ uri: docUri });
}

// ---------- Google Drive (مجلد التطبيق الخاص داخل حساب المستخدم) ----------
function needNative() {
  const e = new Error('Google Drive متاح فقط داخل تطبيق أندرويد');
  e.code = 'NO_NATIVE';
  return e;
}
/**
 * إذن الوصول إلى Drive. account: البريد المربوط حتى تذهب النسخ إلى الحساب نفسه دائمًا،
 * choose: يعرض قائمة الحسابات أولًا، invalidToken: إذن رفضته Google فيُمسح ويُطلب غيره.
 */
export async function driveAuth({ interactive = true, account = '', choose = false, invalidToken = '' } = {}) {
  if (!isNative) throw needNative();
  const go = () => DaftarNative.driveAuth({ interactive, account, choose, invalidToken });
  return interactive ? external(go) : go();
}
/** ينفّذ طلبًا على Drive، وإذا انتهت صلاحية الإذن أثناءه يجدده مرة واحدة ويعيد الطلب */
export async function withDrive(auth, account, fn) {
  try { return await fn(auth.token); } catch (e) {
    if (e?.code !== 'TOKEN_EXPIRED') throw e;
    const fresh = await driveAuth({ interactive: false, account, invalidToken: auth.token });
    auth.token = fresh.token;
    return fn(fresh.token);
  }
}
export async function driveSignOut() {
  if (!isNative) return;
  try { await DaftarNative.driveSignOut(); } catch (_) { /* */ }
}
export async function driveUpload(token, file, name) {
  if (!isNative) throw needNative();
  return DaftarNative.driveUpload({ token, path: file.uri, name });
}
export async function driveList(token) {
  if (!isNative) throw needNative();
  return (await DaftarNative.driveList({ token })).files || [];
}
export async function driveDelete(token, id) {
  if (!isNative) throw needNative();
  return DaftarNative.driveDelete({ token, id });
}
/** تنزيل نسخة من Drive وإعادتها كبايتات */
export async function driveDownload(token, id, md5 = '') {
  if (!isNative) throw needNative();
  const r = await DaftarNative.driveDownload({ token, id, md5 });
  const { Filesystem } = await import('@capacitor/filesystem');
  const { base64ToBytes } = await import('../core/crypto.js');
  try {
    const f = await Filesystem.readFile({ path: r.path });
    return typeof f.data === 'string' ? base64ToBytes(f.data) : new Uint8Array(await f.data.arrayBuffer());
  } finally {
    Filesystem.deleteFile({ path: r.path }).catch(() => {}); // لا نترك نسخة من البيانات في الملفات المؤقتة
  }
}

/** اختيار شخص من جهات اتصال الجوال: يعيد {name, phone} */
export async function pickPhoneContact() {
  if (isNative) return external(() => DaftarNative.pickContact());
  // في المتصفح: واجهة جهات الاتصال إن توفّرت
  if (navigator.contacts && navigator.contacts.select) {
    const r = await navigator.contacts.select(['name', 'tel'], { multiple: false });
    if (!r || !r.length) { const e = new Error('تم الإلغاء'); e.code = 'CANCELED'; throw e; }
    return { name: (r[0].name || [])[0] || '', phone: (r[0].tel || [])[0] || '' };
  }
  const e = new Error('اختيار جهات الاتصال متاح داخل تطبيق أندرويد');
  e.code = 'NO_APP';
  throw e;
}

// ---------- الإدخال الصوتي ----------
// أندرويد: نافذة الاستماع الرسمية في الجوال (لا تحتاج إذن ميكروفون للتطبيق). المتصفح: للتجربة أثناء التطوير. الآيفون: غير متاح حاليًا.
const WebSR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
export async function speechAvailable() {
  if (hasExtras) { try { return !!(await DaftarExtras.speechAvailable()).available; } catch (_) { return false; } }
  return !isNative && !!WebSR;
}

/** يفتح نافذة الاستماع ويعيد النص المنطوق، أو نصًا فارغًا إذا أُلغي الاستماع */
export async function speechListen({ lang = 'ar-SA', prompt = '' } = {}) {
  if (hasExtras) return external(async () => (await DaftarExtras.speechListen({ lang, prompt })).text || '');
  if (isNative || !WebSR) return '';
  return new Promise((resolve, reject) => {
    const r = new WebSR();
    r.lang = lang; r.interimResults = false; r.maxAlternatives = 1;
    let done = false;
    r.onresult = (ev) => { done = true; resolve(ev.results[0][0].transcript || ''); };
    r.onerror = (ev) => { if (done) return; done = true; if (ev.error === 'no-speech' || ev.error === 'aborted') resolve(''); else reject(new Error('تعذر تشغيل الإدخال الصوتي على هذا الجهاز')); };
    r.onend = () => { if (!done) resolve(''); };
    r.start();
  });
}

// ---------- أداة الشاشة الرئيسية (أندرويد) ----------
export const widgetSupported = hasExtras;
export async function updateHomeWidget(data) {
  if (!hasExtras) return;
  try { await DaftarExtras.updateWidget(data); } catch (e) { console.warn('widget', e); }
}
export async function canPinWidget() {
  if (!hasExtras) return false;
  try { return !!(await DaftarExtras.canPinWidget()).supported; } catch (_) { return false; }
}
export async function pinWidget() {
  if (!hasExtras) return false;
  return !!(await DaftarExtras.pinWidget()).requested;
}
/** الأمر الذي فُتح به التطبيق من الأداة (مثل «quick» لزر التسجيل السريع)، ويُقرأ مرة واحدة */
export async function takeLaunchAction() {
  if (!hasExtras) return '';
  try { return (await DaftarExtras.takeLaunchAction()).action || ''; } catch (_) { return ''; }
}
export function onLaunchAction(handler) {
  if (!hasExtras) return () => {};
  const p = DaftarExtras.addListener('launchAction', () => handler());
  return () => p.then((h) => h.remove());
}
