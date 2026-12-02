import { describe, it, expect } from 'vitest';
import { parseStatement, parseStatementTable } from '../src/core/bankstatement';
import { installmentOf } from '../src/core/importing';
import type { TextItem } from '../src/core/pdftext';

const t = (str: string, x: number, y: number, w = str.length * 5): TextItem => ({ str, x, y, w, page: 1 });

describe('reconocer archivos del banco (datos inventados)', () => {
  it('resumen de tarjeta con datos con rótulo (formato tipo Supervielle)', () => {
    const st = parseStatement([
      t('NRO DE CUENTA : 1234567890', 10, 725), t('VISA : GENERAL', 400, 725),
      t('FECHA CIERRE ACTUAL : 19/11/2026', 10, 697), t('CUIT. : 33-50000517-9', 400, 697),
      t('TITULAR DE CUENTA : PEREZ ANA', 400, 688),
      t('FECHA VTO SALDO $ SALDO U$S PAGO MIN. $', 400, 650),
      t('01/12/2026', 400, 640), t('450.720,44', 470, 640), t('0,00', 540, 640), t('125.955,00', 580, 640),
      t('FECHA CIERRE ANT. : 22/10/2026', 10, 575), t('FECHA VTO. ANT. : 02/11/2026', 200, 575),
      t('FECHA PROXIMO', 10, 567), t(': 23/12/2026', 60, 564), t('FECHA PROXIMO VTO. : 04/01/2027', 200, 564), t('CIERRE', 10, 561),
      t('LIMITE DE COMPRAS : 5.000.000,00', 10, 539),
      t('FECHA', 10, 510), t('DETALLE DE TRANSACCION', 100, 510), t('IMPORTE EN PESOS', 400, 510), t('IMPORTE EN DOLARES', 500, 510),
      t('SALDO ANTERIOR', 100, 500), t('249.440,99', 420, 500),
      t('30/10/2026', 10, 489), t('SU PAGO EN PESOS', 100, 489), t('-249.440,99', 415, 489),
      t('24/01/2026', 10, 419), t('028059', 60, 419), t('RIIING C.10/12', 100, 419), t('132.000,33', 420, 419),
      t('04/11/2026', 10, 405), t('03233', 60, 405), t('MERPAGO*MELI 11/26', 100, 405), t('20.990,00', 425, 405),
      t('TARJETA 1111 Total Consumos de ANA PEREZ', 10, 310), t('152.990,33', 420, 310),
      t('SALDO ACTUAL', 300, 278), t('450.720,44', 420, 278), t('0,00', 520, 278),
      t('PAGO MINIMO', 300, 261), t('125.955,00', 420, 261),
      t('DEBITAREMOS DE SU C.A.00009876543005 LA SUMA DE $ 450720,44', 10, 228),
    ]);
    expect(st.kind).toBe('card');
    if (st.kind !== 'card') return;
    const c = st.card;
    expect([c.bank, c.network, c.last4, c.accountRef, c.debitAccountRef, c.holder]).toEqual(['Supervielle', 'Visa', '1111', '1234567890', '9876543005', 'PEREZ ANA']);
    expect([c.prevClosing, c.closing, c.due, c.nextClosing, c.nextDue]).toEqual(['2026-10-22', '2026-11-19', '2026-12-01', '2026-12-23', '2027-01-04']);
    expect([c.limit, c.minimumPayment, c.balance]).toEqual([5_000_000_00, 125_955_00, 450_720_44]);
    // "01/12/2026 450.720,44…" está antes del encabezado de movimientos: no es un movimiento
    expect(c.rows.map((r) => r.description)).toEqual(['SU PAGO EN PESOS', 'RIIING C.10/12', 'MERPAGO*MELI 11/26']);
    expect(c.installments.map((i) => [i.description, i.n, i.of])).toEqual([['RIIING', 10, 12]]);
  });
  it('"MELI 11/26" no son cuotas; "C.11/26" sí', () => {
    expect(installmentOf('MERPAGO*MELI 11/26')).toBeNull();
    expect(installmentOf('CUOTA 11/26')).toEqual({ n: 11, of: 26 });
    expect(installmentOf('CODIGO X 02/03')).toEqual({ n: 2, of: 3 });
  });
  it('extracto de caja de ahorro: débito/crédito/saldo, descripción en varios renglones, saldo al fin del período', () => {
    const st = parseStatement([
      t('Resumen de Caja de Ahorro en Pesos', 100, 748), t('Banco de Galicia y Buenos Aires S.A.U.', 100, 740),
      t('CUIL del Responsable Impositivo : 27-11111111-6', 300, 714),
      t('Número de cuenta', 20, 553), t('N° 4041706-8 225-8', 20, 542),
      t('CBU', 20, 514), t('04/11/2026', 150, 514), t('27/11/2026', 250, 514),
      t('Fecha', 10, 404), t('Descripción', 60, 404), t('Crédito', 300, 404), t('Débito', 400, 404), t('Saldo', 500, 404),
      t('11/11/26', 10, 383), t('TRANSFERENCIA DE CUENTA', 60, 383), t('1.608.000,00', 290, 383), t('1.608.000,00', 490, 383),
      t('PROPIA', 60, 374), t('27111111116', 60, 364), t('38402005000000149447', 60, 355),
      t('11/11/26', 10, 294), t('CONSTITUCION PLAZO FIJO INV', 60, 294), t('-1.608.000,00', 390, 294), t('0,00', 520, 294),
      t('Total', 10, 167), t('$ 1.608.000,00', 290, 167),
    ]);
    expect(st.kind).toBe('bank');
    if (st.kind !== 'bank') return;
    const b = st.bank;
    expect([b.bank, b.accountRef, b.taxId]).toEqual(['Galicia', '404170682258', '27111111116']);
    expect(b.rows.map((r) => [r.description, r.amount])).toEqual([
      ['TRANSFERENCIA DE CUENTA PROPIA 27111111116 38402005000000149447', 1_608_000_00],
      ['CONSTITUCION PLAZO FIJO INV', -1_608_000_00],
    ]);
    expect(b.balance).toEqual({ date: '2026-11-27', balance: 0 });
  });
  it('planilla del home banking: Concepto + Detalle, banco y cuenta desde el nombre del archivo', () => {
    const st = parseStatementTable(
      [
        ['Fecha', 'Concepto', 'Detalle', 'Débito', 'Crédito', 'Saldo'],
        [new Date(Date.UTC(2026, 11, 1, 6)), 'Pago Tarj. Visa HomeBanking', 'Referencia: 1234567890', 370000, null, 30006.02],
        [new Date(Date.UTC(2026, 11, 1, 5)), 'Crédito por Transferencia', 'NOMBRE: PEREZ ANA', null, 400000, 400006.02],
      ],
      'Movimientos Supervielle 009876543-005 2026 12 01.xlsx',
    );
    if (st.kind !== 'bank') throw new Error('esperaba banco');
    expect([st.bank.bank, st.bank.accountRef]).toEqual(['Supervielle', '9876543005']);
    expect(st.bank.rows[0].description).toBe('Pago Tarj. Visa HomeBanking · Referencia: 1234567890');
    expect(st.bank.balance).toEqual({ date: '2026-12-01', balance: 30006_02 });
  });
});
