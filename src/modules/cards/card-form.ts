import { LitElement, html, css } from 'lit';
import { toast } from '../../core/events';
import { formatMoney, parseMoney } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { back } from '../../ui/format';
import { confirmDialog } from '../../ui/dialog';
import { listAccounts, accountsRepo } from '../accounts/service';
import { ACCOUNT_COLORS, type Account } from '../accounts/model';
import { cardsRepo, createCard, plansRepo, ensureUsdAccount } from './service';
import { NETWORKS, type Card, type CardNetwork } from './model';

export class FpCardForm extends LitElement {
  static properties = {
    cardId: { type: String }, f: { state: true }, error: { state: true }, ready: { state: true },
  };
  declare cardId: string;
  declare error: string;
  declare ready: boolean;
  declare f: {
    name: string; bank: string; network: CardNetwork; last4: string; limit: string; closingDay: number; dueDay: number;
    paymentAccountId: string; openingDebt: string; color: string; notes: string; existingAccountId: string; usd: boolean;
  };
  private liquid: Account[] = [];
  private freeCardAccounts: Account[] = [];
  private card: Card | null = null;

  constructor() {
    super();
    this.cardId = '';
    this.error = '';
    this.ready = false;
    this.f = { name: '', bank: '', network: 'Visa', last4: '', limit: '', closingDay: 24, dueDay: 5, paymentAccountId: '', openingDebt: '0', color: ACCOUNT_COLORS[1], notes: '', existingAccountId: '', usd: false };
  }

  async connectedCallback() {
    super.connectedCallback();
    const accounts = await listAccounts();
    this.liquid = accounts.filter((a) => a.kind === 'liquid');
    const usedAcc = new Set((await cardsRepo.list()).map((c) => c.accountId));
    this.freeCardAccounts = accounts.filter((a) => a.subtype === 'card' && !usedAcc.has(a.id));
    if (this.cardId) {
      const c = await cardsRepo.get(this.cardId);
      if (!c) return void (this.error = 'La tarjeta no existe.');
      const acc = await accountsRepo.get(c.accountId);
      this.card = c;
      this.f = {
        name: acc?.name ?? '', bank: c.bank, network: c.network, last4: c.last4, limit: formatMoney(c.limit, 'ARS', { symbol: false }),
        closingDay: c.closingDay, dueDay: c.dueDay, paymentAccountId: c.paymentAccountId ?? '', openingDebt: '0', color: acc?.color ?? ACCOUNT_COLORS[1], notes: c.notes, existingAccountId: c.accountId,
        usd: !!c.usdAccountId && !(await accountsRepo.get(c.usdAccountId))?.archived,
      };
    } else {
      this.f = { ...this.f, paymentAccountId: this.liquid[0]?.id ?? '' };
    }
    this.ready = true;
  }

  private set(p: Partial<FpCardForm['f']>) {
    const next = { ...this.f, ...p };
    // Nombre sugerido mientras no se haya escrito uno propio.
    if (!this.cardId && ('network' in p || 'bank' in p) && (!this.f.name || this.f.name === `${this.f.network} ${this.f.bank}`.trim())) next.name = `${next.network} ${next.bank}`.trim();
    this.f = next;
  }

  private async save(e: Event) {
    e.preventDefault();
    const f = this.f;
    const limit = parseMoney(f.limit || '0');
    const debt = parseMoney(f.openingDebt || '0');
    if (!f.bank.trim()) return void (this.error = 'Indicá el banco o emisor.');
    if (limit == null || limit < 0) return void (this.error = 'Límite inválido.');
    if (debt == null || debt < 0) return void (this.error = 'Deuda inicial inválida.');
    if (f.closingDay < 1 || f.closingDay > 31 || f.dueDay < 1 || f.dueDay > 31) return void (this.error = 'Los días deben estar entre 1 y 31.');
    if (this.cardId) {
      await cardsRepo.update(this.cardId, { bank: f.bank.trim(), network: f.network, last4: f.last4.trim(), limit, closingDay: f.closingDay, dueDay: f.dueDay, paymentAccountId: f.paymentAccountId || null, notes: f.notes });
      const acc = await accountsRepo.get(this.card!.accountId);
      if (acc && (acc.name !== f.name.trim() || acc.color !== f.color)) await accountsRepo.update(acc.id, { name: f.name.trim() || acc.name, color: f.color });
      const card = (await cardsRepo.get(this.cardId))!;
      if (f.usd) await ensureUsdAccount(card);
      else if (card.usdAccountId) await accountsRepo.update(card.usdAccountId, { archived: true });
    } else {
      const created = await createCard({
        name: f.name.trim() || `${f.network} ${f.bank}`, bank: f.bank.trim(), network: f.network, last4: f.last4.trim(), limit, closingDay: f.closingDay, dueDay: f.dueDay,
        paymentAccountId: f.paymentAccountId || null, openingDebt: debt, color: f.color, notes: f.notes, existingAccountId: f.existingAccountId || null,
      });
      if (f.usd) await ensureUsdAccount(created);
    }
    toast('Tarjeta guardada', 'success');
    location.replace(this.cardId ? `#/tarjetas/${this.cardId}` : '#/tarjetas');
  }

  private async onDelete() {
    const plans = (await plansRepo.list()).filter((p) => p.cardId === this.cardId);
    const ok = await confirmDialog({
      title: 'Quitar tarjeta',
      message: plans.length
        ? `Tiene ${plans.length} compra(s) en cuotas. La tarjeta se archiva: deja de aparecer, pero su deuda, cuotas e historial se conservan.`
        : 'La tarjeta se archiva: deja de aparecer, pero sus movimientos e historial se conservan.',
      confirmLabel: 'Archivar',
      danger: true,
    });
    if (!ok) return;
    await accountsRepo.update(this.card!.accountId, { archived: true });
    toast('Tarjeta archivada', 'success');
    location.hash = '#/tarjetas';
  }

  render() {
    if (!this.ready) return html`<div class="page">${this.error ? html`<p class="error">${this.error}</p>` : null}</div>`;
    const f = this.f;
    const v = (e: Event) => (e.target as HTMLInputElement).value;
    return html`<div class="page narrow">
      <div class="page-header"><h1>${this.cardId ? 'Editar tarjeta' : 'Nueva tarjeta'}</h1></div>
      <form class="card stack" @submit=${this.save}>
        ${!this.cardId && this.freeCardAccounts.length
          ? html`<div class="field"><label>¿Ya cargaste gastos en una cuenta de tarjeta?</label>
              <select @change=${(e: Event) => { const a = this.freeCardAccounts.find((x) => x.id === v(e)); this.set({ existingAccountId: v(e), name: a?.name ?? this.f.name }); }}>
                <option value="">No, crear una cuenta nueva</option>
                ${this.freeCardAccounts.map((a) => html`<option value=${a.id} ?selected=${f.existingAccountId === a.id}>Usar "${a.name}"</option>`)}
              </select></div>`
          : null}
        <div class="form-grid">
          <div class="field"><label>Banco / emisor</label><input .value=${f.bank} placeholder="Ej: Galicia" @input=${(e: Event) => this.set({ bank: v(e) })} /></div>
          <div class="field"><label>Marca</label><select @change=${(e: Event) => this.set({ network: v(e) as CardNetwork })}>${NETWORKS.map((n) => html`<option ?selected=${f.network === n}>${n}</option>`)}</select></div>
          <div class="field"><label>Nombre</label><input .value=${f.name} @input=${(e: Event) => this.set({ name: v(e) })} /></div>
          <div class="field"><label>Últimos 4 dígitos (opcional)</label><input inputmode="numeric" maxlength="4" .value=${f.last4} @input=${(e: Event) => this.set({ last4: v(e).replace(/\D/g, '').slice(0, 4) })} /></div>
          <div class="field"><label>Límite de compra ($)</label><input inputmode="decimal" .value=${f.limit} placeholder="Ej: 3.000.000" @input=${(e: Event) => this.set({ limit: v(e) })} /></div>
          <div class="field"><label>Se paga desde</label>
            <select @change=${(e: Event) => this.set({ paymentAccountId: v(e) })}>
              <option value="">— Elegir al pagar —</option>
              ${this.liquid.map((a) => html`<option value=${a.id} ?selected=${f.paymentAccountId === a.id}>${a.name}</option>`)}
            </select>
          </div>
          <div class="field"><label>Día de cierre</label><input type="number" min="1" max="31" .value=${String(f.closingDay)} @input=${(e: Event) => this.set({ closingDay: Number(v(e)) || 1 })} /><span class="help">Si cae en no hábil, se toma el hábil anterior.</span></div>
          <div class="field"><label>Día de vencimiento</label><input type="number" min="1" max="31" .value=${String(f.dueDay)} @input=${(e: Event) => this.set({ dueDay: Number(v(e)) || 1 })} /><span class="help">Si es menor que el cierre, vence el mes siguiente.</span></div>
          ${!this.cardId && !f.existingAccountId
            ? html`<div class="field"><label>Deuda actual en la tarjeta ($)</label><input inputmode="decimal" .value=${f.openingDebt} @input=${(e: Event) => this.set({ openingDebt: v(e) })} /><span class="help">Lo que ya debés hoy, sin contar cuotas futuras.</span></div>`
            : null}
        </div>
        <label class="chk"><input type="checkbox" .checked=${f.usd} @change=${(e: Event) => this.set({ usd: (e.target as HTMLInputElement).checked })} />
          <span><b>Tiene consumos en dólares</b> (resumen bimoneda)<br /><span class="muted small">Crea la cuenta "${f.name || 'Tarjeta'} USD" para cargar compras en dólares. El pago se estima al dólar tarjeta.</span></span></label>
        <div class="field"><label>Color</label><div class="colors">${ACCOUNT_COLORS.map((c) => html`<button type="button" class="sw ${f.color === c ? 'on' : ''}" style="background:${c}" @click=${() => this.set({ color: c })}></button>`)}</div></div>
        <p class="muted small">Los bancos mueven un poco las fechas cada mes: si un resumen cierra o vence otro día, lo corregís desde el detalle de la tarjeta.</p>
        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row">
          <button class="btn primary" type="submit">Guardar</button>
          <button class="btn" type="button" @click=${() => back('/tarjetas')}>Cancelar</button>
          ${this.cardId ? html`<span style="flex:1"></span><button class="btn danger" type="button" @click=${this.onDelete}>Archivar</button>` : null}
        </div>
      </form>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      .colors { display: flex; gap: 8px; flex-wrap: wrap; }
      .chk { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; cursor: pointer; }
      .chk input { width: auto; min-height: 0; margin-top: 3px; }
      .sw { width: 28px; height: 28px; border-radius: 50%; border: 3px solid transparent; cursor: pointer; padding: 0; }
      .sw.on { border-color: var(--surface); box-shadow: 0 0 0 2px var(--text); }
    `,
  ];
}
customElements.define('fp-card-form', FpCardForm);
