/**
 * Fechas como texto ISO 'YYYY-MM-DD' (fecha local, sin hora ni zona horaria).
 * Así un gasto del 31/12 nunca "salta" de día por husos horarios.
 */

export type ISODate = string; // 'YYYY-MM-DD'
export type MonthKey = string; // 'YYYY-MM'

const pad = (n: number) => String(n).padStart(2, '0');

export function toISODate(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseISODate(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isValidISODate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return toISODate(parseISODate(s)) === s;
}

export function today(): ISODate {
  return toISODate(new Date());
}

export function nowISO(): string {
  return new Date().toISOString();
}

export function addDays(s: ISODate, days: number): ISODate {
  const d = parseISODate(s);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(year, month1, 0).getDate();
}

/** Suma meses respetando fin de mes (31/01 + 1 mes = 28/02 o 29/02). */
export function addMonths(s: ISODate, months: number): ISODate {
  const [y, m, d] = s.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const nd = Math.min(d, daysInMonth(ny, nm));
  return `${ny}-${pad(nm)}-${pad(nd)}`;
}

export function monthKey(s: ISODate): MonthKey {
  return s.slice(0, 7);
}

export function addMonthsToKey(k: MonthKey, months: number): MonthKey {
  return monthKey(addMonths(`${k}-01`, months));
}

/** Diferencia en días (b - a). */
export function diffDays(a: ISODate, b: ISODate): number {
  const ms = parseISODate(b).getTime() - parseISODate(a).getTime();
  return Math.round(ms / 86_400_000);
}

export function isWeekend(s: ISODate): boolean {
  const dow = parseISODate(s).getDay();
  return dow === 0 || dow === 6;
}

export function isBusinessDay(s: ISODate, holidays: ReadonlySet<ISODate>): boolean {
  return !isWeekend(s) && !holidays.has(s);
}

/**
 * N-ésimo día hábil de un mes (n >= 1).
 * Ej: cuarto día hábil de diciembre 2026 => nthBusinessDay(2026, 12, 4, feriados).
 */
export function nthBusinessDay(year: number, month1: number, n: number, holidays: ReadonlySet<ISODate>): ISODate {
  if (n < 1) throw new Error('n debe ser >= 1');
  let count = 0;
  const last = daysInMonth(year, month1);
  for (let day = 1; day <= last; day++) {
    const s = `${year}-${pad(month1)}-${pad(day)}`;
    if (isBusinessDay(s, holidays)) {
      count++;
      if (count === n) return s;
    }
  }
  throw new Error(`El mes ${year}-${pad(month1)} no tiene ${n} días hábiles`);
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function formatDate(s: ISODate, style: 'short' | 'long' = 'short'): string {
  const d = parseISODate(s);
  if (style === 'short') return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} de ${MONTHS[d.getMonth()]} de ${d.getFullYear()}`;
}

export function formatMonth(k: MonthKey): string {
  const [y, m] = k.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${formatDate(toISODate(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
