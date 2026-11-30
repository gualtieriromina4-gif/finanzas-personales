import { describe, it, expect } from 'vitest';
import { project, monthly, availableToday, purchaseCapacity, balanceOn, firstBelow, toTodayPesos, type ProjInput } from '../src/core/projection';

const base: ProjInput = {
  start: '2026-11-29',
  end: '2027-02-28',
  openingBalance: 500_000_00,
  variableFor: () => 10_000_00, // 10.000 por día
  flows: [
    { date: '2026-12-04', amount: 1_900_000_00, label: 'Mi sueldo', kind: 'income', estimated: false },
    { date: '2026-12-10', amount: -393_000_00, label: 'Alquiler', kind: 'fixed', estimated: false },
    { date: '2026-11-20', amount: -50_000_00, label: 'Edemsa vencido', kind: 'fixed', estimated: false },
    { date: '2027-01-05', amount: -450_000_00, label: 'Pago Visa', kind: 'card', estimated: true },
    { date: '2027-01-07', amount: 1_900_000_00, label: 'Mi sueldo', kind: 'income', estimated: false },
  ],
};

describe('proyección diaria', () => {
  const p = project(base);
  it('los vencidos se aplican hoy; saldo día a día', () => {
    expect(p.days[0].date).toBe('2026-11-29');
    expect(p.days[0].balance).toBe(500_000_00 - 50_000_00 - 10_000_00);
    // 4/12: 6 días de variable (29/11..4/12) + sueldo
    expect(balanceOn(p, '2026-12-04')).toBe(500_000_00 - 50_000_00 - 6 * 10_000_00 + 1_900_000_00);
  });
  it('mínimo y primer día bajo un umbral', () => {
    expect(p.min.date).toBe('2026-12-03');
    expect(p.min.balance).toBe(500_000_00 - 50_000_00 - 5 * 10_000_00);
    expect(firstBelow(p, 420_000_00)?.date).toBe('2026-12-02');
  });
  it('resumen mensual cuadra con el diario', () => {
    const rows = monthly(p, base.openingBalance);
    const dec = rows.find((r) => r.month === '2026-12')!;
    expect(dec.income).toBe(1_900_000_00);
    expect(dec.fixed).toBe(393_000_00);
    expect(dec.variable).toBe(31 * 10_000_00);
    expect(dec.closing).toBe(dec.opening + dec.income - dec.fixed - dec.card - dec.extra - dec.variable);
    const jan = rows.find((r) => r.month === '2027-01')!;
    expect(jan.card).toBe(450_000_00);
    expect(jan.opening).toBe(dec.closing);
  });
});

describe('disponible hoy y capacidad de compra', () => {
  it('descuenta compromisos y gasto variable hasta el próximo cobro y el colchón', () => {
    const a = availableToday(base, 100_000_00);
    expect(a.nextIncome?.date).toBe('2026-12-04');
    expect(a.commitments).toBe(50_000_00); // solo Edemsa vencido; el alquiler es después del cobro
    expect(a.variableUntilIncome).toBe(5 * 10_000_00);
    expect(a.available).toBe(500_000_00 - 50_000_00 - 50_000_00 - 100_000_00);
  });
  it('capacidad = mínimo futuro − colchón', () => {
    const p = project(base);
    expect(purchaseCapacity(p, 100_000_00)).toBe(p.min.balance - 100_000_00);
    expect(purchaseCapacity(p, 10_000_000_00)).toBe(0);
  });
  it('pesos de hoy con inflación', () => {
    expect(toTodayPesos(102_000_00, '2026-11-29', '2026-12-29', 2)).toBeGreaterThan(99_900_00);
    expect(toTodayPesos(100_000_00, '2026-11-29', '2027-11-29', 2)).toBeLessThan(80_000_00);
  });
});
