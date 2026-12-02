import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { formatDate, formatMonth, addMonthsToKey, isValidISODate } from '../../core/dates';
import { installmentRows } from '../../core/cards';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { getDB } from '../../data/db';
import { categoryMap, fullName } from '../categories/service';
import type { Category } from '../categories/model';
import type { Transaction } from '../transactions/model';
import { listCards, cardOverview, statementInfo, plansRepo, cardsRepo, syncInstallments, type CardOverview, type StatementInfo } from './service';
import type { InstallmentPlan } from './model';
import '../documents/attachments';

export class FpCardDetail extends LitElement {
  static properties = { cardId: { type: String }, o: { state: true }, period: { state: true }, st: { state: true }, plans: { state: true }, editDates: { state: true } };
  declare cardId: string;
  declare o: CardOverview | null;
  declare period: string;
  declare st: StatementInfo | null;
  declare plans: InstallmentPlan[];
  declare editDates: { closing: string; due: string } | null;
  private txs = new Map<string, Transaction>();
  private cats = new Map<string, Category>();
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.cardId = '';
    this.o = null;
    this.period = '';
    this.st = null;
    this.plans = [];
    this.editDates = null;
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

  private async load(first: boolean) {
    if (first) await syncInstallments();
    const cw = (await listCards()).find((c) => c.card.id === this.cardId);
    if (!cw) return;
    this.o = await cardOverview(cw);
    if (!this.period) this.period = this.o.lastClosed.dueAmount > 0 ? this.o.lastClosed.period : this.o.open.period;
    this.cats = await categoryMap();
    this.plans = (await plansRepo.list()).filter((p) => p.cardId === this.cardId).sort((a, b) => b.date.localeCompare(a.date));
    await this.loadStatement();
  }

  private async loadStatement() {
    if (!this.o) return;
    const st = await statementInfo(this.o, this.period);
    const ids = [...new Set(st.postings.map((p) => p.transactionId))];
    const txs = (await getDB().table('transactions').bulkGet(ids)) as Transaction[];
    this.txs = new Map(txs.filter(Boolean).map((t) => [t.id, t]));
    this.st = st; // al final: dispara el render con los movimientos ya cargados
  }

  private go(d: number) {
    this.period = addMonthsToKey(this.period, d);
    this.editDates = null;
    this.loadStatement();
  }

  private async saveDates() {
    const d = this.editDates!;
    if ((d.closing && !isValidISODate(d.closing)) || (d.due && !isValidISODate(d.due))) return toast('Fechas inválidas', 'warning');
    const card = this.o!.card;
    const ov = { ...(card.statementOverrides ?? {}) };
    ov[this.period] = { ...(d.closing ? { closing: d.closing } : {}), ...(d.due ? { due: d.due } : {}) };
    await cardsRepo.update(card.id, { statementOverrides: ov });
    this.editDates = null;
    toast('Fechas del resumen actualizadas', 'success');
  }

  private planStatus(p: InstallmentPlan) {
    const rows = installmentRows(p);
    const closedUpTo = this.o!.lastClosed.period;
    const paid = rows.filter((r) => !r.canceled && r.statement <= closedUpTo).length;
    const remaining = rows.filter((r) => !r.canceled && r.statement > closedUpTo).reduce((a, r) => a + r.amount, 0);
    return { paid, remaining, cuota: rows[rows.length - 1].amount };
  }

  render() {
    const o = this.o;
    const st = this.st;
    if (!o || !st) return html`<div class="page"></div>`;
    const charges = st.postings.filter((p) => p.amount < 0);
    const credits = st.postings.filter((p) => p.amount > 0);
    return html`<div class="page">
      <div class="page-header">
        <div>
          <a class="crumb" href="#/tarjetas">${icon('chevronLeft', 16)} Tarjetas</a>
          <h1>${o.account.name}</h1>
          <p class="sub">${o.card.network} · ${o.card.bank}${o.card.last4 ? ` · •••• ${o.card.last4}` : ''} · cierra el ${o.card.closingDay}, vence el ${o.card.dueDay}</p>
        </div>
        <div class="row">
          <a class="btn" href="#/tarjetas/resumen?tarjeta=${o.card.id}">${icon('upload', 17)} Actualizar con el resumen</a>
          <a class="btn" href="#/tarjetas/${o.card.id}/editar">${icon('edit', 17)} Editar</a>
          <a class="btn primary" href="#/cuotas/nueva?tarjeta=${o.card.id}">${icon('plus', 17)} Compra en cuotas</a>
        </div>
      </div>

      <div class="kpis">
        <div class="card k"><span class="muted small">Deuda actual</span><strong>${money(o.debt)}</strong></div>
        <div class="card k"><span class="muted small">Cuotas a vencer</span><strong>${money(o.futureTotal)}</strong></div>
        <div class="card k ${o.available < 0 ? 'bad' : ''}"><span class="muted small">Disponible</span><strong>${money(o.available)}</strong><span class="muted small">de ${money(o.card.limit)}</span></div>
        ${o.usd
          ? html`<a class="card k" href="#/cuentas/${o.usd.account.id}" style="text-decoration:none;color:inherit"><span class="muted small">Deuda en dólares</span><strong>${money(o.usd.debt, 'USD')}</strong><span class="muted small">${o.usd.lastClosed.dueAmount > 0 ? html`a pagar del resumen: ${money(o.usd.lastClosed.dueAmount, 'USD')}` : 'Ver movimientos'}</span></a>`
          : null}
      </div>

      <section class="card">
        <div class="card-head">
          <div class="month">
            <button class="icon-btn" @click=${() => this.go(-1)}>${icon('chevronLeft')}</button>
            <h2>Resumen ${formatMonth(st.period)}</h2>
            <button class="icon-btn" @click=${() => this.go(1)}>${icon('chevronRight')}</button>
          </div>
          ${st.closed ? (st.dueAmount > 0 ? html`<span class="badge ${st.due < new Date().toISOString().slice(0, 10) ? 'danger' : 'warning'}">A pagar ${money(st.dueAmount)}</span>` : st.debtAtClosing > 0 ? html`<span class="badge success">Pagado</span>` : null) : html`<span class="badge info">En curso</span>`}
        </div>
        <div class="dates">
          <span>Período ${formatDate(st.from)} – ${formatDate(st.closing)}</span>
          <span>Cierre <strong>${formatDate(st.closing)}</strong></span>
          <span>Vencimiento <strong>${formatDate(st.due)}</strong></span>
          <button class="linkbtn" @click=${() => (this.editDates = { closing: st.closing, due: st.due })}>Corregir fechas</button>
        </div>
        ${this.editDates
          ? html`<div class="edit-dates">
              <div class="field"><label>Cierre real</label><input type="date" .value=${this.editDates.closing} @change=${(e: Event) => (this.editDates = { ...this.editDates!, closing: (e.target as HTMLInputElement).value })} /></div>
              <div class="field"><label>Vencimiento real</label><input type="date" .value=${this.editDates.due} @change=${(e: Event) => (this.editDates = { ...this.editDates!, due: (e.target as HTMLInputElement).value })} /></div>
              <div class="row"><button class="btn primary" @click=${this.saveDates}>Guardar</button><button class="btn" @click=${() => (this.editDates = null)}>Cancelar</button></div>
            </div>`
          : null}
        <div class="sum">
          <div><span class="muted small">Consumos del período</span><strong>${money(st.charges)}</strong></div>
          <div><span class="muted small">${st.closed ? 'Saldo al cierre' : 'Saldo hasta hoy'}</span><strong>${money(st.debtAtClosing)}</strong></div>
          ${st.closed ? html`<div><span class="muted small">Pagado después del cierre</span><strong>${money(st.paidAfterClosing)}</strong></div>` : null}
        </div>
        ${charges.length + credits.length === 0
          ? html`<p class="empty">Sin movimientos en este período.</p>`
          : [...charges, ...credits].map((p) => {
              const t = this.txs.get(p.transactionId);
              return html`<a class="list-row" href="#/movimientos/${p.transactionId}/editar">
                <span class="date num">${formatDate(p.date).slice(0, 5)}</span>
                <div class="main"><span class="t">${t?.merchant || t?.description || (p.amount > 0 ? 'Pago' : 'Consumo')}</span><span class="s">${t?.merchant && t.description ? t.description : t?.type === 'transfer' ? 'Pago / transferencia' : ''}</span></div>
                <span class="amt ${p.amount > 0 ? 'pos' : ''}">${money(-p.amount, p.currency, { signed: p.amount > 0 })}</span>
              </a>`;
            })}
      </section>

      <section class="card" style="margin-top:16px">
        <div class="card-head"><h2>Compras en cuotas</h2><span class="hint">${this.plans.length}</span></div>
        ${this.plans.length === 0
          ? html`<p class="empty">Sin compras en cuotas.</p>`
          : this.plans.map((p) => {
              const s = this.planStatus(p);
              const pct = Math.round((s.paid / p.count) * 100);
              return html`<a class="list-row plan" href="#/cuotas/${p.id}">
                <div class="main">
                  <span class="t">${p.description || p.merchant} ${p.cancel ? html`<span class="badge success">Cancelada</span>` : s.paid >= p.count ? html`<span class="badge success">Terminada</span>` : null}</span>
                  <span class="s">${p.merchant ? `${p.merchant} · ` : ''}${formatDate(p.date)} · ${fullName(this.cats.get(p.categoryId), this.cats)}</span>
                  <div class="prog"><span style="width:${p.cancel ? 100 : pct}%"></span></div>
                </div>
                <div class="amt">
                  <div>${p.cancel ? '' : `${s.paid}/${p.count}`} ${money(p.total)}</div>
                  <div class="s">${s.remaining && !p.cancel ? html`Falta ${money(s.remaining)}` : ''}</div>
                </div>
              </a>`;
            })}
      </section>
      <section class="card" style="margin-top:16px"><fp-attachments compact .link=${`card:${this.cardId}`}></fp-attachments></section>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .crumb { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; color: var(--text-3); text-decoration: none; margin-bottom: 6px; }
      .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 16px; }
      .k { display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; }
      .k strong { font-size: 20px; }
      .k.bad strong { color: var(--c-danger); }
      .month { display: flex; align-items: center; gap: 2px; }
      .dates { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 14px; color: var(--text-2); margin-bottom: 12px; align-items: center; }
      .linkbtn { font: inherit; font-size: 13px; color: var(--c-primary); background: none; border: 0; cursor: pointer; padding: 0; text-decoration: underline; }
      .edit-dates { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; background: var(--surface-2); padding: 12px; border-radius: var(--radius-sm); margin-bottom: 12px; }
      .sum { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; padding: 10px 0 12px; border-bottom: 1px solid var(--border); margin-bottom: 4px; }
      .sum div { display: flex; flex-direction: column; }
      .date { font-size: 13px; color: var(--text-3); width: 44px; }
      .plan .main { gap: 2px; }
      .prog { height: 5px; background: var(--surface-2); border-radius: 99px; overflow: hidden; margin-top: 4px; max-width: 260px; }
      .prog span { display: block; height: 100%; background: var(--c-primary); }
      .amt .s { font-size: 12px; color: var(--text-3); font-weight: 400; }
      @media (max-width: 640px) {
        .kpis { grid-template-columns: 1fr 1fr; }
        .kpis .k:last-child { grid-column: span 2; }
        .k strong { font-size: 17px; }
      }
    `,
  ];
}
customElements.define('fp-card-detail', FpCardDetail);
