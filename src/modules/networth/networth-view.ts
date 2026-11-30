import { LitElement, html, css } from 'lit';
import { on, toast } from '../../core/events';
import { today, formatDate, formatMonth } from '../../core/dates';
import { parseMoney, formatMoney } from '../../core/money';
import { instrument } from '../../core/instruments';
import { sharedStyles } from '../../ui/shared-styles';
import { icon } from '../../ui/icons';
import { money } from '../../ui/format';
import '../../ui/line-chart';
import { KIND_LABEL, SUBTYPES, type AccountKind } from '../accounts/model';
import { netWorth, snapshots, ensureSnapshots, type NetWorth, type NetWorthItem, type Snapshot } from './service';
import { addValuation } from '../investments/service';

export class FpNetWorth extends LitElement {
  static properties = { nw: { state: true }, hist: { state: true }, editing: { state: true } };
  declare nw: NetWorth | null;
  declare hist: Snapshot[];
  declare editing: { id: string; date: string; value: string } | null;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.nw = null;
    this.hist = [];
    this.editing = null;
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
    if (first) await ensureSnapshots();
    [this.nw, this.hist] = await Promise.all([netWorth(), snapshots()]);
  }

  private async saveValuation() {
    const e = this.editing!;
    const v = parseMoney(e.value);
    if (v == null || v < 0) return toast('Valor inválido', 'warning');
    await addValuation(e.id, e.date || today(), v);
    this.editing = null;
    toast('Valor actualizado', 'success');
  }

  private row(i: NetWorthItem) {
    const a = i.account;
    const ins = a.instrument;
    const editable = a.kind === 'investment' || a.kind === 'asset';
    const gain = i.valuation ? i.value - i.ledger : 0;
    const sub = [
      ins ? instrument(ins.class)?.label : SUBTYPES[a.subtype].label,
      ins?.tna ? `TNA ${ins.tna}%` : '',
      ins?.maturityDate ? `vence ${formatDate(ins.maturityDate)}` : '',
      i.valuation ? `valuado ${formatDate(i.valuation.date)}` : editable && a.kind === 'asset' ? 'sin valuación' : '',
      a.currency !== 'ARS' ? a.currency : '',
    ].filter(Boolean).join(' · ');
    const editing = this.editing?.id === a.id;
    return html`<div class="it">
      <a class="list-row" href="#/cuentas/${a.id}">
        <span class="dot" style="background:${a.color}"></span>
        <div class="main"><span class="t">${a.name}</span><span class="s">${sub}</span></div>
        <div class="amt">
          ${money(i.value, a.currency)}
          ${i.accrued ? html`<span class="s">+${money(i.accrued)} devengado</span>` : null}
          ${gain ? html`<span class="s ${gain > 0 ? 'pos' : 'neg'}">${money(gain, a.currency, { signed: true })} vs. aportado</span>` : null}
        </div>
      </a>
      ${editable && !editing ? html`<button class="linkbtn" @click=${() => (this.editing = { id: a.id, date: today(), value: formatMoney(i.value, a.currency, { symbol: false }) })}>Actualizar valor</button>` : null}
      ${editing
        ? html`<div class="val-form">
            <div class="field"><label>Fecha</label><input type="date" .value=${this.editing!.date} @change=${(e: Event) => (this.editing = { ...this.editing!, date: (e.target as HTMLInputElement).value })} /></div>
            <div class="field"><label>Valor actual (${a.currency})</label><input inputmode="decimal" .value=${this.editing!.value} @input=${(e: Event) => (this.editing = { ...this.editing!, value: (e.target as HTMLInputElement).value })} /></div>
            <div class="row"><button class="btn primary" @click=${this.saveValuation}>Guardar</button><button class="btn" @click=${() => (this.editing = null)}>Cancelar</button></div>
          </div>`
        : null}
    </div>`;
  }

  render() {
    const nw = this.nw;
    if (!nw) return html`<div class="page"></div>`;
    const prev = this.hist.at(-1);
    const delta = prev ? nw.net - prev.net : null;
    const pts = [...this.hist.map((s) => ({ x: `${s.month}-01`, y: s.net })), { x: today(), y: nw.net }];
    const kinds: AccountKind[] = ['liquid', 'investment', 'asset', 'liability'];
    return html`<div class="page">
      <div class="page-header">
        <div><h1>Patrimonio</h1><p class="sub">Activos − pasivos al ${formatDate(today())}</p></div>
        <div class="row">
          <a class="btn" href="#/prestamos/nuevo">${icon('bank', 17)} Préstamo</a>
          <a class="btn" href="#/cuentas/nueva">${icon('plus', 17)} Bien</a>
          <a class="btn primary" href="#/inversiones/nueva">${icon('trend', 17)} Nueva inversión</a>
        </div>
      </div>

      <div class="kpis">
        <div class="card k main"><span class="muted small">Patrimonio neto</span><strong class=${nw.net < 0 ? 'neg' : ''}>${money(nw.net)}</strong>
          ${delta != null ? html`<span class="small ${delta >= 0 ? 'pos' : 'neg'}">${money(delta, 'ARS', { signed: true })} vs. cierre de ${formatMonth(prev!.month)}</span>` : html`<span class="muted small">El primer cierre mensual se guarda al terminar el mes</span>`}</div>
        <div class="card k"><span class="muted small">Activos</span><strong>${money(nw.assets)}</strong></div>
        <div class="card k"><span class="muted small">Pasivos</span><strong>${money(nw.liabilities)}</strong>${nw.pendingInstallments ? html`<span class="muted small">incluye ${money(nw.pendingInstallments)} en cuotas a vencer</span>` : null}</div>
      </div>
      ${nw.missingRate ? html`<p class="warn small">${icon('alert', 16)} Hay valores en dólares sin cotización: no se suman. <a href="#/cotizaciones">Cargar cotización</a></p>` : nw.usdRate ? html`<p class="muted small">Dólares a ${money(nw.usdRate)}.</p>` : null}

      <section class="card">
        <div class="card-head"><h2>Evolución</h2><span class="hint">Cierres mensuales${this.hist.length ? ` desde ${formatMonth(this.hist[0].month)}` : ''}</span></div>
        ${pts.length >= 2 ? html`<fp-line-chart .points=${pts} .height=${220}></fp-line-chart>` : html`<p class="empty">Todavía no hay cierres mensuales. Se guarda uno automáticamente al terminar cada mes.</p>`}
      </section>

      <div class="groups">
        ${kinds.map((k) => {
          const all = nw.items.filter((i) => i.account.kind === k && !i.account.archived);
          const items = all.filter((i) => i.value !== 0);
          const zero = all.length - items.length;
          if (!items.length && !zero && !(k === 'liability' && nw.pendingInstallments)) return null;
          return html`<section class="card">
            <div class="card-head"><h2>${KIND_LABEL[k]}</h2><strong class="num">${money(k === 'liability' ? nw.liabilities : nw.totals[k])}</strong></div>
            ${items.map((i) => this.row(i))}
            ${k === 'liability' && nw.pendingInstallments
              ? html`<a class="list-row" href="#/tarjetas"><span class="dot" style="background:var(--c-info)"></span><div class="main"><span class="t">Cuotas de tarjeta a vencer</span><span class="s">Pasivo comprometido</span></div><span class="amt">${money(nw.pendingInstallments)}</span></a>`
              : null}
            ${zero ? html`<a class="zero muted small" href="#/cuentas">+ ${zero} cuenta${zero > 1 ? 's' : ''} en $ 0</a>` : null}
          </section>`;
        })}
      </div>
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      .page > section { margin-bottom: 16px; }
      .kpis { display: grid; grid-template-columns: 1.4fr 1fr 1fr; gap: 12px; margin-bottom: 10px; }
      .k { display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; }
      .k strong { font-size: 20px; }
      .k.main { background: var(--c-primary-soft); border-color: transparent; }
      .k.main strong { font-size: 28px; color: var(--c-primary); }
      .k strong.neg { color: var(--c-danger) !important; }
      .warn { color: var(--c-warning); display: flex; gap: 6px; align-items: center; margin: 0 0 12px; }
      .groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 16px; }
      .zero { display: block; padding: 10px 4px 2px; text-decoration: none; }
      .it { border-bottom: 1px solid var(--border); }
      .it:last-of-type { border-bottom: none; }
      .it .list-row { border-bottom: none; }
      .amt { display: flex; flex-direction: column; align-items: flex-end; }
      .amt .s { font-size: 12px; font-weight: 500; color: var(--text-3); }
      .amt .s.pos { color: var(--c-success); }
      .amt .s.neg { color: var(--c-danger); }
      .main .s { white-space: normal; }
      .linkbtn { font: inherit; font-size: 13px; color: var(--c-primary); background: none; border: 0; cursor: pointer; padding: 0 0 10px 26px; text-decoration: underline; }
      .val-form { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; background: var(--surface-2); padding: 12px; border-radius: var(--radius-sm); margin-bottom: 10px; }
      @media (max-width: 640px) {
        .kpis { grid-template-columns: 1fr 1fr; }
        .k.main { grid-column: span 2; }
        .groups { grid-template-columns: 1fr; }
      }
    `,
  ];
}
customElements.define('fp-networth', FpNetWorth);
