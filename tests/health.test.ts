import { describe, it, expect } from 'vitest';
import { financialHealth } from '../src/core/health';

const base = { monthlyIncome: 4_000_000_00, negativeDate: null, min90: 5_000_000_00, cushion: 0, emergencyMonths: 6, emergencyTarget: 6, savingsRate: 25, debtServiceRatio: 0, usdShare: 40, minUsdPct: 40, variableKnown: true };

describe('salud financiera', () => {
  it('todo en orden = 100', () => {
    const h = financialHealth(base)!;
    expect(h.score).toBe(100);
    expect(h.label).toBe('Muy buena');
    expect(h.weakest).toBeNull();
  });
  it('saldo negativo y sin fondo de emergencia = frágil, con la mejora más importante', () => {
    const h = financialHealth({ ...base, negativeDate: '2027-01-10', emergencyMonths: 0, savingsRate: 5 })!;
    expect(h.score).toBe(Math.round((0 * 25 + 0 * 25 + 25 * 20 + 100 * 15 + 100 * 15) / 100));
    expect(h.label).toBe('Frágil');
    expect(h.weakest!.id).toBe('liquidez');
  });
  it('sin ingresos no se calcula; sin gasto variable avisa', () => {
    expect(financialHealth({ ...base, monthlyIncome: 0 })).toBeNull();
    expect(financialHealth({ ...base, variableKnown: false })!.caveat).toBeTruthy();
  });
  it('endeudamiento: 10% o menos es 100, 40% o más es 0', () => {
    expect(financialHealth({ ...base, debtServiceRatio: 25 })!.parts.find((p) => p.id === 'deudas')!.score).toBe(50);
    expect(financialHealth({ ...base, debtServiceRatio: 45 })!.parts.find((p) => p.id === 'deudas')!.score).toBe(0);
  });
});
