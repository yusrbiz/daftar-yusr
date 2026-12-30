// سجل التدقيق: كل تعديل باسم منفذه ووقته وجهازه، ولا شيء يُمحى بصمت
import { html, useState, useEffect } from '../h.js';
import { Icon } from '../icons.js';
import { t } from '../i18n.js';
import { S, loadAudit, isOwner } from '../../data/store.js';
import { Header, Chips, Empty, useProgressive, curShort } from '../components.js';
import { go } from '../nav.js';
import { fmtDate } from '../../core/util.js';
import { fmt } from '../../core/money.js';
import { NotAllowed } from './common.js';

const LABELS = {
  'business.setup': 'إنشاء الدفتر', 'business.edit': 'تعديل بيانات المحل', 'settings.edit': 'تعديل الإعدادات', 'settings.currencies': 'تغيير العملات',
  'contact.create': 'إضافة شخص', 'contact.edit': 'تعديل بيانات شخص', 'contact.archive': 'أرشفة شخص', 'contact.unarchive': 'إلغاء أرشفة', 'contact.delete': 'حذف شخص',
  'tx.create': 'تسجيل حركة', 'tx.create.closed': 'تسجيل حركة ضمن فترة مقفلة', 'tx.void': 'إلغاء حركة', 'tx.edit': 'تعديل حركة', 'tx.delete': 'حذف حركة (إلى السلة)', 'tx.restore': 'استرجاع حركة من السلة', 'tx.purge': 'حذف نهائي من السلة', 'tx.void.closed': 'إلغاء حركة ضمن فترة مقفلة',
  'tx.correct': 'تصحيح حركة', 'tx.correct.closed': 'تصحيح حركة ضمن فترة مقفلة', 'closure.auto': 'تصفير الحساب', 'account.settle': 'تسوية وإقفال حساب',
  'attachment.add': 'إضافة مرفق', 'attachment.unlink': 'إلغاء ربط مرفق', 'attachment.purge': 'حذف صور ومستندات', 'expense.create': 'تسجيل مصروف', 'expense.void': 'إلغاء مصروف', 'expense.correct': 'تصحيح مصروف',
  'budget.edit': 'تعديل ميزانية المصاريف', 'recurring.create': 'إضافة حركة متكررة', 'recurring.edit': 'تعديل حركة متكررة', 'recurring.delete': 'حذف حركة متكررة',
  'category.create': 'إضافة تصنيف', 'category.edit': 'تعديل تصنيف', 'category.archive': 'إخفاء تصنيف', 'statement.export': 'إصدار كشف حساب',
  'security.pin': 'تغيير رمز القفل', 'security.pin.remove': 'إلغاء القفل', 'security.lock.on': 'تفعيل قفل التطبيق', 'security.lock.off': 'إيقاف قفل التطبيق', 'security.lock.migrate': 'التحويل إلى قفل الجوال', 'security.edit': 'تعديل إعدادات الأمان',
  'user.create': 'إضافة موظف', 'user.edit': 'تعديل موظف', 'user.delete': 'حذف موظف', login: 'دخول',
  'backup.export': 'تصدير نسخة احتياطية', restore: 'استرجاع نسخة احتياطية',
  'shared.names': 'تعديل أسماء الشهر', 'shared.edit': 'إعدادات تقسيم المصاريف', 'shared.pay': 'دفعة من شخص للمصاريف', 'shared.pay.edit': 'تعديل دفعة', 'shared.pay.void': 'حذف دفعة', 'shared.lock': 'إقفال شهر', 'shared.unlock': 'فتح شهر',
  'cash.start': 'بدء الصندوق', 'cash.low': 'حد تنبيه الصندوق', 'cash.in': 'إيداع في الصندوق', 'cash.out': 'سحب من الصندوق', 'cash.adjust': 'تسوية جرد', 'cash.void': 'إلغاء عملية صندوق',
  'exchange.create': 'تحويل عملة', 'exchange.delete': 'حذف قيد صرف', 'rates.edit': 'تعديل سعر الصرف', 'fx.opening': 'الرصيد الافتتاحي للعملات',
  'member.create': 'إضافة شخص للمصاريف', 'member.edit': 'تعديل شخص في المصاريف', 'member.archive': 'أرشفة شخص في المصاريف', 'member.settle': 'تسوية في المصاريف المشتركة', 'member.settle.void': 'إلغاء تسوية',
  'demo.load': 'إضافة بيانات تجريبية', 'demo.clear': 'حذف البيانات التجريبية', undo: 'تراجع عن عملية', import: 'استيراد من ملف',
};

export function actionLabel(a) { return t(LABELS[a] || a); }

const GROUPS = {
  all: () => true,
  money: (a) => a.entity === 'tx' || a.entity === 'closure' || a.action === 'account.settle',
  edits: (a) => /void|correct|closed|unlink/.test(a.action),
  expenses: (a) => a.entity === 'expense' || a.entity === 'category',
  security: (a) => /security|user|login|restore|backup|settings/.test(a.action),
};

export function AuditBody() {
  const [list, setList] = useState(null);
  const [g, setG] = useState('all');
  useEffect(() => { loadAudit().then(setList).catch(() => setList([])); }, []);
  const items = (list || []).filter(GROUPS[g]).filter((a) => g === 'security' || a.action !== 'login');
  const { visible, sentinel } = useProgressive(items, 60);
  if (!isOwner()) return html`<${NotAllowed} />`;
  return html`
      <${Chips} value=${g} onChange=${setG} options=${[{ v: 'all', l: t('الكل') }, { v: 'money', l: t('الحركات') }, { v: 'edits', l: t('الإلغاء والتصحيح') }, { v: 'expenses', l: t('المصاريف') }, { v: 'security', l: t('الأمان والنسخ') }]} />
      <div class="mt12">
        ${!list ? html`<div class="center mt24"><div class="spinner" style="margin:auto"></div></div>`
          : !items.length ? html`<${Empty} icon="log" title=${t('لا توجد عمليات')} />`
          : html`<div class="list">${visible.map((a) => html`<button class="item" onClick=${() => (a.entity === 'tx' && S.txs.has(a.entityId) ? go('tx', { id: a.entityId }) : a.entity === 'contact' && S.contacts.has(a.entityId) ? go('person', { id: a.entityId }) : a.entity === 'expense' && S.expenses.has(a.entityId) ? go('expense', { id: a.entityId }) : null)}>
              <span class=${`tico ${/void|unlink|purge|delete|remove/.test(a.action) ? 'received' : /correct|closed/.test(a.action) ? 'exp' : 'debt_on'}`}><${Icon} name=${/void/.test(a.action) ? 'ban' : /correct/.test(a.action) ? 'edit' : /attachment/.test(a.action) ? 'clip' : /security|login|user/.test(a.action) ? 'shield' : 'log'} size=${18} /></span>
              <div class="grow"><div class="t1">${actionLabel(a.action)}</div>
                <div class="t2 wrapname">${describe(a)}</div>
                ${a.reason && html`<div class="t2">${t('السبب')}: ${a.reason}</div>`}
                <div class="tiny faint">${t(a.userName)} · ${t(a.deviceLabel || '')} · ${fmtDate(a.at, { time: true })}</div></div>
            </button>`)}</div>${sentinel}`}
      </div>`;
}

function describe(a) {
  const x = a.after || {};
  const b = a.before || {};
  if (a.entity === 'tx') {
    const c = S.contacts.get(x.contactId || b.contactId);
    const amt = x.amount != null ? `${fmt(x.amount)} ${curShort(x.currency)}` : '';
    const was = a.action.startsWith('tx.correct') && b.amount != null ? ` (${t('كان')} ${fmt(b.amount)} ${curShort(b.currency)})` : '';
    return [c?.name, x.ref ? `#${x.ref}` : b.ref ? `#${b.ref}` : '', amt + was].filter(Boolean).join(' · ');
  }
  if (a.entity === 'contact') return S.contacts.get(a.entityId)?.name || x.name || b.name || '';
  if (a.entity === 'expense') return [x.ref ? `#${x.ref}` : '', x.amount != null ? `${fmt(x.amount)} ${curShort(x.currency)}` : ''].filter(Boolean).join(' · ');
  if (a.action === 'attachment.purge') return [t({ customers: 'العملاء', suppliers: 'الموردين', expenses: 'المصاريف' }[a.extra?.section] || ''), (a.extra?.months || []).map((m) => m.split('-').reverse().join('/')).join('، '), t('الملفات: {n}', { n: a.extra?.count || 0 })].filter(Boolean).join(' · ');
  if (a.entity === 'attachment') return (x.name || b.name || '');
  if (a.entity === 'closure') return S.contacts.get(x.contactId)?.name || '';
  return '';
}
