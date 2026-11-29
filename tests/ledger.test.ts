import { describe, it, expect, beforeEach } from 'vitest';
import { buildPostings, isBalanced, LedgerError } from '../src/core/ledger';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { historyOf } from '../src/data/audit';
import { accountsRepo, accountSummary } from '../src/modules/accounts/service';
import { createTx, updateTx, removeTx, restoreTx, accountBalances, accountLedger, categoryTotals, listTx } from '../src/modules/transactions/service';
import { categoriesRepo, seedCategoriesIfNeeded, buildTree } from '../src/modules/categories/service';
import { ratesRepo } from '../src/modules/fx/service';
import type { Account } from '../src/modules/accounts/model';

describe('buildPostings', () => {
  it('gasto: cuenta −, categoría +, balanceado', () => {
    const p = buildPostings({ type: 'expense', date: '2026-11-01', amount: 1000, accountId: 'a', categoryId: 'c' }, 'ARS');
    expect(p.map((x) => x.amount)).toEqual([-1000, 1000]);
    expect(isBalanced(p)).toBe(true);
  });
  it('ingreso: cuenta +, categoría −', () => {
    const p = buildPostings({ type: 'income', date: '2026-11-01', amount: 500, accountId: 'a', categoryId: 'c' }, 'ARS');
    expect(p.map((x) => x.amount)).toEqual([500, -500]);
  });
  it('transferencia entre monedas exige importe recibido', () => {
    expect(() => buildPostings({ type: 'transfer', date: '2026-11-01', amount: 120_000_000, accountId: 'a', toAccountId: 'b' }, 'ARS', 'USD')).toThrow(LedgerError);
    const p = buildPostings({ type: 'transfer', date: '2026-11-01', amount: 120_000_000, accountId: 'a', toAccountId: 'b', toAmount: 100_000 }, 'ARS', 'USD');
    expect(p.map((x) => [x.amount, x.currency])).toEqual([[-120_000_000, 'ARS'], [100_000, 'USD']]);
  });
  it('valida errores comunes', () => {
    expect(() => buildPostings({ type: 'expense', date: '2026-11-01', amount: 0, accountId: 'a', categoryId: 'c' }, 'ARS')).toThrow();
    expect(() => buildPostings({ type: 'expense', date: '2026-11-01', amount: 10, accountId: 'a' }, 'ARS')).toThrow();
    expect(() => buildPostings({ type: 'transfer', date: '2026-11-01', amount: 10, accountId: 'a', toAccountId: 'a' }, 'ARS')).toThrow();
  });
});

let n = 0;
async function acc(name: string, extra: Partial<Account> = {}): Promise<Account> {
  return accountsRepo.create({
    name, subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 0, openingDate: '2026-01-01',
    color: '#000', order: 0, archived: false, notes: '', ...extra,
  });
}
const base = { description: '', merchant: '', notes: '' };

beforeEach(async () => {
  const db = new FinanceDB(`ledger-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
});

describe('libro mayor (servicio)', () => {
  it('saldos, tarjetas como deuda, edición, borrado lógico y auditoría', async () => {
    await seedCategoriesIfNeeded();
    const cats = await categoriesRepo.list();
    const tree = buildTree(cats, 'expense');
    const supermercado = tree.find((t) => t.category.name === 'Alimentación')!.children.find((c) => c.name === 'Supermercado')!;
    const sueldo = buildTree(cats, 'income')[0].children[0];

    const galicia = await acc('Galicia', { openingBalance: 100_000_00 });
    const visa = await acc('Visa', { subtype: 'card', kind: 'liability' });

    await createTx({ ...base, type: 'income', date: '2026-11-05', amount: 900_000_00, accountId: galicia.id, categoryId: sueldo.id });
    const super1 = await createTx({ ...base, type: 'expense', date: '2026-11-10', amount: 50_000_00, accountId: galicia.id, categoryId: supermercado.id, merchant: 'Vea' });
    await createTx({ ...base, type: 'expense', date: '2026-11-12', amount: 30_000_00, accountId: visa.id, categoryId: supermercado.id });
    await createTx({ ...base, type: 'transfer', date: '2026-11-20', amount: 30_000_00, accountId: galicia.id, toAccountId: visa.id });

    let b = await accountBalances([galicia, visa]);
    expect(b.get(galicia.id)).toBe(100_000_00 + 900_000_00 - 50_000_00 - 30_000_00);
    expect(b.get(visa.id)).toBe(0); // deuda cancelada

    // Saldo a una fecha pasada
    b = await accountBalances([galicia, visa], '2026-11-15');
    expect(b.get(visa.id)).toBe(30_000_00);

    // Editar importe
    await updateTx(super1.id, { ...base, type: 'expense', date: '2026-11-10', amount: 55_000_00, accountId: galicia.id, categoryId: supermercado.id, merchant: 'Vea' });
    const totals = await categoryTotals('2026-11-01', '2026-11-30');
    expect(totals.find((t) => t.categoryId === supermercado.id)!.amount).toBe(85_000_00);

    // Borrar y restaurar
    await removeTx(super1.id);
    expect((await listTx('2026-11-01', '2026-11-30')).length).toBe(3);
    expect((await accountBalances([galicia])).get(galicia.id)).toBe(970_000_00);
    await restoreTx(super1.id);
    expect((await accountBalances([galicia])).get(galicia.id)).toBe(915_000_00);
    expect((await historyOf('transactions', super1.id)).map((h) => h.action)).toEqual(['create', 'update', 'delete', 'restore']);

    // Ledger con saldo acumulado
    const ledger = await accountLedger(galicia);
    expect(ledger[0].balance).toBe(915_000_00);
    expect(ledger[ledger.length - 1].balance).toBe(1_000_000_00);
  });

  it('cuentas en dólares se valúan con la cotización', async () => {
    const pesos = await acc('Galicia', { openingBalance: 2_000_000_00 });
    const usd = await acc('Caja USD', { currency: 'USD' });
    await createTx({ ...base, type: 'transfer', date: '2026-11-02', amount: 1_200_000_00, accountId: pesos.id, toAccountId: usd.id, toAmount: 1_000_00 });
    let s = await accountSummary();
    expect(s.missingRate).toBe(true);
    await ratesRepo.create({ date: '2026-11-01', currency: 'USD', type: 'mep', rate: 1_250_00, notes: '' });
    s = await accountSummary();
    expect(s.missingRate).toBe(false);
    expect(s.totalsARS.liquid).toBe(800_000_00 + 1_250_000_00);
  });
});
