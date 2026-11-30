import { html } from 'lit';
import type { AppModule } from '../../app/registry';
import { loansFlowProvider } from './service';
import './loans-views';

export const loansModule: AppModule = {
  id: 'loans',
  name: 'Préstamos',
  stage: 'E5',
  routes: [
    { path: '/prestamos', title: 'Préstamos', render: () => html`<fp-loans></fp-loans>` },
    { path: '/prestamos/nuevo', title: 'Nuevo préstamo', render: () => html`<fp-loan-form></fp-loan-form>` },
    { path: '/prestamos/:id', title: 'Préstamo', render: (p) => html`<fp-loan-detail .loanId=${p.id}></fp-loan-detail>` },
  ],
  nav: [{ path: '/prestamos', label: 'Préstamos', icon: 'bank', order: 26 }],
  flows: [loansFlowProvider],
};
