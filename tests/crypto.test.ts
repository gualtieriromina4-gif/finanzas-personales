import { describe, it, expect } from 'vitest';
import { hashPin, checkPin, encryptText, decryptText, isEncryptedFile, WrongPasswordError } from '../src/core/crypto';

describe('cifrado', () => {
  it('PIN: verifica el correcto y rechaza otro', async () => {
    const r = await hashPin('1234', 1000);
    expect(r.hash).not.toContain('1234');
    expect(await checkPin('1234', r)).toBe(true);
    expect(await checkPin('1235', r)).toBe(false);
  });
  it('backup cifrado: ida y vuelta; contraseña incorrecta falla', async () => {
    const f = await encryptText('finanzas-personales', '{"a":"ñandú $ 1.234,56"}', 'clave-segura', 1000);
    expect(isEncryptedFile(f)).toBe(true);
    expect(f.data).not.toContain('ñandú');
    expect(await decryptText(f, 'clave-segura')).toBe('{"a":"ñandú $ 1.234,56"}');
    await expect(decryptText(f, 'otra')).rejects.toBeInstanceOf(WrongPasswordError);
  });
});
