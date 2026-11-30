import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { formatDate, formatDateTime } from '../../core/dates';
import { getSettings, setSetting, type Settings } from '../../data/settings';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { marketSnapshot, refreshMarket, referenceFixedTerm, SOURCES, type MarketSnapshot, type MarketRecord } from './service';

const CASA_LABEL: Record<string, string> = { oficial: 'Oficial', bolsa: 'MEP', contadoconliqui: 'CCL', blue: 'Blue', tarjeta: 'Tarjeta', mayorista: 'Mayorista', cripto: 'Cripto' };
const MY_BANKS = ['GALICIA', 'SUPERVIELLE', 'SANTANDER', 'BBVA', 'NACION'];
const pct = (x: number) => `${x.toLocaleString('es-AR', { maximumFractionDigits: 2 })}%`;

export class FpMarket extends LitElement {
  static properties = { m: { state: true }, busy: { state: true }, allBanks: { state: true } };
  declare m: MarketSnapshot | null;
  declare busy: boolean;
  declare allBanks: boolean;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.m = null;
    this.busy = false;
    this.allBanks = false;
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
    this.m = await marketSnapshot();
  }
  private async refresh() {
    this.busy = true;
    const r = await refreshMarket();
    this.busy = false;
    if (!r.failed.length) toast('Datos de mercado actualizados', 'success');
    else if (r.ok) toast(`Actualizado, salvo: ${r.failed.join(', ')}`, 'warning');
    else toast('No se pudo conectar con las fuentes. Se mantienen los últimos datos.', 'danger');
  }
  private async save<K extends keyof Settings>(k: K, v: Settings[K]) {
    await setSetting(k, v);
    this.requestUpdate();
  }
  private num(e: Event, k: 'expectedDevaluationMonthly' | 'equityUsdReturnYearly', min: number, max: number) {
    const v = Number((e.target as HTMLInputElement).value.replace(',', '.'));
    if (Number.isFinite(v) && v >= min && v <= max) this.save(k, v);
    else toast(`Ingresá un número entre ${min} y ${max}`, 'danger');
  }

  private status(r: MarketRecord | undefined) {
    if (!r || (!r.fetchedAt && !r.error)) return html`<span class="badge">Sin datos</span>`;
    if (r.error) return html`<span class="badge warning" title=${r.error}>Error: ${r.error}${r.fetchedAt ? ' · usa último dato' : ''}</span>`;
    return html`<span class="hint">Actualizado ${formatDateTime(r.fetchedAt)}</span>`;
  }

  render() {
    const m = this.m;
    const s = getSettings();
    if (!m) return html`<div class="page"></div>`;
    const dollars = (m.dollar?.value as Array<{ casa: string; compra: number | null; venta: number | null; fechaActualizacion: string }> | null) ?? [];
    const inf = m.inflation?.value ?? null;
    const rates = m.fixedTerm?.value ?? [];
    const ref = referenceFixedTerm(rates, s.referenceBank);
    const shown = this.allBanks ? rates : rates.filter((r) => MY_BANKS.some((b) => r.bank.toUpperCase().includes(b)) || r === ref);
    const mm = m.moneyMarket?.value ?? [];
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Datos de mercado</h1><p class="sub">Se actualizan solos desde fuentes públicas. No se envía ningún dato tuyo.</p></div>
        <button class="btn primary" ?disabled=${this.busy} @click=${this.refresh}>${icon('repeat', 17)} ${this.busy ? 'Actualizando…' : 'Actualizar ahora'}</button>
      </div>
      <div class="grid">
        <section class="card span-6">
          <div class="card-head"><h2>Dólar</h2>${this.status(m.dollar)}</div>
          ${dollars.length
            ? html`<div class="tiles">${dollars.filter((d) => CASA_LABEL[d.casa]).map((d) => html`<div class="tile">
                <span class="muted small">${CASA_LABEL[d.casa]}</span>
                <strong class="num">$ ${d.venta?.toLocaleString('es-AR', { maximumFractionDigits: 2 }) ?? '—'}</strong>
                <span class="muted small">compra ${d.compra?.toLocaleString('es-AR', { maximumFractionDigits: 2 }) ?? '—'}</span>
              </div>`)}</div>
              <p class="small muted">Oficial, MEP, Blue y Tarjeta se guardan solos en <a href="#/cotizaciones">Cotizaciones</a> para valuar tus dólares.</p>`
            : html`<p class="empty">Todavía no hay datos. Tocá “Actualizar ahora”.</p>`}
        </section>

        <section class="card span-6">
          <div class="card-head"><h2>Inflación (INDEC)</h2>${this.status(m.inflation)}</div>
          ${inf
            ? html`<div class="tiles">
                <div class="tile"><span class="muted small">Último mes (${inf.lastMonth})</span><strong class="num">${pct(inf.last)}</strong></div>
                <div class="tile"><span class="muted small">Promedio 3 meses</span><strong class="num">${pct(inf.avg3)}</strong></div>
                <div class="tile"><span class="muted small">Últimos 12 meses</span><strong class="num">${pct(inf.yearly)}</strong></div>
              </div>`
            : html`<p class="empty">Sin datos todavía.</p>`}
          <div class="field">
            <label for="im">Inflación para proyectar</label>
            <select id="im" @change=${(e: Event) => this.save('inflationMode', (e.target as HTMLSelectElement).value as Settings['inflationMode'])}>
              <option value="auto" ?selected=${s.inflationMode === 'auto'}>Automática (promedio 3 meses)</option>
              <option value="manual" ?selected=${s.inflationMode === 'manual'}>La indico yo en Ajustes</option>
            </select>
            <span class="help">Hoy se usa ${pct(s.assumedMonthlyInflation)} mensual para el alquiler ICL, objetivos y el asesor.</span>
          </div>
        </section>

        <section class="card span-8">
          <div class="card-head"><h2>Plazo fijo — TNA por banco</h2>${this.status(m.fixedTerm)}</div>
          ${rates.length
            ? html`<div class="rates">
                  <div class="rr head"><span>Banco</span><span>Clientes</span><span>No clientes</span></div>
                  ${shown.map((r) => html`<div class="rr ${r === ref ? 'ref' : ''}"><span>${r.bank}${r === ref ? html` <span class="badge info">referencia</span>` : null}</span><span class="num">${r.tnaClients ? pct(r.tnaClients) : '—'}</span><span class="num">${r.tnaNonClients ? pct(r.tnaNonClients) : '—'}</span></div>`)}
                </div>
                <button class="btn small-btn" @click=${() => (this.allBanks = !this.allBanks)}>${this.allBanks ? 'Ver solo mis bancos' : `Ver los ${rates.length} bancos`}</button>`
            : html`<p class="empty">Sin datos todavía.</p>`}
          <div class="field">
            <label for="rb">Banco de referencia para el asesor</label>
            <select id="rb" @change=${(e: Event) => this.save('referenceBank', (e.target as HTMLSelectElement).value)}>
              <option value="" ?selected=${!s.referenceBank}>El mejor de los bancos grandes</option>
              ${rates.map((r) => html`<option value=${r.bank} ?selected=${s.referenceBank === r.bank}>${r.bank}</option>`)}
            </select>
          </div>
        </section>

        <section class="card span-4">
          <div class="card-head"><h2>Money market</h2>${this.status(m.moneyMarket)}</div>
          ${mm.length
            ? mm.map((f) => html`<div class="tile"><span class="muted small">${f.fund === 'Mercado Fondo - Clase A' ? 'Mercado Pago (Mercado Fondo)' : f.fund}</span><strong class="num">${pct(f.tna)} TNA</strong><span class="muted small">variación de cuotaparte ${formatDate(f.from)} → ${formatDate(f.to)}</span></div>`)
            : html`<p class="empty">Sin datos todavía.</p>`}
          <p class="small muted">Ualá, Naranja X y cuentas remuneradas no publican su tasa en una fuente abierta: cargala en la cuenta (Cuentas → editar → instrumento).</p>
        </section>

        <section class="card span-12">
          <div class="card-head"><h2>Configuración</h2></div>
          <div class="form-grid">
            <div class="field">
              <label for="ma">Actualización automática</label>
              <select id="ma" @change=${(e: Event) => this.save('marketAuto', (e.target as HTMLSelectElement).value === 'on')}>
                <option value="on" ?selected=${s.marketAuto}>Sí, al abrir la app</option>
                <option value="off" ?selected=${!s.marketAuto}>No, solo cuando toco “Actualizar”</option>
              </select>
              <span class="help">Como máximo una vez cada 6 horas.</span>
            </div>
            <div class="field">
              <label for="dv">Devaluación mensual supuesta (%)</label>
              <input id="dv" inputmode="decimal" .value=${String(s.expectedDevaluationMonthly)} @change=${(e: Event) => this.num(e, 'expectedDevaluationMonthly', -10, 30)} />
              <span class="help">Cuánto suponés que sube el dólar por mes. No es una predicción: es un supuesto que podés cambiar.</span>
            </div>
            <div class="field">
              <label for="eq">Rendimiento anual supuesto de CEDEARs en USD (%)</label>
              <input id="eq" inputmode="decimal" .value=${String(s.equityUsdReturnYearly)} @change=${(e: Event) => this.num(e, 'equityUsdReturnYearly', -50, 50)} />
              <span class="help">Promedio histórico de largo plazo del S&P 500 ≈ 7–10%, con años muy negativos.</span>
            </div>
          </div>
          <p class="small muted">Fuentes: ${SOURCES.map((x) => `${x.label}: ${x.source}`).join(' · ')}.</p>
        </section>
      </div>
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px; margin-bottom: 12px; }
      .tile { display: flex; flex-direction: column; gap: 3px; background: var(--surface-2); border-radius: 12px; padding: 11px 13px; margin-bottom: 8px; }
      .tile strong { font-size: 19px; }
      .rates { display: flex; flex-direction: column; margin-bottom: 10px; }
      .rr { display: grid; grid-template-columns: 1fr 100px 100px; gap: 8px; padding: 8px 4px; border-bottom: 1px solid var(--border); font-size: 14px; align-items: center; }
      .rr.head { font-size: 12px; color: var(--text-3); font-weight: 600; }
      .rr.ref { background: var(--c-primary-soft, var(--surface-2)); border-radius: 8px; }
      .rr span:not(:first-child) { text-align: right; }
      .field { margin-top: 12px; }
      a.hint, .hint { font-size: 12px; color: var(--text-3); }
      .badge { max-width: 100%; white-space: normal; }
      @media (max-width: 720px) { .rr { grid-template-columns: 1fr 78px 78px; font-size: 13px; } }
    `,
  ];
}
customElements.define('fp-market', FpMarket);
