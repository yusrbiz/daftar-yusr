// الإشعارات المحلية: المتأخرون عن السداد، مواعيد السداد، الحركات المتكررة، الملخص والنسخ الاحتياطي
// تعمل من داخل الجوال دون خادم أو إنترنت. المواعيد في core/reminders.js والنصوص هنا
import { S, settings, homeTotals, business, kv, isOwner, recurringList, recurringValid, hasDemoData, monthNames, sharedMonth } from '../data/store.js';
import { scheduleNotifications, notifPermission, ensureNotifChannel, showNotification, isNative, platform } from '../platform/native.js';
import { dayKey, daysBetween, fmtDate } from '../core/util.js';
import { fmt } from '../core/money.js';
import { planReminders } from '../core/reminders.js';
import { isActive } from '../core/ledger.js';
import { t, lang } from './i18n.js';
import { curShort } from './components.js';
import { APP, setApp } from './appstate.js';
import { recTitle } from './screens/recurring.js';
import { monthTitle } from './screens/month.js';
import { monthKey } from '../core/shared.js';
import { daysText } from './screens/common.js';

function hashInt(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return Math.abs(h) % 2000000000;
}

let timer = null;
export function rescheduleReminders() {
  clearTimeout(timer);
  timer = setTimeout(() => run().catch((e) => console.warn('reminders', e)), 1500);
}

const money = (cents, cur) => `${fmt(cents)} ${curShort(cur)}`;
const sumText = (sums) => Object.entries(sums).filter(([, v]) => v).map(([c, v]) => money(v, c)).join(' + ');
const addTo = (o, c, v) => { o[c] = (o[c] || 0) + v; };

/** البيانات التي تُبنى منها الإشعارات */
function source() {
  const dues = [];
  const noDue = new Map();
  for (const o of homeTotals().open) {
    if (!(o.remaining > 0) || !o.contact || o.contact.archived) continue;
    let dated = 0;
    for (const x of o.installments || []) {
      if (!(x.remaining > 0) || !x.due) continue;
      dated += x.remaining;
      dues.push({ txId: o.t.id, contactId: o.contact.id, name: o.contact.name || '', dir: o.direction, currency: o.currency, i: x.i, n: o.installments.length, remaining: x.remaining, due: x.due });
    }
    if (!dated && o.direction === 'me') {
      const e = noDue.get(o.contact.id) || { contactId: o.contact.id, name: o.contact.name || '', sums: {}, base: '' };
      addTo(e.sums, o.currency, o.remaining);
      noDue.set(o.contact.id, e);
    }
  }
  if (noDue.size) {
    for (const x of S.txs.values()) {
      const e = noDue.get(x.contactId);
      if (!e || !isActive(x)) continue;
      const k = dayKey(new Date(x.occurredAt));
      if (k > e.base) e.base = k;
    }
  }
  return { dues, idle: [...noDue.values()].filter((e) => e.base) };
}

/** دمج دفعات الشخص الواحد: { name, sums, due (الأقدم), items } */
function byPerson(items) {
  const m = new Map();
  for (const x of items) {
    const p = m.get(x.contactId) || { contactId: x.contactId, name: x.name, sums: {}, due: x.due, items: [] };
    addTo(p.sums, x.currency, x.remaining);
    if (x.due < p.due) p.due = x.due;
    p.items.push(x);
    m.set(x.contactId, p);
  }
  return [...m.values()];
}

function listText(people, when) {
  const total = {};
  for (const p of people) for (const [c, v] of Object.entries(p.sums)) addTo(total, c, v);
  const sep = lang() === 'ar' || lang() === 'ur' ? '، ' : ', ';
  const names = people.slice(0, 3).map((p) => p.name).join(sep) + (people.length > 3 ? ` +${people.length - 3}` : '');
  const head = [when, sumText(total)].filter(Boolean).join(' · ');
  const lines = people.slice(0, 6).map((p) => `${p.name}: ${sumText(p.sums)}`);
  if (people.length > 6) lines.push(`+${people.length - 6}`);
  return { body: `${head} · ${names}`, largeBody: `${head}\n${lines.join('\n')}` };
}

/** نص الإشعار ووجهته عند الضغط عليه */
function render(e, r) {
  const hide = r.hideDetails;
  if (e.kind === 'late' || e.kind === 'due' || e.kind === 'before') {
    const mine = e.dir === 'me';
    const people = byPerson(e.items);
    const one = people.length === 1 ? people[0] : null;
    const extra = one ? (one.items.length === 1 ? { txId: one.items[0].txId } : { person: one.contactId }) : { route: 'overdue', soon: e.kind !== 'late' };
    const when = !e.days ? t('اليوم') : e.days === 1 ? t('غدًا') : t('بعد {n}', { n: daysText(e.days) });
    if (hide) {
      return { extra, title: t('تذكير بالديون'), body: e.kind === 'late' ? (mine ? t('لديك ديون متأخرة لم تُسدَّد') : t('عليك ديون تجاوزت موعدها')) : `${mine ? t('لديك مواعيد سداد') : t('لديك مواعيد دفع عليك')}: ${when}` };
    }
    if (one) {
      const single = one.items.length === 1 ? one.items[0] : null;
      const part = single && single.n > 1 ? ` · ${t('دفعة {i} من {n}', { i: single.i, n: single.n })}` : '';
      const sum = `${mine ? t('مستحق عليه') : t('مستحق له')} ${sumText(one.sums)}${part}`;
      if (e.kind === 'late') return { extra, title: mine ? t('متأخر عن السداد: {name}', { name: one.name }) : t('دين عليك متأخر: {name}', { name: one.name }), body: `${sum} · ${t('متأخر {n}', { n: daysText(Math.max(1, daysBetween(one.due, e.day))) })}` };
      return { extra, title: mine ? t('موعد سداد: {name}', { name: one.name }) : t('موعد دفع عليك: {name}', { name: one.name }), body: `${sum} · ${when}` };
    }
    const who = t('{n} شخص', { n: people.length });
    if (e.kind === 'late') return { extra, title: mine ? t('متأخرون عن السداد: {who}', { who }) : t('ديون عليك متأخرة: {who}', { who }), ...listText(people) };
    return { extra, title: mine ? t('مواعيد سداد: {who}', { who }) : t('مواعيد دفع عليك: {who}', { who }), ...listText(people, when) };
  }
  if (e.kind === 'idle') {
    const one = e.items.length === 1 ? e.items[0] : null;
    const extra = one ? { person: one.contactId } : { route: 'debtors' };
    if (hide) return { extra, title: t('تذكير بالديون'), body: t('لديك ديون بلا سداد منذ مدة') };
    if (one) return { extra, title: t('لم يسدد منذ مدة: {name}', { name: one.name }), body: `${t('مستحق عليه')} ${sumText(one.sums)} · ${t('بلا حركة منذ {n}', { n: daysText(one.days) })}` };
    return { extra, title: t('لم يسددوا منذ مدة: {who}', { who: t('{n} شخص', { n: e.items.length }) }), ...listText(e.items) };
  }
  if (e.kind === 'recurring') {
    const tpl = e.items[0];
    return { extra: { route: 'recurring' }, title: hide ? t('تذكير بحركة متكررة') : t('حان موعد: {name}', { name: recTitle(tpl) }), body: hide ? t('لديك حركة متكررة تستحق اليوم') : `${money(tpl.amount, tpl.currency)} · ${t('اضغط لتسجيلها')}` };
  }
  if (e.kind === 'month') {
    const key = e.items[0].id;
    const mo = sharedMonth(key);
    const total = {};
    for (const [c, x] of Object.entries(mo?.cur || {})) if (x.total) total[c] = x.total;
    // المبلغ يُذكر للشهر الجاري فقط: الشهور القادمة لم تُسجَّل مصاريفها بعد
    const sum = !hide && key === monthKey() ? sumText(total) : '';
    return { extra: { route: 'monthsend', month: key }, title: t('كشف مصاريف {m} جاهز', { m: monthTitle(key) }), body: [sum, t('اضغط لإرساله لكل شخص عبر واتساب')].filter(Boolean).join(' · ') };
  }
  if (e.kind === 'daily') return { extra: { route: 'home' }, title: t('هل سجّلت حركات اليوم؟'), body: t('لم تُسجَّل أي حركة اليوم. سجّل الديون والتسديدات قبل أن تنساها.') };
  if (e.kind === 'weekly') {
    const tot = homeTotals();
    const late = {};
    for (const o of tot.open) if (o.direction === 'me' && !o.contact?.archived) for (const x of o.installments || []) if (x.remaining > 0 && x.due && x.due < e.day) addTo(late, o.currency, x.remaining);
    const parts = [[t('عليهم'), sumText(tot.me)], [t('لهم'), sumText(tot.on)], [t('متأخر'), sumText(late)]].filter(([, v]) => v).map(([l, v]) => `${l}: ${v}`);
    return { extra: { route: 'receivables' }, title: t('ملخص الأسبوع'), body: hide ? t('افتح التطبيق لمشاهدة الملخص') : parts.join(' · ') || t('لا توجد ديون مفتوحة'), ...(hide ? {} : { largeBody: parts.join('\n') }) };
  }
  return { extra: { route: 'backup' }, title: t('احفظ نسخة خارج الجوال'), body: t('مرّ 14 يومًا دون نسخة احتياطية خارج الجوال. احفظها على Google Drive أو في ملف.') };
}

/** كل الإشعارات القادمة جاهزة للجدولة. البيانات التجريبية لا تُرسل إشعارات عن أشخاص غير حقيقيين */
export function upcomingReminders(now = new Date()) {
  const r = settings().reminders;
  if (!r.enabled || !business() || hasDemoData()) return [];
  const { dues, idle } = source();
  const today = dayKey(now);
  const hasEntryToday = [...S.txs.values(), ...S.expenses.values()].some((x) => x.createdAt && dayKey(new Date(x.createdAt)) === today && x.status !== 'deleted');
  const bs = kv('backupState') || {};
  const off = [bs.lastOffsiteAt, bs.lastDriveAt, bs.lastFolderAt].filter(Boolean).sort().pop();
  const recs = recurringList().filter((x) => x.active && x.mode === 'remind' && x.nextDue && recurringValid(x));
  return planReminders({
    r, dues, idle, recs, now, hasEntryToday, shared: monthNames(monthKey(now)).length > 1,
    backupBase: isOwner() && S.txs.size >= 5 ? (off ? new Date(off) : now) : null,
    limit: platform === 'ios' ? 60 : 150, // يحتفظ iOS بـ 64 إشعارًا قادمًا فقط
  }).map((e) => ({ ...e, ...render(e, r) }));
}

async function run() {
  if (!isNative) return;
  const r = settings().reminders;
  const perm = await notifPermission(false);
  if (APP.notif !== perm) setApp({ notif: perm });
  if (!r.enabled) { await scheduleNotifications([]); return; }
  if (perm !== 'granted') return;
  await ensureNotifChannel({ name: t('تذكيرات الديون'), description: t('تذكير بالديون المستحقة والمتأخرة') });
  await scheduleNotifications(upcomingReminders().map((e) => ({
    id: hashInt(`${e.kind}|${e.dir || ''}|${e.items[0]?.id || ''}|${e.at.getTime()}`),
    title: e.title, body: e.body, ...(e.largeBody ? { largeBody: e.largeBody } : {}),
    schedule: { at: e.at, allowWhileIdle: true }, isExactNotification: false, channelId: 'reminders', smallIcon: 'ic_stat_daftar', extra: e.extra,
  })));
}

/** طلب الإذن ثم الجدولة. يعيد حالة الإذن: granted أو غيرها */
export async function enableNotifications() {
  const perm = await notifPermission(true);
  setApp({ notif: perm });
  if (perm === 'granted') rescheduleReminders();
  return perm;
}

export async function testNotification() {
  await ensureNotifChannel({ name: t('تذكيرات الديون'), description: t('تذكير بالديون المستحقة والمتأخرة') });
  await showNotification({ id: 1999999002, title: t('الإشعارات تعمل'), body: t('هكذا ستصلك تذكيرات دفتر الديون.'), channelId: 'reminders', smallIcon: 'ic_stat_daftar', extra: { route: 'home' } });
}

/** «اليوم 09:00» أو «غدًا 09:00» أو التاريخ */
export function whenText(d) {
  const n = daysBetween(dayKey(), dayKey(d));
  const day = n === 0 ? t('اليوم') : n === 1 ? t('غدًا') : fmtDate(d);
  return `${day} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** اسم يوم الأسبوع بلغة التطبيق (0 = الأحد) */
export function weekdayName(i, short) {
  try { return new Intl.DateTimeFormat(lang(), { weekday: short && lang() !== 'ar' ? 'short' : 'long' }).format(new Date(2024, 0, 7 + i)); } catch (_) { return String(i + 1); }
}
