/**
 * Proyección de flujo de fondos (lógica pura).
 *
 * Parte del saldo líquido de hoy y aplica, día por día:
 *   + ingresos previstos − egresos previstos − gasto variable estimado.
 * Los previstos vencidos (sin confirmar) se consideran hoy.
 */
import type { Cents } from './money';
import { addDays, diffDays, monthKey, type ISODate, type MonthKey } from './dates';

export type FlowKind = 'income' | 'fixed' | 'card' | 'extra';

export interface ProjFlow {
  date: ISODate;
  /** Con signo: + ingreso, − egreso. */
  amount: Cents;
  label: string;
  kind: FlowKind;
  estimated: boolean;
}

export interface ProjInput {
  start: ISODate;
  end: ISODate;
  openingBalance: Cents;
  flows: ProjFlow[];
  /** Gasto variable estimado para un día (positivo). */
  variableFor: (date: ISODate) => Cents;
}

export interface DayPoint {
  date: ISODate;
  balance: Cents; // saldo al final del día
  inflow: Cents;
  outflow: Cents; // previstos (positivo)
  variable: Cents;
  events: ProjFlow[];
}

export interface Projection {
  days: DayPoint[];
  min: { date: ISODate; balance: Cents };
}

export function project(input: ProjInput): Projection {
  const byDate = new Map<ISODate, ProjFlow[]>();
  for (const f of input.flows) {
    const d = f.date < input.start ? input.start : f.date;
    if (d > input.end) continue;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d)!.push(f);
  }
  const days: DayPoint[] = [];
  let bal = input.openingBalance;
  let min = { date: input.start, balance: Number.POSITIVE_INFINITY };
  for (let d = input.start; d <= input.end; d = addDays(d, 1)) {
    const events = byDate.get(d) ?? [];
    const inflow = events.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0);
    const outflow = -events.filter((e) => e.amount < 0).reduce((a, e) => a + e.amount, 0);
    const variable = input.variableFor(d);
    bal += inflow - outflow - variable;
    days.push({ date: d, balance: bal, inflow, outflow, variable, events });
    if (bal < min.balance) min = { date: d, balance: bal };
  }
  return { days, min };
}

/** Saldo proyectado al final de una fecha (o el último disponible). */
export function balanceOn(p: Projection, date: ISODate): Cents {
  const i = diffDays(p.days[0].date, date);
  if (i < 0) return p.days[0].balance;
  return p.days[Math.min(i, p.days.length - 1)].balance;
}

/** Mínimo del saldo proyectado entre dos fechas. */
export function minBetween(p: Projection, from: ISODate, to: ISODate): { date: ISODate; balance: Cents } {
  let min = { date: from, balance: Number.POSITIVE_INFINITY };
  for (const d of p.days) {
    if (d.date < from || d.date > to) continue;
    if (d.balance < min.balance) min = { date: d.date, balance: d.balance };
  }
  return min;
}

/** Primer día en que el saldo queda por debajo de un umbral. */
export function firstBelow(p: Projection, threshold: Cents): DayPoint | null {
  return p.days.find((d) => d.balance < threshold) ?? null;
}

export interface MonthRow {
  month: MonthKey;
  opening: Cents;
  income: Cents;
  fixed: Cents;
  card: Cents;
  extra: Cents;
  variable: Cents;
  closing: Cents;
  min: Cents;
}

export function monthly(p: Projection, opening: Cents): MonthRow[] {
  const rows: MonthRow[] = [];
  let cur: MonthRow | null = null;
  let prevClose = opening;
  for (const d of p.days) {
    const m = monthKey(d.date);
    if (!cur || cur.month !== m) {
      if (cur) rows.push(cur);
      cur = { month: m, opening: prevClose, income: 0, fixed: 0, card: 0, extra: 0, variable: 0, closing: 0, min: Number.POSITIVE_INFINITY };
    }
    for (const e of d.events) {
      if (e.amount > 0) cur.income += e.amount;
      else if (e.kind === 'card') cur.card -= e.amount;
      else if (e.kind === 'extra') cur.extra -= e.amount;
      else cur.fixed -= e.amount;
    }
    cur.variable += d.variable;
    cur.closing = d.balance;
    cur.min = Math.min(cur.min, d.balance);
    prevClose = d.balance;
  }
  if (cur) rows.push(cur);
  return rows;
}

export interface AvailableToday {
  liquid: Cents;
  nextIncome: { date: ISODate; label: string; amount: Cents } | null;
  /** Egresos previstos hasta el próximo cobro (exclusive). */
  commitments: Cents;
  commitmentItems: ProjFlow[];
  variableUntilIncome: Cents;
  cushion: Cents;
  available: Cents;
}

/**
 * Dinero disponible hoy: lo líquido menos lo que ya está comprometido hasta el próximo cobro
 * (vencimientos + gasto variable estimado) y menos el colchón.
 */
export function availableToday(input: ProjInput, cushion: Cents): AvailableToday {
  const incomes = input.flows.filter((f) => f.amount > 0 && f.date > input.start).sort((a, b) => a.date.localeCompare(b.date));
  const next = incomes[0] ?? null;
  const until = next ? next.date : addDays(input.start, 30);
  const items = input.flows.filter((f) => f.amount < 0 && f.date < until).sort((a, b) => a.date.localeCompare(b.date));
  const commitments = -items.reduce((a, f) => a + f.amount, 0);
  let variable = 0;
  for (let d = input.start; d < until; d = addDays(d, 1)) variable += input.variableFor(d);
  return {
    liquid: input.openingBalance,
    nextIncome: next ? { date: next.date, label: next.label, amount: next.amount } : null,
    commitments,
    commitmentItems: items,
    variableUntilIncome: variable,
    cushion,
    available: input.openingBalance - commitments - variable - cushion,
  };
}

/**
 * Capacidad real de compra: cuánto podés gastar HOY sin que, en ningún día de la ventana,
 * el saldo proyectado quede por debajo del colchón.
 */
export function purchaseCapacity(p: Projection, cushion: Cents, windowDays = 365): Cents {
  const to = addDays(p.days[0].date, windowDays);
  return Math.max(0, minBetween(p, p.days[0].date, to).balance - cushion);
}

/** Convierte un importe futuro a "pesos de hoy" con una inflación mensual supuesta. */
export function toTodayPesos(amount: Cents, from: ISODate, date: ISODate, monthlyInflation: number): Cents {
  const months = diffDays(from, date) / 30.4375;
  return Math.round(amount / Math.pow(1 + monthlyInflation / 100, months));
}
