import { LitElement, html, css } from 'lit';
import { toast } from '../../core/events';
import { today, addDays, formatDate } from '../../core/dates';
import { parseMoney, type Currency } from '../../core/money';
import { fixedTermInterest, teaFromTna } from '../../core/finance';
import { INSTRUMENTS, instrument, RISK_LABEL, type InstrumentClass } from '../../core/instruments';
import { sharedStyles } from '../../ui/shared-styles';
import { back, money } from '../../ui/format';
import { listAccounts } from '../accounts/service';
import type { Account } from '../accounts/model';
import { createFixedTerm, createInvestment } from './service';

export class FpInvestmentForm extends LitElement {
  static properties = { mode: { state: true }, f: { state: true }, error: { state: true }, ready: { state: true } };
  declare mode: 'pf' | 'other';
  declare error: string;
  declare ready: boolean;
  declare f: { name: string; from: string; amount: string; date: string; tna: string; days: number; payout: string; instrument: InstrumentClass; currency: Currency; institution: string; source: 'transfer' | 'existing' };
  private liquid: Account[] = [];

  constructor() {
    super();
    this.mode = 'pf';
    this.error = '';
    this.ready = false;
    this.f = { name: '', from: '', amount: '', date: today(), tna: '', days: 30, payout: '', instrument: 'cedears', currency: 'ARS', institution: '', source: 'transfer' };
  }
  async connectedCallback() {
    super.connectedCallback();
    this.liquid = await listAccounts();
    this.liquid = this.liquid.filter((a) => a.kind === 'liquid');
    const first = this.liquid.find((a) => a.currency === 'ARS')?.id ?? '';
    this.f = { ...this.f, from: first, payout: first };
    this.ready = true;
  }
  private set(p: Partial<FpInvestmentForm['f']>) {
    this.f = { ...this.f, ...p };
  }

  private async save(e: Event) {
    e.preventDefault();
    const f = this.f;
    const amount = parseMoney(f.amount);
    if (amount == null || amount <= 0) return void (this.error = 'Importe inválido.');
    if (this.mode === 'pf') {
      const tna = Number(f.tna.replace(',', '.'));
      if (!tna || tna <= 0) return void (this.error = 'Indicá la TNA.');
      if (!f.from || !f.payout) return void (this.error = 'Elegí las cuentas.');
      const name = f.name.trim() || `Plazo fijo ${this.liquid.find((a) => a.id === f.from)?.name ?? ''} ${formatDate(addDays(f.date, f.days)).slice(0, 5)}`.trim();
      await createFixedTerm({ name, fromAccountId: f.from, amount, date: f.date, tna, days: f.days, payoutAccountId: f.payout });
      toast('Plazo fijo registrado: su vencimiento ya está en la Agenda', 'success');
    } else {
      if (!f.name.trim()) return void (this.error = 'Poné un nombre (ej: CEDEARs IOL).');
      const tna = f.tna.trim() ? Number(f.tna.replace(',', '.')) : null;
      await createInvestment({ name: f.name.trim(), instrument: f.instrument, currency: f.currency, institution: f.institution.trim(), tna, fromAccountId: f.source === 'transfer' ? f.from : null, amount, date: f.date });
      toast('Inversión registrada', 'success');
    }
    location.replace('#/patrimonio');
  }

  render() {
    if (!this.ready) return html`<div class="page"></div>`;
    const f = this.f;
    const v = (e: Event) => (e.target as HTMLInputElement).value;
    const amount = parseMoney(f.amount) ?? 0;
    const tna = Number(f.tna.replace(',', '.')) || 0;
    const def = instrument(f.instrument);
    const fromOpts = this.liquid.filter((a) => this.mode === 'pf' ? a.currency === 'ARS' : a.currency === f.currency);
    return html`<div class="page narrow">
      <div class="page-header"><h1>Nueva inversión</h1></div>
      <div class="seg tabs"><button class=${this.mode === 'pf' ? 'on' : ''} @click=${() => (this.mode = 'pf')}>Plazo fijo</button><button class=${this.mode === 'other' ? 'on' : ''} @click=${() => (this.mode = 'other')}>Otra inversión</button></div>
      <form class="card stack" @submit=${this.save}>
        ${this.mode === 'pf'
          ? html`<div class="form-grid">
                <div class="field"><label>Desde la cuenta</label><select @change=${(e: Event) => this.set({ from: v(e) })}>${fromOpts.map((a) => html`<option value=${a.id} ?selected=${a.id === f.from}>${a.name}</option>`)}</select></div>
                <div class="field"><label>Capital ($)</label><input inputmode="decimal" .value=${f.amount} @input=${(e: Event) => this.set({ amount: v(e) })} /></div>
                <div class="field"><label>TNA (%)</label><input inputmode="decimal" placeholder="Ej: 24" .value=${f.tna} @input=${(e: Event) => this.set({ tna: v(e) })} /></div>
                <div class="field"><label>Plazo (días)</label><select @change=${(e: Event) => this.set({ days: Number(v(e)) })}>${[30, 35, 45, 60, 90, 180, 365].map((d) => html`<option value=${d} ?selected=${f.days === d}>${d} días</option>`)}</select></div>
                <div class="field"><label>Fecha de constitución</label><input type="date" .value=${f.date} @change=${(e: Event) => this.set({ date: v(e) || today() })} /></div>
                <div class="field"><label>Al vencer se acredita en</label><select @change=${(e: Event) => this.set({ payout: v(e) })}>${fromOpts.map((a) => html`<option value=${a.id} ?selected=${a.id === f.payout}>${a.name}</option>`)}</select></div>
                <div class="field"><label>Nombre (opcional)</label><input .value=${f.name} placeholder="Ej: PF Galicia enero" @input=${(e: Event) => this.set({ name: v(e) })} /></div>
              </div>
              ${amount && tna
                ? html`<div class="calc">
                    <div><span class="muted small">Vence</span><strong>${formatDate(addDays(f.date, f.days))}</strong></div>
                    <div><span class="muted small">Interés</span><strong class="pos">${money(fixedTermInterest(amount, tna, f.days))}</strong></div>
                    <div><span class="muted small">Cobrás</span><strong>${money(amount + fixedTermInterest(amount, tna, f.days))}</strong></div>
                    <div><span class="muted small">TEA (renovando)</span><strong>${teaFromTna(tna, 365 / f.days).toFixed(1)}%</strong></div>
                  </div>`
                : null}
              <p class="muted small">Se registra como transferencia a una cuenta "Plazo fijo". El vencimiento aparece en la Agenda y en el flujo de fondos; al confirmarlo, vuelve el capital y el interés se registra como ingreso.</p>`
          : html`<div class="form-grid">
                <div class="field"><label>Instrumento</label><select @change=${(e: Event) => { const c = v(e) as InstrumentClass; this.set({ instrument: c, currency: instrument(c)?.currency === 'USD' && c === 'usd' ? 'USD' : f.currency }); }}>${INSTRUMENTS.filter((i) => i.id !== 'cuenta' && i.id !== 'plazo_fijo').map((i) => html`<option value=${i.id} ?selected=${f.instrument === i.id}>${i.label}</option>`)}</select></div>
                <div class="field"><label>Nombre</label><input .value=${f.name} placeholder="Ej: CEDEARs IOL" @input=${(e: Event) => this.set({ name: v(e) })} /></div>
                <div class="field"><label>Entidad / broker</label><input .value=${f.institution} placeholder="Ej: IOL" @input=${(e: Event) => this.set({ institution: v(e) })} /></div>
                <div class="field"><label>Moneda en que la valuás</label><select @change=${(e: Event) => this.set({ currency: v(e) as Currency })}><option value="ARS" ?selected=${f.currency === 'ARS'}>Pesos</option><option value="USD" ?selected=${f.currency === 'USD'}>Dólares</option></select></div>
                <div class="field"><label>¿Cómo la cargo?</label><select @change=${(e: Event) => this.set({ source: v(e) as 'transfer' })}><option value="transfer" ?selected=${f.source === 'transfer'}>Aporte nuevo desde una cuenta</option><option value="existing" ?selected=${f.source === 'existing'}>Ya la tengo: cargar valor actual</option></select></div>
                ${f.source === 'transfer'
                  ? html`<div class="field"><label>Desde</label><select @change=${(e: Event) => this.set({ from: v(e) })}>${fromOpts.map((a) => html`<option value=${a.id} ?selected=${a.id === f.from}>${a.name}</option>`)}</select>${fromOpts.length ? null : html`<span class="help">No hay cuentas en ${f.currency}.</span>`}</div>`
                  : null}
                <div class="field"><label>${f.source === 'transfer' ? 'Importe aportado' : 'Valor actual'} (${f.currency})</label><input inputmode="decimal" .value=${f.amount} @input=${(e: Event) => this.set({ amount: v(e) })} /></div>
                <div class="field"><label>Fecha</label><input type="date" .value=${f.date} @change=${(e: Event) => this.set({ date: v(e) || today() })} /></div>
                <div class="field"><label>Rendimiento esperado TNA % (opcional)</label><input inputmode="decimal" .value=${f.tna} @input=${(e: Event) => this.set({ tna: v(e) })} /></div>
              </div>
              ${def ? html`<div class="explain"><strong>${def.label}</strong> · riesgo ${RISK_LABEL[def.risk].toLowerCase()} · horizonte sugerido ${def.minHorizonMonths ? `${def.minHorizonMonths} meses o más` : 'cualquiera'}<br />${def.explain}</div>` : null}
              <p class="muted small">El valor de mercado lo actualizás cuando quieras desde Patrimonio → "Actualizar valor".</p>`}
        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row"><button class="btn primary" type="submit">Guardar</button><button class="btn" type="button" @click=${() => back('/patrimonio')}>Cancelar</button></div>
      </form>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      .tabs { margin-bottom: 14px; }
      .calc { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; background: var(--surface-2); padding: 12px; border-radius: var(--radius-sm); }
      .calc div { display: flex; flex-direction: column; }
      .explain { background: var(--c-info-soft); color: var(--text); padding: 12px; border-radius: var(--radius-sm); font-size: 14px; }
    `,
  ];
}
customElements.define('fp-investment-form', FpInvestmentForm);
