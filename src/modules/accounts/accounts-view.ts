import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { today, formatDate } from '../../core/dates';
import { formatMoney } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { accountSummary, accountsRepo, nextOrder, type AccountSummary } from './service';
import { KIND_LABEL, KIND_ORDER, SUBTYPES, SUGGESTED_ACCOUNTS } from './model';

export class FpAccounts extends LitElement {
  static properties = { data: { state: true }, picked: { state: true } };
  declare data: AccountSummary | null;
  declare picked: Set<number>;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.data = null;
    this.picked = new Set(SUGGESTED_ACCOUNTS.map((_, i) => i));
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
    this.data = await accountSummary();
  }

  private toggle(i: number) {
    const s = new Set(this.picked);
    s.has(i) ? s.delete(i) : s.add(i);
    this.picked = s;
  }

  private async createSuggested() {
    let order = await nextOrder();
    for (const i of [...this.picked].sort((a, b) => a - b)) {
      const s = SUGGESTED_ACCOUNTS[i];
      await accountsRepo.create({
        name: s.name, subtype: s.subtype, kind: SUBTYPES[s.subtype].kind, institution: '', currency: s.currency,
        openingBalance: 0, openingDate: today(), color: s.color, order: order++, archived: false, notes: '',
      });
    }
    toast(`${this.picked.size} cuentas creadas. Cargá el saldo inicial de cada una.`, 'success');
  }

  render() {
    const d = this.data;
    if (!d) return html`<div class="page"></div>`;
    const net = d.totalsARS.liquid + d.totalsARS.investment + d.totalsARS.asset - d.totalsARS.liability;
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Cuentas</h1><p class="sub">Saldos al ${formatDate(today())}</p></div>
        <div class="row">
          <a class="btn" href="#/tarjetas">${icon('wallet', 17)} Tarjetas</a>
          <a class="btn" href="#/importar">${icon('upload', 17)} Actualizar con extracto o foto</a>
          <a class="btn primary" href="#/cuentas/nueva">${icon('plus', 17)} Nueva cuenta</a>
        </div>
      </div>

      ${d.accounts.length === 0 ? this.renderSuggestions() : html`
        <div class="totals">
          ${KIND_ORDER.filter((k) => d.accounts.some((a) => a.kind === k)).map(
            (k) => html`<div class="card tot"><span class="muted small">${KIND_LABEL[k]}</span><strong>${money(d.totalsARS[k])}</strong></div>`,
          )}
          <div class="card tot net"><span class="small">Neto (activos − deudas)</span><strong>${money(net)}</strong></div>
        </div>
        ${d.missingRate ? html`<p class="warn small">${icon('alert', 16)} Hay cuentas en dólares sin cotización cargada: no se suman a los totales. <a href="#/cotizaciones">Cargar cotización</a></p>` : d.usdRate ? html`<p class="muted small rate">Dólares valuados a ${formatMoney(d.usdRate)} (${formatDate(d.usdRateDate!)}). <a href="#/cotizaciones">Cotizaciones</a></p>` : null}

        <div class="groups">
          ${KIND_ORDER.filter((k) => d.accounts.some((a) => a.kind === k)).map(
            (k) => html`<section class="card">
              <div class="card-head"><h2>${KIND_LABEL[k]}</h2></div>
              ${d.accounts.filter((a) => a.kind === k).map(
                (a) => html`<a class="list-row" href="#/cuentas/${a.id}">
                  <span class="dot" style="background:${a.color}"></span>
                  <div class="main"><span class="t">${a.name}</span><span class="s">${SUBTYPES[a.subtype].label}${a.currency !== 'ARS' ? ` · ${a.currency}` : ''}</span></div>
                  <span class="amt ${(d.balances.get(a.id) ?? 0) < 0 && k !== 'liability' ? 'neg' : ''}">${money(d.balances.get(a.id) ?? 0, a.currency)}</span>
                </a>`,
              )}
            </section>`,
          )}
        </div>`}
    </div>`;
  }

  private renderSuggestions() {
    return html`<section class="card">
      <div class="card-head"><h2>Empezá con tus cuentas</h2></div>
      <p class="muted small" style="margin-bottom:12px">Marcá las que usás y las creo de una vez. Después cargás el saldo inicial de cada una.</p>
      <div class="sugg">
        ${SUGGESTED_ACCOUNTS.map(
          (s, i) => html`<label class="chk"><input type="checkbox" .checked=${this.picked.has(i)} @change=${() => this.toggle(i)} />
            <span class="dot" style="background:${s.color}"></span>${s.name}${s.currency === 'USD' ? html` <span class="badge">USD</span>` : null}</label>`,
        )}
      </div>
      <div class="row" style="margin-top:16px">
        <button class="btn primary" ?disabled=${this.picked.size === 0} @click=${this.createSuggested}>Crear ${this.picked.size} cuentas</button>
        <a class="btn" href="#/cuentas/nueva">Crear una a mano</a>
      </div>
    </section>`;
  }

  static styles = [
    sharedStyles,
    css`
      .totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 12px; }
      .tot { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; }
      .tot strong { font-size: 19px; }
      .tot.net { background: var(--c-primary-soft); border-color: transparent; }
      .tot.net span { color: var(--c-primary); font-weight: 600; }
      .groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 16px; margin-top: 8px; }
      .warn { color: var(--c-warning); display: flex; gap: 6px; align-items: center; margin: 4px 0 12px; }
      .rate { margin: 4px 0 12px; }
      .sugg { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 6px; }
      .chk { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 9px; cursor: pointer; }
      .chk input { width: 17px; height: 17px; min-height: 0; margin: 0; accent-color: var(--c-primary); }
      @media (max-width: 640px) { .groups { grid-template-columns: 1fr; } }
    `,
  ];
}
customElements.define('fp-accounts', FpAccounts);
