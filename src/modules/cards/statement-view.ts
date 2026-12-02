import { LitElement, html, css, nothing } from 'lit';
import { toast } from '../../core/events';
import { formatDate, today } from '../../core/dates';
import { formatMoney, parseMoney } from '../../core/money';
import { parseCardStatement, type CardStatement } from '../../core/cardstatement';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { listAccounts } from '../accounts/service';
import type { Account } from '../accounts/model';
import { pdfItems, ReadError } from '../importer/reader';
import { NETWORKS, type CardNetwork } from './model';
import { listCards, type CardWithAccount } from './service';
import { matchCard, guessPaymentAccount, applyStatement } from './statement';

interface Form {
  cardId: string;
  name: string;
  bank: string;
  network: CardNetwork;
  last4: string;
  limit: string;
  paymentAccountId: string;
  paid: boolean;
  saveDoc: boolean;
  inst: Set<number>;
}

export class FpCardStatement extends LitElement {
  static properties = { st: { state: true }, f: { state: true }, busy: { state: true }, err: { state: true }, fileName: { state: true } };
  declare st: CardStatement | null;
  declare f: Form | null;
  declare busy: boolean;
  declare err: string;
  declare fileName: string;
  private cards: CardWithAccount[] = [];
  private accounts: Account[] = [];
  private file: File | null = null;

  constructor() {
    super();
    this.st = null;
    this.f = null;
    this.busy = false;
    this.err = '';
    this.fileName = '';
  }
  async connectedCallback() {
    super.connectedCallback();
    this.cards = await listCards();
    this.accounts = (await listAccounts()).filter((a) => a.kind === 'liquid' && a.currency === 'ARS');
    this.requestUpdate();
  }

  private async onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.err = '';
    this.busy = true;
    try {
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new ReadError('Elegí el resumen en PDF (el que descargás del home banking).');
      const st = parseCardStatement(await pdfItems(await file.arrayBuffer()));
      if (!st.closing && st.balance == null && !st.limit) throw new ReadError('No parece un resumen de tarjeta: no encontré fechas de cierre, saldo ni límite.');
      this.file = file;
      this.fileName = file.name;
      const forced = new URLSearchParams(location.hash.split('?')[1] ?? '').get('tarjeta');
      const match = (forced && this.cards.find((c) => c.card.id === forced)) || matchCard(this.cards, st);
      const network = (st.network ?? match?.card.network ?? 'Visa') as CardNetwork;
      const bank = st.bank ?? match?.card.bank ?? '';
      this.st = st;
      this.f = {
        cardId: match?.card.id ?? '',
        name: match?.account.name ?? `${network} ${bank}`.trim(),
        bank, network,
        last4: st.last4 ?? match?.card.last4 ?? '',
        limit: st.limit != null ? formatMoney(st.limit, 'ARS', { symbol: false }) : match ? formatMoney(match.card.limit, 'ARS', { symbol: false }) : '',
        paymentAccountId: match?.card.paymentAccountId ?? (await guessPaymentAccount(bank)) ?? '',
        paid: !!st.due && st.due < today(),
        saveDoc: true,
        inst: new Set(st.installments.map((_, k) => k)),
      };
    } catch (ex) {
      this.err = ex instanceof ReadError ? ex.message : 'No se pudo leer el PDF.';
      this.st = null;
      this.f = null;
    } finally {
      this.busy = false;
    }
  }

  private set(patch: Partial<Form>) {
    this.f = { ...this.f!, ...patch };
  }

  private async onApply() {
    const f = this.f!, st = this.st!;
    const limit = f.limit ? parseMoney(f.limit) : 0;
    if (limit == null) return void (this.err = 'El límite no es un importe válido.');
    if (!f.cardId && !f.name.trim()) return void (this.err = 'Poné un nombre para la tarjeta.');
    this.busy = true;
    this.err = '';
    try {
      const r = await applyStatement({
        st, cardId: f.cardId || null, name: f.name.trim(), bank: f.bank.trim(), network: f.network, last4: f.last4.trim(), limit,
        paymentAccountId: f.paymentAccountId || null, paid: f.paid,
        installments: st.installments.filter((_, k) => f.inst.has(k)),
        file: f.saveDoc && this.file ? { blob: this.file, name: this.file.name } : null,
      });
      const parts = [r.created ? 'Tarjeta creada' : 'Tarjeta actualizada'];
      if (r.plans) parts.push(`${r.plans} compra${r.plans === 1 ? '' : 's'} en cuotas`);
      if (r.docSaved) parts.push('resumen guardado en Documentos');
      toast(parts.join(' · '), 'success');
      if (r.debtDiff) toast(`La deuda de la app al cierre difiere de la del banco en ${formatMoney(r.debtDiff, 'ARS', { signed: true })}. Importá los movimientos del resumen para conciliar.`, 'warning');
      location.hash = `#/tarjetas/${r.card.id}`;
    } catch (ex) {
      this.err = ex instanceof Error ? ex.message : String(ex);
    } finally {
      this.busy = false;
    }
  }

  render() {
    return html`<div class="page narrow">
      <div class="page-header"><div>
        <a class="crumb" href="#/tarjetas">${icon('chevronLeft', 16)} Tarjetas</a>
        <h1>Cargar desde el resumen</h1>
        <p class="sub">Subí el resumen PDF de la tarjeta y la app completa todo: límite, fechas de cierre y vencimiento, deuda y compras en cuotas.</p>
      </div></div>
      <section class="card pick">
        <label class="btn primary ${this.busy ? 'disabled' : ''}">${icon('upload', 17)} ${this.st ? 'Elegir otro resumen' : 'Elegir resumen PDF'}
          <input type="file" accept="application/pdf,.pdf" hidden ?disabled=${this.busy} @change=${this.onFile} /></label>
        ${this.fileName ? html`<span class="small muted">${this.fileName}</span>` : html`<span class="small muted">Se lee en tu dispositivo, no se sube a ningún lado.</span>`}
        ${this.err ? html`<p class="error">${this.err}</p>` : nothing}
      </section>
      ${this.st && this.f ? this.renderForm() : nothing}
    </div>`;
  }

  private renderForm() {
    const st = this.st!, f = this.f!;
    const m = (c: number | null, cur: 'ARS' | 'USD' = 'ARS') => (c == null ? '—' : formatMoney(c, cur));
    const d = (x: string | null) => (x ? formatDate(x) : '—');
    const existing = this.cards.find((c) => c.card.id === f.cardId);
    return html`
      <section class="card">
        <div class="card-head"><h2>Lo que leí del resumen</h2></div>
        <dl class="facts">
          <div><dt>Cierre</dt><dd>${d(st.closing)}</dd></div>
          <div><dt>Vencimiento</dt><dd>${d(st.due)}</dd></div>
          <div><dt>Próximo cierre</dt><dd>${d(st.nextClosing)}</dd></div>
          <div><dt>Próximo vencimiento</dt><dd>${d(st.nextDue)}</dd></div>
          <div><dt>Saldo a pagar</dt><dd>${m(st.balance)}${st.balanceUsd ? html` + ${m(st.balanceUsd, 'USD')}` : ''}</dd></div>
          <div><dt>Pago mínimo</dt><dd>${m(st.minimumPayment)}</dd></div>
          <div><dt>Movimientos</dt><dd>${st.rows.length}</dd></div>
        </dl>
        ${!st.closing || !st.nextClosing ? html`<p class="small warn">${icon('alert', 14)} No encontré ${!st.closing ? 'las fechas de cierre y vencimiento' : 'el próximo cierre'}: revisalas después en la tarjeta.</p>` : nothing}
      </section>

      <section class="card">
        <div class="card-head"><h2>Tarjeta</h2></div>
        <div class="form-grid">
          <div class="field"><label for="c">Tarjeta en la app</label>
            <select id="c" @change=${(e: Event) => { const id = (e.target as HTMLSelectElement).value; const c = this.cards.find((x) => x.card.id === id); this.set({ cardId: id, name: c?.account.name ?? f.name }); }}>
              <option value="" ?selected=${!f.cardId}>Crear una tarjeta nueva</option>
              ${this.cards.map((c) => html`<option value=${c.card.id} ?selected=${f.cardId === c.card.id}>Actualizar ${c.account.name}</option>`)}
            </select></div>
          ${!f.cardId ? html`<div class="field"><label for="n">Nombre</label><input id="n" .value=${f.name} @input=${(e: Event) => this.set({ name: (e.target as HTMLInputElement).value })} /></div>` : nothing}
          <div class="field"><label for="b">Banco</label><input id="b" .value=${f.bank} @input=${(e: Event) => this.set({ bank: (e.target as HTMLInputElement).value })} /></div>
          <div class="field"><label for="r">Red</label><select id="r" @change=${(e: Event) => this.set({ network: (e.target as HTMLSelectElement).value as CardNetwork })}>${NETWORKS.map((x) => html`<option ?selected=${x === f.network}>${x}</option>`)}</select></div>
          <div class="field"><label for="l4">Últimos 4 dígitos</label><input id="l4" inputmode="numeric" maxlength="4" .value=${f.last4} @input=${(e: Event) => this.set({ last4: (e.target as HTMLInputElement).value })} /></div>
          <div class="field"><label for="lim">Límite de compra ($)</label><input id="lim" inputmode="decimal" .value=${f.limit} @input=${(e: Event) => this.set({ limit: (e.target as HTMLInputElement).value })} /></div>
          <div class="field"><label for="pa">Se paga desde</label><select id="pa" @change=${(e: Event) => this.set({ paymentAccountId: (e.target as HTMLSelectElement).value })}>
            <option value="" ?selected=${!f.paymentAccountId}>A definir</option>
            ${this.accounts.map((a) => html`<option value=${a.id} ?selected=${f.paymentAccountId === a.id}>${a.name}</option>`)}
          </select></div>
        </div>
        <label class="chk"><input type="checkbox" .checked=${f.paid} @change=${(e: Event) => this.set({ paid: (e.target as HTMLInputElement).checked })} />
          <span>Ya pagué este resumen${st.due ? ` (vence el ${formatDate(st.due)})` : ''}</span></label>
        <p class="small muted">${f.paid
          ? 'La deuda de este resumen queda en cero. Lo que compraste después del cierre se suma cuando lo cargues o importes.'
          : html`Se carga como deuda <b>${m(st.balance)}</b>${st.balanceUsd ? html` y <b>${m(st.balanceUsd, 'USD')}</b>` : ''}, a pagar el ${d(st.due)}. Aparece en la Agenda y el flujo de fondos.`}
          ${existing ? ' Si la tarjeta ya tiene movimientos cargados, la deuda no se toca: te aviso si no coincide con la del banco.' : ''}</p>
      </section>

      ${st.installments.length
        ? html`<section class="card">
            <div class="card-head"><h2>Compras en cuotas</h2><span class="hint">${st.installments.length}</span></div>
            <p class="small muted">Se cargan las cuotas que faltan; la de este resumen ya está en el saldo.</p>
            ${st.installments.map((x, k) => html`<label class="inst"><input type="checkbox" .checked=${f.inst.has(k)} ?disabled=${x.currency !== 'ARS'} @change=${(e: Event) => { const s = new Set(f.inst); (e.target as HTMLInputElement).checked ? s.add(k) : s.delete(k); this.set({ inst: s }); }} />
              <span class="grow">${x.description}<br /><span class="small muted">cuota ${x.n} de ${x.of} · faltan ${x.of - x.n} de ${formatMoney(x.amount, x.currency)}${x.currency !== 'ARS' ? ' · en dólares: cargala a mano' : ''}</span></span>
              <span class="num">${formatMoney(x.amount * (x.of - x.n), x.currency)}</span></label>`)}
          </section>`
        : nothing}

      <section class="card foot">
        <label class="chk"><input type="checkbox" .checked=${f.saveDoc} @change=${(e: Event) => this.set({ saveDoc: (e.target as HTMLInputElement).checked })} /> Guardar el PDF en Documentos</label>
        <span class="spacer"></span>
        <a class="btn" href="#/tarjetas">Cancelar</a>
        <button class="btn primary" ?disabled=${this.busy} @click=${this.onApply}>${f.cardId ? 'Actualizar tarjeta' : 'Crear tarjeta'}</button>
      </section>
      ${st.rows.length ? html`<p class="small muted tip">${icon('info', 14)} Para ver en qué gastaste, después podés importar los ${st.rows.length} movimientos de este resumen desde Importar.</p>` : nothing}`;
  }

  static styles = [
    sharedStyles,
    css`
      .narrow { max-width: 860px; }
      .crumb { display: inline-flex; align-items: center; gap: 4px; color: var(--text-3); text-decoration: none; font-size: 13px; margin-bottom: 4px; }
      section.card { margin-bottom: 14px; display: flex; flex-direction: column; gap: 10px; }
      .pick { flex-direction: row !important; align-items: center; flex-wrap: wrap; }
      .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px 16px; margin: 0; }
      .facts dt { font-size: 12px; color: var(--text-3); }
      .facts dd { margin: 0; font-weight: 600; }
      .warn { color: var(--c-warning); display: flex; gap: 6px; align-items: center; margin: 0; }
      .chk, .inst { display: flex; gap: 10px; align-items: center; cursor: pointer; }
      .inst { padding: 8px 0; border-top: 1px solid var(--border); }
      .grow { flex: 1; min-width: 0; }
      input[type='checkbox'] { width: 18px; height: 18px; flex: none; accent-color: var(--c-primary); }
      .foot { flex-direction: row !important; align-items: center; flex-wrap: wrap; }
      .spacer { flex: 1; }
      .tip { display: flex; gap: 6px; align-items: center; }
    `,
  ];
}
customElements.define('fp-card-statement', FpCardStatement);
