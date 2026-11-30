import { describe, it, expect } from 'vitest';
import { advise, buildContext, registerRule, type Situation, type Assumptions } from '../src/core/advisor/engine';
import { PROFILES, profileFromAnswers } from '../src/core/advisor/profiles';

const base: Situation = {
  today: '2026-11-29',
  liquidARS: 6_000_000_00,
  liquidAccounts: [
    { id: 'gal', name: 'Galicia', balance: 5_000_000_00, cls: 'cuenta', tna: null, cap: null },
    { id: 'mp', name: 'Mercado Pago', balance: 1_000_000_00, cls: 'money_market', tna: 27, cap: null },
  ],
  usdLiquidARS: 0,
  holdings: [],
  monthlyIncome: 4_000_000_00,
  monthlyExpenses: 1_800_000_00,
  monthlySurplus: 2_200_000_00,
  outflows15: 400_000_00,
  min60: 5_000_000_00,
  min90: { date: '2027-01-10', balance: 5_000_000_00 },
  cushion: 300_000_00,
  negativeDate: null,
  bigOutflows: [],
  debts: [],
  goals: [],
  netWorth: 6_000_000_00,
  variableMonthly: 600_000_00,
};
const a: Assumptions = { inflationMonthly: 2, inflationSource: 'INDEC', fixedTermTna: 30, fixedTermBank: 'Galicia', moneyMarketTna: 27, bestRemuneradaTna: 27, devaluationMonthly: 1.5, equityUsdYearly: 8, marketDate: '2026-11-29' };

describe('capas', () => {
  it('operativa, emergencia y excedente cuadran con lo libre a 60 días', () => {
    const ctx = buildContext(base, a, PROFILES.moderado);
    expect(ctx.free60).toBe(4_700_000_00);
    expect(ctx.emergencyTarget).toBe(6 * 1_800_000_00);
    // 10,8M de meta > 4,7M libres → nada para invertir
    expect(ctx.investableNow).toBe(0);
    expect(ctx.layers[0].amount).toBe(6_000_000_00 - 4_700_000_00);
  });
  it('con fondo de emergencia ya invertido, el resto es invertible', () => {
    const s = { ...base, holdings: [{ id: 'mm', name: 'FCI MM', valueARS: 12_000_000_00, cls: 'money_market' as const }] };
    const ctx = buildContext(s, a, PROFILES.moderado);
    expect(ctx.emergencyGap).toBe(0);
    expect(ctx.investableNow).toBe(4_700_000_00);
    expect(ctx.longTerm).toBe(4_700_000_00);
  });
});

describe('recomendaciones', () => {
  it('dinero sin rendir y fondo de emergencia', () => {
    const r = advise(base, a, PROFILES.moderado);
    const ids = r.recommendations.map((x) => x.id);
    expect(ids).toContain('dinero-inmovilizado');
    expect(ids).toContain('emergencia');
    const idle = r.recommendations.find((x) => x.id === 'dinero-inmovilizado')!;
    expect(idle.title).toContain('4.600.000');
    expect(idle.why).toContain('poder de compra');
  });
  it('deuda cara antes que invertir', () => {
    const s = { ...base, holdings: [{ id: 'mm', name: 'FCI MM', valueARS: 12_000_000_00, cls: 'money_market' as const }], debts: [{ id: 'p', name: 'Préstamo BNA', balance: 2_000_000_00, tna: 45, cft: 70, monthlyPayment: 190_000_00 }] };
    const r = advise(s, a, PROFILES.moderado);
    const d = r.recommendations.find((x) => x.id === 'deuda-p')!;
    expect(d.priority).toBe('alta');
    expect(r.layers.find((l) => l.id === 'deudas')!.amount).toBe(2_000_000_00);
    expect(r.layers.find((l) => l.id === 'largo_plazo')!.amount).toBe(2_700_000_00);
  });
  it('saldo negativo proyectado es prioridad alta y va primero', () => {
    const r = advise({ ...base, negativeDate: '2027-02-10', min90: { date: '2027-02-10', balance: -100_00 } }, a, null);
    expect(r.recommendations[0].id).toBe('liquidez-negativa');
    expect(r.recommendations.some((x) => x.id === 'perfil')).toBe(true);
  });
  it('pago grande cercano: mantener liquidez y no sugerir plazo fijo', () => {
    const s = { ...base, holdings: [{ id: 'mm', name: 'FCI MM', valueARS: 12_000_000_00, cls: 'money_market' as const }], bigOutflows: [{ date: '2026-12-20', label: 'Matrícula', amount: 2_500_000_00 }] };
    const r = advise(s, a, PROFILES.moderado);
    expect(r.recommendations.some((x) => x.id === 'pago-grande-0')).toBe(true);
    expect(r.recommendations.some((x) => x.id === 'plazo-fijo')).toBe(false);
  });
  it('dolarización por debajo del perfil sugiere comprar de a poco', () => {
    const s = { ...base, holdings: [{ id: 'mm', name: 'FCI MM', valueARS: 12_000_000_00, cls: 'money_market' as const }] };
    const r = advise(s, a, PROFILES.moderado);
    const d = r.recommendations.find((x) => x.id === 'dolarizacion')!;
    expect(d.why).toContain('promediar');
  });
  it('se pueden registrar reglas nuevas', () => {
    registerRule(() => [{ id: 'custom', priority: 'baja', category: 'datos', title: 't', message: 'm', why: 'w', data: [] }]);
    expect(advise(base, a, null).recommendations.some((x) => x.id === 'custom')).toBe(true);
  });
});

describe('perfil', () => {
  it('cuestionario → perfil', () => {
    expect(profileFromAnswers([0, 0, 1, 0, 0])).toBe('conservador');
    expect(profileFromAnswers([2, 2, 2, 1, 1])).toBe('moderado');
    expect(profileFromAnswers([3, 3, 2, 2, 3])).toBe('agresivo');
  });
});
