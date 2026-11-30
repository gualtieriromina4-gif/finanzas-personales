import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { today, formatMonth, monthKey } from '../../core/dates';
import { parseMoney, formatMoney, type Currency } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { back, money } from '../../ui/format';
import { confirmDialog } from '../../ui/dialog';
import { listAccounts } from '../accounts/service';
import type { Account } from '../accounts/model';
import { loansRepo } from '../loans/service';
import type { Loan } from '../loans/model';
import { buildCashflow } from '../cashflow/service';
import { goalsRepo, goalViews, projectedMonthlySurplus, type GoalView } from './service';
import { GOAL_COLORS, GOAL_KIND_LABEL, type Goal, type GoalKind } from './model';
import '../documents/attachments';

const STATUS: Record<GoalView['progress']['status'], { label: string; cls: string }> = {
  achieved: { label: 'Cumplido', cls: 'success' },
  on_track: { label: 'Alcanzable', cls: 'success' },
  tight: { label: 'Exigente', cls: 'warning' },
  off_track: { label: 'No alcanza con el ahorro proyectado', cls: 'danger' },
  overdue: { label: 'Fecha vencida', cls: 'danger' },
  no_date: { label: 'Sin fecha', cls: '' },
};

export function goalCard(v: GoalView, surplus: number | null) {
  const g = v.goal;
  const p = v.progress;
  const st = STATUS[p.status];
  const share = surplus && p.monthlyNeeded && surplus > 0 ? Math.round((p.monthlyNeeded / surplus) * 100) : null;
  return html`<a class="card gc ${p.status === 'achieved' ? 'done' : ''}" href="#/objetivos/${g.id}">
    <div class="gh"><span class="dot" style="background:${g.color}"></span><strong>${g.name}</strong><span class="badge ${st.cls}">${st.label}</span></div>
    <div class="nums"><strong class="num">${money(p.current, g.currency)}</strong><span class="muted">de ${money(p.target, g.currency)}</span></div>
    <div class="bar"><span style="width:${p.pct}%;background:${p.status === 'achieved' ? 'var(--c-success)' : g.color}"></span></div>
    <div class="small muted">
      ${Math.round(p.pct)}%${g.targetDate ? ` · meta ${formatMonth(monthKey(g.targetDate))}` : ''}
      ${p.monthlyNeeded && p.status !== 'achieved' ? html` · ahorrar <b>${money(p.monthlyNeeded, g.currency)}/mes</b>${share != null ? ` (${share}% de tu ahorro proyectado)` : ''}` : null}
    </div>
  </a>`;
}

export const goalCardStyles = css`
  .gc { display: flex; flex-direction: column; gap: 9px; text-decoration: none; color: inherit; }
  .gc:hover { border-color: var(--c-primary); }
  .gc.done { background: var(--c-success-soft); border-color: transparent; }
  .gh { display: flex; align-items: center; gap: 9px; }
  .gh strong { flex: 1; }
  .nums { display: flex; align-items: baseline; gap: 8px; }
  .nums strong { font-size: 20px; }
  .bar { height: 9px; background: var(--surface-2); border-radius: 99px; overflow: hidden; }
  .bar span { display: block; height: 100%; border-radius: 99px; }
`;

/* ───────── Lista ───────── */
export class FpGoals extends LitElement {
  static properties = { views: { state: true }, surplus: { state: true } };
  declare views: GoalView[] | null;
  declare surplus: number | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.views = null;
    this.surplus = null;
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
    this.surplus = await projectedMonthlySurplus();
    this.views = await goalViews(undefined, this.surplus);
  }
  render() {
    const v = this.views;
    if (!v) return html`<div class="page"></div>`;
    const active = v.filter((x) => x.progress.status !== 'achieved');
    const needed = active.reduce((a, x) => a + (x.goal.currency === 'ARS' ? x.progress.monthlyNeeded ?? 0 : 0), 0);
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Objetivos</h1><p class="sub">${this.surplus != null ? html`Ahorro mensual proyectado: <b>${money(this.surplus)}</b>${needed ? html` · tus objetivos en pesos piden <b>${money(needed)}/mes</b>` : ''}` : 'Metas de ahorro, fondo de emergencia y deudas a cancelar'}</p></div>
        <a class="btn primary" href="#/objetivos/nuevo">${icon('plus', 17)} Nuevo objetivo</a>
      </div>
      ${this.surplus != null && needed > this.surplus ? html`<p class="warn">${icon('alert', 16)} En conjunto, tus objetivos piden más de lo que proyectás ahorrar por mes. Conviene priorizar o mover fechas.</p>` : null}
      ${v.length === 0
        ? html`<div class="card empty">Todavía no hay objetivos.<br />Ejemplos: fondo de emergencia, escritura, cambiar el auto, viaje, cancelar un préstamo.<br /><br /><a class="btn primary" href="#/objetivos/nuevo">Crear objetivo</a></div>`
        : html`<div class="grid-goals">${v.map((x) => goalCard(x, this.surplus))}</div>`}
    </div>`;
  }
  static styles = [
    sharedStyles,
    goalCardStyles,
    css`
      .grid-goals { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
      .warn { color: var(--c-warning); background: var(--c-warning-soft); padding: 10px 14px; border-radius: var(--radius); display: flex; gap: 6px; align-items: center; margin-bottom: 14px; font-size: 14px; }
    `,
  ];
}
customElements.define('fp-goals', FpGoals);

/* ───────── Formulario ───────── */
export class FpGoalForm extends LitElement {
  static properties = { goalId: { type: String }, g: { state: true }, targetText: { state: true }, manualText: { state: true }, error: { state: true }, ready: { state: true }, view: { state: true }, hint: { state: true } };
  declare goalId: string;
  declare g: Omit<Goal, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'rev'>;
  declare targetText: string;
  declare manualText: string;
  declare error: string;
  declare ready: boolean;
  declare view: GoalView | null;
  declare hint: string;
  private accounts: Account[] = [];
  private loans: Array<{ loan: Loan; name: string }> = [];

  constructor() {
    super();
    this.goalId = '';
    this.g = { name: '', kind: 'savings', target: 0, currency: 'ARS', targetDate: null, accountIds: [], manualAmount: 0, loanId: null, priority: 2, color: GOAL_COLORS[0], notes: '', achievedAt: null };
    this.targetText = '';
    this.manualText = '0';
    this.error = '';
    this.ready = false;
    this.view = null;
    this.hint = '';
  }
  async connectedCallback() {
    super.connectedCallback();
    this.accounts = (await listAccounts()).filter((a) => a.kind === 'liquid' || a.kind === 'investment');
    const accNames = new Map((await listAccounts({ includeArchived: true })).map((a) => [a.id, a.name]));
    this.loans = (await loansRepo.list()).map((loan) => ({ loan, name: accNames.get(loan.accountId) ?? loan.lender }));
    if (this.goalId) {
      const g = await goalsRepo.get(this.goalId);
      if (!g) return void (this.error = 'El objetivo no existe.');
      const { id: _i, createdAt: _c, updatedAt: _u, deletedAt: _d, rev: _r, ...rest } = g;
      this.g = rest;
      this.targetText = formatMoney(g.target, g.currency, { symbol: false });
      this.manualText = formatMoney(g.manualAmount, g.currency, { symbol: false });
      this.view = (await goalViews()).find((x) => x.goal.id === this.goalId) ?? null;
    } else {
      const n = (await goalsRepo.list({ includeDeleted: true })).length;
      this.g = { ...this.g, color: GOAL_COLORS[n % GOAL_COLORS.length] };
      if (new URLSearchParams(location.hash.split('?')[1] ?? '').get('tipo') === 'emergencia') this.g = { ...this.g, kind: 'emergency', name: 'Fondo de emergencia' };
    }
    this.ready = true;
  }
  private set(p: Partial<FpGoalForm['g']>) {
    this.g = { ...this.g, ...p };
  }
  private async suggestEmergency(months: number) {
    const cf = await buildCashflow();
    const rows = cf.months.slice(1, 13);
    if (!rows.length) return;
    const avg = Math.round(rows.reduce((a, r) => a + r.fixed + r.card + r.variable, 0) / rows.length);
    this.targetText = formatMoney(avg * months, 'ARS', { symbol: false, decimals: 'never' });
    this.hint = `${months} meses × ${formatMoney(avg)} de egresos mensuales promedio proyectados (fijos, tarjetas y gasto variable).`;
  }
  private async save(e: Event) {
    e.preventDefault();
    const g = this.g;
    if (!g.name.trim()) return void (this.error = 'Poné un nombre.');
    let target = g.target;
    if (g.kind !== 'debt') {
      const t = parseMoney(this.targetText);
      if (t == null || t <= 0) return void (this.error = 'Monto objetivo inválido.');
      target = t;
    } else if (!g.loanId) return void (this.error = 'Elegí el préstamo.');
    const manual = parseMoney(this.manualText || '0');
    if (manual == null || manual < 0) return void (this.error = 'Ahorro fuera de la app inválido.');
    const data = { ...g, name: g.name.trim(), target, manualAmount: manual };
    if (this.goalId) await goalsRepo.update(this.goalId, data);
    else await goalsRepo.create(data);
    toast('Objetivo guardado', 'success');
    location.replace('#/objetivos');
  }
  private async onDelete() {
    if (!(await confirmDialog({ title: 'Eliminar objetivo', message: 'No afecta tus cuentas ni movimientos. Queda en el historial.', confirmLabel: 'Eliminar', danger: true }))) return;
    await goalsRepo.remove(this.goalId);
    location.replace('#/objetivos');
  }
  private async markAchieved() {
    await goalsRepo.update(this.goalId, { achievedAt: this.g.achievedAt ? null : today() });
    toast(this.g.achievedAt ? 'Objetivo reabierto' : '¡Objetivo cumplido!', 'success');
    location.replace('#/objetivos');
  }
  render() {
    if (!this.ready) return html`<div class="page">${this.error ? html`<p class="error">${this.error}</p>` : null}</div>`;
    const g = this.g;
    const v = (e: Event) => (e.target as HTMLInputElement).value;
    return html`<div class="page narrow">
      <div class="page-header"><h1>${this.goalId ? g.name : 'Nuevo objetivo'}</h1></div>
      ${this.view
        ? html`<section class="card prog">
            ${this.view.parts.map((p) => html`<div class="row between small"><span>${p.label}</span>${money(p.amount, g.currency)}</div>`)}
            <div class="row between"><strong>Total</strong><strong>${money(this.view.progress.current, g.currency)} (${Math.round(this.view.progress.pct)}%)</strong></div>
          </section>`
        : null}
      <form class="card stack" @submit=${this.save}>
        <div class="seg">${(Object.keys(GOAL_KIND_LABEL) as GoalKind[]).map((k) => html`<button type="button" class=${g.kind === k ? 'on' : ''} @click=${() => this.set({ kind: k, name: g.name || (k === 'emergency' ? 'Fondo de emergencia' : '') })}>${GOAL_KIND_LABEL[k]}</button>`)}</div>
        <div class="form-grid">
          <div class="field"><label>Nombre</label><input .value=${g.name} placeholder="Ej: Escritura, Viaje, Cambiar el auto" @input=${(e: Event) => this.set({ name: v(e) })} /></div>
          ${g.kind === 'debt'
            ? html`<div class="field"><label>Préstamo a cancelar</label><select @change=${(e: Event) => this.set({ loanId: v(e) || null })}><option value="">Elegí…</option>${this.loans.map((l) => html`<option value=${l.loan.id} ?selected=${g.loanId === l.loan.id}>${l.name}</option>`)}</select>${this.loans.length ? null : html`<span class="help">Primero cargá el préstamo en Préstamos.</span>`}</div>`
            : html`<div class="field"><label>Moneda</label><select @change=${(e: Event) => this.set({ currency: v(e) as Currency })}><option value="ARS" ?selected=${g.currency === 'ARS'}>Pesos</option><option value="USD" ?selected=${g.currency === 'USD'}>Dólares</option></select></div>
                <div class="field"><label>Monto objetivo (${g.currency})</label><input inputmode="decimal" .value=${this.targetText} @input=${(e: Event) => (this.targetText = v(e))} />
                  ${g.kind === 'emergency' ? html`<span class="help">Sugerir: <button type="button" class="lk" @click=${() => this.suggestEmergency(3)}>3 meses</button> · <button type="button" class="lk" @click=${() => this.suggestEmergency(6)}>6 meses</button> de gastos</span>` : null}
                </div>`}
          <div class="field"><label>Fecha meta (opcional)</label><input type="date" .value=${g.targetDate ?? ''} @change=${(e: Event) => this.set({ targetDate: v(e) || null })} /></div>
          <div class="field"><label>Prioridad</label><select @change=${(e: Event) => this.set({ priority: Number(v(e)) as 1 })}><option value="1" ?selected=${g.priority === 1}>Alta</option><option value="2" ?selected=${g.priority === 2}>Media</option><option value="3" ?selected=${g.priority === 3}>Baja</option></select></div>
        </div>
        ${this.hint ? html`<p class="muted small">${this.hint}</p>` : null}
        ${g.kind !== 'debt'
          ? html`<div class="field"><label>Cuentas destinadas a este objetivo</label>
              <div class="chips">${this.accounts.map((a) => {
                const on = g.accountIds.includes(a.id);
                return html`<button type="button" class="chip ${on ? 'on' : ''}" @click=${() => this.set({ accountIds: on ? g.accountIds.filter((x) => x !== a.id) : [...g.accountIds, a.id] })}>${a.name}${a.currency !== 'ARS' ? ` (${a.currency})` : ''}</button>`;
              })}</div>
              <span class="help">Su saldo cuenta como avance. Lo ideal es una cuenta o inversión separada para cada objetivo.</span>
            </div>
            <div class="field narrowf"><label>Ahorro destinado fuera de la app (${g.currency})</label><input inputmode="decimal" .value=${this.manualText} @input=${(e: Event) => (this.manualText = v(e))} /></div>`
          : null}
        <div class="field"><label>Color</label><div class="colors">${GOAL_COLORS.map((c) => html`<button type="button" class="sw ${g.color === c ? 'on' : ''}" style="background:${c}" @click=${() => this.set({ color: c })}></button>`)}</div></div>
        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row">
          <button class="btn primary" type="submit">Guardar</button>
          <button class="btn" type="button" @click=${() => back('/objetivos')}>Cancelar</button>
          ${this.goalId ? html`<span style="flex:1"></span><button class="btn" type="button" @click=${this.markAchieved}>${g.achievedAt ? 'Reabrir' : 'Marcar cumplido'}</button><button class="btn danger" type="button" @click=${this.onDelete}>Eliminar</button>` : null}
        </div>
      </form>
      ${this.goalId ? html`<section class="card" style="margin-top:16px"><fp-attachments .link=${`goal:${this.goalId}`}></fp-attachments></section>` : null}
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      .between { justify-content: space-between; }
      .prog { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
      .seg { align-self: flex-start; flex-wrap: wrap; }
      .chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .chip { font: inherit; font-size: 13px; border: 1px solid var(--border); background: var(--surface); color: var(--text-2); padding: 6px 12px; border-radius: 999px; cursor: pointer; }
      .chip.on { background: var(--c-primary); border-color: var(--c-primary); color: var(--c-on-primary); }
      .narrowf { max-width: 320px; }
      .lk { font: inherit; font-size: 12px; color: var(--c-primary); background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; }
      .colors { display: flex; gap: 8px; flex-wrap: wrap; }
      .sw { width: 28px; height: 28px; border-radius: 50%; border: 3px solid transparent; cursor: pointer; padding: 0; }
      .sw.on { border-color: var(--surface); box-shadow: 0 0 0 2px var(--text); }
    `,
  ];
}
customElements.define('fp-goal-form', FpGoalForm);

