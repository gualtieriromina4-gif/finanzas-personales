import { describe, it, expect } from 'vitest';
import { parseMoney, formatMoney, applyPercent } from '../src/core/money';

describe('parseMoney (formato argentino)', () => {
  it.each([
    ['240.000', 24_000_000],
    ['240000', 24_000_000],
    ['240.000,50', 24_000_050],
    ['1234,5', 123_450],
    ['$ 1.234', 123_400],
    ['-500', -50_000],
    ['1.5', 150],
    ['1.234.567,89', 123_456_789],
    ['0,01', 1],
  ])('%s → %d centavos', (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });

  it.each(['', 'abc', '1,2,3', '12.34.5', '1,234', '--5'])('rechaza "%s"', (input) => {
    expect(parseMoney(input)).toBeNull();
  });
});

describe('formatMoney', () => {
  const clean = (s: string) => s.replace(/ /g, ' ');
  it('formatea pesos sin decimales cuando son cero', () => {
    expect(clean(formatMoney(24_000_000))).toBe('$ 240.000');
  });
  it('muestra centavos cuando existen', () => {
    expect(clean(formatMoney(24_000_050))).toBe('$ 240.000,50');
  });
  it('negativos y dólares', () => {
    expect(clean(formatMoney(-150_000, 'USD'))).toBe('−US$ 1.500');
  });
});

describe('applyPercent', () => {
  it('ajusta y redondea al centavo', () => {
    expect(applyPercent(24_000_000, 12.5)).toBe(27_000_000);
  });
});
