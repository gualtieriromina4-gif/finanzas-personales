import type { Strategy } from '../core/simulator';
import { getDB } from './db';
import { writeAudit } from './audit';
import { emit } from '../core/events';
import { nowISO } from '../core/dates';
import type { Cents, Currency } from '../core/money';

/**
 * Configuración general. Cada módulo futuro puede sumar claves acá
 * (con su valor por defecto) sin romper datos existentes.
 */
export interface Settings {
  userName: string;
  baseCurrency: Currency;
  theme: 'auto' | 'light' | 'dark';
  /** Saldo mínimo que nunca debería tocarse (colchón). */
  minCushion: Cents;
  /** Meses hacia adelante que se proyectan. */
  projectionHorizonMonths: number;
  /** Supuesto de inflación mensual (%) para proyectar montos indexables. */
  assumedMonthlyInflation: number;
  /** Días sin backup a partir de los cuales se muestra alerta. */
  backupReminderDays: number;
  lastBackupAt: string | null;
  /** Tipo de cotización para valuar dólares en pesos. */
  defaultRateType: 'oficial' | 'mep' | 'blue' | 'tarjeta';
  /** Marca interna: categorías sugeridas ya creadas. */
  categoriesSeeded: boolean;
  /** Versión del listado de feriados ya cargado (para sumar años nuevos sin duplicar). */
  holidaysSeedVersion: number;
  /** Gasto variable para proyectar: promedio automático de los últimos 3 meses o importe manual. */
  variableSpendMode: 'auto' | 'manual';
  /** Gasto variable mensual manual (centavos). */
  variableSpendManual: Cents;
  /** Perfil de inversora (null = sin definir). */
  investorProfile: 'conservador' | 'moderado' | 'agresivo' | null;
  /** Traer datos de mercado automáticamente (dólar, inflación, tasas). */
  marketAuto: boolean;
  /** Inflación supuesta: 'auto' = promedio de los últimos 3 meses del INDEC. */
  inflationMode: 'auto' | 'manual';
  /** Devaluación mensual esperada del peso (%). */
  expectedDevaluationMonthly: number;
  /** Rendimiento anual esperado de la renta variable en dólares (%). */
  equityUsdReturnYearly: number;
  /** Banco para comparar plazo fijo (nombre como lo publica el BCRA; vacío = mejor de los grandes). */
  referenceBank: string;
  /** Estrategias propias del simulador. */
  customStrategies: Strategy[];
  /** Inicio: orden propio y widgets ocultos. */
  dashboardLayout: { order: string[]; hidden: string[] };
  /** CUIT/CUIL propios (aprendidos de los extractos) para reconocer transferencias entre tus cuentas. */
  ownTaxIds: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  userName: '',
  baseCurrency: 'ARS',
  theme: 'auto',
  minCushion: 0,
  projectionHorizonMonths: 24,
  assumedMonthlyInflation: 2,
  backupReminderDays: 7,
  lastBackupAt: null,
  defaultRateType: 'mep',
  categoriesSeeded: false,
  holidaysSeedVersion: 0,
  variableSpendMode: 'auto',
  variableSpendManual: 0,
  investorProfile: null,
  marketAuto: true,
  inflationMode: 'auto',
  expectedDevaluationMonthly: 1.5,
  equityUsdReturnYearly: 8,
  referenceBank: '',
  customStrategies: [],
  dashboardLayout: { order: [], hidden: [] },
  ownTaxIds: [],
};

interface SettingRow {
  key: string;
  value: unknown;
  updatedAt: string;
}

let cache: Settings | null = null;

export async function loadSettings(): Promise<Settings> {
  const rows = (await getDB().table<SettingRow, string>('settings').toArray()) as SettingRow[];
  const s: Settings = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in DEFAULT_SETTINGS) (s as any)[r.key] = r.value;
  }
  cache = s;
  return s;
}

export function getSettings(): Settings {
  return cache ?? { ...DEFAULT_SETTINGS };
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
  const db = getDB();
  await db.transaction('rw', 'settings', 'auditLog', async () => {
    const before = await db.table('settings').get(key);
    await db.table('settings').put({ key, value, updatedAt: nowISO() });
    // El sello del último backup no se audita para no llenar el historial.
    if (key !== 'lastBackupAt' && key !== 'categoriesSeeded' && key !== 'holidaysSeedVersion') await writeAudit('settings', key, before ? 'update' : 'create', before?.value ?? null, value);
  });
  cache = { ...getSettings(), [key]: value };
  emit('settings:changed', { key });
}
