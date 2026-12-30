// شاشة «المزيد» والإعدادات
import { html, useState, useEffect } from '../h.js';
import { Icon } from '../icons.js';
import { t, LANGS, lang, loadLang } from '../i18n.js';
import {
  S, business, settings, saveSettings, saveBusiness, isOwner, hasLock, security, setDeviceLock, saveSecurity,
  logout, session, trashList, categoriesList, saveCategory, archiveCategory, setCurrencies, usedCurrencies, kv, can, DEFAULT_SETTINGS, hasDemoData,
} from '../../data/store.js';
import { CATALOG, CUR, activeCurrencies } from '../../core/money.js';
import { useStore, Header, MenuItem, Toggle, Seg, Field, TimeInput, Empty, curName, curShort } from '../components.js';
import { go, toast, toastError, confirmDialog, promptDialog, openSheet, SheetHead, actionSheet } from '../nav.js';
import { useApp, setApp } from '../appstate.js';
import { deviceAuthInfo, deviceAuth, notifPermission, openNotificationSettings, isNative, platform, widgetSupported, canPinWidget, pinWidget } from '../../platform/native.js';
import { widgetShowsAmounts } from '../widget.js';
import { fmtRelative, daysBetween, dayKey, bytesLabel } from '../../core/util.js';
import { totalFiles } from '../../data/files.js';
import { catName, hasOldSplit } from './expenses.js';
import { RateItem } from './about.js';
import { catIcon, catColor, missingCats, addReadyCat } from '../cats.js';
import { NotAllowed, daysText } from './common.js';
import { applyAppearance } from '../theme.js';
import { RatesCard } from './exchange.js';
import { rescheduleReminders, enableNotifications, testNotification, upcomingReminders, whenText, weekdayName } from '../reminders.js';
import { MAX_TIMES } from '../../core/reminders.js';

export function MoreScreen() {
  useStore();
  const app = useApp();
  const owner = isOwner();
  const bs = kv('backupState') || {};
  const lastOff = [bs.lastOffsiteAt, bs.lastDriveAt, bs.lastFolderAt].filter(Boolean).sort().pop();
  const files = totalFiles();
  const archived = [...S.contacts.values()].filter((c) => c.archived).length;
  const off = lastOff ? fmtRelative(lastOff) : t('لا توجد');
  return html`<${Header} title=${t('المزيد')} backBtn=${false} />
    <div class="scroll"><div class="page withnav">
      <div class="list">
        <${MenuItem} icon="search" title=${t('بحث في الحركات')} sub=${t('مبلغ، ملاحظة، اسم، أو رقم الحركة')} onClick=${() => go('search')} />
        ${owner && html`<${MenuItem} icon="pie" title=${t('الإحصائيات')} sub=${t('شهر أو سنة أو مدة، للكل أو لشخص واحد')} onClick=${() => go('stats')} />
        <${MenuItem} icon="chart" title=${t('التقارير')} sub=${t('الذمم، المتأخرات، حركة الفترة، المصاريف')} onClick=${() => go('reports')} />
        <${MenuItem} icon="exchange" title=${t('تحويل عملة (صرف)')} sub=${t('حاسبة ذكية، وأرباح الصرف')} onClick=${() => go('exchange')} />
        <${MenuItem} icon="calClock" title=${t('الحركات المتكررة')} sub=${t('إيجار، راتب، قسط شهري — تلقائيًا أو بتذكير')} onClick=${() => go('recurring')} />
        ${hasOldSplit() && html`<${MenuItem} icon="people" title=${t('التقسيم السابق')} sub=${t('مصاريف قُسّمت كل واحدة وحدها')} onClick=${() => go('members')} />`}
        <${MenuItem} icon="archive" title=${t('الأرشيف')} sub=${archived ? t('عملاء وموردون مؤرشفون: {n}', { n: archived }) : t('لا يوجد أحد في الأرشيف')} onClick=${() => go('people', { filter: 'archived' })} />
        <${MenuItem} icon="upload" title=${t('استيراد من Excel')} sub=${t('أضف العملاء وأرصدتهم من ملف')} onClick=${() => go('import')} />
        <${MenuItem} icon="drive" title=${t('النسخ الاحتياطي والاسترجاع')} sub=${`${t('آخر نسخة خارج الجوال')}: ${off}`} onClick=${() => go('backup')} />
        <${MenuItem} icon="image" title=${t('الصور والمستندات')} sub=${files.n ? html`${t('احذفها حسب الشهر، ولكل قسم وحده')} · <bdi class="num">${bytesLabel(files.bytes)}</bdi>` : t('لا توجد ملفات محفوظة')} onClick=${() => go('files')} />`}
      </div>
      <div class="list mt12">
        ${owner && html`<${MenuItem} icon="settings" title=${t('الإعدادات')} sub=${t('المحل، العملات، اللغة، المظهر، التذكيرات')} onClick=${() => go('settings')} />`}
        ${!owner && html`<${MenuItem} icon="sun" title=${t('المظهر وحجم الخط')} onClick=${() => go('appearance')} />`}
        ${owner && html`<${MenuItem} icon="shield" title=${t('القفل والأمان')} sub=${hasLock() ? t('القفل مفعّل') : t('القفل غير مفعّل')} onClick=${() => go('security')} />`}
        ${owner && html`<${MenuItem} icon="log" title=${t('السجل')} sub=${t('التراجع عن العمليات، والتعديلات، والمحذوفات')}${trashList().length ? ` · ${t('{n} في السلة', { n: trashList().length })}` : ''} onClick=${() => go('log')} />`}
      </div>
      <div class="list mt12">
        <${MenuItem} icon="refresh" title=${t('التحديثات وعن التطبيق')} sub=${app.update?.available ? t('يتوفر إصدار جديد') : `${t('الإصدار')} ${app.info.version}`} onClick=${() => go('about')} />
        <${RateItem} />
        <${MenuItem} icon="msg" title=${t('تواصل معنا')} onClick=${() => go('contact')} />
        <${MenuItem} icon="shield" title=${t('سياسة الخصوصية')} onClick=${() => go('privacy')} />
      </div>
      ${hasLock() && html`<div class="list mt12"><${MenuItem} icon="lock" title=${t('قفل التطبيق الآن')} onClick=${() => logout()} end=${null} /></div>`}
      <div class="center tiny muted mt16"><bdi>${t('دفتر الديون والمصاريف YUSR')}</bdi> · <bdi class="num">${app.info.version}</bdi></div>
    </div></div>`;
}

// ======================= الإعدادات =======================
export function SettingsScreen() {
  useStore();
  const [canPin, setCanPin] = useState(false);
  useEffect(() => { canPinWidget().then(setCanPin); }, []);
  const addWidget = async () => {
    try { if (!(await pinWidget())) toast(t('اضغط مطوّلًا على مكان فارغ في شاشة الجوال، ثم اختر «الأدوات»'), 'warn', 6000); } catch (e) { toastError(e); }
  };
  if (!isOwner()) return html`<${Header} title=${t('الإعدادات')} /><${NotAllowed} />`;
  const b = business();
  const st = settings();
  const curs = activeCurrencies();
  return html`<${Header} title=${t('الإعدادات')} />
    <div class="scroll"><div class="page">
      <div class="list">
        <${MenuItem} icon="store" title=${t('بيانات المحل')} sub=${b?.name} onClick=${() => go('shop')} />
        <${MenuItem} icon="coins" title=${t('العملات')} sub=${curs.map((c) => `${curName(c)} ${curShort(c)}`).join(' + ')} onClick=${() => go('currencies')} />
        <${MenuItem} icon="globe" title=${t('اللغة')} sub=${LANGS.find((l) => l.code === lang())?.name} onClick=${() => go('language')} />
        <${MenuItem} icon="sun" title=${t('المظهر وحجم الخط')} sub=${{ auto: t('تلقائي'), light: t('نهاري'), dark: t('ليلي') }[st.theme]} onClick=${() => go('appearance')} />
      </div>
      <div class="card mt12">
        <div class="bold">${t('شاشة البداية')}</div>
        <div class="tiny muted mb8">${t('الشاشة التي يفتح عليها التطبيق')}</div>
        <${Seg} small value=${['suppliers', 'expenses'].includes(st.startTab) ? st.startTab : 'customers'} onChange=${(v) => saveSettings({ startTab: v }).then(() => toast(t('تم الحفظ'))).catch(toastError)} options=${[{ v: 'customers', l: t('العملاء') }, { v: 'suppliers', l: t('الموردين') }, { v: 'expenses', l: t('المصاريف') }]} />
      </div>
      <div class="list mt12">
        <${MenuItem} icon="bell" title=${t('الإشعارات')} sub=${st.reminders.enabled ? t('مفعّلة الساعة {h}', { h: st.reminders.times.join(' · ') }) : t('متوقفة')} onClick=${() => go('reminders')} />
        <${MenuItem} icon="whatsapp" title=${t('رسائل واتساب')} sub=${t('نصوص الكشف والتذكير قابلة للتعديل')} onClick=${() => go('watemplates')} />
        <${MenuItem} icon="tag" title=${t('تصنيفات المصاريف')} onClick=${() => go('categories')} />
        <${MenuItem} icon="piggy" title=${t('ميزانية المصاريف')} sub=${kv('budgets') ? t('محدّدة — تنبيه عند 80% وعند التجاوز') : t('غير محدّدة')} onClick=${() => go('budget')} />
      </div>
      ${widgetSupported && html`<div class="card mt12">
        <div class="bold">${t('أداة الشاشة الرئيسية')}</div>
        <div class="tiny muted mb8">${t('تعرض على شاشة الجوال مجموع ما عليهم وما لهم، مع زر تسجيل سريع')}</div>
        <div class="row between gap8"><div><div class="small">${t('إظهار المبالغ في الأداة')}</div><div class="tiny muted">${t('أوقفها إن كنت لا تريد أن يراها من يمسك جوالك')}</div></div><${Toggle} on=${widgetShowsAmounts()} onChange=${(v) => saveSettings({ widget: { showAmounts: v } }).catch(toastError)} /></div>
        ${canPin
          ? html`<button class="btn outline block mt12" onClick=${addWidget}><${Icon} name="plus" size=${18} />${t('إضافة الأداة إلى الشاشة الرئيسية')}</button>`
          : html`<div class="hint mt8">${t('لإضافتها: اضغط مطوّلًا على مكان فارغ في شاشة الجوال، ثم «الأدوات»، ثم اختر «دفتر الديون».')}</div>`}
      </div>`}
      <div class="card mt12">
        <div class="row between"><div><div class="bold">${t('تصغير الصور الملتقطة')}</div><div class="tiny muted">${t('يوفّر مساحة الجوال مع بقاء الصورة واضحة')}</div></div><${Toggle} on=${st.compressPhotos} onChange=${(v) => saveSettings({ compressPhotos: v }).catch(toastError)} /></div>
      </div>
    </div></div>`;
}

/** تصغير صورة الشعار إلى 320 بكسل كحد أقصى */
function readLogo(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('تعذر قراءة الصورة'));
      img.onload = () => {
        const k = Math.min(1, 320 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/png'));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

export function ShopScreen() {
  const b = business() || {};
  const [name, setName] = useState(b.name || '');
  const [phone, setPhone] = useState(b.phone || '');
  const [address, setAddress] = useState(b.address || '');
  const [logo, setLogo] = useState(b.logo || '');
  const [cc, setCc] = useState(b.countryCode || '963');
  const pick = async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { setLogo(await readLogo(f)); } catch (er) { toastError(er); } };
  const save = async () => { try { await saveBusiness({ name, phone, address: address.trim(), logo, countryCode: cc.replace(/\D/g, '') || '963' }); toast(t('تم الحفظ')); } catch (e) { toastError(e); } };
  return html`<${Header} title=${t('بيانات المحل')} />
    <div class="scroll"><div class="page">
      <div class="card">
        <div class="logo-pick">
          <label class="logo-box">${logo ? html`<img src=${logo} alt="" />` : html`<${Icon} name="image" size=${28} />`}<input type="file" accept="image/*" onChange=${pick} hidden /></label>
          <div class="grow"><b>${t('شعار المحل')}</b><div class="tiny muted">${t('يظهر في أعلى كشوف الحساب والسندات')}</div>
            ${logo && html`<button class="link tiny mt4" onClick=${() => setLogo('')}>${t('إزالة الشعار')}</button>`}</div>
        </div>
        <${Field} label=${t('اسم المحل')} hint=${t('يظهر في أعلى الكشوف والتقارير')}><input class="input" value=${name} onInput=${(e) => setName(e.target.value)} /></${Field}>
        <${Field} label=${t('هاتف المحل (اختياري)')}><input class="input ltr" type="tel" value=${phone} onInput=${(e) => setPhone(e.target.value)} /></${Field}>
        <${Field} label=${t('عنوان المحل (اختياري)')}><input class="input" value=${address} onInput=${(e) => setAddress(e.target.value)} placeholder=${t('مثال: الرياض، حي النسيم، شارع ...')} /></${Field}>
        <${Field} label=${t('رمز الدولة لأرقام الهواتف')} hint=${t('يُستخدم لتحويل الأرقام المحلية إلى صيغة واتساب الدولية')}>
          <select class="select" value=${cc} onChange=${(e) => setCc(e.target.value)}>${COUNTRIES.map(([c, n]) => html`<option value=${c}>${t(n)} (+${c})</option>`)}</select>
        </${Field}>
        <button class="btn primary block mt16" onClick=${save}>${t('حفظ')}</button>
      </div>
    </div></div>`;
}

export const COUNTRIES = [['963', 'سوريا'], ['966', 'السعودية'], ['961', 'لبنان'], ['962', 'الأردن'], ['964', 'العراق'], ['90', 'تركيا'], ['971', 'الإمارات'], ['965', 'الكويت'], ['974', 'قطر'], ['973', 'البحرين'], ['968', 'عُمان'], ['20', 'مصر'], ['967', 'اليمن'], ['212', 'المغرب'], ['213', 'الجزائر'], ['216', 'تونس'], ['218', 'ليبيا'], ['249', 'السودان'], ['92', 'باكستان'], ['49', 'ألمانيا']];

// ---------- العملات ----------
export function CurrencyPicker({ value, onChange }) {
  // value: [الوطنية, الأجنبية?]
  const [prim, sec] = [value[0], value[1] || ''];
  const two = !!sec;
  return html`<div>
    <${Seg} value=${two ? 'two' : 'one'} onChange=${(v) => onChange(v === 'two' ? [prim, prim === 'USD' ? 'SAR' : 'USD'] : [prim])} options=${[{ v: 'one', l: t('عملة واحدة') }, { v: 'two', l: t('عملتان') }]} />
    <${Field} label=${t('العملة الوطنية (الأساسية)')}>
      <select class="select" value=${prim} onChange=${(e) => onChange([e.target.value, sec === e.target.value ? '' : sec].filter(Boolean))}>
        ${CATALOG.map((c) => html`<option value=${c.code}>${curName(c.code)} — ${c.short} (${c.code})</option>`)}
      </select>
    </${Field}>
    ${two && html`<${Field} label=${t('العملة الأجنبية')}>
      <select class="select" value=${sec} onChange=${(e) => onChange([prim, e.target.value].filter(Boolean))}>
        ${CATALOG.filter((c) => c.code !== prim).map((c) => html`<option value=${c.code}>${curName(c.code)} — ${c.short} (${c.code})</option>`)}
      </select>
    </${Field}>`}
  </div>`;
}

export function CurrenciesScreen() {
  useStore();
  const [val, setVal] = useState(activeCurrencies().slice(0, 2));
  const used = usedCurrencies();
  const save = async () => {
    try { await setCurrencies(val); toast(t('تم حفظ العملات')); } catch (e) { toastError(e); }
  };
  return html`<${Header} title=${t('العملات')} />
    <div class="scroll"><div class="page">
      <div class="card"><${CurrencyPicker} value=${val} onChange=${setVal} />
        <button class="btn primary block mt16" onClick=${save}>${t('حفظ')}</button></div>
      <${RatesCard} />
      <button class="btn outline block mt12" onClick=${() => go('exchange')}><${Icon} name="exchange" size=${20} />${t('تحويل عملة (صرف)')}</button>
      <div class="note info mt12"><${Icon} name="info" size=${18} /><span class="grow">${t('كل عملة لها رصيد مستقل ولا تُجمع العملات في رقم واحد. العملة التي عليها حركات لا يمكن إزالتها حتى لا تضيع أرصدتها.')}${used.size ? html`<div class="tiny mt8">${t('عملات عليها حركات')}: ${[...used].map((c) => `${curName(c)} ${curShort(c)}`).join('، ')}</div>` : ''}</span></div>
      <div class="sec-title"><h2>${t('العملات المتاحة ورموزها')}</h2></div>
      <div class="list">${CATALOG.map((c) => html`<div class="item plain"><span class="avatar" style="background:var(--surface-3);font-size:.9rem">${c.short}</span><div class="grow"><div class="t1">${curName(c.code)}</div><div class="t2 num">${c.code}</div></div>${activeCurrencies().includes(c.code) && html`<span class="badge ok">${t('مستخدمة')}</span>`}</div>`)}</div>
    </div></div>`;
}

// ---------- اللغة ----------
export function LanguageScreen() {
  useStore();
  const cur = lang();
  const pick = async (code) => { try { await loadLang(code); await saveSettings({ lang: code }, { appearanceOnly: true }); applyAppearance(); } catch (e) { toastError(e); } };
  return html`<${Header} title=${t('اللغة')} />
    <div class="scroll"><div class="page">
      <div class="list">${LANGS.map((l) => html`<button class="menu-item" onClick=${() => pick(l.code)}><span class="mi"><${Icon} name="globe" size=${18} /></span><span class="grow"><div class="mt">${l.name}</div></span>${cur === l.code ? html`<${Icon} name="check" class="" />` : null}</button>`)}</div>
      <div class="hint mt12">${t('تصدر الكشوف والتقارير بلغة التطبيق المختارة.')}</div>
    </div></div>`;
}

// ---------- المظهر ----------
export function AppearanceScreen() {
  useStore();
  const st = settings();
  const set = async (p) => { try { await saveSettings(p, { appearanceOnly: true }); applyAppearance(); } catch (e) { toastError(e); } };
  return html`<${Header} title=${t('المظهر وحجم الخط')} />
    <div class="scroll"><div class="page">
      <div class="card">
        <div class="flabel mb8">${t('المظهر')}</div>
        <div class="types" style="grid-template-columns:1fr 1fr 1fr">
          ${[['light', 'sun', 'نهاري'], ['dark', 'moon', 'ليلي'], ['auto', 'clock', 'تلقائي']].map(([v, ic, l]) => html`<button class=${`type-btn ${st.theme === v ? 'on received' : ''}`} style="flex-direction:column;justify-content:center" onClick=${() => set({ theme: v })}><${Icon} name=${ic} /><span class="a1" style="font-size:.9rem">${t(l)}</span></button>`)}
        </div>
        <div class="hint mt8">${t('التلقائي يتبع الساعة: ليلي من 6 مساءً إلى 6 صباحًا، ونهاري بقية اليوم، ويتبدّل وحده.')}</div>
      </div>
      <div class="card mt12">
        <div class="flabel mb8">${t('حجم الخط')}</div>
        <${Seg} value=${String(st.fontScale)} onChange=${(v) => set({ fontScale: Number(v) })} options=${[{ v: '0.92', l: t('صغير') }, { v: '1', l: t('عادي') }, { v: '1.12', l: t('كبير') }, { v: '1.25', l: t('أكبر') }]} />
        <div class="mt12 small">${t('مثال')}: <b>${t('عليه')} 1,250,000</b></div>
      </div>
    </div></div>`;
}

// ---------- الأمان ----------
export function SecurityScreen() {
  useStore();
  const sec = security();
  const on = hasLock();
  const [info, setInfo] = useState({ available: false, secure: false, bio: false });
  useEffect(() => { deviceAuthInfo().then(setInfo); }, []);
  if (!isOwner()) return html`<${Header} title=${t('القفل والأمان')} /><${NotAllowed} />`;
  const toggle = async (v) => {
    if (v) {
      const a = await deviceAuthInfo();
      setInfo(a);
      if (!a.available) { toast(t('فعّل قفل الشاشة (رمز أو نمط أو بصمة) في إعدادات الجوال أولًا.'), 'err', 5000); return; }
    }
    const r = await deviceAuth({ title: v ? t('تفعيل قفل التطبيق') : t('إيقاف قفل التطبيق'), reason: t('استخدم البصمة أو الوجه أو رمز قفل الجوال') });
    if (!r.ok) { if (r.code !== 'userCancel' && r.code !== 'appCancel') toast(t('تعذّر التحقق. حاول مرة أخرى.'), 'err'); return; }
    try { await setDeviceLock(v); toast(v ? t('تم تفعيل القفل') : t('أُلغي القفل')); } catch (e) { toastError(e); }
  };
  return html`<${Header} title=${t('القفل والأمان')} />
    <div class="scroll"><div class="page">
      <div class="card">
        <div class="row between"><div class="grow"><div class="bold">${t('قفل التطبيق')}</div>
          <div class="tiny muted">${on ? t('يُفتح ببصمة الجوال أو الوجه أو رمز قفل الشاشة') : t('غير مفعّل — أي شخص يفتح الجوال يرى الحسابات')}</div></div>
          ${isNative ? html`<${Toggle} on=${on} onChange=${toggle} />` : html`<span class=${`badge ${on ? 'ok' : 'warn'}`}>${on ? t('مفعّل') : t('غير مفعّل')}</span>`}</div>
        ${!isNative && html`<div class="hint mt8">${t('يعمل القفل على الجوال فقط.')}</div>`}
        ${isNative && !info.available && html`<div class="note warn mt12"><${Icon} name="info" size=${18} /><span class="grow">${t('لا يوجد قفل شاشة في هذا الجوال. فعّل رمزًا أو نمطًا أو بصمة من إعدادات الجوال، ثم شغّل القفل هنا.')}</span></div>`}
      </div>
      ${on && html`<div class="card mt12">
        <div class="flabel mb8">${t('القفل التلقائي بعد الخروج من التطبيق')}</div>
        <${Seg} small value=${String(sec.autoLock ?? 1)} onChange=${(v) => saveSecurity({ autoLock: Number(v) }).catch(toastError)} options=${[{ v: '0', l: t('فورًا') }, { v: '1', l: t('دقيقة') }, { v: '5', l: t('5 دقائق') }, { v: '15', l: t('15 دقيقة') }]} />
      </div>`}
      ${platform !== 'ios' && html`      <div class="card mt12">
        <div class="row between"><div><div class="bold">${t('إخفاء المحتوى في التطبيقات الأخيرة')}</div><div class="tiny muted">${t('يمنع لقطات الشاشة وظهور الأرقام عند تبديل التطبيقات')}</div></div><${Toggle} on=${!!sec.secureScreen} onChange=${(v) => saveSecurity({ secureScreen: v }).then(() => import('../../platform/native.js').then((m) => m.setSecureScreen(v))).catch(toastError)} /></div>
      </div>`}
      <div class="note info mt12"><${Icon} name="shield" size=${18} /><span class="grow">${t('لا يحفظ التطبيق أي رمز؛ يتولى الجوال التحقق منك بالبصمة أو الوجه أو رمز قفل الشاشة. بياناتك محفوظة داخل مساحة التطبيق المحمية في الجوال.')}</span></div>
    </div></div>`;
}

// ---------- الإشعارات ----------
const WEEK = [6, 0, 1, 2, 3, 4, 5]; // يبدأ العرض بالسبت

export function RemindersScreen() {
  useStore();
  const app = useApp();
  const r = settings().reminders;
  const [testing, setTesting] = useState(false);
  useEffect(() => { notifPermission(false).then((p) => setApp({ notif: p })); }, []);
  const set = async (p) => {
    try {
      const next = { ...r, ...p };
      if (p.enabled) await enableNotifications();
      await saveSettings({ reminders: next });
      rescheduleReminders();
    } catch (e) { toastError(e); }
  };
  const allow = async () => {
    try { if ((await enableNotifications()) !== 'granted') await openNotificationSettings(); } catch (e) { toastError(e); }
  };
  const test = async () => {
    if (testing) return;
    setTesting(true);
    try {
      if ((await enableNotifications()) !== 'granted') toast(t('الإشعارات غير مسموحة للتطبيق. اسمح بها من إعدادات الجوال.'), 'warn', 5000);
      else { await testNotification(); toast(t('أُرسل إشعار تجربة إلى جوالك')); }
    } catch (e) { toastError(e); }
    setTesting(false);
  };
  const setTime = (i, v) => { const times = [...new Set(r.times.map((x, k) => (k === i ? v : x)))].sort(); set({ times }); };
  const addTime = () => {
    // الوقت المقترح: بعد آخر وقت بأربع ساعات، أو أول ساعة غير مستخدمة
    const used = new Set(r.times);
    const last = Number(r.times[r.times.length - 1].slice(0, 2));
    const h = [last + 4, 17, 13, 9, 20, 11, 8].find((x) => x <= 22 && !used.has(`${String(x).padStart(2, '0')}:00`));
    set({ times: [...r.times, `${String(h).padStart(2, '0')}:00`].sort() });
  };
  const toggleDay = (d) => {
    const days = r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d].sort();
    if (!days.length) { toast(t('اختر يومًا واحدًا على الأقل'), 'warn'); return; }
    set({ days });
  };
  // كل نوع: عنوان وشرح وزر تشغيل وإيقاف، وتحته خياره عند تشغيله
  const row = (title, sub, key, more) => html`<div class="nrow"><div class="row between gap8"><div class="grow"><div class="small bold">${title}</div><div class="tiny muted">${sub}</div></div><${Toggle} label=${title} on=${r[key]} onChange=${(v) => set({ [key]: v })} /></div>${r[key] && more ? html`<div class="nopt">${more}</div>` : ''}</div>`;
  const pick = (value, onChange, options, label) => html`<select class="select" aria-label=${label} value=${String(value)} onChange=${(e) => onChange(e.target.value)}>${options.map(([v, l]) => html`<option value=${String(v)}>${l}</option>`)}</select>`;
  const next = r.enabled ? upcomingReminders()[0] : null;
  const blocked = isNative && r.enabled && app.notif && app.notif !== 'granted';
  return html`<${Header} title=${t('الإشعارات')} />
    <div class="scroll"><div class="page">
      <div class="card">
        <div class="row between gap8"><div><div class="bold">${t('تشغيل الإشعارات')}</div><div class="tiny muted">${t('تعمل من داخل جوالك دون إنترنت ودون أي رسوم')}</div></div><${Toggle} label=${t('تشغيل الإشعارات')} on=${r.enabled} onChange=${(v) => set({ enabled: v })} /></div>
        ${blocked && html`<div class="note warn mt12"><${Icon} name="bell" size=${18} /><span class="grow">${t('الجوال لا يسمح لهذا التطبيق بإرسال الإشعارات.')}</span></div>
          <button class="btn primary block mt8" onClick=${allow}>${t('السماح بالإشعارات')}</button>`}
        ${r.enabled && !blocked && (next
          ? html`<div class="note info mt12"><${Icon} name="bell" size=${18} /><span class="grow"><b>${t('الإشعار القادم')}: <span dir="ltr" class="num">${whenText(next.at)}</span></b><br />${next.title}</span></div>`
          : html`<div class="hint mt12">${hasDemoData() ? t('لا تُرسل إشعارات عن البيانات التجريبية. تبدأ بعد حذفها وتسجيل بياناتك.') : t('لا يوجد ما يستدعي إشعارًا الآن.')}</div>`)}
      </div>
      ${r.enabled && html`<div class="card mt12">
        <div class="bold">${t('أوقات الإشعارات')}</div>
        <div class="tiny muted mb8">${t('تصلك تذكيرات السداد في كل وقت تحدده هنا. اضغط على الوقت لتغييره.')}</div>
        ${r.times.map((x, i) => html`<div class="row gap8 mt8" key=${x}><${TimeInput} value=${x} label=${t('وقت الإشعار')} onInput=${(v) => setTime(i, v)} />
          ${r.times.length > 1 && html`<button class="iconbtn soft" aria-label=${`${t('حذف')} ${x}`} onClick=${() => set({ times: r.times.filter((y) => y !== x) })}><${Icon} name="trash" size=${18} /></button>`}</div>`)}
        ${r.times.length < MAX_TIMES && html`<button class="btn outline block mt12" onClick=${addTime}><${Icon} name="plus" size=${18} />${t('إضافة وقت آخر')}</button>`}
        <div class="bold mt16">${t('أيام الإشعارات')}</div>
        <div class="tiny muted mb8">${t('أوقف أيام راحتك. ما يقع فيها يصلك قبلها أو بعدها ولا يضيع.')}</div>
        <div class="ndays">${WEEK.map((d) => html`<button class=${`chip ${r.days.includes(d) ? 'on' : ''}`} aria-pressed=${r.days.includes(d) ? 'true' : 'false'} aria-label=${weekdayName(d)} onClick=${() => toggleDay(d)}>${weekdayName(d, true)}</button>`)}</div>
      </div>
      <div class="card mt12">
        <div class="bold">${t('ديون العملاء والموردين')}</div>
        ${row(t('المتأخرون عن السداد'), t('بعد مرور موعد السداد'), 'lateOn', pick(r.late, (v) => set({ late: v }), [['once', t('مرة واحدة')], ['daily', t('كل يوم')], ['every3', t('كل 3 أيام')], ['weekly', t('كل أسبوع')]], t('المتأخرون عن السداد')))}
        ${row(t('قبل موعد السداد'), t('حتى تذكّر العميل مبكرًا'), 'beforeOn', pick(r.before, (v) => set({ before: Number(v) }), [...[1, 2, 3].map((n) => [n, t('قبل {n}', { n: daysText(n) })]), [7, t('قبل أسبوع')]], t('قبل موعد السداد')))}
        ${row(t('في يوم السداد'), t('من يستحق عليه السداد اليوم'), 'due')}
        ${row(t('ديون بلا موعد'), t('عميل عليه دين ولم تُسجَّل له أي حركة'), 'idleOn', pick(r.idle, (v) => set({ idle: Number(v) }), [15, 30, 60, 90].map((n) => [n, t('كل {n}', { n: daysText(n) })]), t('ديون بلا موعد')))}
        ${row(t('ما عليك للموردين'), t('ذكّرني أيضًا بمواعيد الدفع التي عليّ'), 'suppliers')}
      </div>
      <div class="card mt12">
        <div class="bold">${t('تذكيرات أخرى')}</div>
        ${row(t('الحركات المتكررة'), t('التي اخترت لها «تذكير فقط»'), 'recurring')}
        ${row(t('كشف المصاريف آخر الشهر'), t('آخر يوم من كل شهر، لترسله للأشخاص بلمسة'), 'month', html`<${TimeInput} value=${r.monthTime} label=${t('كشف المصاريف آخر الشهر')} onInput=${(v) => set({ monthTime: v })} />`)}
        ${row(t('ملخص أسبوعي'), t('مجموع ما عليهم وما لهم والمتأخر'), 'weekly', pick(r.weeklyDay, (v) => set({ weeklyDay: Number(v) }), WEEK.map((d) => [d, weekdayName(d)]), t('يوم الملخص')))}
        ${row(t('تسجيل حركات اليوم'), t('مساءً، فقط إذا لم تسجّل أي حركة في اليوم'), 'daily', html`<${TimeInput} value=${r.dailyTime} label=${t('تسجيل حركات اليوم')} onInput=${(v) => set({ dailyTime: v })} />`)}
        ${row(t('النسخ الاحتياطي'), t('بعد 14 يومًا دون نسخة خارج الجوال'), 'backup')}
      </div>
      <div class="card mt12">
        <div class="row between gap8"><div><div class="small bold">${t('إخفاء الأسماء والمبالغ في الإشعار')}</div><div class="tiny muted">${t('للخصوصية على شاشة القفل')}</div></div><${Toggle} label=${t('إخفاء الأسماء والمبالغ في الإشعار')} on=${r.hideDetails} onChange=${(v) => set({ hideDetails: v })} /></div>
      </div>
      ${isNative && html`<button class="btn outline block mt12" disabled=${testing} onClick=${test}><${Icon} name="bell" size=${18} />${t('أرسل إشعار تجربة الآن')}</button>`}`}
      <div class="hint mt12">${t('قد يؤخّر الجوال الإشعار قليلًا لتوفير البطارية.')} ${t('لا يرسل التطبيق أي رسالة واتساب تلقائيًا. التذكير يصلك أنت، ثم ترسل للشخص بعد مراجعة النص.')}</div>
    </div></div>`;
}

// ---------- نصوص واتساب ----------
export function WaTemplatesScreen() {
  const st = settings();
  const [tpl, setTpl] = useState({ statement: t(st.waTemplates.statement), reminder: t(st.waTemplates.reminder), balance: t(st.waTemplates.balance) });
  const save = async () => { try { await saveSettings({ waTemplates: tpl }); toast(t('تم الحفظ')); } catch (e) { toastError(e); } };
  const reset = () => setTpl(DEFAULTS_TPL());
  return html`<${Header} title=${t('رسائل واتساب')} />
    <div class="scroll"><div class="page">
      <div class="note info"><${Icon} name="info" size=${18} /><span class="grow">${t('الكلمات بين القوسين تُستبدل تلقائيًا')}: [الاسم] [اسم المحل] [الفترة] [التاريخ] [المبلغ والعملة] [الرصيد]</span></div>
      <${Field} label=${t('رسالة إرسال الكشف')}><textarea class="textarea" value=${tpl.statement} onInput=${(e) => setTpl({ ...tpl, statement: e.target.value })}></textarea></${Field}>
      <${Field} label=${t('رسالة تذكير بدين مستحق')}><textarea class="textarea" value=${tpl.reminder} onInput=${(e) => setTpl({ ...tpl, reminder: e.target.value })}></textarea></${Field}>
      <${Field} label=${t('رسالة الرصيد')}><textarea class="textarea" value=${tpl.balance} onInput=${(e) => setTpl({ ...tpl, balance: e.target.value })}></textarea></${Field}>
      <div class="btnrow mt16"><button class="btn primary" onClick=${save}>${t('حفظ')}</button><button class="btn outline" onClick=${reset}>${t('النصوص الأصلية')}</button></div>
    </div></div>`;
}

function DEFAULTS_TPL() {
  const d = DEFAULT_SETTINGS.waTemplates;
  return { statement: t(d.statement), reminder: t(d.reminder), balance: t(d.balance) };
}

// ---------- التصنيفات ----------
export function CategoriesScreen() {
  useStore();
  const list = categoriesList(true);
  const ready = missingCats();
  const add = async () => { const n = await promptDialog({ title: t('تصنيف جديد'), placeholder: t('مثال: الإنترنت') }); if (n) saveCategory({ name: n }).catch(toastError); };
  return html`<${Header} title=${t('تصنيفات المصاريف')} actions=${html`<button class="iconbtn soft" onClick=${add}><${Icon} name="plus" /></button>`} />
    <div class="scroll"><div class="page">
      <div class="list">${list.map((c) => html`<button class="item" onClick=${async () => {
        const v = await actionSheet(catName(c), [{ value: 'rename', label: t('إعادة تسمية'), icon: 'edit' }, { value: 'arch', label: c.archived ? t('إظهار') : t('إخفاء'), icon: 'archive' }]);
        if (v === 'rename') { const n = await promptDialog({ title: t('اسم التصنيف'), value: catName(c) }); if (n) saveCategory({ id: c.id, name: n }).catch(toastError); }
        if (v === 'arch') archiveCategory(c.id, !c.archived).catch(toastError);
      }}><span class="tico exp" style=${`--tc:${catColor(c)}`}><${Icon} name=${catIcon(c.icon)} size=${18} /></span><div class="grow t1">${catName(c)}</div>${c.archived && html`<span class="badge gray">${t('مخفي')}</span>`}</button>`)}</div>
      ${ready.length > 0 && html`<div class="flabel mt16 mb8">${t('تصنيفات جاهزة: اضغط لإضافتها')}</div>
        <div class="row wrap gap6">${ready.map((r) => html`<button class="chip dashed" onClick=${() => addReadyCat(r).catch(toastError)}><${Icon} name=${catIcon(r.icon)} size=${16} />${t(r.name)}</button>`)}</div>`}
    </div></div>`;
}
