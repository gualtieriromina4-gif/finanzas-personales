import { Repository } from '../../data/repository';
import { getDB } from '../../data/db';
import { getSettings } from '../../data/settings';
import type { Cents, Currency } from '../../core/money';
import { today, type ISODate } from '../../core/dates';
import type { ExchangeRate, RateType } from './model';

export const ratesRepo = new Repository<ExchangeRate>('exchangeRates');

/** Última cotización vigente a una fecha (la más reciente con fecha <= date). */
export async function rateOn(currency: Exclude<Currency, 'ARS'>, date: ISODate = today(), type: RateType = getSettings().defaultRateType): Promise<ExchangeRate | undefined> {
  const rows = (await getDB()
    .table('exchangeRates')
    .where('[currency+type+date]')
    .between([currency, type, '0000-00-00'], [currency, type, date], true, true)
    .toArray()) as ExchangeRate[];
  return rows.filter((r) => !r.deletedAt).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0];
}

/** Convierte a pesos. Devuelve null si no hay cotización cargada. */
export function convertToARS(amount: Cents, currency: Currency, rate: ExchangeRate | undefined): Cents | null {
  if (currency === 'ARS') return amount;
  if (!rate) return null;
  return Math.round((amount * rate.rate) / 100);
}
