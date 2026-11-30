/**
 * Motor de reglas recurrentes (lógica pura).
 *
 * Una regla = cuándo (día + frecuencia + vigencia) + cuánto (importe + ajustes).
 * Genera "ocurrencias previstas" para cualquier rango de fechas. Una ocurrencia
 * por mes como máximo; su identificador estable es `${ruleId}:${YYYY-MM}`.
 */
import type { Cents } from './money';
import { addMonthsToKey, daysInMonth, isBusinessDay, addDays, nthBusinessDay, type ISODate, type MonthKey } from './dates';

export type DayRule =
  | { kind: 'fixed'; day: number; shift: 'none' | 'next' | 'previous' }
  | { kind: 'business'; n: number };

export type Frequency = { kind: 'monthly'; every: number } | { kind: 'months'; months: number[] };

export type IndexName = 'ICL' | 'IPC' | 'CER' | 'UVA' | 'Otro';

export type Adjustment =
  /** % fijo cada N meses, contando desde `anchor`. */
  | { kind: 'percent'; percent: number; everyMonths: number; anchor: MonthKey }
  /** Índice cada N meses desde `anchor`; a futuro se estima con la inflación supuesta. */
  | { kind: 'index'; index: IndexName; everyMonths: number; anchor: MonthKey }
  /** Proporción de otra regla en el mismo mes (ej. aguinaldo = 50% del sueldo). */
  | { kind: 'linked'; ruleId: string; ratio: number }
  /** Garantía: diferencia entre el importe de otra regla y el depósito vigente. */
  | { kind: 'deposit'; ruleId: string; currentDeposit: Cents | null };

export interface RuleSpec {
  id: string;
  amount: Cents;
  /** Mes desde el cual rige `amount` (base de los ajustes). */
  amountFrom: MonthKey;
  dayRule: DayRule;
  frequency: Frequency;
  startMonth: MonthKey;
  endMonth: MonthKey | null;
  adjustment: Adjustment | null;
  /** Importes puntuales por mes (pisan el cálculo). */
  overrides: Record<MonthKey, Cents>;
  active: boolean;
}

export interface ScheduleContext {
  holidays: ReadonlySet<ISODate>;
  /** % mensual supuesto para estimar índices a futuro. */
  monthlyInflation: number;
  /** Para reglas vinculadas. */
  rules: ReadonlyMap<string, RuleSpec>;
}

export interface Occurrence {
  ruleId: string;
  period: MonthKey;
  key: string;
  date: ISODate;
  /** null cuando falta un dato para calcularlo (ej. depósito de garantía). */
  amount: Cents | null;
  /** true si el importe es estimado (índice a futuro). */
  estimated: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function monthDiff(a: MonthKey, b: MonthKey): number {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
}

/** ¿La regla tiene ocurrencia en el mes m? */
export function occursIn(r: RuleSpec, m: MonthKey): boolean {
  if (!r.active) return false;
  if (monthDiff(r.startMonth, m) < 0) return false;
  if (r.endMonth && monthDiff(m, r.endMonth) < 0) return false;
  if (r.frequency.kind === 'monthly') return monthDiff(r.startMonth, m) % Math.max(1, r.frequency.every) === 0;
  return r.frequency.months.includes(Number(m.slice(5, 7)));
}

/** Fecha concreta en el mes m según la regla del día. */
export function dateIn(dayRule: DayRule, m: MonthKey, holidays: ReadonlySet<ISODate>): ISODate {
  const [y, mo] = m.split('-').map(Number);
  if (dayRule.kind === 'business') return nthBusinessDay(y, mo, Math.max(1, dayRule.n), holidays);
  let d = `${m}-${pad(Math.min(Math.max(1, dayRule.day), daysInMonth(y, mo)))}`;
  if (dayRule.shift !== 'none') {
    const step = dayRule.shift === 'next' ? 1 : -1;
    let guard = 0;
    while (!isBusinessDay(d, holidays) && guard++ < 15) d = addDays(d, step);
  }
  return d;
}

/** Cantidad de fechas de ajuste a con from < a <= to. */
export function adjustmentSteps(anchor: MonthKey, every: number, from: MonthKey, to: MonthKey): number {
  if (every < 1 || monthDiff(from, to) <= 0) return 0;
  let count = 0;
  // Primer múltiplo de `every` desde anchor que sea > from.
  let k = Math.floor(monthDiff(anchor, from) / every) + 1;
  for (;;) {
    const a = addMonthsToKey(anchor, k * every);
    if (monthDiff(a, to) < 0) break;
    if (monthDiff(from, a) > 0) count++;
    k++;
    if (count > 600) break;
  }
  return count;
}

/** Importe de la regla para el mes m. */
export function amountFor(r: RuleSpec, m: MonthKey, ctx: ScheduleContext, depth = 0): { amount: Cents | null; estimated: boolean } {
  if (m in r.overrides) return { amount: r.overrides[m], estimated: false };
  const adj = r.adjustment;
  if (!adj) return { amount: r.amount, estimated: false };
  if (depth > 3) return { amount: null, estimated: false };

  switch (adj.kind) {
    case 'percent': {
      const steps = adjustmentSteps(adj.anchor, adj.everyMonths, r.amountFrom, m);
      return { amount: Math.round(r.amount * Math.pow(1 + adj.percent / 100, steps)), estimated: false };
    }
    case 'index': {
      const steps = adjustmentSteps(adj.anchor, adj.everyMonths, r.amountFrom, m);
      const factor = Math.pow(1 + ctx.monthlyInflation / 100, adj.everyMonths * steps);
      return { amount: Math.round(r.amount * factor), estimated: steps > 0 };
    }
    case 'linked': {
      const base = ctx.rules.get(adj.ruleId);
      if (!base) return { amount: null, estimated: false };
      const b = amountFor(base, m, ctx, depth + 1);
      return { amount: b.amount == null ? null : Math.round(b.amount * adj.ratio), estimated: b.estimated };
    }
    case 'deposit': {
      const base = ctx.rules.get(adj.ruleId);
      if (!base || adj.currentDeposit == null) return { amount: null, estimated: false };
      // El depósito se va actualizando en cada ocurrencia previa de esta regla posterior a amountFrom.
      let deposit = adj.currentDeposit;
      let estimated = false;
      for (let p = addMonthsToKey(r.amountFrom, 0); monthDiff(p, m) > 0; p = addMonthsToKey(p, 1)) {
        if (p !== r.amountFrom && occursIn({ ...r, active: true }, p)) {
          const v = amountFor(base, p, ctx, depth + 1);
          if (v.amount != null) deposit = v.amount;
        }
      }
      const rent = amountFor(base, m, ctx, depth + 1);
      if (rent.amount == null) return { amount: null, estimated: false };
      estimated = rent.estimated;
      return { amount: Math.max(0, rent.amount - deposit), estimated };
    }
  }
}

/** Ocurrencias de una regla entre dos fechas (inclusive). */
export function occurrencesBetween(r: RuleSpec, from: ISODate, to: ISODate, ctx: ScheduleContext): Occurrence[] {
  const out: Occurrence[] = [];
  const first = from.slice(0, 7);
  const last = to.slice(0, 7);
  for (let m = first; monthDiff(m, last) >= 0; m = addMonthsToKey(m, 1)) {
    if (!occursIn(r, m)) continue;
    const date = dateIn(r.dayRule, m, ctx.holidays);
    if (date < from || date > to) continue;
    const a = amountFor(r, m, ctx);
    out.push({ ruleId: r.id, period: m, key: `${r.id}:${m}`, date, amount: a.amount, estimated: a.estimated });
  }
  return out;
}

/** Próxima fecha de ajuste a partir de un mes (inclusive), o null. */
export function nextAdjustment(adj: Adjustment | null, from: MonthKey): MonthKey | null {
  if (!adj || (adj.kind !== 'percent' && adj.kind !== 'index')) return null;
  const k = Math.ceil(monthDiff(adj.anchor, from) / adj.everyMonths);
  return addMonthsToKey(adj.anchor, Math.max(0, k) * adj.everyMonths);
}

export function describeDay(d: DayRule): string {
  if (d.kind === 'business') return `${d.n}° día hábil`;
  const shift = d.shift === 'next' ? ' (o el hábil siguiente)' : d.shift === 'previous' ? ' (o el hábil anterior)' : '';
  return `día ${d.day}${shift}`;
}

const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export function describeFrequency(f: Frequency): string {
  if (f.kind === 'monthly') return f.every === 1 ? 'todos los meses' : `cada ${f.every} meses`;
  return `en ${f.months.map((m) => MONTH_SHORT[m - 1]).join(', ')}`;
}
