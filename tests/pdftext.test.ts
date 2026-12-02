import { describe, it, expect } from 'vitest';
import { pdfLinesToTable, headerDate, type TextItem } from '../src/core/pdftext';
import { autoMap, extractRows, installmentOf, parseDate } from '../src/core/importing';

const it_ = (str: string, x: number, y: number, page = 1): TextItem => ({ str, x, y, w: str.length * 5, page });

describe('PDF a tabla', () => {
  it('resumen de tarjeta con columnas Pesos y Dólares', () => {
    const items = [
      it_('Banco X - Resumen de tarjeta', 40, 800),
      it_('FECHA', 40, 700), it_('COMPROBANTE', 100, 700), it_('DETALLE', 200, 700), it_('PESOS', 420, 700), it_('DÓLARES', 500, 700),
      it_('05-Nov-26', 40, 680), it_('123456', 100, 680), it_('MERPAGO*CAFE DEL PARQUE', 200, 680), it_('4.800,00', 400, 680),
      it_('07-Nov-26', 40, 665), it_('NETFLIX.COM', 200, 665), it_('12,99', 495, 665),
      it_('10-Nov-26', 40, 650), it_('FRAVEGA C.02/06', 200, 650), it_('25.000,00', 400, 650),
      it_('15-Nov-26', 40, 635), it_('SU PAGO EN PESOS', 200, 635), it_('-150.000,00', 390, 635),
      it_('SALDO ACTUAL', 40, 600), it_('29.800,00', 400, 600), it_('12,99', 495, 600),
    ];
    const { table, totals } = pdfLinesToTable(items);
    expect(totals).toEqual({ pesos: '29.800,00', usd: '12,99' });
    expect(table[0]).toEqual(['Fecha', 'Comprobante', 'Descripción', 'Importe', 'Importe USD']);
    expect(table.length).toBe(5);
    const m = autoMap(table);
    expect([m.date, m.reference, m.description, m.amount, m.usdAmount]).toEqual([0, 1, 2, 3, 4]);
    const { rows } = extractRows(table, { ...m, invert: true });
    expect(rows.map((r) => [r.date, r.amount, r.currency])).toEqual([
      ['2026-11-05', -480000, 'ARS'],
      ['2026-11-07', -1299, 'USD'],
      ['2026-11-10', -2500000, 'ARS'],
      ['2026-11-15', 15000000, 'ARS'],
    ]);
    expect(rows[0].description).toBe('MERPAGO*CAFE DEL PARQUE');
    expect(rows[0].reference).toBe('123456');
  });
  it('resumen Visa Galicia: comprobante a la derecha y fechas de cierre y vencimiento', () => {
    const items = [
      it_('29-Oct-26', 120, 760), it_('11-Nov-26', 190, 760), it_('26-Nov-26', 260, 760), it_('04-Dic-26', 330, 760), it_('30-Dic-26', 400, 760), it_('08-Ene-27', 470, 760),
      it_('FECHA', 40, 700), it_('REFERENCIA', 100, 700), it_('CUOTA', 300, 700), it_('COMPROBANTE', 340, 700), it_('PESOS', 450, 700), it_('DÓLARES', 520, 700),
      it_('08-11-26', 40, 680), it_('K MERPAGO*SABORETTO', 100, 680), it_('549359', 340, 680), it_('68.900,00', 430, 680),
      it_('26-11-26', 40, 665), it_('SELLOS ALTAS/RENOVACIONES', 100, 665), it_('10.794,83', 430, 665),
      it_('TOTAL A PAGAR', 60, 640), it_('79.694,83', 430, 640), it_('0,00', 520, 640),
    ];
    const { table, totals } = pdfLinesToTable(items);
    expect(totals).toEqual({ pesos: '79.694,83', usd: '0,00', dates: { closing: '26-Nov-26', due: '04-Dic-26', nextClosing: '30-Dic-26', nextDue: '08-Ene-27' } });
    expect(table.slice(1).map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ['08-11-26', '549359', 'K MERPAGO*SABORETTO', '68.900,00'],
      ['26-11-26', null, 'SELLOS ALTAS/RENOVACIONES', '10.794,83'],
    ]);
    expect([parseDate('04-Dic-26', 'dmy'), parseDate('08-Ene-27', 'dmy')]).toEqual(['2026-12-04', '2027-01-08']);
  });
  it('extracto bancario sin encabezado reconocible: importe y saldo', () => {
    const { table } = pdfLinesToTable([it_('21/11/2026', 40, 500), it_('COMPRA CARREFOUR', 120, 500), it_('-45.320,50', 380, 500), it_('8.954.679,50', 470, 500)]);
    const { rows } = extractRows(table, autoMap(table));
    expect(rows[0].amount).toBe(-4532050);
    expect(rows[0].balance).toBe(895467950);
  });
  it('fechas con nombre de mes y cuotas', () => {
    expect(parseDate('05-Nov-26', 'dmy')).toBe('2026-11-05');
    expect(parseDate('5 set 2026', 'dmy')).toBe('2026-09-05');
    expect(parseDate('05/DIC/26', 'dmy')).toBe('2026-12-05');
    expect(installmentOf('FRAVEGA C.02/06')).toEqual({ n: 2, of: 6 });
    expect(installmentOf('CUOTA 3 DE 12 GARBARINO')).toEqual({ n: 3, of: 12 });
    expect(installmentOf('COMPRA 21/11 CAFE')).toBeNull();
    expect(installmentOf('NETFLIX')).toBeNull();
  });
  it('captura de la app del banco: fecha como título, signo y $ separados, importes sin centavos', () => {
    const items = [
      it_('Saldo disponible', 40, 900), it_('$ 125.430,50', 40, 880),
      it_('Hoy', 40, 840),
      it_('Transferencia recibida Juan', 40, 820), it_('+$ 25.000', 400, 820),
      it_('Compra Carrefour', 40, 800), it_('-$', 390, 800), it_('12.345,67', 405, 800),
      it_('28 de noviembre', 40, 770),
      it_('Pago de servicios Edemsa', 40, 750), it_('−', 385, 750), it_('$ 8.900', 395, 750),
    ];
    const { table, totals } = pdfLinesToTable(items, { today: '2026-12-01' });
    expect(totals?.pesos).toBe('125.430,50');
    expect(table.slice(1).map((r) => [r[0], r[2], r[3]])).toEqual([
      ['01/12/2026', 'Transferencia recibida Juan', '25.000'],
      ['01/12/2026', 'Compra Carrefour', '-12.345,67'],
      ['28/11/2026', 'Pago de servicios Edemsa', '-8.900'],
    ]);
    const { rows } = extractRows(table, autoMap(table));
    expect(rows.map((r) => r.amount)).toEqual([25_000_00, -12_345_67, -8_900_00]);
  });
  it('fechas de encabezado', () => {
    expect(headerDate('Ayer', '2026-12-01')).toBe('30/11/2026');
    expect(headerDate('Viernes 28 nov', '2026-12-01')).toBe('28/11/2026');
    expect(headerDate('15 de diciembre', '2026-12-01')).toBe('15/12/2025');
    expect(headerDate('05/11', '2026-12-01')).toBe('05/11/2026');
    expect(headerDate('Compra Carrefour', '2026-12-01')).toBeNull();
  });
});
