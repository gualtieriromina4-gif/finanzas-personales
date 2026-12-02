import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { today, monthKey, addMonthsToKey, formatMonth, formatDate, daysInMonth, type MonthKey } from '../../core/dates';
import type { Cents, Currency } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { listAccounts } from '../accounts/service';
import type { Account } from '../accounts/model';
import { categoryMap, fullName, rootId } from '../categories/service';
import type { Category } from '../categories/model';
import { listTx } from './service';
import { toView, type TxView } from './model';

function monthRange(k: MonthKey): [string, string] {
  const [y, m] = k.split('-').map(Number);
  return [`${k}-01`, `${k}-${String(daysInMonth(y, m)).padStart(2, '0')}`];
}

export class FpTxList extends LitElement {
  static properties = {
    month: { state: true },
    rows: { state: true },
    q: { state: true },
    accountFilter: { state: true },
    typeFilter: { state: true },
    categoryFilter: { state: true },
  };
  declare month: MonthKey;
  declare rows: TxView[] | null;
  declare q: string;
  declare accountFilter: string;
  declare typeFilter: string;
  declare categoryFilter: string;
  private accounts = new Map<string, Account>();
  private cats = new Map<string, Category>();
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.month = monthKey(today());
    this.rows = null;
    this.q = '';
    this.accountFilter = '';
    this.typeFilter = '';
    this.categoryFilter = '';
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
    const [from, to] = monthRange(this.month);
    const [accs, cats, txs] = await Promise.all([listAccounts({ includeArchived: true }), categoryMap(), listTx(from, to)]);
    this.accounts = new Map(accs.map((a) => [a.id, a]));
    this.cats = cats;
    this.rows = txs.filter((t) => t.postings.length).map(toView);
  }

  private go(delta: number) {
    this.month = addMonthsToKey(this.month, delta);
    this.rows = null;
    this.load();
  }

  private filtered(): TxView[] {
    const q = this.q.trim().toLowerCase();
    return (this.rows ?? []).filter((v) => {
      if (this.typeFilter && v.tx.type !== this.typeFilter) return false;
      if (this.accountFilter && v.accountId !== this.accountFilter && v.toAccountId !== this.accountFilter) return false;
      if (this.categoryFilter) {
        const c = v.categoryId ? this.cats.get(v.categoryId) : undefined;
        if (!c || (c.id !== this.categoryFilter && rootId(c, this.cats) !== this.categoryFilter)) return false;
      }
      if (q) {
        const hay = [v.tx.merchant, v.tx.description, v.tx.notes, fullName(v.categoryId ? this.cats.get(v.categoryId) : undefined, this.cats), this.accounts.get(v.accountId)?.name ?? '', String(v.amount / 100)]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  private rowTitle(v: TxView): string {
    if (v.tx.merchant || v.tx.description) return v.tx.merchant || v.tx.description;
    if (v.tx.type === 'transfer') return `${this.accounts.get(v.accountId)?.name ?? '?'} → ${this.accounts.get(v.toAccountId!)?.name ?? '?'}`;
    return fullName(v.categoryId ? this.cats.get(v.categoryId) : undefined, this.cats);
  }

  private sub(v: TxView): string {
    const acc = this.accounts.get(v.accountId)?.name ?? '?';
    if (v.tx.type === 'transfer') return `Transferencia · ${acc} → ${this.accounts.get(v.toAccountId!)?.name ?? '?'}`;
    // Si el título ya es la categoría, no la repetimos.
    if (!v.tx.merchant && !v.tx.description) return acc;
    const cat = v.categoryId ? this.cats.get(v.categoryId) : undefined;
    return `${cat ? cat.name : 'Sin categoría'} · ${acc}`;
  }

  render() {
    const list = this.filtered();
    const totals = { income: new Map<Currency, Cents>(), expense: new Map<Currency, Cents>() };
    for (const v of list) {
      if (v.tx.type === 'transfer') continue;
      const m = totals[v.tx.type];
      m.set(v.currency, (m.get(v.currency) ?? 0) + v.amount);
    }
    const ars = (m: Map<Currency, Cents>) => m.get('ARS') ?? 0;
    const groups = new Map<string, TxView[]>();
    for (const v of list) {
      if (!groups.has(v.tx.date)) groups.set(v.tx.date, []);
      groups.get(v.tx.date)!.push(v);
    }
    const expenseRoots = [...this.cats.values()].filter((c) => !c.parentId && !c.deletedAt).sort((a, b) => a.kind.localeCompare(b.kind) || a.order - b.order);

    return html`<div class="page">
      <div class="page-header">
        <div class="month">
          <button class="icon-btn" @click=${() => this.go(-1)} aria-label="Mes anterior">${icon('chevronLeft')}</button>
          <h1>${formatMonth(this.month).replace(/^./, (c) => c.toUpperCase())}</h1>
          <button class="icon-btn" @click=${() => this.go(1)} aria-label="Mes siguiente">${icon('chevronRight')}</button>
          ${this.month !== monthKey(today()) ? html`<button class="btn small-btn" @click=${() => { this.month = monthKey(today()); this.load(); }}>Hoy</button>` : null}
        </div>
        <div class="row"><a class="btn" href="#/ordenar">${icon('wand', 17)} Ordenar</a><a class="btn primary hide-mobile" href="#/movimientos/nuevo">${icon('plus', 17)} Nuevo movimiento</a></div>
      </div>

      <div class="summary">
        <div class="card sum-card"><span class="muted small">Ingresos</span><strong class="pos">${money(ars(totals.income))}</strong></div>
        <div class="card sum-card"><span class="muted small">Gastos</span><strong>${money(ars(totals.expense))}</strong></div>
        <div class="card sum-card"><span class="muted small">Resultado</span><strong>${money(ars(totals.income) - ars(totals.expense), 'ARS', { tone: 'auto', signed: true })}</strong></div>
      </div>
      ${totals.expense.get('USD') || totals.income.get('USD')
        ? html`<p class="muted small usd">En dólares: ingresos ${money(totals.income.get('USD') ?? 0, 'USD')} · gastos ${money(totals.expense.get('USD') ?? 0, 'USD')}</p>`
        : null}

      <div class="filters">
        <div class="search">${icon('search', 17)}<input placeholder="Buscar comercio, nota, importe…" .value=${this.q} @input=${(e: Event) => (this.q = (e.target as HTMLInputElement).value)} /></div>
        <select @change=${(e: Event) => (this.typeFilter = (e.target as HTMLSelectElement).value)}>
          <option value="">Todos los tipos</option><option value="expense">Gastos</option><option value="income">Ingresos</option><option value="transfer">Transferencias</option>
        </select>
        <select @change=${(e: Event) => (this.accountFilter = (e.target as HTMLSelectElement).value)}>
          <option value="">Todas las cuentas</option>
          ${[...this.accounts.values()].filter((a) => !a.deletedAt).map((a) => html`<option value=${a.id}>${a.name}</option>`)}
        </select>
        <select @change=${(e: Event) => (this.categoryFilter = (e.target as HTMLSelectElement).value)}>
          <option value="">Todas las categorías</option>
          ${expenseRoots.map((c) => html`<option value=${c.id}>${c.kind === 'income' ? 'Ingreso: ' : ''}${c.name}</option>`)}
        </select>
      </div>

      ${this.rows == null
        ? null
        : list.length === 0
          ? html`<div class="card empty">${this.rows.length ? 'Ningún movimiento coincide con los filtros.' : html`No hay movimientos en ${formatMonth(this.month)}.<br /><br /><a class="btn primary" href="#/movimientos/nuevo">Cargar el primero</a>`}</div>`
          : html`<div class="card days">
              ${[...groups.entries()].map(
                ([date, items]) => html`<div class="day">${formatDate(date, 'long').replace(/ de \d{4}$/, '')}</div>
                  ${items.map((v) => {
                    const cat = v.categoryId ? this.cats.get(v.categoryId) : undefined;
                    const color = v.tx.type === 'transfer' ? 'var(--text-3)' : cat?.color ?? 'var(--border)';
                    return html`<a class="list-row" href="#/movimientos/${v.tx.id}/editar">
                      <span class="ti" style="color:${color};background:color-mix(in srgb, ${color} 14%, transparent)">${icon(v.tx.type === 'transfer' ? 'swap' : v.tx.type === 'income' ? 'arrowDown' : 'tag', 17)}</span>
                      <div class="main"><span class="t">${this.rowTitle(v)}</span><span class="s">${this.sub(v)}</span></div>
                      <span class="amt">${v.tx.type === 'income'
                        ? money(v.amount, v.currency, { tone: 'income', signed: true })
                        : v.tx.type === 'expense'
                          ? money(-v.amount, v.currency)
                          : money(v.amount, v.currency)}</span>
                    </a>`;
                  })}`,
              )}
            </div>`}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .month { display: flex; align-items: center; gap: 4px; }
      .month h1 { min-width: 0; }
      .small-btn { padding: 5px 11px; font-size: 13px; margin-left: 6px; }
      .summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 10px; }
      .sum-card { display: flex; flex-direction: column; gap: 2px; padding: 12px 14px; }
      .sum-card strong { font-size: 18px; }
      .usd { margin: 0 0 10px; }
      .filters { display: flex; gap: 8px; flex-wrap: wrap; margin: 12px 0 14px; }
      .filters select { width: auto; flex: 0 1 190px; }
      .search { flex: 1 1 240px; display: flex; align-items: center; gap: 8px; border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 0 10px; background: var(--surface); color: var(--text-3); }
      .search input { border: 0; padding: 9px 0; outline: none; min-height: 38px; }
      .search:focus-within { border-color: var(--c-primary); }
      .days { padding: 6px 14px 10px; }
      .day { font-size: 12px; font-weight: 650; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-3); padding: 14px 4px 4px; }
      .ti { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; flex: none; }
      @media (max-width: 640px) {
        .hide-mobile { display: none; }
        .summary { gap: 8px; grid-template-columns: 1fr 1fr; }
        .summary .sum-card:last-child { grid-column: span 2; flex-direction: row; justify-content: space-between; align-items: center; }
        .sum-card { padding: 10px 12px; min-width: 0; }
        .sum-card strong { font-size: 16px; }
        .filters { display: grid; grid-template-columns: 1fr 1fr; }
        .filters .search { grid-column: span 2; }
        .filters select { min-width: 0; width: 100%; }
        .filters select:last-child { grid-column: span 2; }
        .days { padding: 4px 8px 8px; }
      }
    `,
  ];
}
customElements.define('fp-tx-list', FpTxList);
