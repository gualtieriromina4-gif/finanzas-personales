import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { today, formatDate, formatMonth, monthKey } from '../../core/dates';
import { parseMoney, type Cents } from '../../core/money';
import { toTodayPesos, type DayPoint } from '../../core/projection';
import { getSettings } from '../../data/settings';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import '../../ui/line-chart';
import { buildCashflow, purchaseFlows, type CashflowResult } from './service';

type Range = 3 | 6 | 12 | 24;

export class FpCashflow extends LitElement {
  static properties = {
    r: { state: true }, real: { state: true }, range: { state: true }, openMonth: { state: true }, showBreakdown: { state: true },
    sim: { state: true }, simResult: { state: true },
  };
  declare r: CashflowResult | null;
  declare real: boolean;
  declare range: Range;
  declare openMonth: string | null;
  declare showBreakdown: boolean;
  declare sim: { amount: string; installments: number; label: string; error: string };
  declare simResult: { base: CashflowResult; with: CashflowResult; amount: Cents } | null;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.r = null;
    this.real = false;
    this.range = 12;
    this.openMonth = null;
    this.showBreakdown = false;
    this.sim = { amount: '', installments: 1, label: '', error: '' };
    this.simResult = null;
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
    this.r = await buildCashflow();
    this.simResult = null;
  }

  /** Importe en nominal o en pesos de hoy según el selector. */
  private v(amount: Cents, date: string): Cents {
    return this.real ? toTodayPesos(amount, today(), date, getSettings().assumedMonthlyInflation) : amount;
  }

  private async runSim(e: Event) {
    e.preventDefault();
    const amount = parseMoney(this.sim.amount);
    if (amount == null || amount <= 0) return void (this.sim = { ...this.sim, error: 'Ingresá un importe válido.' });
    this.sim = { ...this.sim, error: '' };
    const label = this.sim.label.trim() || 'Compra simulada';
    const withP = await buildCashflow(purchaseFlows(amount, this.sim.installments, today(), label));
    this.simResult = { base: this.r!, with: withP, amount };
  }

  private renderSim() {
    const s = this.simResult;
    if (!s) return null;
    const ok = !s.with.belowCushion || (s.base.belowCushion && s.with.belowCushion.date >= s.base.belowCushion.date);
    const neg = s.with.negative;
    return html`<div class="sim-res ${neg ? 'bad' : ok ? 'good' : 'warn'}">
      <strong>${neg ? `No alcanza: el ${formatDate(neg.date)} el saldo quedaría en ${money(neg.balance)}.` : ok ? 'Podés hacerla sin bajar del colchón.' : `Es posible, pero el ${formatDate(s.with.belowCushion!.date)} quedarías por debajo del colchón.`}</strong>
      <div class="grid3">
        <div><span class="muted small">Capacidad de compra</span><span>${money(s.base.capacity)} → <b>${money(s.with.capacity)}</b></span></div>
        <div><span class="muted small">Saldo mínimo 12 meses</span><span>${money(s.base.min12.balance)} → <b>${money(s.with.min12.balance)}</b></span></div>
        <div><span class="muted small">Saldo en 12 meses</span><span>${money(s.base.milestones[3].balance)} → <b>${money(s.with.milestones[3].balance)}</b></span></div>
      </div>
      <p class="muted small">Simulación: no se guarda nada. ${this.sim.installments > 1 ? `Se supone una cuota mensual desde hoy.` : 'Pago de contado hoy.'}</p>
    </div>`;
  }

  private renderDays(days: DayPoint[]) {
    return html`<div class="days">
      ${days.filter((d) => d.events.length).length === 0 ? html`<p class="muted small">Sin movimientos previstos este mes (solo gasto variable estimado).</p>` : null}
      ${days.map((d) =>
        d.events.length
          ? html`<div class="day">
              <div class="dh"><span>${formatDate(d.date, 'long').replace(/ de \d{4}$/, '')}</span><span class="num ${d.balance < 0 ? 'neg' : ''}">Saldo ${money(this.v(d.balance, d.date))}</span></div>
              ${d.events.map((e) => html`<div class="ev"><span>${e.label}${e.estimated ? html` <span class="est">estimado</span>` : null}</span>${money(this.v(e.amount, d.date), 'ARS', { tone: e.amount > 0 ? 'income' : 'none', signed: true })}</div>`)}
            </div>`
          : null,
      )}
    </div>`;
  }

  render() {
    const r = this.r;
    if (!r) return html`<div class="page"></div>`;
    const t = today();
    const a = r.available;
    const n = Math.min(r.projection.days.length, Math.round(this.range * 30.44) + 1);
    const pts = r.projection.days.slice(0, n).map((d) => ({ x: d.date, y: this.v(d.balance, d.date) }));
    const months = r.months.slice(0, this.range + 1);

    return html`<div class="page">
      <div class="page-header">
        <div><h1>Flujo de fondos</h1><p class="sub">Saldo líquido en pesos proyectado con tus ingresos, vencimientos, tarjetas y gasto variable</p></div>
        <div class="seg">
          <button class=${!this.real ? 'on' : ''} @click=${() => (this.real = false)}>Pesos nominales</button>
          <button class=${this.real ? 'on' : ''} @click=${() => (this.real = true)}>Pesos de hoy</button>
        </div>
      </div>

      ${r.liquidAccounts === 0
        ? html`<div class="card empty">Para proyectar necesito tus cuentas con su saldo actual.<br /><br /><a class="btn primary" href="#/cuentas">Ir a Cuentas</a></div>`
        : html`
        ${r.negative
          ? html`<div class="banner bad">${icon('alert', 18)} El saldo proyectado queda negativo el <b>${formatDate(r.negative.date)}</b> (${money(r.negative.balance)}).</div>`
          : r.belowCushion
            ? html`<div class="banner warn">${icon('alert', 18)} El ${formatDate(r.belowCushion.date)} el saldo baja del colchón (${money(r.belowCushion.balance)}).</div>`
            : null}

        <div class="kpis">
          <div class="card k main-k">
            <span class="muted small">Dinero disponible hoy</span>
            <strong class=${a.available < 0 ? 'neg' : ''}>${money(a.available)}</strong>
            <button class="linkbtn" @click=${() => (this.showBreakdown = !this.showBreakdown)}>${this.showBreakdown ? 'Ocultar' : '¿Cómo se calcula?'}</button>
          </div>
          <div class="card k"><span class="muted small">Capacidad real de compra</span><strong>${money(r.capacity)}</strong><span class="muted small">sin bajar del colchón en 12 meses</span></div>
          ${r.milestones.map((m) => html`<div class="card k"><span class="muted small">En ${m.label}</span><strong class=${m.balance < 0 ? 'neg' : ''}>${money(this.v(m.balance, m.date))}</strong><span class="muted small">${formatDate(m.date)}</span></div>`)}
        </div>

        ${this.showBreakdown
          ? html`<section class="card breakdown">
              <div class="bk"><span>Saldo líquido en pesos hoy</span>${money(a.liquid)}</div>
              <div class="bk"><span>− Vencimientos hasta ${a.nextIncome ? `el próximo cobro (${a.nextIncome.label}, ${formatDate(a.nextIncome.date)})` : 'dentro de 30 días'}</span>${money(-a.commitments)}</div>
              ${a.commitmentItems.map((i) => html`<div class="bk sub"><span>${formatDate(i.date < t ? t : i.date).slice(0, 5)} · ${i.label}</span>${money(i.amount)}</div>`)}
              <div class="bk"><span>− Gasto variable estimado hasta ese día</span>${money(-a.variableUntilIncome)}</div>
              <div class="bk"><span>− Colchón mínimo</span>${money(-a.cushion)}</div>
              <div class="bk total"><span>= Disponible hoy</span>${money(a.available)}</div>
              <p class="muted small">La capacidad de compra mira más lejos: es lo máximo que podés gastar hoy sin que ningún día de los próximos 12 meses el saldo quede por debajo del colchón.</p>
            </section>`
          : null}

        <section class="card">
          <div class="card-head">
            <h2>Saldo proyectado</h2>
            <div class="seg small-seg">${([3, 6, 12, 24] as Range[]).map((x) => html`<button class=${this.range === x ? 'on' : ''} @click=${() => (this.range = x)}>${x}m</button>`)}</div>
          </div>
          <fp-line-chart .points=${pts} .threshold=${r.cushion || undefined} thresholdLabel="Colchón"></fp-line-chart>
          <p class="muted small foot">
            Mínimo en 12 meses: <b>${money(r.min12.balance)}</b> el ${formatDate(r.min12.date)} ·
            Gasto variable: ${money(r.variable.monthly)}/mes ${r.variable.mode === 'manual' ? '(manual)' : r.variable.hasHistory ? `(promedio de ${r.variable.basisMonths.length} mes${r.variable.basisMonths.length > 1 ? 'es' : ''})` : '(sin historial)'} ·
            <a href="#/ajustes">ajustar</a>
            ${this.real ? html` · En pesos de hoy con ${getSettings().assumedMonthlyInflation}% mensual` : null}
          </p>
        </section>

        ${r.warnings.length ? html`<div class="warns">${r.warnings.map((w) => html`<p>${icon('info', 15)} ${w}</p>`)}</div>` : null}

        <section class="card">
          <div class="card-head"><h2>Mes a mes</h2><span class="hint">Tocá un mes para ver el detalle diario</span></div>
          <div class="table-wrap"><table>
            <thead><tr><th>Mes</th><th class="r d">Saldo inicial</th><th class="r">Ingresos</th><th class="r d">Fijos</th><th class="r d">Tarjetas</th><th class="r d">Variable est.</th><th class="r m">Egresos</th><th class="r">Saldo final</th><th class="r d">Mínimo</th></tr></thead>
            <tbody>
              ${months.map((m) => {
                const end = m.month === monthKey(t) ? t : `${m.month}-28`;
                const open = this.openMonth === m.month;
                return html`<tr class="mrow ${open ? 'open' : ''}" @click=${() => (this.openMonth = open ? null : m.month)}>
                    <td class="cap"><span class="lg">${formatMonth(m.month)}</span><span class="sh">${formatMonth(m.month).slice(0, 3)} ${m.month.slice(2, 4)}</span></td>
                    <td class="r num d">${money(this.v(m.opening, end), 'ARS', { decimals: 'never' })}</td>
                    <td class="r num pos">${money(this.v(m.income, end), 'ARS', { decimals: 'never' })}</td>
                    <td class="r num d">${money(this.v(-m.fixed, end), 'ARS', { decimals: 'never' })}</td>
                    <td class="r num d">${money(this.v(-m.card, end), 'ARS', { decimals: 'never' })}</td>
                    <td class="r num muted d">${money(this.v(-m.variable, end), 'ARS', { decimals: 'never' })}</td>
                    <td class="r num m">${money(this.v(-(m.fixed + m.card + m.variable + m.extra), end), 'ARS', { decimals: 'never' })}</td>
                    <td class="r num strong ${m.closing < 0 ? 'neg' : ''}">${money(this.v(m.closing, end), 'ARS', { decimals: 'never' })}</td>
                    <td class="r num d ${m.min < r.cushion ? 'neg' : 'muted'}">${money(this.v(m.min, end), 'ARS', { decimals: 'never' })}</td>
                  </tr>
                  ${open ? html`<tr class="detail"><td colspan="9">${this.renderDays(r.projection.days.filter((d) => d.date.startsWith(m.month)))}</td></tr>` : null}`;
              })}
            </tbody>
          </table></div>
        </section>

        <section class="card">
          <div class="card-head"><h2>¿Puedo comprar…?</h2></div>
          <form class="form-grid" @submit=${this.runSim}>
            <div class="field"><label>Qué</label><input .value=${this.sim.label} placeholder="Ej: notebook" @input=${(e: Event) => (this.sim = { ...this.sim, label: (e.target as HTMLInputElement).value })} /></div>
            <div class="field"><label>Importe total ($)</label><input inputmode="decimal" .value=${this.sim.amount} @input=${(e: Event) => (this.sim = { ...this.sim, amount: (e.target as HTMLInputElement).value })} /></div>
            <div class="field"><label>Forma de pago</label>
              <select @change=${(e: Event) => (this.sim = { ...this.sim, installments: Number((e.target as HTMLSelectElement).value) })}>
                ${[1, 3, 6, 12, 18].map((x) => html`<option value=${x} ?selected=${this.sim.installments === x}>${x === 1 ? 'Contado' : `${x} cuotas sin interés`}</option>`)}
              </select>
            </div>
            <div class="field btnfield"><button class="btn primary" type="submit">Simular</button></div>
          </form>
          ${this.sim.error ? html`<p class="error">${this.sim.error}</p>` : null}
          ${this.renderSim()}
        </section>`}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .page > section { margin-bottom: 16px; }
      .kpis { display: grid; grid-template-columns: 1.3fr 1.1fr repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }
      .k { display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; }
      .k strong { font-size: 19px; }
      .main-k { background: var(--c-primary-soft); border-color: transparent; }
      .main-k strong { font-size: 26px; color: var(--c-primary); }
      .main-k strong.neg, .k strong.neg { color: var(--c-danger); }
      .linkbtn { font: inherit; font-size: 13px; color: var(--c-primary); background: none; border: 0; cursor: pointer; padding: 0; text-align: left; text-decoration: underline; }
      .banner { display: flex; gap: 8px; align-items: center; padding: 11px 14px; border-radius: var(--radius); margin-bottom: 14px; font-size: 14px; }
      .banner.bad { background: var(--c-danger-soft); color: var(--c-danger); }
      .banner.warn { background: var(--c-warning-soft); color: var(--c-warning); }
      .breakdown { display: flex; flex-direction: column; gap: 2px; }
      .bk { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; font-size: 14px; }
      .bk.sub { font-size: 13px; color: var(--text-3); padding: 2px 0 2px 14px; }
      .bk.total { border-top: 1px solid var(--border); font-weight: 700; margin-top: 4px; padding-top: 10px; }
      .small-seg button { padding: 5px 10px; font-size: 13px; }
      .foot { margin-top: 8px; }
      .warns { background: var(--c-info-soft); color: var(--c-info); border-radius: var(--radius); padding: 10px 14px; margin-bottom: 16px; font-size: 13px; }
      .warns p { display: flex; gap: 6px; align-items: flex-start; margin: 3px 0; }
      .table-wrap { overflow-x: auto; }
      th.r, td.r { text-align: right; }
      td { white-space: nowrap; }
      .cap { text-transform: capitalize; font-weight: 600; }
      .m, .sh { display: none; }
      .strong { font-weight: 700; }
      .mrow { cursor: pointer; }
      .mrow:hover td, .mrow.open td { background: var(--surface-2); }
      .detail td { white-space: normal; background: var(--surface-2); }
      .days { display: flex; flex-direction: column; gap: 8px; padding: 4px 0; }
      .day { background: var(--surface); border-radius: 9px; padding: 8px 12px; }
      .dh { display: flex; justify-content: space-between; font-size: 13px; font-weight: 650; color: var(--text-2); margin-bottom: 4px; text-transform: capitalize; }
      .ev { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; padding: 2px 0; }
      .est { font-size: 11px; color: var(--c-info); }
      .btnfield { justify-content: flex-end; }
      .sim-res { margin-top: 14px; border-radius: var(--radius-sm); padding: 14px; display: flex; flex-direction: column; gap: 10px; }
      .sim-res.good { background: var(--c-success-soft); }
      .sim-res.good > strong { color: var(--c-success); }
      .sim-res.warn { background: var(--c-warning-soft); }
      .sim-res.warn > strong { color: var(--c-warning); }
      .sim-res.bad { background: var(--c-danger-soft); }
      .sim-res.bad > strong { color: var(--c-danger); }
      .grid3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
      .grid3 div { display: flex; flex-direction: column; font-size: 14px; }
      @media (max-width: 1100px) { .kpis { grid-template-columns: repeat(3, 1fr); } }
      @media (max-width: 640px) {
        .kpis { grid-template-columns: 1fr 1fr; gap: 8px; }
        .main-k { grid-column: span 2; }
        .k { padding: 11px 12px; }
        .k strong { font-size: 16px; }
        .main-k strong { font-size: 24px; }
        .d { display: none; }
        .m { display: table-cell; }
        .sh { display: inline; }
        .lg { display: none; }
        th, td { padding: 9px 4px; font-size: 12.5px; }
      }
    `,
  ];
}
customElements.define('fp-cashflow', FpCashflow);
