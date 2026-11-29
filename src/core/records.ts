/**
 * Campos comunes a TODOS los registros persistidos.
 * Pensados para sincronización futura (nube) y migración a SQLite:
 * - id: UUID estable, generado en el cliente.
 * - deletedAt: borrado lógico; nunca se elimina historia.
 * - rev: se incrementa en cada cambio (detección de conflictos al sincronizar).
 */
export interface BaseRecord {
  id: string;
  createdAt: string; // ISO datetime
  updatedAt: string; // ISO datetime
  deletedAt: string | null;
  rev: number;
}

export type NewRecord<T extends BaseRecord> = Omit<T, keyof BaseRecord> & Partial<Pick<T, 'id'>>;

export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Respaldo para contextos sin randomUUID (http no seguro).
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
