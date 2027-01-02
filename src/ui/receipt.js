// إرسال سند قبض/صرف وإشعار الدين للعميل: صورة أو PDF عبر واتساب، أو PDF للمشاركة والحفظ
import { t, langDir, lang } from './i18n.js';
import { S, business, analysis } from '../data/store.js';
import { curShort, curName, nonZero } from './components.js';
import { fmt, CUR } from '../core/money.js';
import { fmtDate, intlPhone, dayKey } from '../core/util.js';
import { amountWordsAr, amountWordsEn } from '../core/words.js';
import { writeTemp } from '../platform/files.js';
import { shareToWhatsApp, shareFiles } from '../platform/native.js';
import { withBusy, toast, toastError, actionSheet } from './nav.js';

export const canReceipt = (tx) => tx && (tx.type === 'received' || tx.type === 'paid') && tx.status === 'active';
export const canNotice = (tx) => tx && (tx.type === 'debt_me' || tx.type === 'debt_on') && tx.status === 'active';

/** المبلغ بالحروف بلغة الواجهة (العربية أو الإنجليزية) */
export function amountWords(cents, cur) {
  if (lang() === 'ar') return amountWordsAr(cents, cur);
  if (lang() === 'en') return amountWordsEn(cents, CUR[cur]?.enName || cur);
  return '';
}

function balancesLines(a) {
  const bal = nonZero(a.bal).map((x) => {
    const v = a.bal[x];
    // من وجهة نظر العميل
    const word = v > 0 ? t('المتبقي عليكم') : t('المتبقي لكم');
    return [`${word} (${curName(x)})`, `${fmt(Math.abs(v))} ${curShort(x)}`];
  });
  if (!bal.length) bal.push([t('الرصيد'), t('مسوّى بالكامل')]);
  return bal;
}

function common(tx) {
  const c = S.contacts.get(tx.contactId);
  const b = business() || {};
  return {
    c, b,
    base: {
      dir: langDir(), shop: b.name || t('دفتر الديون والمصاريف YUSR'), shopPhone: b.phone || '', address: b.address || '', logo: b.logo || '',
      refLabel: `${t('رقم')} ${tx.ref}`, dateLabel: t('التاريخ'), date: fmtDate(tx.occurredAt, { time: true }), name: c?.name || '',
      noteLabel: t('البيان'), note: tx.note || '', footer: t('دفتر الديون والمصاريف YUSR'), thanks: t('شكرًا لتعاملكم معنا'),
    },
  };
}

function receiptData(tx) {
  const { c, b, base } = common(tx);
  const a = analysis(tx.contactId);
  const received = tx.type === 'received';
  const cur = tx.currency;
  const left = a.bal[cur] || 0;
  const dir = received ? 'me' : 'on';
  const next = a.open.filter((o) => o.direction === dir && o.currency === cur && o.nextDue).sort((x, y) => (x.nextDue < y.nextDue ? -1 : 1))[0];
  const rows = [];
  if (left && next) rows.push([next.overdue ? t('متأخر منذ') : t('موعد السداد القادم'), `${fmtDate(next.nextDue)} · ${fmt(next.dueAmount)} ${curShort(cur)}`]);
  const payCur = tx.payCurrency || cur;
  const payAmt = tx.payAmount || tx.amount;
  return {
    c, b,
    data: {
      ...base, kind: tx.type, out: !received,
      title: received ? t('سند قبض') : t('سند صرف'),
      nameLabel: received ? t('استلمنا من') : t('دفعنا إلى'),
      amountLabel: received ? t('المبلغ المستلم') : t('المبلغ المدفوع'),
      amount: fmt(payAmt), sym: curShort(payCur), words: amountWords(payAmt, payCur),
      extra: tx.payCurrency ? `${t('قيمة التسوية')}: ${fmt(tx.amount)} ${curShort(tx.currency)}` : '',
      stamp: left === 0 ? { text: t('مسدد بالكامل') } : { text: t('دفعة على الحساب'), cls: 'part' },
      rows, balances: balancesLines(a),
    },
  };
}

function noticeData(tx) {
  const { c, b, base } = common(tx);
  const a = analysis(tx.contactId);
  const mine = tx.type === 'debt_me';
  const o = a.open.find((x) => x.t.id === tx.id);
  const today = dayKey();
  const inst = o ? o.installments : (tx.installments || (tx.dueDate ? [{ due: tx.dueDate, amount: tx.amount }] : [])).map((x, i) => ({ i: i + 1, due: x.due, amount: x.amount, remaining: 0 }));
  const schedule = inst.length > 1 ? inst.map((x) => ({
    label: `${t('الدفعة {i}', { i: x.i })} · ${x.due ? fmtDate(x.due) : '—'}`,
    amount: `${fmt(x.amount)} ${curShort(tx.currency)}`,
    status: x.remaining === 0 ? t('مسددة') : x.overdue ? t('متأخرة') : x.paid ? t('مسدد جزئيًا') : t('مستحقة'),
    cls: x.remaining === 0 ? 'ok' : x.overdue || (x.due && x.due < today) ? 'late' : '',
  })) : [];
  const rows = [];
  if (inst.length === 1 && inst[0].due) rows.push([t('تاريخ الاستحقاق'), fmtDate(inst[0].due)]);
  if (tx.paidNow) rows.push([t('ثمن الشراء'), `${fmt(tx.amount + tx.paidNow)} ${curShort(tx.currency)}`], [t('دُفع نقدًا عند الشراء'), `${fmt(tx.paidNow)} ${curShort(tx.currency)}`]);
  if (o && o.remaining !== o.original) rows.push([t('المتبقي من هذا الدين'), `${fmt(o.remaining)} ${curShort(tx.currency)}`]);
  return {
    c, b,
    data: {
      ...base, kind: tx.type, out: !mine,
      title: t('إشعار دين'),
      nameLabel: mine ? t('على حساب') : t('لصالح'),
      amountLabel: mine ? t('المبلغ المستحق لنا') : t('المبلغ المستحق لكم'),
      amount: fmt(tx.amount), sym: curShort(tx.currency), words: amountWords(tx.amount, tx.currency),
      stamp: !o ? { text: t('مسدد بالكامل') } : null,
      rows, schedule, scheduleTitle: t('جدول الدفعات'), balances: balancesLines(a),
    },
  };
}

async function deliver(tx, built) {
  const { c, b, data } = built;
  const v = await actionSheet(data.title, [
    { value: 'img', label: t('صورة عبر واتساب'), icon: 'whatsapp' },
    { value: 'pdf', label: t('PDF عبر واتساب'), icon: 'whatsapp' },
    { value: 'share', label: t('PDF: مشاركة أو حفظ أو طباعة'), icon: 'share' },
  ]);
  if (!v) return;
  try {
    const file = await withBusy(t('جارٍ تجهيز المستند…'), async () => {
      const m = await import('../export/receipt.js');
      if (v === 'img') {
        const blob = await m.renderReceipt(data);
        return writeTemp(`${data.title}-${tx.ref}.jpg`, new Uint8Array(await blob.arrayBuffer()), 'image/jpeg');
      }
      const bytes = await m.renderReceiptPdf(data);
      return writeTemp(`${data.title}-${tx.ref}.pdf`, bytes, 'application/pdf');
    });
    const text = `${data.title} ${t('رقم')} ${tx.ref} — ${data.amount} ${data.sym}`;
    if (v === 'share') { await shareFiles({ files: [file], text, title: data.title }); return; }
    const phone = intlPhone(c?.phone || '', b.countryCode || '963');
    await shareToWhatsApp({ file, phone, text });
  } catch (e) {
    if (e?.code === 'NOT_INSTALLED') toast(t('واتساب غير مثبت على هذا الجوال'), 'err');
    else toastError(e);
  }
}

export async function sendReceipt(tx) { return deliver(tx, receiptData(tx)); }
export async function sendDebtNotice(tx) { return deliver(tx, noticeData(tx)); }
