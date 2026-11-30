import { LitElement, html, css, nothing } from 'lit';
import { on, toast } from '../../core/events';
import { formatDate } from '../../core/dates';
import { parseMoney, formatMoney, type Cents } from '../../core/money';
import { getSettings, setSetting } from '../../data/settings';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { confirmDialog } from '../../ui/dialog';
import { instrument, RISK_LABEL, type InstrumentClass } from '../../core/instruments';
import {
  simulate, scenarioRates, SCENARIOS, SIM_CLASSES, mixRisk, mixUsdShare, mixYearlyReturn, mixTotal, horizonWarnings,
  type Strategy, type ScenarioId, type SimPoint, type Scenario, type Mix,
} from '../../core/simulator';
import '../../ui/multi-line-chart';
import { compactMoney } from '../../ui/line-chart';
import { simContext, type SimContext } from './service';

type Unit = 'real' | 'nominal' | 'usd';
const UNIT_LABEL: Record<Unit, string> = { real: 'Pesos de hoy', nominal: 'Pesos', usd: 'Dólares' };
const HORIZONS = [12, 36, 60] as const;
const H_LABEL: Record<number, string> = { 12: '1 año', 36: '3 años', 60: '5 años' };
const COLORS = ['#7a8794', '#1f6f68', '#b7791f', '#2b6cb0', '#6b4fbb', '#2f8a4c', '#d53f8c', '#c8372d', '#0f766e', '#a16207'];
const DEVAL_MULTS = [0.5, 1, 1.5, 2, 3];
const pct = (x: number, d = 1) => `${x.toLocaleString('es-AR', { maximumFractionDigits: d })}%`;

export class FpSimulator extends LitElement {
  static properties = {
    ctx: { state: true }, unit: { state: true }, scen: { state: true }, horizon: { state: true }, selected: { state: true },
    initMode: { state: true }, initManual: { state: true }, contribMode: { state: true }, contribFixed: { state: true },
    open: { state: true }, editor: { state: true }, err: { state: true },
  };
  declare ctx: SimContext | null;
  declare unit: Unit;
  declare scen: ScenarioId;
  declare horizon: 12 | 36 | 60;
  declare selected: Set<string> | null;
  declare initMode: 'auto' | 'manual' | 'zero';
  declare initManual: Cents;
  declare contribMode: 'flow' | 'fixed' | 'none';
  declare contribFixed: Cents;
  declare open: Set<string>;
  declare editor: { name: string; mix: Mix } | null;
  declare err: string | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.ctx = null;
    this.unit = 'real';
    this.scen = 'base';
    this.horizon = 60;
    this.selected = null;
    this.initMode = 'auto';
    this.initManual = 0;
    this.contribMode = 'flow';
    this.contribFixed = 0;
    this.open = new Set();
    this.editor = null;
    this.err = null;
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
    try {
      const c = await simContext();
      if (!this.selected) this.selected = new Set(c.strategies.map((s) => s.id));
      else for (const s of c.strategies) if (s.custom && !this.ctx?.strategies.some((x) => x.id === s.id)) this.selected.add(s.id);
      this.ctx = c;
    } catch (e) {
      this.err = e instanceof Error ? e.message : String(e);
    }
  }

  /* ───────── Cálculo ───────── */
  private input(months: number) {
    const c = this.ctx!;
    const initial = this.initMode === 'auto' ? c.investableNow : this.initMode === 'manual' ? this.initManual : 0;
    if (this.contribMode === 'flow') return { initial, contributions: c.contributions, contributionAfter: c.contributionAfter, months };
    if (this.contribMode === 'fixed') return { initial, contributions: [], contributionAfter: this.contribFixed, months };
    return { initial, contributions: [], contributionAfter: 0, months };
  }
  private run(st: Strategy, sc: Scenario): SimPoint[] {
    return simulate(st, this.input(60), this.ctx!.assumptions, sc);
  }
  private val(p: SimPoint): number | null {
    return this.unit === 'real' ? p.real : this.unit === 'nominal' ? p.nominal : p.usd;
  }
  private compact(v: number) {
    const t = compactMoney(v);
    return this.unit === 'usd' ? t.replace('$', 'US$') : t;
  }
  private fmt(v: number | null) {
    if (v == null) return '—';
    return money(v, this.unit === 'usd' ? 'USD' : 'ARS', { decimals: 'never' });
  }

  render() {
    if (this.err) return html`<div class="page"><p class="error">No se pudo calcular: ${this.err}</p></div>`;
    const c = this.ctx;
    if (!c || !this.selected) return html`<div class="page"><p class="muted">Preparando simulación…</p></div>`;
    const strategies = c.strategies.filter((s) => this.selected!.has(s.id));
    const colorOf = new Map(c.strategies.map((s, i) => [s.id, COLORS[i % COLORS.length]]));
    const runs = new Map(strategies.map((s) => [s.id, new Map(SCENARIOS.map((sc) => [sc.id, this.run(s, sc)]))]));
    const scen = SCENARIOS.find((s) => s.id === this.scen)!;
    const noUsd = this.unit === 'usd' && !c.assumptions.usdRate;
    const h = this.horizon;

    // Mejor por horizonte (escenario elegido)
    const best = new Map<number, string>();
    for (const m of HORIZONS) {
      let top: [string, number] | null = null;
      for (const s of strategies) {
        const v = this.val(runs.get(s.id)!.get(this.scen)![m]);
        if (v != null && (!top || v > top[1])) top = [s.id, v];
      }
      if (top) best.set(m, top[0]);
    }
    const winners = SCENARIOS.map((sc) => {
      let top: [Strategy, number] | null = null;
      for (const s of strategies) {
        const v = this.val(runs.get(s.id)!.get(sc.id)![h]);
        if (v != null && (!top || v > top[1])) top = [s, v];
      }
      return { sc, s: top?.[0], v: top?.[1] ?? null };
    });
    const sameWinner = winners.every((w) => w.s?.id === winners[0].s?.id);
    const contrib = runs.size ? [...runs.values()][0].get(this.scen)! : null;

    return html`<div class="page">
      <div class="page-header">
        <div><h1>Simulador de estrategias</h1><p class="sub">Qué pasaría con tu ahorro según dónde lo pongas, a 1, 3 y 5 años</p></div>
        <a class="btn" href="#/asesor">${icon('shield', 17)} Asesor</a>
      </div>
      <p class="disc">${icon('info', 16)} Es una simulación con supuestos, no una predicción. No incluye impuestos ni comisiones. No ejecuta ninguna operación.</p>

      <div class="grid">
        <section class="card span-12">
          <div class="card-head"><h2>Con qué plata</h2></div>
          <div class="form-grid">
            <div class="field">
              <label for="im">Capital inicial</label>
              <select id="im" @change=${(e: Event) => (this.initMode = (e.target as HTMLSelectElement).value as typeof this.initMode)}>
                <option value="auto" ?selected=${this.initMode === 'auto'}>Lo que podés invertir hoy (${formatMoney(c.investableNow, 'ARS', { decimals: 'never' })})</option>
                <option value="manual" ?selected=${this.initMode === 'manual'}>Otro monto</option>
                <option value="zero" ?selected=${this.initMode === 'zero'}>Empezar de cero</option>
              </select>
              ${this.initMode === 'manual'
                ? html`<input inputmode="decimal" aria-label="Monto inicial" .value=${this.initManual ? formatMoney(this.initManual, 'ARS', { symbol: false }) : ''} placeholder="Ej: 5.000.000" @change=${(e: Event) => (this.initManual = parseMoney((e.target as HTMLInputElement).value) ?? 0)} />`
                : html`<span class="help">Según el asesor: lo libre a 60 días menos lo que falta del fondo de emergencia.</span>`}
            </div>
            <div class="field">
              <label for="cm">Aporte mensual</label>
              <select id="cm" @change=${(e: Event) => (this.contribMode = (e.target as HTMLSelectElement).value as typeof this.contribMode)}>
                <option value="flow" ?selected=${this.contribMode === 'flow'}>Ahorro de tu flujo proyectado (prom. ${formatMoney(c.contributionAfter, 'ARS', { decimals: 'never' })}/mes)</option>
                <option value="fixed" ?selected=${this.contribMode === 'fixed'}>Un monto fijo por mes</option>
                <option value="none" ?selected=${this.contribMode === 'none'}>Sin aportes</option>
              </select>
              ${this.contribMode === 'fixed'
                ? html`<input inputmode="decimal" aria-label="Aporte mensual" .value=${this.contribFixed ? formatMoney(this.contribFixed, 'ARS', { symbol: false }) : ''} placeholder="Ej: 500.000" @change=${(e: Event) => (this.contribFixed = parseMoney((e.target as HTMLInputElement).value) ?? 0)} /><span class="help">Se ajusta por la inflación del escenario.</span>`
                : this.contribMode === 'flow'
                  ? html`<span class="help">Mes a mes según sueldos, alquiler, cuotas y gasto variable. Los meses con saldo negativo retiran de la inversión.</span>`
                  : nothing}
            </div>
            <div class="field">
              <label>Ver resultados en</label>
              <div class="seg">${(['real', 'nominal', 'usd'] as Unit[]).map((u) => html`<button class=${this.unit === u ? 'on' : ''} @click=${() => (this.unit = u)}>${u === 'usd' ? 'USD' : UNIT_LABEL[u]}</button>`)}</div>
              <span class="help">${this.unit === 'real' ? 'Descontada la inflación: lo que podrías comprar con eso hoy.' : this.unit === 'usd' ? 'Al dólar MEP proyectado en cada escenario.' : 'Pesos de ese momento (sin descontar inflación): engañan.'}</span>
            </div>
            <div class="field">
              <label>Escenario</label>
              <div class="seg">${SCENARIOS.map((s) => html`<button class=${this.scen === s.id ? 'on' : ''} @click=${() => (this.scen = s.id)}>${s.label}</button>`)}</div>
              <span class="help">${scen.description}</span>
            </div>
          </div>
          <p class="small muted">El fondo de emergencia y la plata de los pagos de los próximos 60 días quedan afuera: no se invierten.</p>
        </section>

        ${noUsd
          ? html`<section class="card span-12"><p class="empty">Para ver en dólares hace falta una cotización MEP: <a href="#/mercado">actualizá los datos de mercado</a> o cargala en Cotizaciones.</p></section>`
          : html`
        <section class="card span-12">
          <div class="card-head"><h2>Resultados (${UNIT_LABEL[this.unit].toLowerCase()}, escenario ${scen.label.toLowerCase()})</h2>
            <div class="seg only-m">${HORIZONS.map((m) => html`<button class=${h === m ? 'on' : ''} @click=${() => (this.horizon = m)}>${H_LABEL[m]}</button>`)}</div></div>
          <div class="tbl">
            <div class="tr th"><span>Estrategia</span>${HORIZONS.map((m) => html`<span class="num hc ${m === h ? 'sel' : ''}">${H_LABEL[m]}</span>`)}<span class="num hide-m">Riesgo</span></div>
            ${contrib && this.unit !== 'usd'
              ? html`<div class="tr ref"><span>Lo que aportaste</span>${HORIZONS.map((m) => html`<span class="num hc ${m === h ? 'sel' : ''}">${this.fmt(this.unit === 'real' ? contrib[m].contributedReal : contrib[m].contributed)}</span>`)}<span class="hide-m"></span></div>`
              : nothing}
            ${strategies.map((s) => {
              const r = runs.get(s.id)!;
              return html`<div class="tr">
                <span class="nm"><span class="sw" style="background:${colorOf.get(s.id)}"></span>${s.name}</span>
                ${HORIZONS.map((m) => {
                  const vals = SCENARIOS.map((sc) => this.val(r.get(sc.id)![m]) ?? 0);
                  return html`<span class="num hc ${m === h ? 'sel' : ''} ${best.get(m) === s.id ? 'best' : ''}">${this.fmt(this.val(r.get(this.scen)![m]))}<small>${this.compact(Math.min(...vals))} – ${this.compact(Math.max(...vals))}</small></span>`;
                })}
                <span class="num hide-m">${RISK_LABEL[Math.round(mixRisk(s.mix))]}</span>
              </div>`;
            })}
          </div>
          <p class="small muted">Debajo de cada valor: el rango entre los tres escenarios. En verde, la que más deja en cada plazo.</p>
        </section>

        <section class="card span-12">
          <div class="card-head"><h2>¿Cuál maximiza tu patrimonio?</h2>
            <div class="seg">${HORIZONS.map((m) => html`<button class=${h === m ? 'on' : ''} @click=${() => (this.horizon = m)}>${H_LABEL[m]}</button>`)}</div>
          </div>
          <div class="win">${winners.map((w) => html`<div class="wc ${w.sc.id === this.scen ? 'cur' : ''}">
            <span class="muted small">Escenario ${w.sc.label.toLowerCase()}</span>
            <strong>${w.s?.name ?? '—'}</strong>
            <span class="num">${this.fmt(w.v)}</span>
          </div>`)}</div>
          <p class="small">${sameWinner
            ? html`A ${H_LABEL[h]}, <b>${winners[0].s?.name}</b> deja más patrimonio en ${UNIT_LABEL[this.unit].toLowerCase()} en los tres escenarios. Igual mirá su riesgo: más rendimiento esperado suele venir con caídas más fuertes en el camino.`
            : html`<b>La respuesta depende del escenario.</b> Nadie sabe cuál va a pasar; por eso una mezcla suele ser más razonable que apostar todo a uno. Cuanto más parecido sea el resultado entre escenarios, más robusta es la estrategia.`}</p>
          <fp-multi-line-chart .currency=${this.unit === 'usd' ? 'USD' : 'ARS'} .series=${strategies.map((s) => ({ name: s.name, color: colorOf.get(s.id)!, values: runs.get(s.id)!.get(this.scen)!.slice(0, h + 1).map((p) => this.val(p) ?? 0) }))}></fp-multi-line-chart>
        </section>

        <section class="card span-12">
          <div class="card-head"><h2>¿Y si el dólar sube distinto?</h2><span class="hint">a ${H_LABEL[h]}, ${UNIT_LABEL[this.unit].toLowerCase()}</span></div>
          <p class="small muted">Mismo escenario base, cambiando solo la devaluación mensual. Sirve para ver desde qué suba del dólar conviene dolarizarse.</p>
          ${this.sensitivity(strategies, colorOf)}
        </section>`}

        <section class="card span-8">
          <div class="card-head"><h2>Estrategias</h2><button class="btn" @click=${() => (this.editor = { name: '', mix: {} })}>${icon('plus', 16)} Crear la tuya</button></div>
          ${this.editor ? this.renderEditor() : nothing}
          <div class="strats">${c.strategies.map((s) => this.renderStrategy(s, colorOf.get(s.id)!))}</div>
        </section>

        <section class="card span-4">
          <div class="card-head"><h2>Supuestos</h2><a class="hint" href="#/mercado">Editar</a></div>
          ${this.renderAssumptions()}
        </section>
      </div>
    </div>`;
  }

  private sensitivity(strategies: Strategy[], colorOf: Map<string, string>) {
    const base = SCENARIOS.find((s) => s.id === 'base')!;
    const cols = DEVAL_MULTS.map((k) => {
      const sc = { ...base, devalMult: k };
      const vals = new Map(strategies.map((s) => [s.id, this.val(this.run(s, sc)[this.horizon])]));
      const top = [...vals.entries()].sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0];
      return { k, dev: this.ctx!.assumptions.devaluationMonthly * k, vals, top };
    });
    return html`<div class="tbl sens" style="--cols:${cols.length}">
      <div class="tr th"><span>Dólar sube por mes</span>${cols.map((c) => html`<span class="num">${pct(c.dev)}${c.k === 1 ? html`<small>supuesto</small>` : nothing}</span>`)}</div>
      ${strategies.map((s) => html`<div class="tr"><span class="nm"><span class="sw" style="background:${colorOf.get(s.id)}"></span>${s.name}</span>${cols.map((c) => html`<span class="num ${c.top === s.id ? 'best' : ''}">${this.fmt(c.vals.get(s.id) ?? null)}</span>`)}</div>`)}
    </div>`;
  }

  private renderStrategy(s: Strategy, color: string) {
    const r = scenarioRates(this.ctx!.assumptions, SCENARIOS.find((x) => x.id === this.scen)!);
    const nominal = mixYearlyReturn(s.mix, r);
    const inflY = (Math.pow(1 + r.inflation, 12) - 1) * 100;
    const real = ((1 + nominal / 100) / (1 + inflY / 100) - 1) * 100;
    const warn = horizonWarnings(s.mix, this.horizon);
    const on = this.selected!.has(s.id);
    const open = this.open.has(s.id);
    return html`<div class="st ${on ? '' : 'off'}">
      <div class="sh">
        <label class="chk"><input type="checkbox" .checked=${on} @change=${() => this.toggleSel(s.id)} /><span class="sw" style="background:${color}"></span><strong>${s.name}</strong></label>
        ${s.custom ? html`<button class="icon-btn" title="Eliminar" aria-label="Eliminar ${s.name}" @click=${() => this.removeCustom(s)}>${icon('trash', 17)}</button>` : nothing}
      </div>
      <div class="mix">${Object.entries(s.mix).filter(([, v]) => v).map(([k, v]) => html`<span class="chip">${instrument(k as InstrumentClass)?.label ?? k} ${v}%</span>`)}</div>
      <div class="small muted">Riesgo ${RISK_LABEL[Math.round(mixRisk(s.mix))].toLowerCase()} · ${pct(mixUsdShare(s.mix), 0)} en dólares · rinde ~${pct(nominal, 0)} anual en pesos (${real >= 0 ? 'gana' : 'pierde'} ${pct(Math.abs(real))} contra la inflación, escenario ${this.scen})</div>
      ${warn.length ? html`<div class="small warn">${icon('alert', 14)} A ${H_LABEL[this.horizon]} es poco plazo para ${warn.join(', ')}: puede tocarte venderlo en una baja.</div>` : nothing}
      <button class="why-btn" @click=${() => this.toggleOpen(s.id)}>${open ? 'Ocultar' : '¿Cómo funciona?'}</button>
      ${open
        ? html`<div class="why"><p>${s.description}</p>${Object.keys(s.mix).map((k) => html`<p class="small"><b>${instrument(k as InstrumentClass)?.label}:</b> ${instrument(k as InstrumentClass)?.explain}</p>`)}</div>`
        : nothing}
    </div>`;
  }

  private renderEditor() {
    const e = this.editor!;
    const total = mixTotal(e.mix);
    return html`<div class="editor">
      <div class="field"><label for="sn">Nombre</label><input id="sn" .value=${e.name} placeholder="Ej: Mitad dólares, mitad plazo fijo" @input=${(ev: Event) => (this.editor = { ...e, name: (ev.target as HTMLInputElement).value })} /></div>
      <div class="mixgrid">${SIM_CLASSES.map((k) => html`<label class="mi"><span>${instrument(k)?.label}</span><input inputmode="numeric" .value=${e.mix[k] ? String(e.mix[k]) : ''} placeholder="0" @input=${(ev: Event) => this.setMix(k, (ev.target as HTMLInputElement).value)} /><span class="muted">%</span></label>`)}</div>
      <div class="row">
        <span class="badge ${total === 100 ? 'success' : 'warning'}">Total ${total}%${total !== 100 ? ' (tiene que sumar 100)' : ''}</span>
        <span class="spacer"></span>
        <button class="btn" @click=${() => (this.editor = null)}>Cancelar</button>
        <button class="btn primary" ?disabled=${total !== 100 || !e.name.trim()} @click=${this.saveCustom}>Guardar</button>
      </div>
    </div>`;
  }

  private renderAssumptions() {
    const c = this.ctx!;
    const rs = SCENARIOS.map((s) => ({ s, r: scenarioRates(c.assumptions, s) }));
    const row = (label: string, f: (r: ReturnType<typeof scenarioRates>) => string) =>
      html`<div class="ar"><span>${label}</span>${rs.map(({ s, r }) => html`<span class="num ${s.id === this.scen ? 'cur' : ''}">${f(r)}</span>`)}</div>`;
    return html`<div class="as">
      <div class="ar th"><span></span>${SCENARIOS.map((s) => html`<span class="num ${s.id === this.scen ? 'cur' : ''}">${s.label}</span>`)}</div>
      ${row('Inflación mensual', (r) => pct(r.inflation * 100, 2))}
      ${row('Dólar sube por mes', (r) => pct(r.devaluation * 100, 2))}
      ${row('Plazo fijo (TNA)', (r) => pct(r.tna.fixedTerm))}
      ${row('Money market (TNA)', (r) => pct(r.tna.moneyMarket))}
      ${row('CEDEARs (USD/año)', (r) => pct(r.equityUsdYearly))}
    </div>
    <p class="small muted">Base: inflación ${c.inflationSource}; tasas de ${c.marketDate ? `mercado al ${formatDate(c.marketDate)}` : 'un supuesto (sin datos de mercado)'}; dólar MEP ${c.assumptions.usdRate ? money(c.assumptions.usdRate) : 'sin dato'}. En crisis las tasas en pesos acompañan solo la mitad de la suba de inflación; en calma, el 80% de la baja.</p>`;
  }

  /* ───────── Acciones ───────── */
  private toggleSel(id: string) {
    const s = new Set(this.selected);
    s.has(id) ? s.delete(id) : s.add(id);
    this.selected = s;
  }
  private toggleOpen(id: string) {
    const s = new Set(this.open);
    s.has(id) ? s.delete(id) : s.add(id);
    this.open = s;
  }
  private setMix(k: InstrumentClass, v: string) {
    const n = Math.max(0, Math.min(100, Math.round(Number(v.replace(',', '.')) || 0)));
    const mix = { ...this.editor!.mix };
    if (n) mix[k] = n;
    else delete mix[k];
    this.editor = { ...this.editor!, mix };
  }
  private async saveCustom() {
    const e = this.editor!;
    const st: Strategy = { id: `c-${Date.now().toString(36)}`, name: e.name.trim(), description: 'Estrategia propia.', mix: e.mix };
    await setSetting('customStrategies', [...getSettings().customStrategies, st]);
    this.editor = null;
    toast('Estrategia guardada', 'success');
  }
  private async removeCustom(s: Strategy) {
    if (!(await confirmDialog({ title: `¿Eliminar "${s.name}"?`, message: 'Se quita del simulador. No afecta tus datos.', confirmLabel: 'Eliminar', danger: true }))) return;
    await setSetting('customStrategies', getSettings().customStrategies.filter((x) => x.id !== s.id));
  }

  static styles = [
    sharedStyles,
    css`
      .disc { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; color: var(--text-2); background: var(--c-info-soft); border-radius: 10px; padding: 10px 12px; margin: -6px 0 16px; }
      .disc svg { flex: none; color: var(--c-info); }
      .seg { flex-wrap: nowrap; }
      .card-head { flex-wrap: wrap; gap: 8px; }
      .hint, a.hint { font-size: 12px; color: var(--text-3); }
      .tbl { display: flex; flex-direction: column; overflow-x: auto; }
      .tr { display: grid; grid-template-columns: minmax(170px, 1.6fr) repeat(3, minmax(110px, 1fr)) 90px; gap: 10px; padding: 9px 4px; border-bottom: 1px solid var(--border); align-items: center; font-size: 14px; }
      .sens .tr { grid-template-columns: minmax(170px, 1.6fr) repeat(var(--cols), minmax(100px, 1fr)); }
      .tr.th { font-size: 12px; color: var(--text-3); font-weight: 600; }
      .tr.ref { color: var(--text-2); font-style: italic; }
      .tr .num { text-align: right; display: flex; flex-direction: column; align-items: flex-end; }
      .tr small { white-space: nowrap; font-size: 11px; color: var(--text-3); font-weight: 400; }
      .tr .best { color: var(--c-success); font-weight: 700; }
      .nm { display: flex; align-items: center; gap: 8px; }
      .sw { width: 10px; height: 10px; border-radius: 3px; display: inline-block; flex: none; }
      .win { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 10px; }
      .wc { background: var(--surface-2); border-radius: 12px; padding: 11px 13px; display: flex; flex-direction: column; gap: 3px; border: 1px solid transparent; }
      .wc.cur { border-color: var(--c-primary); }
      .strats { display: flex; flex-direction: column; gap: 10px; }
      .st { border: 1px solid var(--border); border-radius: 12px; padding: 11px 13px; display: flex; flex-direction: column; gap: 6px; }
      .st.off { opacity: 0.6; }
      .sh { display: flex; align-items: center; justify-content: space-between; }
      .chk { display: flex; align-items: center; gap: 8px; cursor: pointer; }
      .chk input { width: auto; min-height: 0; }
      .mix { display: flex; flex-wrap: wrap; gap: 6px; }
      .chip { font-size: 12px; background: var(--surface-2); border-radius: 99px; padding: 3px 9px; }
      .warn { color: var(--c-warning); display: flex; gap: 5px; align-items: center; }
      .why-btn { align-self: flex-start; border: 0; background: none; color: var(--c-primary); font: inherit; font-weight: 600; font-size: 13px; padding: 0; cursor: pointer; }
      .why { background: var(--surface-2); border-radius: 10px; padding: 9px 12px; }
      .why p { margin: 4px 0; }
      .editor { border: 1px dashed var(--c-primary); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 12px; margin-bottom: 12px; }
      .mixgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px 14px; }
      .mi { display: grid; grid-template-columns: 1fr 64px auto; gap: 6px; align-items: center; font-size: 14px; }
      .mi input { text-align: right; padding: 6px 8px; min-height: 34px; }
      .spacer { flex: 1; }
      .as { display: flex; flex-direction: column; margin-bottom: 10px; }
      .ar { display: grid; grid-template-columns: 1.4fr repeat(3, 1fr); gap: 6px; padding: 7px 0; border-bottom: 1px solid var(--border); font-size: 13px; }
      .ar.th { font-size: 12px; color: var(--text-3); font-weight: 600; }
      .ar .num { text-align: right; }
      .ar .cur { font-weight: 700; color: var(--c-primary); }
      .only-m { display: none; }
      @media (max-width: 720px) {
        .only-m { display: inline-flex; }
        .tbl:not(.sens) .tr { grid-template-columns: 1.3fr 1fr; }
        .tbl:not(.sens) .hc:not(.sel) { display: none; }
        .sens .tr { min-width: 600px; }
        .tr { font-size: 13px; gap: 6px; }
        .hide-m { display: none !important; }
        .win { grid-template-columns: 1fr; }
      }
    `,
  ];
}
customElements.define('fp-simulator', FpSimulator);
