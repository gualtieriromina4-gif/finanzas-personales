import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { budgetAlerts } from './service';
import './budgets-view';
import './widget';

export const budgetsModule: AppModule = {
  id: 'budgets',
  name: 'Presupuestos',
  stage: 'E10',
  routes: [{ path: '/presupuestos', title: 'Presupuestos', render: () => html`<fp-budgets></fp-budgets>` }],
  nav: [{ path: '/presupuestos', label: 'Presupuestos', icon: 'pie', order: 15 }],
  widgets: [{ id: 'budgets', title: 'Presupuestos', order: 22, span: 4, render: () => html`<fp-budgets-widget></fp-budgets-widget>` }],
  alerts: [{ id: 'budgets', getAlerts: budgetAlerts }],
};
