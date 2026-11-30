import { LitElement, html, svg, css, nothing } from 'lit';
import { compactMoney } from './line-chart';

export interface Series {
  name: string;
  color: string;
  values: number[]; // centavos, índice = mes
}

/** Gráfico de varias líneas por mes (SVG liviano), con leyenda y lectura al pasar el dedo/mouse. */
export class FpMultiLineChart extends LitElement {
  static properties = {
    series: { attribute: false },
    labels: { attribute: false },
    unit: { type: String },
    currency: { type: String },
    height: { type: Number },
    width: { state: true },
    hover: { state: true },
  };
  declare series: Series[];
  /** Etiquetas del eje X (una por punto). Sin etiquetas: "hoy", meses y años desde hoy. */
  declare labels: string[] | null;
  /** 'money' (centavos), 'pct' (número = %) o 'number'. */
  declare unit: 'money' | 'pct' | 'number';
  declare currency: 'ARS' | 'USD';
  declare height: number;
  declare width: number;
  declare hover: number | null;
  private ro?: ResizeObserver;
  constructor() {
    super();
    this.series = [];
    this.labels = null;
    this.unit = 'money';
    this.currency = 'ARS';
    this.height = 280;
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
  private fmt(v: number) {
    if (this.unit === 'pct') return `${Math.round(v)}%`;
    if (this.unit === 'number') return v.toLocaleString('es-AR', { maximumFractionDigits: 0 });
    const s = compactMoney(v);
    return this.currency === 'USD' ? s.replace('$', 'US$') : s;
  }
  render() {
    const ser = this.series.filter((s) => s.values.length);
    if (!ser.length) return nothing;
    const W = this.width, H = this.height, L = 62, R = this.labels ? 24 : 12, T = 12, B = 26;
    const n = Math.max(...ser.map((s) => s.values.length)) - 1;
    const all = ser.flatMap((s) => s.values);
    let min = Math.min(0, ...all), max = Math.max(...all);
    if (max === min) max = min + 1;
    const pad = (max - min) * 0.06;
    max += pad;
    if (min < 0) min -= pad;
    const x = (i: number) => L + ((W - L - R) * i) / Math.max(1, n);
    const y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min));
    const ticks = [0, 1, 2, 3, 4].map((k) => min + ((max - min) * k) / 4);
    const lb = this.labels;
    const step = Math.max(1, Math.ceil((n + 1) / Math.max(2, Math.floor((W - L) / 70))));
    const xt = lb ? Array.from({ length: n + 1 }, (_, i) => i).filter((i) => i % step === 0 || i === n) : n <= 12 ? [0, 3, 6, 9, 12].filter((m) => m <= n) : Array.from({ length: Math.floor(n / 12) + 1 }, (_, k) => k * 12);
    const h = this.hover;
    return html`<div class="wrap">
      <svg width=${W} height=${H} @pointermove=${(e: PointerEvent) => this.move(e, L, R, n)} @pointerleave=${() => (this.hover = null)}>
        ${ticks.map((t) => svg`<line x1=${L} x2=${W - R} y1=${y(t)} y2=${y(t)} class="grid"/><text x=${L - 6} y=${y(t) + 4} text-anchor="end" class="ax">${this.fmt(t)}</text>`)}
        ${xt.map((m) => svg`<text x=${x(m)} y=${H - 6} text-anchor="middle" class="ax">${lb ? lb[m] : m === 0 ? 'hoy' : n <= 12 ? `${m} m` : `${m / 12} a`}</text>`)}
        ${ser.map((s) => svg`<polyline fill="none" stroke=${s.color} stroke-width="2.2" stroke-linejoin="round" points=${s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}/>`)}
        ${h != null ? svg`<line x1=${x(h)} x2=${x(h)} y1=${T} y2=${H - B} class="hl"/>${ser.map((s) => (s.values[h] != null ? svg`<circle cx=${x(h)} cy=${y(s.values[h])} r="3.5" fill=${s.color}/>` : nothing))}` : nothing}
      </svg>
      ${h != null
        ? html`<div class="tip"><b>${this.labels ? this.labels[h] : h === 0 ? 'Hoy' : `Mes ${h}`}</b>${ser
            .slice()
            .sort((a, b) => (b.values[h] ?? 0) - (a.values[h] ?? 0))
            .map((s) => html`<div><span class="sw" style="background:${s.color}"></span>${s.name}<span class="v">${this.fmt(s.values[h] ?? 0)}</span></div>`)}</div>`
        : nothing}
      <div class="legend">${ser.map((s) => html`<span><span class="sw" style="background:${s.color}"></span>${s.name}</span>`)}</div>
    </div>`;
  }
  private move(e: PointerEvent, L: number, R: number, n: number) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = e.clientX - r.left;
    this.hover = Math.min(n, Math.max(0, Math.round(((px - L) / (this.width - L - R)) * n)));
  }
  static styles = css`
    :host { display: block; }
    .wrap { position: relative; }
    svg { display: block; touch-action: pan-y; }
    .grid { stroke: var(--border); stroke-width: 1; }
    .ax { font-size: 11px; fill: var(--text-3); font-family: inherit; }
    .hl { stroke: var(--text-3); stroke-dasharray: 3 3; }
    .tip { position: absolute; top: 8px; left: 70px; background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow); border-radius: 10px; padding: 8px 10px; font-size: 12px; display: flex; flex-direction: column; gap: 3px; pointer-events: none; min-width: 200px; }
    .tip div { display: flex; align-items: center; gap: 6px; }
    .tip .v { margin-left: auto; padding-left: 10px; font-variant-numeric: tabular-nums; font-weight: 600; }
    .sw { width: 10px; height: 10px; border-radius: 3px; display: inline-block; flex: none; }
    .legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12px; color: var(--text-2); margin-top: 8px; }
    .legend span { display: inline-flex; align-items: center; gap: 5px; }
  `;
}
customElements.define('fp-multi-line-chart', FpMultiLineChart);
