import { LitElement, html, css } from 'lit';
import { toast } from '../../core/events';
import { today } from '../../core/dates';
import { formatMoney, parseMoney, type Currency } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { back } from '../../ui/format';
import { confirmDialog } from '../../ui/dialog';
import { accountsRepo, nextOrder } from './service';
import { accountHasMovements } from '../transactions/service';
import { ACCOUNT_COLORS, SUBTYPES, KIND_LABEL, type Account, type AccountSubtype } from './model';
import { INSTRUMENTS, instrument, type InstrumentClass } from '../../core/instruments';

export class FpAccountForm extends LitElement {
  static properties = { accountId: { type: String }, a: { state: true }, error: { state: true }, balanceText: { state: true }, capText: { state: true } };
  declare accountId: string;
  declare a: Omit<Account, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'rev'> | null;
  declare error: string;
  declare balanceText: string;
  declare capText: string;

  constructor() {
    super();
    this.accountId = '';
    this.a = null;
    this.error = '';
    this.balanceText = '0';
    this.capText = '';
  }

  async connectedCallback() {
    super.connectedCallback();
    if (this.accountId) {
      const acc = await accountsRepo.get(this.accountId);
      if (!acc) return void (this.error = 'La cuenta no existe.');
      this.a = { ...acc };
    } else {
      this.a = { name: '', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 0, openingDate: today(), color: ACCOUNT_COLORS[0], order: await nextOrder(), archived: false, notes: '' };
    }
    this.balanceText = formatMoney(this.a.openingBalance, 'ARS', { symbol: false });
    this.capText = this.a.instrument?.cap ? formatMoney(this.a.instrument.cap, 'ARS', { symbol: false }) : '';
  }

  private set<K extends keyof NonNullable<FpAccountForm['a']>>(k: K, v: NonNullable<FpAccountForm['a']>[K]) {
    this.a = { ...this.a!, [k]: v };
  }

  private async save(e: Event) {
    e.preventDefault();
    const a = this.a!;
    const bal = parseMoney(this.balanceText);
    if (!a.name.trim()) return void (this.error = 'Poné un nombre.');
    if (bal == null) return void (this.error = 'Saldo inicial inválido. Ejemplo: 150.000,50');
    let ins = a.instrument ?? null;
    if (ins) {
      const cap = this.capText.trim() ? parseMoney(this.capText) : null;
      ins = { ...ins, cap };
    }
    const data = { ...a, name: a.name.trim(), kind: SUBTYPES[a.subtype].kind, openingBalance: bal, instrument: ins };
    if (this.accountId) await accountsRepo.update(this.accountId, data);
    else await accountsRepo.create(data);
    toast('Cuenta guardada', 'success');
    back('/cuentas');
  }

  private async archive() {
    const ok = await confirmDialog({
      title: this.a!.archived ? 'Reactivar cuenta' : 'Archivar cuenta',
      message: this.a!.archived ? 'La cuenta vuelve a aparecer en listas y totales.' : 'La cuenta deja de aparecer en listas y totales. Sus movimientos y su historial se conservan.',
      confirmLabel: this.a!.archived ? 'Reactivar' : 'Archivar',
    });
    if (!ok) return;
    await accountsRepo.update(this.accountId, { archived: !this.a!.archived });
    toast(this.a!.archived ? 'Cuenta reactivada' : 'Cuenta archivada', 'success');
    location.hash = '#/cuentas';
  }

  private async onDelete() {
    if (await accountHasMovements(this.accountId)) {
      toast('Tiene movimientos: archivala en lugar de eliminarla.', 'warning');
      return;
    }
    const ok = await confirmDialog({ title: 'Eliminar cuenta', message: 'La cuenta no tiene movimientos. Se elimina (queda en el historial de cambios).', confirmLabel: 'Eliminar', danger: true });
    if (!ok) return;
    await accountsRepo.remove(this.accountId);
    toast('Cuenta eliminada', 'success');
    location.hash = '#/cuentas';
  }

  render() {
    const a = this.a;
    if (!a) return html`<div class="page">${this.error ? html`<p class="error">${this.error}</p>` : null}</div>`;
    const kind = SUBTYPES[a.subtype].kind;
    return html`<div class="page narrow">
      <div class="page-header"><h1>${this.accountId ? 'Editar cuenta' : 'Nueva cuenta'}</h1></div>
      <form class="card stack" @submit=${this.save}>
        <div class="form-grid">
          <div class="field"><label>Nombre</label><input .value=${a.name} @input=${(e: Event) => this.set('name', (e.target as HTMLInputElement).value)} placeholder="Ej: Galicia" required /></div>
          <div class="field"><label>Tipo</label>
            <select @change=${(e: Event) => this.set('subtype', (e.target as HTMLSelectElement).value as AccountSubtype)}>
              ${(['liquid', 'investment', 'asset', 'liability'] as const).map(
                (k) => html`<optgroup label=${KIND_LABEL[k]}>
                  ${Object.entries(SUBTYPES).filter(([, v]) => v.kind === k).map(([key, v]) => html`<option value=${key} ?selected=${a.subtype === key}>${v.label}</option>`)}
                </optgroup>`,
              )}
            </select>
          </div>
          <div class="field"><label>Moneda</label>
            <select @change=${(e: Event) => this.set('currency', (e.target as HTMLSelectElement).value as Currency)}>
              <option value="ARS" ?selected=${a.currency === 'ARS'}>Pesos (ARS)</option>
              <option value="USD" ?selected=${a.currency === 'USD'}>Dólares (USD)</option>
            </select>
          </div>
          <div class="field"><label>Banco / entidad (opcional)</label><input .value=${a.institution} @input=${(e: Event) => this.set('institution', (e.target as HTMLInputElement).value)} /></div>
          <div class="field"><label>${kind === 'liability' ? 'Deuda inicial' : 'Saldo inicial'} (${a.currency})</label>
            <input inputmode="decimal" .value=${this.balanceText} @input=${(e: Event) => (this.balanceText = (e.target as HTMLInputElement).value)} />
            <span class="help">${kind === 'liability' ? 'Lo que debés a esa fecha.' : 'Lo que había en la cuenta a esa fecha.'}</span>
          </div>
          <div class="field"><label>Fecha del saldo inicial</label><input type="date" .value=${a.openingDate} @change=${(e: Event) => this.set('openingDate', (e.target as HTMLInputElement).value)} /></div>
        </div>
        <div class="field"><label>Color</label>
          <div class="colors">${ACCOUNT_COLORS.map((c) => html`<button type="button" class="sw ${a.color === c ? 'on' : ''}" style="background:${c}" @click=${() => this.set('color', c)} aria-label=${c}></button>`)}</div>
        </div>
        ${kind === 'liquid' || kind === 'investment'
          ? html`<div class="form-grid">
              <div class="field"><label>¿Rinde intereses o es una inversión?</label>
                <select @change=${(e: Event) => { const c = (e.target as HTMLSelectElement).value; this.set('instrument', c ? { ...(a.instrument ?? {}), class: c as InstrumentClass } : null); }}>
                  <option value="" ?selected=${!a.instrument}>${kind === 'liquid' ? 'No rinde (cuenta común)' : 'Sin especificar'}</option>
                  ${INSTRUMENTS.filter((i) => i.id !== 'cuenta' && (kind === 'liquid' ? ['remunerada', 'money_market', 'usd'].includes(i.id) : true)).map((i) => html`<option value=${i.id} ?selected=${a.instrument?.class === i.id}>${i.label}</option>`)}
                </select>
                ${a.instrument ? html`<span class="help">${instrument(a.instrument.class)?.explain}</span>` : null}
              </div>
              ${a.instrument
                ? html`<div class="field"><label>TNA % (actual o esperada)</label><input inputmode="decimal" .value=${a.instrument.tna != null ? String(a.instrument.tna) : ''} @input=${(e: Event) => { const t = (e.target as HTMLInputElement).value.replace(',', '.'); this.set('instrument', { ...a.instrument!, tna: t ? Number(t) : null }); }} /><span class="help">La usa el asesor; actualizala cuando cambie.</span></div>`
                : null}
              ${a.instrument?.class === 'remunerada'
                ? html`<div class="field"><label>Tope que remunera ($) (opcional)</label><input inputmode="decimal" .value=${this.capText} @input=${(e: Event) => (this.capText = (e.target as HTMLInputElement).value)} /></div>`
                : null}
            </div>`
          : null}
        <div class="field"><label>Notas</label><textarea rows="2" .value=${a.notes} @input=${(e: Event) => this.set('notes', (e.target as HTMLTextAreaElement).value)}></textarea></div>
        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row">
          <button class="btn primary" type="submit">Guardar</button>
          <button class="btn" type="button" @click=${() => back('/cuentas')}>Cancelar</button>
          ${this.accountId
            ? html`<span style="flex:1"></span>
                <button class="btn" type="button" @click=${this.archive}>${a.archived ? 'Reactivar' : 'Archivar'}</button>
                <button class="btn danger" type="button" @click=${this.onDelete}>Eliminar</button>`
            : null}
        </div>
      </form>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 760px; }
      .colors { display: flex; gap: 8px; flex-wrap: wrap; }
      .sw { width: 30px; height: 30px; border-radius: 50%; border: 3px solid transparent; cursor: pointer; padding: 0; }
      .sw.on { border-color: var(--surface); box-shadow: 0 0 0 2px var(--text); }
    `,
  ];
}
customElements.define('fp-account-form', FpAccountForm);
