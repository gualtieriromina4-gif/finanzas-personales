import { describe, it, expect } from 'vitest';
import { occurrencesBetween, amountFor, adjustmentSteps, dateIn, nextAdjustment, type RuleSpec, type ScheduleContext } from '../src/core/schedule';

const holidays = new Set(['2026-12-07', '2026-12-08', '2026-12-25', '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-24', '2027-03-25', '2027-03-26', '2027-04-02']);

function rule(p: Partial<RuleSpec> & { id: string }): RuleSpec {
  return {
    amount: 0, amountFrom: '2026-12', dayRule: { kind: 'business', n: 4 }, frequency: { kind: 'monthly', every: 1 },
    startMonth: '2026-12', endMonth: null, adjustment: null, overrides: {}, active: true, ...p,
  };
}

const sueldo = rule({ id: 'sueldo', amount: 1_900_000_00 });
const aguinaldo = rule({ id: 'sac', dayRule: { kind: 'fixed', day: 18, shift: 'previous' }, frequency: { kind: 'months', months: [6, 12] }, adjustment: { kind: 'linked', ruleId: 'sueldo', ratio: 0.5 } });
const alquiler = rule({
  id: 'alq', amount: 393_000_00, amountFrom: '2026-10', dayRule: { kind: 'fixed', day: 10, shift: 'next' }, endMonth: '2027-05',
  adjustment: { kind: 'index', index: 'ICL', everyMonths: 4, anchor: '2025-02' },
});
const garantia = rule({
  id: 'gar', amountFrom: '2026-02', startMonth: '2027-02', endMonth: '2027-05', dayRule: { kind: 'fixed', day: 10, shift: 'next' },
  frequency: { kind: 'months', months: [2] }, adjustment: { kind: 'deposit', ruleId: 'alq', currentDeposit: 300_000_00 },
});
const ctx: ScheduleContext = { holidays, monthlyInflation: 2, rules: new Map([sueldo, aguinaldo, alquiler, garantia].map((r) => [r.id, r])) };

describe('fechas', () => {
  it('4° día hábil con feriados (dic-2026 tiene 7 y 8 feriados)', () => {
    // 1 mar, 2 mié, 3 jue, 4 vie → 4° hábil = 4/12
    expect(dateIn({ kind: 'business', n: 4 }, '2026-12', holidays)).toBe('2026-12-04');
    // ene-2027: 1 feriado; 4,5,6,7 → 7/1
    expect(dateIn({ kind: 'business', n: 4 }, '2027-01', holidays)).toBe('2027-01-07');
    // feb-2027: 1,2,3,4 → 4/2 (carnaval 8 y 9 no afecta)
    expect(dateIn({ kind: 'business', n: 4 }, '2027-02', holidays)).toBe('2027-02-04');
  });
  it('día fijo que cae en no hábil se corre', () => {
    // 10/01/2027 es domingo → lunes 11
    expect(dateIn({ kind: 'fixed', day: 10, shift: 'next' }, '2027-01', holidays)).toBe('2027-01-11');
    // 18/12/2026 viernes, hábil
    expect(dateIn({ kind: 'fixed', day: 18, shift: 'previous' }, '2026-12', holidays)).toBe('2026-12-18');
    // 31 en febrero → 28
    expect(dateIn({ kind: 'fixed', day: 31, shift: 'none' }, '2027-02', holidays)).toBe('2027-02-28');
  });
});

describe('alquiler con ICL cada 4 meses desde feb-2025', () => {
  it('ajustes en feb, jun y oct', () => {
    expect(adjustmentSteps('2025-02', 4, '2026-10', '2027-01')).toBe(0);
    expect(adjustmentSteps('2025-02', 4, '2026-10', '2027-02')).toBe(1);
    expect(adjustmentSteps('2025-02', 4, '2026-10', '2027-06')).toBe(2);
    expect(nextAdjustment(alquiler.adjustment, '2026-12')).toBe('2027-02');
  });
  it('393.000 hasta enero; desde febrero estimado con 2% mensual x 4 meses; termina en mayo-2027', () => {
    const occ = occurrencesBetween(alquiler, '2026-12-01', '2027-12-31', ctx);
    expect(occ.map((o) => o.period)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
    expect(occ[0].amount).toBe(393_000_00);
    expect(occ[1].amount).toBe(393_000_00);
    expect(occ[1].estimated).toBe(false);
    const feb = Math.round(393_000_00 * Math.pow(1.02, 4));
    expect(occ[2].amount).toBe(feb);
    expect(occ[2].estimated).toBe(true);
    expect(occ[5].amount).toBe(feb);
  });
  it('un importe confirmado pisa la estimación', () => {
    const r = { ...alquiler, overrides: { '2027-02': 430_000_00 } };
    expect(amountFor(r, '2027-02', ctx).amount).toBe(430_000_00);
  });
});

describe('garantía', () => {
  it('febrero: nuevo alquiler − depósito vigente', () => {
    const occ = occurrencesBetween(garantia, '2026-12-01', '2027-12-31', ctx);
    expect(occ).toHaveLength(1);
    expect(occ[0].period).toBe('2027-02');
    expect(occ[0].amount).toBe(Math.round(393_000_00 * Math.pow(1.02, 4)) - 300_000_00);
  });
  it('sin depósito cargado, el importe queda pendiente', () => {
    const g = { ...garantia, adjustment: { kind: 'deposit' as const, ruleId: 'alq', currentDeposit: null } };
    expect(amountFor(g, '2027-02', ctx).amount).toBeNull();
  });
});

describe('sueldos y aguinaldo', () => {
  it('aguinaldo = 50% del sueldo en junio y diciembre', () => {
    const occ = occurrencesBetween(aguinaldo, '2026-12-01', '2027-12-31', ctx);
    expect(occ.map((o) => [o.date, o.amount])).toEqual([
      ['2026-12-18', 950_000_00],
      ['2027-06-18', 950_000_00],
      ['2027-12-17', 950_000_00], // 18/12/2027 es sábado → viernes 17
    ]);
  });
  it('un sueldo nuevo desde cierta fecha se propaga al aguinaldo', () => {
    const s2 = { ...sueldo, amount: 2_200_000_00, amountFrom: '2027-03' };
    const c2 = { ...ctx, rules: new Map(ctx.rules).set('sueldo', s2) };
    expect(amountFor(aguinaldo, '2027-06', c2).amount).toBe(1_100_000_00);
  });
  it('regla inactiva no genera nada', () => {
    expect(occurrencesBetween({ ...sueldo, active: false }, '2026-12-01', '2027-12-31', ctx)).toHaveLength(0);
  });
});
