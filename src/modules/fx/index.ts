import { html } from 'lit';
import type { AppModule, AppAlert } from '../../app/registry';
import { listAccounts } from '../accounts/service';
import { rateOn } from './service';
import './fx-view';

export const fxModule: AppModule = {
  id: 'fx',
  name: 'Cotizaciones',
  stage: 'E1',
  routes: [{ path: '/cotizaciones', title: 'Cotizaciones', render: () => html`<fp-fx></fp-fx>` }],
  nav: [{ path: '/cotizaciones', label: 'Cotizaciones', icon: 'dollar', order: 40 }],
  alerts: [
    {
      id: 'missing-usd-rate',
      async getAlerts(): Promise<AppAlert[]> {
        const hasUsd = (await listAccounts()).some((a) => a.currency === 'USD');
        if (hasUsd && !(await rateOn('USD')))
          return [{ id: 'usd-rate', level: 'info', title: 'Falta la cotización del dólar', detail: 'Sin ella, tus cuentas en USD no se suman a los totales en pesos.', action: { label: 'Cargar', href: '#/cotizaciones' } }];
        return [];
      },
    },
  ],
};
