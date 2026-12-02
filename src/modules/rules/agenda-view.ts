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
import { collectFlows, flowProvider, type FlowItem } from '../../app/registry';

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
  declare items: FlowItem[] | null;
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
    this.items = await collectFlows(addDays(t, -62), addMonths(t, this.months));
  }

  private startConfirm(i: FlowItem) {
    const liquid = this.accounts.find((a) => a.kind === 'liquid' && !a.archived);
    this.editing = {
      key: i.key,
      amount: i.amount != null ? formatMoney(i.amount, 'ARS', { symbol: false }) : '',
      date: i.date > today() ? today() : i.date,
      accountId: i.accountId ?? liquid?.id ?? '',
      applyForward: i.canForward,
      error: '',
    };
  }

  private async doConfirm(i: FlowItem) {
    const e = this.editing!;
    const amount = parseMoney(e.amount);
    if (amount == null || amount <= 0) {
      this.editing = { ...e, error: 'Importe inválido.' };
      return;
    }
    try {
      await flowProvider(i.providerId)!.confirm(i, { amount, date: e.date, accountId: e.accountId, applyForward: e.applyForward });
    } catch (err) {
      this.editing = { ...e, error: err instanceof LedgerError ? err.message : 'No se pudo confirmar.' };
      if (!(err instanceof LedgerError)) console.error(err);
      return;
    }
    this.editing = null;
    toast(`${i.title}: confirmado y registrado en Movimientos`, 'success');
  }

  private async doSkip(i: FlowItem) {
    await flowProvider(i.providerId)!.skip!(i);
    toast(`${i.title} (${formatDate(i.date)}): omitido`, 'info');
  }

  /** Vencidos con fecha anterior al saldo inicial de su cuenta: ya están en ese saldo. */
  private stale(overdue: FlowItem[]): FlowItem[] {
    return overdue.filter((i) => i.canSkip && i.accountId && i.date < (this.accounts.find((a) => a.id === i.accountId)?.openingDate ?? ''));
  }
  private async skipStale(list: FlowItem[]) {
    for (const i of list) await flowProvider(i.providerId)!.skip!(i);
    toast(`${list.length} vencido${list.length === 1 ? '' : 's'} omitido${list.length === 1 ? '' : 's'}`, 'success');
  }

  private async doReopen(i: FlowItem) {
    await flowProvider(i.providerId)!.reopen!(i);
    toast(i.status === 'confirmed' ? 'Confirmación deshecha: el movimiento se eliminó' : 'Vuelve a estar pendiente', 'info');
  }

  private amountCell(i: FlowItem) {
    const v = i.amount;
    if (v == null) return html`<span class="badge warning">Completar</span>`;
    const m = i.direction === 'in' ? money(v, i.currency, { tone: 'income', signed: true }) : money(-v, i.currency);
    return html`${m}${i.estimated && i.status !== 'confirmed' ? html`<span class="est">estimado</span>` : null}`;
  }

  private row(i: FlowItem) {
    const editing = this.editing?.key === i.key;
    const acc = i.accountId ? this.accounts.find((a) => a.id === i.accountId) : undefined;
    const done = i.status === 'confirmed' || i.status === 'skipped';
    const canReopen = !!flowProvider(i.providerId)?.reopen;
    return html`<div class="item ${i.status}">
      <div class="r1">
        <div class="when">
          <span class="d num">${i.date.slice(8, 10)}</span>
          <span class="m">${formatDate(i.date, 'long').split(' ')[0].slice(0, 3)}</span>
        </div>
        <div class="main">
          <a class="t" href=${i.href ?? '#/agenda'}>${i.title}</a>
          <span class="s">${i.subtitle ? `${i.subtitle} · ` : ''}${acc?.name ?? (i.providerId === 'cards' ? 'Cuenta a definir' : '?')}${i.status === 'overdue' ? html` · <span class="late">vencido</span>` : ''}${i.status === 'confirmed' ? (i.providerId === 'cards' ? ' · pagado' : ' · confirmado') : ''}${i.status === 'skipped' ? ' · omitido' : ''}</span>
        </div>
        <div class="amt">${this.amountCell(i)}</div>
        <div class="acts">
          ${done
            ? canReopen ? html`<button class="icon-btn" title="Deshacer" @click=${() => this.doReopen(i)}>${icon('undo', 18)}</button>` : html`<span class="icon-btn"></span>`
            : editing
              ? null
              : html`<button class="btn ok" @click=${() => this.startConfirm(i)}>${icon('ok', 16)} <span class="lbl">${i.providerId === 'cards' ? 'Pagar' : 'Confirmar'}</span></button>
                  ${i.canSkip ? html`<button class="icon-btn" title="Omitir este mes" @click=${() => this.doSkip(i)}>${icon('skip', 18)}</button>` : html`<span class="icon-btn"></span>`}`}
        </div>
      </div>
      ${editing ? this.confirmForm(i) : null}
    </div>`;
  }

  private confirmForm(i: FlowItem) {
    const e = this.editing!;
    const amount = parseMoney(e.amount);
    const differs = amount != null && i.amount != null && amount !== i.amount;
    const canForward = i.canForward;
    const isCard = i.providerId === 'cards';
    return html`<div class="confirm">
      <div class="form-grid">
        <div class="field"><label>${isCard ? 'Importe pagado' : 'Importe real'}</label><input inputmode="decimal" .value=${e.amount} @input=${(ev: Event) => (this.editing = { ...e, amount: (ev.target as HTMLInputElement).value })} /></div>
        <div class="field"><label>Fecha</label><input type="date" .value=${e.date} @change=${(ev: Event) => (this.editing = { ...e, date: (ev.target as HTMLInputElement).value })} /></div>
        <div class="field"><label>${isCard ? 'Pagar desde' : 'Cuenta'}</label>
          <select @change=${(ev: Event) => (this.editing = { ...e, accountId: (ev.target as HTMLSelectElement).value })}>
            ${this.accounts.filter((a) => (!a.archived || a.id === e.accountId) && (!isCard || a.kind === 'liquid')).map((a) => html`<option value=${a.id} ?selected=${a.id === e.accountId}>${a.name}</option>`)}
          </select>
        </div>
      </div>
      ${differs && canForward
        ? html`<label class="chk"><input type="checkbox" .checked=${e.applyForward} @change=${(ev: Event) => (this.editing = { ...e, applyForward: (ev.target as HTMLInputElement).checked })} />
            Usar este importe para los próximos meses</label>`
        : null}
      ${i.note ? html`<p class="muted small">${i.note}</p>` : null}
      ${isCard ? html`<p class="muted small">Se registra como transferencia a la tarjeta. Si pagás menos del total, el resto queda como deuda en el próximo resumen.</p>` : null}
      ${e.error ? html`<p class="error">${e.error}</p>` : null}
      <div class="row">
        <button class="btn primary" @click=${() => this.doConfirm(i)}>${isCard ? 'Registrar pago' : 'Confirmar y registrar'}</button>
        <button class="btn" @click=${() => (this.editing = null)}>Cancelar</button>
      </div>
    </div>`;
  }

  render() {
    const items = this.items;
    if (!items) return html`<div class="page"></div>`;
    const t = today();
    const overdue = items.filter((i) => i.status === 'overdue');
    const future = items.filter((i) => i.date >= t && (this.showDone || (i.status !== 'confirmed' && i.status !== 'skipped')));
    const pastDone = this.showDone ? items.filter((i) => i.date < t && i.status !== 'overdue') : [];
    const in30 = items.filter((i) => i.date >= t && i.date <= addDays(t, 30) && i.status === 'pending' && i.currency === 'ARS');
    const sum = (dir: 'in' | 'out') => in30.filter((i) => i.direction === dir).reduce((a, i) => a + (i.amount ?? 0), 0 as Cents);
    const byMonth = new Map<string, FlowItem[]>();
    for (const i of [...pastDone, ...future]) {
      const k = monthKey(i.date);
      if (!byMonth.has(k)) byMonth.set(k, []);
      byMonth.get(k)!.push(i);
    }

    return html`<div class="page">
      <div class="page-header">
        <div><h1>Agenda</h1><p class="sub">Ingresos, vencimientos y pagos de tarjeta previstos</p></div>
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
            <div class="card sum-card"><span class="muted small">Ingresos próximos 30 días</span><strong class="pos">${money(sum('in'))}</strong></div>
            <div class="card sum-card"><span class="muted small">Egresos próximos 30 días</span><strong>${money(sum('out'))}</strong></div>
          </div>

          ${overdue.length
            ? html`<section class="card group late-group">
                <div class="card-head"><h2>${icon('alert', 18)} Vencidos sin confirmar</h2><span class="hint">${overdue.length}</span></div>
                ${this.stale(overdue).length
                  ? html`<div class="stale small"><span>${this.stale(overdue).length} son de antes del saldo inicial que cargaste en su cuenta, así que ya están incluidos en ese saldo (o no ocurrieron). No se usan en la proyección.</span>
                      <button class="btn" @click=${() => this.skipStale(this.stale(overdue))}>Omitirlos</button></div>`
                  : null}
                ${overdue.map((i) => this.row(i))}
              </section>`
            : null}

          ${[...byMonth.entries()].map(
            ([m, list]) => html`<section class="card group">
              <div class="card-head"><h2>${formatMonth(m).replace(/^./, (c) => c.toUpperCase())}</h2>
                <span class="hint">${money(list.filter((i) => i.direction === 'in').reduce((a, i) => a + (i.amount ?? 0), 0))} / ${money(-list.filter((i) => i.direction === 'out').reduce((a, i) => a + (i.amount ?? 0), 0))}</span>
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
      .stale { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; background: var(--surface-2); border-radius: 10px; padding: 8px 10px; margin-bottom: 8px; }
      .stale span { flex: 1; min-width: 200px; }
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
