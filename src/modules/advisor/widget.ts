import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { sharedStyles } from '../../ui/shared-styles';
import { money } from '../../ui/format';
import type { Recommendation } from '../../core/advisor/engine';
import { runAdvisor } from './service';

export class FpAdvisorWidget extends LitElement {
  static properties = { recs: { state: true }, free: { state: true }, profile: { state: true } };
  declare recs: Recommendation[] | null;
  declare free: number;
  declare profile: string | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.recs = null;
    this.free = 0;
    this.profile = null;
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
      const d = await runAdvisor();
      this.free = d.result.free60;
      this.profile = d.profile?.label ?? null;
      this.recs = d.result.recommendations;
    } catch {
      this.recs = [];
    }
  }
  render() {
    const r = this.recs;
    if (!r) return html`<div class="card"></div>`;
    const cls = { alta: 'danger', media: 'warning', baja: 'info' } as const;
    return html`<div class="card">
      <div class="card-head"><h2>Asesor</h2><a class="hint" href="#/asesor">Ver análisis</a></div>
      <p class="small muted">Libre en 60 días: <b>${money(this.free, 'ARS', { decimals: 'never' })}</b>${this.profile ? ` · perfil ${this.profile.toLowerCase()}` : ''}</p>
      ${r.length
        ? html`<div class="l">${r.slice(0, 3).map((x) => html`<a class="list-row" href="#/asesor"><span class="dot ${cls[x.priority]}"></span><span class="t">${x.title}</span></a>`)}</div>
          ${r.length > 3 ? html`<a class="small hint" href="#/asesor">+${r.length - 3} sugerencias más</a>` : null}`
        : html`<p class="empty">Sin sugerencias por ahora.</p>`}
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      a.hint { text-decoration: none; font-size: 12px; color: var(--text-3); }
      .t { flex: 1; font-size: 14px; }
      .dot { width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--c-info); }
      .dot.danger { background: var(--c-danger); }
      .dot.warning { background: var(--c-warning); }
    `,
  ];
}
customElements.define('fp-advisor-widget', FpAdvisorWidget);
