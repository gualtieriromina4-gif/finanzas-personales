import { getDB } from '../../data/db';
import { Repository } from '../../data/repository';
import { today, diffDays, addDays, type ISODate } from '../../core/dates';
import type { Cents } from '../../core/money';
import { displaySign } from '../../core/ledger';
import { ruleSuggester } from '../organize/service';
import { withFingerprints, makeSuggester, installmentOf, normalizeDesc, type ColumnMapping, type ParsedRow, type HistoryItem } from '../../core/importing';
import type { BaseRecord } from '../../core/records';
import { accountsRepo } from '../accounts/service';
import type { Account } from '../accounts/model';
import { categoriesRepo } from '../categories/service';
import { createTxBulk, removeTxBulk, accountBalances, accountHasMovements, type TxFormData } from '../transactions/service';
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
  /** Si se ajustó el saldo inicial para incluir movimientos viejos, para poder deshacerlo (uno por cuenta). */
  openingAdjust: OpeningAdjust | OpeningAdjust[] | null;
}

export interface OpeningAdjust {
  accountId?: string;
  prevBalance: Cents;
  prevDate: ISODate;
}

export const profilesRepo = new Repository<ImportProfile>('importProfiles');
export const batchesRepo = new Repository<ImportBatch>('importBatches');

export type RowStatus = 'new' | 'duplicate' | 'possible' | 'before_opening' | 'future' | 'no_usd';

export interface ReviewRow extends ParsedRow {
  fp: string;
  status: RowStatus;
  match: string | null;
  include: boolean;
  type: 'expense' | 'income' | 'transfer';
  categoryId: string | null;
  suggested: 'regla' | 'historial' | 'palabra clave' | null;
  toAccountId: string | null;
  /** Cuenta donde se registra (la elegida, o la de dólares de la tarjeta). */
  accountId: string;
  /** "Cuota 2 de 6" detectada en la descripción. */
  installment: { n: number; of: number } | null;
}

/** Movimiento que está en la app (en el período del archivo) pero no aparece en el archivo. */
export interface ExtraInApp {
  postingId: string;
  txId: string;
  accountId: string;
  date: ISODate;
  description: string;
  amount: Cents;
  currency: 'ARS' | 'USD';
}

export interface Review {
  rows: ReviewRow[];
  extra: ExtraInApp[];
}

export async function findProfile(signature: string): Promise<ImportProfile | undefined> {
  const all = await profilesRepo.list();
  return all.filter((p) => p.signature === signature).sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))[0];
}

/**
 * Clasifica cada fila: nueva, ya importada, posible duplicado de algo cargado a mano, cuota ya registrada,
 * anterior al saldo inicial. Además devuelve lo que está en la app y no en el archivo (conciliación).
 * Las filas en dólares van a `usdAccount` (cuenta en dólares de la tarjeta), si existe.
 */
export async function prepareReview(account: Account, rows: ParsedRow[], usdAccount: Account | null = null): Promise<Review> {
  const suggest = makeSuggester(await categoryHistory(), (await categoriesRepo.list()).filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, kind: c.kind })), await ruleSuggester());
  const main = rows.filter((r) => r.currency !== 'USD' || account.currency === 'USD');
  const usd = rows.filter((r) => r.currency === 'USD' && account.currency !== 'USD');
  const a = await classify(account, main, suggest);
  if (!usd.length) return a;
  if (!usdAccount) {
    const rowsUsd = withFingerprints(usd).map((r) => ({ ...r, status: 'no_usd' as RowStatus, match: null, include: false, type: (r.amount < 0 ? 'expense' : 'income') as ReviewRow['type'], categoryId: null, suggested: null, toAccountId: null, accountId: account.id, installment: installmentOf(r.description) }));
    return { rows: [...a.rows, ...rowsUsd].sort((x, y) => x.line - y.line), extra: a.extra };
  }
  const b = await classify(usdAccount, usd, suggest);
  return { rows: [...a.rows, ...b.rows].sort((x, y) => x.line - y.line), extra: [...a.extra, ...b.extra] };
}

async function classify(account: Account, rows: ParsedRow[], suggest: ReturnType<typeof makeSuggester>): Promise<Review> {
  if (!rows.length) return { rows: [], extra: [] };
  const db = getDB();
  const postings = ((await db.table('postings').where('accountId').equals(account.id).toArray()) as Posting[]).filter((p) => !p.deletedAt && p.status === 'real');
  const txs = new Map(((await db.table('transactions').bulkGet([...new Set(postings.map((p) => p.transactionId))])) as Transaction[]).filter(Boolean).map((t) => [t.id, t]));
  const importedFp = new Map<string, string>(); // huella → posting
  for (const p of postings) {
    const t = txs.get(p.transactionId);
    if (t?.source === 'import' && t.sourceRef) importedFp.set(t.sourceRef.split(':').slice(2).join(':'), p.id);
  }
  // Candidatos a "posible duplicado": todo lo de la cuenta (cargado a mano, por reglas, cuotas o importado de OTRO archivo,
  // ej. la transferencia que vino en el extracto del banco de origen), salvo lo que ya coincide exacto por huella.
  const candidates = postings;
  const used = new Set<string>();
  const withFp = withFingerprints(rows);
  for (const r of withFp) {
    const hit = importedFp.get(r.fp);
    if (hit) used.add(hit);
  }
  const t = today();
  const dates = rows.map((r) => r.date).sort();
  const [minD, maxD] = [dates[0], dates[dates.length - 1]];
  const label = (p: Posting) => `${txs.get(p.transactionId)?.description || 'Movimiento'} del ${p.date.split('-').reverse().join('/')}`;
  const out: ReviewRow[] = withFp.map((r) => {
    let status: RowStatus = 'new';
    let match: string | null = null;
    const inst = installmentOf(r.description);
    const fpHit = importedFp.get(r.fp);
    if (fpHit) status = 'duplicate';
    else if (r.date > t) status = 'future';
    else {
      // Cuota de una compra en cuotas que la app ya registró al cierre del resumen
      const planHit = inst
        ? candidates.find((p) => !used.has(p.id) && txs.get(p.transactionId)?.source === 'installment' && Math.abs(p.amount - r.amount) <= Math.max(100, Math.abs(r.amount) * 0.01) && p.date >= addDays(minD, -15) && p.date <= addDays(maxD, 45))
        : undefined;
      const m = planHit ?? candidates.find((p) => !used.has(p.id) && p.amount === r.amount && Math.abs(diffDays(p.date, r.date)) <= 3);
      if (m) {
        used.add(m.id);
        status = planHit ? 'duplicate' : 'possible';
        match = planHit ? `cuota registrada por la compra en cuotas (${label(m)})` : label(m);
      } else if (r.date < account.openingDate) status = 'before_opening';
    }
    const type = r.amount < 0 ? 'expense' : 'income';
    const s = suggest(r.description, type, account.id);
    return { ...r, status, match, include: status === 'new', type, categoryId: s?.categoryId ?? null, suggested: s?.source ?? null, toAccountId: null, accountId: account.id, installment: inst };
  });
  const extra: ExtraInApp[] = postings
    .filter((p) => !used.has(p.id) && p.date >= minD && p.date <= maxD)
    .map((p) => ({ postingId: p.id, txId: p.transactionId, accountId: account.id, date: p.date, description: txs.get(p.transactionId)?.description || 'Movimiento', amount: p.amount, currency: p.currency }))
    .sort((x, y) => x.date.localeCompare(y.date));
  return { rows: out, extra };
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
    // "Otros gastos / ingresos" es el comodín de lo no categorizado: no se aprende de ahí.
    if (tx && c && tx.description && !/^otros (gastos|ingresos)$/i.test(c.name)) out.push({ description: tx.description, categoryId: c.id, kind: c.kind });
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

/** Importa las filas elegidas en un lote (se puede deshacer). Las filas pueden ir a más de una cuenta (pesos y dólares). */
export async function commitImport(account: Account, fileName: string, rows: ReviewRow[], fallback: { expense: string; income: string }): Promise<CommitResult> {
  const chosen = rows.filter((r) => r.include);
  if (!chosen.length) throw new Error('No hay movimientos para importar.');
  const dates = chosen.map((r) => r.date).sort();
  const adjusts: OpeningAdjust[] = [];
  // Efecto de cada fila en cada cuenta (en las transferencias, también la otra cuenta).
  const effects: Array<{ accountId: string; date: ISODate; amount: Cents }> = [];
  for (const r of chosen) {
    effects.push({ accountId: r.accountId, date: r.date, amount: r.amount });
    if (r.type === 'transfer' && r.toAccountId) effects.push({ accountId: r.toAccountId, date: r.date, amount: -r.amount });
  }
  for (const accId of new Set(effects.map((e) => e.accountId))) {
    const acc = accId === account.id ? account : await accountsRepo.get(accId);
    if (!acc) continue;
    const old = effects.filter((e) => e.accountId === accId && e.date < acc.openingDate);
    if (!old.length) continue;
    // Movimientos anteriores al saldo inicial: se corre el saldo inicial para que el saldo de hoy no cambie.
    const delta = displaySign(acc.kind) * old.reduce((a, e) => a + e.amount, 0);
    adjusts.push({ accountId: acc.id, prevBalance: acc.openingBalance, prevDate: acc.openingDate });
    await accountsRepo.update(acc.id, { openingBalance: acc.openingBalance - delta, openingDate: old.map((e) => e.date).sort()[0] });
  }
  const batch = await batchesRepo.create({ accountId: account.id, fileName, importedAt: new Date().toISOString(), count: chosen.length, from: dates[0], to: dates[dates.length - 1], undone: false, openingAdjust: adjusts.length ? adjusts : null });
  const inputs: TxFormData[] = chosen.map((r) => {
    const notes = [r.reference ? `Ref. ${r.reference}` : '', r.installment ? `Cuota ${r.installment.n} de ${r.installment.of}` : ''].filter(Boolean).join(' · ');
    const base = { date: r.date, description: r.description || '(sin descripción)', merchant: '', notes, source: 'import' as const, sourceRef: `imp:${batch.id}:${r.fp}` };
    const amount = Math.abs(r.amount);
    if (r.type === 'transfer' && r.toAccountId)
      return r.amount < 0 ? { ...base, type: 'transfer', amount, accountId: r.accountId, toAccountId: r.toAccountId } : { ...base, type: 'transfer', amount, accountId: r.toAccountId, toAccountId: r.accountId };
    const type = r.amount < 0 ? 'expense' : 'income';
    return { ...base, type, amount, accountId: r.accountId, categoryId: r.categoryId ?? (type === 'expense' ? fallback.expense : fallback.income) };
  });
  try {
    await createTxBulk(inputs);
  } catch (e) {
    await batchesRepo.remove(batch.id);
    await restoreOpening(batch.accountId, adjusts);
    throw e;
  }
  return { batch, created: inputs.length };
}

async function restoreOpening(defaultAccount: string, adj: ImportBatch['openingAdjust']) {
  for (const a of adj ? (Array.isArray(adj) ? adj : [adj]) : []) await accountsRepo.update(a.accountId ?? defaultAccount, { openingBalance: a.prevBalance, openingDate: a.prevDate });
}

export async function undoBatch(batch: ImportBatch): Promise<number> {
  const txs = ((await getDB().table('transactions').toArray()) as Transaction[]).filter((t) => !t.deletedAt && t.sourceRef?.startsWith(`imp:${batch.id}:`));
  await removeTxBulk(txs.map((t) => t.id));
  await restoreOpening(batch.accountId, batch.openingAdjust);
  await batchesRepo.update(batch.id, { undone: true });
  return txs.length;
}

export async function saveProfile(signature: string, accountId: string, mapping: ColumnMapping, name: string): Promise<void> {
  const prev = (await profilesRepo.list()).find((p) => p.signature === signature && p.accountId === accountId);
  const lastUsedAt = new Date().toISOString();
  if (prev) await profilesRepo.update(prev.id, { mapping, lastUsedAt, name });
  else await profilesRepo.create({ name, signature, accountId, mapping, lastUsedAt });
}

export class BalanceError extends Error {}

/**
 * Igualar el saldo de una cuenta al que informa el banco en una fecha (extracto, captura de la app).
 * - Si la fecha es posterior al saldo inicial: se corrige el saldo inicial por la diferencia
 *   (el saldo en esa fecha queda igual al del banco; lo posterior se mantiene).
 * - Si es anterior y la cuenta no tiene movimientos: el saldo del banco pasa a ser el saldo inicial, a esa fecha.
 */
export async function matchBankBalance(accountId: string, date: ISODate, bank: Cents): Promise<Cents> {
  const acc = await accountsRepo.get(accountId);
  if (!acc) throw new BalanceError('La cuenta no existe.');
  if (acc.openingDate <= date) {
    const appAt = (await accountBalances([acc], date)).get(acc.id) ?? 0;
    const delta = bank - appAt;
    if (delta) await accountsRepo.update(acc.id, { openingBalance: acc.openingBalance + delta });
    return delta;
  }
  if (await accountHasMovements(acc.id)) throw new BalanceError(`El saldo del banco es del ${date.split('-').reverse().join('/')}, anterior al saldo inicial de ${acc.name}, y la cuenta ya tiene movimientos: importá también los movimientos o cargá un extracto más reciente.`);
  const delta = bank - acc.openingBalance;
  await accountsRepo.update(acc.id, { openingBalance: bank, openingDate: date });
  return delta;
}

/** Saldo de la cuenta en una fecha (para comparar con el del banco). */
export async function balanceAt(accountId: string, date: ISODate): Promise<{ balance: Cents; canMatch: boolean; opening: ISODate }> {
  const acc = (await accountsRepo.get(accountId))!;
  const balance = (await accountBalances([acc], date)).get(acc.id) ?? 0;
  return { balance, canMatch: acc.openingDate <= date || !(await accountHasMovements(acc.id)), opening: acc.openingDate };
}
