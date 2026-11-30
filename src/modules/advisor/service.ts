import { memoUntilChange } from '../../data/memo';
import { getSettings } from '../../data/settings';
import { today, addDays, type ISODate } from '../../core/dates';

import { minBetween } from '../../core/projection';
import { advise, type Situation, type Assumptions, type AdviceResult, type LiquidAccount, type Holding, type Debt, type GoalInfo } from '../../core/advisor/engine';
import { PROFILES, type InvestorProfile } from '../../core/advisor/profiles';
import { buildCashflow, type CashflowResult } from '../cashflow/service';
import { netWorth } from '../networth/service';
import { loansRepo, loanState } from '../loans/service';
import { accountsRepo } from '../accounts/service';
import { goalViews } from '../goals/service';
import { marketSnapshot, referenceFixedTerm, type MarketSnapshot } from '../market/service';

export interface AdvisorData {
  situation: Situation;
  assumptions: Assumptions;
  profile: InvestorProfile | null;
  result: AdviceResult;
  market: MarketSnapshot;
  cashflow: CashflowResult;
}

/** Arma la situación financiera real a partir de todos los módulos. */
export async function buildSituation(cf: CashflowResult): Promise<Situation> {
  const t = today();
  const nw = await netWorth();
  const liquidAccounts: LiquidAccount[] = nw.items
    .filter((i) => i.account.kind === 'liquid' && i.account.currency === 'ARS' && !i.account.archived)
    .map((i) => ({ id: i.account.id, name: i.account.name, balance: i.value, cls: i.account.instrument?.class ?? 'cuenta', tna: i.account.instrument?.tna ?? null, cap: i.account.instrument?.cap ?? null }));
  const usdLiquidARS = nw.items.filter((i) => i.account.kind === 'liquid' && i.account.currency === 'USD').reduce((a, i) => a + (i.valueARS ?? 0), 0);
  const holdings: Holding[] = nw.items
    .filter((i) => i.account.kind === 'investment' && i.value > 0)
    .map((i) => ({ id: i.account.id, name: i.account.name, valueARS: i.valueARS ?? 0, cls: i.account.instrument?.class ?? (i.account.currency === 'USD' ? 'usd' : 'otro') }));

  const rows = cf.months.slice(1, 13);
  const n = Math.max(1, rows.length);
  const monthlyIncome = Math.round(rows.reduce((a, r) => a + r.income, 0) / n);
  const monthlyExpenses = Math.round(rows.reduce((a, r) => a + r.fixed + r.card + r.variable, 0) / n);
  const monthlySurplus = Math.round(rows.reduce((a, r) => a + (r.closing - r.opening), 0) / n);

  const d15 = addDays(t, 15);
  const outflows15 = -cf.input.flows.filter((f) => f.amount < 0 && f.date <= d15).reduce((a, f) => a + f.amount, 0);
  const min60 = minBetween(cf.projection, t, addDays(t, 60)).balance;
  const min90 = minBetween(cf.projection, t, addDays(t, 90));
  const threshold = Math.max(500_000_00, monthlyIncome * 0.4);
  const bigOutflows = cf.input.flows
    .filter((f) => f.amount < 0 && -f.amount >= threshold && f.date <= addDays(t, 120) && f.kind !== 'card')
    .map((f) => ({ date: (f.date < t ? t : f.date) as ISODate, label: f.label, amount: -f.amount }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const accounts = new Map((await accountsRepo.list()).map((a) => [a.id, a]));
  const debts: Debt[] = [];
  for (const l of await loansRepo.list()) {
    const acc = accounts.get(l.accountId);
    if (!acc || acc.archived) continue;
    const st = await loanState(l);
    if (st.balance <= 0) continue;
    debts.push({ id: l.id, name: acc.name, balance: st.balance, tna: l.tna, cft: l.cft, monthlyPayment: st.next ? st.next.installment + st.next.extra : 0 });
  }
  const goals: GoalInfo[] = (await goalViews(nw, monthlySurplus)).map((g) => ({
    name: g.goal.name, remaining: g.progress.remaining, monthsLeft: g.progress.monthsLeft, monthlyNeeded: g.progress.monthlyNeeded, status: g.progress.status, currency: g.goal.currency,
  }));

  return {
    today: t, liquidARS: cf.input.openingBalance, liquidAccounts, usdLiquidARS, holdings, monthlyIncome, monthlyExpenses, monthlySurplus,
    outflows15, min60, min90, cushion: cf.cushion, negativeDate: cf.negative && cf.negative.date <= addDays(t, 120) ? cf.negative.date : null,
    bigOutflows, debts, goals, netWorth: nw.net,
    variableMonthly: Math.round(rows.reduce((a, r) => a + r.variable, 0) / n),
  };
}

export function buildAssumptions(market: MarketSnapshot, s: Situation): Assumptions {
  const st = getSettings();
  const ref = referenceFixedTerm(market.fixedTerm?.value ?? undefined, st.referenceBank);
  const mm = market.moneyMarket?.value?.[0] ?? null;
  const rem = s.liquidAccounts.filter((a) => (a.cls === 'remunerada' || a.cls === 'money_market') && a.tna).map((a) => a.tna!);
  return {
    inflationMonthly: st.assumedMonthlyInflation,
    inflationSource: st.inflationMode === 'auto' && market.inflation?.value ? `promedio 3 meses INDEC a ${market.inflation.value.lastMonth}` : 'supuesto manual',
    fixedTermTna: ref ? ref.tnaClients || ref.tnaNonClients : null,
    fixedTermBank: ref ? ref.bank : null,
    moneyMarketTna: mm?.tna ?? null,
    bestRemuneradaTna: rem.length ? Math.max(...rem) : null,
    devaluationMonthly: st.expectedDevaluationMonthly,
    equityUsdYearly: st.equityUsdReturnYearly,
    marketDate: market.dollar?.date || null,
  };
}

export const runAdvisor = memoUntilChange(computeAdvisor);

async function computeAdvisor(): Promise<AdvisorData> {
  const cashflow = await buildCashflow();
  const [situation, market] = await Promise.all([buildSituation(cashflow), marketSnapshot()]);
  const assumptions = buildAssumptions(market, situation);
  const pid = getSettings().investorProfile;
  const profile = pid ? PROFILES[pid] : null;
  return { situation, assumptions, profile, result: advise(situation, assumptions, profile), market, cashflow };
}


