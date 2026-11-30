import { LitElement, html, css } from 'lit';
import { toast } from '../../core/events';
import { today, formatDate, formatMonth, addMonthsToKey } from '../../core/dates';
import { formatMoney, parseMoney } from '../../core/money';
import { installmentRows, closingDate, dueDate, remainingAfter } from '../../core/cards';
import { sharedStyles } from '../../ui/shared-styles';
import { back, money } from '../../ui/format';
import { confirmDialog } from '../../ui/dialog';
import { holidaySet } from '../holidays/service';
import { categoriesRepo, buildTree } from '../categories/service';
import type { Category } from '../categories/model';
import { listCards, plansRepo, createPlan, updatePlan, deletePlan, cancelPlan, suggestFirstStatement, schedule, type CardWithAccount } from './service';
import type { InstallmentPlan } from './model';

export class FpPlanForm extends LitElement {
  static properties = {
    planId: { type: String }, cardId: { state: true }, date: { state: true }, merchant: { state: true }, description: { state: true },
    categoryId: { state: true }, mode: { state: true }, totalText: { state: true }, cuotaText: { state: true }, count: { state: true },
    firstStatement: { state: true }, autoFirst: { state: true }, error: { state: true }, ready: { state: true }, cancelForm: { state: true }, holidays: { state: true },
  };
  declare planId: string;
  declare cardId: string;
  declare date: string;
  declare merchant: string;
  declare description: string;
  declare categoryId: string;
  declare mode: 'total' | 'cuota';
  declare totalText: string;
  declare cuotaText: string;
  declare count: number;
  declare firstStatement: string;
  declare autoFirst: boolean;
  declare error: string;
  declare ready: boolean;
  declare cancelForm: { statement: string; date: string; amount: string } | null;
  declare holidays: Set<string>;
  private cards: CardWithAccount[] = [];
  private cats: Category[] = [];
  private plan: InstallmentPlan | null = null;

  constructor() {
    super();
    this.planId = '';
    this.cardId = '';
    this.date = today();
    this.merchant = '';
    this.description = '';
    this.categoryId = '';
    this.mode = 'total';
    this.totalText = '';
    this.cuotaText = '';
    this.count = 3;
    this.firstStatement = '';
    this.autoFirst = true;
    this.error = '';
    this.ready = false;
    this.cancelForm = null;
    this.holidays = new Set();
  }

  async connectedCallback() {
    super.connectedCallback();
    this.cards = await listCards();
    this.cats = await categoriesRepo.list();
    this.holidays = await holidaySet();
    if (this.planId) {
      const p = await plansRepo.get(this.planId);
      if (!p) return void (this.error = 'La compra no existe.');
      this.plan = p;
      Object.assign(this, {
        cardId: p.cardId, date: p.date, merchant: p.merchant, description: p.description, categoryId: p.categoryId,
        totalText: formatMoney(p.total, 'ARS', { symbol: false }), count: p.count, firstStatement: p.firstStatement, autoFirst: false,
      });
    } else {
      const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
      const byAcc = q.get('cuenta');
      this.cardId = q.get('tarjeta') ?? this.cards.find((c) => c.account.id === byAcc)?.card.id ?? this.cards[0]?.card.id ?? '';
      await this.suggest();
    }
    this.ready = true;
  }

  private get card() {
    return this.cards.find((c) => c.card.id === this.cardId);
  }

  private async suggest() {
    if (this.autoFirst && this.card) this.firstStatement = await suggestFirstStatement(this.card.card, this.date);
  }

  private total(): number | null {
    if (this.mode === 'total') return parseMoney(this.totalText);
    const c = parseMoney(this.cuotaText);
    return c == null ? null : c * this.count;
  }

  private async save(e: Event) {
    e.preventDefault();
    const total = this.total();
    if (!this.cardId) return void (this.error = 'Elegí una tarjeta.');
    if (total == null || total <= 0) return void (this.error = 'Importe inválido.');
    if (this.count < 1 || this.count > 72) return void (this.error = 'Cantidad de cuotas entre 1 y 72.');
    if (!this.categoryId) return void (this.error = 'Elegí una categoría.');
    if (!this.firstStatement) return void (this.error = 'Indicá el resumen de la primera cuota.');
    const data = {
      cardId: this.cardId, date: this.date, merchant: this.merchant.trim(), description: this.description.trim(), categoryId: this.categoryId,
      total, count: this.count, firstStatement: this.firstStatement, cancel: this.plan?.cancel ?? null, notes: this.plan?.notes ?? '',
    };
    if (this.planId) {
      const ok = await confirmDialog({ title: 'Guardar cambios', message: 'Las cuotas ya registradas de esta compra se regeneran con los datos nuevos. Las anteriores quedan en el historial.', confirmLabel: 'Guardar' });
      if (!ok) return;
      await updatePlan(this.planId, data);
    } else await createPlan(data);
    toast(this.planId ? 'Compra actualizada' : `Compra en ${this.count} cuotas registrada`, 'success');
    this.goCard();
  }

  /** Ir al detalle de la tarjeta sin dejar el formulario en el historial. */
  private goCard() {
    location.replace(`#/tarjetas/${this.cardId}`);
  }

  private openCancel() {
    const p = this.plan!;
    const lastClosed = addMonthsToKey(this.firstStatement, 0);
    const st = [...installmentRows(p)].filter((r) => closingDate(schedule(this.card!.card), r.statement, this.holidays) <= today()).pop()?.statement ?? lastClosed;
    const rem = remainingAfter(p, st);
    this.cancelForm = { statement: addMonthsToKey(st, 1), date: today(), amount: formatMoney(rem.amount, 'ARS', { symbol: false }) };
  }

  private async doCancel() {
    const f = this.cancelForm!;
    const amount = parseMoney(f.amount);
    if (amount == null || amount < 0) return void (this.error = 'Importe de cancelación inválido.');
    await cancelPlan(this.planId, { statement: addMonthsToKey(f.statement, -1), date: f.date, amount });
    toast('Cancelación anticipada registrada', 'success');
    this.goCard();
  }

  private async undoCancel() {
    await cancelPlan(this.planId, null);
    toast('Cancelación deshecha: vuelven las cuotas', 'success');
    this.goCard();
  }

  private async onDelete() {
    const ok = await confirmDialog({ title: 'Eliminar compra en cuotas', message: 'Se eliminan sus cuotas registradas y las futuras. Todo queda en el historial de cambios.', confirmLabel: 'Eliminar', danger: true });
    if (!ok) return;
    await deletePlan(this.planId);
    toast('Compra eliminada', 'success');
    this.goCard();
  }

  render() {
    if (!this.ready) return html`<div class="page">${this.error ? html`<p class="error">${this.error}</p>` : null}</div>`;
    if (!this.cards.length) return html`<div class="page narrow"><div class="card empty">Primero cargá una tarjeta.<br /><br /><a class="btn primary" href="#/tarjetas/nueva">Agregar tarjeta</a></div></div>`;
    const v = (e: Event) => (e.target as HTMLInputElement).value;
    const total = this.total();
    const card = this.card;
    const rows = total && card && this.firstStatement ? installmentRows({ total, count: this.count, firstStatement: this.firstStatement, cancel: this.plan?.cancel ?? null }) : [];
    const tree = buildTree(this.cats, 'expense');
    const H = this.holidays;
    return html`<div class="page narrow">
      <div class="page-header"><h1>${this.planId ? 'Compra en cuotas' : 'Nueva compra en cuotas'}</h1></div>
      <form class="stack" @submit=${this.save}>
        <section class="card stack">
          <div class="form-grid">
            <div class="field"><label>Tarjeta</label>
              <select @change=${async (e: Event) => { this.cardId = v(e); await this.suggest(); }}>${this.cards.map((c) => html`<option value=${c.card.id} ?selected=${c.card.id === this.cardId}>${c.account.name}</option>`)}</select>
            </div>
            <div class="field"><label>Fecha de compra</label><input type="date" .value=${this.date} @change=${async (e: Event) => { this.date = v(e) || today(); await this.suggest(); }} /></div>
            <div class="field"><label>Comercio</label><input .value=${this.merchant} placeholder="Ej: Frávega" @input=${(e: Event) => (this.merchant = v(e))} /></div>
            <div class="field"><label>Qué compraste</label><input .value=${this.description} placeholder="Ej: Heladera" @input=${(e: Event) => (this.description = v(e))} /></div>
            <div class="field"><label>Categoría</label>
              <select @change=${(e: Event) => (this.categoryId = v(e))}>
                <option value="" ?selected=${!this.categoryId}>Elegí…</option>
                ${tree.map((n) => html`<optgroup label=${n.category.name}><option value=${n.category.id} ?selected=${this.categoryId === n.category.id}>${n.category.name} (general)</option>${n.children.map((c) => html`<option value=${c.id} ?selected=${this.categoryId === c.id}>${c.name}</option>`)}</optgroup>`)}
              </select>
            </div>
          </div>
        </section>

        <section class="card stack">
          <div class="seg"><button type="button" class=${this.mode === 'total' ? 'on' : ''} @click=${() => (this.mode = 'total')}>Sé el total</button><button type="button" class=${this.mode === 'cuota' ? 'on' : ''} @click=${() => (this.mode = 'cuota')}>Sé el valor de la cuota</button></div>
          <div class="form-grid">
            ${this.mode === 'total'
              ? html`<div class="field"><label>Total ($)</label><input inputmode="decimal" .value=${this.totalText} @input=${(e: Event) => (this.totalText = v(e))} /></div>`
              : html`<div class="field"><label>Valor de cada cuota ($)</label><input inputmode="decimal" .value=${this.cuotaText} @input=${(e: Event) => (this.cuotaText = v(e))} /><span class="help">Útil si tiene interés: el total sale de cuota × cantidad.</span></div>`}
            <div class="field"><label>Cantidad de cuotas</label>
              <select @change=${(e: Event) => (this.count = Number(v(e)))}>${[1, 2, 3, 4, 5, 6, 9, 10, 12, 18, 24, 30, 36, 48].map((n) => html`<option value=${n} ?selected=${this.count === n}>${n}</option>`)}</select>
            </div>
            <div class="field"><label>Primera cuota en el resumen de</label><input type="month" .value=${this.firstStatement} @change=${(e: Event) => { this.firstStatement = v(e); this.autoFirst = false; }} /><span class="help">${this.autoFirst ? 'Calculado según la fecha de cierre.' : 'Ajustado a mano.'}</span></div>
          </div>
          ${rows.length
            ? html`<table>
                <thead><tr><th>Cuota</th><th>Resumen</th><th>Vence</th><th style="text-align:right">Importe</th></tr></thead>
                <tbody>${rows.map((r) => html`<tr class=${r.canceled ? 'canceled' : ''}><td>${r.n}/${this.count}</td><td>${formatMonth(r.statement)}</td><td class="num">${card ? formatDate(dueDate(schedule(card.card), r.statement, H)) : ''}</td><td class="num" style="text-align:right">${money(r.amount)}</td></tr>`)}</tbody>
              </table>`
            : null}
        </section>

        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row">
          <button class="btn primary" type="submit">Guardar</button>
          <button class="btn" type="button" @click=${() => back('/tarjetas')}>Volver</button>
          ${this.planId
            ? html`<span style="flex:1"></span>
                ${this.plan?.cancel ? html`<button class="btn" type="button" @click=${this.undoCancel}>Deshacer cancelación</button>` : html`<button class="btn" type="button" @click=${this.openCancel}>Cancelar anticipadamente</button>`}
                <button class="btn danger" type="button" @click=${this.onDelete}>Eliminar</button>`
            : null}
        </div>
        ${this.plan?.cancel ? html`<p class="muted small">Cancelada el ${formatDate(this.plan.cancel.date)} por ${money(this.plan.cancel.amount)}.</p>` : null}
      </form>

      ${this.cancelForm
        ? html`<section class="card stack cancel">
            <h2>Cancelación anticipada</h2>
            <p class="muted small">Las cuotas desde el resumen elegido se reemplazan por un único pago. Si el banco te hace descuento de intereses, poné el importe real.</p>
            <div class="form-grid">
              <div class="field"><label>Se cancelan las cuotas desde el resumen de</label><input type="month" .value=${this.cancelForm.statement} @change=${(e: Event) => { const st = v(e); const rem = remainingAfter(this.plan!, addMonthsToKey(st, -1)); this.cancelForm = { ...this.cancelForm!, statement: st, amount: formatMoney(rem.amount, 'ARS', { symbol: false }) }; }} /></div>
              <div class="field"><label>Fecha</label><input type="date" .value=${this.cancelForm.date} @change=${(e: Event) => (this.cancelForm = { ...this.cancelForm!, date: v(e) })} /></div>
              <div class="field"><label>Importe pagado ($)</label><input inputmode="decimal" .value=${this.cancelForm.amount} @input=${(e: Event) => (this.cancelForm = { ...this.cancelForm!, amount: v(e) })} /></div>
            </div>
            <div class="row"><button class="btn primary" @click=${this.doCancel}>Registrar cancelación</button><button class="btn" @click=${() => (this.cancelForm = null)}>Cerrar</button></div>
          </section>`
        : null}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      .seg { align-self: flex-start; flex-wrap: wrap; }
      tr.canceled td { text-decoration: line-through; color: var(--text-3); }
      .cancel { margin-top: 16px; border-color: var(--c-warning); }
    `,
  ];
}
customElements.define('fp-plan-form', FpPlanForm);
