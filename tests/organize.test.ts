import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB, getDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { accountsRepo } from '../src/modules/accounts/service';
import { categoriesRepo, seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { createTx, getTx } from '../src/modules/transactions/service';
import { ruleMatches, findRule, groupByMerchant, suggestPattern, type MatchRule } from '../src/core/categorize';
import { makeSuggester } from '../src/core/importing';
import {
  saveCategoryRule, listCategoryRules, organizeGroups, applyAllRules, undoRecategorize, applyRule, othersCount, ruleFor, periodFrom, RuleError,
} from '../src/modules/organize/service';
import { recategorizeBulk } from '../src/modules/transactions/service';
import { prepareReview } from '../src/modules/importer/service';
import { autoMap, extractRows } from '../src/core/importing';
import { today, addDays } from '../src/core/dates';
import { historyOf } from '../src/data/audit';

const R = (p: Partial<MatchRule>): MatchRule => ({ id: p.pattern ?? 'x', pattern: 'X', match: 'contains', kind: 'expense', categoryId: 'c', accountId: null, active: true, ...p });

describe('reglas (lógica)', () => {
  it('busca palabras completas, sin tildes ni mayúsculas', () => {
    expect(ruleMatches(R({ pattern: 'carrefour' }), 'MERPAGO*CARREFOUR 12345')).toBe(true);
    expect(ruleMatches(R({ pattern: 'CAR' }), 'CARREFOUR')).toBe(false);
    expect(ruleMatches(R({ pattern: 'farmacia' }), 'Farmacía del Pueblo')).toBe(true);
    expect(ruleMatches(R({ pattern: 'PAGO', match: 'starts' }), 'PAGO TARJETA')).toBe(true);
    expect(ruleMatches(R({ pattern: 'TARJETA', match: 'starts' }), 'PAGO TARJETA')).toBe(false);
  });
  it('gana la regla de la cuenta y la más específica', () => {
    const rules = [R({ id: 'a', pattern: 'UBER', categoryId: 'transporte' }), R({ id: 'b', pattern: 'UBER EATS', categoryId: 'delivery' }), R({ id: 'c', pattern: 'UBER', categoryId: 'trabajo', accountId: 'visa' })];
    expect(findRule(rules, 'UBER EATS PENDING', 'expense')?.id).toBe('b');
    expect(findRule(rules, 'UBER TRIP', 'expense')?.id).toBe('a');
    expect(findRule(rules, 'UBER TRIP', 'expense', 'visa')?.id).toBe('c');
    expect(findRule(rules, 'UBER TRIP', 'income')).toBeNull();
    expect(findRule([R({ pattern: 'UBER', active: false })], 'UBER', 'expense')).toBeNull();
  });
  it('agrupa por comercio, los más repetidos primero', () => {
    const it = (id: string, description: string, amount = 100) => ({ id, description, kind: 'expense' as const, amount, date: `2026-11-0${id}`, categoryId: null });
    const g = groupByMerchant([it('1', 'MERPAGO*CARREFOUR 111'), it('2', 'CAFE LA PLAZA'), it('3', 'MERPAGO*CARREFOUR 222'), it('4', 'CARREFOUR EXPRESS')]);
    expect(suggestPattern('MERPAGO*CARREFOUR 111')).toBe('CARREFOUR');
    expect(g[0].pattern).toBe('CARREFOUR');
    expect(g[0].items.length).toBe(2);
    expect(g[0].label).toMatch(/CARREFOUR/);
  });
  it('el sugeridor del importador usa primero las reglas', () => {
    const cats = [{ id: 'super', name: 'Supermercado', kind: 'expense' as const }, { id: 'salidas', name: 'Salidas', kind: 'expense' as const }];
    const s = makeSuggester([{ description: 'CARREFOUR', categoryId: 'salidas', kind: 'expense' }], cats, (d) => (d.includes('CARREFOUR') ? 'super' : null));
    expect(s('CARREFOUR', 'expense')).toEqual({ categoryId: 'super', source: 'regla' });
  });
});

let n = 0;
let acc: string, other: string, sup: string, del: string, sueldo: string;
beforeEach(async () => {
  setDB(new FinanceDB(`org-${++n}`));
  await getDB().open();
  await loadSettings();
  await seedCategoriesIfNeeded();
  acc = (await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 1_000_000_00, openingDate: addDays(today(), -400), color: '#000', order: 0, archived: false, notes: '' })).id;
  const cats = await categoriesRepo.list();
  const id = (nm: string) => cats.find((c) => c.name === nm)!.id;
  other = id('Otros gastos'); sup = id('Supermercado'); del = id('Delivery'); sueldo = cats.find((c) => c.kind === 'income')!.id;
});
const spend = (description: string, days: number, categoryId = other, amount = 10_000_00) =>
  createTx({ type: 'expense', date: addDays(today(), -days), amount, accountId: acc, categoryId, description, merchant: '', notes: '' });

describe('ordenar movimientos (servicio)', () => {
  it('agrupa los "Otros", recategoriza en lote con auditoría y se deshace', async () => {
    const a = await spend('MERPAGO*CARREFOUR 1', 5);
    await spend('MERPAGO*CARREFOUR 2', 40);
    await spend('PEDIDOSYA 99', 3);
    await spend('CARREFOUR MAXI', 2, sup); // ya ordenado: no aparece en "Otros"
    const g = await organizeGroups('others', periodFrom(12));
    expect(g.map((x) => [x.pattern, x.items.length])).toEqual([['CARREFOUR', 2], ['PEDIDOSYA', 1]]);
    expect(await othersCount(3)).toBe(3);
    const prev = await recategorizeBulk(g[0].items.map((i) => i.id), sup);
    expect(prev.size).toBe(2);
    const t = await getTx(a.id);
    expect(t!.postings.find((p) => p.categoryId)!.categoryId).toBe(sup);
    expect(t!.tx.rev).toBe(2);
    expect((await historyOf('transactions', a.id)).length).toBe(2);
    await undoRecategorize(prev);
    expect((await getTx(a.id))!.postings.find((p) => p.categoryId)!.categoryId).toBe(other);
  });
  it('no deja poner una categoría de ingreso a un gasto', async () => {
    const a = await spend('X', 1);
    await expect(recategorizeBulk([a.id], sueldo)).rejects.toThrow();
  });
  it('las reglas se guardan normalizadas, sin duplicar, y ordenan lo que está en "Otros"', async () => {
    await expect(saveCategoryRule({ pattern: 'ab', match: 'contains', kind: 'expense', categoryId: sup, accountId: null })).rejects.toBeInstanceOf(RuleError);
    const r = await saveCategoryRule({ pattern: 'Carrefour', match: 'contains', kind: 'expense', categoryId: del, accountId: null });
    const r2 = await saveCategoryRule({ pattern: 'CARREFOUR', match: 'contains', kind: 'expense', categoryId: sup, accountId: null });
    expect(r2.id).toBe(r.id);
    expect((await listCategoryRules()).map((x) => [x.pattern, x.categoryId])).toEqual([['CARREFOUR', sup]]);
    await saveCategoryRule({ pattern: 'pedidosya', match: 'contains', kind: 'expense', categoryId: del, accountId: null });
    await spend('MERPAGO*CARREFOUR 1', 5);
    await spend('PEDIDOSYA 99', 3);
    await spend('KIOSCO', 3);
    await spend('CARREFOUR', 1, del); // categoría elegida a mano: applyAll solo toca "Otros"
    const prev = await applyAllRules();
    expect(prev.size).toBe(2);
    expect(await othersCount(3)).toBe(1);
    expect((await ruleFor('Compra CARREFOUR', 'expense', acc))?.categoryId).toBe(sup);
    const rule = (await listCategoryRules()).find((x) => x.pattern === 'CARREFOUR')!;
    const all = await applyRule(rule, 'all'); // con "todos" también corrige lo ya categorizado
    expect(all.size).toBe(1);
  });
  it('el importador sugiere con las reglas', async () => {
    await saveCategoryRule({ pattern: 'LA PLAZA', match: 'contains', kind: 'expense', categoryId: del, accountId: null });
    const d = (k: number) => addDays(today(), -k).split('-').reverse().join('/');
    const t = [['Fecha', 'Descripción', 'Importe'], [d(1), 'CAFE LA PLAZA', '-3.000,00']];
    const acct = (await accountsRepo.get(acc))!;
    const r = (await prepareReview(acct, extractRows(t, autoMap(t)).rows)).rows;
    expect(r[0].categoryId).toBe(del);
    expect(r[0].suggested).toBe('regla');
  });
});
