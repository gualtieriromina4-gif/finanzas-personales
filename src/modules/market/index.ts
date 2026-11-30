import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { refreshIfStale } from './service';
import './market-view';

export const marketModule: AppModule = {
  id: 'market',
  name: 'Datos de mercado',
  stage: 'E6',
  routes: [{ path: '/mercado', title: 'Datos de mercado', render: () => html`<fp-market></fp-market>` }],
  nav: [{ path: '/mercado', label: 'Mercado', icon: 'trend', order: 27 }],
  // No bloquea el arranque: se actualiza en segundo plano.
  init: () => {
    void refreshIfStale();
  },
};
