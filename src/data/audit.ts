import { newId } from '../core/records';
import { nowISO } from '../core/dates';
import { getDB } from './db';

export type AuditAction = 'create' | 'update' | 'delete' | 'restore' | 'import' | 'merge';

export interface AuditEntry {
  id: string;
  at: string;
  table: string;
  recordId: string;
  action: AuditAction;
  before: unknown;
  after: unknown;
  /** Secuencia creciente: ordena cambios ocurridos en el mismo milisegundo. */
  seq?: number;
}

let lastSeq = 0;
function nextSeq(): number {
  lastSeq = Math.max(lastSeq + 1, Date.now() * 1000);
  return lastSeq;
}

const byTime = (a: AuditEntry, b: AuditEntry) => a.at.localeCompare(b.at) || (a.seq ?? 0) - (b.seq ?? 0);

/** Registra un cambio. Debe llamarse dentro de la misma transacción que el cambio. */
export async function writeAudit(
  table: string,
  recordId: string,
  action: AuditAction,
  before: unknown,
  after: unknown,
): Promise<void> {
  const entry: AuditEntry = { id: newId(), at: nowISO(), seq: nextSeq(), table, recordId, action, before, after };
  await getDB().table('auditLog').add(entry);
}

export async function historyOf(table: string, recordId: string): Promise<AuditEntry[]> {
  const rows = (await getDB().table('auditLog').where('[table+recordId]').equals([table, recordId]).toArray()) as AuditEntry[];
  return rows.sort(byTime);
}

export async function recentAudit(limit = 50): Promise<AuditEntry[]> {
  // Tomamos de más por si hay empates en el mismo milisegundo y ordenamos con la secuencia.
  const rows = (await getDB().table('auditLog').orderBy('at').reverse().limit(limit + 20).toArray()) as AuditEntry[];
  return rows.sort(byTime).reverse().slice(0, limit);
}
