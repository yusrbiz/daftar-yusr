// الحركات: عدّ الأرقام، حلقة التقدم، شريط التقدم، والانتقال بين الشهور. تتوقف كلها إذا أوقف المستخدم الحركات في جواله
import { html, useState, useEffect, useRef } from './h.js';
import { fmt } from '../core/money.js';

export const calm = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return true; } };

/** مبلغ يعدّ من قيمته السابقة إلى الجديدة */
export function Count({ v, format = fmt, ms = 650 }) {
  const [cur, setCur] = useState(() => (calm() ? v : 0));
  const now = useRef(calm() ? v : 0);
  useEffect(() => {
    const from = now.current;
    if (from === v) return undefined;
    if (calm() || document.hidden) { now.current = v; setCur(v); return undefined; }
    const t0 = performance.now();
    let id = 0;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / ms);
      const e = 1 - (1 - p) ** 4;
      now.current = p === 1 ? v : Math.round((from + (v - from) * e) / 100) * 100;
      setCur(now.current);
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    // احتياط: إن أوقف الجوال الرسم تظهر القيمة النهائية على أي حال
    const safe = setTimeout(() => { now.current = v; setCur(v); }, ms + 400);
    return () => { cancelAnimationFrame(id); clearTimeout(safe); };
  }, [v]);
  return html`<span class="num" aria-label=${format(v)}>${format(cur)}</span>`;
}

/** قيمة تبدأ من الصفر ثم تصل إلى هدفها، ليتحرك الشريط عند ظهوره */
function useGrow(target) {
  const [x, setX] = useState(() => (calm() ? target : 0));
  useEffect(() => { if (calm()) { setX(target); return undefined; } const id = setTimeout(() => setX(target), 40); return () => clearTimeout(id); }, [target]);
  return x;
}

export function Ring({ pct, size = 86, label }) {
  const x = useGrow(Math.max(0, Math.min(100, pct)));
  return html`<div class=${`ring ${pct >= 100 ? 'full' : ''}`} style=${`width:${size}px;height:${size}px`} role="img" aria-label=${`${label} ${pct}%`}>
    <svg viewBox="0 0 100 100"><defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#B8FFD9" /><stop offset="1" stop-color="#FFE08A" /></linearGradient></defs>
      <circle cx="50" cy="50" r="42" class="rt" /><circle cx="50" cy="50" r="42" class="rv" pathLength="100" stroke-dasharray=${`${x} 100`} style=${x < 1 ? 'opacity:0' : ''} /></svg>
    <div class="rin"><b class="num">${pct}%</b><span>${label}</span></div></div>`;
}

/** شريط تقدم: يتدرج لونه من البرتقالي إلى الأخضر مع اقتراب السداد */
export function Bar({ pct, delay = 0, label }) {
  const x = useGrow(Math.max(0, Math.min(100, pct)));
  const cls = pct >= 100 ? 'done' : pct >= 50 ? 'mid' : 'low';
  return html`<div class=${`pbar ${cls}`} role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${Math.min(100, pct)} aria-label=${label || ''}><i style=${`width:${x}%;transition-delay:${delay}ms`}></i></div>`;
}

/** تبديل المحتوى بانزلاق ناعم (View Transitions)، وبلا حركة في الجوالات الأقدم */
export function slideTo(dir, update) {
  if (calm() || !document.startViewTransition) { update(); return; }
  const root = document.documentElement;
  root.dataset.slide = dir;
  const vt = document.startViewTransition(async () => { update(); await new Promise((r) => { setTimeout(r, 16); }); });
  vt.finished.catch(() => {}).then(() => { delete root.dataset.slide; });
}

/** سحب أفقي بالإصبع: onSwipe(+1) لليسار، (-1) لليمين. الحواف متروكة لإيماءة الرجوع في الجوال */
export function useSwipe(onSwipe) {
  const s = useRef(null);
  return {
    onTouchStart: (e) => { const t = e.touches[0]; s.current = e.touches.length === 1 && t.clientX > 28 && t.clientX < window.innerWidth - 28 ? { x: t.clientX, y: t.clientY, at: Date.now() } : null; },
    onTouchEnd: (e) => {
      const a = s.current; s.current = null;
      if (!a) return;
      const t = e.changedTouches[0]; const dx = t.clientX - a.x; const dy = t.clientY - a.y;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2.2 && Date.now() - a.at < 700) onSwipe(dx < 0 ? 1 : -1);
    },
  };
}
