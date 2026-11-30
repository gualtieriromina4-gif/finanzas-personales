import { describe, it, expect, beforeEach } from 'vitest';
import { FinanceDB, setDB } from '../src/data/db';
import { loadSettings } from '../src/data/settings';
import { createBackup, restoreBackup } from '../src/data/backup';
import { getLocal, setLocal } from '../src/data/local';
import { setPin, removePin, tryUnlock, encryptedBackup, getPin } from '../src/modules/security/service';
import { decryptText } from '../src/core/crypto';
import { onboardingSteps } from '../src/modules/security/onboarding';

let n = 0;
beforeEach(async () => {
  const db = new FinanceDB(`sec-${++n}`);
  setDB(db);
  await db.open();
  await loadSettings();
});

describe('datos solo del dispositivo', () => {
  it('el backup no incluye el PIN y restaurar no lo borra', async () => {
    await setLocal('pin', { x: 1 });
    const b = JSON.parse(JSON.stringify(await createBackup()));
    expect(b.tables.localOnly).toBeUndefined();
    await restoreBackup(b);
    expect(await getLocal('pin')).toEqual({ x: 1 });
  });
});

describe('PIN', () => {
  it('desbloquea con el PIN correcto y espera después de 5 fallos', async () => {
    expect((await tryUnlock('1')).ok).toBe(true); // sin PIN
    await setPin('4826');
    expect((await getLocal<number>('pinLen'))).toBe(4);
    expect((await tryUnlock('4826')).ok).toBe(true);
    for (let i = 1; i <= 4; i++) {
      const r = await tryUnlock('0000');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.left).toBe(5 - i);
    }
    const r5 = await tryUnlock('0000');
    expect(r5.ok).toBe(false);
    if (!r5.ok) expect(r5.waitMs).toBeGreaterThan(25_000);
    const blocked = await tryUnlock('4826'); // aún con el correcto, espera
    expect(blocked.ok).toBe(false);
    await removePin();
    expect(await getPin()).toBeUndefined();
  }, 20_000);
  it('rechaza PIN inválidos', async () => {
    await expect(setPin('12')).rejects.toThrow();
    await expect(setPin('12ab')).rejects.toThrow();
  });
});

describe('backup cifrado', () => {
  it('se abre con la contraseña', async () => {
    const { file, backup } = await encryptedBackup('una-clave-larga');
    expect(JSON.stringify(file)).not.toContain('settings');
    const back = JSON.parse(await decryptText(file, 'una-clave-larga'));
    expect(back.exportedAt).toBe(backup.exportedAt);
  }, 20_000);
});

describe('primeros pasos', () => {
  it('con la base vacía todo está pendiente', async () => {
    const st = await onboardingSteps();
    expect(st.length).toBeGreaterThan(6);
    expect(st.filter((s) => s.done)).toEqual([]);
  });
});
