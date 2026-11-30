/**
 * Salud financiera: un puntaje de 0 a 100 armado con indicadores simples y explicados.
 * Los pesos y umbrales son datos: se pueden ajustar sin tocar la lógica.
 */
export interface HealthInput {
  monthlyIncome: number;
  negativeDate: string | null;
  min90: number;
  cushion: number;
  emergencyMonths: number;
  emergencyTarget: number; // meses
  savingsRate: number | null; // %
  debtServiceRatio: number | null; // %
  usdShare: number | null; // %
  minUsdPct: number; // %
  variableKnown: boolean;
}

export interface HealthPart {
  id: 'liquidez' | 'emergencia' | 'ahorro' | 'deudas' | 'proteccion';
  label: string;
  score: number; // 0–100
  weight: number;
  detail: string;
  tip: string;
}

export interface HealthResult {
  score: number;
  label: 'Muy buena' | 'Buena' | 'Regular' | 'Frágil';
  tone: 'success' | 'info' | 'warning' | 'danger';
  parts: HealthPart[];
  weakest: HealthPart | null;
  caveat: string | null;
}

const clamp = (x: number) => Math.max(0, Math.min(100, Math.round(x)));
const lin = (x: number, zeroAt: number, fullAt: number) => clamp(((x - zeroAt) / (fullAt - zeroAt)) * 100);
const pct = (x: number) => `${x.toLocaleString('es-AR', { maximumFractionDigits: 0 })}%`;
const mo = (x: number) => `${x.toLocaleString('es-AR', { maximumFractionDigits: 1 })} meses`;

export const HEALTH_WEIGHTS = { liquidez: 25, emergencia: 25, ahorro: 20, deudas: 15, proteccion: 15 } as const;

export function financialHealth(h: HealthInput): HealthResult | null {
  if (!h.monthlyIncome) return null;
  const parts: HealthPart[] = [
    {
      id: 'liquidez', label: 'Liquidez futura', weight: HEALTH_WEIGHTS.liquidez,
      score: h.negativeDate ? 0 : h.min90 < h.cushion ? 50 : 100,
      detail: h.negativeDate ? 'El saldo proyectado queda en negativo' : h.min90 < h.cushion ? 'En los próximos 90 días bajás del colchón' : 'Cubrís todos los pagos previstos',
      tip: 'Revisá el flujo de fondos: posponé un gasto o separá plata para el mes justo.',
    },
    {
      id: 'emergencia', label: 'Fondo de emergencia', weight: HEALTH_WEIGHTS.emergencia,
      score: lin(h.emergencyMonths, 0, h.emergencyTarget),
      detail: `${mo(h.emergencyMonths)} de ${h.emergencyTarget} recomendados`,
      tip: 'Separá un fondo de emergencia en una remunerada o money market.',
    },
    {
      id: 'ahorro', label: 'Capacidad de ahorro', weight: HEALTH_WEIGHTS.ahorro,
      score: h.savingsRate == null ? 0 : lin(h.savingsRate, 0, 20),
      detail: h.savingsRate == null ? 'Sin datos' : `Ahorrás ${pct(h.savingsRate)} de lo que ingresa (meta: 20%)`,
      tip: 'Revisá gastos variables y suscripciones: cada punto de ahorro suma.',
    },
    {
      id: 'deudas', label: 'Endeudamiento', weight: HEALTH_WEIGHTS.deudas,
      score: h.debtServiceRatio == null ? 100 : lin(-h.debtServiceRatio, -40, -10),
      detail: h.debtServiceRatio ? `Las cuotas de deudas son ${pct(h.debtServiceRatio)} del ingreso` : 'Sin cuotas de préstamos',
      tip: 'Priorizá cancelar las deudas más caras antes de invertir.',
    },
    {
      id: 'proteccion', label: 'Protección en moneda dura', weight: HEALTH_WEIGHTS.proteccion,
      score: h.minUsdPct ? lin(h.usdShare ?? 0, 0, h.minUsdPct) : 100,
      detail: `${pct(h.usdShare ?? 0)} del ahorro en dólares (mínimo sugerido ${pct(h.minUsdPct)})`,
      tip: 'Sumá dólares de a poco para no depender solo del peso.',
    },
  ];
  const total = parts.reduce((a, p) => a + p.weight, 0);
  const score = clamp(parts.reduce((a, p) => a + p.score * p.weight, 0) / total);
  const [label, tone]: [HealthResult['label'], HealthResult['tone']] =
    score >= 80 ? ['Muy buena', 'success'] : score >= 60 ? ['Buena', 'info'] : score >= 40 ? ['Regular', 'warning'] : ['Frágil', 'danger'];
  const weakest = parts.filter((p) => p.score < 100).sort((a, b) => (100 - b.score) * b.weight - (100 - a.score) * a.weight)[0] ?? null;
  return { score, label, tone, parts, weakest, caveat: h.variableKnown ? null : 'Sin gasto variable cargado: el puntaje sale optimista.' };
}
