import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import './reports-view';

export const reportsModule: AppModule = {
  id: 'reports',
  name: 'Informes',
  stage: 'E13',
  routes: [{ path: '/informes', title: 'Informes', render: () => html`<fp-reports></fp-reports>` }],
  nav: [{ path: '/informes', label: 'Informes', icon: 'report', order: 21 }],
};
