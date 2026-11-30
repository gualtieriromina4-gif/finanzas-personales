/**
 * Tarjetas de crédito y cuotas (lógica pura).
 *
 * Un "resumen" se identifica por el mes de su CIERRE (YYYY-MM).
 * - Una compra hecha hasta la fecha de cierre del mes M (inclusive) va al resumen M;
 *   después del cierre, al resumen M+1.
 * - El vencimiento cae en el mismo mes si el día de vencimiento es posterior al de cierre,
 *   o en el mes siguiente si no.
 * - Cuotas: la cuota k de una compra va al resumen (primer resumen + k − 1).
 *   Se imputan como gasto en el mes de su resumen (criterio de prorrateo).
 */
import type { Cents } from './money';
import { addMonthsToKey, daysInMonth, isBusinessDay, addDays, type ISODate, type MonthKey } from './dates';

export interface CardSchedule {
  closingDay: number;
  dueDay: number;
  /** Fechas reales publicadas por el banco, por resumen. */
  overrides: Record<MonthKey, { closing?: ISODate; due?: ISODate }>;
}

const pad = (n: number) => String(n).padStart(2, '0');

function dayIn(m: MonthKey, day: number): ISODate {
  const [y, mo] = m.split('-').map(Number);
  return `${m}-${pad(Math.min(Math.max(1, day), daysInMonth(y, mo)))}`;
}

function shift(d: ISODate, step: 1 | -1, holidays: ReadonlySet<ISODate>): ISODate {
  let guard = 0;
  while (!isBusinessDay(d, holidays) && guard++ < 15) d = addDays(d, step);
  return d;
}

/** Fecha de cierre del resumen M (si cae en no hábil, se adelanta al hábil anterior). */
export function closingDate(c: CardSchedule, m: MonthKey, holidays: ReadonlySet<ISODate>): ISODate {
  return c.overrides[m]?.closing ?? shift(dayIn(m, c.closingDay), -1, holidays);
}

/** Fecha de vencimiento del resumen M (si cae en no hábil, pasa al hábil siguiente). */
export function dueDate(c: CardSchedule, m: MonthKey, holidays: ReadonlySet<ISODate>): ISODate {
  if (c.overrides[m]?.due) return c.overrides[m].due!;
  const dueMonth = c.dueDay > c.closingDay ? m : addMonthsToKey(m, 1);
  return shift(dayIn(dueMonth, c.dueDay), 1, holidays);
}

/** Resumen al que va una compra hecha en `date`. */
export function statementFor(c: CardSchedule, date: ISODate, holidays: ReadonlySet<ISODate>): MonthKey {
  const m = date.slice(0, 7);
  return date <= closingDate(c, m, holidays) ? m : addMonthsToKey(m, 1);
}

/** Período que cubre el resumen M: (cierre anterior, cierre M]. */
export function statementRange(c: CardSchedule, m: MonthKey, holidays: ReadonlySet<ISODate>): { from: ISODate; to: ISODate } {
  return { from: addDays(closingDate(c, addMonthsToKey(m, -1), holidays), 1), to: closingDate(c, m, holidays) };
}

/** Reparte un total en N cuotas; la diferencia de redondeo va en la primera. */
export function splitInstallments(total: Cents, count: number): Cents[] {
  const n = Math.max(1, Math.floor(count));
  const base = Math.floor(total / n);
  const out = Array<Cents>(n).fill(base);
  out[0] += total - base * n;
  return out;
}

export interface PlanSpec {
  total: Cents;
  count: number;
  firstStatement: MonthKey;
  cancel: { statement: MonthKey; amount: Cents } | null;
}

export interface InstallmentRow {
  n: number; // 1..N
  statement: MonthKey;
  amount: Cents;
  /** Cuotas absorbidas por una cancelación anticipada. */
  canceled: boolean;
}

export function installmentRows(p: PlanSpec): InstallmentRow[] {
  return splitInstallments(p.total, p.count).map((amount, i) => {
    const statement = addMonthsToKey(p.firstStatement, i);
    const canceled = !!p.cancel && statement > p.cancel.statement;
    return { n: i + 1, statement, amount, canceled };
  });
}

/** Lo que falta pagar de un plan a partir de un resumen (exclusive). */
export function remainingAfter(p: PlanSpec, statement: MonthKey): { count: number; amount: Cents } {
  const rows = installmentRows({ ...p, cancel: null }).filter((r) => r.statement > statement);
  return { count: rows.length, amount: rows.reduce((a, r) => a + r.amount, 0) };
}
