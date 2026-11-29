import type { BaseRecord } from '../../core/records';
import type { Currency } from '../../core/money';
import type { ISODate } from '../../core/dates';

export type RateType = 'oficial' | 'mep' | 'blue' | 'tarjeta';

export interface ExchangeRate extends BaseRecord {
  date: ISODate;
  currency: Exclude<Currency, 'ARS'>;
  type: RateType;
  /** Pesos por unidad, en centavos (ej. 1.215,50 ARS = 121550). */
  rate: number;
  notes: string;
}

export const RATE_TYPE_LABEL: Record<RateType, string> = {
  oficial: 'Oficial',
  mep: 'MEP',
  blue: 'Blue',
  tarjeta: 'Tarjeta',
};
