import { describe, it, expect } from 'vitest';
import { addMonths, nthBusinessDay, diffDays, isValidISODate, addMonthsToKey } from '../src/core/dates';

describe('addMonths', () => {
  it('respeta fin de mes', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
  });
  it('cruza años y resta', () => {
    expect(addMonths('2025-11-15', 3)).toBe('2026-02-15');
    expect(addMonths('2025-02-01', -3)).toBe('2024-11-01');
  });
  it('contrato de alquiler: feb-2025 + 27 meses = último mes may-2027', () => {
    expect(addMonths('2025-02-01', 27)).toBe('2027-05-01');
    expect(addMonthsToKey('2025-02', 27)).toBe('2027-05');
  });
});

describe('nthBusinessDay', () => {
  it('cuarto día hábil sin feriados', () => {
    // dic-2026: 1 mar, 2 mié, 3 jue, 4 vie
    expect(nthBusinessDay(2026, 12, 4, new Set())).toBe('2026-12-04');
  });
  it('salta fines de semana y feriados', () => {
    // ene-2027: 1 vie (feriado), 4 lun, 5 mar, 6 mié, 7 jue
    expect(nthBusinessDay(2027, 1, 4, new Set(['2027-01-01']))).toBe('2027-01-07');
  });
});

describe('utilidades', () => {
  it('diffDays', () => expect(diffDays('2026-11-01', '2026-11-29')).toBe(28));
  it('valida fechas', () => {
    expect(isValidISODate('2026-02-29')).toBe(false);
    expect(isValidISODate('2028-02-29')).toBe(true);
  });
});
