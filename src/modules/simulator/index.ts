import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import './simulator-view';

export const simulatorModule: AppModule = {
  id: 'simulator',
  name: 'Simulador de estrategias',
  stage: 'E7',
  routes: [{ path: '/simulador', title: 'Simulador', render: () => html`<fp-simulator></fp-simulator>` }],
  nav: [{ path: '/simulador', label: 'Simulador', icon: 'chart', order: 24.5 }],
};
