import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { today, formatDate, formatMonth, monthKey, addMonthsToKey } from '../../core/dates';
import type { Cents } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { listCards, cardOverview, futureInstallments, syncInstallments, type CardOverview } from './service';

export class FpCards extends LitElement {
  static properties = { cards: { state: true }, commitments: { state: true } };
  declare cards: CardOverview[] | null;
  declare commitments: Array<[string, Cents]>;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.cards = null;
    this.commitments = [];
  }
  connectedCallback() {
    super.connectedCallback();
    this.load(true);
    const r = () => this.load(false);
    this.unsubs = [on('data:changed', r), on('data:replaced', r)];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }

  private async load(sync: boolean) {
    if (sync) await syncInstallments();
    const list = await listCards();
    this.cards = await Promise.all(list.map(cardOverview));
    const fut = await futureInstallments();
    const m0 = monthKey(today());
    const months: Array<[string, Cents]> = [];
    for (let i = 0; i < 12; i++) {
      const m = addMonthsToKey(m0, i);
      months.push([m, fut.get(m) ?? 0]);
    }
    this.commitments = months;
  }

  private nextPayment(o: CardOverview) {
    const lc = o.lastClosed;
    if (lc.dueAmount > 0) return { date: lc.due, amount: lc.dueAmount, label: `Resumen ${formatMonth(lc.period)}`, estimated: false, late: lc.due < today() };
    return { date: o.open.due, amount: o.open.estimate, label: `Resumen ${formatMonth(o.open.period)} (en curso)`, estimated: true, late: false };
  }

  render() {
    const cards = this.cards;
    if (!cards) return html`<div class="page"></div>`;
    const maxC = Math.max(1, ...this.commitments.map(([, v]) => v));
    const totalC = this.commitments.reduce((a, [, v]) => a + v, 0);
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Tarjetas</h1><p class="sub">Resúmenes, vencimientos y cuotas</p></div>
        <div class="row">
          ${cards.length ? html`<a class="btn" href="#/cuotas/nueva">${icon('layers', 17)} Compra en cuotas</a>` : null}
          <a class="btn" href="#/tarjetas/nueva">${icon('plus', 17)} Nueva tarjeta</a>
          <a class="btn primary" href="#/tarjetas/resumen">${icon('upload', 17)} Cargar desde el resumen</a>
        </div>
      </div>

      ${cards.length === 0
        ? html`<div class="card empty">Todavía no cargaste tarjetas.<br />Necesito el banco, el límite y los días de cierre y vencimiento.<br /><br /><a class="btn primary" href="#/tarjetas/nueva">Agregar tarjeta</a></div>`
        : html`<div class="cards">
            ${cards.map((o) => {
              const np = this.nextPayment(o);
              const used = o.card.limit ? Math.min(100, ((o.debt + o.futureTotal) / o.card.limit) * 100) : 0;
              return html`<a class="card cc" href="#/tarjetas/${o.card.id}">
                <div class="cc-head">
                  <span class="chip-net" style="background:${o.account.color}">${o.card.network}</span>
                  <div class="nm"><strong>${o.account.name}</strong><span class="muted small">${o.card.bank}${o.card.last4 ? ` · •••• ${o.card.last4}` : ''}</span></div>
                </div>
                ${np.amount > 0
                  ? html`<div class="pay ${np.late ? 'late' : ''}">
                      <span class="muted small">${np.late ? 'Vencido' : 'Próximo pago'} · ${formatDate(np.date)}</span>
                      <strong>${money(np.amount)}</strong>
                      <span class="muted small">${np.label}${np.estimated ? ' · estimado' : ''}</span>
                    </div>`
                  : html`<div class="pay ok"><span class="muted small">Resumen en curso</span><strong>Al día</strong><span class="muted small">Sin saldo a pagar por ahora</span></div>`}
                <div class="lim">
                  <div class="bar"><span style="width:${used}%;background:${used > 90 ? 'var(--c-danger)' : used > 70 ? 'var(--c-warning)' : 'var(--c-primary)'}"></span></div>
                  <div class="row between small"><span>Disponible ${money(o.available)}</span><span class="muted">Límite ${money(o.card.limit)}</span></div>
                </div>
                <div class="row between small muted">
                  <span>Deuda actual ${money(o.debt)}</span>
                  <span>Cuotas a vencer ${money(o.futureTotal)}</span>
                </div>
                <div class="small muted">Próximo cierre ${formatDate(o.open.closing)} · vence ${formatDate(o.open.due)}</div>
              </a>`;
            })}
          </div>

          <section class="card commit">
            <div class="card-head"><h2>Compromisos futuros en cuotas</h2><span class="hint">Próximos 12 meses: ${money(totalC)}</span></div>
            ${totalC === 0
              ? html`<p class="empty">No hay cuotas pendientes.</p>`
              : html`<div class="bars">
                  ${this.commitments.map(
                    ([m, v]) => html`<div class="b">
                      <span class="track"><span class="fill" style="height:${(v / maxC) * 100}%"></span></span>
                      <span class="v num">${v ? money(Math.round(v / 100000) * 100000, 'ARS', { decimals: 'never' }) : ''}</span>
                      <span class="m">${formatMonth(m).slice(0, 3)}</span>
                    </div>`,
                  )}
                </div>
                <p class="muted small">Por mes de cierre del resumen. Solo cuotas aún no registradas.</p>`}
          </section>`}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .between { justify-content: space-between; }
      .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; margin-bottom: 16px; }
      .cc { display: flex; flex-direction: column; gap: 14px; text-decoration: none; color: inherit; transition: border-color 0.15s; }
      .cc:hover { border-color: var(--c-primary); }
      .cc-head { display: flex; align-items: center; gap: 12px; }
      .chip-net { color: #fff; font-size: 11px; font-weight: 700; padding: 6px 9px; border-radius: 7px; min-width: 56px; text-align: center; }
      .nm { display: flex; flex-direction: column; }
      .pay { display: flex; flex-direction: column; background: var(--surface-2); border-radius: var(--radius-sm); padding: 10px 12px; }
      .pay strong { font-size: 22px; }
      .pay.late { background: var(--c-danger-soft); }
      .pay.ok { background: var(--c-success-soft); }
      .pay.ok strong { color: var(--c-success); }
      .pay.late strong, .pay.late span:first-child { color: var(--c-danger); }
      .lim { display: flex; flex-direction: column; gap: 6px; }
      .bar { height: 8px; background: var(--surface-2); border-radius: 99px; overflow: hidden; }
      .bar span { display: block; height: 100%; border-radius: 99px; }
      .bars { display: grid; grid-template-columns: repeat(12, 1fr); gap: 6px; align-items: end; height: 170px; margin-bottom: 8px; }
      .b { display: flex; flex-direction: column; align-items: center; gap: 4px; height: 100%; justify-content: flex-end; }
      .track { flex: 1; width: 100%; max-width: 38px; display: flex; align-items: flex-end; }
      .fill { display: block; width: 100%; background: var(--c-info); border-radius: 5px 5px 2px 2px; min-height: 2px; }
      .v { font-size: 10px; color: var(--text-3); white-space: nowrap; }
      .m { font-size: 11px; color: var(--text-2); text-transform: capitalize; }
      @media (max-width: 640px) {
        .cards { grid-template-columns: 1fr; }
        .bars { gap: 3px; }
        .v { display: none; }
      }
    `,
  ];
}
customElements.define('fp-cards', FpCards);
