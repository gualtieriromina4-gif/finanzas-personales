import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { formatMonth } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { money } from '../../ui/format';
import { netWorth, snapshots, type NetWorth, type Snapshot } from './service';

export class FpNetWorthWidget extends LitElement {
  static properties = { nw: { state: true }, last: { state: true } };
  declare nw: NetWorth | null;
  declare last: Snapshot | undefined;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.nw = null;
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
    const [nw, hist] = await Promise.all([netWorth(), snapshots()]);
    this.last = hist.at(-1);
    this.nw = nw;
  }
  render() {
    const nw = this.nw;
    if (!nw) return html`<div class="card"></div>`;
    const d = this.last ? nw.net - this.last.net : null;
    return html`<a class="card w" href="#/patrimonio">
      <div class="card-head"><h2>Patrimonio neto</h2><span class="hint">Ver detalle</span></div>
      <strong class="big ${nw.net < 0 ? 'neg' : ''}">${money(nw.net)}</strong>
      ${d != null ? html`<span class="small ${d >= 0 ? 'pos' : 'neg'}">${money(d, 'ARS', { signed: true })} vs. ${formatMonth(this.last!.month)}</span>` : null}
      <div class="rows">
        <div><span class="muted">Disponible</span>${money(nw.totals.liquid)}</div>
        <div><span class="muted">Inversiones</span>${money(nw.totals.investment)}</div>
        <div><span class="muted">Bienes</span>${money(nw.totals.asset)}</div>
        <div><span class="muted">Deudas y cuotas</span>${money(-nw.liabilities)}</div>
      </div>
    </a>`;
  }
  static styles = [
    sharedStyles,
    css`
      .w { display: flex; flex-direction: column; gap: 4px; text-decoration: none; color: inherit; }
      .w:hover { border-color: var(--c-primary); }
      .big { font-size: 26px; }
      .big.neg { color: var(--c-danger); }
      .rows { display: flex; flex-direction: column; margin-top: 10px; }
      .rows div { display: flex; justify-content: space-between; padding: 6px 0; border-top: 1px solid var(--border); font-size: 14px; }
    `,
  ];
}
customElements.define('fp-networth-widget', FpNetWorthWidget);
