import { describe, it, expect } from 'vitest';
import { simulate, scenarioRates, SCENARIOS, BUILTIN_STRATEGIES, mixRisk, mixUsdShare, horizonWarnings, type MacroAssumptions } from '../src/core/simulator';

const A: MacroAssumptions = { inflationMonthly: 2, devaluationMonthly: 1.5, equityUsdYearly: 8, fixedTermTna: 30, moneyMarketTna: 24, remuneradaTna: null, usdRate: 1_500_00 };
const base = SCENARIOS.find((s) => s.id === 'base')!;
const crisis = SCENARIOS.find((s) => s.id === 'crisis')!;
const S = (id: string) => BUILTIN_STRATEGIES.find((s) => s.id === id)!;

describe('simulador', () => {
  it('dejar en la cuenta pierde exactamente la inflación', () => {
    const r = simulate(S('cuenta'), { initial: 1_000_000_00, contributions: [], contributionAfter: 0, months: 12 }, A, base);
    expect(r[12].nominal).toBe(1_000_000_00);
    expect(r[12].real).toBe(Math.round(1_000_000_00 / Math.pow(1.02, 12)));
  });
  it('plazo fijo compone la TNA mensual', () => {
    const r = simulate(S('plazo_fijo'), { initial: 1_000_000_00, contributions: [], contributionAfter: 0, months: 12 }, A, base);
    expect(r[12].nominal).toBe(Math.round(1_000_000_00 * Math.pow(1.025, 12)));
  });
  it('dólares: en USD se mantiene constante, en pesos sube con la devaluación', () => {
    const r = simulate(S('usd'), { initial: 1_500_000_00, contributions: [], contributionAfter: 0, months: 24 }, A, base);
    expect(r[24].usd).toBe(1_000_00);
    expect(r[24].nominal).toBe(Math.round(1_500_000_00 * Math.pow(1.015, 24)));
  });
  it('aportes y retiros', () => {
    const r = simulate(S('cuenta'), { initial: 0, contributions: [100_00, 100_00, -50_00], contributionAfter: 100_00, months: 4 }, A, base);
    expect(r[3].nominal).toBe(150_00);
    expect(r[4].nominal).toBe(150_00 + Math.round(100_00 * 1.02));
    expect(r[4].contributed).toBe(r[4].nominal);
  });
  it('retiro mayor que el saldo deja cero, no negativo', () => {
    const r = simulate(S('cuenta'), { initial: 100_00, contributions: [-500_00], contributionAfter: 0, months: 1 }, A, base);
    expect(r[1].nominal).toBe(0);
  });
  it('en crisis las tasas en pesos suben menos que la inflación', () => {
    const b = scenarioRates(A, base), c = scenarioRates(A, crisis);
    expect(c.tna.moneyMarket - b.tna.moneyMarket).toBeCloseTo(2 * 0.6 * 12 * 0.5, 5);
    expect(c.returns.usd).toBeCloseTo(0.045, 10);
    expect(c.returns.usd).toBeGreaterThan(c.returns.plazo_fijo);
  });
  it('sin datos de tasas usa un supuesto prudente', () => {
    const r = scenarioRates({ ...A, fixedTermTna: null, moneyMarketTna: null }, base);
    expect(r.tna.moneyMarket).toBeCloseTo(20.4, 5);
    expect(r.tna.fixedTerm).toBeCloseTo(23.4, 5);
  });
  it('indicadores de la mezcla', () => {
    const m = S('conservador_cedears').mix;
    expect(mixRisk(m)).toBeCloseTo(1.6, 5);
    expect(mixUsdShare(m)).toBe(20);
    expect(horizonWarnings(m, 12)).toEqual(['CEDEARs']);
    expect(horizonWarnings(m, 60)).toEqual([]);
  });
});
