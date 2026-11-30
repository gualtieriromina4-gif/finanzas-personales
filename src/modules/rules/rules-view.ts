import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { formatDate, formatMonth, monthKey, today } from '../../core/dates';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import { describeDay, describeFrequency, nextAdjustment, amountFor, type Occurrence } from '../../core/schedule';
import { listAccounts } from '../accounts/service';
import { categoryMap, fullName } from '../categories/service';
import type { Category } from '../categories/model';
import type { Account } from '../accounts/model';
import { listRules, nextOccurrences, scheduleContext } from './service';
import { parsePack, resolvePack, importPack, type ResolvedPack } from './pack';
import { toSpec, type Rule } from './model';

export class FpRules extends LitElement {
  static properties = { rules: { state: true }, pending: { state: true }, importError: { state: true } };
  declare rules: Rule[] | null;
  declare pending: ResolvedPack | null;
  declare importError: string;
  private next = new Map<string, Occurrence>();
  private current = new Map<string, number | null>();
  private accounts = new Map<string, Account>();
  private cats = new Map<string, Category>();
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.rules = null;
    this.pending = null;
    this.importError = '';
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
    const [rules, next, accs, cats, ctx] = await Promise.all([listRules(), nextOccurrences(), listAccounts({ includeArchived: true }), categoryMap(), scheduleContext()]);
    this.next = next;
    this.accounts = new Map(accs.map((a) => [a.id, a]));
    this.cats = cats;
    const m = monthKey(today());
    this.current = new Map(rules.map((r) => [r.id, amountFor(toSpec(r), m, ctx).amount]));
    this.rules = rules;
  }

  private async onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.importError = '';
    try {
      const pack = parsePack(JSON.parse(await file.text()));
      this.pending = await resolvePack(pack);
    } catch (err) {
      this.importError = err instanceof Error ? err.message : 'No se pudo leer el archivo.';
    }
  }

  private async doImport() {
    const n = await importPack(this.pending!);
    this.pending = null;
    toast(`${n} reglas importadas`, 'success');
  }

  private adjLabel(r: Rule): string {
    const a = r.adjustment;
    if (!a) return '';
    const nx = nextAdjustment(a, monthKey(today()));
    switch (a.kind) {
      case 'percent':
        return `+${a.percent}% cada ${a.everyMonths} meses${nx ? ` · próximo ${formatMonth(nx)}` : ''}`;
      case 'index':
        return `${a.index} cada ${a.everyMonths} meses${nx ? ` · próximo ${formatMonth(nx)}` : ''}`;
      case 'linked':
        return `${Math.round(a.ratio * 100)}% de "${this.rules?.find((x) => x.id === a.ruleId)?.name ?? '?'}"`;
      case 'deposit':
        return `Diferencia con "${this.rules?.find((x) => x.id === a.ruleId)?.name ?? '?'}"${a.currentDeposit == null ? ' · falta el depósito actual' : ''}`;
    }
  }

  private renderImport() {
    const p = this.pending!;
    return html`<section class="card stack imp">
      <h2>Importar plantilla</h2>
      ${p.errors.length
        ? html`<div class="error">${p.errors.map((e) => html`<div>• ${e}</div>`)}</div>
            <p class="muted small">Creá o renombrá esas cuentas/categorías y volvé a importar. Las reglas sin problemas se pueden importar igual.</p>`
        : null}
      ${p.rules.length
        ? html`<table>
            <thead><tr><th>Regla</th><th>Cuenta</th><th>Categoría</th><th style="text-align:right">Importe</th></tr></thead>
            <tbody>${p.rules.map((r) => html`<tr><td>${r.p.name}</td><td>${r.accountName}</td><td>${r.categoryName}</td><td class="num" style="text-align:right">${r.p.amount ? money(r.p.amount) : '—'}</td></tr>`)}</tbody>
          </table>`
        : null}
      <div class="row">
        <button class="btn primary" ?disabled=${!p.rules.length} @click=${this.doImport}>Importar ${p.rules.length} reglas</button>
        <button class="btn" @click=${() => (this.pending = null)}>Cancelar</button>
      </div>
      <p class="muted small">Se suman a las reglas existentes; no se reemplaza nada.</p>
    </section>`;
  }

  private group(title: string, list: Rule[]) {
    if (!list.length) return null;
    return html`<section class="card">
      <div class="card-head"><h2>${title}</h2><span class="hint">${list.length}</span></div>
      ${list.map((r) => {
        const nx = this.next.get(r.id);
        const cur = this.current.get(r.id);
        const acc = this.accounts.get(r.accountId);
        const adj = this.adjLabel(r);
        return html`<a class="list-row" href="#/recurrentes/${r.id}">
          <span class="dot" style="background:${this.cats.get(r.categoryId)?.color ?? 'var(--border)'}"></span>
          <div class="main">
            <span class="t">${r.name} ${!r.active ? html`<span class="badge">Pausada</span>` : null}</span>
            <span class="s">${describeDay(r.dayRule)}, ${describeFrequency(r.frequency)} · ${acc?.name ?? '?'} · ${fullName(this.cats.get(r.categoryId), this.cats)}</span>
            ${adj ? html`<span class="s adj">${adj}</span>` : null}
            ${r.endMonth ? html`<span class="s">Hasta ${formatMonth(r.endMonth)}</span>` : null}
          </div>
          <div class="amt">
            ${cur != null ? money(cur) : nx?.amount != null ? money(nx.amount) : html`<span class="badge warning">Completar</span>`}
            <span class="s">${nx ? `Próximo: ${formatDate(nx.date)}` : 'Sin próximas'}</span>
          </div>
        </a>`;
      })}
    </section>`;
  }

  render() {
    const rules = this.rules;
    if (!rules) return html`<div class="page"></div>`;
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Recurrentes</h1><p class="sub">Sueldos, gastos fijos, impuestos y suscripciones</p></div>
        <div class="row">
          <label class="btn">${icon('upload', 17)} Importar plantilla<input type="file" accept=".json,application/json" hidden @change=${this.onFile} /></label>
          <a class="btn primary" href="#/recurrentes/nueva">${icon('plus', 17)} Nueva regla</a>
        </div>
      </div>
      ${this.importError ? html`<p class="error">${this.importError}</p>` : null}
      ${this.pending ? this.renderImport() : null}
      ${rules.length === 0 && !this.pending
        ? html`<div class="card empty">Todavía no hay reglas. Creá la primera o importá una plantilla.</div>`
        : html`<div class="groups">
            ${this.group('Ingresos', rules.filter((r) => r.type === 'income'))}
            ${this.group('Gastos', rules.filter((r) => r.type === 'expense'))}
          </div>`}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .groups { display: grid; gap: 16px; }
      .list-row { align-items: flex-start; }
      .list-row .dot { margin-top: 7px; }
      .main .s { white-space: normal; }
      .adj { color: var(--c-info) !important; }
      .amt { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
      .amt .s { font-size: 12px; color: var(--text-3); font-weight: 400; }
      .imp { margin-bottom: 16px; border-color: var(--c-primary); }
      .imp .error div { margin-bottom: 2px; }
    `,
  ];
}
customElements.define('fp-rules', FpRules);
