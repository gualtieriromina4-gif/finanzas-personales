import { Repository } from '../../data/repository';
import type { Cents, Currency } from '../../core/money';
import { today } from '../../core/dates';
import { accountBalances } from '../transactions/service';
import { rateOn, convertToARS } from '../fx/service';
import { SUBTYPES, KIND_ORDER, type Account, type AccountKind } from './model';

export const accountsRepo = new Repository<Account>('accounts');

export async function listAccounts(opts: { includeArchived?: boolean } = {}): Promise<Account[]> {
  const all = await accountsRepo.list();
  return all
    .filter((a) => opts.includeArchived || !a.archived)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.order - b.order || a.name.localeCompare(b.name));
}

export async function nextOrder(): Promise<number> {
  const all = await accountsRepo.list({ includeDeleted: true });
  return all.reduce((m, a) => Math.max(m, a.order), -1) + 1;
}

export function kindOf(subtype: Account['subtype']): AccountKind {
  return SUBTYPES[subtype].kind;
}

export interface AccountSummary {
  accounts: Account[];
  balances: Map<string, Cents>;
  /** Total por grupo convertido a pesos (null si falta cotización para alguna cuenta en USD). */
  totalsARS: Record<AccountKind, Cents>;
  missingRate: boolean;
  usdRate: number | null;
  usdRateDate: string | null;
  /** Totales en su moneda original, por grupo. */
  byCurrency: Record<AccountKind, Partial<Record<Currency, Cents>>>;
}

export async function accountSummary(): Promise<AccountSummary> {
  const accounts = await listAccounts();
  const balances = await accountBalances(accounts);
  const usd = await rateOn('USD', today());
  const totalsARS: Record<AccountKind, Cents> = { liquid: 0, investment: 0, asset: 0, liability: 0 };
  const byCurrency: AccountSummary['byCurrency'] = { liquid: {}, investment: {}, asset: {}, liability: {} };
  let missingRate = false;
  for (const a of accounts) {
    const bal = balances.get(a.id) ?? 0;
    byCurrency[a.kind][a.currency] = (byCurrency[a.kind][a.currency] ?? 0) + bal;
    const ars = convertToARS(bal, a.currency, usd);
    if (ars == null) {
      if (bal !== 0) missingRate = true;
    } else totalsARS[a.kind] += ars;
  }
  return { accounts, balances, totalsARS, missingRate, usdRate: usd?.rate ?? null, usdRateDate: usd?.date ?? null, byCurrency };
}
