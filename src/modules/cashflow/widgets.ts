import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { formatDate } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { money } from '../../ui/format';
import '../../ui/line-chart';
import { buildCashflow, type CashflowResult } from './service';

/** Widget principal del dashboard: disponible hoy, capacidad de compra y proyección. */
export class FpCashflowWidget extends LitElement {
  static properties = { r: { state: true } };
  declare r: CashflowResult | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.r = null;
  }
  connectedCallback() {
    super.connectedCallback();
    this.load();
    const r = () => this.load();
    this.unsubs = [on('data:changed', r), on('data:replaced', r), on('settings:changed', r)];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }
  private async load() {
    this.r = await buildCashflow();
  }
  render() {
    const r = this.r;
    if (!r) return html`<div class="card"></div>`;
    if (r.liquidAccounts === 0) return html`<div class="card"><div class="card-head"><h2>Flujo de fondos</h2></div><p class="empty">Cargá tus cuentas para ver cuánto podés gastar hoy.</p></div>`;
    const pts = r.projection.days.slice(0, 186).map((d) => ({ x: d.date, y: d.balance }));
    return html`<a class="card wrap" href="#/flujo">
      <div class="kpis">
        <div class="k main"><span class="muted small">Disponible hoy</span><strong class=${r.available.available < 0 ? 'neg' : ''}>${money(r.available.available)}</strong>
          <span class="muted small">${r.available.nextIncome ? `hasta el cobro del ${formatDate(r.available.nextIncome.date).slice(0, 5)}` : 'próximos 30 días'}</span></div>
        <div class="k"><span class="muted small">Capacidad de compra</span><strong>${money(r.capacity)}</strong></div>
        <div class="k"><span class="muted small">En 3 meses</span><strong class=${r.milestones[1].balance < 0 ? 'neg' : ''}>${money(r.milestones[1].balance)}</strong></div>
        <div class="k"><span class="muted small">En 12 meses</span><strong class=${r.milestones[3].balance < 0 ? 'neg' : ''}>${money(r.milestones[3].balance)}</strong></div>
      </div>
      <fp-line-chart .points=${pts} .threshold=${r.cushion || undefined} .height=${170}></fp-line-chart>
      ${r.warnings.length ? html`<p class="muted small note">${r.warnings[0]}</p>` : null}
    </a>`;
  }
  static styles = [
    sharedStyles,
    css`
      .wrap { display: block; text-decoration: none; color: inherit; }
      .wrap:hover { border-color: var(--c-primary); }
      .kpis { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1fr; gap: 14px; margin-bottom: 10px; }
      .k { display: flex; flex-direction: column; }
      .k strong { font-size: 19px; }
      .k.main strong { font-size: 28px; color: var(--c-primary); }
      .k strong.neg { color: var(--c-danger) !important; }
      .note { margin-top: 6px; }
      @media (max-width: 640px) {
        .kpis { grid-template-columns: 1fr 1fr; }
        .k.main { grid-column: span 2; }
        .k strong { font-size: 16px; }
      }
    `,
  ];
}
customElements.define('fp-cashflow-widget', FpCashflowWidget);
