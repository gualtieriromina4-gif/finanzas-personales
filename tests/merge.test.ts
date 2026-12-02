import { describe, it, expect } from 'vitest';
import { FinanceDB, setDB, getDB } from '../src/data/db';
import { loadSettings, setSetting, getSettings } from '../src/data/settings';
import { createBackup } from '../src/data/backup';
import { planMerge } from '../src/data/merge';
import { accountsRepo } from '../src/modules/accounts/service';
import { categoriesRepo, seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { seedHolidaysIfNeeded, invalidateHolidays } from '../src/modules/holidays/service';
import { agenda, confirmOccurrence } from '../src/modules/rules/service';
import { parsePack, resolvePack, importPack, type RulesPack } from '../src/modules/rules/pack';
import { createTx, updateTx, getTx, removeTx, listTx } from '../src/modules/transactions/service';
import { toView } from '../src/modules/transactions/model';

let n = 0;
async function device(): Promise<FinanceDB> {
  const db = new FinanceDB(`merge-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
  invalidateHolidays();
  await seedCategoriesIfNeeded();
  await seedHolidaysIfNeeded();
  await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 0, openingDate: '2026-01-01', color: '#000', order: 0, archived: false, notes: '' });
  await importPack(await resolvePack(parsePack(JSON.parse(JSON.stringify(pack)))));
  return db;
}
const use = async (db: FinanceDB) => {
  setDB(db);
  await loadSettings();
  invalidateHolidays();
};
const pack: RulesPack = {
  app: 'finanzas-personales', kind: 'rules-pack', version: 1,
  rules: [{ key: 'sueldo', name: 'Mi sueldo', type: 'income', account: 'Galicia', category: 'Sueldos › Mi sueldo', amount: 1_900_000_00, amountFrom: '2026-12', dayRule: { kind: 'business', n: 4 }, frequency: { kind: 'monthly', every: 1 }, startMonth: '2026-12', endMonth: null, adjustment: null }],
};
const galicia = async () => (await accountsRepo.list()).find((a) => a.name === 'Galicia')!.id;
const cat = async (name: string) => (await categoriesRepo.list()).find((c) => c.name === name)!.id;
const spend = async (description: string, amount: number, date = '2026-11-20') =>
  createTx({ type: 'expense', date, amount, accountId: await galicia(), categoryId: await cat('Supermercado'), description, merchant: '', notes: '' });
const confirmSueldo = async () => {
  const it = (await agenda('2026-12-01', '2026-12-31')).find((i) => i.rule.name === 'Mi sueldo')!;
  await confirmOccurrence(it, { amount: 1_900_000_00, date: it.occ.date, accountId: it.rule.accountId, applyForward: false });
};

describe('combinar backups entre dos dispositivos', () => {
  it('suma lo de cada lado sin duplicar cuentas, categorías, reglas ni el sueldo confirmado en los dos', async () => {
    const phone = await device();
    await spend('Súper del celular', 10_000_00);
    await confirmSueldo();
    await setSetting('theme', 'dark');
    const backup = JSON.parse(JSON.stringify(await createBackup()));

    await device();
    await setSetting('theme', 'light');
    await accountsRepo.update(await galicia(), { openingBalance: 9_000_000_00 });
    await spend('Súper de la PC', 20_000_00);
    await confirmSueldo();
    void phone;

    const plan = await planMerge(backup);
    expect(plan.unified.accounts).toEqual(['Galicia']);
    expect(plan.unified.rules).toEqual(['Mi sueldo']);
    expect(plan.unified.categories!.length).toBeGreaterThan(20);
    await plan.apply();

    expect((await accountsRepo.list()).map((a) => a.name)).toEqual(['Galicia']);
    const names = (await categoriesRepo.list()).map((c) => `${c.kind}|${c.parentId}|${c.name}`);
    expect(new Set(names).size).toBe(names.length);
    const txs = (await listTx('2026-11-01', '2026-12-31')).map(toView);
    expect(txs.map((t) => t.tx.description).sort()).toEqual(['Mi sueldo', 'Súper de la PC', 'Súper del celular']);
    // Todo quedó apuntando a la cuenta y las categorías de la PC
    const g = await galicia();
    expect(txs.every((t) => t.accountId === g)).toBe(true);
    expect(txs.find((t) => t.tx.description === 'Súper del celular')!.categoryId).toBe(await cat('Supermercado'));
    expect(getSettings().theme).toBe('light');
    // La cuenta editada en la PC no la pisa la recién creada del celular
    expect((await accountsRepo.get(g))!.openingBalance).toBe(9_000_000_00);
    // Volver a combinar el mismo backup no cambia nada
    expect((await planMerge(backup)).totals.added).toBe(0);
  });

  it('si un movimiento cambió en los dos lados, gana el más reciente; los borrados también viajan', async () => {
    const pc = await device();
    const a = await spend('Compra A', 1_000_00);
    const b = await spend('Compra B', 2_000_00);
    const base = JSON.parse(JSON.stringify(await createBackup()));

    const phone = await device();
    // El celular arranca restaurando el backup de la PC (mismos ids)
    await (await planMerge(base)).apply();
    await new Promise((r) => setTimeout(r, 5));
    await removeTx(b.id);
    const view = toView((await getTx(a.id))!);
    await new Promise((r) => setTimeout(r, 5));
    await updateTx(a.id, { type: 'expense', date: view.tx.date, amount: 1_500_00, accountId: view.accountId, categoryId: view.categoryId, description: 'Compra A (corregida)', merchant: '', notes: '' });
    const fromPhone = JSON.parse(JSON.stringify(await createBackup()));

    await use(pc);
    const plan = await planMerge(fromPhone);
    await plan.apply();
    const after = toView((await getTx(a.id))!);
    expect(after.tx.description).toBe('Compra A (corregida)');
    expect(after.amount).toBe(1_500_00);
    expect((await getTx(a.id))!.postings.filter((p) => !p.deletedAt)).toHaveLength(2);
    expect((await getTx(b.id))!.tx.deletedAt).not.toBeNull();
    void phone;
  });

  it('no toca nada si algo falla a mitad de camino', async () => {
    await device();
    const backup = JSON.parse(JSON.stringify(await createBackup()));
    const before = await getDB().table('transactions').count();
    backup.tables.accounts.push({ ...backup.tables.accounts[0], id: 'nueva', name: 'Otra', updatedAt: '2099-01-01' });
    backup.tables.transactions = [{ date: '2026-01-01', updatedAt: '2099-01-01' }]; // sin id: falla al guardar
    await expect((await planMerge(backup)).apply()).rejects.toBeTruthy();
    expect(await getDB().table('transactions').count()).toBe(before);
    expect(await accountsRepo.get('nueva')).toBeUndefined();
  });
});
