import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { registerModule, collectFlows } from '../src/app/registry';
import { today, addDays, addMonths } from '../src/core/dates';
import { accountsRepo } from '../src/modules/accounts/service';
import { seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { seedHolidaysIfNeeded, invalidateHolidays } from '../src/modules/holidays/service';
import { ratesRepo } from '../src/modules/fx/service';
import { netWorth, ensureSnapshots, snapshots } from '../src/modules/networth/service';
import { createFixedTerm, createInvestment, addValuation, investmentsFlowProvider } from '../src/modules/investments/service';
import { createLoan, loanState, loansFlowProvider, loansRepo } from '../src/modules/loans/service';
import { goalsRepo, goalViews } from '../src/modules/goals/service';
import { accountBalances, listTx } from '../src/modules/transactions/service';

beforeAll(() => {
  registerModule({ id: 'inv', name: 'i', stage: 't', flows: [investmentsFlowProvider] });
  registerModule({ id: 'loans', name: 'l', stage: 't', flows: [loansFlowProvider] });
});

let n = 0;
let galicia: string;
const t = today();
beforeEach(async () => {
  const db = new FinanceDB(`nw-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
  invalidateHolidays();
  await seedCategoriesIfNeeded();
  await seedHolidaysIfNeeded();
  galicia = (await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 3_000_000_00, openingDate: '2026-09-01', color: '#000', order: 0, archived: false, notes: '' })).id;
});

describe('patrimonio', () => {
  it('activos − pasivos, con bienes valuados y dólares', async () => {
    const auto = await accountsRepo.create({ name: 'Auto', subtype: 'vehicle', kind: 'asset', institution: '', currency: 'ARS', openingBalance: 15_000_000_00, openingDate: '2026-09-01', color: '#000', order: 1, archived: false, notes: '' });
    await addValuation(auto.id, t, 17_000_000_00);
    await accountsRepo.create({ name: 'USD', subtype: 'cash', kind: 'liquid', institution: '', currency: 'USD', openingBalance: 1_000_00, openingDate: '2026-09-01', color: '#000', order: 2, archived: false, notes: '' });
    await ratesRepo.create({ date: '2026-09-01', currency: 'USD', type: 'mep', rate: 1_200_00, notes: '' });
    const nw = await netWorth();
    expect(nw.totals.asset).toBe(17_000_000_00);
    expect(nw.totals.liquid).toBe(3_000_000_00 + 1_200_000_00);
    expect(nw.net).toBe(17_000_000_00 + 4_200_000_00);
  });

  it('cierres mensuales desde el primer saldo, inmutables', async () => {
    await ensureSnapshots();
    const s = await snapshots();
    expect(s[0].month).toBe('2026-09');
    expect(s.every((x) => x.net === 3_000_000_00)).toBe(true);
    expect(await ensureSnapshots()).toBe(0);
  });
});

describe('plazo fijo', () => {
  it('devenga interés y su vencimiento aparece como ingreso esperado', async () => {
    const pf = await createFixedTerm({ name: 'PF Galicia', fromAccountId: galicia, amount: 1_000_000_00, date: t, tna: 36.5, days: 30, payoutAccountId: galicia });
    expect((await accountBalances([(await accountsRepo.get(galicia))!])).get(galicia)).toBe(2_000_000_00);
    const flows = await collectFlows(t, addDays(t, 40));
    const f = flows.find((x) => x.providerId === 'investments')!;
    expect(f.date).toBe(addDays(t, 30));
    expect(f.amount).toBe(1_030_000_00);
    await investmentsFlowProvider.confirm(f, { amount: 1_030_000_00, date: addDays(t, 30), accountId: galicia, applyForward: false });
    expect((await accountBalances([(await accountsRepo.get(galicia))!], addDays(t, 30))).get(galicia)).toBe(3_030_000_00);
    expect((await accountsRepo.get(pf.id))!.archived).toBe(true);
  });

  it('inversión con valuación de mercado: valor = valuación + aportes posteriores', async () => {
    const cedears = await createInvestment({ name: 'CEDEARs IOL', instrument: 'cedears', currency: 'ARS', institution: 'IOL', tna: null, fromAccountId: galicia, amount: 500_000_00, date: '2026-10-01' });
    await addValuation(cedears.id, '2026-10-31', 550_000_00);
    const nw = await netWorth();
    expect(nw.items.find((i) => i.account.id === cedears.id)!.value).toBe(550_000_00);
  });
});

describe('préstamos', () => {
  it('cuotas en la agenda; pagar separa capital e interés', async () => {
    const loan = await createLoan({ name: 'Préstamo personal', color: '#000', lender: 'Galicia', principal: 1_200_000_00, tna: 60, cft: 85, count: 12, firstDue: addDays(t, 10), system: 'frances', extraPerInstallment: 0, paymentAccountId: galicia, paidBefore: 0, notes: '' });
    let st = await loanState(loan);
    expect(st.balance).toBe(1_200_000_00);
    const flows = await collectFlows(t, addMonths(t, 3));
    const first = flows.find((f) => f.providerId === 'loans')!;
    expect(first.amount).toBe(st.rows[0].installment);
    await loansFlowProvider.confirm(first, { amount: first.amount!, date: first.date, accountId: galicia, applyForward: false });
    st = await loanState(loan);
    expect(st.paidCount).toBe(1);
    expect(st.balance).toBe(st.rows[0].balanceAfter);
    const debt = (await accountBalances([(await accountsRepo.get(loan.accountId))!], addDays(t, 30))).get(loan.accountId);
    expect(debt).toBe(st.rows[0].balanceAfter);
    const txs = await listTx(t, addDays(t, 30));
    expect(txs.map((x) => x.tx.type).sort()).toEqual(['expense', 'transfer']);
  });

  it('cuotas ya pagadas antes de usar la app', async () => {
    const loan = await createLoan({ name: 'P', color: '#000', lender: 'X', principal: 600_000_00, tna: 0, cft: null, count: 6, firstDue: '2026-06-10', system: 'frances', extraPerInstallment: 0, paymentAccountId: galicia, paidBefore: 5, notes: '' });
    const st = await loanState(loan);
    expect(st.balance).toBe(100_000_00);
    expect((await accountBalances([(await accountsRepo.get(loan.accountId))!])).get(loan.accountId)).toBe(100_000_00);
  });
});

describe('objetivos', () => {
  it('avance por cuentas destinadas y por préstamo', async () => {
    const ahorro = await accountsRepo.create({ name: 'Ahorro escritura', subtype: 'wallet', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 2_000_000_00, openingDate: '2026-09-01', color: '#000', order: 3, archived: false, notes: '' });
    await goalsRepo.create({ name: 'Escritura', kind: 'savings', target: 8_000_000_00, currency: 'ARS', targetDate: addMonths(t, 12), accountIds: [ahorro.id], manualAmount: 1_000_000_00, loanId: null, priority: 1, color: '#000', notes: '', achievedAt: null });
    const loan = await createLoan({ name: 'P', color: '#000', lender: 'X', principal: 600_000_00, tna: 0, cft: null, count: 6, firstDue: '2026-06-10', system: 'frances', extraPerInstallment: 0, paymentAccountId: galicia, paidBefore: 3, notes: '' });
    await goalsRepo.create({ name: 'Cancelar préstamo', kind: 'debt', target: 0, currency: 'ARS', targetDate: null, accountIds: [], manualAmount: 0, loanId: loan.id, priority: 2, color: '#000', notes: '', achievedAt: null });
    const v = await goalViews(undefined, 1_000_000_00);
    const esc = v.find((x) => x.goal.name === 'Escritura')!;
    expect(esc.progress.current).toBe(3_000_000_00);
    expect(esc.progress.monthlyNeeded).toBe(Math.ceil(5_000_000_00 / 12));
    expect(esc.progress.status).toBe('on_track');
    const deb = v.find((x) => x.goal.name === 'Cancelar préstamo')!;
    expect(deb.progress.pct).toBeCloseTo(50, 0);
    expect(await loansRepo.list()).toHaveLength(1);
  });
});
