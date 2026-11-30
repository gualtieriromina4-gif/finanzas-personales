import { getDB } from './db';

/**
 * Datos propios de ESTE dispositivo (PIN, carpeta de backup automático…).
 * No pasan por el historial ni viajan en el backup, y restaurar un backup no los borra.
 */
export async function getLocal<T>(key: string): Promise<T | undefined> {
  const row = (await getDB().table('localOnly').get(key)) as { key: string; value: T } | undefined;
  return row?.value;
}

export async function setLocal<T>(key: string, value: T): Promise<void> {
  await getDB().table('localOnly').put({ key, value });
}

export async function delLocal(key: string): Promise<void> {
  await getDB().table('localOnly').delete(key);
}
