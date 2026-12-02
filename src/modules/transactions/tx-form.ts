import { LitElement, html, css } from 'lit';
import { toast } from '../../core/events';
import { today, formatDateTime } from '../../core/dates';
import { formatMoney, parseMoney, CURRENCIES } from '../../core/money';
import { impliedRate, LedgerError, type TxType } from '../../core/ledger';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { back } from '../../ui/format';
import { confirmDialog } from '../../ui/dialog';
import { historyOf } from '../../data/audit';
import { listAccounts } from '../accounts/service';
import { KIND_LABEL, KIND_ORDER, type Account } from '../accounts/model';
import { categoriesRepo, buildTree } from '../categories/service';
import type { Category } from '../categories/model';
import { createTx, updateTx, getTx, removeTx, restoreTx, type TxFormData } from './service';
import { toView } from './model';
import '../documents/attachments';

const LAST_ACCOUNT_KEY = 'fp:lastAccount';

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}

export class FpTxForm extends LitElement {
  static properties = {
    txId: { type: String },
    type: { state: true },
    date: { state: true },
    amountText: { state: true },
    toAmountText: { state: true },
    accountId: { state: true },
    toAccountId: { state: true },
    categoryId: { state: true },
    merchant: { state: true },
    description: { state: true },
    notes: { state: true },
    error: { state: true },
    deleted: { state: true },
    meta: { state: true },
    ready: { state: true },
  };
  declare txId: string;
  declare type: TxType;
  declare date: string;
  declare amountText: string;
  declare toAmountText: string;
  declare accountId: string;
  declare toAccountId: string;
  declare categoryId: string;
  declare merchant: string;
  declare description: string;
  declare notes: string;
  declare error: string;
  declare deleted: boolean;
  declare meta: string;
  declare ready: boolean;

  private accounts: Account[] = [];
  private categories: Category[] = [];
  /** La categoría la puso una regla automática (se puede cambiar; si la tocás, no se pisa). */
  private autoCat = false;
  private ruleTimer = 0;

  private suggestFromRule() {
    if (this.txId || this.type === 'transfer' || (this.categoryId && !this.autoCat)) return;
    clearTimeout(this.ruleTimer);
    this.ruleTimer = window.setTimeout(async () => {
      const { ruleFor } = await import('../organize/service');
      const r = await ruleFor(`${this.merchant} ${this.description}`, this.type as 'expense' | 'income', this.accountId || null);
      if (this.categoryId && !this.autoCat) return;
      this.autoCat = !!r;
      this.categoryId = r?.categoryId ?? '';
    }, 300);
  }

  constructor() {
    super();
    this.txId = '';
    this.type = 'expense';
    this.date = today();
    this.amountText = '';
    this.toAmountText = '';
    this.accountId = '';
    this.toAccountId = '';
    this.categoryId = '';
    this.merchant = '';
    this.description = '';
    this.notes = '';
    this.error = '';
    this.deleted = false;
    this.meta = '';
    this.ready = false;
  }

  async connectedCallback() {
    super.connectedCallback();
    this.accounts = await listAccounts();
    this.categories = await categoriesRepo.list();
    if (this.txId) {
      const t = await getTx(this.txId);
      if (!t) {
        this.error = 'El movimiento no existe.';
        return;
      }
      // Si alguna cuenta del movimiento está archivada, igual tiene que aparecer en el selector.
      const all = await listAccounts({ includeArchived: true });
      const v = toView(t);
      for (const id of [v.accountId, v.toAccountId]) {
        if (id && !this.accounts.some((a) => a.id === id)) {
          const a = all.find((x) => x.id === id);
          if (a) this.accounts.push(a);
        }
      }
      this.type = t.tx.type;
      this.date = t.tx.date;
      this.amountText = formatMoney(v.amount, v.currency, { symbol: false });
      this.toAmountText = v.toAmount != null ? formatMoney(v.toAmount, v.toCurrency!, { symbol: false }) : '';
      this.accountId = v.accountId;
      this.toAccountId = v.toAccountId ?? '';
      this.categoryId = v.categoryId ?? '';
      this.merchant = t.tx.merchant;
      this.description = t.tx.description;
      this.notes = t.tx.notes;
      this.deleted = !!t.tx.deletedAt;
      const h = await historyOf('transactions', this.txId);
      this.meta = `Creado ${formatDateTime(t.tx.createdAt)}${h.length > 1 ? ` · ${h.length - 1} cambio${h.length > 2 ? 's' : ''} registrado${h.length > 2 ? 's' : ''}` : ''}`;
    } else {
      const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
      const t = q.get('tipo');
      if (t === 'ingreso') this.type = 'income';
      if (t === 'transferencia') this.type = 'transfer';
      const last = q.get('cuenta') ?? lsGet(LAST_ACCOUNT_KEY);
      this.accountId = this.accounts.find((a) => a.id === last)?.id ?? this.accounts[0]?.id ?? '';
    }
    this.ready = true;
    await this.updateComplete;
    if (!this.txId) (this.renderRoot.querySelector('#amount') as HTMLInputElement | null)?.focus();
  }

  private acc(id: string) {
    return this.accounts.find((a) => a.id === id);
  }

  private setType(t: TxType) {
    if (t === this.type) return;
    this.type = t;
    this.categoryId = '';
    this.error = '';
  }

  private collect(): TxFormData | null {
    const amount = parseMoney(this.amountText);
    if (amount == null || amount <= 0) {
      this.error = 'Ingresá un importe válido. Ejemplo: 25.000 o 1.234,50';
      return null;
    }
    let toAmount: number | null = null;
    const from = this.acc(this.accountId);
    const to = this.acc(this.toAccountId);
    if (this.type === 'transfer' && from && to && from.currency !== to.currency) {
      toAmount = parseMoney(this.toAmountText);
      if (toAmount == null || toAmount <= 0) {
        this.error = `Ingresá cuánto se acreditó en ${to.name} (${to.currency}).`;
        return null;
      }
    }
    return {
      type: this.type,
      date: this.date,
      amount,
      accountId: this.accountId,
      categoryId: this.type === 'transfer' ? null : this.categoryId || null,
      toAccountId: this.type === 'transfer' ? this.toAccountId || null : null,
      toAmount,
      merchant: this.merchant,
      description: this.description,
      notes: this.notes,
    };
  }

  private async save(again: boolean) {
    this.error = '';
    const data = this.collect();
    if (!data) return;
    try {
      if (this.txId) await updateTx(this.txId, data);
      else await createTx(data);
    } catch (e) {
      this.error = e instanceof LedgerError ? e.message : 'No se pudo guardar.';
      if (!(e instanceof LedgerError)) console.error(e);
      return;
    }
    lsSet(LAST_ACCOUNT_KEY, this.accountId);
    toast(this.txId ? 'Movimiento actualizado' : 'Movimiento guardado', 'success');
    if (again) {
      this.amountText = '';
      this.toAmountText = '';
      this.merchant = '';
      this.description = '';
      this.notes = '';
      (this.renderRoot.querySelector('#amount') as HTMLInputElement | null)?.focus();
    } else back('/movimientos');
  }

  private async onDelete() {
    if (this.deleted) {
      await restoreTx(this.txId);
      toast('Movimiento restaurado', 'success');
      back('/movimientos');
      return;
    }
    const ok = await confirmDialog({
      title: 'Eliminar movimiento',
      message: 'Deja de contar en saldos e informes. Queda en el historial de cambios y se puede restaurar.',
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (!ok) return;
    await removeTx(this.txId);
    toast('Movimiento eliminado', 'success');
    back('/movimientos');
  }

  private accountOptions(selected: string, exclude?: string) {
    return KIND_ORDER.map((k) => {
      const list = this.accounts.filter((a) => a.kind === k && a.id !== exclude);
      return list.length
        ? html`<optgroup label=${KIND_LABEL[k]}>${list.map((a) => html`<option value=${a.id} ?selected=${a.id === selected}>${a.name}${a.currency !== 'ARS' ? ` (${a.currency})` : ''}${a.archived ? ' — archivada' : ''}</option>`)}</optgroup>`
        : null;
    });
  }

  render() {
    if (!this.ready) return html`<div class="page">${this.error ? html`<p class="error">${this.error}</p>` : null}</div>`;
    if (this.accounts.length === 0)
      return html`<div class="page narrow"><div class="card empty">Primero creá al menos una cuenta.<br /><br /><a class="btn primary" href="#/cuentas">Ir a Cuentas</a></div></div>`;

    const t = this.type;
    const from = this.acc(this.accountId);
    const to = this.acc(this.toAccountId);
    const cur = from?.currency ?? 'ARS';
    const crossCurrency = t === 'transfer' && from && to && from.currency !== to.currency;
    const tree = t === 'transfer' ? [] : buildTree(this.categories, t);
    let rateHint = '';
    if (crossCurrency) {
      const a = parseMoney(this.amountText);
      const b = parseMoney(this.toAmountText);
      if (a && b) {
        const ars = from!.currency === 'ARS' ? a : b;
        const fx = from!.currency === 'ARS' ? b : a;
        rateHint = `Cotización implícita: ${formatMoney(Math.round(impliedRate(ars, fx) * 100), 'ARS', { decimals: 'always' })}`;
      }
    }

    return html`<div class="page narrow">
      <div class="page-header">
        <h1>${this.txId ? 'Editar movimiento' : 'Nuevo movimiento'} ${this.deleted ? html`<span class="badge danger">Eliminado</span>` : null}</h1>
      </div>
      <form class="card stack" @submit=${(e: Event) => { e.preventDefault(); this.save(false); }}>
        <div class="seg types">
          <button type="button" class=${t === 'expense' ? 'on' : ''} @click=${() => this.setType('expense')}>${icon('arrowUp')} Gasto</button>
          <button type="button" class=${t === 'income' ? 'on' : ''} @click=${() => this.setType('income')}>${icon('arrowDown')} Ingreso</button>
          <button type="button" class=${t === 'transfer' ? 'on' : ''} @click=${() => this.setType('transfer')}>${icon('swap')} Transferencia</button>
        </div>

        <div class="amount-row">
          <span class="cur">${CURRENCIES[cur].symbol}</span>
          <input id="amount" class="amount" inputmode="decimal" placeholder="0" autocomplete="off" .value=${this.amountText} @input=${(e: Event) => (this.amountText = (e.target as HTMLInputElement).value)} />
        </div>

        <div class="form-grid">
          <div class="field"><label>${t === 'transfer' ? 'Desde' : t === 'income' ? 'Cuenta donde entra' : 'Cuenta / medio de pago'}</label>
            <select @change=${(e: Event) => (this.accountId = (e.target as HTMLSelectElement).value)}>${this.accountOptions(this.accountId)}</select>
          </div>
          ${t === 'transfer'
            ? html`<div class="field"><label>Hacia</label>
                <select @change=${(e: Event) => (this.toAccountId = (e.target as HTMLSelectElement).value)}>
                  <option value="" ?selected=${!this.toAccountId}>Elegí la cuenta destino…</option>
                  ${this.accountOptions(this.toAccountId, this.accountId)}
                </select>
              </div>`
            : html`<div class="field"><label>Categoría</label>
                <select @change=${(e: Event) => { this.categoryId = (e.target as HTMLSelectElement).value; this.autoCat = false; }}>
                  <option value="" ?selected=${!this.categoryId}>Elegí una categoría…</option>
                  ${tree.map(
                    (n) => html`<optgroup label=${n.category.name}>
                      <option value=${n.category.id} ?selected=${this.categoryId === n.category.id}>${n.category.name} (general)</option>
                      ${n.children.map((c) => html`<option value=${c.id} ?selected=${this.categoryId === c.id}>${c.name}</option>`)}
                    </optgroup>`,
                  )}
                </select>
                ${this.autoCat && this.categoryId ? html`<span class="help">✦ Puesta por una regla automática</span>` : null}
              </div>`}
          ${crossCurrency
            ? html`<div class="field"><label>Importe recibido (${to!.currency})</label>
                <input inputmode="decimal" .value=${this.toAmountText} @input=${(e: Event) => (this.toAmountText = (e.target as HTMLInputElement).value)} />
                <span class="help">${rateHint || 'Lo que efectivamente se acreditó en la cuenta destino.'}</span>
              </div>`
            : null}
          <div class="field"><label>Fecha</label><input type="date" .value=${this.date} @change=${(e: Event) => (this.date = (e.target as HTMLInputElement).value || today())} /></div>
          ${t !== 'transfer'
            ? html`<div class="field"><label>${t === 'income' ? 'Origen (opcional)' : 'Comercio (opcional)'}</label>
                <input .value=${this.merchant} placeholder=${t === 'income' ? 'Ej: empleador' : 'Ej: Vea, YPF'} @input=${(e: Event) => { this.merchant = (e.target as HTMLInputElement).value; this.suggestFromRule(); }} />
              </div>`
            : null}
          <div class="field"><label>Descripción (opcional)</label><input .value=${this.description} @input=${(e: Event) => { this.description = (e.target as HTMLInputElement).value; this.suggestFromRule(); }} /></div>
        </div>
        ${t === 'expense' && from?.subtype === 'card' && !this.txId
          ? html`<p class="small hint-cuotas">¿Es en cuotas? <a href="#/cuotas/nueva?cuenta=${from.id}">Cargala como compra en cuotas</a> y se generan solas.</p>`
          : null}
        <div class="field"><label>Observaciones</label><textarea rows="2" .value=${this.notes} @input=${(e: Event) => (this.notes = (e.target as HTMLTextAreaElement).value)}></textarea></div>

        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row">
          <button class="btn primary" type="submit">Guardar</button>
          ${!this.txId ? html`<button class="btn" type="button" @click=${() => this.save(true)}>Guardar y cargar otro</button>` : null}
          <button class="btn" type="button" @click=${() => back('/movimientos')}>Cancelar</button>
          ${this.txId ? html`<span style="flex:1"></span><button class="btn ${this.deleted ? '' : 'danger'}" type="button" @click=${this.onDelete}>${icon(this.deleted ? 'history' : 'trash', 17)} ${this.deleted ? 'Restaurar' : 'Eliminar'}</button>` : null}
        </div>
        ${this.meta ? html`<p class="muted small">${this.meta}</p>` : null}
      </form>
      ${this.txId ? html`<section class="card" style="margin-top:16px"><fp-attachments .link=${`transaction:${this.txId}`}></fp-attachments></section>` : null}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 760px; }
      .types { align-self: flex-start; flex-wrap: wrap; }
      .hint-cuotas { background: var(--c-info-soft); color: var(--c-info); padding: 9px 12px; border-radius: var(--radius-sm); }
      .hint-cuotas a { color: inherit; font-weight: 600; }
      .amount-row { display: flex; align-items: center; gap: 8px; border-bottom: 2px solid var(--border); padding: 4px 0 8px; }
      .amount-row:focus-within { border-color: var(--c-primary); }
      .cur { font-size: 26px; color: var(--text-3); font-weight: 600; }
      input.amount { border: 0; font-size: 34px; font-weight: 700; padding: 0; min-height: 48px; font-family: var(--font-num); background: transparent; }
      input.amount:focus { outline: none; }
      @media (max-width: 640px) {
        .types { align-self: stretch; }
        .types button { flex: 1; justify-content: center; padding: 8px 6px; }
      }
    `,
  ];
}
customElements.define('fp-tx-form', FpTxForm);
