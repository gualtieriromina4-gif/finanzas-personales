import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { today, addDays } from '../src/core/dates';
import { accountsRepo } from '../src/modules/accounts/service';
import { seedCategoriesIfNeeded, categoriesRepo } from '../src/modules/categories/service';
import { seedHolidaysIfNeeded, invalidateHolidays } from '../src/modules/holidays/service';
import { createCard, createPlan, syncInstallments, futureInstallments, cancelPlan, deletePlan, cardOverview, listCards, suggestFirstStatement, statementInfo } from '../src/modules/cards/service';
import { cardsFlowProvider } from '../src/modules/cards/flows';
import { listTx, accountBalances } from '../src/modules/transactions/service';

let n = 0;
let galicia: string;
let catId: string;
beforeEach(async () => {
  const db = new FinanceDB(`cards-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
  invalidateHolidays();
  await seedCategoriesIfNeeded();
  await seedHolidaysIfNeeded();
  galicia = (await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 1_000_000_00, openingDate: '2026-01-01', color: '#000', order: 0, archived: false, notes: '' })).id;
  catId = (await categoriesRepo.list()).find((c) => c.name === 'Ropa')!.id;
});

async function visa() {
  await createCard({ name: 'Visa Galicia', bank: 'Galicia', network: 'Visa', last4: '1234', limit: 2_000_000_00, closingDay: 24, dueDay: 5, paymentAccountId: galicia, openingDebt: 0, color: '#000', notes: '' });
  return (await listCards())[0];
}

describe('cuotas en tarjeta', () => {
  it('genera cada cuota cuando cierra su resumen, sin duplicar', async () => {
    const cw = await visa();
    await createPlan({ cardId: cw.card.id, date: '2026-11-20', merchant: 'Zara', description: 'Campera', categoryId: catId, total: 90_000_00, count: 3, firstStatement: '2026-11', cancel: null, notes: '' });
    await syncInstallments('2026-11-29');
    let txs = (await listTx('2026-01-01', '2027-12-31')).filter((t) => t.tx.source === 'installment');
    expect(txs.map((t) => [t.tx.date, t.tx.description])).toEqual([['2026-11-20', 'Campera — Cuota 1/3']]);
    await syncInstallments('2026-12-24');
    await syncInstallments('2026-12-24'); // idempotente
    txs = (await listTx('2026-01-01', '2027-12-31')).filter((t) => t.tx.source === 'installment');
    expect(txs).toHaveLength(2);
    expect(txs[0].tx.date).toBe('2026-12-24');
    const fut = await futureInstallments(cw.card.id, '2026-12-24');
    expect([...fut.entries()]).toEqual([['2027-01', 30_000_00]]);
  });

  it('cancelación anticipada: una sola línea por el saldo, las cuotas posteriores no se generan', async () => {
    const cw = await visa();
    const p = await createPlan({ cardId: cw.card.id, date: '2026-11-20', merchant: 'Frávega', description: 'Heladera', categoryId: catId, total: 600_000_00, count: 6, firstStatement: '2026-11', cancel: null, notes: '' });
    await syncInstallments('2026-12-24');
    await cancelPlan(p.id, { statement: '2026-12', date: '2026-12-20', amount: 380_000_00 });
    await syncInstallments('2027-12-31');
    const txs = (await listTx('2026-01-01', '2027-12-31')).filter((t) => t.tx.source === 'installment');
    const descs = txs.map((t) => t.tx.description).sort();
    expect(descs).toEqual(['Heladera — Cancelación anticipada (4 cuotas)', 'Heladera — Cuota 1/6', 'Heladera — Cuota 2/6']);
    const total = txs.reduce((a, t) => a + Math.abs(t.postings.find((x) => x.accountId)!.amount), 0);
    expect(total).toBe(100_000_00 * 2 + 380_000_00);
  });

  it('borrar el plan elimina sus cuotas registradas', async () => {
    const cw = await visa();
    const p = await createPlan({ cardId: cw.card.id, date: '2026-11-20', merchant: 'X', description: 'Y', categoryId: catId, total: 30_000_00, count: 3, firstStatement: '2026-11', cancel: null, notes: '' });
    await syncInstallments('2026-11-29');
    await deletePlan(p.id);
    expect((await listTx('2026-01-01', '2027-12-31'))).toHaveLength(0);
    expect((await accountBalances([cw.account])).get(cw.account.id)).toBe(0);
  });

  it('resumen, disponible y pago desde la Agenda', async () => {
    const cw = await visa();
    const t = today();
    const first = await suggestFirstStatement(cw.card, t);
    await createPlan({ cardId: cw.card.id, date: t, merchant: 'Tienda', description: 'TV', categoryId: catId, total: 1_200_000_00, count: 12, firstStatement: first, cancel: null, notes: '' });
    const ov = await cardOverview(cw);
    expect(ov.debt).toBe(100_000_00);
    expect(ov.futureTotal).toBe(1_100_000_00);
    expect(ov.available).toBe(2_000_000_00 - 1_200_000_00);
    expect(ov.open.estimate).toBe(100_000_00);
    const flows = await cardsFlowProvider.list(addDays(t, -62), addDays(t, 120));
    expect(flows[0]).toMatchObject({ amount: 100_000_00, estimated: true, direction: 'out' });
    expect(flows.length).toBeGreaterThanOrEqual(3);
    // Pagar
    await cardsFlowProvider.confirm(flows[0], { amount: 100_000_00, date: t, accountId: galicia, applyForward: false });
    expect((await accountBalances([cw.account])).get(cw.account.id)).toBe(0);
    const si = await statementInfo(cw, first);
    expect(si.charges).toBe(100_000_00);
  });
});

describe('deuda inicial cargada después del cierre', () => {
  it('es el saldo del resumen ya cerrado: se paga en su vencimiento', async () => {
    await createCard({ name: 'Visa', bank: 'Galicia', network: 'Visa', last4: '', limit: 9_000_000_00, closingDay: 26, dueDay: 4, paymentAccountId: galicia, openingDebt: 79_694_83, color: '#000', notes: '' });
    const cw = (await listCards())[0];
    await accountsRepo.update(cw.account.id, { openingDate: '2026-12-01' });
    const acc = (await accountsRepo.get(cw.account.id))!;
    const nov = await statementInfo({ ...cw, account: acc }, '2026-11', acc);
    expect(nov.closing).toBe('2026-11-26');
    expect(nov.due).toBe('2026-12-04');
    expect(nov.dueAmount).toBe(79_694_83);
    const dec = await statementInfo({ ...cw, account: acc }, '2026-12', acc);
    expect(dec.dueAmount).toBe(79_694_83); // sigue siendo deuda al cierre de diciembre si no se paga
  });
});
