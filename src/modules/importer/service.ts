import { getDB } from '../../data/db';
import { Repository } from '../../data/repository';
import { today, diffDays, type ISODate } from '../../core/dates';
import type { Cents } from '../../core/money';
import { displaySign } from '../../core/ledger';
import { withFingerprints, makeSuggester, normalizeDesc, type ColumnMapping, type ParsedRow, type HistoryItem } from '../../core/importing';
import type { BaseRecord } from '../../core/records';
import { accountsRepo } from '../accounts/service';
import type { Account } from '../accounts/model';
import { categoriesRepo } from '../categories/service';
import { createTxBulk, removeTxBulk, type TxFormData } from '../transactions/service';
import type { Posting, Transaction } from '../transactions/model';

export interface ImportProfile extends BaseRecord {
  name: string;
  signature: string;
  accountId: string;
  mapping: ColumnMapping;
  lastUsedAt: string;
}

export interface ImportBatch extends BaseRecord {
  accountId: string;
  fileName: string;
  importedAt: string;
  count: number;
  from: ISODate;
  to: ISODate;
  undone: boolean;
  /** Si se ajustó el saldo inicial para incluir movimientos viejos, para poder deshacerlo. */
  openingAdjust: { prevBalance: Cents; prevDate: ISODate } | null;
}

export const profilesRepo = new Repository<ImportProfile>('importProfiles');
export const batchesRepo = new Repository<ImportBatch>('importBatches');

export type RowStatus = 'new' | 'duplicate' | 'possible' | 'before_opening' | 'future';

export interface ReviewRow extends ParsedRow {
  fp: string;
  status: RowStatus;
  match: string | null;
  include: boolean;
  type: 'expense' | 'income' | 'transfer';
  categoryId: string | null;
  suggested: 'historial' | 'palabra clave' | null;
  toAccountId: string | null;
}

export async function findProfile(signature: string): Promise<ImportProfile | undefined> {
  const all = await profilesRepo.list();
  return all.filter((p) => p.signature === signature).sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))[0];
}

/** Clasifica cada fila: nueva, ya importada, posible duplicado de algo cargado a mano, anterior al saldo inicial. */
export async function prepareReview(account: Account, rows: ParsedRow[]): Promise<ReviewRow[]> {
  const db = getDB();
  const postings = ((await db.table('postings').where('accountId').equals(account.id).toArray()) as Posting[]).filter((p) => !p.deletedAt && p.status === 'real');
  const txs = new Map(((await db.table('transactions').bulkGet([...new Set(postings.map((p) => p.transactionId))])) as Transaction[]).filter(Boolean).map((t) => [t.id, t]));
  const imported = new Set<string>();
  for (const t of txs.values()) if (t.source === 'import' && t.sourceRef) imported.add(t.sourceRef.split(':').slice(2).join(':'));
  const candidates = postings.filter((p) => !(txs.get(p.transactionId)?.source === 'import'));
  const used = new Set<string>();
  const suggest = makeSuggester(await categoryHistory(), (await categoriesRepo.list()).filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, kind: c.kind })));
  const t = today();
  return withFingerprints(rows).map((r) => {
    let status: RowStatus = 'new';
    let match: string | null = null;
    if (imported.has(r.fp)) status = 'duplicate';
    else if (r.date > t) status = 'future';
    else {
      const m = candidates.find((p) => !used.has(p.id) && p.amount === r.amount && Math.abs(diffDays(p.date, r.date)) <= 3);
      if (m) {
        used.add(m.id);
        status = 'possible';
        const tx = txs.get(m.transactionId);
        match = `${tx?.description || 'Movimiento'} del ${m.date.split('-').reverse().join('/')}`;
      } else if (r.date < account.openingDate) status = 'before_opening';
    }
    const type = r.amount < 0 ? 'expense' : 'income';
    const s = suggest(r.description, type);
    return { ...r, status, match, include: status === 'new', type, categoryId: s?.categoryId ?? null, suggested: s?.source ?? null, toAccountId: null };
  });
}

async function categoryHistory(): Promise<HistoryItem[]> {
  const db = getDB();
  const cats = new Map((await categoriesRepo.list()).map((c) => [c.id, c]));
  const posts = ((await db.table('postings').toArray()) as Posting[]).filter((p) => !p.deletedAt && p.categoryId);
  const txs = new Map(((await db.table('transactions').toArray()) as Transaction[]).filter((t) => !t.deletedAt && t.source !== 'rule' && t.source !== 'installment').map((t) => [t.id, t]));
  const out: HistoryItem[] = [];
  for (const p of posts) {
    const tx = txs.get(p.transactionId);
    const c = cats.get(p.categoryId!);
    if (tx && c && tx.description) out.push({ description: tx.description, categoryId: c.id, kind: c.kind });
  }
  return out;
}

/** Aplica la categoría elegida a las filas parecidas que no tienen una elegida por vos. */
export function applyToSimilar(rows: ReviewRow[], from: ReviewRow, categoryId: string, touched: Set<string>): number {
  const key = normalizeDesc(from.description);
  let n = 0;
  for (const r of rows) {
    if (r === from || touched.has(r.fp) || r.type !== from.type) continue;
    if (normalizeDesc(r.description) === key) {
      r.categoryId = categoryId;
      r.suggested = null;
      n++;
    }
  }
  return n;
}

export interface CommitResult {
  batch: ImportBatch;
  created: number;
}

/** Importa las filas elegidas en un lote (se puede deshacer). */
export async function commitImport(account: Account, fileName: string, rows: ReviewRow[], fallback: { expense: string; income: string }): Promise<CommitResult> {
  const chosen = rows.filter((r) => r.include);
  if (!chosen.length) throw new Error('No hay movimientos para importar.');
  const dates = chosen.map((r) => r.date).sort();
  const old = chosen.filter((r) => r.date < account.openingDate);
  let openingAdjust: ImportBatch['openingAdjust'] = null;
  if (old.length) {
    // Movimientos anteriores al saldo inicial: se corre el saldo inicial para que el saldo de hoy no cambie.
    const delta = displaySign(account.kind) * old.reduce((a, r) => a + r.amount, 0);
    openingAdjust = { prevBalance: account.openingBalance, prevDate: account.openingDate };
    await accountsRepo.update(account.id, { openingBalance: account.openingBalance - delta, openingDate: dates[0] });
  }
  const batch = await batchesRepo.create({ accountId: account.id, fileName, importedAt: new Date().toISOString(), count: chosen.length, from: dates[0], to: dates[dates.length - 1], undone: false, openingAdjust });
  const inputs: TxFormData[] = chosen.map((r) => {
    const base = { date: r.date, description: r.description || '(sin descripción)', merchant: '', notes: r.reference ? `Ref. ${r.reference}` : '', source: 'import' as const, sourceRef: `imp:${batch.id}:${r.fp}` };
    const amount = Math.abs(r.amount);
    if (r.type === 'transfer' && r.toAccountId)
      return r.amount < 0 ? { ...base, type: 'transfer', amount, accountId: account.id, toAccountId: r.toAccountId } : { ...base, type: 'transfer', amount, accountId: r.toAccountId, toAccountId: account.id };
    const type = r.amount < 0 ? 'expense' : 'income';
    return { ...base, type, amount, accountId: account.id, categoryId: r.categoryId ?? (type === 'expense' ? fallback.expense : fallback.income) };
  });
  try {
    await createTxBulk(inputs);
  } catch (e) {
    await batchesRepo.remove(batch.id);
    if (openingAdjust) await accountsRepo.update(account.id, { openingBalance: openingAdjust.prevBalance, openingDate: openingAdjust.prevDate });
    throw e;
  }
  return { batch, created: inputs.length };
}

export async function undoBatch(batch: ImportBatch): Promise<number> {
  const txs = ((await getDB().table('transactions').toArray()) as Transaction[]).filter((t) => !t.deletedAt && t.sourceRef?.startsWith(`imp:${batch.id}:`));
  await removeTxBulk(txs.map((t) => t.id));
  if (batch.openingAdjust) await accountsRepo.update(batch.accountId, { openingBalance: batch.openingAdjust.prevBalance, openingDate: batch.openingAdjust.prevDate });
  await batchesRepo.update(batch.id, { undone: true });
  return txs.length;
}

export async function saveProfile(signature: string, accountId: string, mapping: ColumnMapping, name: string): Promise<void> {
  const prev = (await profilesRepo.list()).find((p) => p.signature === signature && p.accountId === accountId);
  const lastUsedAt = new Date().toISOString();
  if (prev) await profilesRepo.update(prev.id, { mapping, lastUsedAt, name });
  else await profilesRepo.create({ name, signature, accountId, mapping, lastUsedAt });
}
