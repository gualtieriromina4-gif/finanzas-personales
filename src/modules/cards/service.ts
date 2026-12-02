import { Repository } from '../../data/repository';
import { getDB } from '../../data/db';
import { today, addMonthsToKey, type ISODate, type MonthKey } from '../../core/dates';
import type { Cents } from '../../core/money';
import { closingDate, dueDate, statementFor, statementRange, installmentRows, type CardSchedule } from '../../core/cards';
import { holidaySet } from '../holidays/service';
import { accountsRepo, nextOrder } from '../accounts/service';
import type { Account } from '../accounts/model';
import { createTx, removeTx, accountBalances } from '../transactions/service';
import type { Posting, Transaction } from '../transactions/model';
import type { Card, InstallmentPlan } from './model';

export const cardsRepo = new Repository<Card>('cards');
export const plansRepo = new Repository<InstallmentPlan>('installmentPlans');

export function schedule(c: Card): CardSchedule {
  return { closingDay: c.closingDay, dueDay: c.dueDay, overrides: c.statementOverrides ?? {} };
}

export interface CardWithAccount {
  card: Card;
  account: Account;
}

export async function listCards(): Promise<CardWithAccount[]> {
  const [cards, accounts] = await Promise.all([cardsRepo.list(), accountsRepo.list()]);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return cards
    .map((card) => ({ card, account: byId.get(card.accountId)! }))
    .filter((x) => x.account && !x.account.archived)
    .sort((a, b) => a.account.order - b.account.order || a.account.name.localeCompare(b.account.name));
}

export interface CardInput {
  name: string;
  bank: string;
  network: Card['network'];
  last4: string;
  limit: Cents;
  closingDay: number;
  dueDay: number;
  paymentAccountId: string | null;
  openingDebt: Cents;
  color: string;
  notes: string;
  /** Usar una cuenta de tarjeta ya existente en lugar de crear una nueva. */
  existingAccountId?: string | null;
}

export async function createCard(i: CardInput): Promise<Card> {
  let accountId = i.existingAccountId ?? null;
  if (!accountId) {
    const acc = await accountsRepo.create({
      name: i.name, subtype: 'card', kind: 'liability', institution: i.bank, currency: 'ARS', openingBalance: i.openingDebt,
      openingDate: today(), color: i.color, order: await nextOrder(), archived: false, notes: '',
    });
    accountId = acc.id;
  }
  return cardsRepo.create({
    accountId, bank: i.bank, network: i.network, kind: 'credit', last4: i.last4, limit: i.limit, closingDay: i.closingDay, dueDay: i.dueDay,
    paymentAccountId: i.paymentAccountId, statementOverrides: {}, notes: i.notes,
  });
}

/** Activa el saldo en dólares: crea (una sola vez) la cuenta "<tarjeta> USD". */
export async function ensureUsdAccount(card: Card): Promise<string> {
  if (card.usdAccountId) {
    const a = await accountsRepo.get(card.usdAccountId);
    if (a && !a.deletedAt) {
      if (a.archived) await accountsRepo.update(a.id, { archived: false });
      return a.id;
    }
  }
  const base = await accountsRepo.get(card.accountId);
  const acc = await accountsRepo.create({
    name: `${base?.name ?? 'Tarjeta'} USD`, subtype: 'card', kind: 'liability', institution: card.bank, currency: 'USD', openingBalance: 0,
    openingDate: today(), color: base?.color ?? '#6b4fbb', order: await nextOrder(), archived: false, notes: 'Consumos en dólares de la tarjeta',
  });
  await cardsRepo.update(card.id, { usdAccountId: acc.id });
  return acc.id;
}

/* ───────────────────────── Cuotas ───────────────────────── */

const prefix = (p: InstallmentPlan) => `plan:${p.id}:`;
const refFor = (p: InstallmentPlan, n: number | 'cancel') => `plan:${p.id}:r${p.rev}:${n}`;

/**
 * Genera los movimientos de las cuotas cuyo resumen ya cerró (y la cuota 1 desde la fecha de compra).
 * Idempotente: identifica cada cuota por `sourceRef`; si el usuario borró una, no se recrea.
 */
export async function syncInstallments(asOf: ISODate = today()): Promise<number> {
  const H = await holidaySet();
  const [plans, cards] = await Promise.all([plansRepo.list(), cardsRepo.list()]);
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const db = getDB();
  let created = 0;
  for (const p of plans) {
    const card = cardById.get(p.cardId);
    if (!card) continue;
    const sch = schedule(card);
    const rows = installmentRows({ total: p.total, count: p.count, firstStatement: p.firstStatement, cancel: p.cancel });
    const wanted: Array<{ ref: string; date: ISODate; amount: Cents; label: string }> = [];
    for (const r of rows) {
      if (r.canceled || r.n <= (p.alreadyIn ?? 0)) continue;
      const date = r.n === 1 ? p.date : closingDate(sch, r.statement, H);
      if (date <= asOf) wanted.push({ ref: refFor(p, r.n), date, amount: r.amount, label: `Cuota ${r.n}/${p.count}` });
    }
    if (p.cancel && p.cancel.date <= asOf) {
      const left = rows.filter((r) => r.canceled).length;
      wanted.push({ ref: refFor(p, 'cancel'), date: p.cancel.date, amount: p.cancel.amount, label: `Cancelación anticipada (${left} cuota${left === 1 ? '' : 's'})` });
    }
    for (const w of wanted) {
      const exists = await db.table('transactions').where('sourceRef').equals(w.ref).count();
      if (exists) continue;
      await createTx({
        type: 'expense', date: w.date, amount: w.amount, accountId: card.accountId, categoryId: p.categoryId,
        merchant: p.merchant, description: `${p.description || p.merchant} — ${w.label}`.trim().replace(/^— /, ''), notes: '',
        source: 'installment', sourceRef: w.ref,
      });
      created++;
    }
  }
  return created;
}

async function removePlanTxs(p: InstallmentPlan) {
  const txs = (await getDB().table('transactions').where('sourceRef').startsWith(prefix(p)).toArray()) as Transaction[];
  for (const t of txs) if (!t.deletedAt) await removeTx(t.id);
}

export type PlanInput = Omit<InstallmentPlan, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'rev'>;

export async function createPlan(data: PlanInput): Promise<InstallmentPlan> {
  const p = await plansRepo.create(data);
  await syncInstallments();
  return p;
}

/** Editar regenera las cuotas ya registradas (las anteriores quedan eliminadas en el historial). */
export async function updatePlan(id: string, data: Partial<PlanInput>): Promise<void> {
  const before = await plansRepo.get(id);
  if (!before) return;
  await removePlanTxs(before);
  await plansRepo.update(id, data);
  await syncInstallments();
}

export async function deletePlan(id: string): Promise<void> {
  const p = await plansRepo.get(id);
  if (!p) return;
  await removePlanTxs(p);
  await plansRepo.remove(id);
}

export async function cancelPlan(id: string, cancel: InstallmentPlan['cancel']): Promise<void> {
  await updatePlan(id, { cancel });
}

/** Resumen sugerido para la cuota 1 según la fecha de compra. */
export async function suggestFirstStatement(card: Card, date: ISODate): Promise<MonthKey> {
  return statementFor(schedule(card), date, await holidaySet());
}

/* ───────────────────────── Resúmenes ───────────────────────── */

export interface StatementInfo {
  period: MonthKey;
  closing: ISODate;
  due: ISODate;
  from: ISODate;
  /** Movimientos del período (cargos negativos, pagos positivos en la cuenta tarjeta). */
  postings: Posting[];
  charges: Cents;
  /** Deuda al cierre (incluye saldos anteriores impagos). */
  debtAtClosing: Cents;
  paidAfterClosing: Cents;
  /** Lo que falta pagar de este resumen. */
  dueAmount: Cents;
  closed: boolean;
}

async function cardPostings(accountId: string): Promise<Posting[]> {
  return ((await getDB().table('postings').where('accountId').equals(accountId).toArray()) as Posting[]).filter((p) => !p.deletedAt && p.status === 'real');
}

export async function statementInfo(cw: CardWithAccount, period: MonthKey, account: Account = cw.account): Promise<StatementInfo> {
  const H = await holidaySet();
  const sch = schedule(cw.card);
  const { from, to } = statementRange(sch, period, H);
  const due = dueDate(sch, period, H);
  const ps = await cardPostings(account.id);
  const inRange = ps.filter((p) => p.date >= from && p.date <= to).sort((a, b) => a.date.localeCompare(b.date));
  let debtAtClosing = (await accountBalances([account], to)).get(account.id) ?? 0;
  // Si la deuda inicial se cargó entre el cierre y el vencimiento, es el saldo de este resumen ya cerrado.
  if (account.openingDate > to && account.openingDate <= due) debtAtClosing += account.openingBalance;
  const paidAfterClosing = ps.filter((p) => p.date > to && p.amount > 0).reduce((a, p) => a + p.amount, 0);
  return {
    period, closing: to, due, from, postings: inRange,
    charges: -inRange.filter((p) => p.amount < 0).reduce((a, p) => a + p.amount, 0),
    debtAtClosing, paidAfterClosing, dueAmount: Math.max(0, debtAtClosing - paidAfterClosing), closed: to <= today(),
  };
}

/** Cuotas futuras (aún no registradas) por resumen, para una tarjeta o todas. */
export async function futureInstallments(cardId?: string, asOf: ISODate = today()): Promise<Map<MonthKey, Cents>> {
  const H = await holidaySet();
  const [plans, cards] = await Promise.all([plansRepo.list(), cardsRepo.list()]);
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const out = new Map<MonthKey, Cents>();
  for (const p of plans) {
    if (cardId && p.cardId !== cardId) continue;
    const card = cardById.get(p.cardId);
    if (!card) continue;
    const sch = schedule(card);
    for (const r of installmentRows({ total: p.total, count: p.count, firstStatement: p.firstStatement, cancel: p.cancel })) {
      if (r.canceled || r.n <= (p.alreadyIn ?? 0)) continue;
      const date = r.n === 1 ? p.date : closingDate(sch, r.statement, H);
      if (date > asOf) out.set(r.statement, (out.get(r.statement) ?? 0) + r.amount);
    }
    if (p.cancel && p.cancel.date > asOf) out.set(p.cancel.statement, (out.get(p.cancel.statement) ?? 0) + p.cancel.amount);
  }
  return out;
}

export interface CardOverview extends CardWithAccount {
  debt: Cents;
  futureTotal: Cents;
  available: Cents;
  lastClosed: StatementInfo;
  open: { period: MonthKey; closing: ISODate; due: ISODate; estimate: Cents };
  /** Parte en dólares (si la tarjeta la tiene activada). Importes en centavos de USD. */
  usd: { account: Account; debt: Cents; lastClosed: StatementInfo; openEstimate: Cents } | null;
}

export async function cardOverview(cw: CardWithAccount): Promise<CardOverview> {
  const H = await holidaySet();
  const sch = schedule(cw.card);
  const t = today();
  const openPeriod = statementFor(sch, t, H);
  const lastClosed = await statementInfo(cw, addMonthsToKey(openPeriod, -1));
  const debt = (await accountBalances([cw.account])).get(cw.account.id) ?? 0;
  const future = await futureInstallments(cw.card.id);
  const futureTotal = [...future.values()].reduce((a, b) => a + b, 0);
  const estimate = Math.max(0, debt - lastClosed.dueAmount) + (future.get(openPeriod) ?? 0);
  let usd: CardOverview['usd'] = null;
  const ua = cw.card.usdAccountId ? await accountsRepo.get(cw.card.usdAccountId) : undefined;
  if (ua && !ua.deletedAt && !ua.archived) {
    const uDebt = (await accountBalances([ua])).get(ua.id) ?? 0;
    const uLast = await statementInfo(cw, addMonthsToKey(openPeriod, -1), ua);
    usd = { account: ua, debt: uDebt, lastClosed: uLast, openEstimate: Math.max(0, uDebt - uLast.dueAmount) };
  }
  return {
    ...cw, debt, futureTotal, available: cw.card.limit - debt - futureTotal, lastClosed,
    open: { period: openPeriod, closing: closingDate(sch, openPeriod, H), due: dueDate(sch, openPeriod, H), estimate },
    usd,
  };
}

/** Pagar el saldo en dólares con pesos: transferencia entre monedas (pesos que salen, dólares que se cancelan). */
export async function payCardUsd(cw: CardWithAccount, usdAccountId: string, fromAccountId: string, pesos: Cents, usd: Cents, date: ISODate, period: MonthKey): Promise<void> {
  const from = await accountsRepo.get(fromAccountId);
  const isUsd = from?.currency === 'USD';
  await createTx({
    type: 'transfer', date, amount: isUsd ? usd : pesos, accountId: fromAccountId, toAccountId: usdAccountId, toAmount: isUsd ? null : usd,
    description: `Pago ${cw.account.name} (dólares)`, merchant: '', notes: '', source: 'manual', sourceRef: `cardpayusd:${cw.card.id}:${period}`,
  });
}

/** Pagar un resumen = transferencia desde una cuenta a la tarjeta. */
export async function payCard(cw: CardWithAccount, fromAccountId: string, amount: Cents, date: ISODate, period: MonthKey): Promise<void> {
  await createTx({
    type: 'transfer', date, amount, accountId: fromAccountId, toAccountId: cw.account.id,
    description: `Pago ${cw.account.name}`, merchant: '', notes: '', source: 'manual', sourceRef: `cardpay:${cw.card.id}:${period}`,
  });
}
