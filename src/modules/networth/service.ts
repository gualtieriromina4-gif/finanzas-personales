import { Repository } from '../../data/repository';
import { getDB } from '../../data/db';
import type { BaseRecord } from '../../core/records';
import { today, monthKey, addMonthsToKey, daysInMonth, nowISO, type ISODate, type MonthKey } from '../../core/dates';
import type { Cents } from '../../core/money';
import { accruedInterest } from '../../core/finance';
import { accountsRepo } from '../accounts/service';
import type { Account, AccountKind } from '../accounts/model';
import { accountBalances } from '../transactions/service';
import { rateOn, convertToARS } from '../fx/service';
import { futureInstallments } from '../cards/service';

/** Valor de mercado informado de un bien o inversión a una fecha. */
export interface Valuation extends BaseRecord {
  accountId: string;
  date: ISODate;
  value: Cents; // en la moneda de la cuenta
  note: string;
}

export const valuationsRepo = new Repository<Valuation>('valuations');

export interface NetWorthItem {
  account: Account;
  /** Valor en la moneda de la cuenta (pasivos: deuda positiva). */
  value: Cents;
  valueARS: Cents | null;
  /** Saldo según movimientos (costo) cuando hay valuación de mercado. */
  ledger: Cents;
  valuation: Valuation | null;
  accrued: Cents;
}

export interface NetWorth {
  date: ISODate;
  items: NetWorthItem[];
  totals: Record<AccountKind, Cents>; // en ARS
  /** Cuotas de tarjeta aún no registradas (pasivo comprometido). */
  pendingInstallments: Cents;
  assets: Cents;
  liabilities: Cents;
  net: Cents;
  missingRate: boolean;
  usdRate: number | null;
}

/**
 * Valor de cada cuenta a una fecha:
 * - Disponible y deudas: saldo según movimientos.
 * - Inversiones y bienes: última valuación + movimientos posteriores a ella (aportes/retiros).
 * - Plazo fijo: capital + interés devengado.
 */
export async function netWorth(asOf: ISODate = today(), opts: { includePendingInstallments?: boolean } = {}): Promise<NetWorth> {
  const accounts = (await accountsRepo.list()).filter((a) => a.openingDate <= asOf);
  const balances = await accountBalances(accounts, asOf);
  const vals = ((await getDB().table('valuations').toArray()) as Valuation[]).filter((v) => !v.deletedAt && v.date <= asOf);
  const latest = new Map<string, Valuation>();
  for (const v of vals) {
    const cur = latest.get(v.accountId);
    if (!cur || v.date > cur.date || (v.date === cur.date && v.createdAt > cur.createdAt)) latest.set(v.accountId, v);
  }
  const usd = await rateOn('USD', asOf);
  const items: NetWorthItem[] = [];
  const totals: Record<AccountKind, Cents> = { liquid: 0, investment: 0, asset: 0, liability: 0 };
  let missingRate = false;
  const balAt = new Map<string, Cents>();
  // Saldos a la fecha de cada valuación, para sumar solo los movimientos posteriores.
  for (const [accId, v] of latest) {
    const acc = accounts.find((a) => a.id === accId);
    if (acc) balAt.set(accId, (await accountBalances([acc], v.date)).get(accId) ?? 0);
  }
  for (const a of accounts) {
    const ledger = balances.get(a.id) ?? 0;
    let value = ledger;
    let accrued = 0;
    const v = latest.get(a.id) ?? null;
    if (v && (a.kind === 'investment' || a.kind === 'asset')) value = v.value + (ledger - (balAt.get(a.id) ?? 0));
    const ins = a.instrument;
    if (ins?.class === 'plazo_fijo' && ins.tna && ins.startDate && ins.maturityDate && ledger > 0) {
      accrued = accruedInterest(ledger, ins.tna, ins.startDate, ins.maturityDate, asOf);
      value += accrued;
    }
    if (a.archived && value === 0) continue;
    const ars = convertToARS(value, a.currency, usd);
    if (ars == null && value !== 0) missingRate = true;
    totals[a.kind] += ars ?? 0;
    items.push({ account: a, value, valueARS: ars, ledger, valuation: v, accrued });
  }
  const pending = opts.includePendingInstallments === false ? 0 : [...(await futureInstallments(undefined, asOf)).values()].reduce((x, y) => x + y, 0);
  const assets = totals.liquid + totals.investment + totals.asset;
  const liabilities = totals.liability + pending;
  return { date: asOf, items, totals, pendingInstallments: pending, assets, liabilities, net: assets - liabilities, missingRate, usdRate: usd?.rate ?? null };
}

/* ───────────── Cierres mensuales ───────────── */

export interface Snapshot {
  id: MonthKey;
  month: MonthKey;
  date: ISODate;
  totals: Record<AccountKind, Cents>;
  pendingInstallments: Cents;
  assets: Cents;
  liabilities: Cents;
  net: Cents;
  createdAt: string;
}

function monthEnd(m: MonthKey): ISODate {
  const [y, mo] = m.split('-').map(Number);
  return `${m}-${String(daysInMonth(y, mo)).padStart(2, '0')}`;
}

/**
 * Guarda la foto de patrimonio de cada mes cerrado que falte (desde el primer saldo cargado).
 * Una vez guardada, la foto no cambia aunque después se editen movimientos viejos.
 */
export async function ensureSnapshots(): Promise<number> {
  const accounts = await accountsRepo.list();
  if (!accounts.length) return 0;
  const first = accounts.reduce((m, a) => (a.openingDate < m ? a.openingDate : m), today());
  const lastClosed = addMonthsToKey(monthKey(today()), -1);
  const db = getDB();
  const existing = new Set(((await db.table('snapshots').toArray()) as Snapshot[]).map((s) => s.id));
  let created = 0;
  for (let m = monthKey(first); m <= lastClosed; m = addMonthsToKey(m, 1)) {
    if (existing.has(m)) continue;
    const nw = await netWorth(monthEnd(m), { includePendingInstallments: false });
    await db.table('snapshots').put({ id: m, month: m, date: monthEnd(m), totals: nw.totals, pendingInstallments: 0, assets: nw.assets, liabilities: nw.liabilities, net: nw.net, createdAt: nowISO() } satisfies Snapshot);
    created++;
    if (created > 120) break;
  }
  return created;
}

export async function snapshots(): Promise<Snapshot[]> {
  return ((await getDB().table('snapshots').toArray()) as Snapshot[]).sort((a, b) => a.month.localeCompare(b.month));
}

