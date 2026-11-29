/**
 * Dinero: siempre en enteros de centavos para evitar errores de redondeo.
 * 240.000,00 ARS => 24_000_000 centavos.
 */

export type Currency = 'ARS' | 'USD';

export const CURRENCIES: Record<Currency, { symbol: string; label: string }> = {
  ARS: { symbol: '$', label: 'Peso argentino' },
  USD: { symbol: 'US$', label: 'Dólar estadounidense' },
};

/** Centavos (entero). */
export type Cents = number;

export function toCents(value: number): Cents {
  return Math.round(value * 100);
}

export function fromCents(cents: Cents): number {
  return cents / 100;
}

/**
 * Interpreta un importe escrito en formato argentino.
 * Acepta: "240.000", "240000", "240.000,50", "1234,5", "$ 1.234", "-500", "1.5" (decimal).
 * Devuelve null si no es un número válido.
 */
export function parseMoney(input: string): Cents | null {
  let s = input.trim().replace(/\s/g, '').replace(/^(US\$|\$|ARS|USD)/i, '');
  if (s === '') return null;
  let negative = false;
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s)) return null;

  let normalized: string;
  if (s.includes(',')) {
    // Coma decimal: los puntos son separadores de miles.
    if (s.indexOf(',') !== s.lastIndexOf(',')) return null;
    const [int, dec] = s.split(',');
    if (!/^\d{1,3}(\.\d{3})*$|^\d+$/.test(int)) return null;
    if (dec.length > 2 || !/^\d*$/.test(dec)) return null;
    normalized = int.replace(/\./g, '') + '.' + (dec || '0');
  } else if (s.includes('.')) {
    const groups = s.split('.');
    const thousands = groups.slice(1).every((g) => g.length === 3) && groups[0].length <= 3 && groups[0].length > 0;
    if (thousands) normalized = groups.join('');
    else if (groups.length === 2 && groups[1].length <= 2) normalized = s;
    else return null;
  } else {
    normalized = s;
  }
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  const cents = Math.round(n * 100);
  return negative ? -cents : cents;
}

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(decimals: number): Intl.NumberFormat {
  const key = String(decimals);
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat('es-AR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    formatters.set(key, f);
  }
  return f;
}

export interface FormatOptions {
  /** Mostrar centavos. Por defecto: solo si no son cero. */
  decimals?: 'auto' | 'always' | 'never';
  /** Mostrar símbolo de moneda. Por defecto true. */
  symbol?: boolean;
  /** Mostrar "+" en positivos. */
  signed?: boolean;
}

export function formatMoney(cents: Cents, currency: Currency = 'ARS', opts: FormatOptions = {}): string {
  const { decimals = 'auto', symbol = true, signed = false } = opts;
  const abs = Math.abs(cents);
  const useDecimals = decimals === 'always' || (decimals === 'auto' && abs % 100 !== 0);
  const body = formatter(useDecimals ? 2 : 0).format(useDecimals ? abs / 100 : Math.round(abs / 100));
  const sign = cents < 0 ? '−' : signed && cents > 0 ? '+' : '';
  const sym = symbol ? CURRENCIES[currency].symbol + ' ' : '';
  return `${sign}${sym}${body}`;
}

/** Suma segura de centavos. */
export function sum(values: Cents[]): Cents {
  return values.reduce((a, b) => a + b, 0);
}

/** Aplica un porcentaje (ej. 12.5 => +12,5%) redondeando al centavo. */
export function applyPercent(cents: Cents, percent: number): Cents {
  return Math.round(cents * (1 + percent / 100));
}
