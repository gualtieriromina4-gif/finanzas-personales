import { LitElement, html, css, nothing } from 'lit';
import { on, toast } from '../../core/events';
import { today, monthKey, addMonthsToKey, formatMonth, daysInMonth, type MonthKey } from '../../core/dates';
import { parseMoney, formatMoney, type Cents } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { confirmDialog } from '../../ui/dialog';
import type { BudgetProgress } from '../../core/budgets';
import { categoriesRepo, categoryMap, fullName } from '../categories/service';
import type { Category } from '../categories/model';
import { monthBudgets, setBudget, suggestions, type MonthBudgets, type BudgetRow, type Suggestion } from './service';

const STATUS = { ok: { label: 'En orden', cls: 'success' }, warning: { label: 'Atención', cls: 'warning' }, over: { label: 'Excedido', cls: 'danger' } } as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const m0 = (c: Cents) => formatMoney(c, 'ARS', { decimals: 'never' });

/** Fracción del mes transcurrida (para la marca "hoy" en las barras). */
export function monthElapsed(month: MonthKey): number | null {
  const t = today();
  if (monthKey(t) !== month) return null;
  const [y, m] = month.split('-').map(Number);
  return Number(t.slice(8, 10)) / daysInMonth(y, m);
}

export function budgetBar(p: BudgetProgress, elapsed: number | null) {
  const max = Math.max(p.budget, p.projected, p.spent) || 1;
  const w = (x: number) => `${Math.min(100, (x / max) * 100)}%`;
  const color = p.status === 'over' ? 'var(--c-danger)' : p.status === 'warning' ? 'var(--c-warning)' : 'var(--c-success)';
  return html`<div class="bb" role="img" aria-label="Gastado ${Math.round(p.pct)}% del presupuesto">
    <span class="sp" style="width:${w(p.spent)};background:${color}"></span>
    ${p.planned ? html`<span class="pl" style="left:${w(p.spent)};width:${w(p.planned)}"></span>` : nothing}
    <span class="lim" style="left:${w(p.budget)}" title="Presupuesto"></span>
    ${elapsed != null ? html`<span class="now" style="left:${(elapsed * p.budget * 100) / max}%" title="Hoy"></span>` : nothing}
  </div>`;
}

export const barStyles = css`
  .bb { position: relative; height: 10px; background: var(--surface-2); border-radius: 99px; overflow: visible; }
  .bb .sp { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 99px; }
  .bb .pl { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(45deg, var(--text-3) 0 3px, transparent 3px 6px); opacity: 0.45; border-radius: 0 99px 99px 0; }
  .bb .lim { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--text); border-radius: 2px; }
  .bb .now { position: absolute; top: -5px; width: 0; height: 0; border-left: 5px solid transparent; border-right: 5px solid transparent; border-top: 6px solid var(--text-3); transform: translateX(-5px); }
`;

export class FpBudgets extends LitElement {
  static properties = {
    month: { state: true }, data: { state: true }, cats: { state: true }, sugg: { state: true }, picked: { state: true },
    editing: { state: true }, newCat: { state: true }, newAmount: { state: true },
  };
  declare month: MonthKey;
  declare data: MonthBudgets | null;
  declare cats: Category[];
  declare sugg: Suggestion[];
  declare picked: Set<string>;
  declare editing: string | null;
  declare newCat: string;
  declare newAmount: Cents;
  private names = new Map<string, string>();
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.month = monthKey(today());
    this.data = null;
    this.cats = [];
    this.sugg = [];
    this.picked = new Set();
    this.editing = null;
    this.newCat = '';
    this.newAmount = 0;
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
    const [d, cats, byId, sugg] = await Promise.all([monthBudgets(this.month), categoriesRepo.list(), categoryMap(), suggestions()]);
    this.cats = cats.filter((c) => c.kind === 'expense' && !c.archived);
    this.names = new Map(this.cats.map((c) => [c.id, fullName(c, byId)]));
    this.sugg = sugg;
    if (!this.picked.size) this.picked = new Set(sugg.map((s) => s.category.id));
    this.data = d;
  }
  private go(k: number) {
    this.month = addMonthsToKey(this.month, k);
    this.editing = null;
    this.load();
  }
  private async save(categoryId: string, amount: Cents) {
    if (amount <= 0) return toast('Ingresá un monto mayor a cero', 'danger');
    await setBudget(categoryId, amount, this.month);
    this.editing = null;
    toast(`Presupuesto guardado desde ${formatMonth(this.month)}`, 'success');
  }
  private async onRemove(r: BudgetRow) {
    if (!(await confirmDialog({ title: `Quitar el presupuesto de ${r.category.name}`, message: `Deja de aplicar desde ${formatMonth(this.month)}. Los meses anteriores no cambian.`, confirmLabel: 'Quitar', danger: true }))) return;
    await setBudget(r.category.id, 0, this.month);
  }
  private async createSuggested() {
    const chosen = this.sugg.filter((s) => this.picked.has(s.category.id));
    for (const s of chosen) await setBudget(s.category.id, s.amount, this.month);
    toast(`${chosen.length} presupuestos creados`, 'success');
  }
  private async addNew() {
    if (!this.newCat) return toast('Elegí una categoría', 'danger');
    await this.save(this.newCat, this.newAmount);
    this.newCat = '';
    this.newAmount = 0;
  }

  render() {
    const d = this.data;
    const cur = monthKey(today());
    const isPast = this.month < cur;
    const el = monthElapsed(this.month);
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Presupuestos</h1><p class="sub">Un tope por mes para cada categoría. Las principales incluyen sus subcategorías.</p></div>
        <div class="mnav">
          <button class="icon-btn" aria-label="Mes anterior" @click=${() => this.go(-1)}>${icon('chevronLeft', 20)}</button>
          <strong>${cap(formatMonth(this.month))}</strong>
          <button class="icon-btn" aria-label="Mes siguiente" @click=${() => this.go(1)}>${icon('chevronRight', 20)}</button>
          ${this.month !== cur ? html`<button class="btn" @click=${() => { this.month = cur; this.load(); }}>Hoy</button>` : nothing}
        </div>
      </div>
      ${!d
        ? html`<p class="muted">Cargando…</p>`
        : html`<div class="grid">
            ${d.total ? this.renderTotal(d, el, isPast) : nothing}
            <section class="card span-8">
              <div class="card-head"><h2>Por categoría</h2><span class="hint">${d.rows.length}</span></div>
              ${d.rows.length ? d.rows.map((r) => this.renderRow(r, el, isPast)) : html`<p class="empty">No hay presupuestos para ${formatMonth(this.month)}.</p>`}
              ${this.renderAdd(d)}
            </section>
            <div class="span-4 side">
              ${this.month === cur && this.sugg.length ? this.renderSuggestions() : nothing}
              ${d.unbudgeted.length
                ? html`<section class="card">
                    <div class="card-head"><h2>Sin presupuesto</h2><span class="hint">${m0(d.unbudgetedTotal)}</span></div>
                    ${d.unbudgeted.slice(0, 8).map((u) => html`<div class="list-row nolink"><span class="grow">${u.name}</span><span class="num">${m0(u.spent)}</span>
                      <button class="icon-btn" aria-label="Presupuestar ${u.name}" @click=${() => { this.newCat = u.category.id; this.newAmount = Math.ceil(u.spent / 1_000_00) * 1_000_00; }}>${icon('plus', 17)}</button></div>`)}
                  </section>`
                : nothing}
              <section class="card how">
                <div class="card-head"><h2>Cómo se calcula</h2></div>
                <p class="small muted"><b>Gastado:</b> movimientos reales del mes en pesos (incluye importados, cuotas de tarjeta cerradas y recurrentes confirmados).</p>
                <p class="small muted"><b>Previsto</b> <span class="hatch"></span>: recurrentes del mes todavía no confirmados (alquiler, servicios…).</p>
                <p class="small muted"><b>Proyectado al cierre:</b> gastado + previsto + el ritmo diario de tus gastos variables por los días que faltan.</p>
                <p class="small muted">La marca ▼ es el día de hoy: si la barra la pasa, vas más rápido que el mes.</p>
              </section>
            </div>
          </div>`}
    </div>`;
  }

  private renderTotal(d: MonthBudgets, el: number | null, isPast: boolean) {
    const p = d.total!;
    return html`<section class="card span-12 tot">
      <div class="kp">
        <div><span class="muted small">Presupuestado</span><strong class="num">${m0(p.budget)}</strong></div>
        <div><span class="muted small">Gastado</span><strong class="num">${m0(p.spent)}</strong><span class="small muted">${Math.round(p.pct)}%</span></div>
        ${!isPast
          ? html`<div><span class="muted small">Proyectado al cierre</span><strong class="num ${p.projected > p.budget ? 'neg' : ''}">${m0(p.projected)}</strong></div>
              <div><span class="muted small">Te queda</span><strong class="num ${p.remaining < 0 ? 'neg' : 'pos'}">${m0(p.remaining)}</strong>${p.perDay != null ? html`<span class="small muted">${m0(p.perDay)} por día</span>` : nothing}</div>`
          : html`<div><span class="muted small">Resultado</span><strong class="num ${p.spent > p.budget ? 'neg' : 'pos'}">${p.spent > p.budget ? `${m0(p.spent - p.budget)} de más` : `${m0(p.budget - p.spent)} de ahorro`}</strong></div>`}
        ${d.unbudgetedTotal ? html`<div><span class="muted small">Gastos sin presupuesto</span><strong class="num">${m0(d.unbudgetedTotal)}</strong></div>` : nothing}
      </div>
      ${budgetBar(p, el)}
    </section>`;
  }

  private renderRow(r: BudgetRow, el: number | null, isPast: boolean) {
    const p = r.progress;
    const st = STATUS[p.status];
    const editing = this.editing === r.category.id;
    return html`<div class="br">
      <div class="h">
        <span class="dot" style="background:${r.category.color}"></span>
        <strong class="grow">${r.name}</strong>
        <span class="badge ${st.cls}">${st.label}</span>
        <button class="icon-btn" aria-label="Editar ${r.name}" @click=${() => (this.editing = editing ? null : r.category.id)}>${icon('edit', 16)}</button>
        <button class="icon-btn" aria-label="Quitar ${r.name}" @click=${() => this.onRemove(r)}>${icon('trash', 16)}</button>
      </div>
      ${budgetBar(p, el)}
      <div class="t small">
        <span><b>${m0(p.spent)}</b> de ${m0(p.budget)}</span>
        ${p.planned ? html`<span class="muted">+ ${m0(p.planned)} previsto</span>` : nothing}
        ${!isPast ? html`<span class="muted">proyectado ${m0(p.projected)}</span>` : nothing}
        <span class="grow"></span>
        ${isPast
          ? html`<span class=${p.spent > p.budget ? 'neg' : 'pos'}>${p.spent > p.budget ? `${m0(p.spent - p.budget)} de más` : `sobraron ${m0(p.budget - p.spent)}`}</span>`
          : p.remaining >= 0
            ? html`<span class="pos">quedan ${m0(p.remaining)}${p.perDay != null ? html` · ${m0(p.perDay)}/día` : nothing}</span>`
            : html`<span class="neg">${m0(-p.remaining)} por encima</span>`}
      </div>
      ${r.children.length ? html`<div class="small muted">Incluye ${r.children.join(', ')}</div>` : nothing}
      ${r.version.fromMonth !== this.month ? html`<div class="small muted">Vigente desde ${formatMonth(r.version.fromMonth)}</div>` : nothing}
      ${editing
        ? html`<div class="ed">
            <input inputmode="decimal" aria-label="Nuevo monto" .value=${formatMoney(p.budget, 'ARS', { symbol: false })} @keydown=${(e: KeyboardEvent) => e.key === 'Enter' && this.save(r.category.id, parseMoney((e.target as HTMLInputElement).value) ?? 0)} />
            <button class="btn primary" @click=${(e: Event) => this.save(r.category.id, parseMoney(((e.target as HTMLElement).previousElementSibling as HTMLInputElement).value) ?? 0)}>Guardar desde ${formatMonth(this.month)}</button>
          </div>`
        : nothing}
    </div>`;
  }

  private renderAdd(d: MonthBudgets) {
    const used = new Set(d.rows.map((r) => r.category.id));
    const opts = this.cats.filter((c) => !used.has(c.id) && !(c.parentId && used.has(c.parentId)));
    return html`<div class="add">
      <select aria-label="Categoría" @change=${(e: Event) => (this.newCat = (e.target as HTMLSelectElement).value)}>
        <option value="" ?selected=${!this.newCat}>Agregar presupuesto para…</option>
        ${opts.map((c) => html`<option value=${c.id} ?selected=${this.newCat === c.id}>${this.names.get(c.id)}</option>`)}
      </select>
      <input inputmode="decimal" aria-label="Monto mensual" placeholder="Monto por mes" .value=${this.newAmount ? formatMoney(this.newAmount, 'ARS', { symbol: false }) : ''} @change=${(e: Event) => (this.newAmount = parseMoney((e.target as HTMLInputElement).value) ?? 0)} />
      <button class="btn primary" @click=${this.addNew}>${icon('plus', 16)} Agregar</button>
    </div>`;
  }

  private renderSuggestions() {
    const n = this.sugg.filter((s) => this.picked.has(s.category.id)).length;
    return html`<section class="card sug">
      <div class="card-head"><h2>Sugeridos</h2></div>
      <p class="small muted">Según tu promedio de los últimos 3 meses. Tildá los que quieras crear y después ajustalos.</p>
      ${this.sugg.map((s) => html`<label class="list-row">
        <input type="checkbox" .checked=${this.picked.has(s.category.id)} @change=${() => { const p = new Set(this.picked); p.has(s.category.id) ? p.delete(s.category.id) : p.add(s.category.id); this.picked = p; }} />
        <span class="grow">${s.name}</span><span class="num">${m0(s.amount)}</span>
      </label>`)}
      <button class="btn primary full" ?disabled=${!n} @click=${this.createSuggested}>Crear ${n} presupuestos</button>
    </section>`;
  }

  static styles = [
    sharedStyles,
    barStyles,
    css`
      .mnav { display: flex; align-items: center; gap: 6px; }
      .mnav strong { min-width: 150px; text-align: center; }
      .hint { font-size: 12px; color: var(--text-3); }
      .tot { display: flex; flex-direction: column; gap: 14px; }
      .kp { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
      .kp div { display: flex; flex-direction: column; gap: 2px; }
      .kp strong { font-size: 20px; }
      .br { display: flex; flex-direction: column; gap: 7px; padding: 12px 0; border-bottom: 1px solid var(--border); }
      .br:last-of-type { border-bottom: 0; }
      .h { display: flex; align-items: center; gap: 8px; }
      .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
      .grow { flex: 1; min-width: 0; }
      .t { display: flex; gap: 10px; flex-wrap: wrap; align-items: baseline; }
      .ed { display: flex; gap: 8px; flex-wrap: wrap; }
      .ed input { max-width: 180px; }
      .add { display: grid; grid-template-columns: 1fr 160px auto; gap: 8px; margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--border); }
      .side { display: flex; flex-direction: column; gap: 16px; }
      .nolink { cursor: default; }
      .sug label { cursor: pointer; }
      .sug input { width: auto; min-height: 0; }
      .full { width: 100%; justify-content: center; margin-top: 10px; }
      .how p { margin: 0 0 8px; }
      .hatch { display: inline-block; width: 18px; height: 8px; border-radius: 3px; background: repeating-linear-gradient(45deg, var(--text-3) 0 3px, transparent 3px 6px); opacity: 0.6; vertical-align: middle; }
      @media (max-width: 720px) { .add { grid-template-columns: 1fr 1fr; } .add select { grid-column: 1 / -1; } .mnav strong { min-width: 120px; } }
    `,
  ];
}
customElements.define('fp-budgets', FpBudgets);
