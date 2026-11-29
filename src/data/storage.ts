/**
 * Almacenamiento persistente: le pide al navegador que NO borre los datos
 * automáticamente cuando falta espacio.
 */
export interface StorageStatus {
  supported: boolean;
  persisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
}

export async function getStorageStatus(): Promise<StorageStatus> {
  const s = navigator.storage;
  if (!s || !s.persisted) return { supported: false, persisted: false, usageBytes: null, quotaBytes: null };
  const [persisted, est] = await Promise.all([s.persisted(), s.estimate ? s.estimate() : Promise.resolve({} as StorageEstimate)]);
  return { supported: true, persisted, usageBytes: est.usage ?? null, quotaBytes: est.quota ?? null };
}

export async function requestPersistence(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  return navigator.storage.persist();
}

export function formatBytes(n: number | null): string {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}
