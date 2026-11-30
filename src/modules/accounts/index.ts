import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { accountsSearch } from '../search/providers';
import './accounts-view';
import './account-form';
import './account-detail';
import './widgets';

export const accountsModule: AppModule = {
  id: 'accounts',
  name: 'Cuentas',
  stage: 'E1',
  routes: [
    { path: '/cuentas', title: 'Cuentas', render: () => html`<fp-accounts></fp-accounts>` },
    { path: '/cuentas/nueva', title: 'Nueva cuenta', render: () => html`<fp-account-form></fp-account-form>` },
    { path: '/cuentas/:id/editar', title: 'Editar cuenta', render: (p) => html`<fp-account-form .accountId=${p.id}></fp-account-form>` },
    { path: '/cuentas/:id', title: 'Cuenta', render: (p) => html`<fp-account-detail .accountId=${p.id}></fp-account-detail>` },
  ],
  nav: [{ path: '/cuentas', label: 'Cuentas', icon: 'bank', order: 20, mobile: true }],
  widgets: [{ id: 'balances', title: 'Saldo por cuenta', order: 10, span: 4, render: () => html`<fp-balances-widget></fp-balances-widget>` }],
  search: [accountsSearch],
};
