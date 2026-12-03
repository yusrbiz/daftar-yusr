// تطبيق المظهر (نهاري / ليلي / تلقائي) وحجم الخط واللغة
import { settings } from '../data/store.js';
import { setLang } from './i18n.js';
import { setBarsStyle } from '../platform/native.js';

let mq = null;
export function applyAppearance() {
  const st = settings();
  setLang(st.lang);
  if (!mq && window.matchMedia) {
    mq = window.matchMedia('(prefers-color-scheme: dark)');
    const f = () => { if (settings().theme === 'auto') applyAppearance(); };
    if (mq.addEventListener) mq.addEventListener('change', f); else if (mq.addListener) mq.addListener(f);
  }
  const dark = st.theme === 'dark' || (st.theme === 'auto' && !!mq?.matches);
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.setProperty('--fs', `${16 * (st.fontScale || 1)}px`);
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', dark ? '#0D1116' : '#F3F5F8');
  setBarsStyle(dark);
}
