import { describe, it, expect, beforeEach } from 'vitest';
import { parseCardStatement } from '../src/core/cardstatement';
import type { TextItem } from '../src/core/pdftext';
import { FinanceDB, setDB, getDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { accountsRepo } from '../src/modules/accounts/service';
import { seedCategoriesIfNeeded } from '../src/modules/categories/service';
import { seedHolidaysIfNeeded, invalidateHolidays } from '../src/modules/holidays/service';
import { applyStatement, matchCard } from '../src/modules/cards/statement';
import { listCards, cardOverview, syncInstallments, futureInstallments, plansRepo } from '../src/modules/cards/service';
import { accountBalances } from '../src/modules/transactions/service';

const t = (str: string, x: number, y: number, w = str.length * 5): TextItem => ({ str, x, y, w, page: 1 });
// Layout tipo Galicia (sin datos personales)
const ITEMS: TextItem[] = [
  t('Tarjeta Crédito VISA', 40, 800), t('CUIT Banco: 30-50000173-5', 400, 790),
  t('79.694,83', 69, 594, 62),
  t('29-Oct-26', 227, 572, 40), t('11-Nov-26', 284, 572, 40), t('26-Nov-26', 340, 572, 42), t('04-Dic-26', 397, 572, 41), t('30-Dic-26', 453, 572, 39), t('08-Ene-27', 510, 572, 41),
  t('PAGO MINIMO', 17, 500, 78), t('LÍMITES', 209, 500, 44),
  t('En pesos', 34, 487, 34), t('De compras en un pago y en cuotas', 227, 487, 136), t('De financiación', 417, 487, 58),
  t('$ 14.230,00', 34, 470, 60), t('$ 9.000.000,00', 227, 470, 79), t('$ 8.100.000,00', 417, 470, 77),
  t('FECHA', 40, 360), t('REFERENCIA', 100, 360), t('CUOTA', 300, 360), t('COMPROBANTE', 340, 360), t('PESOS', 470, 360, 30), t('DÓLARES', 540, 360, 38),
  t('08-11-26', 40, 340), t('K MERPAGO*SABORETTO', 100, 340), t('549359', 340, 340), t('68.900,00', 450, 340, 50),
  t('15-09-26', 40, 325), t('FRAVEGA', 100, 325), t('03/06', 300, 325), t('112233', 340, 325), t('25.000,00', 450, 325, 50),
  t('TARJETA 3132 Total Consumos de TITULAR', 60, 300, 200), t('93.900,00', 450, 300, 50),
  t('TOTAL A PAGAR', 60, 280), t('93.900,00', 450, 280, 50), t('0,00', 560, 280, 20),
];

describe('resumen de tarjeta (lectura)', () => {
  it('lee banco, red, últimos 4, límite, pago mínimo, fechas, saldo y cuotas', () => {
    const st = parseCardStatement(ITEMS);
    expect([st.bank, st.network, st.last4, st.limit, st.minimumPayment]).toEqual(['Galicia', 'Visa', '3132', 9_000_000_00, 14_230_00]);
    expect([st.closing, st.due, st.nextClosing, st.nextDue]).toEqual(['2026-11-26', '2026-12-04', '2026-12-30', '2027-01-08']);
    expect([st.balance, st.balanceUsd]).toEqual([93_900_00, 0]);
    expect(st.installments).toEqual([{ date: '2026-09-15', description: 'FRAVEGA', amount: 25_000_00, n: 3, of: 6, currency: 'ARS' }]);
  });
});

let n = 0;
let galicia: string;
beforeEach(async () => {
  setDB(new FinanceDB(`cst-${++n}`));
  await getDB().open();
  await loadSettings();
  invalidateHolidays();
  await seedCategoriesIfNeeded();
  await seedHolidaysIfNeeded();
  galicia = (await accountsRepo.create({ name: 'Galicia', subtype: 'bank', kind: 'liquid', institution: '', currency: 'ARS', openingBalance: 0, openingDate: '2026-11-01', color: '#000', order: 0, archived: false, notes: '' })).id;
});

describe('crear y actualizar la tarjeta desde el resumen', () => {
  it('crea la tarjeta con deuda, fechas reales y las cuotas que faltan, sin duplicar la de este resumen', async () => {
    const st = parseCardStatement(ITEMS);
    const r = await applyStatement({ st, cardId: null, name: 'Visa Galicia', bank: 'Galicia', network: 'Visa', last4: '3132', limit: 9_000_000_00, paymentAccountId: galicia, paid: false, installments: st.installments });
    expect(r.created).toBe(true);
    expect(r.plans).toBe(1);
    const [cw] = await listCards();
    expect([cw.card.closingDay, cw.card.dueDay]).toEqual([30, 8]);
    expect(cw.card.statementOverrides['2026-12']).toEqual({ closing: '2026-12-30', due: '2027-01-08' });
    expect(cw.account.openingDate).toBe('2026-11-27');
    // Cuotas: la 3 ya está en la deuda; quedan 4, 5 y 6
    await syncInstallments('2026-12-01');
    expect((await accountBalances([cw.account])).get(cw.account.id)).toBe(93_900_00);
    const fut = await futureInstallments(cw.card.id, '2026-12-01');
    expect([...fut.entries()]).toEqual([['2026-12', 25_000_00], ['2027-01', 25_000_00], ['2027-02', 25_000_00]]);
    const o = await cardOverview(cw);
    expect(o.lastClosed.period).toBe('2026-11');
    // Volver a cargar el mismo resumen actualiza y no duplica la compra en cuotas
    expect(matchCard(await listCards(), st)?.card.id).toBe(cw.card.id);
    const r2 = await applyStatement({ st, cardId: cw.card.id, name: '', bank: 'Galicia', network: 'Visa', last4: '3132', limit: 9_000_000_00, paymentAccountId: galicia, paid: true, installments: st.installments });
    expect(r2.plans).toBe(0);
    expect((await plansRepo.list())).toHaveLength(1);
  });
  it('si el resumen ya está pagado, la deuda queda en cero', async () => {
    const st = parseCardStatement(ITEMS);
    await applyStatement({ st, cardId: null, name: 'Visa', bank: 'Galicia', network: 'Visa', last4: '', limit: 0, paymentAccountId: null, paid: true, installments: [] });
    const [cw] = await listCards();
    expect(cw.account.openingBalance).toBe(0);
  });
});
