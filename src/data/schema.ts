/**
 * Esquema versionado de la base local.
 *
 * REGLA: nunca modificar una versión ya publicada. Cada etapa que necesite
 * tablas o índices nuevos AGREGA una versión al final de SCHEMA_VERSIONS.
 * Dexie aplica las migraciones pendientes al abrir la app, sin perder datos.
 *
 * Diseño relacional (una tabla por entidad, referencias por id) para que la
 * migración futura a SQLite sea 1 a 1.
 *
 * Sintaxis de índices Dexie: primera clave = clave primaria ("&" = única),
 * el resto son índices secundarios.
 */

export interface SchemaVersion {
  version: number;
  description: string;
  stores: Record<string, string | null>;
  /** Transformación de datos opcional al migrar a esta versión. */
  upgrade?: (tx: import('dexie').Transaction) => Promise<void>;
}

export const SCHEMA_VERSIONS: SchemaVersion[] = [
  {
    version: 1,
    description: 'E0 — Base: configuración y log de auditoría',
    stores: {
      settings: '&key',
      auditLog: '&id, at, table, recordId, [table+recordId]',
    },
  },
  {
    version: 2,
    description: 'E1 — Cuentas, categorías, movimientos (libro mayor) y cotizaciones',
    stores: {
      accounts: '&id, kind',
      categories: '&id, kind, parentId',
      transactions: '&id, date, type, status',
      postings: '&id, transactionId, accountId, categoryId, date',
      exchangeRates: '&id, date, [currency+type+date]',
    },
  },
  {
    version: 3,
    description: 'E2 — Reglas recurrentes, ocurrencias (confirmadas/omitidas) y feriados',
    stores: {
      rules: '&id, type, active',
      occurrences: '&id, ruleId, period, status',
      holidays: '&id, date',
    },
  },
  {
    version: 4,
    description: 'E3 — Tarjetas, planes de cuotas e índice por origen en movimientos',
    stores: {
      cards: '&id, accountId',
      installmentPlans: '&id, cardId, firstStatement',
      transactions: '&id, date, type, status, sourceRef',
    },
  },
  {
    version: 5,
    description: 'E5 — Valuaciones, cierres mensuales de patrimonio, préstamos y objetivos',
    stores: {
      valuations: '&id, accountId, date',
      snapshots: '&id, month',
      loans: '&id, accountId',
      goals: '&id',
    },
  },
  {
    version: 6,
    description: 'E6 — Datos de mercado (dólar, inflación, tasas) para el asesor',
    stores: {
      marketData: '&id',
    },
  },
  {
    version: 7,
    description: 'E8 — Importación de extractos: formatos recordados y lotes importados',
    stores: {
      importProfiles: '&id, signature',
      importBatches: '&id, accountId, importedAt',
    },
  },
  {
    version: 8,
    description: 'E10 — Presupuestos por categoría (con vigencia desde un mes)',
    stores: {
      budgets: '&id, categoryId, fromMonth',
    },
  },
  {
    version: 9,
    description: 'E11 — Documentos adjuntos (archivos guardados en el dispositivo, vinculados a movimientos, cuentas, etc.)',
    stores: {
      documents: '&id, date, kind, *links',
    },
  },
  {
    version: 10,
    description: 'E13 — Historial mensual del puntaje de salud financiera',
    stores: {
      healthHistory: '&month',
    },
  },
  {
    version: 11,
    description: 'E14 — Datos propios de este dispositivo (PIN, carpeta de backup): no viajan en el backup',
    stores: {
      localOnly: '&key',
    },
  },
  {
    version: 12,
    description: 'E15 — Reglas automáticas de categoría por comercio',
    stores: {
      categoryRules: '&id, categoryId',
    },
  },
];

export const CURRENT_SCHEMA_VERSION = SCHEMA_VERSIONS[SCHEMA_VERSIONS.length - 1].version;

/** Tablas que no se auditan (evita recursión y ruido). */
export const NON_AUDITED_TABLES = new Set(['auditLog', 'localOnly']);

/** Tablas que no se exportan ni se reemplazan al restaurar un backup (son de cada dispositivo). */
export const DEVICE_ONLY_TABLES = new Set(['localOnly']);
