import { html } from 'lit';
import type { AppModule, AppAlert } from '../../app/registry';
import { on } from '../../core/events';
import { listCards, cardOverview, syncInstallments } from './service';
import { cardsFlowProvider } from './flows';
import './cards-view';
import './card-form';
import './statement-view';
import './card-detail';
import './plan-form';
import './widgets';

export const cardsModule: AppModule = {
  id: 'cards',
  name: 'Tarjetas',
  stage: 'E3',
  routes: [
    { path: '/tarjetas', title: 'Tarjetas', render: () => html`<fp-cards></fp-cards>` },
    { path: '/tarjetas/nueva', title: 'Nueva tarjeta', render: () => html`<fp-card-form></fp-card-form>` },
    { path: '/tarjetas/resumen', title: 'Cargar desde el resumen', render: () => html`<fp-card-statement></fp-card-statement>` },
    { path: '/tarjetas/:id/editar', title: 'Editar tarjeta', render: (p) => html`<fp-card-form .cardId=${p.id}></fp-card-form>` },
    { path: '/tarjetas/:id', title: 'Tarjeta', render: (p) => html`<fp-card-detail .cardId=${p.id}></fp-card-detail>` },
    { path: '/cuotas/nueva', title: 'Compra en cuotas', render: () => html`<fp-plan-form></fp-plan-form>` },
    { path: '/cuotas/:id', title: 'Compra en cuotas', render: (p) => html`<fp-plan-form .planId=${p.id}></fp-plan-form>` },
  ],
  nav: [{ path: '/tarjetas', label: 'Tarjetas', icon: 'wallet', order: 25 }],
  widgets: [{ id: 'cards', title: 'Tarjetas', order: 21, span: 4, render: () => html`<fp-cards-widget></fp-cards-widget>` }],
  flows: [cardsFlowProvider],
  async init() {
    await syncInstallments();
    on('data:replaced', () => void syncInstallments());
    // Si la app queda abierta varios días, registrar las cuotas al volver a ella.
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void syncInstallments());
  },
  alerts: [
    {
      id: 'cards-limit',
      async getAlerts(): Promise<AppAlert[]> {
        const out: AppAlert[] = [];
        for (const cw of await listCards()) {
          const o = await cardOverview(cw);
          if (o.card.limit > 0 && o.available < 0)
            out.push({ id: `limit-${o.card.id}`, level: 'warning', title: `${o.account.name}: superaste el límite`, detail: 'La deuda más las cuotas a vencer superan el límite de compra.', action: { label: 'Ver', href: `#/tarjetas/${o.card.id}` } });
        }
        return out;
      },
    },
  ],
};
