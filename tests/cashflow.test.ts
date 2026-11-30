import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings, setSetting } from '../src/data/settings';
import { registerModule } from '../src/app/registry';
import { today, addDays } from '../src/core/dates';
import { accountsRepo } from '../src/modules/accounts/service';
import { seedCategoriesIfNeeded, categoriesRepo } from '../src/modules/categories/service';
import { seedHolidaysIfNeeded, invalidateHolidays } from '../src/modules/holidays/service';
import { rulesFlowProvider } from '../src/modules/rules/flows';
import { cardsFlowProvider } from '../src/modules/cards/flows';
import { rulesRepo } from '../src/modules/rules/service';
import { createTx } from '../src/modules/transactions/service';
import { buildCashflow, purchaseFlows, variableEstimate } from '../src/modules/cashflow/service';

beforeAll(() => {
  registerModule({ id: 'rules', name: 'r', stage: 't', flows: [rulesFlowProvider] });
  registerModule({ id: 'cards', name: 'c', stage: 't', flows: [cardsFlowProvider] });
});

let n = 0;
let galicia: string;
beforeEach(async () => {
  const db = new FinanceDB(`cf-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
  invalidateHolidays();
  await seedCategoriesIfNeeded();
  await seedHolidaysIfNeeded();
  galicia = (await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 800_000_00, openingDate: '2026-01-01', color: '#000', order: 0, archived: false, notes: '' })).id;
  await accountsRepo.create({ name: 'IOL', subtype: 'broker', kind: 'investment', institution: '', currency: 'ARS', openingBalance: 5_000_000_00, openingDate: '2026-01-01', color: '#000', order: 1, archived: false, notes: '' });
});

async function addRule(name: string, type: 'income' | 'expense', amount: number, day: number) {
  const cats = await categoriesRepo.list();
  const cat = cats.find((c) => c.kind === type)!;
  const m = today().slice(0, 7);
  await rulesRepo.create({
    name, type, accountId: galicia, categoryId: cat.id, merchant: '', notes: '', amount, amountFrom: m,
    dayRule: { kind: 'fixed', day, shift: 'none' }, frequency: { kind: 'monthly', every: 1 }, startMonth: m, endMonth: null,
    adjustment: null, overrides: {}, active: true,
  });
}

describe('flujo de fondos con datos reales', () => {
  it('usa solo la liquidez en pesos, suma reglas y descuenta el gasto variable', async () => {
    await addRule('Sueldo', 'income', 1_900_000_00, 28);
    await addRule('Alquiler', 'expense', 393_000_00, 10);
    await setSetting('variableSpendMode', 'manual');
    await setSetting('variableSpendManual', 600_000_00);
    await setSetting('minCushion', 100_000_00);
    const r = await buildCashflow();
    expect(r.input.openingBalance).toBe(800_000_00); // IOL no es liquidez
    expect(r.months.length).toBeGreaterThanOrEqual(12);
    const full = r.months[2];
    expect(full.income).toBe(1_900_000_00);
    expect(full.fixed).toBe(393_000_00);
    expect(Math.abs(full.variable - 600_000_00)).toBeLessThan(100);
    // Ahorro mensual ≈ 1.900.000 − 393.000 − 600.000 = 907.000 → crece
    expect(r.milestones[3].balance).toBeGreaterThan(r.milestones[0].balance);
    expect(r.capacity).toBe(Math.max(0, r.min12.balance - 100_000_00));
  });

  it('simular una compra baja la capacidad', async () => {
    await addRule('Sueldo', 'income', 1_000_000_00, 28);
    const before = await buildCashflow();
    const after = await buildCashflow(purchaseFlows(300_000_00, 3, today(), 'Notebook'));
    expect(before.capacity - after.capacity).toBeGreaterThanOrEqual(100_000_00);
    expect(after.projection.days.at(-1)!.balance).toBe(before.projection.days.at(-1)!.balance - 300_000_00);
  });

  it('gasto variable automático: promedio de gastos manuales de los últimos 3 meses', async () => {
    const cat = (await categoriesRepo.list()).find((c) => c.name === 'Supermercado')!;
    for (const back of [35, 65, 95]) {
      await createTx({ type: 'expense', date: addDays(today(), -back), amount: 300_000_00, accountId: galicia, categoryId: cat.id, description: '', merchant: '', notes: '' });
    }
    const v = await variableEstimate();
    expect(v.mode).toBe('auto');
    expect(v.hasHistory).toBe(true);
    expect(v.monthly).toBeGreaterThan(0);
  });

  it('avisa cuando no hay historial de gasto variable', async () => {
    const r = await buildCashflow();
    expect(r.warnings.some((w) => w.includes('gastos variables'))).toBe(true);
  });
});
