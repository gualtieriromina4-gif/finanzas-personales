/**
 * Libro mayor — partida doble simplificada (lógica pura, sin base de datos).
 *
 * Convención de signos (debe = positivo, haber = negativo):
 *   Activos   → débito aumenta el saldo
 *   Pasivos   → crédito aumenta la deuda
 *   Gastos    → débito (+)
 *   Ingresos  → crédito (−)
 *
 * Ejemplos:
 *   Súper $10.000 con débito Galicia  →  Galicia −10.000 | Supermercado +10.000
 *   Sueldo $900.000 en Galicia         →  Galicia +900.000 | Sueldo −900.000
 *   Gasto con tarjeta Visa             →  Visa −X (crece la deuda) | Categoría +X
 *   Pago de la Visa desde Galicia      →  Galicia −X | Visa +X
 *   Compra de USD                      →  Galicia −1.200.000 ARS | Caja USD +1.000 USD
 *
 * En una misma moneda las líneas siempre suman cero.
 */
import type { Cents, Currency } from './money';
import type { ISODate } from './dates';

export type TxType = 'expense' | 'income' | 'transfer';
export type TxStatus = 'real' | 'planned';

export interface PostingDraft {
  accountId: string | null;
  categoryId: string | null;
  amount: Cents;
  currency: Currency;
}

export interface TxInput {
  type: TxType;
  date: ISODate;
  /** Importe positivo, en la moneda de la cuenta de origen. */
  amount: Cents;
  accountId: string;
  categoryId?: string | null;
  /** Transferencias: cuenta destino. */
  toAccountId?: string | null;
  /** Transferencias entre monedas distintas: importe recibido (positivo) en la moneda destino. */
  toAmount?: Cents | null;
}

export class LedgerError extends Error {}

export function buildPostings(
  input: TxInput,
  accountCurrency: Currency,
  toAccountCurrency?: Currency,
): PostingDraft[] {
  const { type, amount } = input;
  if (!Number.isInteger(amount) || amount <= 0) throw new LedgerError('El importe debe ser mayor a cero.');
  if (!input.accountId) throw new LedgerError('Elegí una cuenta.');

  if (type === 'expense' || type === 'income') {
    if (!input.categoryId) throw new LedgerError('Elegí una categoría.');
    const sign = type === 'expense' ? -1 : 1;
    return [
      { accountId: input.accountId, categoryId: null, amount: sign * amount, currency: accountCurrency },
      { accountId: null, categoryId: input.categoryId, amount: -sign * amount, currency: accountCurrency },
    ];
  }

  // Transferencia
  if (!input.toAccountId) throw new LedgerError('Elegí la cuenta destino.');
  if (input.toAccountId === input.accountId) throw new LedgerError('Origen y destino no pueden ser la misma cuenta.');
  const toCur = toAccountCurrency ?? accountCurrency;
  let received = amount;
  if (toCur !== accountCurrency) {
    if (!input.toAmount || input.toAmount <= 0) throw new LedgerError('Indicá el importe recibido en la moneda destino.');
    received = input.toAmount;
  }
  return [
    { accountId: input.accountId, categoryId: null, amount: -amount, currency: accountCurrency },
    { accountId: input.toAccountId, categoryId: null, amount: received, currency: toCur },
  ];
}

/** Verifica que, por moneda, las líneas sumen cero (salvo transferencias entre monedas). */
export function isBalanced(postings: PostingDraft[]): boolean {
  const currencies = new Set(postings.map((p) => p.currency));
  if (currencies.size > 1) return postings.length === 2 && postings[0].amount < 0 && postings[1].amount > 0;
  return postings.reduce((a, p) => a + p.amount, 0) === 0;
}

/** Tipo de cotización implícito en una transferencia entre monedas (ARS por unidad). */
export function impliedRate(arsAmount: Cents, foreignAmount: Cents): number {
  return Math.round((arsAmount / foreignAmount) * 100) / 100;
}

/**
 * Signo para mostrar el saldo de una cuenta en términos "naturales":
 * activos = sumatoria; pasivos = deuda positiva.
 */
export function displaySign(kind: 'liquid' | 'investment' | 'asset' | 'liability'): 1 | -1 {
  return kind === 'liability' ? -1 : 1;
}
