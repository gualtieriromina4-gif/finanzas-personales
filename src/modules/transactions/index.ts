import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { transactionsSearch } from '../search/providers';
import './tx-list';
import './tx-form';
import './widgets';

export const transactionsModule: AppModule = {
  id: 'transactions',
  name: 'Movimientos',
  stage: 'E1',
  routes: [
    { path: '/movimientos', title: 'Movimientos', render: () => html`<fp-tx-list></fp-tx-list>` },
    { path: '/movimientos/nuevo', title: 'Nuevo movimiento', render: () => html`<fp-tx-form></fp-tx-form>` },
    { path: '/movimientos/:id/editar', title: 'Editar movimiento', render: (p) => html`<fp-tx-form .txId=${p.id}></fp-tx-form>` },
  ],
  nav: [{ path: '/movimientos', label: 'Movimientos', icon: 'list', order: 10, mobile: true }],
  widgets: [{ id: 'month-expenses', title: 'Gastos del mes', order: 20, span: 8, render: () => html`<fp-month-expenses-widget></fp-month-expenses-widget>` }],
  quickActions: [{ label: 'Nuevo movimiento', icon: 'plus', href: '/movimientos/nuevo', order: 0 }],
  search: [transactionsSearch],
};
