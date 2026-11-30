/**
 * Simulador de estrategias (lógica pura).
 * Una estrategia = reparto porcentual por clase de instrumento, que se aplica al capital inicial
 * y a cada aporte mensual. Se proyecta mes a mes con rendimientos derivados de supuestos
 * explícitos y en tres escenarios. Resultado en pesos nominales, pesos de hoy y dólares.
 * No predice: muestra qué pasaría SI se cumplen los supuestos.
 */
import type { Cents } from './money';
import { INSTRUMENTS, instrument, type InstrumentClass } from './instruments';

export type Mix = Partial<Record<InstrumentClass, number>>;

export interface Strategy {
  id: string;
  name: string;
  description: string;
  mix: Mix;
  custom?: boolean;
}

/** Estrategias base (datos). Se agregan más sin tocar el motor. */
export const BUILTIN_STRATEGIES: Strategy[] = [
  { id: 'cuenta', name: 'Dejarlo en la cuenta', description: 'Sin invertir: sirve de punto de comparación para ver cuánto se pierde con la inflación.', mix: { cuenta: 100 } },
  { id: 'remunerada', name: 'Todo en remunerada / money market', description: 'Disponible siempre, riesgo muy bajo, rinde la tasa de corto plazo.', mix: { money_market: 100 } },
  { id: 'plazo_fijo', name: 'Plazo fijo renovado cada 30 días', description: 'Tasa conocida, dinero inmovilizado de a 30 días.', mix: { plazo_fijo: 100 } },
  { id: 'usd', name: 'Comprar dólares todos los meses', description: 'Todo el ahorro a dólar MEP: protege de la devaluación, pero el dólar no genera renta.', mix: { usd: 100 } },
  { id: 'conservador_cedears', name: '80% conservador + 20% CEDEARs', description: 'Base segura en pesos con una porción en bolsa del exterior para crecer en dólares.', mix: { money_market: 40, plazo_fijo: 40, cedears: 20 } },
];

export interface MacroAssumptions {
  inflationMonthly: number; // %
  devaluationMonthly: number; // %
  equityUsdYearly: number; // %
  fixedTermTna: number | null; // %
  moneyMarketTna: number | null; // %
  remuneradaTna: number | null; // %
  /** Dólar MEP de hoy, en centavos por USD. */
  usdRate: Cents | null;
}

export type ScenarioId = 'crisis' | 'base' | 'calma';

export interface Scenario {
  id: ScenarioId;
  label: string;
  description: string;
  inflationMult: number;
  devalMult: number;
  /** Puntos anuales sumados al rendimiento en USD de la renta variable. */
  equityShift: number;
  /** Rendimiento anual en USD de los bonos en dólares. */
  usdBondYield: number;
  /** Parte del cambio de inflación que se traslada a las tasas en pesos. */
  ratePassThrough: number;
}

export const SCENARIOS: Scenario[] = [
  { id: 'crisis', label: 'Crisis', description: 'Inflación 60% más alta, el dólar sube el triple de lo supuesto, las tasas en pesos quedan atrás y la bolsa cae fuerte.', inflationMult: 1.6, devalMult: 3, equityShift: -18, usdBondYield: -6, ratePassThrough: 0.5 },
  { id: 'base', label: 'Base', description: 'Se cumplen los supuestos actuales.', inflationMult: 1, devalMult: 1, equityShift: 0, usdBondYield: 7, ratePassThrough: 0.7 },
  { id: 'calma', label: 'Calma', description: 'Inflación y devaluación bajan a la mitad; la bolsa va algo mejor que el promedio.', inflationMult: 0.55, devalMult: 0.5, equityShift: 4, usdBondYield: 10, ratePassThrough: 0.8 },
];

const yearlyToMonthly = (pctYear: number) => Math.pow(1 + pctYear / 100, 1 / 12) - 1;
const tnaToMonthly = (tna: number) => tna / 100 / 12;
const compound = (...r: number[]) => r.reduce((a, x) => a * (1 + x), 1) - 1;

export interface ScenarioRates {
  inflation: number; // mensual (fracción)
  devaluation: number; // mensual (fracción)
  returns: Record<InstrumentClass, number>; // mensual en pesos (fracción)
  tna: { fixedTerm: number; moneyMarket: number; remunerada: number };
  equityUsdYearly: number;
}

export function scenarioRates(a: MacroAssumptions, sc: Scenario): ScenarioRates {
  const infl = (a.inflationMonthly * sc.inflationMult) / 100;
  const dev = (a.devaluationMonthly * sc.devalMult) / 100;
  const inflDeltaTna = (a.inflationMonthly * sc.inflationMult - a.inflationMonthly) * 12 * sc.ratePassThrough;
  // Sin datos de mercado: tasas de corto plazo ≈ 85% de la inflación anualizada.
  const fallback = a.inflationMonthly * 12 * 0.85;
  const mmTna = Math.max(0, (a.moneyMarketTna ?? a.remuneradaTna ?? fallback) + inflDeltaTna);
  const remTna = Math.max(0, (a.remuneradaTna ?? a.moneyMarketTna ?? fallback) + inflDeltaTna);
  const pfTna = Math.max(0, (a.fixedTermTna ?? (a.moneyMarketTna ?? fallback) + 3) + inflDeltaTna);
  const eqYear = a.equityUsdYearly + sc.equityShift;
  const eq = yearlyToMonthly(eqYear);
  const returns: Record<InstrumentClass, number> = {
    cuenta: 0,
    remunerada: tnaToMonthly(remTna),
    money_market: tnaToMonthly(mmTna),
    plazo_fijo: tnaToMonthly(pfTna),
    plazo_fijo_uva: compound(infl, tnaToMonthly(1)),
    fci_t1: tnaToMonthly(mmTna + 2),
    bonos_cer: compound(infl, yearlyToMonthly(4)),
    usd: dev,
    bonos_usd: compound(dev, yearlyToMonthly(sc.usdBondYield)),
    cedears: compound(dev, eq),
    acciones: compound(dev, yearlyToMonthly(eqYear + 2)),
    cripto: compound(dev, yearlyToMonthly(sc.equityShift * 2)),
    otro: infl,
  };
  return { inflation: infl, devaluation: dev, returns, tna: { fixedTerm: pfTna, moneyMarket: mmTna, remunerada: remTna }, equityUsdYearly: eqYear };
}

export interface SimPoint {
  month: number;
  nominal: Cents;
  /** En pesos de hoy (descontada la inflación del escenario). */
  real: Cents;
  /** En centavos de dólar (al MEP proyectado del escenario). */
  usd: Cents | null;
  contributed: Cents;
  contributedReal: Cents;
}

export interface SimInput {
  initial: Cents;
  /** Aportes nominales conocidos mes a mes (mes 1 en adelante). Negativos = retiros. */
  contributions: Cents[];
  /** Aporte de los meses sin dato: se toma este valor y se ajusta por la inflación del escenario. */
  contributionAfter: Cents;
  months: number;
}

export function mixTotal(mix: Mix): number {
  return Object.values(mix).reduce((a, b) => a + (b ?? 0), 0);
}

export function simulate(strategy: Strategy, input: SimInput, a: MacroAssumptions, sc: Scenario): SimPoint[] {
  const r = scenarioRates(a, sc);
  const total = mixTotal(strategy.mix) || 100;
  const weights = Object.entries(strategy.mix).filter(([, v]) => (v ?? 0) > 0).map(([k, v]) => [k as InstrumentClass, (v ?? 0) / total] as const);
  const bal = new Map<InstrumentClass, number>(weights.map(([k, w]) => [k, Math.max(0, input.initial) * w]));
  const known = input.contributions.length;
  let cumInfl = 1;
  let usdRate = a.usdRate ?? null;
  let contributed = Math.max(0, input.initial);
  let contributedReal = contributed;
  const out: SimPoint[] = [{ month: 0, nominal: Math.round(contributed), real: Math.round(contributed), usd: usdRate ? Math.round((contributed / usdRate) * 100) : null, contributed, contributedReal }];
  for (let m = 1; m <= input.months; m++) {
    for (const [k, v] of bal) bal.set(k, v * (1 + r.returns[k]));
    cumInfl *= 1 + r.inflation;
    if (usdRate) usdRate *= 1 + r.devaluation;
    const c = m <= known ? input.contributions[m - 1] : input.contributionAfter * Math.pow(1 + r.inflation, m - known);
    const sum = [...bal.values()].reduce((x, y) => x + y, 0);
    if (c >= 0) {
      for (const [k, w] of weights) bal.set(k, (bal.get(k) ?? 0) + c * w);
    } else if (sum > 0) {
      const f = Math.max(0, 1 + c / sum);
      for (const [k, v] of bal) bal.set(k, v * f);
    }
    contributed += c;
    contributedReal += c / cumInfl;
    const nominal = [...bal.values()].reduce((x, y) => x + y, 0);
    out.push({
      month: m,
      nominal: Math.round(nominal),
      real: Math.round(nominal / cumInfl),
      usd: usdRate ? Math.round((nominal / usdRate) * 100) : null,
      contributed: Math.round(contributed),
      contributedReal: Math.round(contributedReal),
    });
  }
  return out;
}

/** Riesgo promedio ponderado (1 a 5). */
export function mixRisk(mix: Mix): number {
  const t = mixTotal(mix) || 1;
  return Object.entries(mix).reduce((a, [k, v]) => a + (instrument(k as InstrumentClass)?.risk ?? 3) * (v ?? 0), 0) / t;
}

/** Porcentaje en moneda dura. */
export function mixUsdShare(mix: Mix): number {
  const t = mixTotal(mix) || 1;
  return (Object.entries(mix).reduce((a, [k, v]) => a + (instrument(k as InstrumentClass)?.currency === 'USD' ? v ?? 0 : 0), 0) / t) * 100;
}

/** Rendimiento anual equivalente (nominal, en pesos) de la mezcla en un escenario. */
export function mixYearlyReturn(mix: Mix, r: ScenarioRates): number {
  const t = mixTotal(mix) || 1;
  const monthly = Object.entries(mix).reduce((a, [k, v]) => a + r.returns[k as InstrumentClass] * ((v ?? 0) / t), 0);
  return (Math.pow(1 + monthly, 12) - 1) * 100;
}

/** Advertencias: instrumentos cuyo plazo mínimo recomendado supera el horizonte. */
export function horizonWarnings(mix: Mix, months: number): string[] {
  return Object.entries(mix)
    .filter(([k, v]) => (v ?? 0) > 0 && (instrument(k as InstrumentClass)?.minHorizonMonths ?? 0) > months)
    .map(([k]) => instrument(k as InstrumentClass)!.label);
}

export const SIM_CLASSES: InstrumentClass[] = INSTRUMENTS.map((i) => i.id).filter((c) => c !== 'otro');
