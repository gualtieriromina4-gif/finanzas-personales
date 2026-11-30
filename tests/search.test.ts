import { describe, it, expect } from 'vitest';
import { parseQuery, matchScore, highlight } from '../src/core/search';

describe('búsqueda', () => {
  it('palabras sin tildes y todas obligatorias', () => {
    const q = parseQuery('Farmacia CÓRDOBA');
    expect(matchScore(q, ['Farmacia Cordoba centro'])).toBeGreaterThan(0);
    expect(matchScore(q, ['Farmacia Mendoza'])).toBe(0);
  });
  it('importes en formato argentino', () => {
    expect(parseQuery('$ 25.000,50').amount).toBe(2_500_050);
    expect(parseQuery('25000').amount).toBe(2_500_000);
    expect(matchScore(parseQuery('25.000'), ['Carrefour'], [-2_500_000])).toBeGreaterThan(0);
    expect(matchScore(parseQuery('carrefour 25000'), ['Carrefour'], [-1_000_000])).toBe(0);
    expect(matchScore(parseQuery('ley 25413'), ['IMP.DEB.LEY 25413'])).toBeGreaterThan(0); // número también como texto
    expect(matchScore(parseQuery('ley'), ['IMP.DEB.LEY 25413'])).toBeGreaterThan(0);
  });
  it('comienzo de palabra puntúa más', () => {
    const q = parseQuery('sup');
    expect(matchScore(q, ['Supermercado'])).toBeGreaterThan(matchScore(q, ['Pagos super']) - 1);
    expect(matchScore(q, ['Supermercado'])).toBeGreaterThan(matchScore(q, ['xsupx']));
  });
  it('resaltado', () => {
    expect(highlight('Pago Edemsa', ['edem'])).toEqual([{ t: 'Pago ', hit: false }, { t: 'Edem', hit: true }, { t: 'sa', hit: false }]);
  });
});
