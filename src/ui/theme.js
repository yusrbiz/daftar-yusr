// تطبيق المظهر (نهاري / ليلي / تلقائي) وحجم الخط واللغة
import { settings } from '../data/store.js';
import { setLang } from './i18n.js';
import { setBarsStyle } from '../platform/native.js';

// الوضع التلقائي يتبع الساعة: ليلي من 6 مساءً حتى 6 صباحًا، ونهاري بقية اليوم، ويتبدّل وحده
export const NIGHT_FROM = 18;
export const NIGHT_TO = 6;
export function isNightNow(d = new Date()) { const h = d.getHours(); return h >= NIGHT_FROM || h < NIGHT_TO; }
let timer = null;
function watchClock() {
  if (timer) return;
  const f = () => { if (settings().theme === 'auto' && document.documentElement.classList.contains('dark') !== isNightNow()) applyAppearance(); };
  timer = setInterval(f, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) f(); });
}

export function applyAppearance() {
  const st = settings();
  setLang(st.lang);
  watchClock();
  const dark = st.theme === 'dark' || (st.theme === 'auto' && isNightNow());
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  try { localStorage.setItem('daftar.dark', dark ? '1' : '0'); } catch (_) { /* لون شاشة البداية فقط */ }
  root.style.setProperty('--fs', `${16 * (st.fontScale || 1)}px`);
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', dark ? '#0D1116' : '#F3F5F8');
  setBarsStyle(dark);
}
