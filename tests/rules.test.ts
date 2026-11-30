import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { accountsRepo, accountSummary } from '../src/modules/accounts/service';
import { seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { seedHolidaysIfNeeded, invalidateHolidays } from '../src/modules/holidays/service';
import { agenda, confirmOccurrence, skipOccurrence, reopenOccurrence, rulesRepo } from '../src/modules/rules/service';
import { parsePack, resolvePack, importPack, type RulesPack } from '../src/modules/rules/pack';
import { listTx } from '../src/modules/transactions/service';

let n = 0;
beforeEach(async () => {
  const db = new FinanceDB(`rules-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
  invalidateHolidays();
  await seedCategoriesIfNeeded();
  await seedHolidaysIfNeeded();
  for (const name of ['Galicia', 'Banco Nación']) {
    await accountsRepo.create({ name, subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 0, openingDate: '2026-01-01', color: '#000', order: 0, archived: false, notes: '' });
  }
});

const pack: RulesPack = {
  app: 'finanzas-personales', kind: 'rules-pack', version: 1,
  rules: [
    { key: 'sueldo', name: 'Mi sueldo', type: 'income', account: 'galicia', category: 'Sueldos › Mi sueldo', amount: 1_900_000_00, amountFrom: '2026-12', dayRule: { kind: 'business', n: 4 }, frequency: { kind: 'monthly', every: 1 }, startMonth: '2026-12', endMonth: null, adjustment: null },
    { key: 'sac', name: 'Aguinaldo', type: 'income', account: 'Galicia', category: 'Aguinaldo', amount: 0, amountFrom: '2026-12', dayRule: { kind: 'fixed', day: 18, shift: 'previous' }, frequency: { kind: 'months', months: [6, 12] }, startMonth: '2026-12', endMonth: null, adjustment: { kind: 'linked', ruleId: '', ratio: 0.5, rule: 'sueldo' } },
    { key: 'alq', name: 'Alquiler', type: 'expense', account: 'Galicia', category: 'Vivienda › Alquiler', amount: 393_000_00, amountFrom: '2026-10', dayRule: { kind: 'fixed', day: 10, shift: 'next' }, frequency: { kind: 'monthly', every: 1 }, startMonth: '2026-12', endMonth: '2027-05', adjustment: { kind: 'index', index: 'ICL', everyMonths: 4, anchor: '2025-02' } },
    { key: 'gar', name: 'Garantía', type: 'expense', account: 'Galicia', category: 'Vivienda › Garantía', amount: 0, amountFrom: '2026-02', dayRule: { kind: 'fixed', day: 10, shift: 'next' }, frequency: { kind: 'months', months: [2] }, startMonth: '2027-02', endMonth: '2027-05', adjustment: { kind: 'deposit', ruleId: '', currentDeposit: 300_000_00, rule: 'alq' } },
  ],
};

describe('reglas: plantilla, agenda y confirmación', () => {
  it('importa la plantilla resolviendo nombres y vínculos', async () => {
    const res = await resolvePack(parsePack(JSON.parse(JSON.stringify(pack))));
    expect(res.errors).toEqual([]);
    expect(await importPack(res)).toBe(4);
    const items = await agenda('2026-12-01', '2027-02-28');
    const dec = items.filter((i) => i.occ.period === '2026-12').map((i) => [i.rule.name, i.occ.date, i.occ.amount]);
    expect(dec).toEqual([
      ['Mi sueldo', '2026-12-04', 1_900_000_00],
      ['Alquiler', '2026-12-10', 393_000_00],
      ['Aguinaldo', '2026-12-18', 950_000_00],
    ]);
    const gar = items.find((i) => i.rule.name === 'Garantía')!;
    expect(gar.occ.amount).toBe(Math.round(393_000_00 * 1.02 ** 4) - 300_000_00);
  });

  it('informa cuentas o categorías que no existen', async () => {
    const bad = { ...pack, rules: [{ ...pack.rules[0], account: 'Brubank' }] };
    const res = await resolvePack(bad);
    expect(res.errors[0]).toContain('Brubank');
  });

  it('confirmar crea el movimiento real; el importe nuevo se propaga; deshacer lo elimina', async () => {
    await importPack(await resolvePack(pack));
    let items = await agenda('2026-12-01', '2026-12-31');
    const sueldo = items.find((i) => i.rule.name === 'Mi sueldo')!;
    const galicia = sueldo.rule.accountId;
    await confirmOccurrence(sueldo, { amount: 2_000_000_00, date: '2026-12-04', accountId: galicia, applyForward: true });

    items = await agenda('2026-12-01', '2027-06-30');
    expect(items.find((i) => i.occ.key === sueldo.occ.key)!.status).toBe('confirmed');
    expect(items.find((i) => i.rule.name === 'Mi sueldo' && i.occ.period === '2027-01')!.occ.amount).toBe(2_000_000_00);
    // Aguinaldo de junio sigue al sueldo nuevo
    expect(items.find((i) => i.rule.name === 'Aguinaldo' && i.occ.period === '2027-06')!.occ.amount).toBe(1_000_000_00);
    const txs = await listTx('2026-12-01', '2026-12-31');
    expect(txs).toHaveLength(1);
    expect(txs[0].tx.source).toBe('rule');
    expect((await accountSummary()).totalsARS.liquid).toBe(2_000_000_00);

    const confirmed = items.find((i) => i.occ.key === sueldo.occ.key)!;
    await reopenOccurrence(confirmed);
    expect((await listTx('2026-12-01', '2026-12-31'))).toHaveLength(0);
    items = await agenda('2026-12-01', '2026-12-31');
    expect(items.find((i) => i.occ.key === sueldo.occ.key)!.status).not.toBe('confirmed');
  });

  it('confirmar la garantía actualiza el depósito vigente', async () => {
    await importPack(await resolvePack(pack));
    const items = await agenda('2027-02-01', '2027-02-28');
    const gar = items.find((i) => i.rule.name === 'Garantía')!;
    await confirmOccurrence(gar, { amount: gar.occ.amount!, date: gar.occ.date, accountId: gar.rule.accountId, applyForward: false });
    const r = (await rulesRepo.list()).find((x) => x.name === 'Garantía')!;
    expect(r.adjustment).toMatchObject({ kind: 'deposit', currentDeposit: Math.round(393_000_00 * 1.02 ** 4) });
  });

  it('omitir no crea movimiento', async () => {
    await importPack(await resolvePack(pack));
    const items = await agenda('2026-12-01', '2026-12-31');
    await skipOccurrence(items[0]);
    expect((await agenda('2026-12-01', '2026-12-31'))[0].status).toBe('skipped');
    expect(await listTx('2026-12-01', '2026-12-31')).toHaveLength(0);
  });
});
