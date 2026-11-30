import { Repository } from '../../data/repository';
import { getDB } from '../../data/db';
import type { FlowItem, FlowProvider } from '../../app/registry';
import { today, type ISODate } from '../../core/dates';
import type { Cents } from '../../core/money';
import { amortization, balanceAfter, type AmortRow } from '../../core/finance';
import { accountsRepo, nextOrder } from '../accounts/service';
import type { Account } from '../accounts/model';
import { createTx } from '../transactions/service';
import type { Transaction } from '../transactions/model';
import { categoriesRepo } from '../categories/service';
import type { Loan } from './model';

export const loansRepo = new Repository<Loan>('loans');

export interface LoanInput extends Omit<Loan, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'rev' | 'accountId'> {
  name: string;
  color: string;
}

/** Alta de préstamo: cuenta pasivo con el capital pendiente + datos del préstamo. */
export async function createLoan(i: LoanInput): Promise<Loan> {
  const { name, color, ...data } = i;
  const spec = { principal: data.principal, tna: data.tna, count: data.count, firstDue: data.firstDue, system: data.system, extraPerInstallment: data.extraPerInstallment };
  const acc = await accountsRepo.create({
    name, subtype: 'loan', kind: 'liability', institution: data.lender, currency: 'ARS', openingBalance: balanceAfter(spec, data.paidBefore),
    openingDate: today(), color, order: await nextOrder(), archived: false, notes: '',
  });
  return loansRepo.create({ ...data, accountId: acc.id });
}

export function scheduleOf(l: Loan): AmortRow[] {
  return amortization({ principal: l.principal, tna: l.tna, count: l.count, firstDue: l.firstDue, system: l.system, extraPerInstallment: l.extraPerInstallment });
}

export interface LoanRowState extends AmortRow {
  status: 'paid_before' | 'paid' | 'overdue' | 'pending';
  txId: string | null;
}

const ref = (l: Loan, n: number) => `loan:${l.id}:${n}`;

export async function loanState(l: Loan): Promise<{ rows: LoanRowState[]; balance: Cents; next: LoanRowState | null; paidCount: number }> {
  const txs = ((await getDB().table('transactions').where('sourceRef').startsWith(`loan:${l.id}:`).toArray()) as Transaction[]).filter((t) => !t.deletedAt);
  const paid = new Map(txs.filter((t) => t.type === 'transfer').map((t) => [t.sourceRef!, t.id]));
  const t = today();
  const rows = scheduleOf(l).map<LoanRowState>((r) => {
    if (r.n <= l.paidBefore) return { ...r, status: 'paid_before', txId: null };
    const id = paid.get(ref(l, r.n));
    if (id) return { ...r, status: 'paid', txId: id };
    return { ...r, status: r.date < t ? 'overdue' : 'pending', txId: null };
  });
  const paidCount = rows.filter((r) => r.status === 'paid' || r.status === 'paid_before').length;
  const last = [...rows].reverse().find((r) => r.status === 'paid' || r.status === 'paid_before');
  return { rows, balance: last ? last.balanceAfter : l.principal, next: rows.find((r) => r.status === 'pending' || r.status === 'overdue') ?? null, paidCount };
}

async function interestCategoryId(): Promise<string | null> {
  const cats = await categoriesRepo.list();
  const root = cats.find((c) => c.kind === 'expense' && !c.parentId && c.name === 'Financieros');
  return cats.find((c) => c.kind === 'expense' && c.parentId === root?.id && c.name === 'Intereses')?.id ?? root?.id ?? cats.find((c) => c.kind === 'expense')?.id ?? null;
}

/**
 * Pagar una cuota: el capital es transferencia a la cuenta del préstamo (baja la deuda);
 * el interés y los gastos son gasto (categoría Intereses).
 */
export async function payInstallment(l: Loan, row: AmortRow, fromAccountId: string, date: ISODate, totalPaid?: Cents): Promise<void> {
  const cost = row.interest + row.extra;
  const principal = totalPaid != null ? Math.max(0, totalPaid - cost) : row.principal;
  await createTx({ type: 'transfer', date, amount: Math.max(1, principal), accountId: fromAccountId, toAccountId: l.accountId, description: `Cuota ${row.n}/${l.count} — capital`, merchant: l.lender, notes: '', source: 'manual', sourceRef: ref(l, row.n) });
  const cat = await interestCategoryId();
  if (cost > 0 && cat) {
    await createTx({ type: 'expense', date, amount: cost, accountId: fromAccountId, categoryId: cat, description: `Cuota ${row.n}/${l.count} — intereses${row.extra ? ' y gastos' : ''}`, merchant: l.lender, notes: '', source: 'manual', sourceRef: `${ref(l, row.n)}:i` });
  }
}

interface LoanRaw {
  loan: Loan;
  row: AmortRow;
}

export const loansFlowProvider: FlowProvider = {
  id: 'loans',
  async list(from, to) {
    const out: FlowItem[] = [];
    const accounts = new Map((await accountsRepo.list()).map((a) => [a.id, a] as [string, Account]));
    for (const l of await loansRepo.list()) {
      const acc = accounts.get(l.accountId);
      if (!acc || acc.archived) continue;
      const st = await loanState(l);
      for (const r of st.rows) {
        if (r.date < from || r.date > to || r.status === 'paid_before') continue;
        out.push({
          key: `loan:${l.id}:${r.n}`, providerId: 'loans', date: r.date, amount: r.installment + r.extra, currency: 'ARS', direction: 'out',
          title: `Cuota ${acc.name}`, subtitle: `${r.n}/${l.count} · capital ${(r.principal / 100).toLocaleString('es-AR', { maximumFractionDigits: 0 })} + interés`,
          accountId: l.paymentAccountId, status: r.status === 'paid' ? 'confirmed' : r.status === 'overdue' ? 'overdue' : 'pending', estimated: false,
          href: `#/prestamos/${l.id}`, canSkip: false, canForward: false,
          note: 'Se registra el capital como pago de la deuda y el interés como gasto financiero.',
          raw: { loan: l, row: r } satisfies LoanRaw,
        });
      }
    }
    return out;
  },
  async confirm(item, input) {
    const { loan, row } = item.raw as LoanRaw;
    await payInstallment(loan, row, input.accountId, input.date, input.amount);
  },
};
