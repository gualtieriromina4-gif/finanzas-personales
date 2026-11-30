import { html } from 'lit';
import type { AppModule, AppAlert } from '../../app/registry';
import { formatDate, today, addDays } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { buildCashflow } from './service';
import './cashflow-view';
import './widgets';

export const cashflowModule: AppModule = {
  id: 'cashflow',
  name: 'Flujo de fondos',
  stage: 'E4',
  routes: [{ path: '/flujo', title: 'Flujo de fondos', render: () => html`<fp-cashflow></fp-cashflow>` }],
  nav: [{ path: '/flujo', label: 'Flujo de fondos', icon: 'trend', order: 5 }],
  widgets: [{ id: 'cashflow', title: 'Disponible y flujo proyectado', order: 1, span: 12, render: () => html`<fp-cashflow-widget></fp-cashflow-widget>` }],
  alerts: [
    {
      id: 'cashflow-low',
      async getAlerts(): Promise<AppAlert[]> {
        const r = await buildCashflow();
        if (r.liquidAccounts === 0) return [];
        const limit = addDays(today(), 90);
        if (r.negative && r.negative.date <= limit)
          return [{ id: 'neg', level: 'danger', title: `Saldo negativo proyectado el ${formatDate(r.negative.date)}`, detail: `Quedaría en ${formatMoney(r.negative.balance)} si no cambia nada.`, action: { label: 'Ver flujo', href: '#/flujo' } }];
        if (r.cushion > 0 && r.belowCushion && r.belowCushion.date <= limit)
          return [{ id: 'cushion', level: 'warning', title: `El ${formatDate(r.belowCushion.date)} bajarías del colchón`, detail: `Saldo proyectado: ${formatMoney(r.belowCushion.balance)}.`, action: { label: 'Ver flujo', href: '#/flujo' } }];
        return [];
      },
    },
  ],
};
