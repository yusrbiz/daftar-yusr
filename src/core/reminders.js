// تخطيط الإشعارات المحلية: متى يصل كل إشعار وماذا يشمل. حساب فقط، بلا نصوص ولا وصول إلى الجوال
// كل البيانات على الجوال ولا تتغير إلا من داخل التطبيق، لذلك يمكن تجهيز الأيام القادمة مسبقًا دون خادم أو إنترنت
import { dayKey, parseDay, addDays, daysBetween } from './util.js';

export const LATE_MODES = ['once', 'daily', 'every3', 'weekly'];
export const BEFORE_DAYS = [1, 2, 3, 7];
export const IDLE_DAYS = [15, 30, 60, 90]; // ديون بلا موعد: ذكّرني بعد هذه المدة دون أي حركة
export const MAX_TIMES = 4;
export const HORIZON = 45; // عدد الأيام التي تُجهَّز مسبقًا إذا لم يُفتح التطبيق

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (v) => typeof v === 'string' && TIME.test(v);
const pad = (n) => String(n).padStart(2, '0');
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

/** إعدادات التذكير كاملة وصالحة، مع نقل إعدادات الإصدارات السابقة (ساعة واحدة، قبل بيوم، بعد التأخر) */
export function normalizeReminders(r) {
  const x = r && typeof r === 'object' ? r : {};
  let times = Array.isArray(x.times) ? [...new Set(x.times.filter(isTime))].sort().slice(0, MAX_TIMES) : [];
  if (!times.length) times = [Number.isInteger(x.hour) && x.hour >= 0 && x.hour <= 23 ? `${pad(x.hour)}:00` : '09:00'];
  let days = Array.isArray(x.days) ? [...new Set(x.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  if (!days.length) days = [0, 1, 2, 3, 4, 5, 6];
  return {
    enabled: bool(x.enabled, true),
    times,
    days, // أيام الأسبوع التي تصل فيها الإشعارات (0 = الأحد)
    lateOn: bool(x.lateOn, x.overdue !== false),
    late: LATE_MODES.includes(x.late) ? x.late : 'every3',
    beforeOn: bool(x.beforeOn, x.dayBefore !== false),
    before: BEFORE_DAYS.includes(x.before) ? x.before : 1,
    due: bool(x.due, true),
    idleOn: bool(x.idleOn, true),
    idle: IDLE_DAYS.includes(x.idle) ? x.idle : 30,
    suppliers: bool(x.suppliers, true),
    recurring: bool(x.recurring, true),
    backup: bool(x.backup, true),
    weekly: bool(x.weekly, false),
    weeklyDay: Number.isInteger(x.weeklyDay) && x.weeklyDay >= 0 && x.weeklyDay <= 6 ? x.weeklyDay : 0,
    daily: bool(x.daily, false),
    dailyTime: isTime(x.dailyTime) ? x.dailyTime : '21:00',
    month: bool(x.month, true), // آخر يوم من الشهر: كشف المصاريف جاهز لإرساله للأشخاص
    monthTime: isTime(x.monthTime) ? x.monthTime : '20:00',
    hideDetails: bool(x.hideDetails, false),
  };
}

const at = (day, time) => { const d = parseDay(day); const [h, m] = time.split(':').map(Number); d.setHours(h, m, 0, 0); return d; };
/** رقم اليوم منذ بداية ثابتة: يجعل «كل 3 أيام» منتظمة ولو أُعيد حساب الإشعارات كل مرة يُفتح فيها التطبيق */
const dayNo = (day) => daysBetween('2024-01-07', day); // الأحد

/** هل يصل تذكير المتأخرين في هذا اليوم؟ أول يوم تأخر لأي دين يصل دائمًا */
function lateFires(mode, day, isNew) {
  if (isNew || mode === 'daily') return true;
  if (mode === 'every3') return dayNo(day) % 3 === 0;
  if (mode === 'weekly') return dayNo(day) % 7 === 0;
  return false; // once
}

/**
 * @param dues   دفعات غير مسددة: [{ txId, contactId, name, dir: 'me'|'on', currency, i, n, remaining, due }]
 * @param idle   أشخاص عليهم دين بلا موعد سداد: [{ contactId, name, sums: { SAR: 1000 }, base: 'YYYY-MM-DD' آخر حركة }]
 * @param recs   الحركات المتكررة بطريقة «تذكير»: [{ id, nextDue, ... }]
 * @returns      أحداث مرتبة بالوقت: { kind, dir, day, at, items, days }
 */
export function planReminders({ r, dues = [], idle = [], recs = [], now = new Date(), hasEntryToday = false, backupBase = null, shared = false, limit = 150, horizon = HORIZON }) {
  if (!r.enabled) return [];
  const min = now.getTime() + 60000;
  const today = dayKey(now);
  const out = [];
  const push = (e) => { if (e.at.getTime() > min) out.push(e); };
  const list = dues.filter((d) => d.remaining > 0 && d.due && (r.suppliers || d.dir === 'me'));
  const byDue = new Map();
  for (const d of list) { const k = byDue.get(d.due); if (k) k.push(d); else byDue.set(d.due, [d]); }
  const lateAll = list.slice().sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  const split = (arr) => [['me', arr.filter((x) => x.dir === 'me')], ['on', arr.filter((x) => x.dir !== 'me')]].filter(([, l]) => l.length);

  const open = (day) => r.days.includes(parseDay(day).getDay());
  for (let n = 0; n <= horizon; n++) {
    const day = addDays(today, n);
    // الملخص له يوم يختاره المستخدم بنفسه
    if (r.weekly && parseDay(day).getDay() === r.weeklyDay) push({ kind: 'weekly', day, at: at(day, r.times[0]), items: [] });
    if (r.month && shared && addDays(day, 1).slice(8) === '01') push({ kind: 'month', day, at: at(day, r.monthTime), items: [{ id: day.slice(0, 7) }] });
    if (!open(day)) continue;
    // أيام الراحة لا تُضيّع إشعارًا: التأخر يصل في أول يوم عمل بعدها، ومواعيد السداد تصل قبلها
    const back = [day];
    for (let k = addDays(day, -1); back.length < 7 && !open(k); k = addDays(k, -1)) back.push(k);
    const ahead = [day];
    for (let k = addDays(day, 1); ahead.length < 7 && !open(k); k = addDays(k, 1)) ahead.push(k);
    const groups = [];
    if (r.lateOn) {
      const fresh = back.slice().reverse().flatMap((k) => byDue.get(addDays(k, -1)) || []); // أول يوم تأخر، الأقدم أولًا
      const late = r.late === 'once' ? fresh : lateAll.filter((d) => d.due < day);
      for (const [dir, items] of split(late)) {
        const isNew = fresh.some((x) => (x.dir === 'me') === (dir === 'me'));
        if (back.some((k) => lateFires(r.late, k, isNew))) groups.push({ kind: 'late', dir, items });
      }
    }
    if (r.due) for (const k of ahead) for (const [dir, items] of split(byDue.get(k) || [])) groups.push({ kind: 'due', dir, items, days: daysBetween(day, k) });
    if (r.beforeOn) {
      for (const k of ahead) {
        const due = addDays(k, r.before);
        if (r.due && ahead.includes(due)) continue; // يصل في اليوم نفسه إشعار موعده
        for (const [dir, items] of split(byDue.get(due) || [])) groups.push({ kind: 'before', dir, items, days: daysBetween(day, due) });
      }
    }
    if (groups.length) for (const time of r.times) for (const g of groups) push({ ...g, day, at: at(day, time) });
    if (r.idleOn) {
      const items = [];
      for (const x of idle) if (back.some((k) => { const d = daysBetween(x.base, k); return d > 0 && d % r.idle === 0; })) items.push({ ...x, days: daysBetween(x.base, day) });
      if (items.length) push({ kind: 'idle', dir: 'me', day, at: at(day, r.times[0]), items });
    }
    if (r.daily && n < 21 && !(n === 0 && hasEntryToday)) push({ kind: 'daily', day, at: at(day, r.dailyTime), items: [] });
  }

  // أول وقت تذكير متاح في يوم معيّن أو بعده
  const slotFrom = (from) => {
    let k = from < today ? today : from;
    for (let i = 0; i < 9; i++, k = addDays(k, 1)) { const d = at(k, r.times[0]); if (open(k) && d.getTime() > min) return { day: k, at: d }; }
    return null;
  };
  const single = (kind, from, items) => { const slot = slotFrom(from); if (slot) out.push({ kind, ...slot, items }); };
  if (r.recurring) for (const tpl of recs) if (tpl.nextDue) single('recurring', tpl.nextDue, [tpl]);
  if (r.backup && backupBase) single('backup', addDays(dayKey(backupBase), 14), []);

  out.sort((a, b) => a.at - b.at);
  return out.slice(0, limit);
}
