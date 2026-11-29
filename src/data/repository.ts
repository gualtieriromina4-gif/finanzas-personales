import type { BaseRecord, NewRecord } from '../core/records';
import { newId } from '../core/records';
import { nowISO } from '../core/dates';
import { getDB } from './db';
import { writeAudit } from './audit';
import { emit } from '../core/events';

/**
 * Repositorio genérico: la ÚNICA puerta de acceso a una tabla.
 * - Cada cambio queda en el log de auditoría (misma transacción).
 * - "Eliminar" es siempre borrado lógico.
 * - Emite el evento `data:changed` para que la UI se actualice.
 *
 * Para migrar a SQLite basta con reimplementar esta clase con la misma interfaz.
 */
export class Repository<T extends BaseRecord> {
  constructor(public readonly tableName: string) {}

  private get table() {
    return getDB().table<T, string>(this.tableName);
  }

  async get(id: string): Promise<T | undefined> {
    return this.table.get(id);
  }

  async list(opts: { includeDeleted?: boolean } = {}): Promise<T[]> {
    const all = await this.table.toArray();
    return opts.includeDeleted ? all : all.filter((r) => !r.deletedAt);
  }

  async create(data: NewRecord<T>): Promise<T> {
    const now = nowISO();
    const record = { ...data, id: data.id ?? newId(), createdAt: now, updatedAt: now, deletedAt: null, rev: 1 } as T;
    await getDB().transaction('rw', this.tableName, 'auditLog', async () => {
      await this.table.add(record);
      await writeAudit(this.tableName, record.id, 'create', null, record);
    });
    emit('data:changed', { table: this.tableName, id: record.id });
    return record;
  }

  async update(id: string, patch: Partial<Omit<T, keyof BaseRecord>>): Promise<T> {
    let updated!: T;
    await getDB().transaction('rw', this.tableName, 'auditLog', async () => {
      const before = await this.table.get(id);
      if (!before) throw new Error(`No existe ${this.tableName}/${id}`);
      updated = { ...before, ...patch, updatedAt: nowISO(), rev: before.rev + 1 };
      await this.table.put(updated);
      await writeAudit(this.tableName, id, 'update', before, updated);
    });
    emit('data:changed', { table: this.tableName, id });
    return updated;
  }

  /** Borrado lógico: el registro queda en la base y en el historial. */
  async remove(id: string): Promise<void> {
    await this.setDeleted(id, nowISO(), 'delete');
  }

  async restore(id: string): Promise<void> {
    await this.setDeleted(id, null, 'restore');
  }

  private async setDeleted(id: string, deletedAt: string | null, action: 'delete' | 'restore') {
    await getDB().transaction('rw', this.tableName, 'auditLog', async () => {
      const before = await this.table.get(id);
      if (!before) throw new Error(`No existe ${this.tableName}/${id}`);
      const after = { ...before, deletedAt, updatedAt: nowISO(), rev: before.rev + 1 };
      await this.table.put(after);
      await writeAudit(this.tableName, id, action, before, after);
    });
    emit('data:changed', { table: this.tableName, id });
  }
}
