import { LitElement, html, svg, css, nothing } from 'lit';
import { on } from '../../core/events';
import { sharedStyles } from '../../ui/shared-styles';
import type { HealthResult } from '../../core/health';
import { currentHealth } from './service';

const COLOR: Record<HealthResult['tone'], string> = { success: 'var(--c-success)', info: 'var(--c-primary)', warning: 'var(--c-warning)', danger: 'var(--c-danger)' };

export function healthRing(score: number, tone: HealthResult['tone'], size = 92) {
  const r = size / 2 - 7;
  const c = 2 * Math.PI * r;
  return svg`<svg width=${size} height=${size} viewBox="0 0 ${size} ${size}" role="img" aria-label="Puntaje ${score} de 100">
    <circle cx=${size / 2} cy=${size / 2} r=${r} fill="none" stroke="var(--surface-2)" stroke-width="9"/>
    <circle cx=${size / 2} cy=${size / 2} r=${r} fill="none" stroke=${COLOR[tone]} stroke-width="9" stroke-linecap="round"
      stroke-dasharray=${`${(c * score) / 100} ${c}`} transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" font-size=${size * 0.3} font-weight="700" fill="var(--text)">${score}</text>
  </svg>`;
}

export class FpHealthWidget extends LitElement {
  static properties = { h: { state: true }, loaded: { state: true } };
  declare h: HealthResult | null;
  declare loaded: boolean;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.h = null;
    this.loaded = false;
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
      this.h = await currentHealth();
    } catch {
      this.h = null;
    }
    this.loaded = true;
  }
  render() {
    if (!this.loaded) return html`<div class="card"></div>`;
    const h = this.h;
    return html`<div class="card">
      <div class="card-head"><h2>Salud financiera</h2><a class="hint" href="#/asesor">Ver asesor</a></div>
      ${!h
        ? html`<p class="empty">Cargá tus ingresos en <a href="#/recurrentes">Recurrentes</a> para calcularla.</p>`
        : html`<div class="top">
            ${healthRing(h.score, h.tone)}
            <div><strong class="lbl" style="color:${COLOR[h.tone]}">${h.label}</strong><span class="small muted">de 100 puntos</span>
              ${h.weakest ? html`<span class="small tip"><b>Para mejorar:</b> ${h.weakest.tip}</span>` : html`<span class="small">Todo en orden.</span>`}</div>
          </div>
          <div class="parts">${h.parts.map((p) => html`<div class="p" title=${p.detail}>
            <span class="small">${p.label}</span>
            <span class="bar"><span style="width:${p.score}%;background:${p.score >= 80 ? 'var(--c-success)' : p.score >= 50 ? 'var(--c-warning)' : 'var(--c-danger)'}"></span></span>
            <span class="small num sc">${p.score}</span>
          </div>`)}</div>
          ${h.caveat ? html`<p class="small warn">${h.caveat} <a href="#/ajustes">Cargarlo</a></p>` : nothing}`}
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      a.hint { text-decoration: none; font-size: 12px; color: var(--text-3); }
      .top { display: flex; gap: 14px; align-items: center; margin-bottom: 12px; }
      .top > div { display: flex; flex-direction: column; gap: 3px; }
      .lbl { font-size: 20px; }
      .tip { color: var(--text-2); }
      .parts { display: flex; flex-direction: column; gap: 7px; }
      .p { display: grid; grid-template-columns: 1fr 34% 26px; gap: 8px; align-items: center; }
      .sc { text-align: right; color: var(--text-3); }
      .bar { height: 6px; background: var(--surface-2); border-radius: 99px; overflow: hidden; display: block; }
      .bar span { display: block; height: 100%; border-radius: 99px; }
      .d { font-size: 11px; }
      .warn { color: var(--c-warning); margin: 10px 0 0; }
    `,
  ];
}
customElements.define('fp-health-widget', FpHealthWidget);
