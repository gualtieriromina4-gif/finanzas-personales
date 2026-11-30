import { getDB } from '../../data/db';
import { today, monthKey } from '../../core/dates';
import { financialHealth, type HealthResult } from '../../core/health';
import { runAdvisor } from '../advisor/service';

export interface HealthSnapshot {
  month: string;
  score: number;
  parts: Record<string, number>;
  at: string;
}

/** Guarda el puntaje del mes (se reemplaza durante el mes; los meses cerrados quedan como historia). */
async function record(h: HealthResult): Promise<void> {
  try {
    await getDB().table('healthHistory').put({ month: monthKey(today()), score: h.score, parts: Object.fromEntries(h.parts.map((p) => [p.id, p.score])), at: new Date().toISOString() } satisfies HealthSnapshot);
  } catch {
    /* no bloquear la vista */
  }
}

export async function healthHistory(): Promise<HealthSnapshot[]> {
  return ((await getDB().table('healthHistory').toArray()) as HealthSnapshot[]).sort((a, b) => a.month.localeCompare(b.month));
}

export async function currentHealth(): Promise<HealthResult | null> {
  const h = await computeHealth();
  if (h) void record(h);
  return h;
}

async function computeHealth(): Promise<HealthResult | null> {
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
