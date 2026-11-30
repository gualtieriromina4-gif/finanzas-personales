import type { BaseRecord } from '../../core/records';
import type { Cents } from '../../core/money';
import type { ISODate, MonthKey } from '../../core/dates';
import type { RuleSpec, Occurrence } from '../../core/schedule';

export interface Rule extends BaseRecord, Omit<RuleSpec, 'id'> {
  name: string;
  type: 'income' | 'expense';
  accountId: string;
  categoryId: string;
  merchant: string;
  notes: string;
}

/** Estado de una ocurrencia sobre la que se actuó (las pendientes no se guardan). */
export interface OccurrenceState {
  id: string; // `${ruleId}:${period}`
  ruleId: string;
  period: MonthKey;
  status: 'confirmed' | 'skipped' | 'pending';
  transactionId: string | null;
  amount: Cents | null;
  date: ISODate;
  at: string;
}

export type ItemStatus = 'pending' | 'overdue' | 'confirmed' | 'skipped';

export interface AgendaItem {
  occ: Occurrence;
  rule: Rule;
  state: OccurrenceState | null;
  status: ItemStatus;
}

export function toSpec(r: Rule): RuleSpec {
  return {
    id: r.id, amount: r.amount, amountFrom: r.amountFrom, dayRule: r.dayRule, frequency: r.frequency,
    startMonth: r.startMonth, endMonth: r.endMonth, adjustment: r.adjustment, overrides: r.overrides ?? {}, active: r.active,
  };
}
