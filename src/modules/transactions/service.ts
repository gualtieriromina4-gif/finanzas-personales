import { getDB } from '../../data/db';
import { writeAudit } from '../../data/audit';
import { emit } from '../../core/events';
import { newId } from '../../core/records';
import { nowISO, type ISODate } from '../../core/dates';
import type { Cents, Currency } from '../../core/money';
import { buildPostings, displaySign, LedgerError, type TxInput, type TxStatus } from '../../core/ledger';
import type { Account } from '../accounts/model';
import type { Posting, Transaction, TxWithPostings } from './model';

/**
 * Servicio del libro mayor: única puerta para crear, editar y consultar movimientos.
 * Cada movimiento se guarda junto con sus líneas (postings) en una transacción atómica
 * y queda registrado en la auditoría.
 */

export interface TxFormData extends TxInput {
  status?: TxStatus;
  description: string;
  merchant: string;
  notes: string;
  source?: Transaction['source'];
  sourceRef?: string | null;
}

const TABLES = ['transactions', 'postings', 'auditLog', 'accounts'] as const;

async function accountCurrency(id: string | null | undefined): Promise<Currency | undefined> {
  if (!id) return undefined;
  const a = (await getDB().table('accounts').get(id)) as Account | undefined;
  if (!a || a.deletedAt) throw new LedgerError('La cuenta elegida no existe.');
  return a.currency;
}

async function draftPostings(input: TxFormData, txId: string, date: ISODate, status: TxStatus): Promise<Posting[]> {
  const cur = (await accountCurrency(input.accountId))!;
  const toCur = await accountCurrency(input.toAccountId);
  return buildPostings(input, cur, toCur).map((d) => ({ ...d, id: newId(), transactionId: txId, date, status, deletedAt: null }));
}

function clean(input: TxFormData) {
  return {
    date: input.date,
    type: input.type,
    status: input.status ?? 'real',
    description: input.description.trim(),
    merchant: input.merchant.trim(),
    notes: input.notes.trim(),
  };
}

export async function createTx(input: TxFormData): Promise<Transaction> {
  const db = getDB();
  const now = nowISO();
  const id = newId();
  const base = clean(input);
  const tx: Transaction = { ...base, source: input.source ?? 'manual', sourceRef: input.sourceRef ?? null, id, createdAt: now, updatedAt: now, deletedAt: null, rev: 1 };
  await db.transaction('rw', [...TABLES], async () => {
    const postings = await draftPostings(input, id, tx.date, tx.status);
    await db.table('transactions').add(tx);
    await db.table('postings').bulkAdd(postings);
    await writeAudit('transactions', id, 'create', null, { tx, postings });
  });
  emit('data:changed', { table: 'transactions', id });
  return tx;
}

/** Crea muchos movimientos en una sola transacción (importaciones). Todo o nada. */
export async function createTxBulk(inputs: TxFormData[]): Promise<Transaction[]> {
  const db = getDB();
  const now = nowISO();
  const out: Transaction[] = [];
  await db.transaction('rw', [...TABLES], async () => {
    for (const input of inputs) {
      const id = newId();
      const tx: Transaction = { ...clean(input), source: input.source ?? 'manual', sourceRef: input.sourceRef ?? null, id, createdAt: now, updatedAt: now, deletedAt: null, rev: 1 };
      const postings = await draftPostings(input, id, tx.date, tx.status);
      await db.table('transactions').add(tx);
      await db.table('postings').bulkAdd(postings);
      await writeAudit('transactions', id, 'create', null, { tx, postings });
      out.push(tx);
    }
  });
  if (out.length) emit('data:changed', { table: 'transactions' });
  return out;
}

export async function updateTx(id: string, input: TxFormData): Promise<Transaction> {
  const db = getDB();
  let updated!: Transaction;
  await db.transaction('rw', [...TABLES], async () => {
    const before = await getTx(id);
    if (!before) throw new LedgerError('El movimiento no existe.');
    updated = { ...before.tx, ...clean(input), updatedAt: nowISO(), rev: before.tx.rev + 1 };
    const postings = await draftPostings(input, id, updated.date, updated.status);
    await db.table('postings').where('transactionId').equals(id).delete();
    await db.table('postings').bulkAdd(postings);
    await db.table('transactions').put(updated);
    await writeAudit('transactions', id, 'update', before, { tx: updated, postings });
  });
  emit('data:changed', { table: 'transactions', id });
  return updated;
}

async function setDeleted(id: string, deletedAt: string | null) {
  const db = getDB();
  await db.transaction('rw', [...TABLES], async () => {
    const before = await getTx(id);
    if (!before) throw new LedgerError('El movimiento no existe.');
    const tx = { ...before.tx, deletedAt, updatedAt: nowISO(), rev: before.tx.rev + 1 };
    await db.table('transactions').put(tx);
    await db.table('postings').where('transactionId').equals(id).modify({ deletedAt });
    await writeAudit('transactions', id, deletedAt ? 'delete' : 'restore', before, { tx });
  });
  emit('data:changed', { table: 'transactions', id });
}

/** Borrado lógico: el movimiento deja de contar pero queda en el historial. */
export const removeTx = (id: string) => setDeleted(id, nowISO());
export const restoreTx = (id: string) => setDeleted(id, null);

/** Borrado lógico de varios movimientos en una sola transacción (deshacer una importación). */
export async function removeTxBulk(ids: string[]): Promise<void> {
  const db = getDB();
  const at = nowISO();
  await db.transaction('rw', [...TABLES], async () => {
    for (const id of ids) {
      const before = await getTx(id);
      if (!before || before.tx.deletedAt) continue;
      await db.table('transactions').put({ ...before.tx, deletedAt: at, updatedAt: at, rev: before.tx.rev + 1 });
      await db.table('postings').where('transactionId').equals(id).modify({ deletedAt: at });
      await writeAudit('transactions', id, 'delete', before, null);
    }
  });
  if (ids.length) emit('data:changed', { table: 'transactions' });
}

/**
 * Cambia la categoría de varios gastos o ingresos en una sola transacción (ordenar en lote).
 * `categoryFor` devuelve la categoría nueva para cada movimiento (o null para dejarlo como está).
 * Devuelve la categoría anterior de cada movimiento modificado, para poder deshacer.
 */
export async function recategorizeBulk(ids: string[], categoryFor: string | ((txId: string) => string | null)): Promise<Map<string, string>> {
  const db = getDB();
  const prev = new Map<string, string>();
  const at = nowISO();
  await db.transaction('rw', [...TABLES, 'categories'], async () => {
    for (const id of ids) {
      const cat = typeof categoryFor === 'string' ? categoryFor : categoryFor(id);
      if (!cat) continue;
      const before = await getTx(id);
      if (!before || before.tx.deletedAt || (before.tx.type !== 'expense' && before.tx.type !== 'income')) continue;
      const c = (await db.table('categories').get(cat)) as { kind: string; deletedAt: string | null } | undefined;
      if (!c || c.deletedAt || c.kind !== before.tx.type) throw new LedgerError('La categoría no corresponde al tipo de movimiento.');
      const p = before.postings.find((x) => x.categoryId);
      if (!p || p.categoryId === cat) continue;
      prev.set(id, p.categoryId!);
      const tx = { ...before.tx, updatedAt: at, rev: before.tx.rev + 1 };
      await db.table('postings').update(p.id, { categoryId: cat });
      await db.table('transactions').put(tx);
      await writeAudit('transactions', id, 'update', before, { tx, postings: before.postings.map((x) => (x.id === p.id ? { ...x, categoryId: cat } : x)) });
    }
  });
  if (prev.size) emit('data:changed', { table: 'transactions' });
  return prev;
}

export async function getTx(id: string): Promise<TxWithPostings | undefined> {
  const db = getDB();
  const tx = (await db.table('transactions').get(id)) as Transaction | undefined;
  if (!tx) return undefined;
  const postings = (await db.table('postings').where('transactionId').equals(id).toArray()) as Posting[];
  return { tx, postings };
}

/** Movimientos (no eliminados) entre dos fechas inclusive, más recientes primero. */
export async function listTx(from: ISODate, to: ISODate, opts: { status?: TxStatus } = {}): Promise<TxWithPostings[]> {
  const db = getDB();
  const txs = ((await db.table('transactions').where('date').between(from, to, true, true).toArray()) as Transaction[]).filter(
    (t) => !t.deletedAt && (!opts.status || t.status === opts.status),
  );
  if (!txs.length) return [];
  const postings = (await db.table('postings').where('transactionId').anyOf(txs.map((t) => t.id)).toArray()) as Posting[];
  const byTx = new Map<string, Posting[]>();
  for (const p of postings) {
    if (!byTx.has(p.transactionId)) byTx.set(p.transactionId, []);
    byTx.get(p.transactionId)!.push(p);
  }
  return txs
    .map((tx) => ({ tx, postings: byTx.get(tx.id) ?? [] }))
    .sort((a, b) => b.tx.date.localeCompare(a.tx.date) || b.tx.createdAt.localeCompare(a.tx.createdAt));
}

/** Postings reales vigentes (base para saldos e informes). */
async function livePostings(filter?: (p: Posting) => boolean): Promise<Posting[]> {
  const all = (await getDB().table('postings').toArray()) as Posting[];
  return all.filter((p) => !p.deletedAt && p.status === 'real' && (!filter || filter(p)));
}

/** Saldo de cada cuenta en términos naturales (pasivos = deuda positiva), a una fecha opcional. */
export async function accountBalances(accounts: Account[], asOf?: ISODate): Promise<Map<string, Cents>> {
  const postings = await livePostings((p) => !!p.accountId && (!asOf || p.date <= asOf));
  const sums = new Map<string, Cents>();
  for (const p of postings) sums.set(p.accountId!, (sums.get(p.accountId!) ?? 0) + p.amount);
  const out = new Map<string, Cents>();
  for (const a of accounts) {
    const include = !asOf || a.openingDate <= asOf;
    out.set(a.id, (include ? a.openingBalance : 0) + displaySign(a.kind) * (sums.get(a.id) ?? 0));
  }
  return out;
}

export async function accountHasMovements(accountId: string): Promise<boolean> {
  const n = await getDB().table('postings').where('accountId').equals(accountId).filter((p: Posting) => !p.deletedAt).count();
  return n > 0;
}

/** Movimientos de una cuenta con saldo acumulado (más recientes primero). */
export async function accountLedger(account: Account): Promise<Array<{ tx: Transaction; posting: Posting; others: Posting[]; balance: Cents }>> {
  const db = getDB();
  const mine = ((await db.table('postings').where('accountId').equals(account.id).toArray()) as Posting[]).filter((p) => !p.deletedAt && p.status === 'real');
  if (!mine.length) return [];
  const txIds = [...new Set(mine.map((p) => p.transactionId))];
  const txs = new Map(((await db.table('transactions').bulkGet(txIds)) as Transaction[]).filter(Boolean).map((t) => [t.id, t]));
  const allPostings = (await db.table('postings').where('transactionId').anyOf(txIds).toArray()) as Posting[];
  const sorted = mine
    .map((p) => ({ p, tx: txs.get(p.transactionId)! }))
    .filter((x) => x.tx)
    .sort((a, b) => a.p.date.localeCompare(b.p.date) || a.tx.createdAt.localeCompare(b.tx.createdAt));
  let bal = account.openingBalance;
  const sign = displaySign(account.kind);
  const rows = sorted.map(({ p, tx }) => {
    bal += sign * p.amount;
    return { tx, posting: p, others: allPostings.filter((o) => o.transactionId === tx.id && o.id !== p.id), balance: bal };
  });
  return rows.reverse();
}

export interface CategoryTotal {
  categoryId: string;
  currency: Currency;
  amount: Cents; // positivo = gasto (o ingreso, según tipo de categoría)
}

/** Totales por categoría en un rango (gastos positivos, ingresos positivos). */
export async function categoryTotals(from: ISODate, to: ISODate): Promise<CategoryTotal[]> {
  const postings = await livePostings((p) => !!p.categoryId && p.date >= from && p.date <= to);
  const map = new Map<string, CategoryTotal>();
  for (const p of postings) {
    const key = `${p.categoryId}|${p.currency}`;
    const t = map.get(key) ?? { categoryId: p.categoryId!, currency: p.currency, amount: 0 };
    t.amount += p.amount;
    map.set(key, t);
  }
  // Gasto: posting de categoría positivo; ingreso: negativo → lo devolvemos positivo.
  return [...map.values()].map((t) => ({ ...t, amount: Math.abs(t.amount) }));
}
