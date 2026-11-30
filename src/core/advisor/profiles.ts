/**
 * Perfiles de inversora (DATOS, no lógica). Se pueden ajustar o agregar sin tocar el motor.
 */
import type { InstrumentClass } from '../instruments';

export type ProfileId = 'conservador' | 'moderado' | 'agresivo';

export interface InvestorProfile {
  id: ProfileId;
  label: string;
  description: string;
  /** Meses de gastos esenciales para el fondo de emergencia. */
  emergencyMonths: number;
  /** Riesgo máximo promedio aceptado de la cartera (1 a 5). */
  maxAvgRisk: number;
  /** Porcentaje máximo en renta variable (CEDEARs, acciones, cripto). */
  maxEquityPct: number;
  /** Porcentaje mínimo del ahorro de largo plazo en moneda dura. */
  minUsdPct: number;
  /** Reparto sugerido del excedente de largo plazo (suma 100). */
  longTermMix: Partial<Record<InstrumentClass, number>>;
}

export const PROFILES: Record<ProfileId, InvestorProfile> = {
  conservador: {
    id: 'conservador',
    label: 'Conservadora',
    description: 'Prioriza no perder. Acepta rendir menos a cambio de estabilidad y liquidez.',
    emergencyMonths: 6,
    maxAvgRisk: 2,
    maxEquityPct: 10,
    minUsdPct: 30,
    longTermMix: { money_market: 25, plazo_fijo: 25, bonos_cer: 20, usd: 25, cedears: 5 },
  },
  moderado: {
    id: 'moderado',
    label: 'Moderada',
    description: 'Busca crecer por encima de la inflación aceptando altibajos moderados en una parte del ahorro.',
    emergencyMonths: 6,
    maxAvgRisk: 3,
    maxEquityPct: 30,
    minUsdPct: 40,
    longTermMix: { money_market: 10, plazo_fijo: 10, bonos_cer: 20, usd: 30, cedears: 25, bonos_usd: 5 },
  },
  agresivo: {
    id: 'agresivo',
    label: 'Agresiva',
    description: 'Prioriza el crecimiento de largo plazo y tolera caídas fuertes temporarias.',
    emergencyMonths: 4,
    maxAvgRisk: 4,
    maxEquityPct: 60,
    minUsdPct: 50,
    longTermMix: { money_market: 5, bonos_cer: 10, usd: 20, cedears: 45, acciones: 10, bonos_usd: 10 },
  },
};

/* ───────── Cuestionario ───────── */

export interface Question {
  id: string;
  text: string;
  options: Array<{ label: string; score: number }>;
}

export const QUESTIONNAIRE: Question[] = [
  {
    id: 'horizon',
    text: '¿Cuándo pensás usar la mayor parte de tus ahorros?',
    options: [
      { label: 'En menos de 1 año', score: 0 },
      { label: 'Entre 1 y 3 años', score: 1 },
      { label: 'Entre 3 y 5 años', score: 2 },
      { label: 'En más de 5 años', score: 3 },
    ],
  },
  {
    id: 'drop',
    text: 'Si una inversión cae 20% en un mes, ¿qué harías?',
    options: [
      { label: 'Vendo todo para no perder más', score: 0 },
      { label: 'Vendo una parte', score: 1 },
      { label: 'Espero a que se recupere', score: 2 },
      { label: 'Compro más aprovechando el precio', score: 3 },
    ],
  },
  {
    id: 'income',
    text: '¿Qué tan estables son los ingresos del hogar?',
    options: [
      { label: 'Variables o inciertos', score: 0 },
      { label: 'Bastante estables', score: 1 },
      { label: 'Muy estables (relación de dependencia, dos ingresos)', score: 2 },
    ],
  },
  {
    id: 'knowledge',
    text: '¿Cuánta experiencia tenés invirtiendo?',
    options: [
      { label: 'Ninguna: solo cuentas y plazo fijo', score: 0 },
      { label: 'Algo: FCI, dólar MEP', score: 1 },
      { label: 'Bastante: bonos, CEDEARs, acciones', score: 2 },
    ],
  },
  {
    id: 'goal',
    text: '¿Qué es más importante para vos?',
    options: [
      { label: 'Que el dinero esté siempre disponible y no baje', score: 0 },
      { label: 'Ganarle a la inflación con poco riesgo', score: 1 },
      { label: 'Hacer crecer el patrimonio en el largo plazo', score: 3 },
    ],
  },
];

export function profileFromAnswers(scores: number[]): ProfileId {
  const total = scores.reduce((a, b) => a + b, 0);
  const max = QUESTIONNAIRE.reduce((a, q) => a + Math.max(...q.options.map((o) => o.score)), 0);
  const pct = total / max;
  return pct < 0.4 ? 'conservador' : pct < 0.72 ? 'moderado' : 'agresivo';
}
