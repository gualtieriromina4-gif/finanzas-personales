import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import './inbox-view';

export const inboxModule: AppModule = {
  id: 'inbox',
  name: 'Cargar resúmenes',
  stage: 'E17',
  routes: [{ path: '/cargar', title: 'Cargar resúmenes', render: () => html`<fp-inbox></fp-inbox>` }],
  nav: [{ path: '/cargar', label: 'Cargar resúmenes', icon: 'upload', order: 0.5, mobile: true }],
  widgets: [{ id: 'inbox', title: 'Cargar resúmenes', order: 0.1, span: 12, render: () => html`<fp-inbox-widget></fp-inbox-widget>` }],
};
