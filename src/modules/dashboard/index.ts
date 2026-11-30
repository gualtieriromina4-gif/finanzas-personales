import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import './dashboard-view';
import './widgets';

export const dashboardModule: AppModule = {
  id: 'dashboard',
  name: 'Inicio',
  stage: 'E0',
  routes: [{ path: '/', title: 'Inicio', render: () => html`<fp-dashboard></fp-dashboard>` }],
  nav: [{ path: '/', label: 'Inicio', icon: 'home', order: 0, mobile: true }],
  widgets: [
    { id: 'data-status', title: 'Tus datos', order: 900, span: 4, render: () => html`<fp-data-status-widget></fp-data-status-widget>` },
    { id: 'roadmap', title: 'Plan de desarrollo', order: 910, span: 12, render: () => html`<fp-roadmap-widget></fp-roadmap-widget>` },
  ],
};
