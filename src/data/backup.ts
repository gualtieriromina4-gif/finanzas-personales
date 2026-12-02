import { getDB } from './db';
import { CURRENT_SCHEMA_VERSION, DEVICE_ONLY_TABLES } from './schema';
import { nowISO } from '../core/dates';
import { writeAudit } from './audit';
import { emit } from '../core/events';
import { loadSettings } from './settings';

/**
 * Backup completo: TODAS las tablas, incluidos el historial y los adjuntos.
 * Formato JSON autocontenido. Los Blob (archivos adjuntos) se guardan en base64.
 * Sirve también para pasar los datos entre la PC y el celular.
 */

export const BACKUP_APP_ID = 'finanzas-personales';

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  format: 1;
  schemaVersion: number;
  exportedAt: string;
  counts: Record<string, number>;
  tables: Record<string, unknown[]>;
}

const BLOB_TAG = '__blob__';

async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  return btoa(bin);
}

function base64ToBlob(data: string, type: string): Blob {
  const bin = atob(data);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return new Blob([buf], { type });
}

async function serialize(value: unknown): Promise<unknown> {
  if (value instanceof Blob) return { [BLOB_TAG]: await blobToBase64(value), type: value.type };
  if (Array.isArray(value)) return Promise.all(value.map(serialize));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = await serialize(v);
    return out;
  }
  return value;
}

export function deserialize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(deserialize);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj[BLOB_TAG] === 'string') return base64ToBlob(obj[BLOB_TAG] as string, String(obj.type ?? ''));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) out[k] = deserialize(v);
    return out;
  }
  return value;
}

export async function createBackup(): Promise<BackupFile> {
  const db = getDB();
  const tables: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  const exported = db.tables.filter((t) => !DEVICE_ONLY_TABLES.has(t.name));
  await db.transaction('r', exported, async () => {
    for (const t of exported) {
      const rows = await t.toArray();
      tables[t.name] = rows;
      counts[t.name] = rows.length;
    }
  });
  const serialized: Record<string, unknown[]> = {};
  for (const [name, rows] of Object.entries(tables)) serialized[name] = (await serialize(rows)) as unknown[];
  return {
    app: BACKUP_APP_ID,
    format: 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: nowISO(),
    counts,
    tables: serialized,
  };
}

export function backupFileName(b: BackupFile): string {
  const stamp = b.exportedAt.slice(0, 16).replace('T', '_').replace(':', '-');
  return `finanzas-backup_${stamp}.json`;
}

export type ValidationResult = { ok: true; backup: BackupFile } | { ok: false; error: string };

export function validateBackup(raw: unknown): ValidationResult {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'El archivo no es un JSON válido.' };
  const b = raw as Partial<BackupFile>;
  if (b.app !== BACKUP_APP_ID) return { ok: false, error: 'El archivo no es un backup de esta aplicación.' };
  if (b.format !== 1) return { ok: false, error: `Formato de backup no soportado (${String(b.format)}).` };
  if (typeof b.schemaVersion !== 'number') return { ok: false, error: 'Falta la versión de esquema.' };
  if (b.schemaVersion > CURRENT_SCHEMA_VERSION)
    return {
      ok: false,
      error: `El backup es de una versión más nueva de la app (esquema ${b.schemaVersion}). Actualizá la app antes de importarlo.`,
    };
  if (!b.tables || typeof b.tables !== 'object') return { ok: false, error: 'El backup no contiene tablas.' };
  for (const [name, rows] of Object.entries(b.tables)) {
    if (!Array.isArray(rows)) return { ok: false, error: `La tabla "${name}" está dañada.` };
  }
  return { ok: true, backup: b as BackupFile };
}

/**
 * Reemplaza TODOS los datos por los del backup (operación atómica:
 * si algo falla, no se modifica nada).
 * Tablas del backup que ya no existen se ignoran; tablas nuevas quedan vacías.
 */
export async function restoreBackup(backup: BackupFile): Promise<{ restored: Record<string, number> }> {
  const db = getDB();
  const replaced = db.tables.filter((t) => !DEVICE_ONLY_TABLES.has(t.name));
  const known = new Set(replaced.map((t) => t.name));
  const restored: Record<string, number> = {};
  await db.transaction('rw', replaced, async () => {
    for (const t of replaced) await t.clear();
    for (const [name, rows] of Object.entries(backup.tables)) {
      if (!known.has(name)) continue;
      const data = deserialize(rows) as object[];
      await db.table(name).bulkPut(data);
      restored[name] = data.length;
    }
    await writeAudit('system', 'backup', 'import', null, {
      exportedAt: backup.exportedAt,
      schemaVersion: backup.schemaVersion,
      counts: restored,
    });
  });
  // Recargar caches ANTES de avisar a la UI, para que nadie lea datos viejos.
  await loadSettings();
  emit('data:replaced', { source: 'import' });
  return { restored };
}

/** Descarga un archivo en el navegador. */
export function downloadJSON(data: unknown, fileName: string): void {
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
