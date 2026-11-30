/**
 * Feriados y días no laborables de Argentina (Ley 27.399).
 * Fuentes: calendario oficial 2026 (Res. 164/2025) y calendario 2027 según Ley 27.399.
 * Los "no laborables" se tratan como no hábiles (bancos cerrados).
 * Al agregar un año: sumar las fechas y subir SEED_VERSION.
 */
export interface HolidaySeed {
  date: string;
  name: string;
  kind: 'feriado' | 'no_laborable' | 'provincial';
}

export const HOLIDAYS_SEED_VERSION = 1;

export const HOLIDAYS_SEED: HolidaySeed[] = [
  // 2026 (restantes desde diciembre)
  { date: '2026-12-07', name: 'Día no laborable con fines turísticos', kind: 'no_laborable' },
  { date: '2026-12-08', name: 'Inmaculada Concepción de María', kind: 'feriado' },
  { date: '2026-12-25', name: 'Navidad', kind: 'feriado' },
  // 2027
  { date: '2027-01-01', name: 'Año Nuevo', kind: 'feriado' },
  { date: '2027-02-08', name: 'Carnaval', kind: 'feriado' },
  { date: '2027-02-09', name: 'Carnaval', kind: 'feriado' },
  { date: '2027-03-24', name: 'Día de la Memoria por la Verdad y la Justicia', kind: 'feriado' },
  { date: '2027-03-25', name: 'Jueves Santo', kind: 'no_laborable' },
  { date: '2027-03-26', name: 'Viernes Santo', kind: 'feriado' },
  { date: '2027-04-02', name: 'Día del Veterano y de los Caídos en Malvinas', kind: 'feriado' },
  { date: '2027-05-01', name: 'Día del Trabajador', kind: 'feriado' },
  { date: '2027-05-25', name: 'Revolución de Mayo', kind: 'feriado' },
  { date: '2027-06-20', name: 'Paso a la Inmortalidad de Belgrano', kind: 'feriado' },
  { date: '2027-06-21', name: 'Paso a la Inmortalidad de Güemes (trasladado)', kind: 'feriado' },
  { date: '2027-07-09', name: 'Día de la Independencia', kind: 'feriado' },
  { date: '2027-08-16', name: 'Paso a la Inmortalidad de San Martín (trasladado)', kind: 'feriado' },
  { date: '2027-10-11', name: 'Día del Respeto a la Diversidad Cultural (trasladado)', kind: 'feriado' },
  { date: '2027-11-20', name: 'Día de la Soberanía Nacional', kind: 'feriado' },
  { date: '2027-12-08', name: 'Inmaculada Concepción de María', kind: 'feriado' },
  { date: '2027-12-25', name: 'Navidad', kind: 'feriado' },
];
