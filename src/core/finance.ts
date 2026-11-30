/**
 * Cálculos financieros puros: préstamos, plazos fijos, tasas y objetivos.
 */
import type { Cents } from './money';
import { addMonths, diffDays, type ISODate } from './dates';

/* ───────────── Tasas ───────────── */

/** TEA a partir de una TNA con capitalización en n períodos por año. */
export function teaFromTna(tna: number, periodsPerYear = 12): number {
  return (Math.pow(1 + tna / 100 / periodsPerYear, periodsPerYear) - 1) * 100;
}

/** Tasa mensual efectiva equivalente a una TEA. */
export function monthlyFromTea(tea: number): number {
  return (Math.pow(1 + tea / 100, 1 / 12) - 1) * 100;
}

/* ───────────── Plazo fijo ───────────── */

/** Interés simple de un plazo fijo: capital × TNA × días / 365. */
export function fixedTermInterest(principal: Cents, tna: number, days: number): Cents {
  return Math.round((principal * (tna / 100) * days) / 365);
}

/** Interés devengado a una fecha (para valuar el plazo fijo antes del vencimiento). */
export function accruedInterest(principal: Cents, tna: number, start: ISODate, maturity: ISODate, asOf: ISODate): Cents {
  const total = diffDays(start, maturity);
  const elapsed = Math.max(0, Math.min(total, diffDays(start, asOf)));
  return fixedTermInterest(principal, tna, elapsed);
}

/* ───────────── Préstamos ───────────── */

export type AmortSystem = 'frances' | 'aleman';

export interface AmortRow {
  n: number;
  date: ISODate;
  installment: Cents; // capital + interés (sin gastos)
  interest: Cents;
  principal: Cents;
  extra: Cents; // seguros / gastos fijos por cuota
  balanceAfter: Cents;
}

export interface LoanSpec {
  principal: Cents;
  tna: number;
  count: number;
  firstDue: ISODate;
  system: AmortSystem;
  extraPerInstallment: Cents;
}

/** Tabla de amortización (sistema francés: cuota fija; alemán: capital fijo). */
export function amortization(l: LoanSpec): AmortRow[] {
  const i = l.tna / 100 / 12;
  const n = Math.max(1, l.count);
  const rows: AmortRow[] = [];
  let bal = l.principal;
  const frenchInstallment = i === 0 ? l.principal / n : (l.principal * i) / (1 - Math.pow(1 + i, -n));
  const germanPrincipal = l.principal / n;
  for (let k = 1; k <= n; k++) {
    const interest = Math.round(bal * i);
    let principal = l.system === 'frances' ? Math.round(frenchInstallment) - interest : Math.round(germanPrincipal);
    if (k === n) principal = bal; // la última cancela el saldo exacto
    bal -= principal;
    rows.push({ n: k, date: addMonths(l.firstDue, k - 1), installment: principal + interest, interest, principal, extra: l.extraPerInstallment, balanceAfter: bal });
  }
  return rows;
}

/** Saldo de capital luego de pagar k cuotas. */
export function balanceAfter(l: LoanSpec, paid: number): Cents {
  if (paid <= 0) return l.principal;
  const rows = amortization(l);
  return rows[Math.min(paid, rows.length) - 1].balanceAfter;
}

/* ───────────── Objetivos ───────────── */

export interface GoalProgress {
  current: Cents;
  target: Cents;
  pct: number; // 0..100
  remaining: Cents;
  monthsLeft: number | null;
  monthlyNeeded: Cents | null;
  status: 'achieved' | 'on_track' | 'tight' | 'off_track' | 'overdue' | 'no_date';
}

/**
 * Progreso de un objetivo. `monthlySurplus` = ahorro mensual proyectado (para juzgar si es alcanzable);
 * `share` = parte de ese ahorro razonable para este objetivo.
 */
export function goalProgress(current: Cents, target: Cents, targetDate: ISODate | null, today: ISODate, monthlySurplus: Cents | null): GoalProgress {
  const remaining = Math.max(0, target - current);
  const pct = target > 0 ? Math.min(100, (current / target) * 100) : 0;
  if (remaining === 0) return { current, target, pct: 100, remaining: 0, monthsLeft: null, monthlyNeeded: null, status: 'achieved' };
  if (!targetDate) return { current, target, pct, remaining, monthsLeft: null, monthlyNeeded: null, status: 'no_date' };
  const days = diffDays(today, targetDate);
  if (days < 0) return { current, target, pct, remaining, monthsLeft: 0, monthlyNeeded: remaining, status: 'overdue' };
  const monthsLeft = Math.max(1, Math.round(days / 30.4375));
  const monthlyNeeded = Math.ceil(remaining / monthsLeft);
  let status: GoalProgress['status'] = 'on_track';
  if (monthlySurplus != null) {
    if (monthlySurplus <= 0 || monthlyNeeded > monthlySurplus) status = 'off_track';
    else if (monthlyNeeded > monthlySurplus * 0.5) status = 'tight';
  }
  return { current, target, pct, remaining, monthsLeft, monthlyNeeded, status };
}
