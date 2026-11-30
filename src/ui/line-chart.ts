import { LitElement, html, svg, css } from 'lit';
import { formatDate } from '../core/dates';
import { formatMoney } from '../core/money';

export interface ChartPoint {
  x: string; // ISODate
  y: number; // centavos
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "$ 1,2 M", "$ 850 k" */
export function compactMoney(cents: number): string {
  const v = cents / 100;
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1_000_000) return `${sign}$ ${(a / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`;
  if (a >= 1_000) return `${sign}$ ${Math.round(a / 1_000).toLocaleString('es-AR')} k`;
  return `${sign}$ ${Math.round(a)}`;
}

/**
 * Gráfico de línea liviano (SVG) para series diarias de saldo.
 * - Línea de umbral opcional (colchón) y línea de cero.
 * - Tooltip con dedo o mouse.
 */
export class FpLineChart extends LitElement {
  static properties = {
    points: { attribute: false },
    threshold: { type: Number },
    thresholdLabel: { type: String },
    height: { type: Number },
    width: { state: true },
    hover: { state: true },
  };
  declare points: ChartPoint[];
  declare threshold: number | undefined;
  declare thresholdLabel: string;
  declare height: number;
  declare width: number;
  declare hover: number | null;
  private ro?: ResizeObserver;

  constructor() {
    super();
    this.points = [];
    this.threshold = undefined;
    this.thresholdLabel = 'Colchón';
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

  private onMove(e: PointerEvent, x0: number, plotW: number) {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const rel = (e.clientX - rect.left) * (this.width / rect.width) - x0;
    const n = this.points.length;
    this.hover = Math.max(0, Math.min(n - 1, Math.round((rel / plotW) * (n - 1))));
  }

  render() {
    const pts = this.points;
    if (pts.length < 2) return html`<div class="empty">Sin datos para graficar.</div>`;
    const W = this.width;
    const H = this.height;
    const padL = 58, padR = 12, padT = 12, padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const ys = pts.map((p) => p.y);
    let min = Math.min(...ys, 0, this.threshold ?? 0);
    let max = Math.max(...ys, this.threshold ?? 0);
    if (max === min) max = min + 100;
    const span = max - min;
    min -= span * 0.06;
    max += span * 0.08;
    const X = (i: number) => padL + (i / (pts.length - 1)) * plotW;
    const Y = (v: number) => padT + (1 - (v - min) / (max - min)) * plotH;
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
    const area = `${line}L${X(pts.length - 1).toFixed(1)},${Y(Math.max(min, 0)).toFixed(1)}L${X(0).toFixed(1)},${Y(Math.max(min, 0)).toFixed(1)}Z`;
    // Ticks Y
    const ticks = 4;
    const yTicks = Array.from({ length: ticks + 1 }, (_, i) => min + ((max - min) * i) / ticks);
    // Ticks X: primer día de cada mes
    const monthTicks: Array<{ i: number; label: string }> = [];
    const step = pts.length > 400 ? 3 : pts.length > 200 ? 2 : 1;
    let count = 0;
    pts.forEach((p, i) => {
      if (p.x.endsWith('-01')) {
        if (count++ % step === 0) {
          const m = Number(p.x.slice(5, 7));
          monthTicks.push({ i, label: m === 1 ? `${MONTHS[0]} ${p.x.slice(2, 4)}` : MONTHS[m - 1] });
        }
      }
    });
    const h = this.hover;
    const hp = h != null ? pts[h] : null;
    const tipLeft = h != null ? Math.min(Math.max(X(h) - 70, 4), W - 150) : 0;

    return html`<div class="wrap" style="height:${H}px">
      <svg width=${W} height=${H} viewBox="0 0 ${W} ${H}" @pointermove=${(e: PointerEvent) => this.onMove(e, padL, plotW)} @pointerdown=${(e: PointerEvent) => this.onMove(e, padL, plotW)} @pointerleave=${() => (this.hover = null)}>
        ${yTicks.map((v) => svg`<line x1=${padL} x2=${W - padR} y1=${Y(v)} y2=${Y(v)} class="grid"/><text x=${padL - 8} y=${Y(v) + 4} class="yl" text-anchor="end">${compactMoney(v)}</text>`)}
        ${monthTicks.map((t) => svg`<line x1=${X(t.i)} x2=${X(t.i)} y1=${padT} y2=${H - padB} class="vgrid"/><text x=${X(t.i)} y=${H - 8} class="xl" text-anchor="middle">${t.label}</text>`)}
        ${min < 0 ? svg`<rect x=${padL} y=${Y(0)} width=${plotW} height=${H - padB - Y(0)} class="negzone"/>` : null}
        ${min < 0 ? svg`<line x1=${padL} x2=${W - padR} y1=${Y(0)} y2=${Y(0)} class="zero"/>` : null}
        ${this.threshold ? svg`<line x1=${padL} x2=${W - padR} y1=${Y(this.threshold)} y2=${Y(this.threshold)} class="thr"/><text x=${W - padR} y=${Y(this.threshold) - 5} class="thrl" text-anchor="end">${this.thresholdLabel}</text>` : null}
        <path d=${area} class="area"/>
        <path d=${line} class="line"/>
        ${hp ? svg`<line x1=${X(h!)} x2=${X(h!)} y1=${padT} y2=${H - padB} class="cursor"/><circle cx=${X(h!)} cy=${Y(hp.y)} r="4.5" class="dot ${hp.y < 0 ? 'neg' : ''}"/>` : null}
      </svg>
      ${hp ? html`<div class="tip" style="left:${tipLeft}px"><span>${formatDate(hp.x)}</span><strong class=${hp.y < 0 ? 'neg' : ''}>${formatMoney(hp.y)}</strong></div>` : null}
    </div>`;
  }

  static styles = css`
    :host { display: block; width: 100%; }
    .wrap { position: relative; touch-action: pan-y; }
    svg { display: block; overflow: visible; user-select: none; }
    .grid { stroke: var(--border); stroke-width: 1; }
    .vgrid { stroke: var(--border); stroke-width: 1; stroke-dasharray: 2 4; opacity: 0.7; }
    .yl, .xl { fill: var(--text-3); font-size: 11px; font-family: var(--font); }
    .xl { text-transform: capitalize; }
    .line { fill: none; stroke: var(--c-primary); stroke-width: 2.2; stroke-linejoin: round; }
    .area { fill: var(--c-primary); opacity: 0.08; }
    .zero { stroke: var(--c-danger); stroke-width: 1.2; }
    .negzone { fill: var(--c-danger); opacity: 0.06; }
    .thr { stroke: var(--c-warning); stroke-width: 1.4; stroke-dasharray: 6 4; }
    .thrl { fill: var(--c-warning); font-size: 11px; font-weight: 600; font-family: var(--font); }
    .cursor { stroke: var(--text-3); stroke-width: 1; stroke-dasharray: 3 3; }
    .dot { fill: var(--c-primary); stroke: var(--surface); stroke-width: 2; }
    .dot.neg { fill: var(--c-danger); }
    .tip { position: absolute; top: 4px; background: var(--text); color: var(--bg); padding: 6px 10px; border-radius: 8px; font-size: 12px; display: flex; flex-direction: column; pointer-events: none; min-width: 120px; box-shadow: var(--shadow-lg); }
    .tip strong { font-size: 14px; font-family: var(--font-num); }
    .tip strong.neg { color: #ff8f86; }
    .empty { color: var(--text-3); padding: 24px; text-align: center; }
  `;
}
customElements.define('fp-line-chart', FpLineChart);
