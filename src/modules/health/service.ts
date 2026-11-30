import { financialHealth, type HealthResult } from '../../core/health';
import { runAdvisor } from '../advisor/service';

export async function currentHealth(): Promise<HealthResult | null> {
  const d = await runAdvisor();
  const s = d.situation;
  const dg = d.result.diagnosis;
  return financialHealth({
    monthlyIncome: s.monthlyIncome,
    negativeDate: s.negativeDate,
    min90: s.min90.balance,
    cushion: s.cushion,
    emergencyMonths: dg.emergencyMonths,
    emergencyTarget: d.profile?.emergencyMonths ?? 6,
    savingsRate: dg.savingsRate,
    debtServiceRatio: dg.debtServiceRatio,
    usdShare: dg.usdShare,
    minUsdPct: d.profile?.minUsdPct ?? 30,
    variableKnown: s.variableMonthly > 0,
  });
}
