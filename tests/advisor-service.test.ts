import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings, setSetting } from '../src/data/settings';
import { accountsRepo } from '../src/modules/accounts/service';
import { seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { seedHolidaysIfNeeded, invalidateHolidays } from '../src/modules/holidays/service';
import { runAdvisor } from '../src/modules/advisor/service';

let n = 0;
beforeEach(async () => {
  const db = new FinanceDB(`adv-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
  invalidateHolidays();
  await seedCategoriesIfNeeded();
  await seedHolidaysIfNeeded();
});

describe('asesor con datos reales de la app', () => {
  it('funciona con la base vacía', async () => {
    const d = await runAdvisor();
    expect(d.situation.liquidARS).toBe(0);
    expect(d.result.layers.length).toBe(5);
  });
  it('detecta dinero sin rendir y arma capas con perfil', async () => {
    await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 6_000_000_00, openingDate: '2026-01-01', color: '#000', order: 0, archived: false, notes: '' });
    await setSetting('investorProfile', 'moderado');
    const d = await runAdvisor();
    expect(d.situation.liquidAccounts[0].cls).toBe('cuenta');
    expect(d.result.recommendations.some((r) => r.id === 'dinero-inmovilizado')).toBe(true);
    expect(d.profile?.id).toBe('moderado');
    const sum = d.result.layers.reduce((a, l) => a + l.amount, 0);
    expect(sum).toBe(d.situation.liquidARS);
  });
});
