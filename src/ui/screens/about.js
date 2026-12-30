// عن التطبيق، التحديثات من Google Play، تواصل معنا، سياسة الخصوصية
import { html, useState } from '../h.js';
import { Icon } from '../icons.js';
import { t, lang } from '../i18n.js';
import { business, kv, setKV } from '../../data/store.js';
import { Header, Field, MenuItem, Seg } from '../components.js';
import { go, toast, toastError, openSheet, SheetHead, navState } from '../nav.js';
import { APP, setApp, useApp } from '../appstate.js';
import { checkStoreUpdate, startStoreUpdate, completeStoreUpdate, openStorePage, openRatePage, shareFiles, openWhatsAppText, isNative, platform, iosStoreInfo } from '../../platform/native.js';

const STORE = platform === 'ios' ? 'App Store' : 'Google Play';
import { CHANGELOG } from '../changelog.js';

export const CONTACT = {
  developer: 'YASER IBRAHEM',
  web: 'yaserh.com',
  email: 'info@yaserh.com',
  whatsapp: '966573175332',
  playUrl: 'https://play.google.com/store/apps/details?id=com.yaserh.daftar',
  appStoreUrl: 'https://apps.apple.com/app/id6849979807',
};

// ---------- التحديثات ----------
export async function checkUpdates({ silent = true } = {}) {
  const r = await checkStoreUpdate();
  setApp({ update: r });
  if (!silent) {
    if (r.available) toast(t('يتوفر إصدار جديد'));
    else if (r.error && isNative) toast(t('تعذر الاتصال بمتجر {store}. تأكد من الإنترنت، أو أن التطبيق مثبت من المتجر.', { store: STORE }), 'err', 4500);
    else toast(t('لديك أحدث إصدار'));
  }
  return r;
}

// فحص تلقائي عند فتح التطبيق وعند الرجوع إليه (كل 3 ساعات على الأكثر)،
// ونافذة تنبيه بالإصدار الجديد تظهر مرة لكل إصدار وتتكرر بعد 3 أيام إن لم يُحدَّث
const CHECK_EVERY = 3 * 3600e3;
const REMIND_EVERY = 3 * 864e5;
let lastAutoCheck = 0;
export async function autoCheckUpdates() {
  if (!isNative || Date.now() - lastAutoCheck < CHECK_EVERY) return;
  lastAutoCheck = Date.now();
  const r = await checkUpdates({ silent: true });
  if (!r?.available || r.downloaded) return;
  const key = String(r.version || 'new');
  const seen = kv('updatePrompt') || {};
  if (seen.v === key && Date.now() - (seen.at || 0) < REMIND_EVERY) return;
  if (navState.overlays.length) return; // لا تقاطع نموذجًا مفتوحًا؛ يبقى الشريط في الرئيسية
  setKV('updatePrompt', { v: key, at: Date.now() }).catch(() => {});
  openSheet(UpdateSheet, { v: r.version }, {});
}

function UpdateSheet({ close, v }) {
  return html`<${SheetHead} title=${t('يتوفر تحديث جديد')} close=${() => close()} />
    <div class="sh-body">
      <div class="center"><span class="updico"><${Icon} name="download" size=${34} /></span></div>
      <p class="center mt12" style="line-height:1.9;margin-bottom:0">${v ? t('الإصدار {v} متاح الآن على متجر {store}.', { v, store: STORE }) : t('إصدار جديد متاح الآن على متجر {store}.', { store: STORE })}</p>
      <p class="center small muted" style="line-height:1.9">${t('حدّث التطبيق لتحصل على آخر الميزات والإصلاحات، وتبقى بياناتك كما هي.')}</p>
    </div>
    <div class="sh-foot">
      <button class="btn primary block" onClick=${() => { close(); startUpdateFlow(); }}><${Icon} name="download" size=${20} />${t('تحديث الآن')}</button>
      <button class="btn ghost block mt8" onClick=${() => close()}>${t('لاحقًا')}</button>
    </div>`;
}

export async function startUpdateFlow() {
  try {
    const u = APP.update;
    if (u?.downloaded) { await completeStoreUpdate(); return; }
    if (!u?.available) { await openStorePage(); return; }
    toast(t('يجري تنزيل التحديث في الخلفية، يمكنك متابعة العمل'));
    await startStoreUpdate(u, () => setApp({ update: { ...u, downloaded: true } }));
  } catch (e) {
    toastError(e);
    openStorePage();
  }
}

export function AboutScreen() {
  const app = useApp();
  const [checking, setChecking] = useState(false);
  // النسخ إلى Google Drive متاح في أندرويد فقط، فلا يُذكر في «ما الجديد» على الآيفون
  const notes = (CHANGELOG[app.info.version] || CHANGELOG[Object.keys(CHANGELOG)[0]]).filter((n) => platform !== 'ios' || !n.includes('Google Drive'));
  return html`<${Header} title=${t('التحديثات وعن التطبيق')} />
    <div class="scroll"><div class="page">
      <div class="card center">
        <div class="lock-logo-inline"><img src="./icon.png" alt="" style="width:76px;height:76px;border-radius:22px" /></div>
        <div class="xbold mt8" style="font-size:1.2rem">${t('دفتر الديون والمصاريف YUSR')}</div>
        <div class="muted small">${t('الإصدار')} <span class="num">${app.info.version}</span> (${app.info.build})</div>
        <div class="tiny muted mt8">${t('مجاني بالكامل · يعمل على جوالك فقط دون إنترنت')}</div>
      </div>
      <div class="card mt12">
        ${app.update?.available || app.update?.downloaded
          ? html`<div class="note info"><${Icon} name="sparkles" size=${18} /><span class="grow">${app.update.downloaded ? t('تم تنزيل التحديث. أعد التشغيل لتطبيقه.') : t('يتوفر إصدار جديد {v} على {store}', { v: app.update.version || '', store: STORE })}</span></div>
             <button class="btn primary block mt12" onClick=${startUpdateFlow}><${Icon} name="download" size=${20} />${app.update.downloaded ? t('إعادة التشغيل والتحديث') : t('تحديث الآن')}</button>`
          : html`<button class="btn outline block" disabled=${checking} onClick=${async () => { setChecking(true); await checkUpdates({ silent: false }); setChecking(false); }}><${Icon} name="refresh" size=${20} />${checking ? t('جارٍ التحقق…') : t('التحقق من وجود تحديث')}</button>`}
        <div class="hint mt8">${t('التحديثات تصل من متجر {store}، ويخبرك التطبيق عند توفر إصدار جديد. بياناتك تبقى كما هي بعد التحديث.', { store: STORE })}</div>
      </div>
      ${notes && html`<div class="sec-title"><h2>${t('ما الجديد')}</h2></div><div class="card"><ul style="margin:0;padding-inline-start:20px;line-height:1.9">${notes.map((n) => html`<li>${t(n)}</li>`)}</ul></div>`}
      <div class="list mt16">
        <${MenuItem} icon="msg" title=${t('تواصل معنا')} onClick=${() => go('contact')} />
        <${MenuItem} icon="shield" title=${t('سياسة الخصوصية')} onClick=${() => go('privacy')} />
        <${MenuItem} icon="share" title=${t('مشاركة التطبيق')} sub=${t('أرسل رابط التطبيق لأصدقائك من التجار')} onClick=${shareApp} />
        <${RateItem} />
      </div>
      <div class="center tiny muted mt16">${t('تطوير')} ${CONTACT.developer}</div>
    </div></div>`;
}

/** زر التقييم: يفتح صفحة التطبيق في متجر الجوال نفسه */
export function RateItem() {
  return html`<button class="menu-item rate" onClick=${() => openRatePage().catch(toastError)}>
    <span class="mi"><${Icon} name="star" size=${19} /></span>
    <span class="grow"><div class="mt">${t('قيّم التطبيق على {store}', { store: STORE })}</div><div class="ms">${t('رأيك يساعد غيرك على الوصول إليه')}</div></span><span class="stars" aria-hidden="true">★★★★★</span></button>`;
}

export async function shareApp() {
  const ios = platform === 'ios' ? await iosStoreInfo() : null;
  const link = platform === 'ios' ? (ios?.url || CONTACT.appStoreUrl || 'https://' + CONTACT.web) : CONTACT.playUrl;
  const text = `${t('دفتر الديون والمصاريف YUSR — تطبيق مجاني لتسجيل ما لك وما عليك بالعملات التي تختارها، يعمل دون إنترنت.')}\n${link}`;
  try {
    if (isNative) { const { Share } = await import('@capacitor/share'); await Share.share({ text, title: t('دفتر الديون والمصاريف YUSR'), dialogTitle: t('مشاركة التطبيق') }); }
    else if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast(t('نُسخ الرابط')); }
  } catch (_) { /* أُلغي */ }
}

// ---------- تواصل معنا ----------
export function ContactScreen() {
  const app = useApp();
  const [subject, setSubject] = useState('inquiry');
  const [msg, setMsg] = useState('');
  const SUBJ = { inquiry: t('استفسار'), problem: t('مشكلة تقنية'), idea: t('اقتراح ميزة') };
  const body = () => `${t('الموضوع')}: ${SUBJ[subject]}\n\n${msg}\n\n— ${business()?.name || ''} | ${t('دفتر الديون والمصاريف YUSR')} ${app.info.version} (${app.info.build})`;
  const sendWa = () => { if (!msg.trim()) return toast(t('اكتب رسالتك'), 'err'); openWhatsAppText(CONTACT.whatsapp, body()); };
  const sendMail = () => { if (!msg.trim()) return toast(t('اكتب رسالتك'), 'err'); window.open(`mailto:${CONTACT.email}?subject=${encodeURIComponent(`${t('دفتر الديون والمصاريف YUSR')} — ${SUBJ[subject]}`)}&body=${encodeURIComponent(body())}`, '_system'); };
  return html`<${Header} title=${t('تواصل معنا')} />
    <div class="scroll"><div class="page">
      <div class="card">
        <div class="row"><span class="tico received"><${Icon} name="msg" size=${20} /></span><div class="grow small">${t('يسعدنا سماع استفسارك أو اقتراحك أو أي مشكلة تواجهك. اكتب رسالتك وأرسلها عبر واتساب أو البريد.')}</div></div>
        <${Field} label=${t('الموضوع')}><${Seg} small value=${subject} onChange=${setSubject} options=${Object.entries(SUBJ).map(([v, l]) => ({ v, l }))} /></${Field}>
        <${Field} label=${t('رسالتك')}><textarea class="textarea" style="min-height:120px" placeholder=${t('اكتب التفاصيل هنا…')} value=${msg} onInput=${(e) => setMsg(e.target.value)}></textarea></${Field}>
        <div class="btnrow mt12"><button class="btn wa" onClick=${sendWa}><${Icon} name="whatsapp" size=${20} />${t('واتساب')}</button><button class="btn outline" onClick=${sendMail}><${Icon} name="file" size=${20} />${t('البريد')}</button></div>
      </div>
      <div class="card mt12" style="padding:4px 16px">
        <div class="kv"><span class="k">${t('تطوير')}</span><span class="v">${CONTACT.developer}</span></div>
        <div class="kv"><span class="k">${t('الموقع')}</span><a class="v num" href=${`https://${CONTACT.web}`} target="_blank">${CONTACT.web}</a></div>
        <div class="kv"><span class="k">${t('البريد')}</span><a class="v num" href=${`mailto:${CONTACT.email}`}>${CONTACT.email}</a></div>
        <div class="kv"><span class="k">${t('واتساب')}</span><span class="v num">+${CONTACT.whatsapp}</span></div>
        <div class="kv"><span class="k">${t('رقم الإصدار')}</span><span class="v num">${app.info.version} (${app.info.build})</span></div>
      </div>
      <div class="list mt12">
        <${MenuItem} icon="shield" title=${t('سياسة الخصوصية')} onClick=${() => go('privacy')} />
        <${MenuItem} icon="share" title=${t('مشاركة التطبيق')} onClick=${shareApp} />
      </div>
    </div></div>`;
}

// ---------- سياسة الخصوصية ----------
export const PRIVACY = [
  ['مقدمة', 'توضح هذه السياسة كيف يتعامل تطبيق «دفتر الديون والمصاريف YUSR» مع بياناتك. التطبيق مجاني، وباستخدامك له فإنك توافق على ما ورد فيها.'],
  ['أين تُحفظ بياناتك', 'تُحفظ كل بياناتك (الأشخاص، الحركات، المصاريف، المرفقات، الكشوف والإعدادات) على جوالك فقط. لا يحتاج التطبيق إلى حساب أو تسجيل دخول، ولا نملك خوادم تخزّن بياناتك، ولا نستطيع الاطلاع عليها.'],
  ['الاتصال بالإنترنت', 'يعمل التطبيق كاملًا دون إنترنت. يُستخدم الاتصال فقط عندما تطلبه أنت: مشاركة كشف أو رسالة عبر واتساب، أو حفظ ملف في Google Drive، أو رفع نسخة احتياطية إلى حساب Google Drive الخاص بك إن فعّلت هذه الميزة، أو عرض الخريطة لتحديد عنوان عميل (تُحمَّل صورها من OpenStreetMap)، أو التحقق من التحديثات عبر المتجر (Google Play أو App Store).'],
  ['النسخ الاحتياطي', 'يحتفظ التطبيق بنسخة يومية على جوالك لآخر 30 يومًا. النسخة التي تصدّرها خارج الجوال تُحفظ في المكان الذي تختاره دون كلمة سر، فاحفظها في مكان لا يصل إليه غيرك. في أندرويد يمكنك اختياريًا ربط حساب Google الخاص بك ليرفع التطبيق كل يوم نسخة إلى مجلد التطبيق المخفي في Google Drive الخاص بك (صلاحية drive.appdata فقط)، فلا يصل التطبيق إلى ملفاتك الأخرى ولا يراها أحد غيرك، ولا يُرسَل شيء إلى خوادمنا. قد ينسخ نظام الجوال بيانات التطبيق إلى حسابك (Google في أندرويد أو iCloud في الآيفون) إذا كانت ميزة النسخ الاحتياطي في جوالك مفعّلة، وتخضع لسياسة خصوصية الشركة المعنية.'],
  ['أذونات الجهاز', 'الكاميرا: لتصوير السندات والمستندات وإرفاقها بالحركات. الإشعارات: لتذكيرك بالديون المستحقة. البصمة أو الوجه أو رمز قفل الجوال: لفتح التطبيق إن فعّلت القفل، ويتحقق منها نظام الجوال دون أن تصل إلى التطبيق. اختيار الملفات: لإرفاق المستندات وحفظ الكشوف والنسخ في المكان الذي تختاره. جهات الاتصال: لا يطلب التطبيق إذن قراءتها؛ عندما تختار شخصًا منها يصل إلى اسمه ورقمه فقط. الموقع: يُطلب فقط عندما تضغط «موقعي الحالي» لتحديد عنوان عميل أو مورد على الخريطة، ويُحفظ العنوان على جوالك فقط ولا يُرسل إلينا. لا يُستخدم أي إذن لغير ذلك.'],
  ['المشاركة مع أطراف أخرى', 'لا نبيع بياناتك ولا نشاركها مع أي جهة، ولا يحتوي التطبيق على إعلانات أو أدوات تتبع أو تحليلات. المشاركة تتم فقط بطلبك، مثل إرسال كشف حساب لعميل عبر واتساب.'],
  ['الأمان', 'قفل التطبيق يستخدم بصمة الجوال أو وجهك أو رمز قفل الشاشة، ويتحقق منها نظام الجوال، ولا يحفظ التطبيق أي رمز. احرص على قفل جوالك، وصدّر نسخة احتياطية خارج الجوال بانتظام.'],
  ['حذف البيانات', 'بياناتك ملكك. يمكنك حذفها كلها بحذف التطبيق أو مسح بياناته من إعدادات الجوال. احتفظ بنسخة مصدّرة قبل ذلك إن أردت استرجاعها لاحقًا.'],
  ['الأطفال', 'التطبيق موجّه لأصحاب المحلات والتجار، وليس للأطفال دون 18 عامًا.'],
  ['التعديلات', 'قد نحدّث هذه السياسة، ويظهر تاريخ آخر تحديث أعلاها. استمرارك في الاستخدام بعد التحديث يعني موافقتك عليه.'],
];

export function PrivacyScreen() {
  return html`<${Header} title=${t('سياسة الخصوصية')} />
    <div class="scroll"><div class="page">
      <div class="card" style="line-height:1.9">
        <div class="tiny muted">${t('آخر تحديث: نوفمبر 2026')}</div>
        ${PRIVACY.map(([h, p]) => html`<h3 style="font-size:1rem;margin:16px 0 4px;color:var(--primary)">${t(h)}</h3><p style="margin:0">${t(p)}</p>`)}
        <h3 style="font-size:1rem;margin:16px 0 4px;color:var(--primary)">${t('التواصل')}</h3>
        <p style="margin:0">${t('لأي سؤال عن الخصوصية')}: <a href=${`mailto:${CONTACT.email}`}>${CONTACT.email}</a> — <button class="link" style="color:var(--primary);font-weight:700" onClick=${() => go('contact')}>${t('تواصل معنا')}</button></p>
      </div>
      <div class="center small muted mt16">${CONTACT.web}</div>
    </div></div>`;
}
