/**
 * Informes (lógica pura): agrega movimientos reales por mes y por categoría, compara períodos
 * y ajusta por inflación ("pesos de hoy"). Las transferencias no son ingreso ni gasto.
 */
import type { Cents } from './money';
import { addMonthsToKey, type MonthKey } from './dates';

export interface RPosting {
  date: string; // ISODate
  amount: Cents; // signo de la línea de categoría: gasto > 0, ingreso < 0
  categoryId: string;
}

export interface RCategory {
  id: string;
  name: string;
  parentId: string | null;
  kind: 'expense' | 'income';
  color: string;
}

export interface MonthRow {
  month: MonthKey;
  income: Cents;
  expense: Cents;
  net: Cents;
  /** % del ingreso que no se gastó (null si no hubo ingresos). */
  savingsRate: number | null;
  /** Gasto por categoría principal. */
  byCat: Map<string, Cents>;
  /** Ingreso por categoría principal. */
  incomeByCat: Map<string, Cents>;
}

export function monthsBetween(from: MonthKey, to: MonthKey): MonthKey[] {
  const out: MonthKey[] = [];
  for (let m = from; m <= to; m = addMonthsToKey(m, 1)) out.push(m);
  return out;
}

/** Id de la categoría principal (las subcategorías se suman a su madre). */
export function topOf(id: string, cats: Map<string, RCategory>): string {
  const c = cats.get(id);
  return c?.parentId && cats.has(c.parentId) ? c.parentId : id;
}

export function aggregate(postings: RPosting[], categories: RCategory[], months: MonthKey[]): MonthRow[] {
  const cats = new Map(categories.map((c) => [c.id, c]));
  const rows = new Map<MonthKey, MonthRow>(months.map((m) => [m, { month: m, income: 0, expense: 0, net: 0, savingsRate: null, byCat: new Map(), incomeByCat: new Map() }]));
  for (const p of postings) {
    const r = rows.get(p.date.slice(0, 7));
    const c = cats.get(p.categoryId);
    if (!r || !c) continue;
    const top = topOf(c.id, cats);
    if (c.kind === 'expense') {
      r.expense += p.amount; // una devolución en una categoría de gasto la reduce
      r.byCat.set(top, (r.byCat.get(top) ?? 0) + p.amount);
    } else {
      r.income += -p.amount;
      r.incomeByCat.set(top, (r.incomeByCat.get(top) ?? 0) - p.amount);
    }
  }
  return [...rows.values()].map((r) => ({ ...r, net: r.income - r.expense, savingsRate: r.income > 0 ? ((r.income - r.expense) / r.income) * 100 : null }));
}

/**
 * Factor para llevar pesos de cada mes a pesos de `to` (último mes): producto de la inflación de los meses siguientes.
 * `inflation` = % mensual por mes ('YYYY-MM'); los meses sin dato usan `assumed`.
 */
export function deflators(months: MonthKey[], inflation: Map<MonthKey, number>, assumed: number): Map<MonthKey, number> {
  const out = new Map<MonthKey, number>();
  let f = 1;
  for (let i = months.length - 1; i >= 0; i--) {
    out.set(months[i], f);
    f *= 1 + (inflation.get(months[i]) ?? assumed) / 100;
  }
  return out;
}

export function scaleRow(r: MonthRow, k: number): MonthRow {
  const s = (x: Cents) => Math.round(x * k);
  return {
    ...r, income: s(r.income), expense: s(r.expense), net: s(r.net),
    byCat: new Map([...r.byCat].map(([a, b]) => [a, s(b)])), incomeByCat: new Map([...r.incomeByCat].map(([a, b]) => [a, s(b)])),
  };
}

export interface Totals {
  income: Cents;
  expense: Cents;
  net: Cents;
  savingsRate: number | null;
  byCat: Map<string, Cents>;
  months: number;
}

export function totals(rows: MonthRow[]): Totals {
  const byCat = new Map<string, Cents>();
  let income = 0, expense = 0;
  for (const r of rows) {
    income += r.income;
    expense += r.expense;
    for (const [k, v] of r.byCat) byCat.set(k, (byCat.get(k) ?? 0) + v);
  }
  return { income, expense, net: income - expense, savingsRate: income > 0 ? ((income - expense) / income) * 100 : null, byCat, months: rows.length };
}

export interface CategoryDelta {
  categoryId: string;
  current: Cents;
  previous: Cents;
  diff: Cents;
  pct: number | null; // variación %
  share: number; // % del gasto actual
}

/** Compara dos períodos por categoría (promedio mensual, para que sirva aunque tengan distinta cantidad de meses). */
export function compareCategories(cur: Totals, prev: Totals): CategoryDelta[] {
  const ids = new Set([...cur.byCat.keys(), ...prev.byCat.keys()]);
  const avg = (t: Totals, id: string) => (t.months ? Math.round((t.byCat.get(id) ?? 0) / t.months) : 0);
  const total = [...cur.byCat.values()].reduce((a, b) => a + b, 0) || 1;
  return [...ids]
    .map((id) => {
      const c = avg(cur, id), p = avg(prev, id);
      return { categoryId: id, current: c, previous: p, diff: c - p, pct: p > 0 ? ((c - p) / p) * 100 : null, share: ((cur.byCat.get(id) ?? 0) / total) * 100 };
    })
    .filter((d) => d.current > 0 || d.previous > 0)
    .sort((a, b) => b.current - a.current);
}

/** Comercios/descripciones con más gasto (clave normalizada → total y cantidad). */
export function topMerchants(items: Array<{ key: string; label: string; amount: Cents }>, n = 10): Array<{ label: string; amount: Cents; count: number }> {
  const m = new Map<string, { label: string; amount: Cents; count: number }>();
  for (const it of items) {
    if (!it.key) continue;
    const x = m.get(it.key) ?? { label: it.label, amount: 0, count: 0 };
    x.amount += it.amount;
    x.count++;
    m.set(it.key, x);
  }
  return [...m.values()].filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, n);
}
