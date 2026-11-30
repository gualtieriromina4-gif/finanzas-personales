import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { accountsRepo } from '../src/modules/accounts/service';
import { categoriesRepo, seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { accountBalances, createTx } from '../src/modules/transactions/service';
import { prepareReview, commitImport, undoBatch, applyToSimilar } from '../src/modules/importer/service';
import { autoMap, extractRows, type Table } from '../src/core/importing';
import { today, addDays } from '../src/core/dates';
import type { Account } from '../src/modules/accounts/model';

let n = 0;
let acc: Account;
let fb: { expense: string; income: string };
const d = (k: number) => addDays(today(), -k).split('-').reverse().join('/');
beforeEach(async () => {
  const db = new FinanceDB(`imp-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
  await seedCategoriesIfNeeded();
  acc = await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 1_000_000_00, openingDate: addDays(today(), -10), color: '#000', order: 0, archived: false, notes: '' });
  const cats = await categoriesRepo.list();
  fb = { expense: cats.find((c) => c.name === 'Otros gastos')!.id, income: cats.find((c) => c.name === 'Otros ingresos')!.id };
});

const file = (): Table => [
  ['Fecha', 'Descripción', 'Importe'],
  [d(2), 'COMPRA CARREFOUR 123456', '-25.000,00'],
  [d(2), 'IMP.DEB.LEY 25413', '-150,00'],
  [d(1), 'CAFE LA PLAZA', '-3.000,00'],
  [d(1), 'CAFE LA PLAZA', '-3.000,00'],
  [d(20), 'COMPRA VIEJA', '-1.000,00'],
];

async function review() {
  const t = file();
  return prepareReview(acc, extractRows(t, autoMap(t)).rows);
}

describe('importación', () => {
  it('clasifica, importa, detecta reimportación y deshace', async () => {
    const r = await review();
    expect(r.map((x) => x.status)).toEqual(['new', 'new', 'new', 'new', 'before_opening']);
    expect(r[0].suggested).toBe('palabra clave');
    expect(r[2].fp).not.toBe(r[3].fp); // dos cafés iguales el mismo día son dos movimientos
    const res = await commitImport(acc, 'nov.csv', r, fb);
    expect(res.created).toBe(4);
    expect((await accountBalances([acc])).get(acc.id)).toBe(1_000_000_00 - 31_150_00);
    const again = await review();
    expect(again.slice(0, 4).every((x) => x.status === 'duplicate' && !x.include)).toBe(true);
    expect(await undoBatch(res.batch)).toBe(4);
    expect((await accountBalances([acc])).get(acc.id)).toBe(1_000_000_00);
    expect((await review())[0].status).toBe('new');
  });
  it('posible duplicado de algo cargado a mano', async () => {
    await createTx({ type: 'expense', date: addDays(today(), -3), amount: 25_000_00, accountId: acc.id, categoryId: fb.expense, description: 'Súper', merchant: '', notes: '' });
    const r = await review();
    expect(r[0].status).toBe('possible');
    expect(r[0].match).toContain('Súper');
    expect(r[0].include).toBe(false);
  });
  it('movimientos anteriores al saldo inicial: ajusta el saldo inicial y el saldo de hoy no cambia', async () => {
    const r = await review();
    r[4].include = true;
    const res = await commitImport(acc, 'x.csv', r, fb);
    const a2 = (await accountsRepo.get(acc.id))!;
    expect(a2.openingDate).toBe(addDays(today(), -20));
    expect(a2.openingBalance).toBe(1_000_000_00 + 1_000_00);
    expect((await accountBalances([a2])).get(acc.id)).toBe(1_000_000_00 - 31_150_00);
    await undoBatch(res.batch);
    const a3 = (await accountsRepo.get(acc.id))!;
    expect([a3.openingBalance, a3.openingDate]).toEqual([acc.openingBalance, acc.openingDate]);
  });
  it('aplicar categoría a similares', async () => {
    const r = await review();
    const n2 = applyToSimilar(r, r[2], fb.expense, new Set());
    expect(n2).toBe(1);
    expect(r[3].categoryId).toBe(fb.expense);
  });
});
