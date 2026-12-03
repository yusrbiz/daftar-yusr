// شاشة القفل والبداية الأولى
import { html, useState, useEffect, useRef } from '../h.js';
import { Icon } from '../icons.js';
import { t, LANGS, lang, setLang, loadLang } from '../i18n.js';
import { S, business, unlockApp, setupBusiness, setDeviceLock, saveSettings, kv } from '../../data/store.js';
import { deviceAuthInfo, deviceAuth, platform } from '../../platform/native.js';
import { Field, Toggle, Seg } from '../components.js';
import { toast, toastError, actionSheet } from '../nav.js';
import { CurrencyPicker, COUNTRIES } from './more.js';
import { restoreFromFile, restoreFromDrive } from './backup.js';
import { applyAppearance } from '../theme.js';

export function LockScreen() {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [noLock, setNoLock] = useState(false);
  const b = business();
  const open = async () => {
    if (busy) return;
    setBusy(true); setMsg('');
    const info = await deviceAuthInfo();
    if (!info.available) { setBusy(false); setNoLock(true); return; }
    const r = await deviceAuth({ title: t('فتح دفتر الديون والمصاريف YUSR'), reason: t('استخدم البصمة أو الوجه أو رمز قفل الجوال') });
    setBusy(false);
    if (r.ok) { unlockApp(); return; }
    if (r.code === 'passcodeNotSet' || r.code === 'biometryNotEnrolled') { setNoLock(true); return; }
    if (r.code === 'biometryLockout') setMsg(t('محاولات كثيرة. استخدم رمز قفل الجوال أو حاول بعد قليل.'));
    else if (r.code !== 'userCancel' && r.code !== 'appCancel' && r.code !== 'systemCancel') setMsg(t('تعذّر التحقق. حاول مرة أخرى.'));
  };
  useEffect(() => { setTimeout(open, 300); }, []);
  // قفل الشاشة في الجوال متوقف: من يحمل الجوال يستطيع فتحه أصلًا، فلا نحبس صاحب البيانات خارج تطبيقه
  const openWithout = async () => {
    unlockApp();
    try { await setDeviceLock(false); } catch (_) { /* ignore */ }
    toast(t('أُوقف قفل التطبيق لأن قفل الشاشة متوقف في الجوال. فعّله من إعدادات الجوال ثم من «القفل والأمان».'), 'ok', 6000);
  };
  return html`<div class="lock">
    <div class="logo"><${Icon} name="lock" size=${34} /></div>
    <div class="xbold mt12" style="font-size:1.2rem">${b?.name || t('دفتر الديون والمصاريف YUSR')}</div>
    <div class="muted small mt4">${t('التطبيق مقفل')}</div>
    ${!noLock && html`<button class="lockbtn mt24" disabled=${busy} onClick=${open} aria-label=${t('فتح التطبيق')}>
      <${Icon} name="finger" size=${44} />
    </button>
    <div class="bold mt12">${t('فتح التطبيق')}</div>
    <div class="muted small mt4" style="max-width:280px;text-align:center">${t('بالبصمة أو الوجه أو رمز قفل الجوال نفسه')}</div>`}
    ${noLock && html`<div class="note warn mt24" style="max-width:320px"><${Icon} name="info" size=${18} /><span class="grow">${t('قفل الشاشة متوقف في هذا الجوال، فلا يمكن التحقق منك. يمكنك الدخول الآن، وسيتوقف قفل التطبيق حتى تفعّل قفل الشاشة في إعدادات الجوال.')}</span></div>
      <button class="btn primary mt12" onClick=${openWithout}>${t('الدخول')}</button>`}
    <div class="err mt12" style="min-height:22px">${msg}</div>
  </div>`;
}

// ======================= البداية الأولى =======================
export function Onboarding() {
  const [step, setStep] = useState(0);
  const [ln, setLn] = useState(lang());
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [cc, setCc] = useState('966');
  const [curs, setCurs] = useState(['SAR', 'USD']);
  const [lockAv, setLockAv] = useState(false);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { deviceAuthInfo().then((a) => setLockAv(a.available)); }, []);
  const chooseLang = async (l) => { await loadLang(l); setLn(l); };

  const finish = async (withLock) => {
    setErr('');
    if (withLock) {
      const r = await deviceAuth({ title: t('تفعيل قفل التطبيق'), reason: t('استخدم البصمة أو الوجه أو رمز قفل الجوال') });
      if (!r.ok) { if (r.code !== 'userCancel' && r.code !== 'appCancel') setErr(t('تعذّر التحقق. حاول مرة أخرى.')); return; }
    }
    setSaving(true);
    try {
      await setupBusiness({ name, phone, countryCode: cc, currencies: curs, lang: ln });
      if (withLock) await setDeviceLock(true);
      applyAppearance();
    } catch (e) { setErr(t(e.message)); setSaving(false); }
  };

  const steps = html`<div class="steps">${[0, 1, 2, 3].map((i) => html`<i class=${i <= step ? 'on' : ''}></i>`)}</div>`;

  if (step === 0) {
    return html`<div class="onb">
      <div class="hero"><${Icon} name="book" size=${46} /></div>
      <h1>${t('دفتر الديون والمصاريف YUSR')}</h1>
      <p class="lead">${t('دفترك اليومي لما لك وما عليك، بسيط وسريع ويعمل على جوالك دون إنترنت.')}</p>
      <div class="feat"><span class="fi"><${Icon} name="scale" /></span><div><b>${t('لك وعليك بوضوح')}</b><span>${t('رصيد كل شخص لكل عملة على حدة، دون خلط.')}</span></div></div>
      <div class="feat"><span class="fi"><${Icon} name="whatsapp" /></span><div><b>${t('كشف حساب بلمسة')}</b><span>${t('عن شهر أو مدة أو من بعد آخر تصفير، يُرسل عبر واتساب أو يُحفظ على الجوال.')}</span></div></div>
      <div class="feat"><span class="fi"><${Icon} name="shield" /></span><div><b>${t('بياناتك محمية')}</b><span>${t('قفل ببصمة الجوال أو رمزه، ونسخ احتياطي يومي، ولا شيء يُحذف دون أثر.')}</span></div></div>
      <div class="flabel mt16 mb8">${t('اللغة')}</div>
      <div class="row wrap gap6">${LANGS.map((l) => html`<button class=${`chip ${ln === l.code ? 'on' : ''}`} onClick=${() => chooseLang(l.code)}>${l.name}</button>`)}</div>
      <div style="flex:1;min-height:20px"></div>
      <button class="btn primary block" onClick=${() => setStep(1)}>${t('ابدأ')}</button>
      <button class="btn ghost block mt8" onClick=${async () => { if (platform === 'ios') { await restoreFromFile({ onboarding: true }); return; } const v = await actionSheet(t('استرجاع نسخة احتياطية'), [{ value: 'drive', label: t('من Google Drive'), sub: t('سجّل الدخول بنفس حساب Google'), icon: 'drive' }, { value: 'file', label: t('من ملف'), icon: 'file' }]); if (v === 'drive') await restoreFromDrive({ onboarding: true }); else if (v === 'file') await restoreFromFile({ onboarding: true }); }}><${Icon} name="restore" size=${20} />${t('لدي نسخة احتياطية — استرجاع')}</button>
    </div>`;
  }
  if (step === 1) {
    return html`<div class="onb">${steps}
      <h1>${t('اسم محلك')}</h1>
      <p class="lead">${t('يظهر في أعلى كشوف الحساب التي ترسلها.')}</p>
      <${Field} label=${t('اسم المحل')}><input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder=${t('مثال: محل الأمانة للمواد الغذائية')} /></${Field}>
      <${Field} label=${t('هاتف المحل (اختياري)')}><input class="input ltr" type="tel" value=${phone} onInput=${(e) => setPhone(e.target.value)} /></${Field}>
      <${Field} label=${t('الدولة (لأرقام واتساب)')}><select class="select" value=${cc} onChange=${(e) => setCc(e.target.value)}>${COUNTRIES.map(([c, n]) => html`<option value=${c}>${t(n)} (+${c})</option>`)}</select></${Field}>
      ${err && html`<div class="err mt8">${err}</div>`}
      <div style="flex:1;min-height:20px"></div>
      <div class="btnrow"><button class="btn" onClick=${() => setStep(0)}>${t('رجوع')}</button><button class="btn primary" disabled=${!name.trim()} onClick=${() => setStep(2)}>${t('التالي')}</button></div>
    </div>`;
  }
  if (step === 2) {
    return html`<div class="onb">${steps}
      <h1>${t('العملات')}</h1>
      <p class="lead">${t('اختر العملة التي تتعامل بها، ويمكنك إضافة عملة ثانية. تستطيع تغييرها لاحقًا من الإعدادات.')}</p>
      <div class="card"><${CurrencyPicker} value=${curs} onChange=${setCurs} /></div>
      <div class="hint mt8">${t('لا يُطلب سعر الصرف الآن؛ يُطلب فقط عند تسديد دين بعملة مختلفة.')}</div>
      <div style="flex:1;min-height:20px"></div>
      <div class="btnrow"><button class="btn" onClick=${() => setStep(1)}>${t('رجوع')}</button><button class="btn primary" onClick=${() => setStep(3)}>${t('التالي')}</button></div>
    </div>`;
  }
  return html`<div class="onb">${steps}
    <h1>${t('قفل التطبيق')}</h1>
    <p class="lead">${t('افتح التطبيق ببصمة جوالك أو وجهك أو رمز قفل الجوال نفسه، فلا تحتاج لحفظ رمز جديد. يمكنك تخطي هذه الخطوة وتفعيله لاحقًا.')}</p>
    <div class="feat"><span class="fi"><${Icon} name="finger" /></span><div><b>${t('بدون رمز إضافي')}</b><span>${t('يتحقق الجوال منك، ولا يحفظ التطبيق أي رمز.')}</span></div></div>
    ${!lockAv && html`<div class="note warn mt12"><${Icon} name="info" size=${18} /><span class="grow">${t('لا يوجد قفل شاشة في هذا الجوال. فعّل رمزًا أو نمطًا أو بصمة من إعدادات الجوال، ثم شغّل القفل من «القفل والأمان».')}</span></div>`}
    ${err && html`<div class="err mt8">${err}</div>`}
    <div style="flex:1;min-height:20px"></div>
    ${lockAv && html`<button class="btn primary block" disabled=${saving} onClick=${() => finish(true)}><${Icon} name="lock" size=${20} />${t('تفعيل القفل والبدء')}</button>`}
    <button class=${`btn ${lockAv ? 'ghost' : 'primary'} block mt8`} disabled=${saving} onClick=${() => finish(false)}>${lockAv ? t('تخطي الآن') : t('ابدأ')}</button>
  </div>`;
}
