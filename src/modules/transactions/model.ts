import type { BaseRecord } from '../../core/records';
import type { Cents, Currency } from '../../core/money';
import type { ISODate } from '../../core/dates';
import type { TxStatus, TxType } from '../../core/ledger';

export interface Transaction extends BaseRecord {
  date: ISODate;
  type: TxType;
  status: TxStatus;
  description: string;
  merchant: string;
  notes: string;
  /** Origen: carga manual, importación, regla recurrente (E2), etc. */
  source: 'manual' | 'import' | 'rule' | 'installment';
  sourceRef: string | null;
}

/** Línea del asiento. Se reescriben completas al editar (el historial queda en auditoría). */
export interface Posting {
  id: string;
  transactionId: string;
  date: ISODate;
  status: TxStatus;
  accountId: string | null;
  categoryId: string | null;
  amount: Cents;
  currency: Currency;
  deletedAt: string | null;
}

export interface TxWithPostings {
  tx: Transaction;
  postings: Posting[];
}

/** Vista "plana" para listas y formularios. */
export interface TxView {
  tx: Transaction;
  amount: Cents; // positivo, moneda de origen
  currency: Currency;
  accountId: string;
  categoryId: string | null;
  toAccountId: string | null;
  toAmount: Cents | null;
  toCurrency: Currency | null;
}

export function toView({ tx, postings }: TxWithPostings): TxView {
  if (tx.type === 'transfer') {
    const from = postings.find((p) => p.amount < 0)!;
    const to = postings.find((p) => p.amount > 0)!;
    return { tx, amount: -from.amount, currency: from.currency, accountId: from.accountId!, categoryId: null, toAccountId: to.accountId, toAmount: to.amount, toCurrency: to.currency };
  }
  const acc = postings.find((p) => p.accountId)!;
  const cat = postings.find((p) => p.categoryId) ?? null;
  return { tx, amount: Math.abs(acc.amount), currency: acc.currency, accountId: acc.accountId!, categoryId: cat?.categoryId ?? null, toAccountId: null, toAmount: null, toCurrency: null };
}
