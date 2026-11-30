import { getDB } from '../../data/db';
import { getSettings } from '../../data/settings';
import { today, monthKey, addMonthsToKey, type MonthKey } from '../../core/dates';
import type { Cents } from '../../core/money';
import { aggregate, deflators, scaleRow, totals, compareCategories, monthsBetween, topMerchants, type MonthRow, type RCategory, type Totals, type CategoryDelta } from '../../core/reports';
import { descKey } from '../../core/importing';
import type { Posting, Transaction } from '../transactions/model';
import type { Account } from '../accounts/model';
import { snapshots, ensureSnapshots } from '../networth/service';
import { healthHistory, type HealthSnapshot } from '../health/service';
import { getMarket, type InflationData } from '../market/service';
import { monthBounds } from '../budgets/service';

export type Preset = '6m' | '12m' | 'ytd' | 'lastyear' | 'custom';

export function presetRange(p: Preset, custom?: { from: MonthKey; to: MonthKey }): { from: MonthKey; to: MonthKey } {
  const cur = monthKey(today());
  const y = Number(cur.slice(0, 4));
  if (p === '6m') return { from: addMonthsToKey(cur, -5), to: cur };
  if (p === '12m') return { from: addMonthsToKey(cur, -11), to: cur };
  if (p === 'ytd') return { from: `${y}-01`, to: cur };
  if (p === 'lastyear') return { from: `${y - 1}-01`, to: `${y - 1}-12` };
  return custom && custom.from <= custom.to ? custom : { from: addMonthsToKey(cur, -5), to: cur };
}

export interface ReportTx {
  date: string;
  description: string;
  categoryId: string;
  amount: Cents; // gasto > 0, ingreso < 0
  accountName: string;
}

export interface ReportData {
  from: MonthKey;
  to: MonthKey;
  months: MonthKey[];
  rows: MonthRow[];
  total: Totals;
  prevTotal: Totals;
  prevRange: { from: MonthKey; to: MonthKey };
  deltas: CategoryDelta[];
  categories: Map<string, RCategory>;
  merchants: Array<{ label: string; amount: Cents; count: number }>;
  netWorth: Array<{ month: MonthKey; net: Cents }>;
  health: HealthSnapshot[];
  real: boolean;
  inflationNote: string;
  txs: ReportTx[];
  currentMonthOpen: boolean;
}

/** Movimientos reales en pesos con categoría, entre dos meses. */
async function load(from: MonthKey, to: MonthKey) {
  const db = getDB();
  const a = monthBounds(from).from, b = monthBounds(to).to;
  const posts = ((await db.table('postings').where('date').between(a, b, true, true).toArray()) as Posting[]).filter((p) => !p.deletedAt && p.status === 'real');
  const txs = new Map(((await db.table('transactions').bulkGet([...new Set(posts.map((p) => p.transactionId))])) as Transaction[]).filter((t) => t && !t.deletedAt).map((t) => [t.id, t]));
  return { posts: posts.filter((p) => txs.has(p.transactionId)), txs };
}

export async function reportData(from: MonthKey, to: MonthKey, real: boolean): Promise<ReportData> {
  const db = getDB();
  const months = monthsBetween(from, to);
  const len = months.length;
  const prevRange = { from: addMonthsToKey(from, -len), to: addMonthsToKey(from, -1) };
  const cats = ((await db.table('categories').toArray()) as Array<RCategory & { deletedAt?: string | null }>).filter((c) => !c.deletedAt);
  const catMap = new Map(cats.map((c) => [c.id, c]));
  const accounts = new Map(((await db.table('accounts').toArray()) as Account[]).map((a) => [a.id, a]));
  const [cur, prev] = await Promise.all([load(from, to), load(prevRange.from, prevRange.to)]);
  const toR = (ps: Posting[]) => ps.filter((p) => p.categoryId && p.currency === 'ARS').map((p) => ({ date: p.date, amount: p.amount, categoryId: p.categoryId! }));

  // Inflación: serie INDEC guardada + supuesto para meses sin dato
  const infl = (await getMarket<InflationData>('inflation'))?.value;
  const series = new Map((infl?.series ?? []).map((x) => [x.month, x.value]));
  const assumed = getSettings().assumedMonthlyInflation;
  const allMonths = monthsBetween(prevRange.from, monthKey(today()) > to ? monthKey(today()) : to);
  const defl = deflators(allMonths, series, assumed);
  const k = (m: MonthKey) => (real ? defl.get(m) ?? 1 : 1);

  const rows = aggregate(toR(cur.posts), cats, months).map((r) => scaleRow(r, k(r.month)));
  const prevRows = aggregate(toR(prev.posts), cats, monthsBetween(prevRange.from, prevRange.to)).map((r) => scaleRow(r, k(r.month)));
  const total = totals(rows);
  const prevTotal = totals(prevRows);

  // Movimientos para exportar y comercios
  const txs: ReportTx[] = [];
  const merchantItems: Array<{ key: string; label: string; amount: Cents }> = [];
  const accOfTx = new Map<string, string>();
  for (const p of cur.posts) if (p.accountId && !accOfTx.has(p.transactionId)) accOfTx.set(p.transactionId, p.accountId);
  for (const p of cur.posts) {
    if (!p.categoryId || p.currency !== 'ARS') continue;
    const t = cur.txs.get(p.transactionId)!;
    const accId = accOfTx.get(p.transactionId);
    txs.push({ date: p.date, description: t.description, categoryId: p.categoryId, amount: p.amount, accountName: accId ? accounts.get(accId)?.name ?? '' : '' });
    if (catMap.get(p.categoryId)?.kind === 'expense' && t.source !== 'rule') merchantItems.push({ key: descKey(t.description || t.merchant), label: t.merchant || t.description, amount: Math.round(p.amount * k(p.date.slice(0, 7))) });
  }
  txs.sort((a, b) => a.date.localeCompare(b.date));

  await ensureSnapshots();
  const snaps = (await snapshots()).filter((s) => s.month >= from && s.month <= to);
  const netWorth = snaps.map((s) => ({ month: s.month, net: Math.round(s.net * k(s.month)) }));
  const health = (await healthHistory()).filter((h) => h.month >= from && h.month <= to);

  const lastInfl = infl?.lastMonth;
  return {
    from, to, months, rows, total, prevTotal, prevRange, deltas: compareCategories(total, prevTotal), categories: catMap,
    merchants: topMerchants(merchantItems, 10), netWorth, health, real, txs,
    inflationNote: real ? `Ajustado a pesos de ${to >= monthKey(today()) ? 'hoy' : 'fin del período'} con la inflación INDEC${lastInfl ? ` (hasta ${lastInfl})` : ''} y ${assumed}% mensual supuesto para los meses sin dato.` : '',
    currentMonthOpen: to >= monthKey(today()),
  };
}
