import type { BaseRecord } from '../../core/records';
import type { MatchRule } from '../../core/categorize';

export interface CategoryRule extends BaseRecord, Omit<MatchRule, 'id'> {
  /** Movimientos a los que se aplicó (informativo). */
  applied: number;
}
