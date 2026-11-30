import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { today, addDays, formatDate } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { money } from '../../ui/format';
import { agenda } from './service';
import type { AgendaItem } from './model';

/** Widget: próximos ingresos y vencimientos (30 días). */
export class FpUpcomingWidget extends LitElement {
  static properties = { items: { state: true } };
  declare items: AgendaItem[] | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.items = null;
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
    const t = today();
    this.items = (await agenda(addDays(t, -62), addDays(t, 30))).filter((i) => i.status === 'pending' || i.status === 'overdue');
  }

  render() {
    const items = this.items;
    if (!items) return html`<div class="card"></div>`;
    const inc = items.filter((i) => i.rule.type === 'income');
    const exp = items.filter((i) => i.rule.type === 'expense');
    const col = (title: string, list: AgendaItem[], income: boolean) => html`<div class="col">
      <h3>${title}</h3>
      ${list.length === 0
        ? html`<p class="muted small">Nada previsto.</p>`
        : list.slice(0, 6).map(
            (i) => html`<a class="li ${i.status}" href="#/agenda">
              <span class="date num">${formatDate(i.occ.date).slice(0, 5)}</span>
              <span class="n">${i.rule.name}</span>
              <span class="v">${i.occ.amount == null ? '—' : income ? money(i.occ.amount, 'ARS', { tone: 'income' }) : money(i.occ.amount)}</span>
            </a>`,
          )}
      ${list.length > 6 ? html`<a class="muted small more" href="#/agenda">y ${list.length - 6} más…</a>` : null}
    </div>`;
    return html`<div class="card">
      <div class="card-head"><h2>Próximos 30 días</h2><a class="hint" href="#/agenda">Agenda</a></div>
      ${items.length === 0 && this.isConnected
        ? html`<p class="empty">Sin ingresos ni vencimientos previstos.<br /><br /><a class="btn" href="#/recurrentes">Cargar recurrentes</a></p>`
        : html`<div class="cols">${col('Ingresos', inc, true)}${col('Vencimientos', exp, false)}</div>`}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      a.hint { text-decoration: none; }
      .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
      h3 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-3); margin-bottom: 6px; }
      .li { display: flex; gap: 10px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--border); text-decoration: none; color: inherit; font-size: 14px; }
      .li:last-of-type { border-bottom: none; }
      .date { color: var(--text-3); font-size: 13px; width: 40px; flex: none; }
      .n { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .v { font-weight: 600; white-space: nowrap; }
      .li.overdue .date { color: var(--c-warning); font-weight: 700; }
      .more { text-decoration: none; display: block; margin-top: 6px; }
      @media (max-width: 640px) { .cols { grid-template-columns: 1fr; gap: 12px; } }
    `,
  ];
}
customElements.define('fp-upcoming-widget', FpUpcomingWidget);
