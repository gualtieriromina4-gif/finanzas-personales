import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { on } from '../../core/events';
import { ensureSnapshots } from './service';
import { investmentsFlowProvider } from '../investments/service';
import './networth-view';
import './widgets';
import '../investments/investment-form';

export const networthModule: AppModule = {
  id: 'networth',
  name: 'Patrimonio e inversiones',
  stage: 'E5',
  routes: [
    { path: '/patrimonio', title: 'Patrimonio', render: () => html`<fp-networth></fp-networth>` },
    { path: '/inversiones/nueva', title: 'Nueva inversión', render: () => html`<fp-investment-form></fp-investment-form>` },
  ],
  nav: [{ path: '/patrimonio', label: 'Patrimonio', icon: 'layers', order: 22 }],
  widgets: [{ id: 'networth', title: 'Patrimonio neto', order: 16, span: 4, render: () => html`<fp-networth-widget></fp-networth-widget>` }],
  flows: [investmentsFlowProvider],
  async init() {
    await ensureSnapshots();
    on('data:replaced', () => void ensureSnapshots());
  },
};
