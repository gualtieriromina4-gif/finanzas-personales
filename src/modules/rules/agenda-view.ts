import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { today, addDays, addMonths, formatDate, formatMonth, monthKey } from '../../core/dates';
import { formatMoney, parseMoney, type Cents } from '../../core/money';
import { LedgerError } from '../../core/ledger';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { listAccounts } from '../accounts/service';
import type { Account } from '../accounts/model';
import { agenda, confirmOccurrence, skipOccurrence, reopenOccurrence } from './service';
import type { AgendaItem } from './model';

interface Editing {
  key: string;
  amount: string;
  date: string;
  accountId: string;
  applyForward: boolean;
  error: string;
}

export class FpAgenda extends LitElement {
  static properties = { items: { state: true }, months: { state: true }, editing: { state: true }, showDone: { state: true } };
  declare items: AgendaItem[] | null;
  declare months: number;
  declare editing: Editing | null;
  declare showDone: boolean;
  private accounts: Account[] = [];
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.items = null;
    this.months = 3;
    this.editing = null;
    this.showDone = false;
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
    this.accounts = await listAccounts({ includeArchived: true });
    this.items = await agenda(addDays(t, -62), addMonths(t, this.months));
  }

  private startConfirm(i: AgendaItem) {
    this.editing = {
      key: i.occ.key,
      amount: i.occ.amount != null ? formatMoney(i.occ.amount, 'ARS', { symbol: false }) : '',
      date: i.occ.date > today() ? today() : i.occ.date,
      accountId: i.rule.accountId,
      applyForward: i.rule.adjustment?.kind !== 'linked' && i.rule.adjustment?.kind !== 'deposit',
      error: '',
    };
  }

  private async doConfirm(i: AgendaItem) {
    const e = this.editing!;
    const amount = parseMoney(e.amount);
    if (amount == null || amount <= 0) {
      this.editing = { ...e, error: 'Importe inválido.' };
      return;
    }
    try {
      await confirmOccurrence(i, { amount, date: e.date, accountId: e.accountId, applyForward: e.applyForward });
    } catch (err) {
      this.editing = { ...e, error: err instanceof LedgerError ? err.message : 'No se pudo confirmar.' };
      if (!(err instanceof LedgerError)) console.error(err);
      return;
    }
    this.editing = null;
    toast(`${i.rule.name}: confirmado y registrado en Movimientos`, 'success');
  }

  private async doSkip(i: AgendaItem) {
    await skipOccurrence(i);
    toast(`${i.rule.name} de ${formatMonth(i.occ.period)}: omitido`, 'info');
  }

  private async doReopen(i: AgendaItem) {
    await reopenOccurrence(i);
    toast(i.state?.transactionId ? 'Confirmación deshecha: el movimiento se eliminó' : 'Vuelve a estar pendiente', 'info');
  }

  private amountCell(i: AgendaItem) {
    const v = i.state?.status === 'confirmed' && i.state.amount != null ? i.state.amount : i.occ.amount;
    if (v == null) return html`<span class="badge warning">Completar</span>`;
    const m = i.rule.type === 'income' ? money(v, 'ARS', { tone: 'income', signed: true }) : money(-v);
    return html`${m}${i.occ.estimated && i.status !== 'confirmed' ? html`<span class="est">estimado</span>` : null}`;
  }

  private row(i: AgendaItem) {
    const editing = this.editing?.key === i.occ.key;
    const acc = this.accounts.find((a) => a.id === i.rule.accountId);
    const done = i.status === 'confirmed' || i.status === 'skipped';
    return html`<div class="item ${i.status}">
      <div class="r1">
        <div class="when">
          <span class="d num">${i.occ.date.slice(8, 10)}</span>
          <span class="m">${formatDate(i.occ.date, 'long').split(' ')[0].slice(0, 3)}</span>
        </div>
        <div class="main">
          <a class="t" href="#/recurrentes/${i.rule.id}">${i.rule.name}</a>
          <span class="s">${acc?.name ?? '?'}${i.status === 'overdue' ? html` · <span class="late">vencido</span>` : ''}${i.status === 'confirmed' ? ' · confirmado' : ''}${i.status === 'skipped' ? ' · omitido' : ''}</span>
        </div>
        <div class="amt">${this.amountCell(i)}</div>
        <div class="acts">
          ${done
            ? html`<button class="icon-btn" title="Deshacer" @click=${() => this.doReopen(i)}>${icon('undo', 18)}</button>`
            : editing
              ? null
              : html`<button class="btn ok" @click=${() => this.startConfirm(i)}>${icon('ok', 16)} <span class="lbl">Confirmar</span></button>
                  <button class="icon-btn" title="Omitir este mes" @click=${() => this.doSkip(i)}>${icon('skip', 18)}</button>`}
        </div>
      </div>
      ${editing ? this.confirmForm(i) : null}
    </div>`;
  }

  private confirmForm(i: AgendaItem) {
    const e = this.editing!;
    const amount = parseMoney(e.amount);
    const differs = amount != null && i.occ.amount != null && amount !== i.occ.amount;
    const canForward = i.rule.adjustment?.kind !== 'linked' && i.rule.adjustment?.kind !== 'deposit';
    return html`<div class="confirm">
      <div class="form-grid">
        <div class="field"><label>Importe real</label><input inputmode="decimal" .value=${e.amount} @input=${(ev: Event) => (this.editing = { ...e, amount: (ev.target as HTMLInputElement).value })} /></div>
        <div class="field"><label>Fecha</label><input type="date" .value=${e.date} @change=${(ev: Event) => (this.editing = { ...e, date: (ev.target as HTMLInputElement).value })} /></div>
        <div class="field"><label>Cuenta</label>
          <select @change=${(ev: Event) => (this.editing = { ...e, accountId: (ev.target as HTMLSelectElement).value })}>
            ${this.accounts.filter((a) => !a.archived || a.id === e.accountId).map((a) => html`<option value=${a.id} ?selected=${a.id === e.accountId}>${a.name}</option>`)}
          </select>
        </div>
      </div>
      ${differs && canForward
        ? html`<label class="chk"><input type="checkbox" .checked=${e.applyForward} @change=${(ev: Event) => (this.editing = { ...e, applyForward: (ev.target as HTMLInputElement).checked })} />
            Usar este importe para los próximos meses${i.rule.adjustment?.kind === 'index' || i.rule.adjustment?.kind === 'percent' ? ' (y como base de los próximos ajustes)' : ''}</label>`
        : null}
      ${i.rule.adjustment?.kind === 'deposit' ? html`<p class="muted small">Al confirmar, el depósito vigente pasa a ser el alquiler de este mes.</p>` : null}
      ${e.error ? html`<p class="error">${e.error}</p>` : null}
      <div class="row">
        <button class="btn primary" @click=${() => this.doConfirm(i)}>Confirmar y registrar</button>
        <button class="btn" @click=${() => (this.editing = null)}>Cancelar</button>
      </div>
    </div>`;
  }

  render() {
    const items = this.items;
    if (!items) return html`<div class="page"></div>`;
    const t = today();
    const overdue = items.filter((i) => i.status === 'overdue');
    const future = items.filter((i) => i.occ.date >= t && (this.showDone || (i.status !== 'confirmed' && i.status !== 'skipped')));
    const pastDone = this.showDone ? items.filter((i) => i.occ.date < t && i.status !== 'overdue') : [];
    const in30 = items.filter((i) => i.occ.date >= t && i.occ.date <= addDays(t, 30) && (i.status === 'pending'));
    const sum = (type: 'income' | 'expense') => in30.filter((i) => i.rule.type === type).reduce((a, i) => a + (i.occ.amount ?? 0), 0 as Cents);
    const byMonth = new Map<string, AgendaItem[]>();
    for (const i of [...pastDone, ...future]) {
      const k = monthKey(i.occ.date);
      if (!byMonth.has(k)) byMonth.set(k, []);
      byMonth.get(k)!.push(i);
    }

    return html`<div class="page">
      <div class="page-header">
        <div><h1>Agenda</h1><p class="sub">Ingresos y vencimientos previstos por tus reglas recurrentes</p></div>
        <div class="row">
          <a class="btn" href="#/recurrentes">${icon('repeat', 17)} Recurrentes</a>
          <a class="btn primary" href="#/recurrentes/nueva">${icon('plus', 17)} Nueva regla</a>
        </div>
      </div>

      ${items.length === 0 && overdue.length === 0
        ? html`<div class="card empty">Todavía no hay reglas recurrentes.<br />Creá tus sueldos, alquiler, servicios e impuestos, o importá una plantilla.<br /><br />
            <a class="btn primary" href="#/recurrentes/nueva">Crear regla</a> <a class="btn" href="#/recurrentes?importar=1">Importar plantilla</a></div>`
        : html`
          <div class="summary">
            <div class="card sum-card"><span class="muted small">Ingresos próximos 30 días</span><strong class="pos">${money(sum('income'))}</strong></div>
            <div class="card sum-card"><span class="muted small">Egresos próximos 30 días</span><strong>${money(sum('expense'))}</strong></div>
          </div>

          ${overdue.length
            ? html`<section class="card group late-group">
                <div class="card-head"><h2>${icon('alert', 18)} Vencidos sin confirmar</h2><span class="hint">${overdue.length}</span></div>
                ${overdue.map((i) => this.row(i))}
              </section>`
            : null}

          ${[...byMonth.entries()].map(
            ([m, list]) => html`<section class="card group">
              <div class="card-head"><h2>${formatMonth(m).replace(/^./, (c) => c.toUpperCase())}</h2>
                <span class="hint">${money(list.filter((i) => i.rule.type === 'income').reduce((a, i) => a + (i.occ.amount ?? 0), 0))} / ${money(-list.filter((i) => i.rule.type === 'expense').reduce((a, i) => a + (i.occ.amount ?? 0), 0))}</span>
              </div>
              ${list.map((i) => this.row(i))}
            </section>`,
          )}

          <div class="row more">
            <button class="btn" @click=${() => { this.months += 3; this.load(); }}>Ver 3 meses más</button>
            <label class="chk"><input type="checkbox" .checked=${this.showDone} @change=${(e: Event) => (this.showDone = (e.target as HTMLInputElement).checked)} /> Mostrar confirmados y omitidos</label>
          </div>`}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .summary { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
      .sum-card { display: flex; flex-direction: column; gap: 2px; padding: 12px 14px; }
      .sum-card strong { font-size: 19px; }
      .group { margin-bottom: 14px; padding: 14px 16px 6px; }
      .group h2 { display: flex; align-items: center; gap: 8px; }
      .late-group { border-left: 4px solid var(--c-warning); }
      .late-group h2 { color: var(--c-warning); }
      .item { border-bottom: 1px solid var(--border); }
      .item:last-child { border-bottom: none; }
      .r1 { display: flex; align-items: center; gap: 12px; padding: 10px 0; }
      .when { width: 40px; display: flex; flex-direction: column; align-items: center; line-height: 1.1; flex: none; }
      .when .d { font-size: 18px; font-weight: 700; }
      .when .m { font-size: 11px; color: var(--text-3); text-transform: uppercase; }
      .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
      .main .t { font-weight: 600; color: var(--text); text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .main .s { font-size: 13px; color: var(--text-3); }
      .late { color: var(--c-warning); font-weight: 600; }
      .amt { text-align: right; font-weight: 600; white-space: nowrap; display: flex; flex-direction: column; align-items: flex-end; }
      .est { font-size: 11px; font-weight: 500; color: var(--c-info); }
      .acts { display: flex; align-items: center; gap: 2px; flex: none; }
      .btn.ok { padding: 6px 11px; font-size: 13px; color: var(--c-primary); border-color: color-mix(in srgb, var(--c-primary) 40%, var(--border)); }
      .confirmed .t, .skipped .t { color: var(--text-3); }
      .skipped .amt { text-decoration: line-through; opacity: 0.6; }
      .confirm { background: var(--surface-2); border-radius: var(--radius-sm); padding: 14px; margin: 0 0 12px; display: flex; flex-direction: column; gap: 12px; }
      .chk { display: flex; align-items: center; gap: 8px; font-size: 14px; cursor: pointer; }
      .chk input { width: 17px; height: 17px; min-height: 0; margin: 0; accent-color: var(--c-primary); flex: none; }
      .more { justify-content: space-between; margin-top: 4px; }
      @media (max-width: 640px) {
        .btn.ok .lbl { display: none; }
        .btn.ok { padding: 7px 9px; }
        .r1 { gap: 8px; }
        .main .t { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.3; }
        .group { padding: 10px 12px 4px; }
        .sum-card strong { font-size: 16px; }
      }
    `,
  ];
}
customElements.define('fp-agenda', FpAgenda);
