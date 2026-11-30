import { describe, it, expect } from 'vitest';
import { closingDate, dueDate, statementFor, statementRange, splitInstallments, installmentRows, remainingAfter, type CardSchedule } from '../src/core/cards';

const H = new Set(['2026-12-07', '2026-12-08', '2026-12-25', '2027-01-01', '2027-02-08', '2027-02-09']);
const visa: CardSchedule = { closingDay: 24, dueDay: 5, overrides: {} };

describe('cierre y vencimiento', () => {
  it('cierre el 24 (o hábil anterior) y vencimiento el 5 del mes siguiente (o hábil siguiente)', () => {
    expect(closingDate(visa, '2026-12', H)).toBe('2026-12-24');
    expect(dueDate(visa, '2026-12', H)).toBe('2027-01-05');
    // 24/01/2027 es domingo → viernes 22
    expect(closingDate(visa, '2027-01', H)).toBe('2027-01-22');
    // 05/12/2026 es sábado → lunes 07 feriado, martes 08 feriado → miércoles 09
    expect(dueDate(visa, '2026-11', H)).toBe('2026-12-09');
  });
  it('vencimiento en el mismo mes si el día es posterior al cierre', () => {
    expect(dueDate({ closingDay: 3, dueDay: 15, overrides: {} }, '2026-12', H)).toBe('2026-12-15');
  });
  it('las fechas publicadas por el banco pisan el cálculo', () => {
    const c = { ...visa, overrides: { '2026-12': { closing: '2026-12-23', due: '2027-01-06' } } };
    expect(closingDate(c, '2026-12', H)).toBe('2026-12-23');
    expect(dueDate(c, '2026-12', H)).toBe('2027-01-06');
    expect(statementFor(c, '2026-12-24', H)).toBe('2027-01');
  });
  it('a qué resumen va cada compra', () => {
    expect(statementFor(visa, '2026-12-24', H)).toBe('2026-12');
    expect(statementFor(visa, '2026-12-26', H)).toBe('2027-01');
    expect(statementFor(visa, '2027-01-23', H)).toBe('2027-02'); // cerró el 22
    expect(statementRange(visa, '2027-01', H)).toEqual({ from: '2026-12-25', to: '2027-01-22' });
  });
});

describe('cuotas', () => {
  it('reparte el redondeo en la primera', () => {
    expect(splitInstallments(100_000_00, 3)).toEqual([33_333_34, 33_333_33, 33_333_33]);
    expect(splitInstallments(120_000_00, 6).every((x) => x === 20_000_00)).toBe(true);
  });
  it('una cuota por resumen consecutivo', () => {
    const rows = installmentRows({ total: 60_000_00, count: 3, firstStatement: '2026-12', cancel: null });
    expect(rows.map((r) => [r.n, r.statement, r.amount])).toEqual([
      [1, '2026-12', 20_000_00],
      [2, '2027-01', 20_000_00],
      [3, '2027-02', 20_000_00],
    ]);
  });
  it('cancelación anticipada marca las cuotas posteriores', () => {
    const p = { total: 120_000_00, count: 6, firstStatement: '2026-12', cancel: { statement: '2027-02', amount: 55_000_00 } };
    const rows = installmentRows(p);
    expect(rows.filter((r) => r.canceled).map((r) => r.n)).toEqual([4, 5, 6]);
    expect(remainingAfter(p, '2027-02')).toEqual({ count: 3, amount: 60_000_00 });
  });
});
