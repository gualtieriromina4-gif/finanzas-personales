import type { FlowItem, FlowProvider } from '../../app/registry';
import { today, addDays, diffDays, formatDate, type ISODate } from '../../core/dates';
import type { Cents, Currency } from '../../core/money';
import { fixedTermInterest } from '../../core/finance';
import type { InstrumentClass } from '../../core/instruments';
import { accountsRepo, nextOrder } from '../accounts/service';
import type { Account, AccountInstrument } from '../accounts/model';
import { createTx, accountBalances } from '../transactions/service';
import { categoriesRepo } from '../categories/service';
import { valuationsRepo } from '../networth/service';

export interface FixedTermInput {
  name: string;
  fromAccountId: string;
  amount: Cents;
  date: ISODate;
  tna: number;
  days: number;
  payoutAccountId: string;
}

/** Constituir un plazo fijo: cuenta nueva + transferencia desde la cuenta de origen. */
export async function createFixedTerm(i: FixedTermInput): Promise<Account> {
  const maturity = addDays(i.date, i.days);
  const acc = await accountsRepo.create({
    name: i.name, subtype: 'fixed_term', kind: 'investment', institution: '', currency: 'ARS', openingBalance: 0, openingDate: i.date,
    color: '#6b4fbb', order: await nextOrder(), archived: false, notes: '',
    instrument: { class: 'plazo_fijo', tna: i.tna, startDate: i.date, maturityDate: maturity, principal: i.amount, payoutAccountId: i.payoutAccountId },
  });
  await createTx({ type: 'transfer', date: i.date, amount: i.amount, accountId: i.fromAccountId, toAccountId: acc.id, description: `Constitución ${i.name}`, merchant: '', notes: '', source: 'manual', sourceRef: `ft:${acc.id}:open` });
  return acc;
}

export interface InvestmentInput {
  name: string;
  instrument: InstrumentClass;
  currency: Currency;
  institution: string;
  tna: number | null;
  /** Aporte desde una cuenta (opcional). */
  fromAccountId: string | null;
  amount: Cents;
  /** Si no hay aporte desde una cuenta: valor actual como saldo inicial. */
  date: ISODate;
}

export async function createInvestment(i: InvestmentInput): Promise<Account> {
  const acc = await accountsRepo.create({
    name: i.name, subtype: 'broker', kind: 'investment', institution: i.institution, currency: i.currency,
    openingBalance: i.fromAccountId ? 0 : i.amount, openingDate: i.date, color: '#6b4fbb', order: await nextOrder(), archived: false, notes: '',
    instrument: { class: i.instrument, tna: i.tna },
  });
  if (i.fromAccountId && i.amount > 0) {
    await createTx({ type: 'transfer', date: i.date, amount: i.amount, accountId: i.fromAccountId, toAccountId: acc.id, description: `Aporte ${i.name}`, merchant: '', notes: '', source: 'manual', sourceRef: null });
  }
  return acc;
}

/** Actualizar el valor de mercado de una inversión o bien. */
export async function addValuation(accountId: string, date: ISODate, value: Cents, note = ''): Promise<void> {
  await valuationsRepo.create({ accountId, date, value, note });
}

export async function updateInstrument(accountId: string, instrument: AccountInstrument | null): Promise<void> {
  await accountsRepo.update(accountId, { instrument });
}

/* ───────────── Vencimientos de plazo fijo como flujos esperados ───────────── */

interface MaturityRaw {
  account: Account;
  principal: Cents;
  interest: Cents;
}

async function interestCategoryId(): Promise<string | null> {
  const cats = await categoriesRepo.list();
  const root = cats.find((c) => c.kind === 'income' && !c.parentId && c.name === 'Rendimientos');
  return cats.find((c) => c.kind === 'income' && c.parentId === root?.id && c.name === 'Intereses')?.id ?? root?.id ?? cats.find((c) => c.kind === 'income')?.id ?? null;
}

export const investmentsFlowProvider: FlowProvider = {
  id: 'investments',
  async list(from, to) {
    const accounts = (await accountsRepo.list()).filter((a) => !a.archived && a.instrument?.class === 'plazo_fijo' && a.instrument.maturityDate);
    if (!accounts.length) return [];
    const bal = await accountBalances(accounts);
    const out: FlowItem[] = [];
    for (const a of accounts) {
      const ins = a.instrument!;
      const principal = bal.get(a.id) ?? 0;
      if (principal <= 0) continue;
      const date = ins.maturityDate!;
      if (date < from || date > to) continue;
      const interest = fixedTermInterest(principal, ins.tna ?? 0, Math.max(0, diffDays(ins.startDate ?? date, date)));
      out.push({
        key: `ft:${a.id}`, providerId: 'investments', date, amount: principal + interest, currency: 'ARS', direction: 'in',
        title: `Vence ${a.name}`, subtitle: `Capital ${formatDate(ins.startDate ?? date)} + interés`, accountId: ins.payoutAccountId ?? null,
        status: date < today() ? 'overdue' : 'pending', estimated: false, href: `#/cuentas/${a.id}`, canSkip: false, canForward: false,
        note: 'Al confirmar se transfiere el capital a la cuenta elegida, se registra el interés como ingreso y el plazo fijo se archiva.',
        raw: { account: a, principal, interest } satisfies MaturityRaw,
      });
    }
    return out;
  },
  async confirm(item, input) {
    const { account, principal } = item.raw as MaturityRaw;
    const interest = Math.max(0, input.amount - principal);
    await createTx({ type: 'transfer', date: input.date, amount: principal, accountId: account.id, toAccountId: input.accountId, description: `Vencimiento ${account.name}`, merchant: '', notes: '', source: 'manual', sourceRef: `ft:${account.id}:close` });
    const cat = await interestCategoryId();
    if (interest > 0 && cat) {
      await createTx({ type: 'income', date: input.date, amount: interest, accountId: input.accountId, categoryId: cat, description: `Intereses ${account.name}`, merchant: '', notes: '', source: 'manual', sourceRef: `ft:${account.id}:interest` });
    }
    await accountsRepo.update(account.id, { archived: true });
  },
};
