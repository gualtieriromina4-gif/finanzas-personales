import { describe, it, expect } from 'vitest';
import { pdfLinesToTable, type TextItem } from '../src/core/pdftext';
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
});
