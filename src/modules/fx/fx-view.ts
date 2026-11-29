import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { today, formatDate } from '../../core/dates';
import { formatMoney, parseMoney } from '../../core/money';
import { getSettings, setSetting } from '../../data/settings';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { confirmDialog } from '../../ui/dialog';
import { ratesRepo } from './service';
import { RATE_TYPE_LABEL, type ExchangeRate, type RateType } from './model';

export class FpFx extends LitElement {
  static properties = { rates: { state: true }, date: { state: true }, type: { state: true }, value: { state: true }, error: { state: true } };
  declare rates: ExchangeRate[];
  declare date: string;
  declare type: RateType;
  declare value: string;
  declare error: string;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.rates = [];
    this.date = today();
    this.type = getSettings().defaultRateType;
    this.value = '';
    this.error = '';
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
    this.rates = (await ratesRepo.list()).sort((a, b) => b.date.localeCompare(a.date) || a.type.localeCompare(b.type));
  }

  private async add(e: Event) {
    e.preventDefault();
    const v = parseMoney(this.value);
    if (v == null || v <= 0) return void (this.error = 'Ingresá un valor válido. Ejemplo: 1.215,50');
    this.error = '';
    const existing = this.rates.find((r) => r.date === this.date && r.type === this.type && r.currency === 'USD');
    if (existing) await ratesRepo.update(existing.id, { rate: v });
    else await ratesRepo.create({ date: this.date, currency: 'USD', type: this.type, rate: v, notes: '' });
    this.value = '';
    toast('Cotización guardada', 'success');
  }

  private async onDelete(r: ExchangeRate) {
    const ok = await confirmDialog({ title: 'Eliminar cotización', message: `${RATE_TYPE_LABEL[r.type]} del ${formatDate(r.date)}: ${formatMoney(r.rate)}`, confirmLabel: 'Eliminar', danger: true });
    if (ok) await ratesRepo.remove(r.id);
  }

  render() {
    const def = getSettings().defaultRateType;
    return html`<div class="page narrow">
      <div class="page-header"><div><h1>Cotizaciones del dólar</h1><p class="sub">Se usan para valuar tus cuentas en dólares en pesos</p></div></div>

      <form class="card stack" @submit=${this.add}>
        <h2>Cargar cotización</h2>
        <div class="form-grid">
          <div class="field"><label>Fecha</label><input type="date" .value=${this.date} @change=${(e: Event) => (this.date = (e.target as HTMLInputElement).value || today())} /></div>
          <div class="field"><label>Tipo</label>
            <select @change=${(e: Event) => (this.type = (e.target as HTMLSelectElement).value as RateType)}>
              ${Object.entries(RATE_TYPE_LABEL).map(([k, l]) => html`<option value=${k} ?selected=${this.type === k}>${l}</option>`)}
            </select>
          </div>
          <div class="field"><label>Pesos por dólar</label><input inputmode="decimal" placeholder="Ej: 1.215,50" .value=${this.value} @input=${(e: Event) => (this.value = (e.target as HTMLInputElement).value)} /></div>
        </div>
        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row">
          <button class="btn primary" type="submit">Guardar</button>
          <span class="muted small">Para valuar se usa la cotización <strong>${RATE_TYPE_LABEL[def]}</strong> más reciente.</span>
          <select class="def" @change=${(e: Event) => setSetting('defaultRateType', (e.target as HTMLSelectElement).value as RateType)}>
            ${Object.entries(RATE_TYPE_LABEL).map(([k, l]) => html`<option value=${k} ?selected=${def === k}>Valuar con ${l}</option>`)}
          </select>
        </div>
      </form>

      <section class="card" style="margin-top:16px">
        <div class="card-head"><h2>Historial</h2><span class="hint">${this.rates.length}</span></div>
        ${this.rates.length === 0
          ? html`<p class="empty">Sin cotizaciones cargadas.</p>`
          : html`<table>
              <thead><tr><th>Fecha</th><th>Tipo</th><th style="text-align:right">ARS por USD</th><th></th></tr></thead>
              <tbody>${this.rates.map(
                (r) => html`<tr>
                  <td class="num">${formatDate(r.date)}</td>
                  <td>${RATE_TYPE_LABEL[r.type]} ${r.type === def ? html`<span class="badge info">valuación</span>` : null}</td>
                  <td class="num" style="text-align:right">${formatMoney(r.rate, 'ARS', { decimals: 'always' })}</td>
                  <td style="text-align:right"><button class="icon-btn" title="Eliminar" @click=${() => this.onDelete(r)}>${icon('trash', 17)}</button></td>
                </tr>`,
              )}</tbody>
            </table>`}
      </section>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      .def { width: auto; margin-left: auto; }
      td { vertical-align: middle; }
    `,
  ];
}
customElements.define('fp-fx', FpFx);
