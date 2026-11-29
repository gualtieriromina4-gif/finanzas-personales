import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { sharedStyles } from '../../ui/shared-styles';
import { money } from '../../ui/format';
import { accountSummary, type AccountSummary } from './service';
import { KIND_LABEL } from './model';

/** Widget del dashboard: saldo por cuenta (solo disponibles). */
export class FpBalancesWidget extends LitElement {
  static properties = { d: { state: true } };
  declare d: AccountSummary | null;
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
    this.d = await accountSummary();
  }

  render() {
    const d = this.d;
    if (!d) return html`<div class="card"></div>`;
    const liquid = d.accounts.filter((a) => a.kind === 'liquid');
    const shown = liquid.filter((a) => (d.balances.get(a.id) ?? 0) !== 0);
    const zero = liquid.length - shown.length;
    return html`<div class="card">
      <div class="card-head"><h2>Saldo por cuenta</h2><a class="hint" href="#/cuentas">Ver todas</a></div>
      ${liquid.length === 0
        ? html`<p class="empty">Todavía no cargaste cuentas.<br /><br /><a class="btn primary" href="#/cuentas">Crear cuentas</a></p>`
        : html`
            <div class="total"><span class="muted small">${KIND_LABEL.liquid}${d.missingRate ? ' (sin USD: falta cotización)' : ''}</span><strong>${money(d.totalsARS.liquid)}</strong></div>
            ${shown.map(
              (a) => html`<a class="list-row" href="#/cuentas/${a.id}">
                <span class="dot" style="background:${a.color}"></span>
                <div class="main"><span class="t">${a.name}</span></div>
                <span class="amt ${(d.balances.get(a.id) ?? 0) < 0 ? 'neg' : ''}">${money(d.balances.get(a.id) ?? 0, a.currency)}</span>
              </a>`,
            )}
            ${zero ? html`<a class="zero muted small" href="#/cuentas">+ ${zero} cuenta${zero > 1 ? 's' : ''} en $ 0</a>` : null}
            ${d.totalsARS.liability ? html`<div class="debt"><span class="muted small">Deudas (tarjetas y préstamos)</span>${money(d.totalsARS.liability)}</div>` : null}
          `}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      a.hint { text-decoration: none; }
      .total { display: flex; flex-direction: column; margin-bottom: 6px; }
      .total strong { font-size: 24px; }
      .list-row { padding: 8px 2px; }
      .zero { display: block; padding: 8px 2px 0; text-decoration: none; }
      .debt { display: flex; justify-content: space-between; align-items: center; padding-top: 10px; margin-top: 4px; border-top: 1px dashed var(--border); }
    `,
  ];
}
customElements.define('fp-balances-widget', FpBalancesWidget);
