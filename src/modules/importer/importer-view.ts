import { LitElement, html, css, nothing } from 'lit';
import { on, toast } from '../../core/events';
import { formatDate, formatDateTime, monthKey, today } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { confirmDialog } from '../../ui/dialog';
import type { StatementTotals } from '../../core/pdftext';
import { parseAmount, parseDate, autoMap, extractRows, normalizeDesc, headerSignature, closingBalance, cellText, type Table, type ColumnMapping, type ParsedRow } from '../../core/importing';
import { listAccounts } from '../accounts/service';
import type { Account } from '../accounts/model';
import { categoriesRepo, categoryMap, fullName } from '../categories/service';
import type { Category } from '../categories/model';
import { accountBalances } from '../transactions/service';
import { readTable, ReadError } from './reader';
import { prepareReview, commitImport, undoBatch, applyToSimilar, findProfile, saveProfile, batchesRepo, matchBankBalance, balanceAt, type ReviewRow, type ImportBatch, type RowStatus, type ExtraInApp } from './service';
import { cardsRepo } from '../cards/service';
import { accountsRepo } from '../accounts/service';

type Step = 'file' | 'map' | 'review';
const STATUS: Record<RowStatus, { label: string; cls: string; help: string }> = {
  new: { label: 'Nuevo', cls: 'success', help: 'No está en la app.' },
  duplicate: { label: 'Ya importado', cls: '', help: 'Ya lo importaste antes: se omite.' },
  possible: { label: 'Posible duplicado', cls: 'warning', help: 'Hay un movimiento con el mismo importe en ±3 días (cargado a mano o por una regla). Se omite salvo que lo marques.' },
  before_opening: { label: 'Anterior al saldo inicial', cls: 'info', help: 'Ya está incluido en el saldo inicial de la cuenta. Si lo importás, el saldo inicial se corre para que el saldo de hoy no cambie.' },
  future: { label: 'Fecha futura', cls: 'warning', help: 'Tiene fecha posterior a hoy.' },
  no_usd: { label: 'En dólares', cls: 'info', help: 'Para importar consumos en dólares, activá "Tiene consumos en dólares" en la tarjeta (Tarjetas → editar).' },
};
type Filter = 'all' | 'include' | 'nocat' | 'excluded';

export class FpImporter extends LitElement {
  static properties = {
    step: { state: true }, accounts: { state: true }, cats: { state: true }, accountId: { state: true }, fileName: { state: true },
    table: { state: true }, mapping: { state: true }, rows: { state: true }, review: { state: true }, busy: { state: true },
    err: { state: true }, batches: { state: true }, filter: { state: true }, profileName: { state: true }, remember: { state: true }, appBalance: { state: true }, extra: { state: true }, usdAccount: { state: true }, totals: { state: true }, usdBalance: { state: true }, progress: { state: true }, fromImage: { state: true }, bankAt: { state: true }, adjust: { state: true },
  };
  declare step: Step;
  declare accounts: Account[];
  declare cats: Category[];
  declare accountId: string;
  declare fileName: string;
  declare table: Table | null;
  declare mapping: ColumnMapping | null;
  declare rows: ParsedRow[];
  declare review: ReviewRow[];
  declare busy: boolean;
  declare err: string | null;
  declare batches: ImportBatch[];
  declare filter: Filter;
  declare profileName: string | null;
  declare remember: boolean;
  declare appBalance: number | null;
  declare extra: ExtraInApp[];
  declare usdAccount: Account | null;
  declare totals: StatementTotals | null;
  declare progress: number | null;
  declare fromImage: boolean;
  /** Saldo de la app en la fecha del saldo del banco (antes de importar) y si se puede igualar. */
  declare bankAt: { balance: number; canMatch: boolean; opening: string } | null;
  declare adjust: boolean;
  declare usdBalance: number | null;
  private touched = new Set<string>();
  private catNames = new Map<string, string>();
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.step = 'file';
    this.accounts = [];
    this.cats = [];
    this.accountId = new URLSearchParams(location.hash.split('?')[1] ?? '').get('cuenta') ?? '';
    this.fileName = '';
    this.table = null;
    this.mapping = null;
    this.rows = [];
    this.review = [];
    this.busy = false;
    this.err = null;
    this.batches = [];
    this.filter = 'all';
    this.profileName = null;
    this.remember = true;
    this.appBalance = null;
    this.extra = [];
    this.usdAccount = null;
    this.totals = null;
    this.progress = null;
    this.fromImage = false;
    this.bankAt = null;
    this.adjust = true;
    this.usdBalance = null;
  }
  connectedCallback() {
    super.connectedCallback();
    this.load();
    this.unsubs = [on('data:replaced', () => this.load())];
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubs.forEach((u) => u());
  }
  private async load() {
    this.accounts = (await listAccounts()).filter((a) => a.kind === 'liquid' || a.kind === 'liability');
    this.cats = (await categoriesRepo.list()).filter((c) => !c.archived);
    const byId = await categoryMap();
    this.catNames = new Map(this.cats.map((c) => [c.id, fullName(c, byId)]));
    this.batches = (await batchesRepo.list()).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
    if (!this.accountId && this.accounts.length) this.accountId = this.accounts[0].id;
  }
  private get account() {
    return this.accounts.find((a) => a.id === this.accountId);
  }

  /* ───────── Paso 1: archivo ───────── */
  private async onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    this.busy = true;
    this.err = null;
    try {
      this.progress = null;
      const { table: t, totals, image } = await readTable(f, (pct) => (this.progress = pct));
      this.totals = totals ?? null;
      this.fromImage = !!image;
      this.fileName = f.name;
      this.table = t;
      let m = autoMap(t);
      const prof = await findProfile(headerSignature(t, m.headerRow));
      this.profileName = null;
      if (!prof && this.account?.kind === 'liability') m.invert = true; // resúmenes de tarjeta: compras en positivo
      // El formato recordado se usa solo si con él se leen movimientos (otro archivo puede tener el mismo encabezado en otra fila).
      const pm = prof ? { ...prof.mapping, usdAmount: prof.mapping.usdAmount ?? -1 } : null;
      if (prof && pm && extractRows(t, pm).rows.length >= extractRows(t, m).rows.length) {
        m = pm;
        this.profileName = prof.name;
        if (this.accounts.some((a) => a.id === prof.accountId)) this.accountId = prof.accountId;
      }
      this.setMapping(m);
      // Captura con solo el saldo (sin movimientos): directo a actualizar el saldo.
      if (!this.rows.length && this.totals?.pesos) return void (await this.toReview());
      this.step = 'map';
    } catch (er) {
      this.err = er instanceof ReadError ? er.message : `No se pudo leer el archivo: ${er instanceof Error ? er.message : er}`;
    } finally {
      this.busy = false;
    }
  }
  private setMapping(m: ColumnMapping) {
    this.mapping = m;
    this.rows = this.table ? extractRows(this.table, m).rows : [];
  }
  private setCol(k: keyof ColumnMapping, v: number | string | boolean) {
    const m = { ...this.mapping!, [k]: v } as ColumnMapping;
    if (k === 'amount' && (v as number) >= 0) { m.debit = -1; m.credit = -1; }
    if ((k === 'debit' || k === 'credit') && (v as number) >= 0) m.amount = -1;
    this.setMapping(m);
  }

  /* ───────── Paso 2 → 3 ───────── */
  private async toReview() {
    const acc = this.account;
    if (!acc || (!this.rows.length && !this.totals?.pesos)) return;
    this.busy = true;
    const card = acc.kind === 'liability' ? (await cardsRepo.list()).find((c) => c.accountId === acc.id) : undefined;
    const ua = card?.usdAccountId ? await accountsRepo.get(card.usdAccountId) : undefined;
    this.usdAccount = ua && !ua.archived && !ua.deletedAt ? ua : null;
    const { rows: review, extra } = await prepareReview(acc, this.rows, this.usdAccount);
    this.extra = extra;
    // "TRANSFERENCIA A MERCADO PAGO" → transferencia a tu cuenta Mercado Pago
    const others = this.accounts.filter((a) => a.id !== acc.id && a.currency === acc.currency).map((a) => ({ a, n: normalizeDesc(a.name) })).filter((x) => x.n.length >= 3);
    for (const r of review) {
      const d = normalizeDesc(r.description);
      // Resumen de tarjeta: "SU PAGO EN PESOS" es el pago desde tu banco, no un ingreso.
      if (acc.kind === 'liability' && r.amount > 0 && /\b(SU PAGO|PAGO EN PESOS|PAGO EN DOLARES|PAGO TARJETA|PAGO DE TARJETA)\b/.test(d)) {
        const from = card?.paymentAccountId && card.paymentAccountId !== r.accountId ? card.paymentAccountId : null;
        if (from) Object.assign(r, { type: 'transfer', toAccountId: from, categoryId: null, suggested: 'palabra clave' });
        continue;
      }
      if (!/\bTRANSF/.test(d)) continue;
      const hit = others.find((x) => new RegExp(`\\b${x.n}\\b`).test(d));
      if (hit) Object.assign(r, { type: 'transfer', toAccountId: hit.a.id, categoryId: null, suggested: 'palabra clave' });
    }
    this.review = review;
    this.appBalance = (await accountBalances([acc])).get(acc.id) ?? null;
    this.usdBalance = this.usdAccount ? (await accountBalances([this.usdAccount])).get(this.usdAccount.id) ?? null : null;
    const bb = this.bankBalance();
    this.bankAt = bb && acc.kind !== 'liability' ? await balanceAt(acc.id, bb.date) : null;
    this.adjust = true;
    this.touched.clear();
    this.filter = 'all';
    this.step = 'review';
    this.busy = false;
  }

  /** Diferencia entre el banco y la app en la fecha del saldo del banco, después de importar lo marcado. */
  private bankDiff(acc: Account): number | null {
    const bb = this.bankBalance();
    if (!bb || !this.bankAt) return null;
    const add = this.review.filter((r) => r.include && r.status !== 'before_opening' && r.accountId === acc.id && r.date <= bb.date).reduce((a, r) => a + r.amount, 0);
    return bb.balance - (this.bankAt.balance + add);
  }

  /** Saldo que informa el banco: columna Saldo del extracto, o "Saldo final / disponible" del PDF o la captura. */
  private bankBalance(): { date: string; balance: number } | null {
    const cb = closingBalance(this.rows);
    if (cb) return cb;
    const p = this.totals?.pesos ? parseAmount(this.totals.pesos, ',') : null;
    if (p == null) return null;
    const last = this.rows.reduce((a, r) => (r.date > a ? r.date : a), '');
    return { date: this.fromImage || !last ? today() : last, balance: p };
  }

  /** Fechas de cierre y vencimiento leídas del resumen (para guardarlas en la tarjeta). */
  private statementDates(): Array<{ period: string; closing: string; due: string }> {
    const d = this.totals?.dates;
    if (!d) return [];
    const p = (x?: string) => (x ? parseDate(x, 'dmy') : null);
    const out: Array<{ period: string; closing: string; due: string }> = [];
    const c = p(d.closing), du = p(d.due), nc = p(d.nextClosing), nd = p(d.nextDue);
    if (c && du && du > c) out.push({ period: monthKey(c), closing: c, due: du });
    if (nc && nd && nd > nc && (!c || nc > c)) out.push({ period: monthKey(nc), closing: nc, due: nd });
    return out;
  }
  private async saveStatementDates(acc: Account): Promise<number> {
    const dates = this.statementDates();
    if (!dates.length) return 0;
    const card = (await cardsRepo.list()).find((c) => c.accountId === acc.id || c.usdAccountId === acc.id);
    if (!card) return 0;
    const ov = { ...(card.statementOverrides ?? {}) };
    for (const x of dates) ov[x.period] = { closing: x.closing, due: x.due };
    await cardsRepo.update(card.id, { statementOverrides: ov });
    return dates.length;
  }

  private async doImport() {
    const acc = this.account!;
    const old = this.review.filter((r) => r.include && r.status === 'before_opening').length;
    if (old && !(await confirmDialog({ title: 'Movimientos anteriores al saldo inicial', message: `Vas a importar ${old} movimientos anteriores al ${formatDate(acc.openingDate)}. El saldo inicial de ${acc.name} se va a correr para que el saldo de hoy no cambie. Se puede deshacer.`, confirmLabel: 'Importar' }))) return;
    this.busy = true;
    try {
      const other = (kind: 'expense' | 'income') => this.cats.find((c) => c.kind === kind && c.name === (kind === 'expense' ? 'Otros gastos' : 'Otros ingresos'))?.id ?? this.cats.find((c) => c.kind === kind)!.id;
      const toImport = this.review.filter((r) => r.include).length;
      const res = toImport ? await commitImport(acc, this.fileName, this.review, { expense: other('expense'), income: other('income') }) : { created: 0 };
      const bb = this.bankBalance();
      let adjusted: number | null = null;
      if (bb && this.bankAt && acc.kind !== 'liability' && this.adjust && this.bankDiff(acc) !== 0) {
        try {
          adjusted = await matchBankBalance(acc.id, bb.date, bb.balance);
        } catch (e) {
          toast(e instanceof Error ? e.message : String(e), 'warning');
        }
      }
      if (!toImport) {
        toast(adjusted != null ? `Saldo de ${acc.name} actualizado: ${money(bb!.balance, acc.currency)} al ${formatDate(bb!.date)}` : 'No había nada para importar', adjusted != null ? 'success' : 'info');
        this.reset();
        await this.load();
        return;
      }
      if (adjusted) toast(`Saldo de ${acc.name} igualado al del banco (ajuste ${money(adjusted, acc.currency, { signed: true })})`, 'success');
      if (toImport && !this.fromImage && this.remember && this.table && this.mapping) await saveProfile(headerSignature(this.table, this.mapping.headerRow), acc.id, this.mapping, `${acc.name} (${this.fileName.split('.').pop()?.toUpperCase()})`);
      const nd = acc.kind === 'liability' ? await this.saveStatementDates(acc) : 0;
      toast(`${res.created} movimientos importados en ${acc.name}${nd ? '. Fechas de cierre y vencimiento guardadas en la tarjeta' : ''}`, 'success');
      const nocat = this.review.filter((r) => r.include && (r.type === 'expense' || r.type === 'income') && !r.categoryId).length;
      this.reset();
      await this.load();
      if (nocat >= 3 && (await confirmDialog({ title: `${nocat} quedaron en "Otros"`, message: 'Podés pasarlos a su categoría agrupados por comercio y crear reglas para que el próximo extracto llegue ordenado.', confirmLabel: 'Ordenar ahora', cancelLabel: 'Después' })))
        location.hash = '#/ordenar';
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'danger');
    } finally {
      this.busy = false;
    }
  }
  private reset() {
    this.step = 'file';
    this.table = null;
    this.mapping = null;
    this.rows = [];
    this.review = [];
  }
  private async undo(b: ImportBatch) {
    const acc = this.accounts.find((a) => a.id === b.accountId);
    if (!(await confirmDialog({ title: 'Deshacer importación', message: `Se eliminan los ${b.count} movimientos importados de "${b.fileName}"${acc ? ` en ${acc.name}` : ''}. Quedan en el historial.`, confirmLabel: 'Deshacer', danger: true }))) return;
    const n = await undoBatch(b);
    toast(`${n} movimientos eliminados`, 'success');
    await this.load();
  }

  /* ───────── Render ───────── */
  render() {
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Importar extracto</h1><p class="sub">Movimientos del banco, la billetera o la tarjeta desde un PDF, Excel, CSV o una foto</p></div>
        ${this.step !== 'file' ? html`<button class="btn" @click=${this.reset}>${icon('x', 17)} Cancelar</button>` : nothing}
      </div>
      <ol class="steps">
        ${(['file', 'map', 'review'] as Step[]).map((s, i) => html`<li class=${this.step === s ? 'on' : (['file', 'map', 'review'].indexOf(this.step) > i ? 'done' : '')}><span>${i + 1}</span>${['Archivo', 'Columnas', 'Revisión'][i]}</li>`)}
      </ol>
      ${this.step === 'file' ? this.renderFile() : this.step === 'map' ? this.renderMap() : this.renderReview()}
    </div>`;
  }

  private renderFile() {
    return html`<div class="grid">
      <section class="card span-12">
        <div class="form-grid">
          <div class="field">
            <label for="acc">Cuenta</label>
            <select id="acc" @change=${(e: Event) => (this.accountId = (e.target as HTMLSelectElement).value)}>
              ${this.accounts.map((a) => html`<option value=${a.id} ?selected=${a.id === this.accountId}>${a.name} (${a.currency})</option>`)}
            </select>
            <span class="help">La cuenta a la que pertenece el extracto.</span>
          </div>
        </div>
        <label class="drop ${this.busy ? 'busy' : ''}">
          ${icon('upload', 28)}
          <strong>${this.busy ? (this.progress != null ? `Leyendo la imagen… ${this.progress}%` : 'Leyendo…') : 'Elegí el extracto, el resumen o una foto'}</strong>
          <span class="muted small">PDF del banco, Excel, CSV, o una foto o captura de pantalla de los movimientos o del saldo (por ejemplo de la app del banco). La primera vez que leés una foto se descarga el lector (unos 6 MB).</span>
          <input type="file" accept=".csv,.txt,.xlsx,.xls,.pdf,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,image/*" hidden ?disabled=${this.busy} @change=${this.onFile} />
        </label>
        ${this.err ? html`<p class="error">${this.err}</p>` : nothing}
        <p class="small muted">El archivo se lee en tu dispositivo: no se sube a ningún lado. La primera vez te pido que confirmes las columnas; después la app recuerda el formato de cada banco.</p>
      </section>
      <section class="card span-12">
        <div class="card-head"><h2>Importaciones anteriores</h2></div>
        ${this.batches.length
          ? this.batches.map((b) => html`<div class="list-row nolink">
              <div class="grow"><strong>${b.fileName}</strong><div class="small muted">${this.accounts.find((a) => a.id === b.accountId)?.name ?? 'Cuenta'} · ${b.count} movimientos · ${formatDate(b.from)} a ${formatDate(b.to)} · ${formatDateTime(b.importedAt)}</div></div>
              ${b.undone ? html`<span class="badge">Deshecha</span>` : html`<button class="btn" @click=${() => this.undo(b)}>${icon('undo', 16)} Deshacer</button>`}
            </div>`)
          : html`<p class="empty">Todavía no importaste ningún archivo.</p>`}
      </section>
    </div>`;
  }

  private colSelect(label: string, k: keyof ColumnMapping, width: number, optional = true) {
    const v = this.mapping![k] as number;
    const head = this.mapping!.headerRow >= 0 ? this.table![this.mapping!.headerRow] ?? [] : [];
    return html`<div class="field">
      <label>${label}</label>
      <select @change=${(e: Event) => this.setCol(k, Number((e.target as HTMLSelectElement).value))}>
        ${optional ? html`<option value="-1" ?selected=${v < 0}>— ninguna —</option>` : nothing}
        ${Array.from({ length: width }, (_, i) => html`<option value=${i} ?selected=${v === i}>${String.fromCharCode(65 + i)}${cellText(head[i] ?? null) ? ` · ${cellText(head[i] ?? null)}` : ''}</option>`)}
      </select>
    </div>`;
  }

  private renderMap() {
    const m = this.mapping!;
    const t = this.table!;
    const width = Math.max(0, ...t.slice(0, 60).map((r) => r.length));
    const start = Math.max(0, m.headerRow);
    const preview = t.slice(start, start + 9);
    const acc = this.account;
    const sum = this.rows.filter((r) => r.currency !== 'USD').reduce((a, r) => a + r.amount, 0);
    const ok = m.date >= 0 && (m.amount >= 0 || m.debit >= 0 || m.credit >= 0 || m.usdAmount >= 0) && this.rows.length > 0;
    return html`<div class="grid">
      <section class="card span-12">
        <div class="card-head"><h2>${this.fileName}</h2>${this.profileName ? html`<span class="badge success">Formato reconocido: ${this.profileName}</span>` : html`<span class="badge info">Columnas detectadas automáticamente</span>`}</div>
        <div class="prev"><table>
          <tr><th></th>${Array.from({ length: width }, (_, i) => html`<th class=${[m.date, m.description, m.amount, m.debit, m.credit, m.balance].includes(i) ? 'used' : ''}>${String.fromCharCode(65 + i)}</th>`)}</tr>
          ${preview.map((r, i) => html`<tr class=${start + i === m.headerRow ? 'hdr' : ''}><td class="ln">${start + i + 1}</td>${Array.from({ length: width }, (_, c) => html`<td>${cellText(r[c] ?? null)}</td>`)}</tr>`)}
        </table></div>
        <div class="form-grid map">
          <div class="field"><label>Cuenta</label>
            <select @change=${(e: Event) => (this.accountId = (e.target as HTMLSelectElement).value)}>${this.accounts.map((a) => html`<option value=${a.id} ?selected=${a.id === this.accountId}>${a.name}</option>`)}</select></div>
          <div class="field"><label>Fila de encabezado</label>
            <select @change=${(e: Event) => this.setCol('headerRow', Number((e.target as HTMLSelectElement).value))}>
              <option value="-1" ?selected=${m.headerRow < 0}>Sin encabezado</option>
              ${t.slice(0, 30).map((r, i) => html`<option value=${i} ?selected=${m.headerRow === i}>Fila ${i + 1}: ${r.map((c) => cellText(c)).filter(Boolean).join(' · ').slice(0, 50)}</option>`)}
            </select></div>
          ${this.colSelect('Fecha', 'date', width, false)}
          ${this.colSelect('Descripción', 'description', width)}
          ${this.colSelect('Importe (con signo)', 'amount', width)}
          ${this.colSelect('Débito', 'debit', width)}
          ${this.colSelect('Crédito', 'credit', width)}
          ${this.colSelect('Importe en dólares', 'usdAmount', width)}
          ${this.colSelect('Saldo', 'balance', width)}
          ${this.colSelect('Comprobante / referencia', 'reference', width)}
          <div class="field"><label>Formato de fecha</label>
            <select @change=${(e: Event) => this.setCol('dateFormat', (e.target as HTMLSelectElement).value)}>
              <option value="dmy" ?selected=${m.dateFormat === 'dmy'}>Día/Mes/Año</option>
              <option value="mdy" ?selected=${m.dateFormat === 'mdy'}>Mes/Día/Año</option>
              <option value="ymd" ?selected=${m.dateFormat === 'ymd'}>Año-Mes-Día</option>
            </select></div>
          <div class="field"><label>Decimales</label>
            <select @change=${(e: Event) => this.setCol('decimal', (e.target as HTMLSelectElement).value)}>
              <option value="," ?selected=${m.decimal === ','}>1.234,56 (coma)</option>
              <option value="." ?selected=${m.decimal === '.'}>1,234.56 (punto)</option>
            </select></div>
          <label class="chk field"><input type="checkbox" .checked=${m.invert} @change=${(e: Event) => this.setCol('invert', (e.target as HTMLInputElement).checked)} /> Invertir signo <span class="help">Para resúmenes de tarjeta, donde las compras vienen en positivo.</span></label>
        </div>
      </section>
      <section class="card span-12">
        <div class="card-head"><h2>Así se va a leer</h2><span class="hint">${this.rows.length} movimientos${acc ? html` · neto <b class=${sum < 0 ? 'neg' : 'pos'}>${money(sum, acc.currency, { signed: true })}</b>` : nothing}</span></div>
        ${this.rows.length
          ? html`${this.rows.slice(0, 6).map((r) => html`<div class="list-row nolink"><span class="dt">${formatDate(r.date)}</span><span class="grow">${r.description || html`<i class="muted">sin descripción</i>`}</span><span class="num ${r.amount < 0 ? 'neg' : 'pos'}">${money(r.amount, r.currency === 'USD' ? 'USD' : acc?.currency ?? 'ARS', { signed: true })}</span></div>`)}
            ${this.rows.length > 6 ? html`<p class="small muted">… y ${this.rows.length - 6} más.</p>` : nothing}`
          : html`<p class="error">Con estas columnas no se leyó ningún movimiento. Revisá la fila de encabezado, la fecha y el importe.</p>`}
        <p class="small muted">Las filas sin fecha o sin importe (títulos, totales, saldos iniciales) se ignoran. Revisá que los gastos salgan en negativo.</p>
        <div class="row end"><button class="btn primary" ?disabled=${!ok || this.busy} @click=${this.toReview}>Continuar ${icon('chevronRight', 17)}</button></div>
      </section>
    </div>`;
  }

  private renderReview() {
    const acc = this.account!;
    const rows = this.review;
    const count = (s: RowStatus) => rows.filter((r) => r.status === s).length;
    const inc = rows.filter((r) => r.include);
    const nocat = inc.filter((r) => r.type !== 'transfer' && !r.categoryId).length;
    const shown = rows.filter((r) => (this.filter === 'all' ? true : this.filter === 'include' ? r.include : this.filter === 'excluded' ? !r.include : r.include && r.type !== 'transfer' && !r.categoryId));
    const inst = rows.filter((r) => r.installment).length;
    return html`<div class="grid">
      <section class="card span-12">
        <div class="chips">
          <span class="badge success">${count('new')} nuevos</span>
          ${count('duplicate') ? html`<span class="badge">${count('duplicate')} ya importados</span>` : nothing}
          ${count('possible') ? html`<span class="badge warning">${count('possible')} posibles duplicados</span>` : nothing}
          ${count('before_opening') ? html`<span class="badge info">${count('before_opening')} anteriores al saldo inicial</span>` : nothing}
          ${count('future') ? html`<span class="badge warning">${count('future')} con fecha futura</span>` : nothing}
          ${count('no_usd') ? html`<span class="badge info">${count('no_usd')} en dólares sin importar</span>` : nothing}
          ${inst ? html`<span class="badge">${inst} cuotas</span>` : nothing}
          ${this.extra.length ? html`<span class="badge warning">${this.extra.length} en la app y no en el archivo</span>` : nothing}
        </div>
        ${count('before_opening')
          ? html`<p class="small note">${icon('info', 15)} <span>${count('before_opening')} movimientos son anteriores al saldo inicial de ${acc.name} (${formatDate(acc.openingDate)}), así que ya están contados en ese saldo y quedan afuera.
              Si querés tener el historial (para ver en qué gastaste), incluilos: la app corre el saldo inicial y el saldo de hoy no cambia.
              <button class="link" @click=${() => this.includeOld(true)}>Incluirlos</button> · <button class="link" @click=${() => this.includeOld(false)}>Dejarlos afuera</button></span></p>`
          : nothing}
        ${this.renderTotals(acc, inc)}
        ${this.renderBankBalance(acc)}
        <div class="seg">${([['all', 'Todos'], ['include', 'A importar'], ['nocat', `Sin categoría (${nocat})`], ['excluded', 'Omitidos']] as Array<[Filter, string]>).map(([f, l]) => html`<button class=${this.filter === f ? 'on' : ''} @click=${() => (this.filter = f)}>${l}</button>`)}</div>
      </section>
      <section class="card span-12 rows">
        ${shown.length ? shown.map((r) => this.renderRow(r, acc)) : html`<p class="empty">Nada para mostrar con este filtro.</p>`}
      </section>
      ${this.extra.length
        ? html`<section class="card span-12">
            <div class="card-head"><h2>En la app pero no en el archivo</h2><span class="hint">${this.extra.length}</span></div>
            <p class="small muted">Movimientos de ${acc.name} entre la primera y la última fecha del archivo que el banco no informa. Puede ser algo cargado dos veces, con otra fecha o importe, o que todavía no impactó. Revisalos.</p>
            ${this.extra.map((x) => html`<a class="list-row" href="#/movimientos/${x.txId}/editar"><span class="dt">${formatDate(x.date)}</span><span class="grow">${x.description}</span><span class="num ${x.amount < 0 ? 'neg' : 'pos'}">${money(x.amount, x.currency, { signed: true })}</span></a>`)}
          </section>`
        : nothing}
      <section class="card span-12 foot">
        ${this.fromImage ? nothing : html`<label class="chk"><input type="checkbox" .checked=${this.remember} @change=${(e: Event) => (this.remember = (e.target as HTMLInputElement).checked)} /> Recordar este formato para ${acc.name}</label>`}
        ${nocat ? html`<span class="small muted">${nocat} sin categoría van a "Otros gastos" / "Otros ingresos".</span>` : nothing}
        <span class="spacer"></span>
        <button class="btn" @click=${() => (this.step = 'map')}>${icon('chevronLeft', 17)} Columnas</button>
        ${inc.length
          ? html`<button class="btn primary" ?disabled=${this.busy} @click=${this.doImport}>${icon('download', 17)} Importar ${inc.length}${this.adjust && this.bankDiff(acc) && this.bankAt?.canMatch ? ' y actualizar saldo' : ''}</button>`
          : html`<button class="btn primary" ?disabled=${this.busy || !this.bankDiff(acc) || !this.bankAt?.canMatch || !this.adjust} @click=${this.doImport}>${icon('ok', 17)} Actualizar el saldo</button>`}
      </section>
    </div>`;
  }

  private renderRow(r: ReviewRow, acc: Account) {
    const st = STATUS[r.status];
    const kind = r.amount < 0 ? 'expense' : 'income';
    const others = this.accounts.filter((a) => a.id !== acc.id && a.currency === acc.currency);
    const upd = (patch: Partial<ReviewRow>) => {
      Object.assign(r, patch);
      this.review = [...this.review];
    };
    return html`<div class="rv ${r.include ? '' : 'off'}">
      <input type="checkbox" class="inc" aria-label="Importar" .checked=${r.include} @change=${(e: Event) => upd({ include: (e.target as HTMLInputElement).checked })} />
      <div class="main">
        <div class="l1"><span class="dt">${formatDate(r.date)}</span><span class="ds">${r.description || html`<i class="muted">sin descripción</i>`}</span><span class="num ${r.amount < 0 ? 'neg' : 'pos'}">${money(r.amount, r.currency === 'USD' ? 'USD' : acc.currency, { signed: true })}</span></div>
        <div class="l2">
          ${r.status !== 'new' ? html`<span class="badge ${st.cls}" title=${st.help}>${st.label}</span>` : nothing}
          ${r.installment ? html`<span class="badge" title="Si la compra en cuotas no está cargada, conviene cargarla en la tarjeta (Compra en cuotas) en lugar de importar cada cuota.">Cuota ${r.installment.n}/${r.installment.of}</span>` : nothing}
          ${r.accountId !== acc.id ? html`<span class="small muted">→ ${this.usdAccount?.name ?? 'dólares'}</span>` : nothing}
          ${r.match ? html`<span class="small muted">${r.status === 'duplicate' ? '' : 'parecido a: '}${r.match}</span>` : nothing}
          <select class="sm" aria-label="Tipo" @change=${(e: Event) => upd({ type: (e.target as HTMLSelectElement).value as ReviewRow['type'], toAccountId: null })}>
            <option value=${kind} ?selected=${r.type !== 'transfer'}>${kind === 'expense' ? 'Gasto' : 'Ingreso'}</option>
            <option value="transfer" ?selected=${r.type === 'transfer'} ?disabled=${!others.length}>Transferencia ${r.amount < 0 ? 'a' : 'desde'}…</option>
          </select>
          ${r.type === 'transfer'
            ? html`<select class="sm" aria-label="Cuenta" @change=${(e: Event) => upd({ toAccountId: (e.target as HTMLSelectElement).value || null })}>
                <option value="">Elegí la cuenta</option>
                ${others.map((a) => html`<option value=${a.id} ?selected=${r.toAccountId === a.id}>${a.name}</option>`)}
              </select>${r.suggested && r.toAccountId ? html`<span class="sug">✦ sugerida</span>` : nothing}`
            : html`<select class="sm cat ${r.categoryId ? '' : 'missing'}" aria-label="Categoría" @change=${(e: Event) => this.onCat(r, (e.target as HTMLSelectElement).value)}>
                <option value="">Sin categoría</option>
                ${this.cats.filter((c) => c.kind === kind).map((c) => html`<option value=${c.id} ?selected=${r.categoryId === c.id}>${this.catNames.get(c.id)}</option>`)}
              </select>
              ${r.suggested ? html`<span class="sug" title="Sugerida por ${r.suggested}">✦ sugerida</span>` : nothing}`}
        </div>
      </div>
    </div>`;
  }

  /** Resumen PDF: saldo que informa el banco contra la deuda que queda en la app después de importar. */
  private renderBankBalance(acc: Account) {
    const bb = this.bankBalance();
    if (!bb || !this.bankAt || acc.kind === 'liability') return nothing;
    const diff = this.bankDiff(acc)!;
    const after = bb.balance - diff;
    return html`<div class="small bal">
      <div>Saldo según el banco al ${formatDate(bb.date)}: <b>${money(bb.balance, acc.currency)}</b> · en la app${this.review.some((r) => r.include) ? ' después de importar' : ''}: <b>${money(after, acc.currency)}</b>
        ${diff === 0 ? html`<span class="pos">coinciden ✓</span>` : html`<span class="neg">diferencia ${money(diff, acc.currency, { signed: true })}</span>`}</div>
      ${diff !== 0
        ? this.bankAt.canMatch
          ? html`<label class="chk"><input type="checkbox" .checked=${this.adjust} @change=${(e: Event) => (this.adjust = (e.target as HTMLInputElement).checked)} />
              Igualar el saldo de ${acc.name} al del banco${bb.date < this.bankAt.opening ? ` (pasa a ser el saldo inicial, al ${formatDate(bb.date)})` : ''}</label>`
          : html`<span class="muted">El saldo del banco es anterior al saldo inicial de ${acc.name} (${formatDate(this.bankAt.opening)}) y la cuenta ya tiene movimientos: para igualarlo, cargá un extracto más reciente.</span>`
        : nothing}
      ${this.fromImage ? html`<span class="muted">${icon('info', 13)} Leído de una imagen: revisá importes y fechas antes de confirmar.</span>` : nothing}
    </div>`;
  }

  private renderTotals(acc: Account, inc: ReviewRow[]) {
    const t = this.totals;
    if (!t || !this.mapping || acc.kind !== 'liability') return nothing;
    const after = (accountId: string, now: number | null) => (now == null ? null : now - inc.filter((r) => r.accountId === accountId && r.status !== 'before_opening').reduce((a, r) => a + r.amount, 0));
    const line = (label: string, bankTxt: string | null, mine: number | null, cur: 'ARS' | 'USD') => {
      const bank = bankTxt ? parseAmount(bankTxt, this.mapping!.decimal) : null;
      if (bank == null || mine == null) return nothing;
      const diff = mine - bank;
      return html`<div>${label}: banco <b>${money(bank, cur)}</b> · app después de importar <b>${money(mine, cur)}</b>
        ${diff === 0 ? html`<span class="pos">coinciden ✓</span>` : html`<span class="neg">diferencia ${money(diff, cur, { signed: true })}</span>`}</div>`;
    };
    return html`<div class="small bal">
      <b>Saldo del resumen</b>
      ${line('Pesos', t.pesos, after(acc.id, this.appBalance), 'ARS')}
      ${this.usdAccount ? line('Dólares', t.usd, after(this.usdAccount.id, this.usdBalance), 'USD') : nothing}
      ${this.statementDates().length ? html`<div>Fechas del resumen: ${this.statementDates().map((x) => `cierre ${formatDate(x.closing)}, vence ${formatDate(x.due)}`).join(' · próximo: ')} <button class="link-btn" @click=${async () => { const n = await this.saveStatementDates(acc); toast(n ? 'Fechas guardadas en la tarjeta: la Agenda y el flujo de fondos ya las usan' : 'No encontré la tarjeta de esta cuenta', n ? 'success' : 'warning'); }}>Guardar fechas en la tarjeta</button> <span class="muted">(también se guardan al importar)</span></div>` : nothing}
      <span class="muted">Si hay diferencia, puede faltar la deuda que ya tenías antes (cargala como saldo inicial de la tarjeta), un pago o una cuota.</span>
    </div>`;
  }

  private includeOld(v: boolean) {
    for (const r of this.review) if (r.status === 'before_opening') r.include = v;
    this.review = [...this.review];
  }

  private onCat(r: ReviewRow, id: string) {
    r.categoryId = id || null;
    r.suggested = null;
    this.touched.add(r.fp);
    if (id) {
      const n = applyToSimilar(this.review, r, id, this.touched);
      if (n) toast(`También se aplicó a ${n} movimientos parecidos`, 'info');
    }
    this.review = [...this.review];
  }

  static styles = [
    sharedStyles,
    css`
      .link-btn { background: none; border: 0; padding: 0; font: inherit; color: var(--c-primary); font-weight: 600; cursor: pointer; text-decoration: underline; }
      .steps { list-style: none; display: flex; gap: 8px; padding: 0; margin: -4px 0 16px; flex-wrap: wrap; }
      .steps li { display: flex; align-items: center; gap: 7px; font-size: 13px; color: var(--text-3); font-weight: 600; }
      .steps li span { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: var(--surface-2); font-size: 12px; }
      .steps li.on { color: var(--text); }
      .steps li.on span { background: var(--c-primary); color: var(--c-on-primary); }
      .steps li.done span { background: var(--c-success-soft); color: var(--c-success); }
      .steps li:not(:last-child)::after { content: ''; width: 24px; height: 1px; background: var(--border); margin-left: 4px; }
      .drop { margin: 16px 0 10px; border: 2px dashed var(--border); border-radius: 14px; padding: 28px 16px; display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; cursor: pointer; color: var(--text-2); }
      .drop:hover { border-color: var(--c-primary); background: var(--c-primary-soft); }
      .drop.busy { opacity: 0.6; pointer-events: none; }
      .nolink { cursor: default; }
      .grow { flex: 1; min-width: 0; }
      .prev { overflow: auto; max-height: 300px; border: 1px solid var(--border); border-radius: 10px; margin-bottom: 14px; }
      .prev table { border-collapse: collapse; font-size: 12px; width: 100%; }
      .prev th, .prev td { border-bottom: 1px solid var(--border); padding: 5px 8px; text-align: left; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
      .prev th { position: sticky; top: 0; background: var(--surface-2); color: var(--text-3); }
      .prev th.used { color: var(--c-primary); }
      .prev tr.hdr td { font-weight: 700; background: var(--c-primary-soft); }
      .prev .ln { color: var(--text-3); }
      .map { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); }
      .chk { display: flex; flex-direction: row; align-items: center; gap: 8px; font-size: 14px; flex-wrap: wrap; }
      .chk input { width: auto; min-height: 0; }
      .row.end { justify-content: flex-end; margin-top: 12px; }
      .dt { font-size: 13px; color: var(--text-2); width: 84px; flex: none; font-variant-numeric: tabular-nums; }
      .hint { font-size: 12px; color: var(--text-3); }
      .seg { max-width: 100%; overflow-x: auto; }
      .seg button { white-space: nowrap; }
      .chips { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
      .note { display: flex; gap: 8px; align-items: flex-start; background: var(--c-info-soft); border-radius: 10px; padding: 9px 12px; margin: 0 0 10px; }
      .note svg { flex: none; color: var(--c-info); margin-top: 2px; }
      button.link { border: 0; background: none; padding: 0; font: inherit; color: var(--c-primary); font-weight: 600; cursor: pointer; }
      .bal { background: var(--surface-2); border-radius: 10px; padding: 9px 12px; margin: 0 0 12px; }
      .rows { padding: 6px 14px; }
      .rv { display: flex; gap: 12px; padding: 11px 0; border-bottom: 1px solid var(--border); align-items: flex-start; }
      .rv:last-child { border-bottom: 0; }
      .rv.off .main { opacity: 0.5; }
      .rv .inc { width: 18px; height: 18px; min-height: 0; margin-top: 2px; flex: none; }
      .main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }
      .l1 { display: flex; gap: 10px; align-items: baseline; }
      .ds { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .l1 .num { font-weight: 600; white-space: nowrap; }
      .l2 { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      select.sm { width: auto; min-height: 32px; padding: 4px 8px; font-size: 13px; max-width: 260px; }
      select.missing { border-color: var(--c-warning); }
      .sug { font-size: 12px; color: var(--c-info); }
      .foot { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; position: sticky; bottom: 8px; z-index: 2; }
      .spacer { flex: 1; }
      @media (max-width: 720px) {
        .l1 { flex-wrap: wrap; }
        .ds { white-space: normal; flex-basis: 100%; order: 3; }
        .l1 .num { margin-left: auto; }
        .foot { bottom: 76px; }
        select.sm { max-width: 100%; }
      }
    `,
  ];
}
customElements.define('fp-importer', FpImporter);
