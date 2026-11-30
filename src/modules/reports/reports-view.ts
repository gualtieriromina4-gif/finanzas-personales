import { LitElement, html, css, nothing } from 'lit';
import { on, toast } from '../../core/events';
import { today, monthKey, formatMonth, formatDate, type MonthKey } from '../../core/dates';
import { formatMoney, type Cents } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import '../../ui/bar-chart';
import '../../ui/multi-line-chart';
import { reportData, presetRange, type Preset, type ReportData } from './service';
import { exportXlsx } from './export';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const shortMonth = (m: MonthKey) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const m0 = (c: Cents) => formatMoney(c, 'ARS', { decimals: 'never' });
const pct = (x: number | null, d = 0) => (x == null ? '—' : `${x.toLocaleString('es-AR', { maximumFractionDigits: d })}%`);
const PRESETS: Array<[Preset, string]> = [['6m', 'Últimos 6 meses'], ['12m', 'Últimos 12 meses'], ['ytd', 'Este año'], ['lastyear', 'Año pasado'], ['custom', 'Elegir meses']];

/** Variación del promedio mensual frente al período anterior. */
function delta(cur: number, curMonths: number, prev: number, prevMonths: number, goodUp: boolean) {
  if (!prevMonths || !prev) return nothing;
  const a = cur / curMonths, b = prev / prevMonths;
  const d = ((a - b) / Math.abs(b)) * 100;
  if (!Number.isFinite(d)) return nothing;
  const good = goodUp ? d >= 0 : d <= 0;
  return html`<span class="small ${Math.abs(d) < 1 ? 'muted' : good ? 'pos' : 'neg'}">${d >= 0 ? '▲' : '▼'} ${pct(Math.abs(d))} vs. período anterior</span>`;
}

export class FpReports extends LitElement {
  static properties = { preset: { state: true }, from: { state: true }, to: { state: true }, real: { state: true }, d: { state: true }, busy: { state: true }, allCats: { state: true } };
  declare preset: Preset;
  declare from: MonthKey;
  declare to: MonthKey;
  declare real: boolean;
  declare d: ReportData | null;
  declare busy: boolean;
  declare allCats: boolean;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.preset = '6m';
    const r = presetRange('6m');
    this.from = r.from;
    this.to = r.to;
    this.real = true;
    this.d = null;
    this.busy = false;
    this.allCats = false;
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
    this.busy = true;
    this.d = await reportData(this.from, this.to, this.real);
    this.busy = false;
  }
  private setPreset(p: Preset) {
    this.preset = p;
    if (p !== 'custom') {
      const r = presetRange(p);
      this.from = r.from;
      this.to = r.to;
      this.load();
    }
  }
  private setCustom(k: 'from' | 'to', v: string) {
    if (!/^\d{4}-\d{2}$/.test(v)) return;
    this[k] = v;
    if (this.from > this.to) return toast('El mes inicial tiene que ser anterior al final', 'warning');
    this.load();
  }
  private async onExcel() {
    if (!this.d) return;
    try {
      await exportXlsx(this.d);
    } catch (e) {
      toast(`No se pudo generar el Excel: ${e instanceof Error ? e.message : e}`, 'danger');
    }
  }

  render() {
    const d = this.d;
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Informes</h1><p class="sub">${d ? `${formatMonth(d.from)} a ${formatMonth(d.to)}${d.real ? ' · en pesos de hoy' : ''}` : 'Cargando…'}</p></div>
        <div class="row noprint">
          <button class="btn" ?disabled=${!d} @click=${this.onExcel}>${icon('download', 17)} Excel</button>
          <button class="btn" @click=${() => window.print()}>${icon('file', 17)} Imprimir / PDF</button>
        </div>
      </div>
      <section class="card controls noprint">
        <select aria-label="Período" @change=${(e: Event) => this.setPreset((e.target as HTMLSelectElement).value as Preset)}>
          ${PRESETS.map(([p, l]) => html`<option value=${p} ?selected=${this.preset === p}>${l}</option>`)}
        </select>
        ${this.preset === 'custom'
          ? html`<label class="mi">Desde <input type="month" .value=${this.from} max=${monthKey(today())} @change=${(e: Event) => this.setCustom('from', (e.target as HTMLInputElement).value)} /></label>
              <label class="mi">Hasta <input type="month" .value=${this.to} max=${monthKey(today())} @change=${(e: Event) => this.setCustom('to', (e.target as HTMLInputElement).value)} /></label>`
          : nothing}
        <div class="seg">
          <button class=${this.real ? 'on' : ''} @click=${() => { this.real = true; this.load(); }}>Pesos de hoy</button>
          <button class=${!this.real ? 'on' : ''} @click=${() => { this.real = false; this.load(); }}>Pesos de cada mes</button>
        </div>
      </section>
      ${!d ? nothing : this.renderBody(d)}
    </div>`;
  }

  private renderBody(d: ReportData) {
    const t = d.total, p = d.prevTotal;
    const labels = d.rows.map((r) => shortMonth(r.month) + (d.currentMonthOpen && r.month === monthKey(today()) ? '*' : ''));
    const empty = !t.income && !t.expense;
    const cats = d.deltas.filter((x) => d.categories.get(x.categoryId)?.kind === 'expense');
    const shownCats = this.allCats ? cats : cats.slice(0, 8);
    const maxCat = Math.max(1, ...cats.map((c) => Math.max(c.current, c.previous)));
    const topIds = cats.slice(0, 10).map((c) => c.categoryId);
    return html`
      ${d.inflationNote ? html`<p class="small muted note">${icon('info', 14)} ${d.inflationNote}</p>` : nothing}
      ${d.currentMonthOpen ? html`<p class="small muted note">* ${formatMonth(monthKey(today()))} está en curso: sus números todavía van a cambiar.</p>` : nothing}
      ${empty
        ? html`<section class="card"><p class="empty">No hay movimientos con categoría en este período. Cargá o importá movimientos para ver informes.</p></section>`
        : html`
      <div class="kpis">
        <div class="card k"><span class="muted small">Ingresos</span><strong class="num pos">${m0(t.income)}</strong><span class="small muted">${m0(Math.round(t.income / t.months))} por mes</span>${delta(t.income, t.months, p.income, p.months, true)}</div>
        <div class="card k"><span class="muted small">Gastos</span><strong class="num">${m0(t.expense)}</strong><span class="small muted">${m0(Math.round(t.expense / t.months))} por mes</span>${delta(t.expense, t.months, p.expense, p.months, false)}</div>
        <div class="card k"><span class="muted small">Resultado</span><strong class="num ${t.net < 0 ? 'neg' : 'pos'}">${m0(t.net)}</strong><span class="small muted">${t.net >= 0 ? 'ahorrado en el período' : 'gastaste más de lo que entró'}</span></div>
        <div class="card k"><span class="muted small">Tasa de ahorro</span><strong class="num">${pct(t.savingsRate)}</strong><span class="small muted">período anterior: ${pct(p.savingsRate)}</span></div>
      </div>

      <section class="card">
        <div class="card-head"><h2>Ingresos y gastos por mes</h2></div>
        <fp-bar-chart .labels=${labels} .series=${[{ name: 'Ingresos', color: '#2f8a4c', values: d.rows.map((r) => r.income) }, { name: 'Gastos', color: '#c8372d', values: d.rows.map((r) => r.expense) }]} .line=${{ name: 'Resultado', color: '#1f6f68', values: d.rows.map((r) => r.net) }}></fp-bar-chart>
      </section>

      <div class="two">
        <section class="card">
          <div class="card-head"><h2>Gastos por categoría</h2><span class="hint">promedio mensual · vs. ${formatMonth(d.prevRange.from)}–${formatMonth(d.prevRange.to)}</span></div>
          ${shownCats.map((c) => {
            const cat = d.categories.get(c.categoryId)!;
            return html`<div class="cr">
              <div class="ch"><span class="dot" style="background:${cat.color}"></span><span class="grow">${cat.name}</span><span class="num">${m0(c.current)}</span><span class="small muted sh">${pct(c.share)}</span></div>
              <div class="bars"><span class="b cur" style="width:${(c.current / maxCat) * 100}%;background:${cat.color}"></span><span class="b prev" style="width:${(c.previous / maxCat) * 100}%"></span></div>
              <div class="small muted">${c.previous ? html`antes ${m0(c.previous)} · <span class=${c.diff > 0 ? 'neg' : 'pos'}>${c.diff >= 0 ? '+' : ''}${m0(c.diff)}${c.pct != null ? ` (${c.pct >= 0 ? '+' : ''}${pct(c.pct)})` : ''}</span>` : 'sin datos del período anterior'}</div>
            </div>`;
          })}
          ${cats.length > 8 ? html`<button class="linkb noprint" @click=${() => (this.allCats = !this.allCats)}>${this.allCats ? 'Ver menos' : `Ver las ${cats.length} categorías`}</button>` : nothing}
          <p class="small muted">La barra fina gris es el promedio del período anterior.</p>
        </section>
        <section class="card">
          <div class="card-head"><h2>Dónde más gastaste</h2><span class="hint">comercios y conceptos</span></div>
          ${d.merchants.length
            ? d.merchants.map((m, i) => html`<div class="list-row nolink"><span class="rk">${i + 1}</span><span class="grow">${m.label}<span class="small muted"> · ${m.count} ${m.count === 1 ? 'vez' : 'veces'}</span></span><span class="num">${m0(m.amount)}</span></div>`)
            : html`<p class="empty">Sin datos.</p>`}
          <p class="small muted">Sin contar gastos fijos de Recurrentes (alquiler, servicios…).</p>
        </section>
      </div>

      <section class="card">
        <div class="card-head"><h2>Categoría por mes</h2></div>
        <div class="tw"><table>
          <thead><tr><th>Categoría</th>${labels.map((l) => html`<th class="num">${l}</th>`)}<th class="num">Total</th></tr></thead>
          <tbody>
            ${topIds.map((id) => html`<tr><td>${d.categories.get(id)?.name}</td>${d.rows.map((r) => html`<td class="num">${r.byCat.get(id) ? m0(r.byCat.get(id)!) : '—'}</td>`)}<td class="num b">${m0(t.byCat.get(id) ?? 0)}</td></tr>`)}
            ${cats.length > 10 ? html`<tr><td class="muted">Otras</td>${d.rows.map((r) => html`<td class="num muted">${m0([...r.byCat].filter(([k]) => !topIds.includes(k)).reduce((a, [, v]) => a + v, 0))}</td>`)}<td class="num muted">${m0([...t.byCat].filter(([k]) => !topIds.includes(k)).reduce((a, [, v]) => a + v, 0))}</td></tr>` : nothing}
          </tbody>
          <tfoot><tr><td>Gastos</td>${d.rows.map((r) => html`<td class="num">${m0(r.expense)}</td>`)}<td class="num">${m0(t.expense)}</td></tr>
            <tr><td>Ingresos</td>${d.rows.map((r) => html`<td class="num pos">${m0(r.income)}</td>`)}<td class="num pos">${m0(t.income)}</td></tr>
            <tr><td>Ahorro</td>${d.rows.map((r) => html`<td class="num">${pct(r.savingsRate)}</td>`)}<td class="num">${pct(t.savingsRate)}</td></tr></tfoot>
        </table></div>
      </section>`}

      <div class="two">
        <section class="card">
          <div class="card-head"><h2>Tasa de ahorro por mes</h2><span class="hint">meta 20%</span></div>
          ${d.rows.some((r) => r.savingsRate != null)
            ? html`<fp-multi-line-chart unit="pct" .labels=${labels} .series=${[{ name: 'Tasa de ahorro', color: '#1f6f68', values: d.rows.map((r) => r.savingsRate ?? 0) }, { name: 'Meta', color: '#9aa5b1', values: d.rows.map(() => 20) }]} height="220"></fp-multi-line-chart>`
            : html`<p class="empty">Sin ingresos registrados en el período.</p>`}
        </section>
        <section class="card">
          <div class="card-head"><h2>Salud financiera</h2><a class="hint" href="#/asesor">Ver asesor</a></div>
          ${d.health.length >= 2
            ? html`<fp-multi-line-chart unit="number" .labels=${d.health.map((h) => shortMonth(h.month))} .series=${[{ name: 'Puntaje', color: '#6b4fbb', values: d.health.map((h) => h.score) }]} height="220"></fp-multi-line-chart>`
            : html`<p class="empty">${d.health.length === 1 ? `Este mes: ${d.health[0].score} puntos.` : ''} La app guarda tu puntaje una vez por mes; el gráfico aparece desde el segundo mes.</p>`}
        </section>
      </div>

      <section class="card">
        <div class="card-head"><h2>Patrimonio neto</h2><a class="hint" href="#/patrimonio">Ver detalle</a></div>
        ${d.netWorth.length >= 2
          ? html`<fp-multi-line-chart .labels=${d.netWorth.map((x) => shortMonth(x.month))} .series=${[{ name: 'Patrimonio neto', color: '#1f6f68', values: d.netWorth.map((x) => x.net) }]} height="240"></fp-multi-line-chart>
            <p class="small muted">${(() => {
              const a = d.netWorth[0], b = d.netWorth[d.netWorth.length - 1];
              const diff = b.net - a.net;
              return html`De ${formatMonth(a.month)} a ${formatMonth(b.month)}: <b class=${diff >= 0 ? 'pos' : 'neg'}>${diff >= 0 ? '+' : ''}${m0(diff)}</b>${a.net > 0 ? ` (${diff >= 0 ? '+' : ''}${pct((diff / a.net) * 100, 1)})` : ''}${d.real ? ' en pesos de hoy' : ''}.`;
            })()}</p>`
          : html`<p class="empty">Hace falta más de un cierre mensual. La app guarda una foto del patrimonio cada mes desde el primer saldo cargado.</p>`}
      </section>
      <p class="small muted printonly">Generado el ${formatDate(today())} · Finanzas personales</p>
    `;
  }

  static styles = [
    sharedStyles,
    css`
      .controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
      .controls select { width: auto; }
      .mi { display: flex; align-items: center; gap: 6px; font-size: 14px; }
      .mi input { width: auto; }
      .note { display: flex; gap: 6px; align-items: center; margin: 0 0 10px; }
      .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
      @media (max-width: 420px) { .kpis { grid-template-columns: 1fr 1fr; } .k strong { font-size: 17px; } }
      .k { display: flex; flex-direction: column; gap: 3px; }
      .k strong { font-size: 22px; }
      section.card { margin-bottom: 16px; }
      .two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
      .two > section { margin-bottom: 16px; }
      .hint, a.hint { font-size: 12px; color: var(--text-3); }
      .cr { display: flex; flex-direction: column; gap: 4px; padding: 8px 0; border-bottom: 1px solid var(--border); }
      .ch { display: flex; align-items: center; gap: 8px; }
      .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
      .grow { flex: 1; min-width: 0; }
      .sh { width: 38px; text-align: right; }
      .bars { position: relative; height: 12px; }
      .bars .b { position: absolute; left: 0; border-radius: 99px; }
      .bars .cur { top: 0; height: 8px; }
      .bars .prev { top: 9px; height: 3px; background: var(--text-3); opacity: 0.5; }
      .linkb { border: 0; background: none; color: var(--c-primary); font: inherit; font-weight: 600; font-size: 14px; cursor: pointer; padding: 8px 0; }
      .nolink { cursor: default; }
      .rk { width: 22px; height: 22px; border-radius: 50%; background: var(--surface-2); display: grid; place-items: center; font-size: 12px; color: var(--text-2); flex: none; }
      .tw { overflow-x: auto; }
      table { border-collapse: collapse; width: 100%; font-size: 13px; }
      th, td { padding: 7px 8px; border-bottom: 1px solid var(--border); white-space: nowrap; text-align: left; }
      th { color: var(--text-3); font-weight: 600; font-size: 12px; }
      td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
      td:first-child, th:first-child { position: sticky; left: 0; background: var(--surface); }
      tfoot td { font-weight: 600; }
      td.b { font-weight: 600; }
      .printonly { display: none; }
      @media (max-width: 900px) { .two { grid-template-columns: minmax(0, 1fr); } }
      @media print {
        .noprint { display: none !important; }
        .printonly { display: block; }
        .card { box-shadow: none; break-inside: avoid; }
        .two { grid-template-columns: 1fr 1fr; }
      }
    `,
  ];
}
customElements.define('fp-reports', FpReports);

