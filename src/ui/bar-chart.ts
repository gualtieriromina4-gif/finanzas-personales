import { LitElement, html, svg, css, nothing } from 'lit';
import { compactMoney } from './line-chart';
import { formatMoney } from '../core/money';

export interface BarSeries {
  name: string;
  color: string;
  values: number[]; // centavos
}

/** Barras agrupadas por período (ej. ingresos y gastos por mes), con línea opcional (ej. resultado). */
export class FpBarChart extends LitElement {
  static properties = { labels: { attribute: false }, series: { attribute: false }, line: { attribute: false }, height: { type: Number }, width: { state: true }, hover: { state: true } };
  declare labels: string[];
  declare series: BarSeries[];
  declare line: BarSeries | null;
  declare height: number;
  declare width: number;
  declare hover: number | null;
  private ro?: ResizeObserver;
  constructor() {
    super();
    this.labels = [];
    this.series = [];
    this.line = null;
    this.height = 260;
    this.width = 600;
    this.hover = null;
  }
  connectedCallback() {
    super.connectedCallback();
    this.ro = new ResizeObserver((e) => (this.width = Math.max(280, Math.round(e[0].contentRect.width))));
    this.ro.observe(this);
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.ro?.disconnect();
  }
  render() {
    const n = this.labels.length;
    if (!n) return nothing;
    const W = this.width, H = this.height, L = 58, R = 8, T = 10, B = 26;
    const all = [...this.series.flatMap((s) => s.values), ...(this.line?.values ?? [])];
    let max = Math.max(1, ...all), min = Math.min(0, ...all);
    max *= 1.06;
    if (min < 0) min *= 1.06;
    const y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min));
    const slot = (W - L - R) / n;
    const gw = Math.min(56, slot * 0.72);
    const bw = gw / Math.max(1, this.series.length);
    const cx = (i: number) => L + slot * i + slot / 2;
    const ticks = [0, 1, 2, 3, 4].map((k) => min + ((max - min) * k) / 4);
    const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - L) / 56))));
    const h = this.hover;
    return html`<div class="wrap">
      <svg width=${W} height=${H} @pointermove=${(e: PointerEvent) => this.move(e, L, slot, n)} @pointerleave=${() => (this.hover = null)}>
        ${ticks.map((t) => svg`<line x1=${L} x2=${W - R} y1=${y(t)} y2=${y(t)} class="grid"/><text x=${L - 6} y=${y(t) + 4} text-anchor="end" class="ax">${compactMoney(t)}</text>`)}
        <line x1=${L} x2=${W - R} y1=${y(0)} y2=${y(0)} class="zero"/>
        ${h != null ? svg`<rect x=${L + slot * h} y=${T} width=${slot} height=${H - T - B} class="hl"/>` : nothing}
        ${this.series.map((s, si) => s.values.map((v, i) => svg`<rect x=${cx(i) - gw / 2 + bw * si + 1} y=${Math.min(y(v), y(0))} width=${Math.max(1, bw - 2)} height=${Math.abs(y(v) - y(0))} rx="2" fill=${s.color}/>`))}
        ${this.line ? svg`<polyline fill="none" stroke=${this.line.color} stroke-width="2" points=${this.line.values.map((v, i) => `${cx(i)},${y(v)}`).join(' ')}/>${this.line.values.map((v, i) => svg`<circle cx=${cx(i)} cy=${y(v)} r="3" fill=${this.line!.color}/>`)}` : nothing}
        ${this.labels.map((l, i) => (i % step === 0 ? svg`<text x=${cx(i)} y=${H - 7} text-anchor="middle" class="ax">${l}</text>` : nothing))}
      </svg>
      ${h != null
        ? html`<div class="tip" style="left:${Math.min(W - 190, Math.max(0, cx(h) + 12))}px"><b>${this.labels[h]}</b>
            ${[...this.series, ...(this.line ? [this.line] : [])].map((s) => html`<div><span class="sw" style="background:${s.color}"></span>${s.name}<span class="v">${formatMoney(s.values[h] ?? 0, 'ARS', { decimals: 'never' })}</span></div>`)}</div>`
        : nothing}
      <div class="legend">${[...this.series, ...(this.line ? [this.line] : [])].map((s) => html`<span><span class="sw" style="background:${s.color}"></span>${s.name}</span>`)}</div>
    </div>`;
  }
  private move(e: PointerEvent, L: number, slot: number, n: number) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - L) / slot);
    this.hover = i >= 0 && i < n ? i : null;
  }
  static styles = css`
    :host { display: block; }
    .wrap { position: relative; }
    svg { display: block; touch-action: pan-y; }
    .grid { stroke: var(--border); }
    .zero { stroke: var(--text-3); }
    .hl { fill: var(--surface-2); }
    .ax { font-size: 11px; fill: var(--text-3); font-family: inherit; }
    .tip { position: absolute; top: 6px; background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow); border-radius: 10px; padding: 8px 10px; font-size: 12px; display: flex; flex-direction: column; gap: 3px; pointer-events: none; min-width: 180px; }
    .tip div { display: flex; align-items: center; gap: 6px; }
    .tip .v { margin-left: auto; padding-left: 10px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .sw { width: 10px; height: 10px; border-radius: 3px; display: inline-block; flex: none; }
    .legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12px; color: var(--text-2); margin-top: 8px; }
    .legend span { display: inline-flex; align-items: center; gap: 5px; }
  `;
}
customElements.define('fp-bar-chart', FpBarChart);
