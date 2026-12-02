import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { formatDate } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { accountsRepo } from './service';
import { accountLedger } from '../transactions/service';
import { categoryMap, fullName } from '../categories/service';
import type { Category } from '../categories/model';
import type { Account } from './model';
import { SUBTYPES } from './model';
import '../documents/attachments';

type Row = Awaited<ReturnType<typeof accountLedger>>[number];

export class FpAccountDetail extends LitElement {
  static properties = { accountId: { type: String }, acc: { state: true }, rows: { state: true } };
  declare accountId: string;
  declare acc: Account | null;
  declare rows: Row[];
  private cats = new Map<string, Category>();
  private accs = new Map<string, Account>();
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.accountId = '';
    this.acc = null;
    this.rows = [];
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
    const acc = await accountsRepo.get(this.accountId);
    if (!acc) return;
    this.cats = await categoryMap();
    this.accs = new Map((await accountsRepo.list({ includeDeleted: true })).map((a) => [a.id, a]));
    this.rows = await accountLedger(acc);
    this.acc = acc;
  }

  private label(r: Row): { title: string; sub: string } {
    const other = r.others[0];
    const title = r.tx.merchant || r.tx.description;
    if (r.tx.type === 'transfer') {
      const o = other?.accountId ? this.accs.get(other.accountId)?.name ?? '?' : '?';
      return { title: title || (r.posting.amount < 0 ? `Transferencia a ${o}` : `Transferencia desde ${o}`), sub: 'Transferencia' };
    }
    const cat = other?.categoryId ? fullName(this.cats.get(other.categoryId), this.cats) : 'Sin categoría';
    return { title: title || cat, sub: cat };
  }

  render() {
    const a = this.acc;
    if (!a) return html`<div class="page"></div>`;
    const balance = this.rows[0]?.balance ?? a.openingBalance;
    const liability = a.kind === 'liability';
    return html`<div class="page">
      <div class="page-header">
        <div>
          <a class="crumb" href="#/cuentas">${icon('chevronLeft', 16)} Cuentas</a>
          <h1><span class="dot big" style="background:${a.color}"></span>${a.name} ${a.archived ? html`<span class="badge">Archivada</span>` : null}</h1>
          <p class="sub">${SUBTYPES[a.subtype].label}${a.institution ? ` · ${a.institution}` : ''} · ${a.currency}</p>
        </div>
        ${a.kind === 'liquid' || a.kind === 'liability' ? html`<a class="btn" href="#/importar?cuenta=${a.id}">${icon("upload", 17)} Actualizar con extracto o foto</a>` : null}
        <a class="btn" href="#/cuentas/${a.id}/editar">${icon('edit', 17)} Editar</a>
      </div>

      <div class="card balance">
        <span class="muted small">${liability ? 'Deuda actual' : 'Saldo actual'}</span>
        <strong>${money(balance, a.currency)}</strong>
        <span class="muted small">Saldo inicial ${money(a.openingBalance, a.currency)} al ${formatDate(a.openingDate)}</span>
      </div>

      <section class="card">
        <div class="card-head"><h2>Movimientos</h2><span class="hint">${this.rows.length}</span></div>
        ${this.rows.length === 0
          ? html`<p class="empty">Sin movimientos todavía.</p>`
          : this.rows.map((r) => {
              const l = this.label(r);
              const natural = liability ? -r.posting.amount : r.posting.amount;
              return html`<a class="list-row" href="#/movimientos/${r.tx.id}/editar">
                <span class="date num">${formatDate(r.posting.date).slice(0, 5)}</span>
                <div class="main"><span class="t">${l.title}</span><span class="s">${l.sub}</span></div>
                <div class="amt">
                  <div>${money(natural, a.currency, { signed: true, tone: liability ? 'none' : natural > 0 ? 'income' : 'none' })}</div>
                  <div class="run num">${money(r.balance, a.currency)}</div>
                </div>
              </a>`;
            })}
      </section>
      <section class="card" style="margin-top:16px"><fp-attachments compact .link=${`account:${a.id}`}></fp-attachments></section>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .crumb { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; color: var(--text-3); text-decoration: none; margin-bottom: 6px; }
      h1 { display: flex; align-items: center; gap: 10px; }
      .dot.big { width: 14px; height: 14px; }
      .balance { display: flex; flex-direction: column; gap: 4px; margin-bottom: 16px; }
      .balance strong { font-size: 28px; }
      .date { font-size: 13px; color: var(--text-3); width: 44px; }
      .run { font-size: 12px; color: var(--text-3); font-weight: 400; }
    `,
  ];
}
customElements.define('fp-account-detail', FpAccountDetail);
