import { dataVersion } from '../core/events';
import { today } from '../core/dates';
import { getDB } from './db';

/**
 * Cachea un cálculo costoso (ej. el flujo de fondos) hasta que cambien los datos, los ajustes,
 * la base o el día. Varias pantallas que piden lo mismo a la vez comparten un solo cálculo.
 * El resultado es compartido: quien lo usa no debe modificarlo.
 */
export function memoUntilChange<T>(fn: () => Promise<T>): () => Promise<T> {
  let key: unknown[] | null = null;
  let value: Promise<T> | null = null;
  return () => {
    const k = [dataVersion(), getDB(), today()];
    if (value && key && k.every((x, i) => x === key![i])) return value;
    key = k;
    const p = fn();
    value = p;
    p.catch(() => {
      if (value === p) value = null;
    });
    return p;
  };
}
