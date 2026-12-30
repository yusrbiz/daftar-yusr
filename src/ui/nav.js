// التنقل بين الشاشات، والنوافذ المنبثقة، والتنبيهات القصيرة
import { html, useState, useEffect, useRef } from './h.js';
import { Icon } from './icons.js';
import { t } from './i18n.js';

let keySeq = 0;
export const navState = { tab: 'customers', stack: [], overlays: [], toast: null, busy: null };
const subs = new Set();
export function onNav(fn) { subs.add(fn); return () => subs.delete(fn); }
function notify() { for (const f of subs) f(); }

export function go(name, props = {}) {
  navState.stack = [...navState.stack, { name, props, key: ++keySeq }];
  notify();
}
export function replaceTop(name, props = {}) {
  const s = [...navState.stack];
  s.pop();
  s.push({ name, props, key: ++keySeq });
  navState.stack = s;
  notify();
}
export function back() {
  if (navState.stack.length) {
    navState.stack = navState.stack.slice(0, -1);
    notify();
    return true;
  }
  return false;
}
export function backTo(n) {
  navState.stack = navState.stack.slice(0, Math.max(0, navState.stack.length - n));
  notify();
}
export function setTab(tab) {
  navState.tab = tab;
  navState.stack = [];
  notify();
}
export function resetNav() {
  navState.stack = [];
  navState.overlays = [];
  navState.tab = 'customers';
  notify();
}

// ---------- النوافذ ----------
/** فتح نافذة: comp يستقبل {close, ...props}. تعيد Promise بنتيجة الإغلاق */
export function openSheet(comp, props = {}, opts = {}) {
  return new Promise((resolve) => {
    const id = ++keySeq;
    const entry = { id, comp, props, opts, resolve };
    navState.overlays = [...navState.overlays, entry];
    notify();
  });
}
export function closeOverlay(id, result) {
  const e = navState.overlays.find((o) => o.id === id);
  navState.overlays = navState.overlays.filter((o) => o.id !== id);
  notify();
  if (e) e.resolve(result);
}
export function closeTopOverlay() {
  const top = navState.overlays[navState.overlays.length - 1];
  if (!top) return false;
  if (top.opts.locked) return true;
  closeOverlay(top.id, undefined);
  return true;
}

export function toast(msg, kind = 'ok', ms = 2600, action = null) {
  navState.toast = { msg, kind, id: ++keySeq, action };
  notify();
  const id = navState.toast.id;
  setTimeout(() => { if (navState.toast && navState.toast.id === id) { navState.toast = null; notify(); } }, ms);
}

const a11yLabel = (a) => a.label;

export function toastError(e) {
  // إلغاء المستخدم لنافذة المشاركة أو الحفظ ليس خطأ يُعرض له
  if (e && typeof e === 'object' && (e.code === 'CANCELED' || /^(share|user) cancel/i.test(e.message || ''))) return;
  const msg = typeof e === 'string' ? e : e?.message || 'حدث خطأ غير متوقع';
  const params = typeof e === 'object' && e ? e.params : undefined;
  toast(t(msg, params), 'err', 4200);
}

/** نافذة انتظار تمنع الضغط المتكرر؛ fn تستقبل setProgress */
export async function withBusy(label, fn) {
  navState.busy = { label, progress: null };
  notify();
  try {
    return await fn((p, l) => { navState.busy = { label: l || navState.busy?.label || label, progress: p }; notify(); });
  } finally {
    navState.busy = null;
    notify();
  }
}

// ---------- نوافذ جاهزة ----------
function ConfirmDialog({ close, title, message, ok, cancel, danger }) {
  return html`<div class="dialog" role="dialog">
    <h3>${title}</h3>
    ${message && html`<p>${message}</p>`}
    <div class="btnrow">
      ${cancel !== null && html`<button class="btn" onClick=${() => close(false)}>${cancel || t('إلغاء')}</button>`}
      <button class=${`btn ${danger ? 'danger' : 'primary'}`} onClick=${() => close(true)}>${ok || t('موافق')}</button>
    </div>
  </div>`;
}

export function confirmDialog(o) {
  return openSheet(ConfirmDialog, o, { dialog: true }).then((r) => !!r);
}

function PromptDialog({ close, title, message, placeholder, ok, required = true, value = '', multiline, secret, numeric }) {
  const [v, setV] = useState(value);
  const ref = useRef();
  useEffect(() => { setTimeout(() => ref.current && ref.current.focus(), 80); }, []);
  const submit = () => { if (required && !v.trim()) return; close(v.trim()); };
  return html`<div class="dialog" role="dialog">
    <h3>${title}</h3>
    ${message && html`<p>${message}</p>`}
    ${multiline
      ? html`<textarea ref=${ref} class="textarea" placeholder=${placeholder || ''} value=${v} onInput=${(e) => setV(e.target.value)}></textarea>`
      : html`<input ref=${ref} class=${`input ${secret || numeric ? 'ltr' : ''}`} type=${secret ? 'password' : 'text'} inputmode=${numeric ? 'numeric' : 'text'} autocomplete="off" placeholder=${placeholder || ''} value=${v} onInput=${(e) => setV(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && submit()} />`}
    <div class="btnrow mt16">
      <button class="btn" onClick=${() => close(null)}>${t('إلغاء')}</button>
      <button class="btn primary" disabled=${required && !v.trim()} onClick=${submit}>${ok || t('موافق')}</button>
    </div>
  </div>`;
}

export function promptDialog(o) {
  return openSheet(PromptDialog, o, { dialog: true }).then((r) => (r == null ? null : r));
}

/** قائمة خيارات سريعة من الأسفل */
function ActionsSheet({ close, title, items }) {
  return html`<div class="sh-body" style="padding-top:8px">
    ${title && html`<div class="bold mb8" style="padding:0 2px">${title}</div>`}
    <div class="list" style="box-shadow:none;border:1px solid var(--line)">
      ${items.filter(Boolean).map((it) => html`<button class=${`menu-item ${it.danger ? 'danger' : ''}`} onClick=${() => close(it.value)}>
        <span class="mi"><${Icon} name=${it.icon || 'chevL'} size=${18} /></span>
        <span class="grow"><div class="mt">${it.label}</div>${it.sub && html`<div class="ms">${it.sub}</div>`}</span>
      </button>`)}
    </div>
  </div>`;
}

export function actionSheet(title, items) {
  return openSheet(ActionsSheet, { title, items });
}

// ---------- طبقة العرض ----------
export function Overlays() {
  const [, force] = useState(0);
  useEffect(() => onNav(() => force((x) => x + 1)), []);
  return html`
    ${navState.overlays.map((o, i) => {
      const C = o.comp;
      const close = (r) => closeOverlay(o.id, r);
      const onBackdrop = () => { if (!o.opts.locked) close(undefined); };
      if (o.opts.dialog) {
        return html`<div class="overlay" key=${o.id} style=${`z-index:${50 + i}`}><div class="backdrop" onClick=${onBackdrop}></div><${C} close=${close} ...${o.props} /></div>`;
      }
      if (o.opts.bare) {
        return html`<div class="overlay" key=${o.id} style=${`z-index:${50 + i}`}><${C} close=${close} ...${o.props} /></div>`;
      }
      return html`<div class="overlay" key=${o.id} style=${`z-index:${50 + i}`}>
        <div class="backdrop" onClick=${onBackdrop}></div>
        <div class=${`sheet ${o.opts.full ? 'full' : ''}`}>
          ${!o.opts.full && html`<div class="grab"></div>`}
          <${C} close=${close} ...${o.props} />
        </div>
      </div>`;
    })}
    ${navState.busy && html`<div class="busy"><div class="box"><div class="spinner"></div><div class="bold center">${navState.busy.label}</div>
      ${navState.busy.progress != null && html`<div class="progress"><div style=${`width:${Math.round(navState.busy.progress * 100)}%`}></div></div>`}</div></div>`}
    ${navState.toast && html`<div class=${`toast ${navState.toast.kind}`} key=${navState.toast.id}><${Icon} name=${navState.toast.kind === 'ok' ? 'ok' : 'alert'} size=${20} /><span class="grow">${navState.toast.msg}</span>${navState.toast.action && html`<button class="toast-act" onClick=${() => { const a = navState.toast.action; navState.toast = null; notify(); a.run(); }}>${a11yLabel(navState.toast.action)}</button>`}</div>`}
  `;
}

/** رأس نافذة منبثقة */
export function SheetHead({ title, close, children }) {
  return html`<div class="sh-head"><h3>${title}</h3>${children}<button class="iconbtn" aria-label=${t('إغلاق')} onClick=${() => close()}><${Icon} name="x" /></button></div>`;
}
