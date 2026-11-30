import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import './importer-view';

export const importerModule: AppModule = {
  id: 'importer',
  name: 'Importar extractos',
  stage: 'E8',
  routes: [{ path: '/importar', title: 'Importar extracto', render: () => html`<fp-importer></fp-importer>` }],
  nav: [{ path: '/importar', label: 'Importar', icon: 'upload', order: 11 }],
};
