import type { BaseRecord } from '../../core/records';
import type { Cents } from '../../core/money';
import type { ISODate, MonthKey } from '../../core/dates';

export type CardNetwork = 'Visa' | 'Mastercard' | 'American Express' | 'Cabal' | 'Naranja' | 'Otra';

/** Datos de la tarjeta. La deuda vive en una cuenta de tipo "Tarjeta de crédito" (pasivo). */
export interface Card extends BaseRecord {
  accountId: string;
  bank: string;
  network: CardNetwork;
  kind: 'credit';
  last4: string;
  limit: Cents;
  closingDay: number;
  dueDay: number;
  paymentAccountId: string | null;
  /** Cuenta (pasivo en USD) con los consumos en dólares del resumen bimoneda. */
  usdAccountId?: string | null;
  /** Número de cuenta de la tarjeta en el banco (figura en el resumen). */
  accountRef?: string;
  /** Fechas reales publicadas por el banco, por resumen (mes de cierre). */
  statementOverrides: Record<MonthKey, { closing?: ISODate; due?: ISODate }>;
  notes: string;
}

export interface InstallmentPlan extends BaseRecord {
  cardId: string;
  date: ISODate;
  merchant: string;
  description: string;
  categoryId: string;
  total: Cents;
  count: number;
  /** Resumen (mes de cierre) de la cuota 1. */
  firstStatement: MonthKey;
  cancel: { statement: MonthKey; date: ISODate; amount: Cents } | null;
  notes: string;
  /** Cuotas que ya estaban incluidas en la deuda inicial (cargada desde un resumen): no se registran. */
  alreadyIn?: number;
}

export const NETWORKS: CardNetwork[] = ['Visa', 'Mastercard', 'American Express', 'Cabal', 'Naranja', 'Otra'];
