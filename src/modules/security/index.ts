import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { autoBackupIfDue, getAutoConfig, folderSupported } from './service';
import './security-view';
import './onboarding-widget';

export const securityModule: AppModule = {
  id: 'security',
  name: 'Seguridad',
  stage: 'E14',
  routes: [{ path: '/seguridad', title: 'Seguridad y backups', render: () => html`<fp-security></fp-security>` }],
  nav: [{ path: '/seguridad', label: 'Seguridad', icon: 'shield', order: 990 }],
  widgets: [{ id: 'onboarding', title: 'Primeros pasos', order: 0.5, span: 4, render: () => html`<fp-onboarding></fp-onboarding>` }],
  alerts: [
    {
      id: 'auto-backup',
      async getAlerts() {
        if (!folderSupported()) return [];
        const c = await getAutoConfig();
        if (!c.enabled || !c.folderName) return [];
        const last = c.lastRun ? new Date(c.lastRun).getTime() : 0;
        if (Date.now() - last < (c.everyDays + 1) * 86_400_000) return [];
        return [{ id: 'auto-backup-due', level: 'warning' as const, title: 'El backup automático está pendiente', detail: 'El navegador pide confirmar el permiso de la carpeta.', action: { label: 'Hacer backup', href: '#/seguridad' } }];
      },
    },
  ],
  init() {
    // Sin bloquear el arranque: si toca, guarda el backup automático en la carpeta elegida.
    setTimeout(() => void autoBackupIfDue().catch(() => {}), 1500);
  },
};
