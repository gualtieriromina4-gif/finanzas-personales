/**
 * Bus de eventos de la aplicación. Los módulos se comunican por acá
 * en lugar de llamarse directamente, para quedar desacoplados.
 */
export interface AppEvents {
  'data:changed': { table: string; id?: string };
  'data:replaced': { source: 'import' };
  'settings:changed': { key: string };
  'toast': { message: string; kind?: 'info' | 'success' | 'warning' | 'danger' };
  'route:changed': { path: string };
}

type Handler<K extends keyof AppEvents> = (payload: AppEvents[K]) => void;

const handlers = new Map<keyof AppEvents, Set<Handler<any>>>();

export function on<K extends keyof AppEvents>(event: K, handler: Handler<K>): () => void {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event)!.add(handler);
  return () => handlers.get(event)?.delete(handler);
}

/**
 * Los avisos se entregan en el próximo ciclo (setTimeout), nunca de forma sincrónica.
 * Así, si se emiten dentro de una transacción de la base, los oyentes (que suelen
 * releer datos) corren fuera de ella y no la interrumpen ni la extienden.
 */
export function emit<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void {
  if (event === 'data:changed' || event === 'data:replaced' || event === 'settings:changed') version++;
  const list = handlers.get(event);
  if (!list?.size) return;
  setTimeout(() => {
    list.forEach((h) => {
      try {
        h(payload);
      } catch (e) {
        console.error(`[events] error en handler de ${String(event)}`, e);
      }
    });
  }, 0);
}

let version = 0;
/** Sube (de forma sincrónica) con cada cambio de datos o ajustes. Sirve para cachear cálculos. */
export function dataVersion(): number {
  return version;
}

export function toast(message: string, kind: AppEvents['toast']['kind'] = 'info'): void {
  emit('toast', { message, kind });
}
