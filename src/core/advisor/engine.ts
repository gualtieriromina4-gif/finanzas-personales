/**
 * Motor del Asesor Financiero (lógica pura, verificable).
 *
 * 1. Recibe la SITUACIÓN (lo que la app sabe de tus finanzas) y los SUPUESTOS de mercado.
 * 2. Calcula el reparto por CAPAS: operativa → emergencia → deudas caras → objetivos → largo plazo.
 * 3. Corre las REGLAS: cada una mira algo puntual y devuelve recomendaciones explicadas.
 *
 * Extensible: una regla nueva es una función más en `RULES` (o registrada con `registerRule`).
 * Una IA futura puede redactar o profundizar a partir del mismo análisis, sin cambiar los números.
 */
import type { Cents } from '../money';
import { formatMoney } from '../money';
import { formatDate, formatMonth, type ISODate } from '../dates';
import { instrument, type InstrumentClass } from '../instruments';
import type { InvestorProfile } from './profiles';

/* ───────────── Entradas ───────────── */

export interface LiquidAccount {
  id: string;
  name: string;
  balance: Cents; // ARS
  cls: InstrumentClass; // 'cuenta' si no rinde
  tna: number | null;
  cap: Cents | null;
}

export interface Holding {
  id: string;
  name: string;
  valueARS: Cents;
  cls: InstrumentClass;
}

export interface Debt {
  id: string;
  name: string;
  balance: Cents;
  tna: number;
  cft: number | null;
  monthlyPayment: Cents;
}

export interface GoalInfo {
  name: string;
  remaining: Cents;
  monthsLeft: number | null;
  monthlyNeeded: Cents | null;
  status: string;
  currency: 'ARS' | 'USD';
}

export interface BigOutflow {
  date: ISODate;
  label: string;
  amount: Cents;
}

export interface Situation {
  today: ISODate;
  liquidARS: Cents;
  liquidAccounts: LiquidAccount[];
  /** Dólares en cuentas disponibles, valuados en pesos. */
  usdLiquidARS: Cents;
  holdings: Holding[];
  monthlyIncome: Cents;
  monthlyExpenses: Cents;
  monthlySurplus: Cents;
  /** Egresos previstos en los próximos 15 días. */
  outflows15: Cents;
  /** Saldo mínimo proyectado en los próximos 60 / 90 días. */
  min60: Cents;
  min90: { date: ISODate; balance: Cents };
  cushion: Cents;
  negativeDate: ISODate | null;
  bigOutflows: BigOutflow[];
  debts: Debt[];
  goals: GoalInfo[];
  netWorth: Cents;
  /** Gasto variable mensual estimado (súper, salidas…). 0 = no hay dato. */
  variableMonthly: Cents;
}

export interface Assumptions {
  inflationMonthly: number; // %
  inflationSource: string;
  fixedTermTna: number | null; // %
  fixedTermBank: string | null;
  moneyMarketTna: number | null; // %
  bestRemuneradaTna: number | null; // % (de tus cuentas)
  devaluationMonthly: number; // %
  equityUsdYearly: number; // %
  marketDate: ISODate | null;
}

/* ───────────── Salidas ───────────── */

export type Priority = 'alta' | 'media' | 'baja';
export type Category = 'liquidez' | 'emergencia' | 'deuda' | 'inversion' | 'objetivos' | 'riesgo' | 'datos';

export interface Recommendation {
  id: string;
  priority: Priority;
  category: Category;
  title: string;
  message: string;
  /** Explicación en lenguaje simple del porqué. */
  why: string;
  /** Datos usados (para que se puedan verificar). */
  data: Array<{ label: string; value: string }>;
  action?: string;
  /** Claves del glosario relacionadas. */
  glossary?: string[];
}

export interface Layer {
  id: 'operativa' | 'emergencia' | 'deudas' | 'objetivos' | 'largo_plazo';
  label: string;
  amount: Cents;
  target: Cents | null;
  where: string;
  why: string;
}

export interface Diagnosis {
  liquidityMonths: number;
  emergencyMonths: number;
  savingsRate: number | null; // %
  debtServiceRatio: number | null; // % del ingreso
  usdShare: number | null; // % del ahorro
  equityShare: number | null; // % del ahorro
  avgRisk: number | null;
}

export interface AdviceResult {
  layers: Layer[];
  diagnosis: Diagnosis;
  recommendations: Recommendation[];
  /** Dinero disponible hoy que no hace falta en 60 días (antes de capas). */
  free60: Cents;
  investableNow: Cents;
  longTermAllocation: Array<{ cls: InstrumentClass; label: string; pct: number; amount: Cents }>;
}

export interface AdviceContext {
  s: Situation;
  a: Assumptions;
  p: InvestorProfile | null;
  layers: Layer[];
  diagnosis: Diagnosis;
  free60: Cents;
  lowRiskHoldings: Cents;
  emergencyTarget: Cents;
  emergencyGap: Cents;
  investableNow: Cents;
  debtPayoff: Cents;
  goalReserve: Cents;
  longTerm: Cents;
  conservativeYield: number; // TNA % de lo más conservador disponible
}

export type Rule = (ctx: AdviceContext) => Recommendation[];

/* ───────────── Utilidades ───────────── */

const m = (c: Cents) => formatMoney(c, 'ARS', { decimals: 'never' });
const pct = (x: number) => `${x.toLocaleString('es-AR', { maximumFractionDigits: 1 })}%`;
const isEquity = (c: InstrumentClass) => c === 'cedears' || c === 'acciones' || c === 'cripto';
const isHard = (c: InstrumentClass) => instrument(c)?.currency === 'USD';
const roundTo = (c: Cents, step = 10_000_00) => Math.max(0, Math.round(c / step) * step);

/* ───────────── Capas ───────────── */

export function buildContext(s: Situation, a: Assumptions, p: InvestorProfile | null): AdviceContext {
  // Libre: lo que no hace falta para el mínimo proyectado a 60 días ni para los pagos de los próximos 15.
  const free60 = Math.max(0, Math.min(s.min60, s.liquidARS - s.outflows15) - s.cushion);
  const lowRiskHoldings = s.holdings.filter((h) => (instrument(h.cls)?.risk ?? 3) <= 2 && (instrument(h.cls)?.liquidityDays ?? 30) <= 1).reduce((x, h) => x + h.valueARS, 0);
  const months = p?.emergencyMonths ?? 6;
  const emergencyTarget = Math.round(months * s.monthlyExpenses);
  const emergencyGap = Math.max(0, emergencyTarget - lowRiskHoldings);
  const investableNow = Math.max(0, free60 - emergencyGap);
  const conservativeYield = Math.max(a.moneyMarketTna ?? 0, a.bestRemuneradaTna ?? 0, a.fixedTermTna ?? 0);
  let left = investableNow;
  const expensive = s.debts.filter((d) => (d.cft ?? d.tna) > conservativeYield + 5).sort((x, y) => (y.cft ?? y.tna) - (x.cft ?? x.tna));
  const debtPayoff = Math.min(left, expensive.reduce((x, d) => x + d.balance, 0));
  left -= debtPayoff;
  const shortGoals = s.goals.filter((g) => g.currency === 'ARS' && g.status !== 'achieved' && g.monthsLeft != null && g.monthsLeft <= 12);
  const goalReserve = Math.min(left, shortGoals.reduce((x, g) => x + g.remaining, 0));
  left -= goalReserve;
  const longTerm = left;

  const quick = (a.moneyMarketTna ?? 0) >= (a.bestRemuneradaTna ?? 0) ? 'FCI money market' : 'cuenta remunerada';
  const operating = Math.max(0, s.liquidARS - free60);
  const emergencyIn = Math.min(emergencyTarget, lowRiskHoldings + Math.min(free60, emergencyGap));
  const layers: Layer[] = [
    { id: 'operativa', label: 'Operativa (próximos 60 días)', amount: operating, target: null, where: `Cuenta o ${quick}, disponible al instante`, why: 'Cubre los vencimientos y gastos previstos hasta dentro de 2 meses más el colchón. No conviene inmovilizarla.' },
    { id: 'emergencia', label: `Fondo de emergencia (${months} meses)`, amount: emergencyIn, target: emergencyTarget, where: `${quick[0].toUpperCase()}${quick.slice(1)}`, why: `Cubre ${months} meses de gastos ante un imprevisto (pérdida de ingreso, salud, auto). Debe estar disponible en el día y sin riesgo.` },
    { id: 'deudas', label: 'Cancelar deudas caras', amount: debtPayoff, target: expensive.reduce((x, d) => x + d.balance, 0) || null, where: 'Precancelación', why: 'Una deuda que cuesta más de lo que rinde una inversión segura conviene pagarla primero: es una "ganancia" garantizada.' },
    { id: 'objetivos', label: 'Objetivos de menos de 12 meses', amount: goalReserve, target: shortGoals.reduce((x, g) => x + g.remaining, 0) || null, where: (a.fixedTermTna ?? 0) > (a.moneyMarketTna ?? 0) + 1.5 ? 'Plazo fijo a la fecha del objetivo' : 'FCI money market o plazo fijo corto', why: 'Plata con fecha cercana no debe ir a instrumentos que puedan bajar justo cuando la necesitás.' },
    { id: 'largo_plazo', label: 'Excedente de largo plazo', amount: longTerm, target: null, where: p ? `Mezcla según perfil ${p.label.toLowerCase()}` : 'Definí tu perfil para sugerir el reparto', why: 'Es lo que sobra con todo lo anterior cubierto: puede asumir más plazo y riesgo para crecer.' },
  ];

  const savings = free60 + s.holdings.reduce((x, h) => x + h.valueARS, 0) + s.usdLiquidARS;
  const hard = s.holdings.filter((h) => isHard(h.cls)).reduce((x, h) => x + h.valueARS, 0) + s.usdLiquidARS;
  const equity = s.holdings.filter((h) => isEquity(h.cls)).reduce((x, h) => x + h.valueARS, 0);
  const totalH = s.holdings.reduce((x, h) => x + h.valueARS, 0);
  const avgRisk = totalH ? s.holdings.reduce((x, h) => x + (instrument(h.cls)?.risk ?? 3) * h.valueARS, 0) / totalH : null;
  const debtService = s.debts.reduce((x, d) => x + d.monthlyPayment, 0);
  const diagnosis: Diagnosis = {
    liquidityMonths: s.monthlyExpenses ? s.liquidARS / s.monthlyExpenses : 0,
    emergencyMonths: s.monthlyExpenses ? (lowRiskHoldings + free60) / s.monthlyExpenses : 0,
    savingsRate: s.monthlyIncome ? (s.monthlySurplus / s.monthlyIncome) * 100 : null,
    debtServiceRatio: s.monthlyIncome ? (debtService / s.monthlyIncome) * 100 : null,
    usdShare: savings ? (hard / savings) * 100 : null,
    equityShare: savings ? (equity / savings) * 100 : null,
    avgRisk,
  };
  return { s, a, p, layers, diagnosis, free60, lowRiskHoldings, emergencyTarget, emergencyGap, investableNow, debtPayoff, goalReserve, longTerm, conservativeYield };
}

/* ───────────── Reglas ───────────── */

const ruleLiquidity: Rule = ({ s }) => {
  if (s.negativeDate)
    return [{
      id: 'liquidez-negativa', priority: 'alta', category: 'liquidez',
      title: `Tu saldo proyectado queda negativo el ${formatDate(s.negativeDate)}`,
      message: 'Antes de invertir, hay que cubrir ese bache: posponer un gasto, adelantar un ingreso o rescatar una inversión líquida.',
      why: 'Si el saldo queda en negativo vas a pagar intereses de descubierto o atrasarte en un pago, y eso cuesta más de lo que rinde cualquier inversión.',
      data: [{ label: 'Saldo mínimo en 90 días', value: m(s.min90.balance) }, { label: 'Fecha', value: formatDate(s.min90.date) }],
      action: 'Revisar Flujo de fondos', glossary: ['liquidez'],
    }];
  if (s.min90.balance < s.cushion)
    return [{
      id: 'liquidez-colchon', priority: 'media', category: 'liquidez',
      title: `El ${formatDate(s.min90.date)} bajarías del colchón`,
      message: `El saldo proyectado llega a ${m(s.min90.balance)}, por debajo de tu colchón de ${m(s.cushion)}. Conviene no inmovilizar dinero hasta esa fecha.`,
      why: 'El colchón existe para absorber gastos no previstos. Si ya lo vas a usar por gastos previstos, cualquier imprevisto te deja sin margen.',
      data: [{ label: 'Colchón', value: m(s.cushion) }],
      glossary: ['liquidez'],
    }];
  return [];
};

const ruleIdle: Rule = ({ s, a }) => {
  const nonRem = s.liquidAccounts.filter((x) => x.cls === 'cuenta' && x.balance > 0);
  const total = nonRem.reduce((x, y) => x + y.balance, 0);
  const idle = Math.max(0, total - s.outflows15);
  const loss = Math.round(idle * (a.inflationMonthly / 100));
  if (idle < 100_000_00 || (s.monthlyIncome && loss < s.monthlyIncome * 0.005)) return [];
  const best = Math.max(a.moneyMarketTna ?? 0, a.bestRemuneradaTna ?? 0);
  return [{
    id: 'dinero-inmovilizado', priority: 'media', category: 'inversion',
    title: `Tenés ${m(idle)} sin rendir`,
    message: `${nonRem.map((x) => x.name).join(', ')} ${nonRem.length > 1 ? 'no generan' : 'no genera'} interés. Lo que no necesitás en los próximos 15 días podría estar en una cuenta remunerada o FCI money market${best ? ` (~${pct(best)} TNA)` : ''}, que se puede usar en el momento.`,
    why: `Con inflación de ~${pct(a.inflationMonthly)} mensual, ese dinero pierde unos ${m(loss)} de poder de compra por mes. Moverlo no cambia tu liquidez: se puede rescatar en el día.`,
    data: [{ label: 'Saldo sin remunerar', value: m(total) }, { label: 'Pagos en 15 días', value: m(s.outflows15) }, { label: 'Inflación supuesta', value: `${pct(a.inflationMonthly)} mensual` }],
    action: `Mover ~${m(roundTo(idle))} a una cuenta remunerada o FCI money market`, glossary: ['remunerada', 'money_market'],
  }];
};

const ruleEmergency: Rule = ({ s, p, emergencyTarget, emergencyGap, diagnosis, free60 }) => {
  if (!s.monthlyExpenses) return [];
  const months = p?.emergencyMonths ?? 6;
  if (emergencyGap <= 0)
    return [{
      id: 'emergencia-ok', priority: 'baja', category: 'emergencia', title: 'Fondo de emergencia cubierto',
      message: `Tenés cubiertos al menos ${months} meses de gastos en instrumentos seguros y líquidos. Lo que ahorres de acá en adelante puede ir a objetivos o inversiones.`,
      why: 'Con el fondo completo, un imprevisto no te obliga a vender inversiones en mal momento ni a endeudarte.',
      data: [{ label: 'Meta', value: m(emergencyTarget) }],
      glossary: ['fondo_emergencia'],
    }];
  if (free60 >= emergencyGap)
    return [{
      id: 'emergencia-separar', priority: 'media', category: 'emergencia',
      title: `Separá ${m(roundTo(emergencyGap, 1_000_00))} como fondo de emergencia`,
      message: `Tu disponible alcanza para cubrir ${months} meses de gastos (${m(emergencyTarget)}), pero hoy está mezclado con la plata del día a día. Conviene apartarlo en una cuenta remunerada o FCI money market y no usarlo para otra cosa.`,
      why: 'Si el fondo no está separado, se termina gastando o invirtiendo. Tenerlo aparte, líquido y sin riesgo es lo que te protege ante un imprevisto.',
      data: [{ label: 'Gasto mensual promedio', value: m(s.monthlyExpenses) }, { label: 'Meses objetivo', value: String(months) }, { label: 'Ya reservado en instrumentos seguros', value: m(Math.max(0, emergencyTarget - emergencyGap)) }],
      action: 'Crear el objetivo "Fondo de emergencia" y destinarle una cuenta remunerada', glossary: ['fondo_emergencia'],
    }];
  const monthly = Math.min(Math.ceil(emergencyGap / 6), Math.max(0, Math.round(s.monthlySurplus * 0.5)));
  return [{
    id: 'emergencia', priority: diagnosis.emergencyMonths < 1 ? 'alta' : 'media', category: 'emergencia',
    title: `Completá el fondo de emergencia: faltan ${m(emergencyGap - free60)}`,
    message: `Hoy cubrís ~${diagnosis.emergencyMonths.toFixed(1)} meses de gastos; la meta para tu perfil es ${months} (${m(emergencyTarget)}).${monthly > 0 ? ` Destinando ${m(roundTo(monthly, 1_000_00))} por mes lo completás en ~${Math.ceil((emergencyGap - free60) / monthly)} meses.` : ''} Conviene tenerlo antes de aumentar el riesgo de tus inversiones.`,
    why: 'Sin fondo de emergencia, ante un imprevisto tendrías que vender inversiones (quizás con pérdida) o endeudarte con tarjeta, que es lo más caro.',
    data: [{ label: 'Gasto mensual promedio', value: m(s.monthlyExpenses) }, { label: 'Meses objetivo', value: String(months) }],
    action: 'Crear el objetivo "Fondo de emergencia" y destinarle una cuenta remunerada', glossary: ['fondo_emergencia'],
  }];
};

const ruleBigOutflows: Rule = ({ s }) =>
  s.bigOutflows.slice(0, 2).map((o, i) => ({
    id: `pago-grande-${i}`, priority: 'media' as Priority, category: 'liquidez' as Category,
    title: `En ${formatMonth(o.date.slice(0, 7))}: ${o.label} por ${m(o.amount)}`,
    message: `Es un pago grande para tus ingresos. Mantené ese monto en algo líquido (remunerada o money market) hasta el ${formatDate(o.date)}; no lo pongas en un plazo fijo que venza después.`,
    why: 'Los pagos grandes y previsibles son el principal motivo para no inmovilizar dinero: si el plazo fijo vence tarde o la inversión baja justo antes, te falta.',
    data: [{ label: 'Fecha', value: formatDate(o.date) }, { label: 'Importe', value: m(o.amount) }],
    glossary: ['liquidez'],
  }));

const ruleDebt: Rule = ({ s, conservativeYield, debtPayoff, investableNow }) => {
  const out: Recommendation[] = [];
  for (const d of s.debts) {
    const cost = d.cft ?? d.tna;
    if (cost <= conservativeYield + 5 || d.balance <= 0) continue;
    out.push({
      id: `deuda-${d.id}`, priority: investableNow > 0 ? 'alta' : 'media', category: 'deuda',
      title: `${d.name}: cuesta ${pct(cost)} y una inversión segura rinde ~${pct(conservativeYield)}`,
      message: investableNow > 0
        ? `Antes de invertir, conviene precancelar${debtPayoff >= d.balance ? '' : ' parcialmente'} este préstamo: podrías aplicar ${m(Math.min(d.balance, debtPayoff))}. Consultá en el banco si hay comisión por precancelación.`
        : `Cuando tengas excedente, la primera prioridad (después del fondo de emergencia) es adelantar cuotas de este préstamo.`,
      why: `Cada peso que adelantás deja de generar ${pct(cost)} de costo anual; invertido en algo seguro ganaría ~${pct(conservativeYield)}. La diferencia es ganancia segura, sin riesgo.`,
      data: [{ label: 'Saldo de capital', value: m(d.balance) }, { label: d.cft ? 'CFT' : 'TNA', value: pct(cost) }, { label: 'Rendimiento conservador', value: pct(conservativeYield) }],
      glossary: ['cft', 'tna'],
    });
  }
  return out;
};

const ruleFixedTerm: Rule = ({ a, goalReserve, longTerm, s }) => {
  const base = goalReserve + longTerm;
  if (base < 100_000_00 || a.fixedTermTna == null) return [];
  const mm = Math.max(a.moneyMarketTna ?? 0, a.bestRemuneradaTna ?? 0);
  const realMonthly = a.fixedTermTna / 12 - a.inflationMonthly;
  const soonBig = s.bigOutflows.some((o) => diffDaysSafe(s.today, o.date) <= 35);
  if (a.fixedTermTna - mm >= 1.5 && !soonBig)
    return [{
      id: 'plazo-fijo', priority: 'baja', category: 'inversion',
      title: `Plazo fijo a 30 días: ${pct(a.fixedTermTna)} vs ${pct(mm)} disponible al instante`,
      message: `Para la parte que no vas a usar en el próximo mes (hasta ~${m(roundTo(base))}), un plazo fijo${a.fixedTermBank ? ` en ${a.fixedTermBank}` : ''} paga más que la liquidez inmediata.`,
      why: `Inmovilizar 30 días tiene sentido solo si te pagan bastante más que una opción líquida (acá ~${pct(a.fixedTermTna - mm)} anual extra) y no tenés pagos grandes antes del vencimiento.${realMonthly < 0 ? ` Ojo: rinde ~${pct(a.fixedTermTna / 12)} por mes contra ${pct(a.inflationMonthly)} de inflación, o sea que no le gana.` : ''}`,
      data: [{ label: 'TNA plazo fijo', value: pct(a.fixedTermTna) }, { label: 'TNA líquida', value: pct(mm) }, { label: 'Inflación supuesta', value: `${pct(a.inflationMonthly)} mensual` }],
      glossary: ['plazo_fijo', 'tna'],
    }];
  return [{
    id: 'plazo-fijo-no', priority: 'baja', category: 'inversion',
    title: 'Por ahora el plazo fijo no compensa',
    message: soonBig ? 'Tenés un pago grande en las próximas semanas: mantené la liquidez.' : `El plazo fijo (${pct(a.fixedTermTna)}) paga casi lo mismo que una opción disponible al instante (${pct(mm)}). No vale la pena inmovilizar el dinero.`,
    why: 'El plazo fijo te quita la posibilidad de usar el dinero por 30 días; tiene que pagar claramente más para justificarlo.',
    data: [{ label: 'TNA plazo fijo', value: pct(a.fixedTermTna) }, { label: 'TNA líquida', value: pct(mm) }],
    glossary: ['plazo_fijo'],
  }];
};

function diffDaysSafe(a: ISODate, b: ISODate): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000);
}

const ruleCaps: Rule = ({ s }) =>
  s.liquidAccounts
    .filter((x) => x.cap && x.balance > x.cap)
    .map((x) => ({
      id: `tope-${x.id}`, priority: 'baja' as Priority, category: 'inversion' as Category,
      title: `${x.name}: ${m(x.balance - (x.cap ?? 0))} por encima del tope que remunera`,
      message: `Solo se remuneran ${m(x.cap ?? 0)}. El excedente podría ir a otra cuenta remunerada o a un FCI money market.`,
      why: 'Por encima del tope ese dinero deja de generar interés aunque esté en una cuenta "remunerada".',
      data: [{ label: 'Saldo', value: m(x.balance) }, { label: 'Tope', value: m(x.cap ?? 0) }],
      glossary: ['remunerada'],
    }));

const ruleDollar: Rule = ({ p, diagnosis, s, free60 }) => {
  if (!p || diagnosis.usdShare == null) return [];
  const savings = free60 + s.holdings.reduce((x, h) => x + h.valueARS, 0) + s.usdLiquidARS;
  if (savings < 500_000_00) return [];
  if (diagnosis.usdShare >= p.minUsdPct - 10) return [];
  const gap = Math.round(savings * (p.minUsdPct / 100) - savings * (diagnosis.usdShare / 100));
  const monthly = Math.min(Math.ceil(gap / 6), Math.max(0, Math.round(s.monthlySurplus * 0.5)));
  return [{
    id: 'dolarizacion', priority: 'media', category: 'riesgo',
    title: `Tenés ${pct(diagnosis.usdShare)} del ahorro en dólares; tu perfil sugiere al menos ${pct(p.minUsdPct)}`,
    message: monthly > 0 ? `Podrías comprar dólares MEP por ~${m(roundTo(monthly, 1_000_00))} por mes durante 6 meses, sin intentar adivinar el mejor momento.` : 'Cuando tengas excedente, una parte podría ir a dólares MEP.',
    why: 'El dólar protege tus ahorros de largo plazo frente a una devaluación del peso. Comprar de a poco cada mes ("promediar") evita el riesgo de comprar todo justo en un pico; nadie puede predecir el precio.',
    data: [{ label: 'Ahorro considerado', value: m(savings) }, { label: 'Faltante para el mínimo', value: m(gap) }],
    glossary: ['mep', 'promediar'],
  }];
};

const ruleRisk: Rule = ({ p, diagnosis, s }) => {
  if (!p || diagnosis.avgRisk == null) return [];
  const out: Recommendation[] = [];
  if ((diagnosis.equityShare ?? 0) > p.maxEquityPct + 5)
    out.push({
      id: 'riesgo-alto', priority: 'media', category: 'riesgo',
      title: `Renta variable: ${pct(diagnosis.equityShare ?? 0)} del ahorro (tu perfil: hasta ${pct(p.maxEquityPct)})`,
      message: 'Estás asumiendo más riesgo que el que definiste. Podrías reducir esa parte de a poco o revisar tu perfil si cambió tu tolerancia.',
      why: 'Las acciones y CEDEARs pueden caer 20–40% en meses. Con más exposición que la que tolerás, una caída puede llevarte a vender en el peor momento.',
      data: [{ label: 'Riesgo promedio', value: `${diagnosis.avgRisk.toFixed(1)} de 5` }],
      glossary: ['renta_variable', 'cedear'],
    });
  else if (p.id !== 'conservador' && diagnosis.avgRisk < 1.6 && s.holdings.reduce((x, h) => x + h.valueARS, 0) > 1_000_000_00)
    out.push({
      id: 'riesgo-bajo', priority: 'baja', category: 'riesgo',
      title: 'Tu cartera es más conservadora que tu perfil',
      message: `Todo está en instrumentos de muy bajo riesgo. Para el dinero que no vas a usar en años, tu perfil ${p.label.toLowerCase()} admite una parte en dólares o CEDEARs.`,
      why: 'En el largo plazo, lo muy conservador suele rendir apenas lo que la inflación (o menos). Un poco de riesgo bien dimensionado mejora el crecimiento esperado.',
      data: [{ label: 'Riesgo promedio', value: `${diagnosis.avgRisk.toFixed(1)} de 5` }],
      glossary: ['diversificar'],
    });
  return out;
};

const ruleGoals: Rule = ({ s }) => {
  const out: Recommendation[] = [];
  const off = s.goals.filter((g) => g.status === 'off_track');
  if (off.length)
    out.push({
      id: 'objetivos-atrasados', priority: 'media', category: 'objetivos',
      title: `${off.length === 1 ? `"${off[0].name}" no alcanza` : `${off.length} objetivos no alcanzan`} con tu ahorro proyectado`,
      message: `${off.map((g) => `${g.name} pide ${g.monthlyNeeded ? m(g.monthlyNeeded) : '—'}/mes`).join('; ')}. Tu ahorro mensual proyectado es ${m(s.monthlySurplus)}. Opciones: mover la fecha, bajar el monto o priorizar.`,
      why: 'Con objetivos que suman más que tu capacidad de ahorro, ninguno se cumple a tiempo. Ordenarlos por prioridad permite cumplir los importantes.',
      data: [{ label: 'Ahorro mensual proyectado', value: m(s.monthlySurplus) }],
      glossary: ['objetivos'],
    });
  const onTrack = s.goals.filter((g) => g.status === 'on_track' && g.monthlyNeeded);
  const needed = s.goals.reduce((x, g) => x + (g.status !== 'achieved' && g.currency === 'ARS' ? g.monthlyNeeded ?? 0 : 0), 0);
  if (onTrack.length && s.monthlySurplus > needed * 2 && needed > 0)
    out.push({
      id: 'objetivos-acelerar', priority: 'baja', category: 'objetivos',
      title: 'Podrías acelerar tus objetivos',
      message: `Tus objetivos piden ${m(needed)}/mes y proyectás ahorrar ${m(s.monthlySurplus)}. Destinando más al de mayor prioridad (${onTrack[0].name}) lo cumplís antes.`,
      why: 'Cumplir antes un objetivo de corto plazo libera ahorro para los siguientes y reduce el riesgo de que algo se cruce en el camino.',
      data: [],
      glossary: ['objetivos'],
    });
  return out;
};

const ruleInvest: Rule = ({ p, s, longTerm, investableNow, debtPayoff, emergencyGap, a }) => {
  if (longTerm < 100_000_00) return [];
  const savingsBase = investableNow + emergencyGap; // dinero no necesario en 60 días
  const share = savingsBase > 0 ? Math.round((longTerm / savingsBase) * 100) : 0;
  const calm = !s.bigOutflows.some((o) => diffDaysSafe(s.today, o.date) <= 90);
  const mix = p ? Object.entries(p.longTermMix).map(([cls, w]) => `${instrument(cls as InstrumentClass)?.label} ${w}%`).join(', ') : '';
  return [{
    id: 'invertir-excedente', priority: 'media', category: 'inversion',
    title: `Este mes podrías invertir ~${m(roundTo(longTerm))}${share ? ` (${share}% de tu ahorro disponible)` : ''}`,
    message: `${calm ? 'Los próximos 3 meses no tienen compromisos grandes' : 'Aun considerando los pagos grandes previstos'}, tu fondo de emergencia${emergencyGap ? ' queda cubierto con lo apartado' : ' está completo'}${debtPayoff ? ' y ya separaste lo de las deudas caras' : ''}. ${p ? `Para tu perfil ${p.label.toLowerCase()}: ${mix}.` : 'Definí tu perfil para que te sugiera cómo repartirlo.'}`,
    why: `Es dinero que, según tu flujo proyectado, no vas a necesitar en los próximos 60 días ni para emergencias${s.goals.length ? ' ni para objetivos cercanos' : ''}. Puede ir a plazos más largos, donde el rendimiento esperado es mayor. Supuestos: inflación ${pct(a.inflationMonthly)}/mes, devaluación ${pct(a.devaluationMonthly)}/mes.`,
    data: [{ label: 'Libre en 60 días', value: m(investableNow + emergencyGap) }],
    action: 'Comparar estrategias en el Simulador (menú Simulador)',
    glossary: ['diversificar', 'horizonte'],
  }];
};

const ruleRealRate: Rule = ({ a }) => {
  const best = Math.max(a.fixedTermTna ?? 0, a.moneyMarketTna ?? 0, a.bestRemuneradaTna ?? 0);
  if (!best || best / 12 >= a.inflationMonthly) return [];
  return [{
    id: 'tasa-real-negativa', priority: 'baja', category: 'inversion',
    title: 'Las tasas en pesos hoy no le ganan a la inflación',
    message: `La mejor tasa disponible (~${pct(best)} TNA, ${pct(best / 12)} por mes) queda debajo de la inflación supuesta (${pct(a.inflationMonthly)} mensual). Los pesos sirven para liquidez y plazos cortos; para el largo plazo conviene pensar en instrumentos que ajusten por inflación (CER, UVA) o en dólares.`,
    why: 'Si la tasa mensual es menor que la inflación, el saldo crece pero compra menos cosas: es una pérdida real.',
    data: [{ label: 'Mejor TNA', value: pct(best) }, { label: 'Inflación', value: `${pct(a.inflationMonthly)} mensual (${a.inflationSource})` }],
    glossary: ['tasa_real', 'cer'],
  }];
};

const ruleData: Rule = ({ s, a, p }) => {
  const out: Recommendation[] = [];
  if (!s.variableMonthly && s.monthlyIncome)
    out.push({
      id: 'datos-variable', priority: 'alta', category: 'datos', title: 'Falta tu gasto variable mensual',
      message: 'No hay gastos variables (súper, salidas, nafta…) cargados ni estimados, así que tus gastos parecen más bajos de lo que son y todo lo demás sale optimista.',
      why: 'El fondo de emergencia, la tasa de ahorro y cuánto podés invertir dependen de cuánto gastás por mes. Con un número aproximado alcanza.',
      data: [{ label: 'Gasto mensual considerado', value: m(s.monthlyExpenses) }],
      action: 'Ajustes → Proyecciones → Gasto variable: "Lo indico yo", o cargar movimientos',
    });
  if (!p)
    out.push({
      id: 'perfil', priority: 'media', category: 'datos', title: 'Definí tu perfil de inversora',
      message: 'Con 5 preguntas te sugiero un perfil (conservadora, moderada o agresiva). Lo podés cambiar cuando quieras.',
      why: 'El perfil define cuánto fondo de emergencia, cuánto riesgo y cuántos dólares tienen sentido para vos. Sin él, las recomendaciones de inversión son genéricas.',
      data: [], action: 'Completar el cuestionario',
    });
  if (a.fixedTermTna == null && a.moneyMarketTna == null)
    out.push({
      id: 'datos-mercado', priority: 'baja', category: 'datos', title: 'Faltan datos de tasas',
      message: 'No hay tasas de plazo fijo ni de money market. Actualizá los datos de mercado o cargá la TNA en tus cuentas remuneradas.',
      why: 'Sin tasas no puedo comparar alternativas (plazo fijo vs liquidez, deuda vs inversión).',
      data: [],
    });
  return out;
};

export const RULES: Rule[] = [ruleLiquidity, ruleDebt, ruleEmergency, ruleBigOutflows, ruleIdle, ruleInvest, ruleFixedTerm, ruleCaps, ruleDollar, ruleRisk, ruleGoals, ruleRealRate, ruleData];

/** Registrar una regla nueva (estrategias futuras, IA, etc.). */
export function registerRule(r: Rule): void {
  RULES.push(r);
}

const ORDER: Record<Priority, number> = { alta: 0, media: 1, baja: 2 };

export function advise(s: Situation, a: Assumptions, p: InvestorProfile | null): AdviceResult {
  const ctx = buildContext(s, a, p);
  const recs: Recommendation[] = [];
  for (const r of RULES) {
    try {
      recs.push(...r(ctx));
    } catch (e) {
      console.error('[asesor] regla con error', e);
    }
  }
  recs.sort((x, y) => ORDER[x.priority] - ORDER[y.priority]);
  const longTermAllocation = p
    ? Object.entries(p.longTermMix).map(([cls, w]) => ({ cls: cls as InstrumentClass, label: instrument(cls as InstrumentClass)?.label ?? cls, pct: w!, amount: Math.round((ctx.longTerm * w!) / 100) }))
    : [];
  return { layers: ctx.layers, diagnosis: ctx.diagnosis, recommendations: recs, free60: ctx.free60, investableNow: ctx.investableNow, longTermAllocation };
}
