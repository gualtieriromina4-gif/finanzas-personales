/**
 * Presupuestos (lógica pura). Un presupuesto es un tope mensual por categoría con vigencia
 * "desde tal mes": cambiar el monto crea una versión nueva y los meses anteriores conservan
 * el monto que tenían. Una categoría principal incluye el gasto de sus subcategorías.
 */
import type { Cents } from './money';
import { daysInMonth, type ISODate, type MonthKey } from './dates';

export interface BudgetVersion {
  id: string;
  categoryId: string;
  /** Monto mensual; 0 = sin presupuesto desde ese mes (baja sin borrar la historia). */
  amount: Cents;
  fromMonth: MonthKey;
}

export interface CatInfo {
  id: string;
  parentId: string | null;
}

/** Monto vigente de cada categoría en un mes (la última versión con fromMonth ≤ mes; 0 = dado de baja). */
export function budgetsForMonth(versions: BudgetVersion[], month: MonthKey): Map<string, BudgetVersion> {
  const out = new Map<string, BudgetVersion>();
  for (const v of [...versions].sort((a, b) => a.fromMonth.localeCompare(b.fromMonth))) {
    if (v.fromMonth <= month) out.set(v.categoryId, v);
  }
  for (const [k, v] of out) if (v.amount <= 0) out.delete(k);
  return out;
}

/** Gasto que cuenta para un presupuesto: la categoría y sus subcategorías. */
export function rollup(spend: Map<string, Cents>, cats: CatInfo[], categoryId: string): Cents {
  let total = spend.get(categoryId) ?? 0;
  for (const c of cats) if (c.parentId === categoryId) total += spend.get(c.id) ?? 0;
  return total;
}

export type BudgetStatus = 'ok' | 'warning' | 'over';

export interface BudgetProgress {
  budget: Cents;
  spent: Cents;
  /** Gastos ya previstos para lo que queda del mes (reglas recurrentes). */
  planned: Cents;
  /** Proyección al cierre: gastado + previsto + ritmo diario del gasto variable. */
  projected: Cents;
  remaining: Cents;
  perDay: Cents | null;
  pct: number;
  status: BudgetStatus;
}

/**
 * @param variableSpent parte de lo gastado que no viene de reglas (se extrapola por día)
 * @param day día del mes de hoy (null si el mes ya cerró o es futuro)
 */
export function budgetProgress(budget: Cents, spent: Cents, planned: Cents, variableSpent: Cents, month: MonthKey, today: ISODate): BudgetProgress {
  const [y, m] = month.split('-').map(Number);
  const dim = daysInMonth(y, m);
  const cur = today.slice(0, 7) === month;
  const past = today.slice(0, 7) > month;
  const day = cur ? Number(today.slice(8, 10)) : past ? dim : 0;
  const left = dim - day;
  const pace = cur && day > 0 ? Math.round((variableSpent / day) * left) : 0;
  const projected = past ? spent : spent + planned + pace;
  const remaining = budget - spent - (past ? 0 : planned);
  const pct = budget ? (spent / budget) * 100 : 0;
  const status: BudgetStatus = spent > budget ? 'over' : pct >= 80 || projected > budget ? 'warning' : 'ok';
  return { budget, spent, planned, projected, remaining, perDay: cur && left + 1 > 0 && remaining > 0 ? Math.floor(remaining / (left + 1)) : null, pct, status };
}

/** Monto sugerido: promedio de los meses completos dados, redondeado hacia arriba a $1.000. */
export function suggestBudget(monthly: Cents[]): Cents | null {
  const vals = monthly.filter((v) => v > 0);
  if (!vals.length) return null;
  const avg = monthly.reduce((a, b) => a + b, 0) / monthly.length;
  return Math.ceil(avg / 1_000_00) * 1_000_00;
}
