import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { accountsRepo } from '../src/modules/accounts/service';
import { categoriesRepo, seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { accountBalances, createTx } from '../src/modules/transactions/service';
import { prepareReview, commitImport, undoBatch, applyToSimilar } from '../src/modules/importer/service';
import type { Table as _T } from '../src/core/importing';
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
  return (await prepareReview(acc, extractRows(t, autoMap(t)).rows)).rows;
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

describe('conciliación de tarjeta', () => {
  it('cuota ya registrada, dólares a la cuenta USD y sobrantes en la app', async () => {
    const card = await accountsRepo.create({ name: 'Visa', subtype: 'card', kind: 'liability', institution: '', currency: 'ARS', openingBalance: 0, openingDate: addDays(today(), -60), color: '#000', order: 1, archived: false, notes: '' });
    const usd = await accountsRepo.create({ name: 'Visa USD', subtype: 'card', kind: 'liability', institution: '', currency: 'USD', openingBalance: 0, openingDate: addDays(today(), -60), color: '#000', order: 2, archived: false, notes: '' });
    // cuota 2/6 generada por un plan (fecha de cierre) y un gasto cargado a mano que el banco no informa
    await createTx({ type: 'expense', date: addDays(today(), -5), amount: 25_000_00, accountId: card.id, categoryId: fb.expense, description: 'Fravega (2/6)', merchant: '', notes: '', source: 'installment', sourceRef: 'plan:x:r1:2' });
    await createTx({ type: 'expense', date: addDays(today(), -20), amount: 7_777_00, accountId: card.id, categoryId: fb.expense, description: 'Cena', merchant: '', notes: '' });
    const t: Table = [
      ['Fecha', 'Descripción', 'Importe', 'Importe USD'],
      [d(40), 'FRAVEGA C.02/06', '25.000,00', ''],
      [d(10), 'NETFLIX.COM', '', '12,99'],
      [d(9), 'CAFE', '3.000,00', ''],
    ];
    const m = { ...autoMap(t), invert: true };
    const { rows, extra } = await prepareReview(card, extractRows(t, m).rows, usd);
    expect(rows.map((r) => [r.status, r.accountId === usd.id, r.installment?.n ?? null])).toEqual([
      ['duplicate', false, 2],
      ['new', true, null],
      ['new', false, null],
    ]);
    expect(extra.map((x) => x.description)).toEqual(['Cena']);
    const res = await commitImport(card, 'visa.pdf', rows, fb);
    expect(res.created).toBe(2);
    expect((await accountBalances([usd])).get(usd.id)).toBe(12_99);
    const sinUsd = await prepareReview(card, extractRows(t, m).rows, null);
    expect(sinUsd.rows[1].status).toBe('no_usd');
  });
});

describe('igualar el saldo al del banco', () => {
  it('corrige el saldo inicial por la diferencia en la fecha del banco', async () => {
    const { matchBankBalance } = await import('../src/modules/importer/service');
    const delta = await matchBankBalance(acc.id, today(), 1_000_500_00);
    expect(delta).toBe(500_00);
    expect((await accountBalances([(await accountsRepo.get(acc.id))!])).get(acc.id)).toBe(1_000_500_00);
  });
  it('si el saldo del banco es anterior al saldo inicial y no hay movimientos, pasa a ser el saldo inicial', async () => {
    const { matchBankBalance } = await import('../src/modules/importer/service');
    const d0 = addDays(today(), -20);
    await matchBankBalance(acc.id, d0, 50_000_00);
    const a = (await accountsRepo.get(acc.id))!;
    expect([a.openingBalance, a.openingDate]).toEqual([50_000_00, d0]);
    await createTx({ type: 'expense', date: today(), amount: 1_000_00, accountId: acc.id, categoryId: fb.expense, description: 'x', merchant: '', notes: '' });
    await expect(matchBankBalance(acc.id, addDays(d0, -5), 1)).rejects.toThrow(/anterior al saldo inicial/);
  });
});
