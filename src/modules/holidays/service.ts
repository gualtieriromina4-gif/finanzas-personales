import { Repository } from '../../data/repository';
import { getSettings, setSetting } from '../../data/settings';
import type { BaseRecord } from '../../core/records';
import type { ISODate } from '../../core/dates';
import { HOLIDAYS_SEED, HOLIDAYS_SEED_VERSION, type HolidaySeed } from './data';

export interface Holiday extends BaseRecord {
  date: ISODate;
  name: string;
  kind: HolidaySeed['kind'];
}

export const holidaysRepo = new Repository<Holiday>('holidays');

/** Carga los feriados conocidos que falten (no pisa ni re-crea los que el usuario borró). */
export async function seedHolidaysIfNeeded(): Promise<void> {
  if (getSettings().holidaysSeedVersion >= HOLIDAYS_SEED_VERSION) return;
  const existing = new Set((await holidaysRepo.list({ includeDeleted: true })).map((h) => h.date));
  for (const h of HOLIDAYS_SEED) if (!existing.has(h.date)) await holidaysRepo.create({ ...h });
  await setSetting('holidaysSeedVersion', HOLIDAYS_SEED_VERSION);
}

let cache: Set<ISODate> | null = null;

export async function holidaySet(): Promise<Set<ISODate>> {
  if (!cache) cache = new Set((await holidaysRepo.list()).map((h) => h.date));
  return cache;
}

export function invalidateHolidays(): void {
  cache = null;
}

/** Último año con feriados cargados (para avisar cuando falten). */
export async function lastHolidayYear(): Promise<number | null> {
  const all = await holidaysRepo.list();
  return all.length ? Math.max(...all.map((h) => Number(h.date.slice(0, 4)))) : null;
}
