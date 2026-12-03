import { html, useState, useEffect } from './h.js';
import { Icon } from './icons.js';
import { t } from './i18n.js';
import { S, isOnboarded, hasLock, can, session } from '../data/store.js';
import { navState, onNav, setTab, Overlays } from './nav.js';
import { useStore } from './components.js';
import { HomeScreen } from './screens/home.js';
import { PeopleScreen, PersonScreen } from './screens/people.js';
import { TxScreen } from './screens/tx.js';
import { LogScreen } from './screens/log.js';
import { SearchScreen } from './screens/search.js';
import { StatementScreen } from './screens/statement.js';
import { ExpensesScreen, ExpenseScreen } from './screens/expenses.js';
import { MoreScreen, SettingsScreen, ShopScreen, CurrenciesScreen, LanguageScreen, AppearanceScreen, SecurityScreen, RemindersScreen, WaTemplatesScreen, CategoriesScreen } from './screens/more.js';
import { ReportsScreen, ReportScreen } from './screens/reports.js';
import { BackupScreen } from './screens/backup.js';
import { AboutScreen, ContactScreen, PrivacyScreen } from './screens/about.js';
import { LockScreen, Onboarding } from './screens/lock.js';
import { openNewTx } from './screens/forms.js';
import { StatsScreen } from './screens/stats.js';
import { ExchangeScreen } from './screens/exchange.js';
import { MembersScreen, MemberScreen } from './screens/split.js';
import { ImportScreen } from './screens/import.js';

const TABS = { home: HomeScreen, people: PeopleScreen, expenses: ExpensesScreen, more: MoreScreen };
const ROUTES = {
  person: PersonScreen, tx: TxScreen, trash: (p) => html`<${LogScreen} tab="trash" />`, log: LogScreen, search: SearchScreen, statement: StatementScreen, expense: ExpenseScreen, people: (p) => html`<${PeopleScreen} ...${p} pushed=${true} />`,
  expenses: (p) => html`<${ExpensesScreen} ...${p} pushed=${true} />`,
  reports: ReportsScreen, report: ReportScreen, backup: BackupScreen, settings: SettingsScreen, shop: ShopScreen, currencies: CurrenciesScreen,
  language: LanguageScreen, appearance: AppearanceScreen, security: SecurityScreen, reminders: RemindersScreen,
  watemplates: WaTemplatesScreen, stats: StatsScreen, exchange: ExchangeScreen, members: MembersScreen, member: MemberScreen, import: ImportScreen, undo: (p) => html`<${LogScreen} tab="ops" />`, categories: CategoriesScreen, audit: (p) => html`<${LogScreen} tab="audit" />`, about: AboutScreen, contact: ContactScreen, privacy: PrivacyScreen,
};

function BottomNav() {
  const tab = navState.tab;
  const showExp = can('expense.view');
  const item = (k, icon, label) => html`<button class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)} aria-label=${label}><${Icon} name=${icon} size=${23} /><span>${label}</span></button>`;
  return html`<nav class="nav" style=${showExp ? '' : 'grid-template-columns:1fr 1fr 84px 1fr'}>
    ${item('home', 'home', t('الرئيسية'))}
    ${item('people', 'people', t('الأشخاص'))}
    <button class="fab" aria-label=${t('حركة جديدة')} onClick=${() => openNewTx({})}><${Icon} name="plus" size=${30} stroke=${2.6} /></button>
    ${showExp && item('expenses', 'receipt', t('المصاريف'))}
    ${item('more', 'more', t('المزيد'))}
  </nav>`;
}

export function App() {
  useStore();
  const [, force] = useState(0);
  useEffect(() => onNav(() => force((x) => x + 1)), []);
  if (!S.loaded) return null;
  if (!isOnboarded()) return html`<${Onboarding} /><${Overlays} />`;
  if (hasLock() && !S.session) return html`<${LockScreen} /><${Overlays} />`;
  const Root = TABS[navState.tab] || HomeScreen;
  const stack = navState.stack;
  return html`<div class="shell" key=${session().userId}>
    <div class=${`layer ${stack.length ? 'off' : ''}`}><${Root} /></div>
    ${!stack.length && html`<${BottomNav} />`}
    ${stack.map((r, i) => {
      const C = ROUTES[r.name];
      const top = i === stack.length - 1;
      return html`<div class=${`layer pushed ${top ? '' : 'off'}`} key=${r.key}>${C ? html`<${C} ...${r.props} />` : null}</div>`;
    })}
  </div><${Overlays} />`;
}
