import { Repository } from '../../data/repository';
import { today } from '../../core/dates';
import type { Cents } from '../../core/money';
import { goalProgress, type GoalProgress } from '../../core/finance';
import { netWorth, type NetWorth } from '../networth/service';
import { loansRepo, loanState } from '../loans/service';
import { buildCashflow } from '../cashflow/service';
import type { Goal } from './model';

export const goalsRepo = new Repository<Goal>('goals');

export interface GoalView {
  goal: Goal;
  progress: GoalProgress;
  /** Detalle de dónde sale el avance. */
  parts: Array<{ label: string; amount: Cents }>;
}

/** Ahorro mensual proyectado: promedio de (saldo final − inicial) de los próximos 12 meses. */
export async function projectedMonthlySurplus(): Promise<Cents | null> {
  const cf = await buildCashflow();
  if (!cf.liquidAccounts) return null;
  const rows = cf.months.slice(1, 13);
  if (!rows.length) return null;
  return Math.round(rows.reduce((a, r) => a + (r.closing - r.opening), 0) / rows.length);
}

export async function goalViews(nw?: NetWorth, surplus?: Cents | null): Promise<GoalView[]> {
  const goals = (await goalsRepo.list()).sort((a, b) => Number(!!a.achievedAt) - Number(!!b.achievedAt) || a.priority - b.priority || (a.targetDate ?? '9').localeCompare(b.targetDate ?? '9'));
  if (!goals.length) return [];
  const w = nw ?? (await netWorth());
  const s = surplus === undefined ? await projectedMonthlySurplus() : surplus;
  const byId = new Map(w.items.map((i) => [i.account.id, i]));
  const out: GoalView[] = [];
  for (const g of goals) {
    const parts: GoalView['parts'] = [];
    let current = 0;
    let target = g.target;
    if (g.kind === 'debt' && g.loanId) {
      const loan = await loansRepo.get(g.loanId);
      if (loan) {
        const st = await loanState(loan);
        target = loan.principal;
        current = loan.principal - st.balance;
        parts.push({ label: `Capital cancelado (${st.paidCount}/${loan.count} cuotas)`, amount: current });
      }
    } else {
      for (const id of g.accountIds) {
        const it = byId.get(id);
        if (!it) continue;
        const v = g.currency === it.account.currency ? it.value : g.currency === 'ARS' ? it.valueARS : w.usdRate ? Math.round((it.valueARS ?? 0) * 100 / w.usdRate) : null;
        if (v == null) continue;
        current += v;
        parts.push({ label: it.account.name, amount: v });
      }
      if (g.manualAmount) {
        current += g.manualAmount;
        parts.push({ label: 'Ahorro fuera de la app', amount: g.manualAmount });
      }
    }
    // El ahorro proyectado está en pesos: solo sirve para juzgar objetivos en pesos.
    const progress = goalProgress(current, target, g.targetDate, today(), g.currency === 'ARS' ? s : null);
    // Marcado a mano como cumplido (ej. se usó el dinero): se respeta.
    if (g.achievedAt) Object.assign(progress, { status: 'achieved', monthlyNeeded: null });
    out.push({ goal: g, progress, parts });
  }
  return out;
}
