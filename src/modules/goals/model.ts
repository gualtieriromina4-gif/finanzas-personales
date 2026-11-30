import type { BaseRecord } from '../../core/records';
import type { Cents, Currency } from '../../core/money';
import type { ISODate } from '../../core/dates';

export type GoalKind = 'savings' | 'emergency' | 'debt';

export interface Goal extends BaseRecord {
  name: string;
  kind: GoalKind;
  target: Cents;
  currency: Currency;
  targetDate: ISODate | null;
  /** Cuentas cuyo saldo/valor cuenta para el objetivo (ahorro destinado). */
  accountIds: string[];
  /** Ahorro destinado que no está en una cuenta de la app. */
  manualAmount: Cents;
  /** Objetivo "cancelar préstamo": préstamo vinculado. */
  loanId: string | null;
  priority: 1 | 2 | 3;
  color: string;
  notes: string;
  achievedAt: string | null;
}

export const GOAL_KIND_LABEL: Record<GoalKind, string> = { savings: 'Ahorro / compra', emergency: 'Fondo de emergencia', debt: 'Cancelar deuda' };
export const GOAL_COLORS = ['#1f6f68', '#2f6fd1', '#6b4fbb', '#c0507a', '#d9822b', '#2f8a4c', '#0e8aa8', '#b7791f'];
