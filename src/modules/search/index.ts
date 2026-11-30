import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import './search-view';

export const searchModule: AppModule = {
  id: 'search',
  name: 'Buscador',
  stage: 'E11',
  routes: [{ path: '/buscar', title: 'Buscar', render: () => html`<fp-search></fp-search>` }],
};
