import { html } from 'lit';
import type { AppModule, AppAlert } from '../../app/registry';
import { othersCount, listCategoryRules } from './service';
import './organize-view';

export const organizeModule: AppModule = {
  id: 'organize',
  name: 'Ordenar movimientos',
  stage: 'E15',
  routes: [{ path: '/ordenar', title: 'Ordenar movimientos', render: () => html`<fp-organize></fp-organize>` }],
  nav: [{ path: '/ordenar', label: 'Ordenar', icon: 'wand', order: 10.5 }],
  alerts: [
    {
      id: 'others',
      async getAlerts(): Promise<AppAlert[]> {
        const n = await othersCount(3);
        if (n < 5) return [];
        return [{ id: 'others-many', level: 'info', title: `${n} movimientos sin categoría en los últimos 3 meses`, detail: 'Están en "Otros". Ordenarlos mejora los presupuestos, los informes y el asesor.', action: { label: 'Ordenar', href: '#/ordenar' } }];
      },
    },
  ],
  search: [
    {
      id: 'category-rules',
      label: 'Reglas de categoría',
      async search(q: string) {
        const { fold } = await import('../../core/search');
        const f = fold(q).trim();
        if (f.length < 3) return [];
        return (await listCategoryRules())
          .filter((r) => fold(r.pattern).includes(f) || f.includes(fold(r.pattern)))
          .slice(0, 5)
          .map((r) => ({ id: `crule:${r.id}`, title: `Regla "${r.pattern}"`, subtitle: 'Regla automática de categoría', href: '#/ordenar?tab=reglas', icon: 'wand', score: 1 }));
      },
    },
  ],
};
