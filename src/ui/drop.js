// قائمة منسدلة تفتح تحت الزر مباشرة، ويغلقها زر الرجوع أو اللمس خارجها
import { html, useLayoutEffect, useRef } from './h.js';
import { Icon } from './icons.js';
import { openSheet } from './nav.js';

/** options: [{ v, l, n?: رقم بارز, sub?: نص صغير في الطرف, icon?, color?, off? }] */
function DropPanel({ close, rect, options, value, fit }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const p = ref.current;
    if (!p) return;
    p.querySelector('.on')?.scrollIntoView({ block: 'center' });
    // القائمة أعرض من المكان المتبقي (جوال صغير): تُزاح حتى تبقى داخل الشاشة
    const w = p.offsetWidth;
    const l = p.offsetLeft;
    const fixed = Math.max(8, Math.min(l, window.innerWidth - w - 8));
    if (fixed !== l) { p.style.right = 'auto'; p.style.left = `${fixed}px`; }
  }, []);
  const vh = window.innerHeight;
  const rtl = document.documentElement.dir === 'rtl';
  const W = window.innerWidth;
  // تُحاذى مع بداية الزر، وإن ضاق المكان فمع نهايته حتى لا تخرج عن الشاشة
  const room = rtl ? rect.right : W - rect.left;
  const start = room >= 240 ? rtl : !rtl;
  const x = start ? `right:${Math.max(8, Math.round(W - rect.right))}px` : `left:${Math.max(8, Math.round(rect.left))}px`;
  // إن ضاق المكان تحت الزر تُفتح القائمة فوقه
  const below = vh - rect.bottom - 20;
  const up = below < 220 && rect.top > below;
  const y = up ? `bottom:${vh - rect.top + 6}px;max-height:${Math.round(rect.top - 24)}px` : `top:${rect.bottom + 6}px;max-height:${Math.round(below)}px`;
  return html`<div class="dropback" onClick=${() => close()}></div>
    <div class="droplist" role="listbox" ref=${ref} style=${`${y};${x};min-width:${fit ? Math.round(rect.right - rect.left) : 0}px`}>
      ${options.filter(Boolean).map((o) => html`<button role="option" key=${String(o.v)} aria-selected=${o.v === value ? 'true' : 'false'} class=${`${o.v === value ? 'on' : ''} ${o.act ? 'act' : ''}`} disabled=${o.off} onClick=${() => close(o.v)}>
        ${o.n !== undefined && html`<b class="num nn">${o.n}</b>`}${o.icon && html`<span class="dic" style=${o.color ? `color:${o.color}` : ''}><${Icon} name=${o.icon} size=${19} /></span>`}
        <span class="grow">${o.l || ''}</span>${o.sub && html`<span class="tiny num sub">${o.sub}</span>`}</button>`)}
    </div>`;
}

export async function openDrop(e, { options, value, fit }) {
  const r = e.currentTarget.getBoundingClientRect();
  return openSheet(DropPanel, { rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, options, value, fit }, { bare: true });
}

/** زر صغير بقيمته الحالية (السنة، رقم الشهر) */
export function Drop({ label, text, options, value, onChange }) {
  return html`<button class="dropbtn" aria-label=${`${label} ${text}`} aria-haspopup="listbox" onClick=${async (e) => { const v = await openDrop(e, { options, value }); if (v !== undefined) onChange(v); }}><span class="num">${text}</span><${Icon} name="chevD" size=${16} /></button>`;
}

/** حقل بعنوان وقيمة مختارة (التصنيف، من دفع) */
export function DropField({ label, options, value, onChange, small }) {
  const cur = options.find((o) => o && o.v === value) || options[0];
  return html`<button class=${`dropfield ${small ? 'sm' : ''}`} aria-label=${`${label || ''} ${cur.l}`.trim()} aria-haspopup="listbox" onClick=${async (e) => { const v = await openDrop(e, { options, value, fit: true }); if (v !== undefined) onChange(v); }}>
    ${cur.icon && html`<span class="dic" style=${cur.color ? `color:${cur.color}` : ''}><${Icon} name=${cur.icon} size=${20} /></span>`}
    <span class="grow">${label && html`<span class="tiny muted lb">${label}</span>`}<b class="wrapname">${cur.l}</b></span><${Icon} name="chevD" size=${17} class="faint" /></button>`;
}
