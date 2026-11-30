import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import './widget';

export const healthModule: AppModule = {
  id: 'health',
  name: 'Salud financiera',
  stage: 'E9',
  widgets: [{ id: 'health', title: 'Salud financiera', order: 15, span: 4, render: () => html`<fp-health-widget></fp-health-widget>` }],
};
