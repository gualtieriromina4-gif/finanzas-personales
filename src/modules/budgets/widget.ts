import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { today, monthKey } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { formatMoney } from '../../core/money';
import { monthBudgets, type MonthBudgets } from './service';
import { budgetBar, barStyles, monthElapsed } from './budgets-view';

export class FpBudgetsWidget extends LitElement {
  static properties = { d: { state: true } };
  declare d: MonthBudgets | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.d = null;
  }
  connectedCallback() {
    super.connectedCallback();
    this.load();
    const r = () => this.load();
    this.unsubs = [on('data:changed', r), on('data:replaced', r)];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }
  private async load() {
    this.d = await monthBudgets(monthKey(today()));
  }
  render() {
    const d = this.d;
    if (!d) return html`<div class="card"></div>`;
    const el = monthElapsed(d.month);
    const m0 = (c: number) => formatMoney(c, 'ARS', { decimals: 'never' });
    return html`<div class="card">
      <div class="card-head"><h2>Presupuestos</h2><a class="hint" href="#/presupuestos">Ver todos</a></div>
      ${!d.total
        ? html`<p class="empty">Todavía no tenés presupuestos. <a href="#/presupuestos">Crearlos</a> (te sugiero montos según tus gastos).</p>`
        : html`<div class="tot small"><span>Gastado <b>${m0(d.total.spent)}</b> de ${m0(d.total.budget)}</span><span class=${d.total.remaining < 0 ? 'neg' : 'pos'}>${d.total.remaining < 0 ? `${m0(-d.total.remaining)} por encima` : `quedan ${m0(d.total.remaining)}`}</span></div>
          ${budgetBar(d.total, el)}
          <div class="rows">${d.rows.slice(0, 4).map((r) => html`<a class="r" href="#/presupuestos">
            <span class="small n"><span>${r.category.name}</span><span class="muted">${Math.round(r.progress.pct)}%</span></span>
            ${budgetBar(r.progress, el)}
          </a>`)}</div>`}
    </div>`;
  }
  static styles = [
    sharedStyles,
    barStyles,
    css`
      a.hint { text-decoration: none; font-size: 12px; color: var(--text-3); }
      .tot { display: flex; justify-content: space-between; margin-bottom: 8px; }
      .rows { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }
      .r { display: flex; flex-direction: column; gap: 5px; text-decoration: none; color: inherit; }
      .n { display: flex; justify-content: space-between; }
    `,
  ];
}
customElements.define('fp-budgets-widget', FpBudgetsWidget);
