import { html } from 'lit';
import type { AppModule, AppAlert } from '../../app/registry';
import { on } from '../../core/events';
import { today } from '../../core/dates';
import { seedHolidaysIfNeeded, invalidateHolidays, lastHolidayYear } from './service';
import './holidays-view';

export const holidaysModule: AppModule = {
  id: 'holidays',
  name: 'Feriados',
  stage: 'E2',
  routes: [{ path: '/feriados', title: 'Feriados', render: () => html`<fp-holidays></fp-holidays>` }],
  nav: [{ path: '/feriados', label: 'Feriados', icon: 'calendar', order: 45 }],
  async init() {
    await seedHolidaysIfNeeded();
    on('data:replaced', async () => {
      invalidateHolidays();
      await seedHolidaysIfNeeded();
    });
  },
  alerts: [
    {
      id: 'holidays-next-year',
      async getAlerts(): Promise<AppAlert[]> {
        const t = today();
        const y = Number(t.slice(0, 4));
        const last = await lastHolidayYear();
        if (Number(t.slice(5, 7)) >= 11 && (last ?? 0) < y + 1)
          return [{ id: 'holidays-missing', level: 'info', title: `Faltan los feriados de ${y + 1}`, detail: 'Sin ellos, los "días hábiles" del año que viene pueden quedar corridos.', action: { label: 'Cargar', href: '#/feriados' } }];
        return [];
      },
    },
  ],
};
