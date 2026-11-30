import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { today, formatDate, addMonths } from '../../core/dates';
import { parseMoney } from '../../core/money';
import { amortization, teaFromTna, type AmortSystem } from '../../core/finance';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { back, money } from '../../ui/format';
import { listAccounts, accountsRepo } from '../accounts/service';
import { ACCOUNT_COLORS, type Account } from '../accounts/model';
import { loansRepo, loanState, createLoan, payInstallment, type LoanRowState } from './service';
import type { Loan } from './model';
import '../documents/attachments';

type LoanWithState = { loan: Loan; account: Account; st: Awaited<ReturnType<typeof loanState>> };

async function loadAll(): Promise<LoanWithState[]> {
  const accounts = new Map((await listAccounts({ includeArchived: true })).map((a) => [a.id, a]));
  const out: LoanWithState[] = [];
  for (const loan of await loansRepo.list()) {
    const account = accounts.get(loan.accountId);
    if (account) out.push({ loan, account, st: await loanState(loan) });
  }
  return out;
}

/* ───────── Lista ───────── */
export class FpLoans extends LitElement {
  static properties = { items: { state: true } };
  declare items: LoanWithState[] | null;
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.items = null;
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
    this.items = await loadAll();
  }
  render() {
    const items = this.items;
    if (!items) return html`<div class="page"></div>`;
    const total = items.reduce((a, i) => a + i.st.balance, 0);
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Préstamos</h1><p class="sub">${items.length ? html`Capital adeudado: <b>${money(total)}</b>` : 'Deudas con cuotas, tasa y cronograma'}</p></div>
        <a class="btn primary" href="#/prestamos/nuevo">${icon('plus', 17)} Nuevo préstamo</a>
      </div>
      ${items.length === 0
        ? html`<div class="card empty">Sin préstamos cargados.</div>`
        : html`<div class="list">${items.map(({ loan, account, st }) => {
            const pct = Math.round(((loan.principal - st.balance) / loan.principal) * 100);
            return html`<a class="card lc" href="#/prestamos/${loan.id}">
              <div class="row between"><strong>${account.name}</strong><span class="muted small">${loan.lender}</span></div>
              <div class="row between"><span class="muted small">Saldo de capital</span><strong class="num">${money(st.balance)}</strong></div>
              <div class="bar"><span style="width:${pct}%"></span></div>
              <div class="row between small muted"><span>${st.paidCount}/${loan.count} cuotas pagas</span><span>TNA ${loan.tna}%${loan.cft ? ` · CFT ${loan.cft}%` : ''}</span></div>
              ${st.next ? html`<div class="small ${st.next.status === 'overdue' ? 'neg' : ''}">Próxima: ${formatDate(st.next.date)} · ${money(st.next.installment + st.next.extra)}${st.next.status === 'overdue' ? ' · vencida' : ''}</div>` : html`<span class="badge success">Cancelado</span>`}
            </a>`;
          })}</div>`}
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .between { justify-content: space-between; }
      .list { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
      .lc { display: flex; flex-direction: column; gap: 10px; text-decoration: none; color: inherit; }
      .lc:hover { border-color: var(--c-primary); }
      .bar { height: 8px; background: var(--surface-2); border-radius: 99px; overflow: hidden; }
      .bar span { display: block; height: 100%; background: var(--c-success); }
    `,
  ];
}
customElements.define('fp-loans', FpLoans);

/* ───────── Alta ───────── */
export class FpLoanForm extends LitElement {
  static properties = { f: { state: true }, error: { state: true }, ready: { state: true } };
  declare error: string;
  declare ready: boolean;
  declare f: { name: string; lender: string; principal: string; tna: string; cft: string; count: number; firstDue: string; system: AmortSystem; extra: string; pay: string; paidBefore: number };
  private liquid: Account[] = [];
  constructor() {
    super();
    this.error = '';
    this.ready = false;
    this.f = { name: '', lender: '', principal: '', tna: '', cft: '', count: 12, firstDue: addMonths(today(), 1), system: 'frances', extra: '0', pay: '', paidBefore: 0 };
  }
  async connectedCallback() {
    super.connectedCallback();
    this.liquid = (await listAccounts()).filter((a) => a.kind === 'liquid' && a.currency === 'ARS');
    this.f = { ...this.f, pay: this.liquid[0]?.id ?? '' };
    this.ready = true;
  }
  private set(p: Partial<FpLoanForm['f']>) {
    this.f = { ...this.f, ...p };
  }
  private async save(e: Event) {
    e.preventDefault();
    const f = this.f;
    const principal = parseMoney(f.principal);
    const extra = parseMoney(f.extra || '0');
    const tna = Number(f.tna.replace(',', '.'));
    if (principal == null || principal <= 0) return void (this.error = 'Capital inválido.');
    if (!(tna >= 0)) return void (this.error = 'TNA inválida.');
    if (extra == null || extra < 0) return void (this.error = 'Gastos por cuota inválidos.');
    if (f.paidBefore >= f.count) return void (this.error = 'Las cuotas pagadas no pueden ser todas.');
    const l = await createLoan({
      name: f.name.trim() || `Préstamo ${f.lender}`.trim(), color: ACCOUNT_COLORS[3], lender: f.lender.trim(), principal, tna, cft: f.cft.trim() ? Number(f.cft.replace(',', '.')) : null,
      count: f.count, firstDue: f.firstDue, system: f.system, extraPerInstallment: extra, paymentAccountId: f.pay || null, paidBefore: f.paidBefore, notes: '',
    });
    toast('Préstamo registrado: sus cuotas ya están en la Agenda', 'success');
    location.replace(`#/prestamos/${l.id}`);
  }
  render() {
    if (!this.ready) return html`<div class="page"></div>`;
    const f = this.f;
    const v = (e: Event) => (e.target as HTMLInputElement).value;
    const principal = parseMoney(f.principal) ?? 0;
    const tna = Number(f.tna.replace(',', '.')) || 0;
    const rows = principal ? amortization({ principal, tna, count: f.count, firstDue: f.firstDue, system: f.system, extraPerInstallment: parseMoney(f.extra || '0') ?? 0 }) : [];
    const totalInterest = rows.reduce((a, r) => a + r.interest + r.extra, 0);
    return html`<div class="page narrow">
      <div class="page-header"><h1>Nuevo préstamo</h1></div>
      <form class="card stack" @submit=${this.save}>
        <div class="form-grid">
          <div class="field"><label>Entidad</label><input .value=${f.lender} placeholder="Ej: Banco Nación" @input=${(e: Event) => this.set({ lender: v(e) })} /></div>
          <div class="field"><label>Nombre</label><input .value=${f.name} placeholder="Ej: Préstamo personal BNA" @input=${(e: Event) => this.set({ name: v(e) })} /></div>
          <div class="field"><label>Capital original ($)</label><input inputmode="decimal" .value=${f.principal} @input=${(e: Event) => this.set({ principal: v(e) })} /></div>
          <div class="field"><label>TNA (%)</label><input inputmode="decimal" .value=${f.tna} @input=${(e: Event) => this.set({ tna: v(e) })} /></div>
          <div class="field"><label>CFT (%) (opcional)</label><input inputmode="decimal" .value=${f.cft} @input=${(e: Event) => this.set({ cft: v(e) })} /><span class="help">Costo financiero total, figura en el contrato.</span></div>
          <div class="field"><label>Cantidad de cuotas</label><input type="number" min="1" max="360" .value=${String(f.count)} @input=${(e: Event) => this.set({ count: Math.max(1, Number(v(e)) || 1) })} /></div>
          <div class="field"><label>Vencimiento de la 1ª cuota</label><input type="date" .value=${f.firstDue} @change=${(e: Event) => this.set({ firstDue: v(e) })} /></div>
          <div class="field"><label>Sistema</label><select @change=${(e: Event) => this.set({ system: v(e) as AmortSystem })}><option value="frances" ?selected=${f.system === 'frances'}>Francés (cuota fija)</option><option value="aleman" ?selected=${f.system === 'aleman'}>Alemán (capital fijo)</option></select></div>
          <div class="field"><label>Seguro / gastos por cuota ($)</label><input inputmode="decimal" .value=${f.extra} @input=${(e: Event) => this.set({ extra: v(e) })} /></div>
          <div class="field"><label>Se paga desde</label><select @change=${(e: Event) => this.set({ pay: v(e) })}>${this.liquid.map((a) => html`<option value=${a.id} ?selected=${a.id === f.pay}>${a.name}</option>`)}</select></div>
          <div class="field"><label>Cuotas ya pagadas</label><input type="number" min="0" .value=${String(f.paidBefore)} @input=${(e: Event) => this.set({ paidBefore: Math.max(0, Number(v(e)) || 0) })} /><span class="help">Si ya venías pagando, la deuda arranca desde el saldo que queda.</span></div>
        </div>
        ${rows.length
          ? html`<div class="calc">
              <div><span class="muted small">Cuota${f.system === 'aleman' ? ' inicial' : ''}</span><strong>${money(rows[0].installment + rows[0].extra)}</strong></div>
              <div><span class="muted small">Intereses y gastos totales</span><strong>${money(totalInterest)}</strong></div>
              <div><span class="muted small">Saldo hoy</span><strong>${money(f.paidBefore ? rows[Math.min(f.paidBefore, rows.length) - 1].balanceAfter : principal)}</strong></div>
              <div><span class="muted small">TEA</span><strong>${teaFromTna(tna).toFixed(1)}%</strong></div>
            </div>
            <p class="muted small">Si la cuota del banco no coincide, revisá la TNA o los gastos por cuota (seguro, IVA sobre intereses).</p>`
          : null}
        ${this.error ? html`<p class="error">${this.error}</p>` : null}
        <div class="row"><button class="btn primary" type="submit">Guardar</button><button class="btn" type="button" @click=${() => back('/prestamos')}>Cancelar</button></div>
      </form>
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 860px; }
      .calc { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; background: var(--surface-2); padding: 12px; border-radius: var(--radius-sm); }
      .calc div { display: flex; flex-direction: column; }
    `,
  ];
}
customElements.define('fp-loan-form', FpLoanForm);

/* ───────── Detalle ───────── */
export class FpLoanDetail extends LitElement {
  static properties = { loanId: { type: String }, item: { state: true }, paying: { state: true } };
  declare loanId: string;
  declare item: LoanWithState | null;
  declare paying: { n: number; amount: string; date: string; from: string } | null;
  private liquid: Account[] = [];
  private unsubs: Array<() => void> = [];
  constructor() {
    super();
    this.loanId = '';
    this.item = null;
    this.paying = null;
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
    this.liquid = (await listAccounts()).filter((a) => a.kind === 'liquid' && a.currency === 'ARS');
    this.item = (await loadAll()).find((x) => x.loan.id === this.loanId) ?? null;
  }
  private startPay(r: LoanRowState) {
    this.paying = { n: r.n, amount: String((r.installment + r.extra) / 100).replace('.', ','), date: r.date > today() ? today() : r.date, from: this.item!.loan.paymentAccountId ?? this.liquid[0]?.id ?? '' };
  }
  private async doPay(r: LoanRowState) {
    const p = this.paying!;
    const amount = parseMoney(p.amount);
    if (amount == null || amount <= 0) return toast('Importe inválido', 'warning');
    await payInstallment(this.item!.loan, r, p.from, p.date, amount);
    this.paying = null;
    toast(`Cuota ${r.n} registrada`, 'success');
  }
  private async archive() {
    await accountsRepo.update(this.item!.account.id, { archived: !this.item!.account.archived });
    toast(this.item!.account.archived ? 'Préstamo reactivado' : 'Préstamo archivado', 'success');
  }
  render() {
    const it = this.item;
    if (!it) return html`<div class="page"></div>`;
    const { loan, account, st } = it;
    const interestLeft = st.rows.filter((r) => r.status === 'pending' || r.status === 'overdue').reduce((a, r) => a + r.interest + r.extra, 0);
    return html`<div class="page">
      <div class="page-header">
        <div><a class="crumb" href="#/prestamos">${icon('chevronLeft', 16)} Préstamos</a><h1>${account.name}</h1>
          <p class="sub">${loan.lender} · ${loan.system === 'frances' ? 'Francés' : 'Alemán'} · TNA ${loan.tna}%${loan.cft ? ` · CFT ${loan.cft}%` : ''}</p></div>
        <button class="btn" @click=${this.archive}>${icon('archive', 17)} ${account.archived ? 'Reactivar' : 'Archivar'}</button>
      </div>
      <div class="kpis">
        <div class="card k"><span class="muted small">Saldo de capital</span><strong>${money(st.balance)}</strong></div>
        <div class="card k"><span class="muted small">Cuotas pagas</span><strong>${st.paidCount} / ${loan.count}</strong></div>
        <div class="card k"><span class="muted small">Intereses y gastos por pagar</span><strong>${money(interestLeft)}</strong><span class="muted small">lo que ahorrarías cancelando hoy (sin penalidad)</span></div>
      </div>
      <section class="card">
        <div class="card-head"><h2>Cronograma</h2></div>
        <div class="table-wrap"><table>
          <thead><tr><th>N°</th><th>Vence</th><th class="r">Cuota</th><th class="r d">Capital</th><th class="r d">Interés</th><th class="r d">Saldo</th><th></th></tr></thead>
          <tbody>${st.rows.map((r) => html`<tr class=${r.status}>
              <td>${r.n}</td><td class="num">${formatDate(r.date)}</td>
              <td class="r num">${money(r.installment + r.extra)}</td><td class="r num d">${money(r.principal)}</td><td class="r num d">${money(r.interest + r.extra)}</td><td class="r num d">${money(r.balanceAfter)}</td>
              <td class="r">${r.status === 'paid' || r.status === 'paid_before'
                ? html`<span class="badge success">Paga</span>`
                : this.paying?.n === r.n
                  ? null
                  : html`<button class="btn sm ${r.status === 'overdue' ? 'danger' : ''}" @click=${() => this.startPay(r)}>${r.status === 'overdue' ? 'Vencida · pagar' : 'Pagar'}</button>`}</td>
            </tr>
            ${this.paying?.n === r.n
              ? html`<tr><td colspan="7"><div class="payf">
                  <div class="field"><label>Importe pagado</label><input inputmode="decimal" .value=${this.paying.amount} @input=${(e: Event) => (this.paying = { ...this.paying!, amount: (e.target as HTMLInputElement).value })} /></div>
                  <div class="field"><label>Fecha</label><input type="date" .value=${this.paying.date} @change=${(e: Event) => (this.paying = { ...this.paying!, date: (e.target as HTMLInputElement).value })} /></div>
                  <div class="field"><label>Desde</label><select @change=${(e: Event) => (this.paying = { ...this.paying!, from: (e.target as HTMLSelectElement).value })}>${this.liquid.map((a) => html`<option value=${a.id} ?selected=${a.id === this.paying!.from}>${a.name}</option>`)}</select></div>
                  <div class="row"><button class="btn primary" @click=${() => this.doPay(r)}>Registrar</button><button class="btn" @click=${() => (this.paying = null)}>Cancelar</button></div>
                </div></td></tr>`
              : null}`)}</tbody>
        </table></div>
      </section>
      <section class="card" style="margin-top:16px"><fp-attachments .link=${`loan:${this.loanId}`}></fp-attachments></section>
    </div>`;
  }
  static styles = [
    sharedStyles,
    css`
      .crumb { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; color: var(--text-3); text-decoration: none; margin-bottom: 6px; }
      .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 16px; }
      .k { display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; }
      .k strong { font-size: 20px; }
      .table-wrap { overflow-x: auto; }
      th.r, td.r { text-align: right; }
      td { white-space: nowrap; vertical-align: middle; }
      tr.paid td, tr.paid_before td { color: var(--text-3); }
      tr.overdue td { color: var(--c-danger); }
      .btn.sm { padding: 5px 10px; font-size: 13px; }
      .payf { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; background: var(--surface-2); padding: 12px; border-radius: var(--radius-sm); white-space: normal; }
      @media (max-width: 640px) { .kpis { grid-template-columns: 1fr 1fr; } .kpis .k:last-child { grid-column: span 2; } .d { display: none; } }
    `,
  ];
}
customElements.define('fp-loan-detail', FpLoanDetail);
