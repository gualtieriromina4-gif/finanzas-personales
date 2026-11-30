import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { sharedStyles } from '../../ui/shared-styles';
import { goalViews, projectedMonthlySurplus, type GoalView } from './service';
import { goalCard, goalCardStyles } from './goals-views';

export class FpGoalsWidget extends LitElement {
  static properties = { v: { state: true }, surplus: { state: true } };
  declare v: GoalView[] | null;
  declare surplus: number | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.v = null;
    this.surplus = null;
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
    this.surplus = await projectedMonthlySurplus();
    this.v = await goalViews(undefined, this.surplus);
  }
  render() {
    const v = this.v;
    if (!v) return html`<div class="card"></div>`;
    return html`<div class="card">
      <div class="card-head"><h2>Objetivos</h2><a class="hint" href="#/objetivos">Ver todos</a></div>
      ${v.length === 0
        ? html`<p class="empty">Sin objetivos. Un buen primero: <a href="#/objetivos/nuevo?tipo=emergencia">fondo de emergencia</a>.</p>`
        : html`<div class="g">${v.slice(0, 3).map((x) => goalCard(x, this.surplus))}</div>`}
    </div>`;
  }
  static styles = [
    sharedStyles,
    goalCardStyles,
    css`
      a.hint { text-decoration: none; }
      .g { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
      .g .card { box-shadow: none; padding: 14px; }
    `,
  ];
}
customElements.define('fp-goals-widget', FpGoalsWidget);
