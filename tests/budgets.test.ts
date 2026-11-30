import { describe, it, expect, beforeEach } from 'vitest';
import { budgetsForMonth, budgetProgress, rollup, suggestBudget } from '../src/core/budgets';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { accountsRepo } from '../src/modules/accounts/service';
import { categoriesRepo, seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { createTx } from '../src/modules/transactions/service';
import { setBudget, monthBudgets, budgetsRepo, suggestions } from '../src/modules/budgets/service';
import { today, monthKey, addMonthsToKey } from '../src/core/dates';

describe('presupuestos (lógica)', () => {
  it('versiones por mes: cambiar el monto no toca los meses anteriores; 0 = baja', () => {
    const v = [
      { id: '1', categoryId: 'a', amount: 100, fromMonth: '2026-10' },
      { id: '2', categoryId: 'a', amount: 150, fromMonth: '2026-12' },
      { id: '3', categoryId: 'b', amount: 50, fromMonth: '2026-10' },
      { id: '4', categoryId: 'b', amount: 0, fromMonth: '2026-11' },
    ];
    expect(budgetsForMonth(v, '2026-09').size).toBe(0);
    expect(budgetsForMonth(v, '2026-11').get('a')!.amount).toBe(100);
    expect(budgetsForMonth(v, '2026-11').has('b')).toBe(false);
    expect(budgetsForMonth(v, '2027-01').get('a')!.amount).toBe(150);
  });
  it('categoría principal suma sus subcategorías', () => {
    const cats = [{ id: 'p', parentId: null }, { id: 'h1', parentId: 'p' }, { id: 'h2', parentId: 'p' }, { id: 'x', parentId: null }];
    expect(rollup(new Map([['p', 1], ['h1', 10], ['h2', 100], ['x', 1000]]), cats, 'p')).toBe(111);
  });
  it('proyección: gastado + previsto + ritmo del gasto variable', () => {
    // 10 de noviembre (30 días): 10 días transcurridos, 20 por delante
    const p = budgetProgress(100_000, 30_000, 20_000, 10_000, '2026-11', '2026-11-10');
    expect(p.projected).toBe(30_000 + 20_000 + 20_000);
    expect(p.remaining).toBe(50_000);
    expect(p.perDay).toBe(Math.floor(50_000 / 21));
    expect(p.status).toBe('ok');
    expect(budgetProgress(100_000, 30_000, 20_000, 30_000, '2026-11', '2026-11-10').status).toBe('warning'); // 30+20+60 > 100
    expect(budgetProgress(100_000, 120_000, 0, 0, '2026-10', '2026-11-10').status).toBe('over');
    expect(budgetProgress(100_000, 80_000, 0, 0, '2026-10', '2026-11-10').status).toBe('warning');
  });
  it('sugerencia: promedio redondeado hacia arriba a $1.000', () => {
    expect(suggestBudget([100_000_00, 110_000_00, 95_500_00])).toBe(102_000_00);
    expect(suggestBudget([0, 0, 0])).toBeNull();
  });
});

let n = 0;
let acc: string;
let cats: Awaited<ReturnType<typeof categoriesRepo.list>>;
const t = today();
const cur = monthKey(t);
beforeEach(async () => {
  const db = new FinanceDB(`bud-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
  await seedCategoriesIfNeeded();
  cats = await categoriesRepo.list();
  acc = (await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 5_000_000_00, openingDate: '2026-01-01', color: '#000', order: 0, archived: false, notes: '' })).id;
});
const cat = (name: string) => cats.find((c) => c.name === name)!.id;
const spend = (name: string, amount: number, date = t) => createTx({ type: 'expense', date, amount, accountId: acc, categoryId: cat(name), description: name, merchant: '', notes: '' });

describe('presupuestos (servicio)', () => {
  it('el presupuesto de Alimentación incluye Supermercado y Delivery; lo no presupuestado se lista aparte', async () => {
    await setBudget(cat('Alimentación'), 300_000_00, cur);
    await spend('Supermercado', 100_000_00);
    await spend('Delivery', 20_000_00);
    await spend('Farmacia', 5_000_00);
    const m = await monthBudgets(cur);
    expect(m.rows[0].progress.spent).toBe(120_000_00);
    expect(m.unbudgeted.map((u) => u.category.name)).toEqual(['Farmacia']);
  });
  it('cambiar el monto desde este mes no cambia el mes pasado', async () => {
    const prev = addMonthsToKey(cur, -1);
    await setBudget(cat('Alimentación'), 100_000_00, prev);
    await setBudget(cat('Alimentación'), 200_000_00, cur);
    expect((await monthBudgets(prev)).rows[0].progress.budget).toBe(100_000_00);
    expect((await monthBudgets(cur)).rows[0].progress.budget).toBe(200_000_00);
    await setBudget(cat('Alimentación'), 250_000_00, cur);
    expect((await budgetsRepo.list()).length).toBe(2);
  });
  it('sugiere por el promedio de los últimos 3 meses', async () => {
    for (const k of [1, 2, 3]) await spend('Supermercado', 90_000_00, `${addMonthsToKey(cur, -k)}-15`);
    const s = await suggestions();
    expect(s.find((x) => x.category.name === 'Alimentación')!.amount).toBe(90_000_00);
  });
});
