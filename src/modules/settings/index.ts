import { html } from 'lit';
import type { AppModule, AppAlert } from '../../app/registry';
import { getSettings } from '../../data/settings';
import { getStorageStatus } from '../../data/storage';
import { diffDays, today, toISODate } from '../../core/dates';
import './settings-view';

export const settingsModule: AppModule = {
  id: 'settings',
  name: 'Ajustes',
  stage: 'E0',
  routes: [{ path: '/ajustes', title: 'Ajustes', render: () => html`<fp-settings></fp-settings>` }],
  nav: [{ path: '/ajustes', label: 'Ajustes', icon: 'settings', order: 1000, mobile: true }],
  alerts: [
    {
      id: 'backup-reminder',
      async getAlerts(): Promise<AppAlert[]> {
        const s = getSettings();
        const action = { label: 'Hacer backup', href: '#/ajustes' };
        if (!s.lastBackupAt)
          return [{ id: 'backup-never', level: 'warning', title: 'Todavía no hiciste ningún backup', detail: 'Tus datos están solo en este navegador.', action }];
        const days = diffDays(toISODate(new Date(s.lastBackupAt)), today());
        if (days >= s.backupReminderDays)
          return [{ id: 'backup-old', level: 'warning', title: `Último backup hace ${days} días`, detail: 'Descargá uno nuevo y guardalo fuera del dispositivo.', action }];
        return [];
      },
    },
    {
      id: 'storage-persistence',
      async getAlerts(): Promise<AppAlert[]> {
        const st = await getStorageStatus();
        if (st.supported && !st.persisted)
          return [{ id: 'storage-not-persisted', level: 'info', title: 'El almacenamiento no está protegido', detail: 'El navegador podría borrar los datos si le falta espacio.', action: { label: 'Activar', href: '#/ajustes' } }];
        return [];
      },
    },
  ],
};
