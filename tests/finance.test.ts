import { describe, it, expect } from 'vitest';
import { amortization, balanceAfter, fixedTermInterest, accruedInterest, teaFromTna, goalProgress } from '../src/core/finance';

describe('préstamos', () => {
  it('francés: cuota fija, interés decreciente, saldo final cero', () => {
    const rows = amortization({ principal: 1_200_000_00, tna: 60, count: 12, firstDue: '2027-01-10', system: 'frances', extraPerInstallment: 0 });
    expect(rows).toHaveLength(12);
    expect(rows[0].interest).toBe(60_000_00); // 1.2M × 5%
    expect(Math.abs(rows[0].installment - rows[5].installment)).toBeLessThanOrEqual(100);
    expect(rows[11].balanceAfter).toBe(0);
    expect(rows.reduce((a, r) => a + r.principal, 0)).toBe(1_200_000_00);
    expect(rows[1].date).toBe('2027-02-10');
  });
  it('alemán: capital fijo', () => {
    const rows = amortization({ principal: 1_200_000_00, tna: 60, count: 12, firstDue: '2027-01-10', system: 'aleman', extraPerInstallment: 0 });
    expect(rows[0].principal).toBe(100_000_00);
    expect(rows[0].installment).toBeGreaterThan(rows[11].installment);
  });
  it('saldo luego de k cuotas', () => {
    const l = { principal: 600_000_00, tna: 0, count: 6, firstDue: '2027-01-10', system: 'frances' as const, extraPerInstallment: 0 };
    expect(balanceAfter(l, 2)).toBe(400_000_00);
    expect(balanceAfter(l, 0)).toBe(600_000_00);
  });
});

describe('plazo fijo y tasas', () => {
  it('interés simple por días', () => {
    expect(fixedTermInterest(1_000_000_00, 36.5, 30)).toBe(30_000_00);
    expect(accruedInterest(1_000_000_00, 36.5, '2026-12-01', '2026-12-31', '2026-12-16')).toBe(15_000_00);
    expect(accruedInterest(1_000_000_00, 36.5, '2026-12-01', '2026-12-31', '2027-03-01')).toBe(30_000_00);
  });
  it('TEA > TNA con capitalización', () => {
    expect(teaFromTna(24)).toBeCloseTo(26.82, 1);
  });
});

describe('objetivos', () => {
  it('estado según ahorro mensual proyectado', () => {
    expect(goalProgress(1_000_00, 1_000_00, null, '2026-11-29', null).status).toBe('achieved');
    const g = goalProgress(0, 1_200_000_00, '2027-11-29', '2026-11-29', 1_000_000_00);
    expect(g.monthsLeft).toBe(12);
    expect(g.monthlyNeeded).toBe(100_000_00);
    expect(g.status).toBe('on_track');
    expect(goalProgress(0, 6_000_000_00, '2027-05-29', '2026-11-29', 1_500_000_00).status).toBe('tight');
    expect(goalProgress(0, 6_000_000_00, '2027-05-29', '2026-11-29', 500_000_00).status).toBe('off_track');
    expect(goalProgress(0, 100, '2026-01-01', '2026-11-29', 10).status).toBe('overdue');
  });
});
