import { LitElement, html, css } from 'lit';
import { on } from '../../core/events';
import { today, monthKey, addMonthsToKey, daysInMonth, formatMonth } from '../../core/dates';
import type { Cents } from '../../core/money';
import { sharedStyles } from '../../ui/shared-styles';
import { money } from '../../ui/format';
import { categoryMap, rootId } from '../categories/service';
import type { Category } from '../categories/model';
import { categoryTotals } from './service';

interface Data {
  month: string;
  total: Cents;
  prevSamePeriod: Cents;
  prevTotal: Cents;
  byRoot: Array<{ cat: Category; amount: Cents }>;
  day: number;
}

async function expensesByRoot(from: string, to: string, cats: Map<string, Category>): Promise<Map<string, Cents>> {
  const totals = await categoryTotals(from, to);
  const out = new Map<string, Cents>();
  for (const t of totals) {
    const c = cats.get(t.categoryId);
    if (!c || c.kind !== 'expense' || t.currency !== 'ARS') continue;
    const r = rootId(c, cats);
    out.set(r, (out.get(r) ?? 0) + t.amount);
  }
  return out;
}

const sum = (m: Map<string, Cents>) => [...m.values()].reduce((a, b) => a + b, 0);

/** Widget del dashboard: gastos del mes vs mes anterior. */
export class FpMonthExpensesWidget extends LitElement {
  static properties = { d: { state: true } };
  declare d: Data | null;
  private unsubs: Array<() => void> = [];

  constructor() {
    super();
    this.d = null;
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
    const t = today();
    const m = monthKey(t);
    const day = Number(t.slice(8, 10));
    const prev = addMonthsToKey(m, -1);
    const [py, pm] = prev.split('-').map(Number);
    const prevLast = daysInMonth(py, pm);
    const cats = await categoryMap();
    const [cur, prevSame, prevFull] = await Promise.all([
      expensesByRoot(`${m}-01`, t, cats),
      expensesByRoot(`${prev}-01`, `${prev}-${String(Math.min(day, prevLast)).padStart(2, '0')}`, cats),
      expensesByRoot(`${prev}-01`, `${prev}-${prevLast}`, cats),
    ]);
    const byRoot = [...cur.entries()].map(([id, amount]) => ({ cat: cats.get(id)!, amount })).filter((x) => x.cat).sort((a, b) => b.amount - a.amount);
    this.d = { month: m, total: sum(cur), prevSamePeriod: sum(prevSame), prevTotal: sum(prevFull), byRoot, day };
  }

  render() {
    const d = this.d;
    if (!d) return html`<div class="card"></div>`;
    const diff = d.total - d.prevSamePeriod;
    const pct = d.prevSamePeriod ? Math.round((diff / d.prevSamePeriod) * 100) : null;
    const max = d.byRoot[0]?.amount ?? 1;
    const top = d.byRoot.slice(0, 6);
    const rest = d.byRoot.slice(6).reduce((a, b) => a + b.amount, 0);
    return html`<div class="card">
      <div class="card-head"><h2>Gastos de ${formatMonth(d.month).split(' ')[0]}</h2><a class="hint" href="#/movimientos">Movimientos</a></div>
      <div class="head">
        <strong>${money(d.total)}</strong>
        ${pct != null
          ? html`<span class="badge ${diff > 0 ? 'warning' : 'success'}">${diff > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs. mismo período del mes anterior</span>`
          : d.total
            ? html`<span class="badge">Sin datos del mes anterior</span>`
            : null}
      </div>
      <p class="muted small">Mes anterior completo: ${money(d.prevTotal)} · Solo pesos</p>
      ${top.length === 0
        ? html`<p class="empty">Sin gastos cargados este mes.</p>`
        : html`<div class="bars">
            ${top.map(
              (x) => html`<div class="bar">
                <span class="lbl">${x.cat.name}</span>
                <span class="track"><span class="fill" style="width:${Math.max(2, (x.amount / max) * 100)}%;background:${x.cat.color}"></span></span>
                <span class="val">${money(x.amount)}</span>
              </div>`,
            )}
            ${rest ? html`<div class="bar"><span class="lbl muted">Otras</span><span class="track"></span><span class="val">${money(rest)}</span></div>` : null}
          </div>`}
    </div>`;
  }

  static styles = [
    sharedStyles,
    css`
      a.hint { text-decoration: none; }
      .head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
      .head strong { font-size: 26px; }
      .bars { display: flex; flex-direction: column; gap: 9px; margin-top: 14px; }
      .bar { display: grid; grid-template-columns: 120px 1fr auto; align-items: center; gap: 10px; font-size: 14px; }
      .lbl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .track { height: 10px; background: var(--surface-2); border-radius: 99px; overflow: hidden; }
      .fill { display: block; height: 100%; border-radius: 99px; }
      .val { min-width: 90px; text-align: right; font-weight: 600; }
      @media (max-width: 640px) { .bar { grid-template-columns: 92px 1fr auto; } .val { min-width: 0; } }
    `,
  ];
}
customElements.define('fp-month-expenses-widget', FpMonthExpensesWidget);
