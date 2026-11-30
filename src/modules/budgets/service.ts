import { getDB } from '../../data/db';
import { Repository } from '../../data/repository';
import { collectFlows, type AppAlert } from '../../app/registry';
import { today, daysInMonth, monthKey, addMonthsToKey, formatMonth, type MonthKey, type ISODate } from '../../core/dates';
import { formatMoney, type Cents } from '../../core/money';
import type { BaseRecord } from '../../core/records';
import { budgetsForMonth, budgetProgress, rollup, suggestBudget, type BudgetProgress, type BudgetVersion } from '../../core/budgets';
import { categoriesRepo, categoryMap, fullName } from '../categories/service';
import type { Category } from '../categories/model';
import type { Posting, Transaction } from '../transactions/model';

export interface Budget extends BaseRecord, Omit<BudgetVersion, 'id'> {}
export const budgetsRepo = new Repository<Budget>('budgets');

export function monthBounds(m: MonthKey): { from: ISODate; to: ISODate } {
  const [y, mm] = m.split('-').map(Number);
  return { from: `${m}-01`, to: `${m}-${String(daysInMonth(y, mm)).padStart(2, '0')}` };
}

/** Crea o actualiza el monto de una categoría desde un mes (los meses anteriores no cambian). */
export async function setBudget(categoryId: string, amount: Cents, fromMonth: MonthKey): Promise<void> {
  const same = (await budgetsRepo.list()).find((b) => b.categoryId === categoryId && b.fromMonth === fromMonth);
  if (same) await budgetsRepo.update(same.id, { amount });
  else await budgetsRepo.create({ categoryId, amount, fromMonth });
}

/** Gasto por categoría en un período (solo pesos, solo real), separando lo que vino de reglas. */
async function spending(from: ISODate, to: ISODate): Promise<{ all: Map<string, Cents>; variable: Map<string, Cents> }> {
  const db = getDB();
  const posts = ((await db.table('postings').where('date').between(from, to, true, true).toArray()) as Posting[]).filter(
    (p) => !p.deletedAt && p.status === 'real' && p.categoryId && p.currency === 'ARS',
  );
  const txs = new Map(((await db.table('transactions').bulkGet([...new Set(posts.map((p) => p.transactionId))])) as Transaction[]).filter(Boolean).map((t) => [t.id, t]));
  const all = new Map<string, Cents>();
  const variable = new Map<string, Cents>();
  for (const p of posts) {
    const tx = txs.get(p.transactionId);
    if (!tx || tx.deletedAt) continue;
    all.set(p.categoryId!, (all.get(p.categoryId!) ?? 0) + p.amount);
    if (tx.source !== 'rule') variable.set(p.categoryId!, (variable.get(p.categoryId!) ?? 0) + p.amount);
  }
  return { all, variable };
}

export interface BudgetRow {
  category: Category;
  name: string;
  version: Budget;
  progress: BudgetProgress;
  children: string[];
}

export interface MonthBudgets {
  month: MonthKey;
  rows: BudgetRow[];
  total: BudgetProgress | null;
  unbudgeted: Array<{ category: Category; name: string; spent: Cents }>;
  unbudgetedTotal: Cents;
}

export async function monthBudgets(month: MonthKey): Promise<MonthBudgets> {
  const t = today();
  const { from, to } = monthBounds(month);
  const cats = (await categoriesRepo.list()).filter((c) => c.kind === 'expense');
  const byId = await categoryMap();
  const versions = budgetsForMonth(await budgetsRepo.list(), month);
  const { all, variable } = await spending(from, to);
  const planned = new Map<string, Cents>();
  if (month >= monthKey(t)) {
    const flows = await collectFlows(from, to); // incluye los vencidos sin confirmar del mes
    for (const f of flows) {
      if (f.direction !== 'out' || !f.categoryId || !f.amount || f.currency !== 'ARS' || (f.status !== 'pending' && f.status !== 'overdue')) continue;
      planned.set(f.categoryId, (planned.get(f.categoryId) ?? 0) + f.amount);
    }
  }
  const rows: BudgetRow[] = [];
  const covered = new Set<string>();
  for (const [catId, v] of versions) {
    const c = byId.get(catId);
    if (!c || c.kind !== 'expense') continue;
    const kids = cats.filter((x) => x.parentId === catId);
    covered.add(catId);
    kids.forEach((k) => covered.add(k.id));
    const progress = budgetProgress(v.amount, Math.max(0, rollup(all, cats, catId)), rollup(planned, cats, catId), Math.max(0, rollup(variable, cats, catId)), month, t);
    rows.push({ category: c, name: fullName(c, byId), version: v as Budget, progress, children: kids.map((k) => k.name) });
  }
  rows.sort((a, b) => b.progress.pct - a.progress.pct);
  const unbudgeted = cats
    .filter((c) => !covered.has(c.id))
    .map((c) => ({ category: c, name: fullName(c, byId), spent: all.get(c.id) ?? 0 }))
    .filter((x) => x.spent > 0)
    .sort((a, b) => b.spent - a.spent);
  let total: BudgetProgress | null = null;
  if (rows.length) {
    const sum = (f: (p: BudgetProgress) => number) => rows.reduce((a, r) => a + f(r.progress), 0);
    const budget = sum((p) => p.budget);
    const spent = sum((p) => p.spent);
    const projected = sum((p) => p.projected);
    const plannedT = sum((p) => p.planned);
    const remaining = budget - spent - (month < monthKey(t) ? 0 : plannedT);
    const perDays = rows.map((r) => r.progress.perDay).filter((x): x is number => x != null);
    total = {
      budget, spent, planned: plannedT, projected, remaining, pct: budget ? (spent / budget) * 100 : 0,
      perDay: perDays.length ? perDays.reduce((a, b) => a + b, 0) : null,
      status: spent > budget ? 'over' : spent >= budget * 0.8 || projected > budget ? 'warning' : 'ok',
    };
  }
  return { month, rows, total, unbudgeted, unbudgetedTotal: unbudgeted.reduce((a, u) => a + u.spent, 0) };
}

export interface Suggestion {
  category: Category;
  name: string;
  amount: Cents;
  months: Cents[];
}

/** Sugerencias por categoría principal: promedio de los últimos 3 meses completos. */
export async function suggestions(): Promise<Suggestion[]> {
  const cur = monthKey(today());
  const months = [3, 2, 1].map((k) => addMonthsToKey(cur, -k));
  const cats = (await categoriesRepo.list()).filter((c) => c.kind === 'expense' && !c.archived);
  const byId = await categoryMap();
  const per = await Promise.all(months.map((m) => spending(monthBounds(m).from, monthBounds(m).to)));
  const existing = budgetsForMonth(await budgetsRepo.list(), cur);
  const out: Suggestion[] = [];
  for (const c of cats.filter((c) => !c.parentId)) {
    if (existing.has(c.id)) continue;
    const vals = per.map((p) => Math.max(0, rollup(p.all, cats, c.id)));
    const amount = suggestBudget(vals);
    if (amount) out.push({ category: c, name: fullName(c, byId), amount, months: vals });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

export async function budgetAlerts(): Promise<AppAlert[]> {
  const m = await monthBudgets(monthKey(today()));
  const out: AppAlert[] = [];
  const over = m.rows.filter((r) => r.progress.status === 'over');
  const risk = m.rows.filter((r) => r.progress.status === 'warning' && r.progress.projected > r.progress.budget);
  const fm = (c: Cents) => formatMoney(c, 'ARS', { decimals: 'never' });
  if (over.length)
    out.push({
      id: 'budget-over', level: 'danger',
      title: over.length === 1 ? `Te pasaste del presupuesto de ${over[0].category.name}` : `Te pasaste en ${over.length} presupuestos`,
      detail: over.slice(0, 3).map((r) => `${r.category.name}: ${fm(r.progress.spent)} de ${fm(r.progress.budget)}`).join(' · '),
      action: { label: 'Ver presupuestos', href: '#/presupuestos' },
    });
  if (risk.length)
    out.push({
      id: 'budget-risk', level: 'warning',
      title: `A este ritmo, en ${formatMonth(m.month).split(' ')[0]} te pasarías en ${risk.map((r) => r.category.name).join(', ')}`,
      detail: risk.slice(0, 3).map((r) => `${r.category.name}: proyectado ${fm(r.progress.projected)} de ${fm(r.progress.budget)}`).join(' · '),
      action: { label: 'Ver presupuestos', href: '#/presupuestos' },
    });
  return out;
}
