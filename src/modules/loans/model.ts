import type { BaseRecord } from '../../core/records';
import type { Cents } from '../../core/money';
import type { ISODate } from '../../core/dates';
import type { AmortSystem } from '../../core/finance';

export interface Loan extends BaseRecord {
  /** Cuenta pasivo donde vive el saldo de capital adeudado. */
  accountId: string;
  lender: string;
  principal: Cents;
  /** TNA % del préstamo. */
  tna: number;
  /** Costo financiero total % (informativo; lo usa el asesor para comparar). */
  cft: number | null;
  count: number;
  firstDue: ISODate;
  system: AmortSystem;
  extraPerInstallment: Cents;
  paymentAccountId: string | null;
  /** Cuotas ya pagadas antes de empezar a usar la app. */
  paidBefore: number;
  notes: string;
}
