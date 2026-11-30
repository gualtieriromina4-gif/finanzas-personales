/**
 * Catálogo de instrumentos. Son DATOS: el asesor (E6) los usa para razonar sobre
 * liquidez, riesgo y plazo. Se pueden agregar instrumentos sin cambiar la lógica.
 */
export type InstrumentClass =
  | 'cuenta'
  | 'remunerada'
  | 'money_market'
  | 'plazo_fijo'
  | 'plazo_fijo_uva'
  | 'fci_t1'
  | 'bonos_cer'
  | 'bonos_usd'
  | 'usd'
  | 'cedears'
  | 'acciones'
  | 'cripto'
  | 'otro';

export interface InstrumentDef {
  id: InstrumentClass;
  label: string;
  currency: 'ARS' | 'USD';
  /** Días hasta poder disponer del dinero. */
  liquidityDays: number;
  /** 1 (muy bajo) a 5 (muy alto). */
  risk: 1 | 2 | 3 | 4 | 5;
  /** Plazo mínimo recomendado en meses. */
  minHorizonMonths: number;
  /** Explicación breve (educación financiera). */
  explain: string;
}

export const INSTRUMENTS: InstrumentDef[] = [
  { id: 'cuenta', label: 'Cuenta sin remunerar', currency: 'ARS', liquidityDays: 0, risk: 1, minHorizonMonths: 0, explain: 'Disponible al instante, pero no rinde: con inflación pierde poder de compra.' },
  { id: 'remunerada', label: 'Cuenta remunerada', currency: 'ARS', liquidityDays: 0, risk: 1, minHorizonMonths: 0, explain: 'Paga interés diario y se puede usar en cualquier momento. Suele tener un tope de saldo que remunera.' },
  { id: 'money_market', label: 'FCI money market', currency: 'ARS', liquidityDays: 0, risk: 1, minHorizonMonths: 0, explain: 'Fondo que invierte en colocaciones de muy corto plazo. Rescate inmediato o en el día; rinde parecido a una remunerada.' },
  { id: 'plazo_fijo', label: 'Plazo fijo tradicional', currency: 'ARS', liquidityDays: 30, risk: 1, minHorizonMonths: 1, explain: 'Tasa fija conocida de antemano, pero el dinero queda inmovilizado hasta el vencimiento (mínimo 30 días).' },
  { id: 'plazo_fijo_uva', label: 'Plazo fijo UVA', currency: 'ARS', liquidityDays: 90, risk: 2, minHorizonMonths: 3, explain: 'Ajusta por inflación (UVA) más una tasa. Plazo mínimo más largo; protege el poder de compra.' },
  { id: 'fci_t1', label: 'FCI renta fija T+1', currency: 'ARS', liquidityDays: 1, risk: 2, minHorizonMonths: 3, explain: 'Fondo de bonos y letras de corto plazo. Suele rendir algo más que un money market, con algo de variación.' },
  { id: 'bonos_cer', label: 'Bonos CER', currency: 'ARS', liquidityDays: 1, risk: 3, minHorizonMonths: 6, explain: 'Bonos que ajustan por inflación. Su precio fluctúa: conviene mantenerlos el plazo previsto.' },
  { id: 'bonos_usd', label: 'Bonos en dólares', currency: 'USD', liquidityDays: 1, risk: 4, minHorizonMonths: 12, explain: 'Pagan intereses en dólares; el precio puede variar mucho según el riesgo país.' },
  { id: 'usd', label: 'Dólares (MEP / billete)', currency: 'USD', liquidityDays: 1, risk: 3, minHorizonMonths: 6, explain: 'Cobertura frente a la devaluación del peso. No genera renta por sí mismo.' },
  { id: 'cedears', label: 'CEDEARs', currency: 'USD', liquidityDays: 2, risk: 4, minHorizonMonths: 36, explain: 'Acciones de empresas del exterior que cotizan en pesos. Dan exposición al dólar y a la bolsa; pueden caer bastante en el corto plazo.' },
  { id: 'acciones', label: 'Acciones argentinas', currency: 'ARS', liquidityDays: 2, risk: 5, minHorizonMonths: 60, explain: 'Participación en empresas locales. Alto potencial y alta volatilidad: solo para plata que no vas a necesitar en años.' },
  { id: 'cripto', label: 'Criptomonedas', currency: 'USD', liquidityDays: 0, risk: 5, minHorizonMonths: 60, explain: 'Muy volátiles. Si se usan, en una porción chica del ahorro de largo plazo.' },
  { id: 'otro', label: 'Otro', currency: 'ARS', liquidityDays: 1, risk: 3, minHorizonMonths: 12, explain: '' },
];

export function instrument(id: InstrumentClass | undefined | null): InstrumentDef | undefined {
  return INSTRUMENTS.find((i) => i.id === id);
}

export const RISK_LABEL = ['', 'Muy bajo', 'Bajo', 'Medio', 'Alto', 'Muy alto'];
