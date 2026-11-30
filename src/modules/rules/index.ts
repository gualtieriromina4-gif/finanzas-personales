import { html } from 'lit';
import { collectFlows, type AppModule, type AppAlert } from '../../app/registry';
import { today, addDays, addMonthsToKey, monthKey, formatMonth } from '../../core/dates';
import { monthDiff } from '../../core/schedule';
import { listRules } from './service';
import { rulesFlowProvider } from './flows';
import { rulesSearch } from '../search/providers';
import './agenda-view';
import './rules-view';
import './rule-form';
import './widgets';

export const rulesModule: AppModule = {
  id: 'rules',
  name: 'Recurrentes',
  stage: 'E2',
  routes: [
    { path: '/agenda', title: 'Agenda', render: () => html`<fp-agenda></fp-agenda>` },
    { path: '/recurrentes', title: 'Recurrentes', render: () => html`<fp-rules></fp-rules>` },
    { path: '/recurrentes/nueva', title: 'Nueva regla', render: () => html`<fp-rule-form></fp-rule-form>` },
    { path: '/recurrentes/:id', title: 'Editar regla', render: (p) => html`<fp-rule-form .ruleId=${p.id}></fp-rule-form>` },
  ],
  nav: [
    { path: '/agenda', label: 'Agenda', icon: 'calendar', order: 15, mobile: true },
    { path: '/recurrentes', label: 'Recurrentes', icon: 'repeat', order: 16 },
  ],
  flows: [rulesFlowProvider],
  widgets: [{ id: 'upcoming', title: 'Próximos ingresos y vencimientos', order: 30, span: 8, render: () => html`<fp-upcoming-widget></fp-upcoming-widget>` }],
  alerts: [
    {
      id: 'rules-due',
      async getAlerts(): Promise<AppAlert[]> {
        const t = today();
        const items = await collectFlows(addDays(t, -62), addDays(t, 3));
        const out: AppAlert[] = [];
        const overdue = items.filter((i) => i.status === 'overdue');
        if (overdue.length)
          out.push({ id: 'overdue', level: 'warning', title: `${overdue.length} previsto${overdue.length > 1 ? 's' : ''} sin confirmar`, detail: overdue.slice(0, 3).map((i) => i.title).join(', ') + (overdue.length > 3 ? '…' : ''), action: { label: 'Revisar', href: '#/agenda' } });
        const soon = items.filter((i) => i.status === 'pending' && i.direction === 'out');
        if (soon.length)
          out.push({ id: 'due-soon', level: 'danger', title: `Vencimientos en los próximos 3 días`, detail: soon.map((i) => i.title).join(', '), action: { label: 'Ver', href: '#/agenda' } });
        const m = monthKey(t);
        for (const r of await listRules()) {
          if (!r.active || !r.endMonth || r.adjustment?.kind === 'deposit' || r.adjustment?.kind === 'linked') continue;
          const left = monthDiff(m, r.endMonth);
          if (left >= 0 && left <= 6)
            out.push({ id: `end-${r.id}`, level: 'info', title: `${r.name}: termina en ${formatMonth(r.endMonth)}`, detail: left === 0 ? 'Este es el último mes.' : `Faltan ${left} mes${left > 1 ? 'es' : ''}. Revisá la renovación (${formatMonth(addMonthsToKey(r.endMonth, 1))} en adelante no está prevista).`, action: { label: 'Ver regla', href: `#/recurrentes/${r.id}` } });
        }
        return out;
      },
    },
  ],
  search: [rulesSearch],
};
