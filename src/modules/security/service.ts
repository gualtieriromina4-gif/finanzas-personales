import { getLocal, setLocal, delLocal } from '../../data/local';
import { setSetting } from '../../data/settings';
import { createBackup, BACKUP_APP_ID, type BackupFile } from '../../data/backup';
import { hashPin, checkPin, encryptText, type PinRecord, type EncryptedFile } from '../../core/crypto';
import { today } from '../../core/dates';

/* ───────── PIN ───────── */

export const getPin = () => getLocal<PinRecord>('pin');

export async function setPin(pin: string): Promise<void> {
  if (!/^\d{4,8}$/.test(pin)) throw new Error('El PIN tiene que tener entre 4 y 8 números.');
  await setLocal('pin', await hashPin(pin));
  await setLocal('pinLen', pin.length);
  await delLocal('pinFails');
}

export async function removePin(): Promise<void> {
  await delLocal('pin');
  await delLocal('pinLen');
}

export async function getLockMinutes(): Promise<number> {
  return (await getLocal<number>('lockMinutes')) ?? 5;
}
export const setLockMinutes = (m: number) => setLocal('lockMinutes', m);

interface Fails {
  count: number;
  until: number; // epoch ms
}

/** Intenta desbloquear. Después de 5 intentos fallidos espera 30 s, y se duplica con cada nuevo fallo. */
export async function tryUnlock(pin: string): Promise<{ ok: true } | { ok: false; waitMs: number; left: number }> {
  const rec = await getPin();
  if (!rec) return { ok: true };
  const f = (await getLocal<Fails>('pinFails')) ?? { count: 0, until: 0 };
  const now = Date.now();
  if (f.until > now) return { ok: false, waitMs: f.until - now, left: 0 };
  if (await checkPin(pin, rec)) {
    await delLocal('pinFails');
    return { ok: true };
  }
  const count = f.count + 1;
  const until = count >= 5 ? now + 30_000 * 2 ** (count - 5) : 0;
  await setLocal('pinFails', { count, until });
  return { ok: false, waitMs: until ? until - now : 0, left: Math.max(0, 5 - count) };
}

export async function lockWait(): Promise<number> {
  const f = await getLocal<Fails>('pinFails');
  return f && f.until > Date.now() ? f.until - Date.now() : 0;
}

/* ───────── Backups ───────── */

export async function encryptedBackup(password: string): Promise<{ file: EncryptedFile; backup: BackupFile }> {
  const backup = await createBackup();
  return { file: await encryptText(BACKUP_APP_ID, JSON.stringify(backup), password), backup };
}

export function backupBlob(data: unknown): Blob {
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

/* ───────── Backup automático a una carpeta (Chrome/Edge en PC) ───────── */

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>;
};

export interface AutoBackupConfig {
  enabled: boolean;
  everyDays: number;
  encrypt: boolean;
  /** Guardada solo en este dispositivo, para cifrar la copia de la carpeta (que puede estar en la nube). */
  password: string | null;
  folderName: string | null;
  lastRun: string | null;
  lastError: string | null;
}

const DEFAULT_AUTO: AutoBackupConfig = { enabled: false, everyDays: 1, encrypt: true, password: null, folderName: null, lastRun: null, lastError: null };

export const folderSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

export async function getAutoConfig(): Promise<AutoBackupConfig> {
  return { ...DEFAULT_AUTO, ...((await getLocal<AutoBackupConfig>('autoBackup')) ?? {}) };
}
export async function setAutoConfig(patch: Partial<AutoBackupConfig>): Promise<AutoBackupConfig> {
  const c = { ...(await getAutoConfig()), ...patch };
  await setLocal('autoBackup', c);
  return c;
}

export async function chooseFolder(): Promise<string> {
  const handle = (await (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker({ mode: 'readwrite', id: 'finanzas-backup' })) as DirHandle;
  await setLocal('backupDir', handle);
  await setAutoConfig({ folderName: handle.name, enabled: true, lastError: null });
  return handle.name;
}

/** Estado del permiso de la carpeta: 'granted' escribe sin preguntar; 'prompt' necesita un toque del usuario. */
export async function folderPermission(ask = false): Promise<PermissionState | 'none'> {
  const h = await getLocal<DirHandle>('backupDir');
  if (!h) return 'none';
  const opts = { mode: 'readwrite' as const };
  let p = (await h.queryPermission?.(opts)) ?? 'granted';
  if (p === 'prompt' && ask) p = (await h.requestPermission?.(opts)) ?? p;
  return p;
}

export function autoBackupFileName(date = today()): string {
  return `finanzas-backup_${date}.json`;
}

/** Escribe el backup en la carpeta elegida. Devuelve el nombre del archivo o un error legible. */
export async function writeFolderBackup(ask = false): Promise<{ ok: true; file: string } | { ok: false; error: string; needsTap?: boolean }> {
  const h = await getLocal<DirHandle>('backupDir');
  const cfg = await getAutoConfig();
  if (!h) return { ok: false, error: 'No hay carpeta elegida.' };
  const perm = await folderPermission(ask);
  if (perm !== 'granted') {
    await setAutoConfig({ lastError: 'Falta permiso para escribir en la carpeta.' });
    return { ok: false, error: 'El navegador necesita que confirmes el permiso para escribir en la carpeta.', needsTap: true };
  }
  try {
    const backup = await createBackup();
    const data = cfg.encrypt && cfg.password ? await encryptText(BACKUP_APP_ID, JSON.stringify(backup), cfg.password) : backup;
    const name = autoBackupFileName();
    const fh = await h.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(backupBlob(data));
    await w.close();
    await setAutoConfig({ lastRun: new Date().toISOString(), lastError: null });
    await setSetting('lastBackupAt', backup.exportedAt);
    return { ok: true, file: name };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await setAutoConfig({ lastError: msg });
    return { ok: false, error: msg };
  }
}

/** Al abrir la app: si toca, hace el backup automático sin molestar. */
export async function autoBackupIfDue(): Promise<void> {
  if (!folderSupported()) return;
  const cfg = await getAutoConfig();
  if (!cfg.enabled || !cfg.folderName) return;
  const last = cfg.lastRun ? new Date(cfg.lastRun).getTime() : 0;
  if (Date.now() - last < cfg.everyDays * 86_400_000 - 3_600_000) return;
  await writeFolderBackup(false);
}
