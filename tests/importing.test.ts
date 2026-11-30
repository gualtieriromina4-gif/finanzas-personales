import { describe, it, expect } from 'vitest';
import { parseAmount, parseDate, detectDateFormat, detectDecimal, autoMap, extractRows, withFingerprints, fingerprint, closingBalance, makeSuggester, normalizeDesc, descKey, type Table } from '../src/core/importing';

describe('importes y fechas', () => {
  it('formatos argentinos de importe', () => {
    expect(parseAmount('$ -1.234,56', ',')).toBe(-123456);
    expect(parseAmount('(1.234,56)', ',')).toBe(-123456);
    expect(parseAmount('1.234,56-', ',')).toBe(-123456);
    expect(parseAmount('1,234.56', '.')).toBe(123456);
    expect(parseAmount('15000', ',')).toBe(1500000);
    expect(parseAmount(-99.9, ',')).toBe(-9990);
    expect(parseAmount('', ',')).toBeNull();
    expect(parseAmount('Total', ',')).toBeNull();
  });
  it('fechas', () => {
    expect(parseDate('05/11/2026', 'dmy')).toBe('2026-11-05');
    expect(parseDate('5-11-26', 'dmy')).toBe('2026-11-05');
    expect(parseDate('2026-11-05', 'dmy')).toBe('2026-11-05');
    expect(parseDate('11/05/2026', 'mdy')).toBe('2026-11-05');
    expect(parseDate('31/02/2026', 'dmy')).toBeNull();
    expect(parseDate(46331, 'dmy')).toBe('2026-11-05');
    expect(parseDate(new Date(Date.UTC(2026, 10, 5)), 'dmy')).toBe('2026-11-05');
    expect(detectDateFormat(['13/11/2026', '01/11/2026'])).toBe('dmy');
    expect(detectDateFormat(['11/13/2026'])).toBe('mdy');
    expect(detectDecimal(['1.234,56', '12,00'])).toBe(',');
    expect(detectDecimal(['1,234.56', '12.00'])).toBe('.');
  });
});

const GALICIA_LIKE: Table = [
  ['Banco X - Movimientos', null, null, null, null],
  ['Cuenta: CA $ 1234', null, null, null, null],
  ['Fecha', 'Descripción', 'Débito', 'Crédito', 'Saldo'],
  ['05/11/2026', 'COMPRA DEBITO CARREFOUR 4455', '25.300,50', '', '974.699,50'],
  ['05/11/2026', 'IMP.DEB.LEY 25413', '151,80', '', '974.547,70'],
  ['06/11/2026', 'ACRED. HABERES', '', '1.900.000,00', '2.874.547,70'],
  ['', 'Total', '25.452,30', '1.900.000,00', ''],
];

describe('mapeo automático', () => {
  it('encuentra encabezado, débito/crédito y saldo', () => {
    const m = autoMap(GALICIA_LIKE);
    expect(m.headerRow).toBe(2);
    expect([m.date, m.description, m.amount, m.debit, m.credit, m.balance]).toEqual([0, 1, -1, 2, 3, 4]);
    expect(m.decimal).toBe(',');
    const { rows, skipped } = extractRows(GALICIA_LIKE, m);
    expect(rows.map((r) => r.amount)).toEqual([-2530050, -15180, 190000000]);
    expect(skipped).toBe(1);
    expect(closingBalance(rows)).toEqual({ date: '2026-11-06', balance: 287454770 });
  });
  it('columna única con signo y archivo de más nuevo a más viejo', () => {
    const t: Table = [
      ['FECHA', 'CONCEPTO', 'IMPORTE', 'SALDO'],
      ['07/11/2026', 'Transferencia recibida', '10.000,00', '60.000,00'],
      ['06/11/2026', 'Pago Spotify', '-2.000,00', '50.000,00'],
      ['06/11/2026', 'Pago Netflix', '-8.000,00', '52.000,00'],
    ];
    const m = autoMap(t);
    expect([m.amount, m.balance]).toEqual([2, 3]);
    const { rows } = extractRows(t, m);
    expect(closingBalance(rows)!.balance).toBe(6_000_000);
  });
  it('sin encabezado', () => {
    const t: Table = [['01/11/2026', 'Algo', '-100,00', '900,00'], ['02/11/2026', 'Otro', '-50,00', '850,00']];
    const m = autoMap(t);
    expect(m.headerRow).toBe(-1);
    expect(m.date).toBe(0);
    expect(m.amount).toBe(2);
    expect(m.description).toBe(1);
  });
});

describe('duplicados y categorías', () => {
  it('huellas estables y filas repetidas distintas', () => {
    const r = { date: '2026-11-05', amount: -100, description: 'Café 1234567' };
    const f = withFingerprints([r, r, { ...r, description: 'cafe' }]);
    expect(f[0].fp).not.toBe(f[1].fp);
    expect(f[2].fp).toMatch(/:2$/); // misma huella base: comprobante y tildes no cambian
    expect(fingerprint(r, 0)).toBe(fingerprint({ ...r, description: 'cafe' }, 0));
    expect(withFingerprints([r])[0].fp).toBe(f[0].fp);
  });
  it('normalización', () => {
    expect(normalizeDesc('Compra débito CARREFOUR 4455123')).toBe('COMPRA DEBITO CARREFOUR');
    expect(descKey('COMPRA DEBITO CARREFOUR HIPER 4455')).toBe('CARREFOUR HIPER');
  });
  it('sugiere por historial y por palabra clave', () => {
    const cats = [
      { id: 'sup', name: 'Supermercado', kind: 'expense' as const },
      { id: 'imp', name: 'Impuestos bancarios', kind: 'expense' as const },
      { id: 'suel', name: 'Mi sueldo', kind: 'income' as const },
      { id: 'salidas', name: 'Salidas', kind: 'expense' as const },
    ];
    const s = makeSuggester([{ description: 'MERPAGO*LA BIRRERIA', categoryId: 'salidas', kind: 'expense' }], cats);
    expect(s('COMPRA DEBITO CARREFOUR 4455', 'expense')?.categoryId).toBe('sup');
    expect(s('IMP.DEB.LEY 25413', 'expense')?.categoryId).toBe('imp');
    expect(s('ACRED. HABERES', 'income')?.categoryId).toBe('suel');
    expect(s('MERPAGO*LA BIRRERIA 99', 'expense')).toEqual({ categoryId: 'salidas', source: 'historial' });
    expect(s('Algo raro', 'expense')).toBeNull();
  });
});
