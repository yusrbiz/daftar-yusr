// السجل: شاشة واحدة بثلاثة تبويبات — العمليات والتراجع، التعديلات، المحذوفات
import { html, useState } from '../h.js';
import { t } from '../i18n.js';
import { trashList } from '../../data/store.js';
import { useStore, Header, Seg } from '../components.js';
import { UndoBody } from './exchange.js';
import { AuditBody } from './audit.js';
import { TrashBody } from './tx.js';

export function LogScreen({ tab = 'ops' }) {
  useStore();
  const [v, setV] = useState(tab);
  const n = trashList().length;
  return html`<${Header} title=${t('السجل')} />
    <div class="scroll"><div class="page">
      <${Seg} value=${v} onChange=${setV} options=${[{ v: 'ops', l: t('العمليات') }, { v: 'audit', l: t('التعديلات') }, { v: 'trash', l: n ? `${t('المحذوفات')} (${n})` : t('المحذوفات') }]} />
      <div class="mt12">
        ${v === 'ops' && html`<${UndoBody} />`}
        ${v === 'audit' && html`<${AuditBody} />`}
        ${v === 'trash' && html`<${TrashBody} />`}
      </div>
    </div></div>`;
}
