// شاشة النسخ الاحتياطي والاسترجاع
import { html, useState, useEffect } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, kv, setKV, isOwner, business, hasLock } from '../../data/store.js';
import { Header, Field, Empty, useStore } from '../components.js';
import { toast, toastError, confirmDialog, promptDialog, openSheet, SheetHead, withBusy, actionSheet, resetNav } from '../nav.js';
import { listBackups, createLocalBackup, exportBackup, markOffsite, inspectFile, openBackupFile, openLocalBackup, performRestore, isBackupRunning, runFolderBackupIfDue, runDriveBackupIfDue, DRIVE_PREFIX } from '../../data/backup.js';
import { pickBackupFolder, driveAuth, withDrive, driveList, driveDownload, driveSignOut, platform } from '../../platform/native.js';

// على الآيفون: لا Google Drive ولا مجلد تلقائي في هذه النسخة؛ الحفظ في iCloud Drive أو «الملفات»
const IOS = platform === 'ios';
import { pickFiles } from '../attachments.js';
import { saveFileAs, shareFiles } from '../../platform/native.js';
import { fmtDate, fmtRelative, bytesLabel, daysBetween, dayKey } from '../../core/util.js';
import { NotAllowed } from './common.js';
import { setApp } from '../appstate.js';
import { rescheduleReminders } from '../reminders.js';

const STATUS = {
  ok: ['مكتمل', 'ok'],
  partial: ['غير مكتمل: مرفقات مفقودة', 'warn'],
  running: ['قيد النسخ', 'info'],
  failed: ['فشل ويحتاج إعادة محاولة', 'danger'],
};
const KIND = { daily: 'يومية', manual: 'يدوية', safety: 'حماية قبل الاسترجاع' };

export function BackupScreen() {
  useStore();
  const [list, setList] = useState(null);
  const [ver, setVer] = useState(0);
  useEffect(() => { listBackups().then(setList); }, [ver]);
  if (!isOwner()) return html`<${Header} title=${t('النسخ الاحتياطي')} /><${NotAllowed} />`;
  const bs = kv('backupState') || {};
  const refresh = () => setVer((v) => v + 1);
  const ok = (list || []).filter((b) => b.status === 'ok' || b.status === 'partial');
  const daily = ok.filter((b) => b.kind === 'daily');
  const totalSize = ok.reduce((s, b) => s + (b.size || 0), 0);
  const lastOff = [bs.lastOffsiteAt, bs.lastDriveAt, bs.lastFolderAt].filter(Boolean).sort().pop();
  const offDays = lastOff ? daysBetween(dayKey(new Date(lastOff)), dayKey()) : null;

  const backupNow = async () => {
    if (isBackupRunning()) return toast(t('يجري النسخ الآن'));
    const r = await withBusy(t('جارٍ النسخ الاحتياطي…'), (setP) => createLocalBackup('manual', setP));
    if (r.status === 'ok') toast(t('اكتمل النسخ الاحتياطي وتم التحقق منه'));
    else if (r.status === 'partial') toast(t('اكتملت النسخة لكن بعض المرفقات مفقودة من الجوال'), 'err', 4500);
    else toastError(`${t('فشل النسخ الاحتياطي')}: ${t(r.error)}`);
    setApp({ backup: { error: r.status === 'failed' ? r.error : null } });
    refresh();
  };

  const drv = kv('drive');
  const folder = kv('autoFolder');
  return html`<${Header} title=${t('النسخ الاحتياطي والاسترجاع')} />
    <div class="scroll"><div class="page">
      ${!IOS && html`      <div class="card">
        <div class="row" style="gap:12px;align-items:center">
          <span class="gdrive-badge"><${Icon} name="drive" size=${24} /></span>
          <div class="grow"><div class="bold">${t('Google Drive')}</div>
            <div class="tiny muted wrapname">${drv?.email ? html`<span class="ltr">${drv.email}</span>` : t('غير مربوط')}</div></div>
          ${drv?.email && html`<span class=${`badge ${bs.driveError ? 'danger' : 'ok'}`}>${bs.driveError ? t('يحتاج انتباه') : t('مفعّل')}</span>`}
        </div>
        ${drv?.email
          ? html`<div class="tiny muted mt8">${bs.lastDriveAt ? `${t('آخر نسخة')}: ${fmtDate(bs.lastDriveAt, { time: true })}` : t('لم تُرفع نسخة بعد')} · ${t('يُحتفظ بآخر 30 نسخة')}</div>
            ${bs.driveError && html`<div class="note danger mt8"><${Icon} name="alert" size=${16} /><span class="grow">${driveMsg(bs.driveError)}</span></div>`}
            <div class="btnrow mt12"><button class="btn sm primary" onClick=${() => driveNow(refresh)}>${t('نسخ الآن')}</button><button class="btn sm outline" onClick=${() => connectDrive(refresh, true)}>${t('تغيير الحساب')}</button><button class="btn sm outline" onClick=${async () => { if (await confirmDialog({ title: t('إيقاف النسخ إلى Google Drive؟'), message: t('تبقى النسخ السابقة في حسابك، ولن تُرفع نسخ جديدة.'), ok: t('إيقاف') })) { await setKV('drive', null); await driveSignOut(); refresh(); } }}>${t('إيقاف')}</button></div>`
          : html`<div class="small muted mt8">${t('اربط حساب Google الخاص بك مرة واحدة، فتُحفظ كل يوم نسخة كاملة في مجلد مخفي خاص بالتطبيق داخل Google Drive الخاص بك، ولا يراها أحد غيرك.')}</div>
            <button class="btn primary block mt12" onClick=${() => connectDrive(refresh)}><${Icon} name="drive" size=${20} />${t('ربط Google Drive')}</button>`}
        <button class="btn ghost block mt8" onClick=${() => restoreFromDrive()}><${Icon} name="restore" size=${20} />${t('استرجاع من Google Drive')}</button>
      </div>`}

      <div class="sec-title"><h2>${t('على هذا الجوال')}</h2></div>
      <div class="card">
        <div class="kv"><span class="k">${t('آخر نسخة على الجوال')}</span><span class="v">${bs.lastLocalAt ? fmtRelative(bs.lastLocalAt) : t('لا توجد')}</span></div>
        <div class="kv"><span class="k">${t('النسخ اليومية المتاحة')}</span><span class="v num">${daily.length} / 30</span></div>
        <div class="kv"><span class="k">${t('حجم النسخ على الجوال')}</span><span class="v num">${bytesLabel(totalSize)}</span></div>
      </div>
      ${(offDays == null || offDays > 7) && html`<div class="note warn mt12"><${Icon} name="warn" size=${18} /><span class="grow">${(IOS ? t('النسخ الموجودة داخل الجوال لا تحميك إذا ضاع الجوال أو تعطّل. احفظ نسخة في iCloud Drive أو «الملفات» بانتظام.') : t('النسخ الموجودة داخل الجوال لا تحميك إذا ضاع الجوال أو تعطّل. اربط Google Drive أو احفظ نسخة خارج الجوال بانتظام.'))}</span></div>`}
      <div class="btnrow mt12">
        <button class="btn outline" onClick=${backupNow}><${Icon} name="drive" size=${20} />${t('نسخ احتياطي الآن')}</button>
        <button class="btn outline" onClick=${() => exportFlow(refresh)}><${Icon} name="upload" size=${20} />${t('حفظ نسخة كملف')}</button>
      </div>
      <button class="btn ghost block mt8" onClick=${() => restoreFromFile()}><${Icon} name="restore" size=${20} />${t('استرجاع من ملف')}</button>
      <div class="hint mt8">${t('النسخ اليومي آلي: يُنشأ عند فتح التطبيق وبعد أول عملية في اليوم، ويُحتفظ بآخر 30 نسخة ناجحة. النسخ اليدوية لا تستهلك أماكن النسخ اليومية.')}</div>

      ${!IOS && html`<details class="adv mt16" open=${!!folder?.uri}>
        <summary>${t('خيارات متقدمة')}</summary>
        <div class="card mt8">
          <div class="bold mb8">${t('نسخة يومية آلية في مجلد على الجوال')}</div>
          ${folder?.uri
            ? html`<div class="row between"><div class="grow"><div class="wrapname"><${Icon} name="folder" size=${16} style="display:inline-block;vertical-align:-3px" /> ${folder.name || t('مجلد مختار')}</div>
                <div class="tiny muted">${bs.lastFolderAt ? `${t('آخر نسخة')}: ${fmtDate(bs.lastFolderAt, { time: true })}` : t('لم تُحفظ نسخة بعد')} · ${t('يُحتفظ بآخر 30 نسخة')}</div></div>
                <span class=${`badge ${bs.folderError ? 'danger' : 'ok'}`}>${bs.folderError ? t('يحتاج انتباه') : t('مفعّل')}</span></div>
              ${bs.folderError && html`<div class="note danger mt8"><${Icon} name="alert" size=${16} /><span class="grow">${t(bs.folderError)}</span></div>`}
              <div class="btnrow mt12"><button class="btn sm outline" onClick=${() => folderNow(refresh)}>${t('نسخ الآن')}</button><button class="btn sm outline" onClick=${() => chooseFolder(refresh)}>${t('تغيير المجلد')}</button><button class="btn sm outline" onClick=${async () => { await setKV('autoFolder', null); refresh(); }}>${t('إيقاف')}</button></div>`
            : html`<div class="small muted">${t('اختر مجلدًا مرة واحدة (مثل بطاقة الذاكرة)، فيحفظ التطبيق فيه كل يوم نسخة كاملة مع المرفقات. تبقى هذه النسخ حتى لو حُذف التطبيق.')}</div>
              <button class="btn outline block mt12" onClick=${() => chooseFolder(refresh)}><${Icon} name="folder" size=${20} />${t('اختيار المجلد')}</button>`}
        </div>
      </details>`}

      <div class="sec-title"><h2>${t('النسخ على هذا الجوال')}</h2></div>
      ${!list ? html`<div class="spinner" style="margin:auto"></div>` : !list.length ? html`<div class="card muted center small">${t('لا توجد نسخ بعد')}</div>`
        : html`<div class="list">${list.map((b) => {
          const [lbl, cls] = STATUS[b.status] || STATUS.failed;
          return html`<button class="item" onClick=${() => backupActions(b, refresh)}>
            <span class=${`tico ${b.status === 'ok' ? 'debt_me' : b.status === 'failed' ? 'debt_on' : 'exp'}`}><${Icon} name=${b.status === 'failed' ? 'alert' : 'drive'} size=${18} /></span>
            <div class="grow"><div class="t1">${fmtDate(b.createdAt, { time: true })}</div>
              <div class="t2">${t(KIND[b.kind] || b.kind)}${b.counts ? ` · ${t('{n} حركة', { n: b.counts.txs })} · ${t('{n} مرفق', { n: b.counts.attachments })}` : ''}${b.size ? ` · ${bytesLabel(b.size)}` : ''}</div>
              ${b.error && html`<div class="t2" style="color:var(--danger)">${t(b.error)}</div>`}</div>
            <span class=${`badge ${cls}`}>${t(lbl)}</span></button>`;
        })}</div>`}
    </div></div>`;
}

async function chooseFolder(refresh) {
  try {
    const f = await pickBackupFolder();
    await setKV('autoFolder', { uri: f.uri, name: f.name, at: new Date().toISOString() });
    await folderNow(refresh);
  } catch (e) { if (e?.code !== 'CANCELED') toastError(e); }
}

/** نص مفهوم لأخطاء Google */
function driveMsg(m) {
  if (m === 'GOOGLE_SETUP') return t('رفضت Google ربط هذا التطبيق لأن إعداده في Google Cloud لم يكتمل بعد (بصمة SHA-1 واسم الحزمة). هذه خطوة يقوم بها المطوّر مرة واحدة.');
  if (m === 'PLAY_UPDATE') return t('خدمات Google Play على هذا الجوال تحتاج تحديثًا. حدّثها من المتجر ثم أعد المحاولة.');
  if (m === 'NO_PLAY_SERVICES') return t('هذا الجوال لا يحتوي خدمات Google Play، لذلك لا يمكن الربط مع Google Drive. استخدم «حفظ نسخة كملف» واحفظها في مكان آمن.');
  return t(m);
}
function driveFail(e) {
  if (e?.code === 'CANCELED') {
    toast(t('لم يكتمل ربط Google Drive. أعد المحاولة، واختر حسابك ثم وافق على الإذن.'), 'err', 5000);
    return;
  }
  const detail = e?.data?.detail;
  const known = ['GOOGLE_SETUP', 'PLAY_UPDATE', 'NO_PLAY_SERVICES'].includes(e?.message);
  if (known || (detail && e.code !== 'DRIVE_FAILED')) {
    confirmDialog({
      title: e?.message === 'GOOGLE_SETUP' ? t('Google Drive غير جاهز بعد') : t('تعذر الربط مع Google Drive'),
      message: html`<div>${driveMsg(e?.message || '')}</div>${detail && html`<div class="tiny muted mt8 ltr" style="word-break:break-all">${t('رمز الخطأ')}: ${detail}</div>`}`,
      ok: t('حسنًا'), cancel: null,
    });
    return;
  }
  toastError(e);
}

async function connectDrive(refresh, change = false) {
  try {
    if (change) await driveSignOut();
    const r = await withBusy(t('جارٍ الاتصال بـ Google…'), () => driveAuth({ interactive: true, choose: change }));
    await setKV('drive', { email: r.email || t('حساب Google'), at: new Date().toISOString() });
    await setKV('backupState', { ...(kv('backupState') || {}), driveError: null });
    await driveNow(refresh);
  } catch (e) { driveFail(e); }
  refresh && refresh();
}

async function driveNow(refresh) {
  try {
    const r = await withBusy(t('جارٍ رفع النسخة إلى Google Drive…'), () => runDriveBackupIfDue(true));
    if (r) toast(t('حُفظت النسخة في Google Drive وتم التحقق من سلامتها'), 'ok', 4000);
  } catch (e) { driveFail(e); }
  refresh && refresh();
}

export async function restoreFromDrive({ onboarding = false } = {}) {
  try {
    let account = String(kv('drive')?.email || '').includes('@') ? kv('drive').email : '';
    let choose = false;
    for (;;) {
      const auth = await withBusy(t('جارٍ الاتصال بـ Google…'), () => driveAuth({ interactive: true, account, choose }));
      const email = auth.email || account;
      const files = (await withBusy(t('جارٍ جلب النسخ…'), () => withDrive(auth, email, (tk) => driveList(tk)))).filter((f) => f.name.startsWith(DRIVE_PREFIX));
      files.sort((a, b) => (a.createdTime < b.createdTime ? 1 : -1));
      let id = 'other';
      if (files.length) {
        id = await actionSheet(email || t('النسخ على Google Drive'), [
          ...files.slice(0, 30).map((f) => ({ value: f.id, label: fmtDate(f.createdTime, { time: true }), sub: bytesLabel(f.size), icon: 'drive' })),
          { value: 'other', label: t('البحث في حساب Google آخر'), icon: 'refresh' },
        ]);
        if (!id) return false;
      } else if (!(await confirmDialog({ title: t('لا توجد نسخ في هذا الحساب'), message: `${email ? `\u2066${email}\u2069\n` : ''}${t('إن كانت النسخ محفوظة بحساب Google آخر على هذا الجوال فاختره.')}`, ok: t('اختيار حساب آخر'), cancel: t('رجوع') }))) return false;
      if (id === 'other') { account = ''; choose = true; continue; }
      const file = files.find((f) => f.id === id);
      const bytes = await withBusy(t('جارٍ تنزيل النسخة…'), () => withDrive(auth, email, (tk) => driveDownload(tk, id, file?.md5 || '')));
      return await restoreFromBytes(bytes, `drive:${id}`, onboarding);
    }
  } catch (e) {
    driveFail(e);
    return false;
  }
}

async function folderNow(refresh) {
  try {
    const r = await withBusy(t('جارٍ حفظ النسخة في المجلد…'), () => runFolderBackupIfDue(true));
    if (r) toast(t('حُفظت النسخة في المجلد'));
  } catch (e) { toastError(e); }
  refresh && refresh();
}

async function backupActions(b, refresh) {
  if (b.status !== 'ok' && b.status !== 'partial') return;
  const v = await actionSheet(fmtDate(b.createdAt, { time: true }), [
    { value: 'restore', label: t('استرجاع هذه النسخة'), sub: t('البيانات حتى {d}', { d: fmtDate(b.dataUntil, { time: true }) }), icon: 'restore' },
  ]);
  if (v === 'restore') {
    try {
      const prepared = await withBusy(t('جارٍ فحص النسخة…'), () => openLocalBackup(b));
      await restoreFlow(prepared, `local:${b.id}`);
      refresh();
    } catch (e) { toastError(e); }
  }
}

async function exportFlow(refresh) {
  try {
    const r = await withBusy(t('جارٍ تجهيز النسخة…'), (setP) => exportBackup(setP));
    if (r.missing.length) toast(t('تنبيه: {n} مرفق غير موجود على الجوال ولم يُضمَّن', { n: r.missing.length }), 'err', 5000);
    const how = await actionSheet(t('أين تحفظ النسخة؟'), [
      { value: 'save', label: t('اختيار مكان الحفظ'), sub: IOS ? t('iCloud Drive أو «الملفات» على الجوال') : t('Google Drive أو بطاقة الذاكرة أو التنزيلات'), icon: 'download' },
      { value: 'share', label: t('مشاركة'), sub: t('إرسالها لنفسك عبر واتساب أو البريد'), icon: 'share' },
    ]);
    if (how === 'save') {
      await saveFileAs(r.file);
      await markOffsite(r.file.name);
      toast(t('حُفظت النسخة. احفظها في مكان لا يصل إليه غيرك، فهي غير محمية بكلمة سر.'), 'ok', 5000);
    } else if (how === 'share') {
      await shareFiles({ files: [r.file], title: t('نسخة احتياطية') });
      await markOffsite(r.file.name);
    }
    refresh && refresh();
  } catch (e) {
    if (e?.code !== 'CANCELED') toastError(e);
  }
}

export async function restoreFromFile({ onboarding = false } = {}) {
  const files = await pickFiles('backup');
  if (!files.length) return false;
  try {
    const bytes = new Uint8Array(await files[0].arrayBuffer());
    return await restoreFromBytes(bytes, `file:${files[0].name}`, onboarding);
  } catch (e) {
    toastError(t(e.message));
    return false;
  }
}

async function restoreFromBytes(bytes, label, onboarding) {
  try {
    const info = inspectFile(bytes);
    if (!info) throw new Error(t('هذا الملف ليس نسخة احتياطية من دفتر الديون والمصاريف YUSR'));
    let prepared = null;
    if (info.encrypted) {
      const saved = kv('backupSecret')?.password;
      let pw = saved;
      for (let i = 0; i < 3 && !prepared; i++) {
        if (!pw) {
          pw = await promptDialog({ title: t('هذه نسخة قديمة محمية بكلمة سر'), message: [info.header.shop && `${t('المحل')}: ${info.header.shop}`, `${t('التاريخ')}: ${fmtDate(info.header.createdAt, { time: true })}`, info.header.hint && `${t('التلميح')}: ${info.header.hint}`].filter(Boolean).join('\n'), placeholder: '••••', secret: true });
          if (!pw) return false;
        }
        try { prepared = await withBusy(t('جارٍ فك التشفير والتحقق…'), () => openBackupFile(bytes, pw)); } catch (e) {
          if (e.code === 'BAD_PASSWORD') { toast(t('كلمة السر غير صحيحة'), 'err'); pw = null; } else throw e;
        }
      }
      if (!prepared) return false;
    } else {
      prepared = await withBusy(t('جارٍ التحقق…'), () => openBackupFile(bytes));
    }
    return await restoreFlow(prepared, label, onboarding);
  } catch (e) {
    toastError(t(e.message));
    return false;
  }
}

async function restoreFlow(prepared, label, onboarding = false) {
  const s = prepared.summary;
  const hasData = S.txs.size || S.contacts.size;
  const ok = await confirmDialog({
    title: t('استرجاع النسخة؟'),
    message: [
      s.shop && `${t('المحل')}: ${s.shop}`,
      `${t('تاريخ النسخة')}: ${fmtDate(s.createdAt, { time: true })}`,
      `${t('البيانات حتى')}: ${fmtDate(s.dataUntil, { time: true })}`,
      `${t('الأشخاص')}: ${s.counts.contacts} · ${t('الحركات')}: ${s.counts.txs} · ${t('المصاريف')}: ${s.counts.expenses} · ${t('المرفقات')}: ${s.counts.attachments}`,
      hasData ? `\n${t('ستُستبدل البيانات الحالية بالكامل. سنأخذ نسخة حماية منها أولًا.')}` : '',
    ].filter(Boolean).join('\n'),
    ok: t('استرجاع'),
    danger: !!hasData,
  });
  if (!ok) return false;
  try {
    const r = await withBusy(t('جارٍ الاسترجاع…'), (setP) => performRestore(prepared, label, setP));
    rescheduleReminders();
    const msgs = [`${t('تم الاسترجاع')}: ${t('{n} حركة', { n: r.counts.txs })}`];
    if (r.missing.length) msgs.push(t('مرفقات لم تُسترجع: {n}', { n: r.missing.length }));
    if (r.mismatches.length) msgs.push(t('تحذير: {n} رصيد لا يطابق النسخة', { n: r.mismatches.length }));
    else msgs.push(t('الأرصدة مطابقة'));
    await confirmDialog({ title: t('اكتمل الاسترجاع'), message: `${msgs.join('\n')}${!hasLock() ? `\n\n${t('ننصح بتفعيل قفل التطبيق من «القفل والأمان».')}` : ''}`, ok: t('تم'), cancel: t('إغلاق') });
    if (!onboarding) resetNav();
    return true;
  } catch (e) {
    toastError(e);
    return false;
  }
}
