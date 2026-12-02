/**
 * Crear o actualizar una tarjeta a partir del resumen PDF del banco, sin cargar nada a mano:
 * límite, días y fechas reales de cierre y vencimiento, deuda (pesos y dólares), compras en cuotas
 * pendientes y el PDF guardado en Documentos.
 */
import { today, addDays, addMonthsToKey, monthKey, type ISODate } from '../../core/dates';
import type { Cents } from '../../core/money';
import type { CardStatement, StatementInstallment } from '../../core/cardstatement';
import { accountsRepo, listAccounts } from '../accounts/service';
import { accountHasMovements } from '../transactions/service';
import { categoriesRepo } from '../categories/service';
import { addDocument, listDocuments } from '../documents/service';
import { ACCOUNT_COLORS } from '../accounts/model';
import { cardsRepo, plansRepo, listCards, createCard, ensureUsdAccount, createPlan, statementInfo, type CardWithAccount } from './service';
import type { Card, CardNetwork } from './model';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** La tarjeta de la app que corresponde al resumen (por últimos 4 dígitos o por banco y red). */
export function matchCard(cards: CardWithAccount[], st: Pick<CardStatement, 'last4' | 'bank' | 'network'> & { accountRef?: string | null }): CardWithAccount | null {
  if (st.accountRef) {
    const m = cards.find((c) => c.card.accountRef && c.card.accountRef.replace(/^0+/, '') === st.accountRef!.replace(/^0+/, ''));
    if (m) return m;
  }
  if (st.last4) {
    const m = cards.find((c) => c.card.last4 === st.last4);
    if (m) return m;
  }
  const same = cards.filter((c) => (!st.network || c.card.network === st.network) && (!st.bank || fold(`${c.card.bank} ${c.account.name}`).includes(fold(st.bank))));
  return same.length === 1 ? same[0] : null;
}

/** Cuenta desde la que se paga: la del mismo banco, si hay una. */
export async function guessPaymentAccount(bank: string | null): Promise<string | null> {
  const liquid = (await listAccounts()).filter((a) => a.kind === 'liquid' && a.currency === 'ARS');
  if (bank) {
    const b = fold(bank);
    const hit = liquid.find((a) => fold(`${a.name} ${a.institution}`).includes(b));
    if (hit) return hit.id;
  }
  return null;
}

export interface ApplyInput {
  st: CardStatement;
  /** Tarjeta existente a actualizar (null = crear una nueva). */
  cardId: string | null;
  name: string;
  bank: string;
  network: CardNetwork;
  last4: string;
  limit: Cents;
  paymentAccountId: string | null;
  /** El resumen ya está pagado: la deuda de ese resumen queda en cero. */
  paid: boolean;
  installments: StatementInstallment[];
  file?: { blob: Blob; name: string } | null;
  /**
   * false: no carga la deuda como saldo inicial (la carga automática importa los movimientos del
   * resumen y después iguala la deuda al cierre con la del banco).
   */
  setDebt?: boolean;
}

export interface ApplyResult {
  card: Card;
  created: boolean;
  /** Se cargó la deuda del resumen como saldo de la tarjeta. */
  debtSet: boolean;
  /** Si la tarjeta ya tenía movimientos: diferencia entre la deuda de la app al cierre y la del banco. */
  debtDiff: Cents | null;
  plans: number;
  docSaved: boolean;
}

const day = (d: ISODate | null) => (d ? Number(d.slice(8, 10)) : null);

export async function applyStatement(i: ApplyInput): Promise<ApplyResult> {
  const { st } = i;
  const closingDay = day(st.nextClosing) ?? day(st.closing) ?? 24;
  const dueDay = day(st.nextDue) ?? day(st.due) ?? 5;
  const overrides: Card['statementOverrides'] = {};
  if (st.closing && st.due) overrides[monthKey(st.closing)] = { closing: st.closing, due: st.due };
  if (st.nextClosing && st.nextDue) overrides[monthKey(st.nextClosing)] = { closing: st.nextClosing, due: st.nextDue };

  // Deuda a la fecha siguiente al cierre: así pertenece al resumen que vence en `due`.
  const setDebt = i.setDebt !== false;
  const debt = !setDebt || i.paid ? 0 : Math.max(0, st.balance ?? 0);
  const t = today();
  const openingDate = !setDebt
    ? (st.prevClosing ? addDays(st.prevClosing, 1) : st.closing ?? t)
    : i.paid || !st.closing ? t : addDays(st.closing, 1) > t ? t : addDays(st.closing, 1);

  let card: Card;
  let created = false;
  let debtSet = false;
  let debtDiff: Cents | null = null;
  if (!i.cardId) {
    card = await createCard({
      name: i.name, bank: i.bank, network: i.network, last4: i.last4, limit: i.limit, closingDay, dueDay,
      paymentAccountId: i.paymentAccountId, openingDebt: debt, color: ACCOUNT_COLORS[1], notes: '',
    });
    await accountsRepo.update(card.accountId, { openingDate });
    card = await cardsRepo.update(card.id, { statementOverrides: overrides, accountRef: st.accountRef ?? undefined });
    created = true;
    debtSet = setDebt;
  } else {
    const prev = (await cardsRepo.get(i.cardId))!;
    card = await cardsRepo.update(prev.id, {
      bank: i.bank || prev.bank, network: i.network, last4: i.last4 || prev.last4, limit: i.limit || prev.limit, closingDay, dueDay,
      paymentAccountId: i.paymentAccountId ?? prev.paymentAccountId, statementOverrides: { ...(prev.statementOverrides ?? {}), ...overrides },
      accountRef: st.accountRef ?? prev.accountRef,
    });
    if (!setDebt) {
      // nada: la deuda la iguala la carga automática
    } else if (!(await accountHasMovements(card.accountId))) {
      await accountsRepo.update(card.accountId, { openingBalance: debt, openingDate });
      debtSet = true;
    } else if (st.closing && st.balance != null) {
      const acc = (await accountsRepo.get(card.accountId))!;
      const info = await statementInfo({ card, account: acc }, monthKey(st.closing), acc);
      debtDiff = info.debtAtClosing - st.balance;
    }
  }

  // Dólares
  if ((st.balanceUsd ?? 0) > 0 || card.usdAccountId) {
    const usdId = await ensureUsdAccount(card);
    card = (await cardsRepo.get(card.id))!;
    if (setDebt && !(await accountHasMovements(usdId))) await accountsRepo.update(usdId, { openingBalance: i.paid ? 0 : Math.max(0, st.balanceUsd ?? 0), openingDate });
  }

  // Compras en cuotas: las cuotas que faltan. La de este resumen ya está en la deuda.
  let plans = 0;
  if (st.closing && i.installments.length) {
    const cats = await categoriesRepo.list();
    const other = cats.find((c) => c.kind === 'expense' && /^otros gastos$/i.test(c.name)) ?? cats.find((c) => c.kind === 'expense')!;
    const existing = (await plansRepo.list()).filter((p) => p.cardId === card.id);
    for (const x of i.installments) {
      if (x.currency !== 'ARS') continue;
      const firstStatement = addMonthsToKey(monthKey(st.closing), -(x.n - 1));
      const total = x.amount * x.of;
      if (existing.some((p) => p.count === x.of && p.firstStatement === firstStatement && Math.abs(p.total - total) <= x.of * 100)) continue;
      await createPlan({
        cardId: card.id, date: x.date, merchant: x.description, description: x.description, categoryId: other.id,
        total, count: x.of, firstStatement, cancel: null, notes: 'Cargada desde el resumen del banco', alreadyIn: x.n,
      });
      plans++;
    }
  }

  // El PDF queda guardado en Documentos, vinculado a la tarjeta.
  let docSaved = false;
  if (i.file) {
    const docs = await listDocuments(`card:${card.id}`);
    if (!docs.some((d) => d.size === i.file!.blob.size)) {
      await addDocument(i.file.blob, { name: i.file.name, kind: 'resumen', date: st.closing ?? t, links: [`card:${card.id}`], notes: 'Resumen de tarjeta' });
      docSaved = true;
    }
  }
  return { card, created, debtSet, debtDiff, plans, docSaved };
}

export { listCards };
