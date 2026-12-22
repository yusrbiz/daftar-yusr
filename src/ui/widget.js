// أداة الشاشة الرئيسية (أندرويد): يرسل التطبيق إليها مجموع «عليهم» و«لهم» كلما تغيّرت البيانات
import { S, subscribe, homeTotals, settings, hasLock, business, isOnboarded } from '../data/store.js';
import { updateHomeWidget, widgetSupported } from '../platform/native.js';
import { activeCurrencies, fmt } from '../core/money.js';
import { t, lang } from './i18n.js';
import { curShort } from './components.js';

let timer = null;
let last = '';

/** هل تظهر المبالغ في الأداة؟ تُخفى افتراضيًا إذا كان قفل التطبيق مفعّلًا، إلا إذا اختار المستخدم غير ذلك */
export function widgetShowsAmounts() {
  const w = settings().widget;
  return w && typeof w.showAmounts === 'boolean' ? w.showAmounts : !hasLock();
}

function payload() {
  const tot = homeTotals();
  const curs = activeCurrencies().slice(0, 2);
  const show = widgetShowsAmounts();
  const side = (m) => (show ? curs.map((c) => `${fmt(m[c] || 0)} ${curShort(c)}`).join('\n') : '•••••');
  return {
    title: business()?.name || t('دفتر الديون والمصاريف YUSR'),
    labelMe: t('عليهم'), labelOn: t('لهم'), add: t('تسجيل'),
    me: side(tot.me), on: side(tot.on), rtl: lang() === 'ar' || lang() === 'ur',
  };
}

async function push() {
  if (!widgetSupported || !S.loaded || !isOnboarded()) return;
  const p = payload();
  const k = JSON.stringify(p);
  if (k === last) return;
  last = k;
  await updateHomeWidget(p);
}

export function syncWidget() {
  if (!widgetSupported) return;
  clearTimeout(timer);
  timer = setTimeout(() => push().catch(() => {}), 2000);
}

export function initWidget() {
  if (!widgetSupported) return;
  subscribe(syncWidget);
  syncWidget();
}
