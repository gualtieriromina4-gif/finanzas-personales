import { getSettings } from '../../data/settings';
import type { Cents } from '../../core/money';
import { today } from '../../core/dates';
import { BUILTIN_STRATEGIES, type MacroAssumptions, type Strategy } from '../../core/simulator';
import type { InvestorProfile } from '../../core/advisor/profiles';
import { rateOn } from '../fx/service';
import { runAdvisor } from '../advisor/service';

export interface SimContext {
  assumptions: MacroAssumptions;
  investableNow: Cents;
  free60: Cents;
  emergencyTarget: Cents | null;
  contributions: Cents[];
  contributionAfter: Cents;
  avgSurplus: Cents;
  profile: InvestorProfile | null;
  strategies: Strategy[];
  marketDate: string | null;
  inflationSource: string;
}

/** Arma los datos del simulador a partir de tu situación real (flujo de fondos y asesor). */
export async function simContext(): Promise<SimContext> {
  const d = await runAdvisor();
  const rows = d.cashflow.months.slice(1);
  const contributions = rows.map((r) => r.closing - r.opening);
  const last = contributions.slice(-12);
  const contributionAfter = last.length ? Math.round(last.reduce((a, b) => a + b, 0) / last.length) : 0;
  const usd = await rateOn('USD', today(), 'mep');
  const a = d.assumptions;
  const p = d.profile;
  const strategies = [...BUILTIN_STRATEGIES];
  if (p) strategies.push({ id: 'perfil', name: `Sugerida para perfil ${p.label.toLowerCase()}`, description: 'El reparto de largo plazo que propone el asesor para tu perfil.', mix: p.longTermMix });
  strategies.push(...getSettings().customStrategies.map((s) => ({ ...s, custom: true })));
  const emergency = d.result.layers.find((l) => l.id === 'emergencia');
  return {
    assumptions: {
      inflationMonthly: a.inflationMonthly,
      devaluationMonthly: a.devaluationMonthly,
      equityUsdYearly: a.equityUsdYearly,
      fixedTermTna: a.fixedTermTna,
      moneyMarketTna: a.moneyMarketTna,
      remuneradaTna: a.bestRemuneradaTna,
      usdRate: usd?.rate ?? null,
    },
    investableNow: d.result.investableNow,
    free60: d.result.free60,
    emergencyTarget: emergency?.target ?? null,
    contributions,
    contributionAfter,
    avgSurplus: d.situation.monthlySurplus,
    profile: p,
    strategies,
    marketDate: a.marketDate,
    inflationSource: a.inflationSource,
  };
}
