import { newId } from '../core/records';
import { nowISO } from '../core/dates';
import { getDB } from './db';

export type AuditAction = 'create' | 'update' | 'delete' | 'restore' | 'import';

export interface AuditEntry {
  id: string;
  at: string;
  table: string;
  recordId: string;
  action: AuditAction;
  before: unknown;
  after: unknown;
}

/** Registra un cambio. Debe llamarse dentro de la misma transacción que el cambio. */
export async function writeAudit(
  table: string,
  recordId: string,
  action: AuditAction,
  before: unknown,
  after: unknown,
): Promise<void> {
  const entry: AuditEntry = { id: newId(), at: nowISO(), table, recordId, action, before, after };
  await getDB().table('auditLog').add(entry);
}

export async function historyOf(table: string, recordId: string): Promise<AuditEntry[]> {
  return getDB().table('auditLog').where('[table+recordId]').equals([table, recordId]).sortBy('at');
}

export async function recentAudit(limit = 50): Promise<AuditEntry[]> {
  return getDB().table('auditLog').orderBy('at').reverse().limit(limit).toArray();
}
