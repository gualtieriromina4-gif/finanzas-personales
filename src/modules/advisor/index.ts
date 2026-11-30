import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import './advisor-views';
import './widget';

export const advisorModule: AppModule = {
  id: 'advisor',
  name: 'Asesor financiero',
  stage: 'E6',
  routes: [
    { path: '/asesor', title: 'Asesor financiero', render: () => html`<fp-advisor></fp-advisor>` },
    { path: '/asesor/perfil', title: 'Perfil de inversora', render: () => html`<fp-advisor-profile></fp-advisor-profile>` },
    { path: '/glosario', title: 'Glosario', render: () => html`<fp-glossary></fp-glossary>` },
  ],
  nav: [{ path: '/asesor', label: 'Asesor', icon: 'shield', order: 24 }],
  widgets: [{ id: 'advisor', title: 'Asesor', order: 31, span: 4, render: () => html`<fp-advisor-widget></fp-advisor-widget>` }],
};
