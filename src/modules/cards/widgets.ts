import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { today, formatDate } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { money } from '../../ui/format';
import { listCards, cardOverview, type CardOverview } from './service';

/** Widget: tarjetas próximas a vencer. */
export class FpCardsWidget extends LitElement {
  static properties = { cards: { state: true } };
  declare cards: CardOverview[] | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.cards = null;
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
    this.cards = await Promise.all((await listCards()).map(cardOverview));
  }
  render() {
    const cards = this.cards;
    if (!cards) return html`<div class="card"></div>`;
    const t = today();
    return html`<div class="card">
      <div class="card-head"><h2>Tarjetas</h2><a class="hint" href="#/tarjetas">Ver todas</a></div>
      ${cards.length === 0
        ? html`<p class="empty">Sin tarjetas cargadas.<br /><br /><a class="btn" href="#/tarjetas/nueva">Agregar tarjeta</a></p>`
        : cards.map((o) => {
            const lc = o.lastClosed;
            const pending = lc.dueAmount > 0;
            const date = pending ? lc.due : o.open.due;
            const amount = pending ? lc.dueAmount : o.open.estimate;
            const late = pending && lc.due < t;
            return html`<a class="list-row" href="#/tarjetas/${o.card.id}">
              <span class="dot" style="background:${o.account.color}"></span>
              <div class="main"><span class="t">${o.account.name}</span><span class="s ${late ? 'late' : ''}">${late ? 'Vencido' : 'Vence'} ${formatDate(date)}${pending ? '' : ' · estimado'}</span></div>
              <div class="amt">${money(amount)}<span class="s">Disp. ${money(o.available)}</span></div>
            </a>`;
          })}
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      a.hint { text-decoration: none; }
      .amt { display: flex; flex-direction: column; align-items: flex-end; }
      .amt .s { font-size: 12px; color: var(--text-3); font-weight: 400; }
      .late { color: var(--c-danger) !important; font-weight: 600; }
    `,
  ];
}
customElements.define('fp-cards-widget', FpCardsWidget);
