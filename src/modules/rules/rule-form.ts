import { LitElement, html, css } from 'lit';
import { toast } from '../../core/events';
import { today, monthKey, formatMonth, addDays, formatDate } from '../../core/dates';
import { formatMoney, parseMoney } from '../../core/money';
import { occurrencesBetween, type Adjustment, type DayRule, type Frequency, type IndexName } from '../../core/schedule';
import { sharedStyles } from '../../ui/shared-styles';
import { back, money } from '../../ui/format';
import { confirmDialog } from '../../ui/dialog';
import { listAccounts } from '../accounts/service';
import { KIND_LABEL, KIND_ORDER, type Account } from '../accounts/model';
import { categoriesRepo, buildTree } from '../categories/service';
import type { Category } from '../categories/model';
import { rulesRepo, scheduleContext } from './service';
import { toSpec, type Rule } from './model';
import '../documents/attachments';

type Draft = Omit<Rule, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'rev'>;
type AdjKind = 'none' | Adjustment['kind'];

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export class FpRuleForm extends LitElement {
  static properties = { ruleId: { type: String }, d: { state: true }, amountText: { state: true }, depositText: { state: true }, error: { state: true }, preview: { state: true } };
  declare ruleId: string;
  declare d: Draft | null;
  declare amountText: string;
  declare depositText: string;
  declare error: string;
  declare preview: Array<{ date: string; amount: number | null; estimated: boolean }>;
  private accounts: Account[] = [];
  private cats: Category[] = [];
  private others: Rule[] = [];

  constructor() {
    super();
    this.ruleId = '';
    this.d = null;
    this.amountText = '';
    this.depositText = '';
    this.error = '';
    this.preview = [];
  }

  async connectedCallback() {
    super.connectedCallback();
    this.accounts = await listAccounts();
    this.cats = await categoriesRepo.list();
    const all = await rulesRepo.list();
    this.others = all.filter((r) => r.id !== this.ruleId);
    const m = monthKey(today());
    if (this.ruleId) {
      const r = all.find((x) => x.id === this.ruleId);
      if (!r) return void (this.error = 'La regla no existe.');
      const { id: _i, createdAt: _c, updatedAt: _u, deletedAt: _dl, rev: _r, ...rest } = r;
      this.d = { ...rest, overrides: rest.overrides ?? {} };
      if (!this.accounts.some((a) => a.id === r.accountId)) this.accounts.push(...(await listAccounts({ includeArchived: true })).filter((a) => a.id === r.accountId));
    } else {
      const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
      this.d = {
        name: '', type: q.get('tipo') === 'ingreso' ? 'income' : 'expense', accountId: this.accounts[0]?.id ?? '', categoryId: '', merchant: '', notes: '',
        amount: 0, amountFrom: m, dayRule: { kind: 'fixed', day: 10, shift: 'next' }, frequency: { kind: 'monthly', every: 1 },
        startMonth: m, endMonth: null, adjustment: null, overrides: {}, active: true,
      };
    }
    this.amountText = this.d.amount ? formatMoney(this.d.amount, 'ARS', { symbol: false }) : '';
    const adj = this.d.adjustment;
    this.depositText = adj?.kind === 'deposit' && adj.currentDeposit != null ? formatMoney(adj.currentDeposit, 'ARS', { symbol: false }) : '';
    this.refreshPreview();
  }

  private set(patch: Partial<Draft>) {
    this.d = { ...this.d!, ...patch };
    this.refreshPreview();
  }

  private build(): Draft | null {
    const d = this.d!;
    let amount = d.amount;
    const adj = d.adjustment;
    if (!adj || adj.kind === 'percent' || adj.kind === 'index') {
      const v = parseMoney(this.amountText);
      if (v == null || v <= 0) return null;
      amount = v;
    }
    let adjustment = adj;
    if (adj?.kind === 'deposit') adjustment = { ...adj, currentDeposit: this.depositText.trim() ? parseMoney(this.depositText) : null };
    return { ...d, amount, adjustment };
  }

  private async refreshPreview() {
    const d = this.build();
    if (!d) {
      this.preview = [];
      return;
    }
    const ctx = await scheduleContext(this.others);
    const spec = toSpec({ ...d, id: this.ruleId || 'draft', createdAt: '', updatedAt: '', deletedAt: null, rev: 0 } as Rule);
    const map = new Map(ctx.rules);
    map.set(spec.id, spec);
    try {
      this.preview = occurrencesBetween({ ...spec, active: true }, today(), addDays(today(), 400), { ...ctx, rules: map }).slice(0, 6);
    } catch {
      this.preview = [];
    }
  }

  private async save(e: Event) {
    e.preventDefault();
    const d = this.build();
    if (!d) return void (this.error = 'Ingresá un importe válido.');
    if (!d.name.trim()) return void (this.error = 'Poné un nombre.');
    if (!d.accountId) return void (this.error = 'Elegí una cuenta.');
    if (!d.categoryId) return void (this.error = 'Elegí una categoría.');
    if (d.frequency.kind === 'months' && !d.frequency.months.length) return void (this.error = 'Elegí al menos un mes.');
    if (d.endMonth && d.endMonth < d.startMonth) return void (this.error = 'El mes final es anterior al inicial.');
    if ((d.adjustment?.kind === 'linked' || d.adjustment?.kind === 'deposit') && !d.adjustment.ruleId) return void (this.error = 'Elegí la regla vinculada.');
    const data = { ...d, name: d.name.trim() };
    if (this.ruleId) await rulesRepo.update(this.ruleId, data);
    else await rulesRepo.create(data);
    toast('Regla guardada', 'success');
    back('/recurrentes');
  }

  private async toggleActive() {
    await rulesRepo.update(this.ruleId, { active: !this.d!.active });
    toast(this.d!.active ? 'Regla pausada: deja de generar previstos' : 'Regla reactivada', 'success');
    back('/recurrentes');
  }

  private async onDelete() {
    const ok = await confirmDialog({
      title: 'Eliminar regla',
      message: 'Deja de generar previstos. Los movimientos ya confirmados se mantienen. Queda en el historial de cambios.',
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (!ok) return;
    await rulesRepo.remove(this.ruleId);
    toast('Regla eliminada', 'success');
    location.hash = '#/recurrentes';
  }

  private setAdjKind(k: AdjKind) {
    const m = monthKey(today());
    const adj: Adjustment | null =
      k === 'none' ? null
      : k === 'percent' ? { kind: 'percent', percent: 10, everyMonths: 3, anchor: this.d!.startMonth }
      : k === 'index' ? { kind: 'index', index: 'ICL', everyMonths: 4, anchor: this.d!.startMonth }
      : k === 'linked' ? { kind: 'linked', ruleId: '', ratio: 0.5 }
      : { kind: 'deposit', ruleId: '', currentDeposit: null };
    this.set({ adjustment: adj, amountFrom: adj && (adj.kind === 'percent' || adj.kind === 'index') ? this.d!.amountFrom : m });
  }

  private setAdj(patch: Record<string, unknown>) {
    this.set({ adjustment: { ...this.d!.adjustment!, ...patch } as Adjustment });
  }

  private accountOptions(selected: string) {
    return KIND_ORDER.map((k) => {
      const list = this.accounts.filter((a) => a.kind === k);
      return list.length ? html`<optgroup label=${KIND_LABEL[k]}>${list.map((a) => html`<option value=${a.id} ?selected=${a.id === selected}>${a.name}</option>`)}</optgroup>` : null;
    });
  }

  render() {
    const d = this.d;
    if (!d) return html`<div class="page">${this.error ? html`<p class="error">${this.error}</p>` : null}</div>`;
    const tree = buildTree(this.cats, d.type);
    const adj = d.adjustment;
    const adjKind: AdjKind = adj?.kind ?? 'none';
    const showAmount = !adj || adj.kind === 'percent' || adj.kind === 'index';
    const day = d.dayRule;
    const freq = d.frequency;
    const val = (e: Event) => (e.target as HTMLInputElement).value;

    return html`<div class="page narrow">
      <div class="page-header"><h1>${this.ruleId ? 'Editar regla' : 'Nueva regla recurrente'}</h1></div>
      <form class="stack" @submit=${this.save}>
        <section class="card stack">
          <div class="seg"><button type="button" class=${d.type === 'expense' ? 'on' : ''} @click=${() => this.set({ type: 'expense', categoryId: '' })}>Gasto</button><button type="button" class=${d.type === 'income' ? 'on' : ''} @click=${() => this.set({ type: 'income', categoryId: '' })}>Ingreso</button></div>
          <div class="form-grid">
            <div class="field"><label>Nombre</label><input .value=${d.name} placeholder=${d.type === 'income' ? 'Ej: Mi sueldo' : 'Ej: Alquiler, Edemsa'} @input=${(e: Event) => this.set({ name: val(e) })} /></div>
            <div class="field"><label>Cuenta</label><select @change=${(e: Event) => this.set({ accountId: val(e) })}>${this.accountOptions(d.accountId)}</select></div>
            <div class="field"><label>Categoría</label>
              <select @change=${(e: Event) => this.set({ categoryId: val(e) })}>
                <option value="" ?selected=${!d.categoryId}>Elegí…</option>
                ${tree.map((n) => html`<optgroup label=${n.category.name}><option value=${n.category.id} ?selected=${d.categoryId === n.category.id}>${n.category.name} (general)</option>${n.children.map((c) => html`<option value=${c.id} ?selected=${d.categoryId === c.id}>${c.name}</option>`)}</optgroup>`)}
              </select>
            </div>
            <div class="field"><label>${d.type === 'income' ? 'Pagador (opcional)' : 'Proveedor (opcional)'}</label><input .value=${d.merchant} @input=${(e: Event) => this.set({ merchant: val(e) })} /></div>
          </div>
        </section>

        <section class="card stack">
          <h2>Cuándo</h2>
          <div class="form-grid">
            <div class="field"><label>Día</label>
              <select @change=${(e: Event) => this.set({ dayRule: val(e) === 'business' ? { kind: 'business', n: 4 } : { kind: 'fixed', day: 10, shift: 'next' } })}>
                <option value="fixed" ?selected=${day.kind === 'fixed'}>Día fijo del mes</option>
                <option value="business" ?selected=${day.kind === 'business'}>N° día hábil del mes</option>
              </select>
            </div>
            ${day.kind === 'fixed'
              ? html`<div class="field"><label>Día del mes</label><input type="number" min="1" max="31" .value=${String(day.day)} @input=${(e: Event) => this.set({ dayRule: { ...day, day: Math.min(31, Math.max(1, Number(val(e)) || 1)) } })} /></div>
                  <div class="field"><label>Si cae en día no hábil</label>
                    <select @change=${(e: Event) => this.set({ dayRule: { ...day, shift: val(e) as 'none' } as DayRule })}>
                      <option value="next" ?selected=${day.shift === 'next'}>Pasa al hábil siguiente</option>
                      <option value="previous" ?selected=${day.shift === 'previous'}>Pasa al hábil anterior</option>
                      <option value="none" ?selected=${day.shift === 'none'}>Queda igual</option>
                    </select>
                  </div>`
              : html`<div class="field"><label>Día hábil N°</label><input type="number" min="1" max="20" .value=${String(day.n)} @input=${(e: Event) => this.set({ dayRule: { kind: 'business', n: Math.min(20, Math.max(1, Number(val(e)) || 1)) } })} /><span class="help">Descuenta fines de semana y feriados.</span></div>`}
            <div class="field"><label>Frecuencia</label>
              <select @change=${(e: Event) => this.set({ frequency: (val(e) === 'months' ? { kind: 'months', months: [6, 12] } : { kind: 'monthly', every: Number(val(e)) }) as Frequency })}>
                ${[1, 2, 3, 4, 6, 12].map((n) => html`<option value=${n} ?selected=${freq.kind === 'monthly' && freq.every === n}>${n === 1 ? 'Todos los meses' : `Cada ${n} meses`}</option>`)}
                <option value="months" ?selected=${freq.kind === 'months'}>Solo en ciertos meses</option>
              </select>
            </div>
          </div>
          ${freq.kind === 'months'
            ? html`<div class="months">${MONTHS.map((l, i) => {
                const on = freq.months.includes(i + 1);
                return html`<button type="button" class="chip ${on ? 'on' : ''}" @click=${() => this.set({ frequency: { kind: 'months', months: on ? freq.months.filter((x) => x !== i + 1) : [...freq.months, i + 1].sort((a, b) => a - b) } })}>${l}</button>`;
              })}</div>`
            : null}
          <div class="form-grid">
            <div class="field"><label>Desde (mes)</label><input type="month" .value=${d.startMonth} @change=${(e: Event) => val(e) && this.set({ startMonth: val(e) })} />
              ${d.startMonth < monthKey(today()) && !this.ruleId ? html`<span class="help" style="color: var(--c-warning)">Empieza en un mes pasado: se van a generar cobros o pagos vencidos desde ${d.startMonth.split('-').reverse().join('/')}. Si ya ocurrieron, poné el mes actual (el aumento por porcentaje o índice usa su propia fecha base).</span>` : null}</div>
            <div class="field"><label>Hasta (opcional)</label><input type="month" .value=${d.endMonth ?? ''} @change=${(e: Event) => this.set({ endMonth: val(e) || null })} /><span class="help">Ej: último mes del contrato.</span></div>
          </div>
        </section>

        <section class="card stack">
          <h2>Cuánto</h2>
          <div class="form-grid">
            <div class="field"><label>Tipo de importe</label>
              <select @change=${(e: Event) => this.setAdjKind(val(e) as AdjKind)}>
                <option value="none" ?selected=${adjKind === 'none'}>Fijo</option>
                <option value="index" ?selected=${adjKind === 'index'}>Se actualiza por índice (ICL, IPC…)</option>
                <option value="percent" ?selected=${adjKind === 'percent'}>Se actualiza un % fijo</option>
                <option value="linked" ?selected=${adjKind === 'linked'}>Proporción de otra regla (ej. aguinaldo)</option>
                <option value="deposit" ?selected=${adjKind === 'deposit'}>Ajuste de garantía / depósito</option>
              </select>
            </div>
            ${showAmount
              ? html`<div class="field"><label>Importe vigente ($)</label><input inputmode="decimal" .value=${this.amountText} @input=${(e: Event) => { this.amountText = val(e); this.refreshPreview(); }} /></div>`
              : null}
            ${adj && (adj.kind === 'percent' || adj.kind === 'index')
              ? html`<div class="field"><label>Vigente desde (mes)</label><input type="month" .value=${d.amountFrom} @change=${(e: Event) => val(e) && this.set({ amountFrom: val(e) })} /><span class="help">Mes en que empezó a regir este importe.</span></div>`
              : null}
          </div>
          ${adj?.kind === 'index'
            ? html`<div class="form-grid">
                <div class="field"><label>Índice</label><select @change=${(e: Event) => this.setAdj({ index: val(e) as IndexName })}>${(['ICL', 'IPC', 'CER', 'UVA', 'Otro'] as IndexName[]).map((i) => html`<option ?selected=${adj.index === i}>${i}</option>`)}</select></div>
                <div class="field"><label>Cada (meses)</label><input type="number" min="1" max="12" .value=${String(adj.everyMonths)} @input=${(e: Event) => this.setAdj({ everyMonths: Math.max(1, Number(val(e)) || 1) })} /></div>
                <div class="field"><label>Contando desde (inicio del contrato)</label><input type="month" .value=${adj.anchor} @change=${(e: Event) => val(e) && this.setAdj({ anchor: val(e) })} /></div>
              </div>
              <p class="muted small">Los meses de ajuste se estiman con la inflación supuesta de Ajustes. Cuando sepas el importe real, lo confirmás desde la Agenda y pasa a ser la nueva base.</p>`
            : null}
          ${adj?.kind === 'percent'
            ? html`<div class="form-grid">
                <div class="field"><label>Aumento (%)</label><input inputmode="decimal" .value=${String(adj.percent)} @input=${(e: Event) => this.setAdj({ percent: Number(val(e).replace(',', '.')) || 0 })} /></div>
                <div class="field"><label>Cada (meses)</label><input type="number" min="1" max="12" .value=${String(adj.everyMonths)} @input=${(e: Event) => this.setAdj({ everyMonths: Math.max(1, Number(val(e)) || 1) })} /></div>
                <div class="field"><label>Contando desde</label><input type="month" .value=${adj.anchor} @change=${(e: Event) => val(e) && this.setAdj({ anchor: val(e) })} /></div>
              </div>`
            : null}
          ${adj?.kind === 'linked' || adj?.kind === 'deposit'
            ? html`<div class="form-grid">
                <div class="field"><label>${adj.kind === 'linked' ? 'Regla base' : 'Regla del alquiler'}</label>
                  <select @change=${(e: Event) => this.setAdj({ ruleId: val(e) })}>
                    <option value="" ?selected=${!adj.ruleId}>Elegí…</option>
                    ${this.others.map((r) => html`<option value=${r.id} ?selected=${adj.ruleId === r.id}>${r.name}</option>`)}
                  </select>
                </div>
                ${adj.kind === 'linked'
                  ? html`<div class="field"><label>Porcentaje</label><input inputmode="decimal" .value=${String(Math.round(adj.ratio * 10000) / 100)} @input=${(e: Event) => this.setAdj({ ratio: (Number(val(e).replace(',', '.')) || 0) / 100 })} /><span class="help">Aguinaldo: 50.</span></div>`
                  : html`<div class="field"><label>Depósito actual ($)</label><input inputmode="decimal" .value=${this.depositText} placeholder="Lo que tiene hoy el propietario" @input=${(e: Event) => { this.depositText = val(e); this.refreshPreview(); }} /><span class="help">Cada vez se paga la diferencia entre el alquiler nuevo y este depósito.</span></div>`}
              </div>`
            : null}
        </section>

        <section class="card stack">
          <h2>Próximas fechas</h2>
          ${this.preview.length
            ? html`<div class="prev">${this.preview.map((p) => html`<div><span class="num">${formatDate(p.date)}</span><span>${p.amount != null ? money(p.amount) : html`<span class="badge warning">Completar datos</span>`}${p.estimated ? html` <span class="est">estimado</span>` : null}</span></div>`)}</div>`
            : html`<p class="muted small">Completá los datos para ver las próximas fechas.</p>`}
          ${d.endMonth ? html`<p class="muted small">Última: ${formatMonth(d.endMonth)}.</p>` : null}
        </section>

        <div class="field"><label>Notas</label><textarea rows="2" .value=${d.notes} @input=${(e: Event) => this.set({ notes: (e.target as HTMLTextAreaElement).value })}></textarea></div>
        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row">
          <button class="btn primary" type="submit">Guardar</button>
          <button class="btn" type="button" @click=${() => back('/recurrentes')}>Cancelar</button>
          ${this.ruleId
            ? html`<span style="flex:1"></span><button class="btn" type="button" @click=${this.toggleActive}>${d.active ? 'Pausar' : 'Reactivar'}</button><button class="btn danger" type="button" @click=${this.onDelete}>Eliminar</button>`
            : null}
        </div>
      </form>
      ${this.ruleId ? html`<section class="card" style="margin-top:16px"><fp-attachments .link=${`rule:${this.ruleId}`}></fp-attachments></section>` : null}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 820px; }
      .seg { align-self: flex-start; }
      .months { display: flex; flex-wrap: wrap; gap: 6px; }
      .chip { font: inherit; font-size: 13px; border: 1px solid var(--border); background: var(--surface); color: var(--text-2); padding: 6px 12px; border-radius: 999px; cursor: pointer; }
      .chip.on { background: var(--c-primary); border-color: var(--c-primary); color: var(--c-on-primary); }
      .prev { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 6px 18px; }
      .prev div { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px dashed var(--border); }
      .est { font-size: 11px; color: var(--c-info); }
    `,
  ];
}
customElements.define('fp-rule-form', FpRuleForm);
