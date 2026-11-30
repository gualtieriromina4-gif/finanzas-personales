/**
 * Cifrado con la Web Crypto API del navegador (sin librerías):
 * - PIN: PBKDF2-SHA256 con sal aleatoria; se guarda solo el hash.
 * - Backups: AES-GCM 256 con clave derivada de la contraseña (PBKDF2, 250.000 iteraciones).
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
export function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

async function pbkdf2(secret: string, salt: Uint8Array, iterations: number): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
}

export interface PinRecord {
  hash: string;
  salt: string;
  iterations: number;
}

export async function hashPin(pin: string, iterations = 150_000): Promise<PinRecord> {
  const salt = randomBytes(16);
  return { hash: toB64(new Uint8Array(await pbkdf2(pin, salt, iterations))), salt: toB64(salt), iterations };
}

export async function checkPin(pin: string, rec: PinRecord): Promise<boolean> {
  const h = toB64(new Uint8Array(await pbkdf2(pin, fromB64(rec.salt), rec.iterations)));
  // comparación de largo constante
  let diff = h.length ^ rec.hash.length;
  for (let i = 0; i < Math.min(h.length, rec.hash.length); i++) diff |= h.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return diff === 0;
}

export interface EncryptedFile {
  app: string;
  encrypted: 'aes-gcm-pbkdf2';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

async function aesKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const bits = await pbkdf2(password, salt, iterations);
  return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptText(app: string, text: string, password: string, iterations = 250_000): Promise<EncryptedFile> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await aesKey(password, salt, iterations);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, enc.encode(text)));
  return { app, encrypted: 'aes-gcm-pbkdf2', iterations, salt: toB64(salt), iv: toB64(iv), data: toB64(data) };
}

export class WrongPasswordError extends Error {}

export async function decryptText(f: EncryptedFile, password: string): Promise<string> {
  const key = await aesKey(password, fromB64(f.salt), f.iterations);
  try {
    return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(f.iv) as BufferSource }, key, fromB64(f.data) as BufferSource));
  } catch {
    throw new WrongPasswordError('Contraseña incorrecta o archivo dañado.');
  }
}

export function isEncryptedFile(x: unknown): x is EncryptedFile {
  return !!x && typeof x === 'object' && (x as EncryptedFile).encrypted === 'aes-gcm-pbkdf2';
}
