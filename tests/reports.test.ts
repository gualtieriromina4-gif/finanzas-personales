import { describe, it, expect } from 'vitest';
import { aggregate, deflators, totals, compareCategories, monthsBetween, topMerchants, scaleRow } from '../src/core/reports';

const cats = [
  { id: 'ali', name: 'Alimentación', parentId: null, kind: 'expense' as const, color: '' },
  { id: 'sup', name: 'Supermercado', parentId: 'ali', kind: 'expense' as const, color: '' },
  { id: 'ocio', name: 'Ocio', parentId: null, kind: 'expense' as const, color: '' },
  { id: 'sue', name: 'Sueldos', parentId: null, kind: 'income' as const, color: '' },
];

describe('informes', () => {
  it('agrega por mes y por categoría principal; devoluciones restan', () => {
    const rows = aggregate([
      { date: '2026-10-05', amount: 100_00, categoryId: 'sup' },
      { date: '2026-10-06', amount: -20_00, categoryId: 'sup' }, // devolución
      { date: '2026-10-07', amount: 50_00, categoryId: 'ocio' },
      { date: '2026-10-04', amount: -1000_00, categoryId: 'sue' },
      { date: '2026-11-04', amount: -1000_00, categoryId: 'sue' },
      { date: '2026-12-01', amount: 999_00, categoryId: 'ocio' }, // fuera de rango
    ], cats, monthsBetween('2026-10', '2026-11'));
    expect(rows[0]).toMatchObject({ month: '2026-10', income: 1000_00, expense: 130_00, net: 870_00 });
    expect(rows[0].savingsRate).toBeCloseTo(87);
    expect(rows[0].byCat.get('ali')).toBe(80_00);
    expect(rows[1].expense).toBe(0);
  });
  it('pesos de hoy: el mes anterior se ajusta por la inflación del mes actual', () => {
    const months = ['2026-09', '2026-10', '2026-11'];
    const d = deflators(months, new Map([['2026-10', 2], ['2026-11', 3]]), 2.5);
    expect(d.get('2026-11')).toBe(1);
    expect(d.get('2026-10')).toBeCloseTo(1.03);
    expect(d.get('2026-09')).toBeCloseTo(1.03 * 1.02);
    const r = aggregate([{ date: '2026-10-01', amount: 100_00, categoryId: 'ocio' }], cats, ['2026-10']);
    expect(scaleRow(r[0], 1.03).expense).toBe(103_00);
  });
  it('comparación por promedio mensual', () => {
    const cur = totals(aggregate([{ date: '2026-11-01', amount: 300_00, categoryId: 'ocio' }], cats, ['2026-11']));
    const prev = totals(aggregate([{ date: '2026-09-01', amount: 200_00, categoryId: 'ocio' }, { date: '2026-10-01', amount: 200_00, categoryId: 'ocio' }], cats, ['2026-09', '2026-10']));
    const d = compareCategories(cur, prev)[0];
    expect([d.current, d.previous, d.diff]).toEqual([300_00, 200_00, 100_00]);
    expect(d.pct).toBe(50);
  });
  it('comercios con más gasto', () => {
    const t = topMerchants([{ key: 'CARREFOUR', label: 'Carrefour', amount: 10 }, { key: 'CARREFOUR', label: 'x', amount: 5 }, { key: 'YPF', label: 'YPF', amount: 12 }]);
    expect(t).toEqual([{ label: 'Carrefour', amount: 15, count: 2 }, { label: 'YPF', amount: 12, count: 1 }]);
  });
});
