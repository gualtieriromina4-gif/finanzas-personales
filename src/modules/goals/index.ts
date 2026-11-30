import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { goalsSearch } from '../search/providers';
import './goals-views';
import './widgets';

export const goalsModule: AppModule = {
  id: 'goals',
  name: 'Objetivos',
  stage: 'E5',
  routes: [
    { path: '/objetivos', title: 'Objetivos', render: () => html`<fp-goals></fp-goals>` },
    { path: '/objetivos/nuevo', title: 'Nuevo objetivo', render: () => html`<fp-goal-form></fp-goal-form>` },
    { path: '/objetivos/:id', title: 'Objetivo', render: (p) => html`<fp-goal-form .goalId=${p.id}></fp-goal-form>` },
  ],
  nav: [{ path: '/objetivos', label: 'Objetivos', icon: 'check', order: 23 }],
  widgets: [{ id: 'goals', title: 'Objetivos', order: 45, span: 8, render: () => html`<fp-goals-widget></fp-goals-widget>` }],
  search: [goalsSearch],
};
