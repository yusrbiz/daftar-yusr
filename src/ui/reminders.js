// التذكيرات المحلية بالديون المستحقة (تُحسب من المبلغ المتبقي بعد التسديدات)
import { S, settings, homeTotals, business, kv, isOwner, recurringList } from '../data/store.js';
import { scheduleNotifications, notifPermission, ensureNotifChannel, isNative } from '../platform/native.js';
import { parseDay, addDays, dayKey, fmtDate } from '../core/util.js';
import { fmt } from '../core/money.js';
import { t } from './i18n.js';
import { curShort } from './components.js';
import { recTitle } from './screens/recurring.js';

function hashInt(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return Math.abs(h) % 2000000000;
}

let timer = null;
export function rescheduleReminders() {
  clearTimeout(timer);
  timer = setTimeout(run, 1500);
}

async function run() {
  if (!isNative) return;
  const r = settings().reminders;
  if (!r.enabled) { await scheduleNotifications([]); return; }
  if ((await notifPermission(false)) !== 'granted') return;
  await ensureNotifChannel({ name: t('تذكيرات الديون'), description: t('تذكير بالديون المستحقة والمتأخرة') });
  const now = Date.now();
  const list = [];
  const open = homeTotals().open.filter((o) => o.remaining > 0 && !o.contact?.archived);
  const at = (k) => { const d = parseDay(k); d.setHours(r.hour, 0, 0, 0); return d; };
  for (const o of open) {
    // كل دفعة غير مسددة لها تذكيرها (وليس أقرب موعد فقط)
    const dues = (o.installments || []).filter((x) => x.remaining > 0 && x.due);
    for (const x of dues) {
      const plan = [];
      if (r.dayBefore) plan.push(['before', at(addDays(x.due, -1))]);
      plan.push(['due', at(x.due)]);
      if (r.overdue) plan.push(['late', at(addDays(x.due, 1))]);
      for (const [kind, when] of plan) {
        if (when.getTime() <= now + 60000) continue;
        const amount = `${fmt(x.remaining)} ${curShort(o.currency)}`;
        const name = o.contact?.name || '';
        const part = dues.length > 1 || o.installments.length > 1 ? ` · ${t('دفعة {i} من {n}', { i: x.i, n: o.installments.length })}` : '';
        let title;
        let body;
        if (r.hideDetails) {
          title = t('تذكير بالديون');
          body = kind === 'before' ? t('لديك دين يستحق غدًا') : kind === 'due' ? t('لديك دين يستحق اليوم') : t('لديك دين متأخر');
        } else {
          title = kind === 'late' ? t('دين متأخر: {name}', { name }) : t('دين مستحق: {name}', { name });
          const dir = o.direction === 'me' ? t('مستحق عليه') : t('مستحق له');
          body = `${dir} ${amount}${part} · ${kind === 'before' ? t('غدًا') : kind === 'due' ? t('اليوم') : t('منذ {date}', { date: fmtDate(x.due) })}`;
        }
        list.push({ id: hashInt(o.t.id + x.due + x.i + kind), title, body, schedule: { at: when, allowWhileIdle: true }, isExactNotification: false, channelId: 'reminders', smallIcon: 'ic_stat_daftar', extra: { txId: o.t.id } });
      }
    }
  }
  // الحركات المتكررة بطريقة «تذكير»: إشعار في موعدها القادم
  for (const tpl of recurringList()) {
    if (!tpl.active || tpl.mode !== 'remind' || !tpl.nextDue) continue;
    const when = at(tpl.nextDue);
    if (when.getTime() <= now + 60000) continue;
    list.push({
      id: hashInt(`rec${tpl.id}${tpl.nextDue}`),
      title: r.hideDetails ? t('تذكير بحركة متكررة') : t('حان موعد: {name}', { name: recTitle(tpl) }),
      body: r.hideDetails ? t('لديك حركة متكررة تستحق اليوم') : `${fmt(tpl.amount)} ${curShort(tpl.currency)} · ${t('اضغط لتسجيلها')}`,
      schedule: { at: when, allowWhileIdle: true }, isExactNotification: false, channelId: 'reminders', smallIcon: 'ic_stat_daftar', extra: { route: 'recurring' },
    });
  }
  // تذكير بالنسخة الخارجية بعد 14 يومًا دون نسخة خارج الجوال
  const bs = kv('backupState') || {};
  if (isOwner() && S.txs.size >= 5) {
    const off = [bs.lastOffsiteAt, bs.lastDriveAt, bs.lastFolderAt].filter(Boolean).sort().pop();
    let when = off ? new Date(off) : new Date();
    when.setDate(when.getDate() + 14);
    when.setHours(r.hour, 30, 0, 0);
    if (when.getTime() <= now + 60000) { when = new Date(now + 864e5); when.setHours(r.hour, 30, 0, 0); }
    list.push({ id: 1999999001, title: t('احفظ نسخة خارج الجوال'), body: t('مرّ 14 يومًا دون نسخة احتياطية خارج الجوال. احفظها على Google Drive أو في ملف.'), schedule: { at: when, allowWhileIdle: true }, isExactNotification: false, channelId: 'reminders', smallIcon: 'ic_stat_daftar', extra: { route: 'backup' } });
  }
  list.sort((a, b) => a.schedule.at - b.schedule.at);
  await scheduleNotifications(list.slice(0, 120));
}
